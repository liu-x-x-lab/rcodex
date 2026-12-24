import { parseComputerAction, validComputerId } from "./computer-action.js";
import { ComputerUseError, computerUseErrorResponse } from "./computer-use-errors.js";
import { sanitizeCompletionSummary } from "./computer-use-provider-adapter.js";
import { normalizeComputerInitialUrl, type ComputerUseService } from "./computer-use-service.js";
import type { ComputerUseSnapshot, HumanInputRisk } from "./computer-use-session.js";
import type { ScreenFrame } from "../vm/vm-stream-protocol.js";
import type { BrowserMcpOperation, BrowserMcpPayloadResult } from "./browser-mcp-server.js";
import type { BrowserToolTokenRegistry, ResolvedBrowserToolScopeContext } from "./browser-tool-policy.js";

const INTERNAL_BROWSER_MCP_ROUTE_RE = /^\/internal\/computer-use\/mcp\/([a-z0-9_]+)$/;
const TERMINAL_STATES = new Set(["completed", "failed", "expired", "stopped"]);
const VALID_RISKS = new Set<HumanInputRisk>(["login", "mfa", "captcha", "payment", "download", "user_request"]);
const VIEWPORT = { width: 1280, height: 900 } as const;
const MAX_RETURN_FRAME_BYTES = 512 * 1024;
const DEFAULT_OPEN_WAIT_MS = 1000;
const DEFAULT_NAVIGATE_WAIT_MS = 1200;
const DEFAULT_HUMAN_TIMEOUT_SECONDS = 300;
const MIN_HUMAN_TIMEOUT_SECONDS = 30;
const MAX_HUMAN_TIMEOUT_SECONDS = 600;
const DEFAULT_PROGRESS_HEARTBEAT_MS = 10_000;

const PROGRESS_MESSAGE_BY_STATUS: Record<string, string> = {
  waiting_user: "等待人工接管确认",
  user_control: "用户人工操作中",
  handoff_back: "正在交还控制权给智能体",
  agent_running: "已交还控制权，继续操作",
  completed: "浏览器任务已完成",
  failed: "浏览器任务已失败",
  expired: "浏览器任务已超时",
  stopped: "浏览器任务已停止",
};

export function isInternalBrowserMcpRoute(pathname: string): boolean {
  return pathname.startsWith("/internal/computer-use/mcp/");
}

export function parseInternalBrowserMcpAction(pathname: string): string | undefined {
  const match = INTERNAL_BROWSER_MCP_ROUTE_RE.exec(pathname);
  return match?.[1];
}

function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) return false;
  const normalized = remoteAddress.trim();
  return normalized === "127.0.0.1"
    || normalized === "::1"
    || normalized === "::ffff:127.0.0.1";
}

function bearerToken(authorization: string | undefined): string | undefined {
  if (!authorization) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  return match?.[1]?.trim();
}

function isSensitiveStatus(snapshot: ComputerUseSnapshot): boolean {
  return snapshot.sensitiveInput || snapshot.status === "waiting_user" || snapshot.status === "user_control";
}

function formatFrameImage(frame: ScreenFrame): { mimeType: string; dataBase64: string } {
  const bytes = Buffer.byteLength(frame.dataBase64, "base64");
  if (!frame.dataBase64 || bytes > MAX_RETURN_FRAME_BYTES) {
    throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
  }
  return {
    mimeType: "image/jpeg",
    dataBase64: frame.dataBase64,
  };
}

function parseWaitMs(raw: unknown, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 200 || raw > 5000) {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  return raw;
}

