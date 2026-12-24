import { createHash } from "node:crypto";
import type { TimelineItem } from "../agent-runtime-event.js";
import type {
  ApprovalPermissionMetadata,
  ApprovalResolveMode,
} from "../approval.js";
import type { ImportedSessionReplay } from "../codex-session-import.js";
import type { ServerMessage } from "../protocol.js";
import type { RemoteSession } from "../session.js";
import { asyncQuestionFields } from "../structured-input.js";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function truncateText(input: string, maxLength = 4000): string {
  if (input.length <= maxLength) {
    return input;
  }

  return `${input.slice(0, maxLength)}…`;
}

export function compactErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return truncateText(error.message, 500);
  }

  return truncateText(String(error), 500);
}

export function normalizeOptionalText(value: unknown, maxLength = 600): string | undefined {
  if (typeof value === "string") {
    const text = value.trim();
    return text.length > 0 ? truncateText(text, maxLength) : undefined;
  }

  if (isRecord(value) && typeof value.message === "string") {
    return normalizeOptionalText(value.message, maxLength);
  }

  return undefined;
}

export function firstText(
  source: Record<string, unknown>,
  keys: string[],
  maxLength = 600,
): string | undefined {
  for (const key of keys) {
    const text = normalizeOptionalText(source[key], maxLength);
    if (text) {
      return text;
    }
  }

  return undefined;
}

export function extractReplayHistoryText(replay: ImportedSessionReplay): string {
  const hasUserInputEvent = replay.events.some(
    (event) => event.type === "session-user-input",
  );
  const lines = hasUserInputEvent
    ? []
    : [`初始需求：${truncateText(replay.prompt, 1200)}`];

  for (const event of replay.events) {
    if (event.type === "session-user-input") {
      const prompt = (event.payload as { prompt?: unknown }).prompt;
      if (typeof prompt === "string" && prompt.trim().length > 0) {
        lines.push(`用户：${truncateText(prompt.trim(), 1200)}`);
      }
      continue;
    }

    if (event.type !== "session-output") {
      continue;
    }

    const payload = event.payload as {
      jsonPayload?: { item?: Record<string, unknown> };
    };
    const item = payload.jsonPayload?.item;
    if (!item) {
      continue;
    }

    if (item.type === "agentMessage" && typeof item.text === "string") {
      lines.push(`助手：${truncateText(item.text, 1600)}`);
      continue;
    }

    if (item.type === "commandExecution") {
      const command = typeof item.command === "string" ? item.command : "";
      const output =
        typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : "";
      lines.push(
        [
          command ? `命令：${truncateText(command, 800)}` : "",
          output ? `输出：${truncateText(output, 1200)}` : "",
        ]
          .filter((line) => line.length > 0)
          .join("\n"),
      );
    }
  }

  return truncateText(lines.filter((line) => line.length > 0).join("\n\n"), 12000);
}

export function buildBridgePrompt(replay: ImportedSessionReplay, userPrompt: string): string {
  return [
    "以下是从本机 Codex CLI / IDE 历史导入的最近上下文。请在这个上下文基础上继续当前任务。",
    "",
    extractReplayHistoryText(replay),
    "",
    "用户新的继续指令：",
    userPrompt,
  ].join("\n");
}

