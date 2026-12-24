import { randomUUID } from "node:crypto";
import QRCode from "qrcode";
import { ScheduleRunDetailsService } from "./schedule-run-details.js";
import type { ReadScheduleRunOutput } from "./schedule-run-output.js";
import type { TimelineItem } from "./agent-runtime-event.js";
import { IlinkBindingService } from "./ilink-binding-service.js";
import { ilinkNeedsUserMessage } from "./ilink-channel-state.js";
import type { NotificationChannelRegistry } from "./notification-channel.js";
import type { NotificationChannel } from "./notification.js";
import type {
  IlinkQrCode,
  IlinkQrStatus,
} from "./ilink-client.js";
import type {
  PublicScheduleDraft,
  ScheduleDraftService,
} from "./schedule-draft-service.js";
import type { ScheduleMcpOperation } from "./schedule-mcp-server.js";
import {
  computeNextRunAt,
  parseScheduleInput,
  type ScheduleDefinition,
  type ScheduleDraftOperation,
  type ScheduleInput,
} from "./schedule.js";
import { ScheduleStore } from "./schedule-store.js";
import type { ScheduleToolTokenRegistry } from "./schedule-tool-policy.js";
import type { RemoteSession } from "./session.js";
import {
  assertUniqueFeishuAppId,
  parseFeishuChannelConfig,
} from "./feishu-channel-config.js";
import { publicNotificationChannel } from "./notification-channel-public.js";
import { handleScheduleConfigurationRoute, type PrepareScheduleInput } from "./schedule-configuration-route.js";


export interface ScheduleRouteResult {
  statusCode: number;
  body: Record<string, unknown>;
}

export interface ScheduleRouteRequest {
  method: string;
  pathname: string;
  searchParams?: URLSearchParams;
  body?: unknown;
}

export interface ScheduleRouteEngine {
  refresh(): void;
  dispatchRun(runId: string): boolean;
}

export interface ScheduleRouteIlinkClient {
  createQrCode(botType?: string): Promise<IlinkQrCode>;
  getQrStatus(qrCode: string, baseUrl: string): Promise<IlinkQrStatus>;
}

export interface ScheduleRouteOptions {
  store: ScheduleStore;
  drafts: ScheduleDraftService;
  tokenRegistry: ScheduleToolTokenRegistry;
  engine: ScheduleRouteEngine;
  notificationRegistry: NotificationChannelRegistry;
  getSession: (sessionId: string) => RemoteSession | undefined;
  listTimeline?: (id: string, limit: number, beforeSequence?: number) => TimelineItem[];
  readRunOutput?: ReadScheduleRunOutput;
  validateScheduleInput?: (input: ScheduleInput) => Promise<void> | void;
  prepareScheduleInput?: PrepareScheduleInput;
  getScheduleOptions?: () => Promise<Record<string, unknown>>;
  ilinkClient?: ScheduleRouteIlinkClient;
  ilinkWorker?: { refresh(channelId: string): void; remove?(channelId: string): void };
  isFeishuPluginInstalled?: () => boolean;
  feishuWorker?: {
    refresh(channelId: string): void;
    remove?(channelId: string): void;
  };
  now?: () => Date;
  createId?: (prefix: "schedule" | "channel" | "binding") => string;
  renderIlinkQrSvg?: (value: string) => Promise<string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function requiredString(value: unknown, errorCode: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(errorCode);
  }
  return value.trim();
}

function requiredVersion(value: unknown): number {
  if (!Number.isInteger(value) || Number(value) < 1) {
    throw new Error("schedule_expected_version_required");
  }
  return Number(value);
}

function boundedInteger(
  value: string | null | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed)
    ? Math.max(min, Math.min(max, parsed))
    : fallback;
}

function decodePathPart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new Error("schedule_path_invalid");
  }
}

function bearerToken(value: string | undefined): string {
  const match = value?.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() ?? "";
}

function isLoopbackAddress(value: string | undefined): boolean {
  const normalized = value?.split("%")[0]?.toLowerCase();
  return normalized === "127.0.0.1"
    || normalized === "::1"
    || normalized === "::ffff:127.0.0.1";
}