function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new Error("browser_action_cancelled"));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("browser_action_cancelled"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface BrowserMcpRouteServiceOptions {
  computerUseService: ComputerUseService;
  tokenRegistry: BrowserToolTokenRegistry;
  progressHeartbeatMs?: number;
  now?: () => number;
}

export interface BrowserMcpRouteResult {
  statusCode: number;
  body: {
    ok: boolean;
    result?: unknown;
    error?: string;
    computerSessionId?: string;
    status?: string;
  };
}

export class BrowserMcpRouteService {
  private readonly now: () => number;
  private readonly progressHeartbeatMs: number;
  private readonly activeHumanWaiters = new Map<string, AbortController>();

  constructor(private readonly options: BrowserMcpRouteServiceOptions) {
    this.now = options.now ?? Date.now;
    this.progressHeartbeatMs = Math.max(200, options.progressHeartbeatMs ?? DEFAULT_PROGRESS_HEARTBEAT_MS);
  }

  abortGatewaySessionRuns(gatewaySessionId: string): void {
    const key = gatewaySessionId.trim();
    const controller = this.activeHumanWaiters.get(key);
    if (controller) controller.abort();
  }

  async handleInternal(input: {
    action: string;
    remoteAddress?: string;
    authorization?: string;
    body: unknown;
    signal?: AbortSignal;
    onProgress?: (event: { progress: number; message: string; status: string }) => void;
  }): Promise<BrowserMcpRouteResult> {
    if (!isLoopbackAddress(input.remoteAddress)) {
      return { statusCode: 403, body: { ok: false, error: "loopback_required" } };
    }
    if (!input.body || typeof input.body !== "object" || Array.isArray(input.body)) {
      return { statusCode: 400, body: { ok: false, error: "invalid_request" } };
    }

    const body = input.body as Record<string, unknown>;
    const sourceSessionId = typeof body.sourceSessionId === "string" ? body.sourceSessionId.trim() : "";
    if (!sourceSessionId) {
      return { statusCode: 400, body: { ok: false, error: "browser_tool_session_required" } };
    }

    const token = bearerToken(input.authorization);
    const scope = this.options.tokenRegistry.validate(token, sourceSessionId);
    if (!scope) {
      return { statusCode: 401, body: { ok: false, error: "browser_tool_unauthorized" } };
    }

    const capabilities = await this.options.computerUseService.capabilities();
    if (!capabilities.enabled || !capabilities.available) {
      return { statusCode: 503, body: { ok: false, error: "COMPUTER_USE_UNAVAILABLE" } };
    }

    const action = input.action.trim() as BrowserMcpOperation;
    if (![
      "browser_open",
      "browser_navigate",
      "browser_screenshot",
      "browser_act",
      "browser_request_human",
      "browser_status",
      "browser_close",
    ].includes(action)) {
      return { statusCode: 404, body: { ok: false, error: "browser_tool_operation_unsupported" } };
    }

    const args = body.arguments && typeof body.arguments === "object" && !Array.isArray(body.arguments)
      ? (body.arguments as Record<string, unknown>)
      : {};

    try {
      if (action === "browser_open") {
        return { statusCode: 200, body: { ok: true, result: await this.handleOpen(scope, args, input.signal) } };
      }
      if (action === "browser_navigate") {
        return { statusCode: 200, body: { ok: true, result: await this.handleNavigate(scope, args) } };
      }
      if (action === "browser_screenshot") {
        return { statusCode: 200, body: { ok: true, result: await this.handleScreenshot(scope, args) } };
      }
      if (action === "browser_act") {
        return { statusCode: 200, body: { ok: true, result: await this.handleAct(scope, args) } };
      }
      if (action === "browser_request_human") {
        return {
          statusCode: 200,
          body: { ok: true, result: await this.handleRequestHuman(scope, args, input.signal, input.onProgress) },
        };
      }
      if (action === "browser_status") {
        return { statusCode: 200, body: { ok: true, result: this.handleStatus(scope, args) } };
      }
      return { statusCode: 200, body: { ok: true, result: await this.handleClose(scope, args) } };
    } catch (error) {
      if (error instanceof ComputerUseError) {
        const mapped = computerUseErrorResponse(error);
        const active = error.code === "COMPUTER_USE_BUSY"
          ? this.options.computerUseService.getActive(scope.ownerId, scope.gatewaySessionId)
          : undefined;
        return {
          statusCode: mapped.status,
          body: {
            ok: false,
            error: mapped.body.error,
            ...(active ? { computerSessionId: active.sessionId, status: active.status } : {}),
          },
        };
      }
      const msg = error instanceof Error ? error.message : "browser_tool_failed";
      return { statusCode: 400, body: { ok: false, error: msg } };
    }
  }

  private requireControllableSession(scope: ResolvedBrowserToolScopeContext) {
    const active = this.options.computerUseService.getActive(scope.ownerId, scope.gatewaySessionId);
    if (!active) {
      throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    }
    if (isSensitiveStatus(active)) {
      throw new ComputerUseError("COMPUTER_USE_SENSITIVE_INPUT_BLOCKED");
    }
    if (active.status !== "agent_running") {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    return this.options.computerUseService.get(scope.ownerId, active.sessionId).session;
  }

  private async navigateViaAddressBar(
    session: ReturnType<ComputerUseService["get"]>["session"],
    url: string,
    waitMs: number,
  ): Promise<ScreenFrame> {
    await session.agentAct({ type: "keypress", keys: ["Control", "l"] }, { captureAfter: false });
    await session.agentAct({ type: "wait", milliseconds: 80 }, { captureAfter: false });
    await session.agentAct({ type: "type", text: url }, { captureAfter: false });
    await session.agentAct({ type: "keypress", keys: ["Enter"] }, { captureAfter: false });
    const captured = await session.agentAct({ type: "wait", milliseconds: waitMs }, { captureAfter: true });
    return captured ?? await session.agentObserve({ fresh: true });
  }

  private async handleOpen(
    scope: ResolvedBrowserToolScopeContext,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<BrowserMcpPayloadResult> {
    const url = normalizeComputerInitialUrl(args.url);
    const waitMs = parseWaitMs(args.waitMs, DEFAULT_OPEN_WAIT_MS);
    const existing = this.options.computerUseService.getActive(scope.ownerId, scope.gatewaySessionId);

    if (existing) {
      if (isSensitiveStatus(existing)) {
        throw new ComputerUseError("COMPUTER_USE_SENSITIVE_INPUT_BLOCKED");
      }
      if (existing.status === "created") {
        await this.options.computerUseService.start(scope.ownerId, existing.sessionId);
      } else if (existing.status !== "agent_running") {
        throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
      }
      const handle = this.options.computerUseService.get(scope.ownerId, existing.sessionId);
      const frame = url
        ? await this.navigateViaAddressBar(handle.session, url, waitMs)
        : await handle.session.agentObserve({ fresh: true });
      const snap = handle.session.snapshot();
      return {
        meta: {
          computerSessionId: snap.sessionId,
          status: snap.status,
          control: snap.control,
          reused: true,
          ...(url ? { url } : {}),
          viewport: { width: frame.width, height: frame.height },
        },
        image: formatFrameImage(frame),
      };
    }

    const created = await this.options.computerUseService.create(scope.ownerId, {
      gatewaySessionId: scope.gatewaySessionId,
      mode: "direct",
      ...(url ? { initialUrl: url } : {}),
      networkPolicy: { allowedHosts: [] },
      persistentBrowserSpaceId: null,
    }, scope.taskBotId ? { taskBotId: scope.taskBotId } : undefined);
    try {
      await this.options.computerUseService.start(scope.ownerId, created.sessionId);
      await delayWithSignal(waitMs, signal);
      const handle = this.options.computerUseService.get(scope.ownerId, created.sessionId);
      const frame = await handle.session.agentObserve({ fresh: true });
      const snap = handle.session.snapshot();
      return {
        meta: {
          computerSessionId: snap.sessionId,
          status: snap.status,
          control: snap.control,
          reused: false,
          ...(url ? { url } : {}),
          viewport: { width: frame.width, height: frame.height },
        },
        image: formatFrameImage(frame),
      };
    } catch (error) {
      await this.options.computerUseService.remove(scope.ownerId, created.sessionId).catch(() => undefined);
      throw error;
    }
  }

  private async handleNavigate(
    scope: ResolvedBrowserToolScopeContext,
    args: Record<string, unknown>,
  ): Promise<BrowserMcpPayloadResult> {
    if (typeof args.url !== "string" || !args.url.trim()) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    const url = normalizeComputerInitialUrl(args.url);
    if (!url) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    const waitMs = parseWaitMs(args.waitMs, DEFAULT_NAVIGATE_WAIT_MS);
    const session = this.requireControllableSession(scope);
    const frame = await this.navigateViaAddressBar(session, url, waitMs);
    const snap = session.snapshot();
    return {
      meta: {
        computerSessionId: snap.sessionId,
        status: snap.status,
        control: snap.control,
        url,
        viewport: { width: frame.width, height: frame.height },
      },
      image: formatFrameImage(frame),
    };
  }

  private async handleScreenshot(
    scope: ResolvedBrowserToolScopeContext,
    args: Record<string, unknown>,
  ): Promise<BrowserMcpPayloadResult> {
    let region: [number, number, number, number] | undefined;
    if (args.region !== undefined) {
      if (!Array.isArray(args.region) || args.region.length !== 4
        || !args.region.every((n) => typeof n === "number" && Number.isInteger(n))) {
        throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
      }
      const [x, y, width, height] = args.region as [number, number, number, number];
      if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > VIEWPORT.width || y + height > VIEWPORT.height) {
        throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
      }
      region = [x, y, width, height];
    }
    const session = this.requireControllableSession(scope);
    const frame = await session.agentObserve({ fresh: true, ...(region ? { region } : {}) });
    const snap = session.snapshot();
    return {
      meta: {
        computerSessionId: snap.sessionId,
        status: snap.status,
        control: snap.control,
        ...(region ? { region } : {}),
        viewport: { width: frame.width, height: frame.height },
      },
      image: formatFrameImage(frame),
    };
  }

  private async handleAct(
    scope: ResolvedBrowserToolScopeContext,
    args: Record<string, unknown>,
  ): Promise<BrowserMcpPayloadResult> {
    const rawAction = typeof args.action === "string" ? args.action : "";
    let mapped: Record<string, unknown>;
    switch (rawAction) {
      case "click":
        mapped = { type: "left_click", coordinate: [args.x, args.y] };
        break;
      case "double_click":
      case "right_click":
        mapped = { type: rawAction, coordinate: [args.x, args.y] };
        break;
      case "drag":
        mapped = { type: "drag", start: [args.x, args.y], end: [args.endX, args.endY] };
        break;
      case "scroll":
        mapped = { type: "scroll", direction: args.direction, amount: args.amount };
        break;
      case "type":
        mapped = { type: "type", text: args.text };
        break;
      case "keypress":
        mapped = { type: "keypress", keys: args.keys };
        break;
      case "wait":
        mapped = { type: "wait", milliseconds: args.milliseconds };
        break;
      default:
        throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    const validated = parseComputerAction(mapped, VIEWPORT);
    if (args.includeScreenshot !== undefined && typeof args.includeScreenshot !== "boolean") {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    const includeScreenshot = args.includeScreenshot !== false;

    const session = this.requireControllableSession(scope);
    const frame = await session.agentAct(validated, { captureAfter: includeScreenshot });
    const snap = session.snapshot();
    return {
      meta: {
        computerSessionId: snap.sessionId,
        status: snap.status,
        control: snap.control,
        action: rawAction,
        ok: true,
        viewport: frame ? { width: frame.width, height: frame.height } : VIEWPORT,
      },
      ...(frame ? { image: formatFrameImage(frame) } : {}),
    };
  }

  private async handleRequestHuman(
    scope: ResolvedBrowserToolScopeContext,
    args: Record<string, unknown>,
    externalSignal?: AbortSignal,
    onProgress?: (event: { progress: number; message: string; status: string }) => void,
  ): Promise<BrowserMcpPayloadResult> {
    const risk = args.risk as HumanInputRisk;
    if (typeof args.risk !== "string" || !VALID_RISKS.has(risk)) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    if (args.reason !== undefined && typeof args.reason !== "string") {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    const reason = sanitizeCompletionSummary(args.reason)?.slice(0, 200);
    const timeoutSecondsRaw = args.timeoutSeconds === undefined
      ? DEFAULT_HUMAN_TIMEOUT_SECONDS
      : args.timeoutSeconds;
    if (typeof timeoutSecondsRaw !== "number" || !Number.isInteger(timeoutSecondsRaw)
      || timeoutSecondsRaw < MIN_HUMAN_TIMEOUT_SECONDS || timeoutSecondsRaw > MAX_HUMAN_TIMEOUT_SECONDS) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    if (this.activeHumanWaiters.has(scope.gatewaySessionId)) {
      throw new ComputerUseError("COMPUTER_USE_BUSY");
    }

    const active = this.options.computerUseService.getActive(scope.ownerId, scope.gatewaySessionId);
    if (!active) {
      throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    }
    const handle = this.options.computerUseService.get(scope.ownerId, active.sessionId);
    if (active.status === "agent_running") {
      await handle.session.requestHumanInput(risk);
    } else if (active.status !== "waiting_user" && active.status !== "user_control") {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }

    const startedAtMs = this.now();
    const waiterController = new AbortController();
    this.activeHumanWaiters.set(scope.gatewaySessionId, waiterController);
    const forwardAbort = () => waiterController.abort();
    externalSignal?.addEventListener("abort", forwardAbort, { once: true });

    try {
      const outcome = await this.waitForHumanReturn({
        ownerId: scope.ownerId,
        sessionId: active.sessionId,
        fallbackReason: reason,
        startedAtMs,
        timeoutMs: timeoutSecondsRaw * 1000,
        signal: waiterController.signal,
        onProgress,
      });
      if (outcome.resumed) {
        const frame = await handle.session.agentObserve({ fresh: true });
        return {
          meta: {
            computerSessionId: active.sessionId,
            status: "resumed",
            ...(reason ? { reason } : {}),
            elapsedMs: outcome.elapsedMs,
            viewport: { width: frame.width, height: frame.height },
          },
          image: formatFrameImage(frame),
        };
      }
      // 超时 / 终态 / 用户未交还：绝不附带任何截屏，防止敏感输入期泄漏画面。
      return {
        meta: {
          computerSessionId: active.sessionId,
          status: outcome.status,
          reason: outcome.reason,
          elapsedMs: outcome.elapsedMs,
        },
      };
    } finally {
      externalSignal?.removeEventListener("abort", forwardAbort);
      if (this.activeHumanWaiters.get(scope.gatewaySessionId) === waiterController) {
        this.activeHumanWaiters.delete(scope.gatewaySessionId);
      }
    }
  }

  private waitForHumanReturn(input: {
    ownerId: string;
    sessionId: string;
    fallbackReason?: string;
    startedAtMs: number;
    timeoutMs: number;
    signal: AbortSignal;
    onProgress?: (event: { progress: number; message: string; status: string }) => void;
  }): Promise<{ resumed: true; elapsedMs: number } | { resumed: false; status: string; reason: string; elapsedMs: number }> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let progressCount = 0;
      let lastStatus = "";
      let unsubscribe: (() => void) | undefined;
      let deadlineTimer: NodeJS.Timeout | undefined;
      let heartbeatTimer: NodeJS.Timeout | undefined;

      const finish = (
        result: { ok: true; value: { resumed: true; elapsedMs: number } | { resumed: false; status: string; reason: string; elapsedMs: number } }
          | { ok: false; error: Error },
      ) => {
        if (settled) return;
        settled = true;
        unsubscribe?.();
        if (deadlineTimer) clearTimeout(deadlineTimer);
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        input.signal.removeEventListener("abort", onAbort);
        if (result.ok) resolve(result.value);
        else reject(result.error);
      };

      const emitProgress = (snapshot: ComputerUseSnapshot, force = false) => {
        if (!input.onProgress) return;
        if (!force && snapshot.status === lastStatus) return;
        lastStatus = snapshot.status;
        progressCount += 1;
        const baseMsg = PROGRESS_MESSAGE_BY_STATUS[snapshot.status] ?? snapshot.status;
        const message = snapshot.reason ? `${baseMsg}：${snapshot.reason}` : baseMsg;
        input.onProgress({ progress: progressCount, message, status: snapshot.status });
      };

      const handleSnapshot = (snapshot: ComputerUseSnapshot) => {
        const elapsedMs = Math.max(0, this.now() - input.startedAtMs);
        if (snapshot.status === "agent_running" && !snapshot.sensitiveInput) {
          emitProgress(snapshot);
          finish({ ok: true, value: { resumed: true, elapsedMs } });
          return;
        }
        if (TERMINAL_STATES.has(snapshot.status)) {
          finish({
            ok: true,
            value: {
              resumed: false,
              status: snapshot.status,
              reason: snapshot.reason ?? input.fallbackReason ?? "浏览器会话已结束",
              elapsedMs,
            },
          });
          return;
        }
        emitProgress(snapshot);
      };

      // AbortSignal 仅中止挂起等待，不自动销毁仍在等待人工操作中的浏览器 VM。
      const onAbort = () => {
        finish({ ok: false, error: new Error("browser_human_wait_cancelled") });
      };

      if (input.signal.aborted) {
        onAbort();
        return;
      }
      input.signal.addEventListener("abort", onAbort, { once: true });

      unsubscribe = this.options.computerUseService.subscribeSession(
        input.ownerId,
        input.sessionId,
        handleSnapshot,
      );

      try {
        const current = this.options.computerUseService.getSnapshot(input.ownerId, input.sessionId);
        handleSnapshot(current);
      } catch (error) {
        finish({ ok: false, error: error instanceof Error ? error : new ComputerUseError("COMPUTER_USE_NOT_FOUND") });
        return;
      }
      if (settled) return;

      heartbeatTimer = setInterval(() => {
        if (settled) return;
        try {
          const snap = this.options.computerUseService.getSnapshot(input.ownerId, input.sessionId);
          emitProgress(snap, true);
        } catch {
          // 忽略瞬断
        }
      }, this.progressHeartbeatMs);
      heartbeatTimer.unref?.();

      deadlineTimer = setTimeout(() => {
        if (settled) return;
        const elapsedMs = Math.max(0, this.now() - input.startedAtMs);
        try {
          const snap = this.options.computerUseService.getSnapshot(input.ownerId, input.sessionId);
          if (snap.status === "agent_running" && !snap.sensitiveInput) {
            finish({ ok: true, value: { resumed: true, elapsedMs } });
            return;
          }
          finish({
            ok: true,
            value: {
              resumed: false,
              status: snap.status,
              reason: snap.reason ?? input.fallbackReason ?? "等待人工在右侧浏览器完成操作并交还",
              elapsedMs,
            },
          });
        } catch {
          finish({ ok: false, error: new ComputerUseError("COMPUTER_USE_NOT_FOUND") });
        }
      }, input.timeoutMs);
    });
  }

  private handleStatus(
    scope: ResolvedBrowserToolScopeContext,
    args: Record<string, unknown>,
  ): BrowserMcpPayloadResult {
    const requestedId = args.computerSessionId;
    let snapshot: ComputerUseSnapshot | null = null;
    if (requestedId !== undefined) {
      if (!validComputerId(requestedId)) {
        throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
      }
      const candidate = this.options.computerUseService.getSnapshot(scope.ownerId, requestedId);
      if (candidate.gatewaySessionId !== scope.gatewaySessionId) {
        throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
      }
      snapshot = candidate;
    } else {
      snapshot = this.options.computerUseService.findLatestForGatewaySession(
        scope.ownerId,
        scope.gatewaySessionId,
      );
    }

    if (!snapshot) {
      return { meta: { active: false, viewport: VIEWPORT } };
    }
    return {
      meta: {
        active: !TERMINAL_STATES.has(snapshot.status),
        computerSessionId: snapshot.sessionId,
        status: snapshot.status,
        control: snapshot.control,
        ...(snapshot.reason ? { reason: snapshot.reason } : {}),
        viewport: VIEWPORT,
      },
    };
  }

  private async handleClose(
    scope: ResolvedBrowserToolScopeContext,
    args: Record<string, unknown>,
  ): Promise<BrowserMcpPayloadResult> {
    const requestedId = args.computerSessionId;
    let targetId: string | undefined;
    if (requestedId !== undefined) {
      if (!validComputerId(requestedId)) {
        throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
      }
      const snapshot = this.options.computerUseService.getSnapshot(scope.ownerId, requestedId);
      if (snapshot.gatewaySessionId !== scope.gatewaySessionId) {
        throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
      }
      targetId = snapshot.sessionId;
    } else {
      targetId = this.options.computerUseService.getActive(scope.ownerId, scope.gatewaySessionId)?.sessionId;
    }

    if (!targetId) {
      return { meta: { stopped: false } };
    }
    await this.options.computerUseService.remove(scope.ownerId, targetId);
    return { meta: { stopped: true, computerSessionId: targetId } };
  }
}