export function buildForkPrompt(session: RemoteSession, prompt?: string): string {
  const normalizedPrompt = prompt?.trim();
  if (normalizedPrompt) {
    return normalizedPrompt;
  }

  const latestPrompt =
    session.latestPrompt?.trim() ||
    session.prompt.trim() ||
    session.title.trim();
  return [
    "基于上一个不可恢复会话继续处理。",
    `原会话标题：${session.title}`,
    latestPrompt ? `最近需求：${latestPrompt}` : undefined,
    "请先快速恢复任务背景，再继续推进。",
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");
}

export function rebindReplayEvent(
  event: ServerMessage,
  sessionId: string,
): ServerMessage {
  const payload =
    event.payload && typeof event.payload === "object"
      ? {
          ...(event.payload as unknown as Record<string, unknown>),
          sessionId,
        }
      : event.payload;

  return {
    ...event,
    sessionId,
    payload,
  } as ServerMessage;
}

export function serverMessageDedupeKey(message: ServerMessage): string {
  return [
    message.type,
    message.sessionId ?? "",
    message.timestamp,
    JSON.stringify(message.payload ?? {}),
  ].join("\u0000");
}

export function messageTimestampMs(message: ServerMessage): number {
  const timestamp = Date.parse(message.timestamp);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export function extractCompletedAgentMessageText(message: ServerMessage): string | undefined {
  if (message.type !== "session-output" || !isRecord(message.payload)) {
    return undefined;
  }

  if (message.payload.eventType !== "item/completed") {
    return undefined;
  }

  const jsonPayload = message.payload.jsonPayload;
  if (!isRecord(jsonPayload) || !isRecord(jsonPayload.item)) {
    return undefined;
  }

  const item = jsonPayload.item;
  if (item.type !== "agentMessage" || typeof item.text !== "string") {
    return undefined;
  }

  const normalizedText = item.text.trim().replace(/\s+/gu, " ");
  return normalizedText.length > 0 ? normalizedText : undefined;
}

export function agentMessageSemanticDedupeKey(message: ServerMessage): string | undefined {
  const text = extractCompletedAgentMessageText(message);
  if (!text) {
    return undefined;
  }

  const hash = createHash("sha256").update(text).digest("hex");
  return `agentMessage:${hash}`;
}

export function mapTurnStatusToSessionStatus(
  turnStatus: unknown,
): RemoteSession["status"] {
  if (turnStatus === "failed") {
    return "failed";
  }

  if (turnStatus === "interrupted") {
    return "cancelled";
  }

  return "completed";
}

export function extractTurnId(params: Record<string, unknown>): string | undefined {
  if (typeof params.turnId === "string" && params.turnId.trim().length > 0) {
    return params.turnId;
  }

  const turn = params.turn;
  if (!isRecord(turn)) {
    return undefined;
  }
  return typeof turn.id === "string" && turn.id.trim().length > 0
    ? turn.id
    : undefined;
}

export function stringifyPayload(payload: unknown): string {
  return JSON.stringify(payload ?? {}, null, 0);
}

export function approvalPermissionMetadataFromRawEvent(
  rawEvent: Record<string, unknown>,
): ApprovalPermissionMetadata | undefined {
  const allowedDecisions = Array.isArray(rawEvent.allowedDecisions)
    ? rawEvent.allowedDecisions.filter(
        (value): value is ApprovalResolveMode =>
          value === "approved" || value === "always" || value === "rejected",
      )
    : undefined;
  const permissionMode = typeof rawEvent.permissionMode === "string"
    ? rawEvent.permissionMode
    : undefined;
  if (allowedDecisions === undefined && permissionMode === undefined) {
    return undefined;
  }
  const metadata: ApprovalPermissionMetadata = {};
  if (allowedDecisions !== undefined) metadata.allowedDecisions = allowedDecisions;
  if (permissionMode !== undefined) metadata.permissionMode = permissionMode;
  return metadata;
}

export function compactItemPayload(
  item: Record<string, unknown>,
): Record<string, unknown> {
  const type = String(item.type ?? "");
  const compact: Record<string, unknown> = {
    type,
    id: item.id,
    ...(type === "agentMessage" ? asyncQuestionFields(item) : {}),
  };

  if (typeof item.text === "string") {
    // 助手终态正文是历史恢复的唯一完整来源，不能沿用调试字段的长度限制。
    compact.text = type === "agentMessage" ? item.text : truncateText(item.text);
  }

  if (typeof item.phase === "string") {
    compact.phase = item.phase;
  }

  if (type === "contextCompaction") {
    // 可选字段兼容后续原生协议；当前无来源字段时保留“未知”，不推断自动压缩。
    if (["running", "completed", "failed", "cancelled"].includes(String(item.status))) compact.status = item.status;
    if (item.trigger === "auto" || item.trigger === "manual") compact.trigger = item.trigger;
    if (typeof item.error === "string") compact.error = truncateText(item.error, 2000);
  }

  if (typeof item.command === "string") {
    compact.command = truncateText(item.command, 1000);
  }

  if (typeof item.exitCode !== "undefined") {
    compact.exitCode = item.exitCode;
  }

  if (typeof item.aggregatedOutput === "string") {
    compact.aggregatedOutput = truncateText(item.aggregatedOutput);
  }

  if (Array.isArray(item.changes)) {
    compact.changes = item.changes;
  }

  if (typeof item.diff === "string") {
    compact.diff = truncateText(item.diff);
  }

  if (type === "subAgentActivity") {
    compact.kind = item.kind;
    compact.agentThreadId = item.agentThreadId;
    compact.agentPath = typeof item.agentPath === "string"
      ? truncateText(item.agentPath, 400)
      : item.agentPath;
  }

  return compact;
}

export function compactUnknownValue(value: unknown): unknown {
  if (typeof value === "string") {
    return truncateText(value, 2000);
  }

  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => compactUnknownValue(item));
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).slice(0, 40);
    return Object.fromEntries(
      entries.map(([key, current]) => [key, compactUnknownValue(current)]),
    );
  }

  return value;
}