function draftWithoutToken(
  draft: PublicScheduleDraft,
): Record<string, unknown> {
  const { confirmationToken: _confirmationToken, ...safe } = draft;
  return safe;
}

function errorResult(error: unknown): ScheduleRouteResult {
  const code = error instanceof Error ? error.message : "schedule_request_failed";
  const statusCode = code.includes("not_found")
    ? 404
    : code.includes("version_conflict") || code.includes("already_exists")
    ? 409
    : code.includes("unauthorized") || code.includes("token_invalid")
    ? 401
    : code.includes("busy")
    ? 409
    : code.startsWith("ilink_http_error")
    ? 502
    : 400;
  return { statusCode, body: { ok: false, error: code } };
}

function isScheduleOperation(value: unknown): value is ScheduleMcpOperation {
  return value === "create_schedule_draft"
    || value === "update_schedule_draft"
    || value === "pause_schedule_draft"
    || value === "resume_schedule_draft"
    || value === "delete_schedule_draft"
    || value === "run_schedule_once_draft"
    || value === "list_schedules"
    || value === "get_schedule"
    || value === "list_schedule_options"
    || value === "list_notification_channels";
}

export function isInternalScheduleRoute(pathname: string): boolean {
  return pathname === "/internal/schedule-tools";
}

export function isAuthenticatedScheduleRoute(pathname: string): boolean {
  return pathname === "/schedules"
    || pathname === "/schedule-options"
    || pathname.startsWith("/schedules/")
    || pathname === "/schedule-runs"
    || pathname.startsWith("/schedule-runs/")
    || pathname.startsWith("/schedule-drafts/")
    || /^\/sessions\/[^/]+\/schedule-drafts$/.test(pathname)
    || pathname === "/notification-channels"
    || pathname === "/notification-channels/ilink/qr"
    || /^\/notification-channels\/ilink\/qr\/[^/]+$/.test(pathname)
    || /^\/notification-channels\/[^/]+(?:\/(?:test|disable|enable|feishu))?$/.test(
      pathname,
    );
}

export class ScheduleRouteService {
  private readonly now: () => Date;
  private readonly createId: ScheduleRouteOptions["createId"];
  private readonly renderIlinkQrSvg: (value: string) => Promise<string>;
  private ilinkClient?: ScheduleRouteIlinkClient;
  private readonly ilinkBindings: IlinkBindingService;
  private readonly runDetails: ScheduleRunDetailsService;

  constructor(private readonly options: ScheduleRouteOptions) {
    this.now = options.now ?? (() => new Date());
    this.runDetails = new ScheduleRunDetailsService({ store: options.store, getSession: options.getSession,
      listTimeline: options.listTimeline, readRunOutput: options.readRunOutput, now: this.now });
    this.createId = options.createId
      ?? ((prefix) => `${prefix}-${randomUUID()}`);
    this.renderIlinkQrSvg = options.renderIlinkQrSvg
      ?? ((value) => QRCode.toString(value, {
        type: "svg",
        errorCorrectionLevel: "M",
        margin: 1,
        width: 240,
      }));
    this.ilinkClient = options.ilinkClient;
    this.ilinkBindings = new IlinkBindingService({ store: options.store, client: () => this.requireIlinkClient(),
      now: this.now, createId: (prefix) => this.createId!(prefix), renderQr: this.renderIlinkQrSvg,
      refresh: (id) => options.ilinkWorker?.refresh(id) });
  }

  setIlinkClient(client: ScheduleRouteIlinkClient): void {
    this.ilinkClient = client;
  }