export function compactSessionOutput(
  eventType: string | undefined,
  params: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!eventType) {
    return undefined;
  }

  if (eventType === "thread/tokenUsage/updated") {
    // 先保留底层 app-server 原始 token usage 事件，便于确认
    // 是否已经包含 context window / token 明细等字段。
    return params;
  }

  if (eventType === "item/agentMessage/delta") {
    return {
      threadId: params.threadId,
      turnId: params.turnId,
      itemId: params.itemId,
      delta: typeof params.delta === "string" ? truncateText(params.delta) : "",
    };
  }

  if (eventType === "item/completed") {
    const item = (params.item as Record<string, unknown> | undefined) ?? {};
    return {
      threadId: params.threadId,
      turnId: params.turnId,
      item: compactItemPayload(item),
      completedAtMs: params.completedAtMs,
    };
  }

  if (eventType === "item/started") {
    const item = (params.item as Record<string, unknown> | undefined) ?? {};
    if (item.type === "imageGeneration") {
      return {
        threadId: params.threadId,
        turnId: params.turnId,
        item: {
          type: item.type,
          id: item.id,
          status: item.status,
          revisedPrompt:
            typeof item.revisedPrompt === "string"
              ? truncateText(item.revisedPrompt, 2000)
              : undefined,
        },
        startedAtMs: params.startedAtMs,
      };
    }
  }

  if (eventType === "turn/diff/updated") {
    return {
      threadId: params.threadId,
      turnId: params.turnId,
      itemId: params.itemId,
      diff: typeof params.diff === "string" ? truncateText(params.diff) : "",
    };
  }

  if (eventType === "thread/status/changed") {
    return {
      threadId: params.threadId,
      status: params.status,
    };
  }

  if (eventType.startsWith("warning") || eventType.startsWith("error")) {
    return params;
  }

  // 默认保留一份紧凑版原始事件，供前端“详细事件”面板按需查看。
  return compactUnknownValue(params) as Record<string, unknown>;
}

export function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.map((item) => String(item));
}

export function isApprovalRequestMethod(method: string): boolean {
  // 兼容不同版本的 Codex app-server 协议。
  // 旧版本会发 item/*/requestApproval，新版本里也可能直接发 execCommandApproval / applyPatchApproval。
  return (
    method === "item/commandExecution/requestApproval" ||
    method === "item/fileChange/requestApproval" ||
    method === "item/permissions/requestApproval" ||
    method === "execCommandApproval" ||
    method === "applyPatchApproval" ||
    method.endsWith("/requestApproval") ||
    method.endsWith("Approval")
  );
}

export function codexApprovalRequestFamily(method: string): string {
  if (
    method === "execCommandApproval" ||
    method === "item/commandExecution/requestApproval"
  ) {
    return "command";
  }
  if (
    method === "applyPatchApproval" ||
    method === "item/fileChange/requestApproval"
  ) {
    return "file-change";
  }
  if (method === "item/permissions/requestApproval") {
    return "permissions";
  }
  return method;
}

export function canReuseCodexApproval(input: {
  priorRequestMethod: string | undefined;
  nextRequestMethod: string;
}): boolean {
  return Boolean(
    input.priorRequestMethod &&
    codexApprovalRequestFamily(input.priorRequestMethod) ===
      codexApprovalRequestFamily(input.nextRequestMethod),
  );
}

export function isTerminalTimelineItem(item: TimelineItem): boolean {
  if (item.kind === "assistant-message" || item.kind === "reasoning") {
    return item.status !== "streaming";
  }
  if (item.kind === "tool-call") {
    return item.status !== "running";
  }
  return true;
}