  async handleInternal(input: {
    remoteAddress?: string;
    authorization?: string;
    body: unknown;
  }): Promise<ScheduleRouteResult> {
    if (!isLoopbackAddress(input.remoteAddress)) {
      return { statusCode: 403, body: { ok: false, error: "loopback_required" } };
    }
    try {
      const body = this.requireBody(input.body);
      const sourceSessionId = requiredString(
        body.sourceSessionId,
        "schedule_tool_session_required",
      );
      const token = bearerToken(input.authorization);
      if (!this.options.tokenRegistry.validate(token, sourceSessionId)) {
        throw new Error("schedule_tool_unauthorized");
      }
      const session = this.options.getSession(sourceSessionId);
      if (!session || session.scheduleToolsEnabled === false) {
        return {
          statusCode: 403,
          body: { ok: false, error: "schedule_tool_session_forbidden" },
        };
      }
      if (!isScheduleOperation(body.operation)) {
        throw new Error("schedule_tool_operation_unsupported");
      }
      const args = isRecord(body.arguments) ? body.arguments : {};
      const result = await this.executeInternalOperation(
        body.operation,
        sourceSessionId,
        args,
      );
      return { statusCode: 200, body: { ok: true, result } };
    } catch (error) {
      return errorResult(error);
    }
  }

  async handleAuthenticated(
    request: ScheduleRouteRequest,
  ): Promise<ScheduleRouteResult | undefined> {
    if (!isAuthenticatedScheduleRoute(request.pathname)) {
      return undefined;
    }
    try {
      return await this.handleAuthenticatedInternal(request);
    } catch (error) {
      return errorResult(error);
    }
  }

  private async handleAuthenticatedInternal(
    request: ScheduleRouteRequest,
  ): Promise<ScheduleRouteResult> {
    const { method, pathname } = request;
    if (pathname === "/schedule-options" && method === "GET") {
      return { statusCode: 200, body: { ok: true, ...await this.options.getScheduleOptions?.() } };
    }
    const configurationResult = await handleScheduleConfigurationRoute(request, {
      store: this.options.store, drafts: this.options.drafts, now: this.now,
      sessionExists: (id) => Boolean(this.options.getSession(id)),
      prepare: (input, context) => this.prepareInput(input, context),
    });
    if (configurationResult) return configurationResult;
    if (pathname === "/schedules" && method === "GET") {
      const query = request.searchParams ?? new URLSearchParams();
      const status = query.get("status") || undefined;
      const executionMode = query.get("executionMode") || undefined;
      const targetBotId = query.get("targetBotId") || undefined;
      const targetGroupId = query.get("targetGroupId") || undefined;
      const page = this.options.store.listSchedules({
        status: status as ScheduleDefinition["status"] | undefined,
        executionMode:
          executionMode as ScheduleDefinition["executionMode"] | undefined,
        targetBotId,
        targetGroupId,
        search: query.get("search") || undefined,
        offset: boundedInteger(query.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER),
        limit: boundedInteger(query.get("limit"), 50, 1, 100),
      });
      // 为每条定时任务附带当前正在运行/排队的执行态，方便前端无需额外 N+1 查询即可展示运行状态。
      const activeRuns = this.options.store.listActiveRuns();
      const activeRunByScheduleId = new Map(activeRuns.map((run) => [run.scheduleId, run]));
      const items = page.items.map((schedule) => {
        const activeRun = activeRunByScheduleId.get(schedule.id);
        return activeRun ? { ...schedule, activeRun } : schedule;
      });
      const visibleIds = new Set(page.items.map((s) => s.id));
      const scopedActiveRuns = (targetBotId || targetGroupId)
        ? activeRuns.filter((run) => visibleIds.has(run.scheduleId))
        : activeRuns;
      return {
        statusCode: 200,
        body: { ok: true, ...page, items, activeRuns: scopedActiveRuns },
      };
    }

    if (pathname === "/schedules" && method === "POST") {
      const body = this.requireBody(request.body);
      const now = this.now();
      const input = await this.prepareInput(parseScheduleInput(body.input, now));
      const schedule: ScheduleDefinition = {
        id: this.createId!("schedule"),
        version: 1,
        ...input,
        status: body.status === "paused" ? "paused" : "active",
        consecutiveFailures: 0,
        nextRunAt: body.status === "paused"
          ? undefined
          : computeNextRunAt(input.trigger, now),
        createdBy: "console",
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      this.options.store.createSchedule(schedule);
      this.options.engine.refresh();
      return { statusCode: 201, body: { ok: true, schedule } };
    }

    if (pathname === "/schedule-runs" && method === "GET") {
      const query = request.searchParams ?? new URLSearchParams();
      const page = this.options.store.listRuns({
        scheduleId: query.get("scheduleId") || undefined,
        status: (query.get("status") || undefined) as
          | import("./schedule.js").ScheduleRunStatus
          | undefined,
        offset: boundedInteger(query.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER),
        limit: boundedInteger(query.get("limit"), 50, 1, 100),
      });
      return { statusCode: 200, body: { ok: true, ...page } };
    }

    const detailsMatch = pathname.match(/^\/schedule-runs\/([^/]+)\/details$/);
    if (detailsMatch && method === "GET") {
      const query = request.searchParams ?? new URLSearchParams();
      return { statusCode: 200, body: { ok: true, ...this.runDetails.get(decodePathPart(detailsMatch[1]!), {
        knownRevision: query.get("knownRevision")?.slice(0, 320),
        knownResultRevision: query.get("knownResultRevision")?.slice(0, 64),
        limit: boundedInteger(query.get("limit"), 50, 1, 100),
        beforeSequence: query.has("beforeSequence") ? boundedInteger(query.get("beforeSequence"), 1, 1, Number.MAX_SAFE_INTEGER) : undefined,
      }) } };
    }

    const runMatch = pathname.match(/^\/schedule-runs\/([^/]+)$/);
    if (runMatch && method === "GET") {
      const run = this.options.store.getRun(decodePathPart(runMatch[1]!));
      if (!run) {
        throw new Error("schedule_run_not_found");
      }
      return { statusCode: 200, body: { ok: true, run } };
    }

    const sessionDraftsMatch = pathname.match(
      /^\/sessions\/([^/]+)\/schedule-drafts$/,
    );
    if (sessionDraftsMatch && method === "GET") {
      const query = request.searchParams ?? new URLSearchParams();
      const status = query.get("status") || "pending";
      if (status !== "pending") {
        throw new Error("schedule_draft_status_unsupported");
      }
      const sourceSessionId = decodePathPart(sessionDraftsMatch[1]!);
      const drafts = this.options.drafts.listPendingDrafts(
        sourceSessionId,
        boundedInteger(query.get("limit"), 20, 1, 20),
      );
      return { statusCode: 200, body: { ok: true, drafts } };
    }

    const draftMatch = pathname.match(
      /^\/schedule-drafts\/([^/]+)\/(confirm|cancel)$/,
    );
    if (draftMatch && method === "POST") {
      const body = this.requireBody(request.body);
      const input = {
        draftId: decodePathPart(draftMatch[1]!),
        sourceSessionId: requiredString(
          body.sourceSessionId,
          "schedule_draft_source_session_required",
        ),
        confirmationToken: requiredString(
          body.confirmationToken,
          "schedule_draft_token_required",
        ),
      };
      const draft = draftMatch[2] === "confirm"
        ? await this.confirmDraft(input)
        : this.options.drafts.cancelDraft(input);
      if (draft.runId) {
        this.options.engine.dispatchRun(draft.runId);
      }
      this.options.engine.refresh();
      return {
        statusCode: 200,
        body: { ok: true, draft: draftWithoutToken(draft) },
      };
    }

    if (pathname === "/notification-channels" && method === "GET") {
      return {
        statusCode: 200,
        body: {
          ok: true,
          channels: this.options.store.listChannels().map(publicNotificationChannel),
        },
      };
    }

    if (pathname === "/notification-channels/feishu" && method === "POST") {
      if (!this.options.isFeishuPluginInstalled?.()) {
        throw new Error("feishu_plugin_not_installed");
      }
      const body = this.requireBody(request.body);
      const config = parseFeishuChannelConfig(body);
      assertUniqueFeishuAppId(this.options.store.listChannels(), config.appId);
      const now = this.now().toISOString();
      const name = typeof body.name === "string" && body.name.trim()
        ? body.name.trim().slice(0, 80)
        : "飞书";
      const channel = this.options.store.saveChannel({
        id: this.createId!("channel"),
        type: "feishu",
        name,
        enabled: true,
        status: "pending",
        feishu: config,
        createdAt: now,
        updatedAt: now,
      });
      this.options.feishuWorker?.refresh(channel.id);
      return {
        statusCode: 201,
        body: { ok: true, channel: publicNotificationChannel(channel) },
      };
    }

    const feishuConfigMatch = pathname.match(
      /^\/notification-channels\/([^/]+)\/feishu$/,
    );
    if (feishuConfigMatch && method === "PUT") {
      if (!this.options.isFeishuPluginInstalled?.()) {
        throw new Error("feishu_plugin_not_installed");
      }
      const channelId = decodePathPart(feishuConfigMatch[1]!);
      const channel = this.options.store.getChannel(channelId);
      if (!channel || channel.type !== "feishu" || !channel.feishu) {
        throw new Error("notification_channel_not_found");
      }
      const body = this.requireBody(request.body);
      const config = parseFeishuChannelConfig(body, channel.feishu);
      assertUniqueFeishuAppId(
        this.options.store.listChannels(),
        config.appId,
        channelId,
      );
      const updated = this.options.store.saveChannel({
        ...channel,
        name: typeof body.name === "string" && body.name.trim()
          ? body.name.trim().slice(0, 80)
          : channel.name,
        status: channel.enabled ? "pending" : "disabled",
        feishu: config,
        updatedAt: this.now().toISOString(),
      });
      this.options.feishuWorker?.refresh(channelId);
      return {
        statusCode: 200,
        body: { ok: true, channel: publicNotificationChannel(updated) },
      };
    }

    if (pathname === "/notification-channels/ilink/qr" && method === "POST") {
      const body = this.requireBody(request.body ?? {});
      const channelId = body.channelId === undefined ? undefined : requiredString(body.channelId, "notification_channel_not_found");
      return { statusCode: 201, body: await this.ilinkBindings.create(channelId) };
    }

    const qrMatch = pathname.match(/^\/notification-channels\/ilink\/qr\/([^/]+)$/);
    if (qrMatch && method === "GET") {
      return { statusCode: 200, body: await this.ilinkBindings.poll(decodePathPart(qrMatch[1]!)) };
    }
    if (qrMatch && method === "DELETE") {
      this.ilinkBindings.cancel(decodePathPart(qrMatch[1]!));
      return { statusCode: 200, body: { ok: true } };
    }

    const channelActionMatch = pathname.match(
      /^\/notification-channels\/([^/]+)\/(test|disable|enable)$/,
    );
    if (channelActionMatch && method === "POST") {
      const channelId = decodePathPart(channelActionMatch[1]!);
      const action = channelActionMatch[2];
      const channel = this.options.store.getChannel(channelId);
      if (!channel) {
        throw new Error("notification_channel_not_found");
      }
      if (action === "test") {
        // 扫码只完成登录，未收到用户消息时直接引导补齐步骤，不向微信发起注定失败的测试。
        if (channel.enabled && channel.status === "connected" && ilinkNeedsUserMessage(channel)) {
          const errorCode = "ilink_context_required";
          return { statusCode: 409, body: { ok: false, error: errorCode,
            result: { success: false, errorCode, retryable: false } } };
        }
        const result = await this.options.notificationRegistry.test(channel);
        return { statusCode: result.success ? 200 : 502, body: { ok: result.success, result,
          ...(result.success ? {} : { error: result.errorCode ?? "notification_send_failed" }) } };
      }
      const now = this.now().toISOString();
      const enabled = action === "enable";
      const updated = this.options.store.saveChannel({
        ...channel,
        enabled,
        status: enabled
          ? "pending"
          : "disabled",
        updatedAt: now,
      });
      if (enabled) {
        if (channel.type === "ilink") {
          this.options.ilinkWorker?.refresh(channelId);
        } else if (channel.type === "feishu") {
          this.options.feishuWorker?.refresh(channelId);
        }
      } else if (channel.type === "feishu") {
        this.options.feishuWorker?.remove?.(channelId);
      } else if (channel.type === "ilink") {
        this.options.ilinkWorker?.remove?.(channelId);
      }
      return { statusCode: 200, body: { ok: true, channel: publicNotificationChannel(updated) } };
    }

    const channelMatch = pathname.match(/^\/notification-channels\/([^/]+)$/);
    if (channelMatch && method === "DELETE") {
      const channelId = decodePathPart(channelMatch[1]!);
      const channel = this.options.store.getChannel(channelId);
      if (!this.options.store.deleteChannel(channelId)) {
        throw new Error("notification_channel_not_found");
      }
      if (channel?.type === "feishu") {
        this.options.feishuWorker?.remove?.(channelId);
      } else if (channel?.type === "ilink") {
        this.options.ilinkWorker?.remove?.(channelId);
      }
      return { statusCode: 200, body: { ok: true, channelId } };
    }

    const scheduleActionMatch = pathname.match(
      /^\/schedules\/([^/]+)\/(pause|resume|run-once)$/,
    );
    if (scheduleActionMatch && method === "POST") {
      return await this.handleScheduleAction(
        decodePathPart(scheduleActionMatch[1]!),
        scheduleActionMatch[2] as "pause" | "resume" | "run-once",
        request.body,
      );
    }

    const scheduleMatch = pathname.match(/^\/schedules\/([^/]+)$/);
    if (scheduleMatch) {
      const scheduleId = decodePathPart(scheduleMatch[1]!);
      if (method === "GET") {
        const schedule = this.options.store.getSchedule(scheduleId);
        if (!schedule) {
          throw new Error("schedule_not_found");
        }
        return { statusCode: 200, body: { ok: true, schedule } };
      }
      if (method === "PUT") {
        const body = this.requireBody(request.body);
        const expectedVersion = requiredVersion(body.expectedVersion);
        const now = this.now();
        const existing = this.options.store.getSchedule(scheduleId);
        const input = await this.prepareInput(parseScheduleInput(body.input, now), { existing, sourceSessionId: existing?.sourceSessionId });
        const updated = this.options.store.updateSchedule(
          scheduleId,
          expectedVersion,
          (current) => ({
            ...current,
            ...input,
            nextRunAt: current.status === "active"
              ? computeNextRunAt(input.trigger, now)
              : current.nextRunAt,
          }),
        );
        this.options.engine.refresh();
        return { statusCode: 200, body: { ok: true, schedule: updated } };
      }
      if (method === "DELETE") {
        const body = this.requireBody(request.body);
        const deleted = this.options.store.deleteSchedule(
          scheduleId,
          requiredVersion(body.expectedVersion),
        );
        this.options.engine.refresh();
        return { statusCode: 200, body: { ok: true, schedule: deleted } };
      }
    }

    return { statusCode: 404, body: { ok: false, error: "not_found" } };
  }

  private async confirmDraft(input: {
    draftId: string;
    sourceSessionId: string;
    confirmationToken: string;
  }): Promise<PublicScheduleDraft> {
    const draft = this.options.store.getDraft(input.draftId);
    if (!draft) {
      throw new Error("schedule_draft_not_found");
    }
    if (draft.input) {
      await this.validateScheduleInput(draft.input);
    } else if (
      (draft.operation === "resume" || draft.operation === "run_once")
      && draft.scheduleId
    ) {
      const schedule = this.options.store.getSchedule(draft.scheduleId);
      if (!schedule) {
        throw new Error("schedule_not_found");
      }
      await this.validateScheduleInput(schedule);
    }
    return this.options.drafts.confirmDraft(input);
  }

  private async handleScheduleAction(
    scheduleId: string,
    action: "pause" | "resume" | "run-once",
    rawBody: unknown,
  ): Promise<ScheduleRouteResult> {
    const body = this.requireBody(rawBody);
    const expectedVersion = requiredVersion(body.expectedVersion);
    const current = this.options.store.getSchedule(scheduleId);
    if (!current) {
      throw new Error("schedule_not_found");
    }
    if (current.version !== expectedVersion) {
      throw new Error("schedule_version_conflict");
    }
    const now = this.now();
    if (action === "run-once") {
      await this.validateScheduleInput(current);
      const run = this.options.store.createRun({
        scheduleId,
        plannedAt: now.toISOString(),
        now: now.toISOString(),
      });
      this.options.engine.dispatchRun(run.id);
      return { statusCode: 202, body: { ok: true, run } };
    }
    if (action === "resume") {
      await this.validateScheduleInput(current);
    }
    const updated = this.options.store.updateSchedule(
      scheduleId,
      expectedVersion,
      (schedule) => ({
        ...schedule,
        status: action === "pause" ? "paused" : "active",
        nextRunAt: action === "pause"
          ? schedule.nextRunAt
          : computeNextRunAt(schedule.trigger, now),
      }),
    );
    this.options.engine.refresh();
    return { statusCode: 200, body: { ok: true, schedule: updated } };
  }

  private async executeInternalOperation(
    operation: ScheduleMcpOperation,
    sourceSessionId: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (operation === "list_schedules") {
      return this.options.store.listSchedules({
        status: args.status as ScheduleDefinition["status"] | undefined,
        executionMode:
          args.executionMode as ScheduleDefinition["executionMode"] | undefined,
        targetBotId: typeof args.targetBotId === "string" ? args.targetBotId : undefined,
        targetGroupId: typeof args.targetGroupId === "string" ? args.targetGroupId : undefined,
        search: typeof args.search === "string" ? args.search : undefined,
        offset: typeof args.offset === "number" ? args.offset : undefined,
        limit: typeof args.limit === "number" ? args.limit : undefined,
      });
    }
    if (operation === "get_schedule") {
      const schedule = this.options.store.getSchedule(
        requiredString(args.scheduleId, "schedule_not_found"),
      );
      if (!schedule) {
        throw new Error("schedule_not_found");
      }
      return schedule;
    }
    if (operation === "list_notification_channels") {
      const items = this.options.store.listChannels().map((channel) => ({
        id: channel.id,
        type: channel.type,
        name: channel.name,
        enabled: channel.enabled,
        status: channel.status,
        recipientConfigured: Boolean(channel.recipientId?.trim()),
      }));
      return { items, total: items.length };
    }
    if (operation === "list_schedule_options") return await this.options.getScheduleOptions?.() ?? { providers: [], channels: [] };
    const draftOperationByTool: Record<
      Exclude<
        ScheduleMcpOperation,
        "list_schedules" | "get_schedule" | "list_notification_channels" | "list_schedule_options"
      >,
      ScheduleDraftOperation
    > = {
      create_schedule_draft: "create",
      update_schedule_draft: "update",
      pause_schedule_draft: "pause",
      resume_schedule_draft: "resume",
      delete_schedule_draft: "delete",
      run_schedule_once_draft: "run_once",
    };
    const draftOperation = draftOperationByTool[operation];
    let normalizedInput = draftOperation === "create" || draftOperation === "update"
      ? parseScheduleInput(args.input, this.now())
      : undefined;
    if (normalizedInput) {
      normalizedInput = await this.prepareInput(normalizedInput, { sourceSessionId,
        existing: draftOperation === "update" && typeof args.scheduleId === "string" ? this.options.store.getSchedule(args.scheduleId) : undefined });
    }
    const draft = this.options.drafts.createDraft({
      operation: draftOperation,
      sourceSessionId,
      scheduleId: typeof args.scheduleId === "string" ? args.scheduleId : undefined,
      expectedVersion: typeof args.expectedVersion === "number"
        ? args.expectedVersion
        : undefined,
      input: normalizedInput,
    });
    return draftWithoutToken(draft);
  }

  private requireBody(value: unknown): Record<string, unknown> {
    if (!isRecord(value)) {
      throw new Error("invalid_request");
    }
    return value;
  }

  private requireIlinkClient(): ScheduleRouteIlinkClient {
    if (!this.ilinkClient) {
      throw new Error("ilink_client_unavailable");
    }
    return this.ilinkClient;
  }

  private async validateScheduleInput(input: ScheduleInput): Promise<void> {
    await this.options.validateScheduleInput?.(input);
  }

  private async prepareInput(input: ScheduleInput, context?: { sourceSessionId?: string; existing?: ScheduleInput }): Promise<ScheduleInput> {
    const prepared = await this.options.prepareScheduleInput?.(input, context) ?? input;
    await this.validateScheduleInput(prepared);
    return prepared;
  }

}
