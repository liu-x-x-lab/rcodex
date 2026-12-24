import { isAcpSessionProvider } from "./acp/acp-provider-catalog.js";
import type {
  ApprovalPermissionMetadata,
  ApprovalRequest,
  ApprovalResolveMode,
} from "./approval.js";
import type {
  ServerMessage,
  SessionOutputPayload,
  SessionSubagentOutputPayload,
} from "./protocol.js";

export interface ClientEventViewOptions {
  includeRaw: boolean;
  includeAgentTimeline?: boolean;
  /**
   * 查询传统事件中的 item 是否已经进入统一 Agent Timeline。
   * 调用方应提供请求内缓存，避免同一 item 的大量 delta 重复访问持久层。
   */
  hasMaterializedTimelineItem?: (itemId: string) => boolean;
}

const MAX_COMPACT_TEXT_BYTES = 12_000;
const COMPACT_TRUNCATION_NOTICE = "\n\n[truncated by gateway compact mode]";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function pickFields(
  source: Record<string, unknown>,
  keys: string[],
): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const key of keys) {
    if (typeof source[key] !== "undefined") {
      next[key] = source[key];
    }
  }
  return next;
}

function pickCompactTextFields(
  source: Record<string, unknown>,
  keys: string[],
): Record<string, unknown> {
  const next = pickFields(source, keys);
  for (const key of keys) {
    if (typeof next[key] === "string") {
      next[key] = truncateText(next[key]);
    }
  }
  return next;
}

function sanitizeApprovalPermissionMetadata(
  value: unknown,
): ApprovalPermissionMetadata | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const allowedDecisions = Array.isArray(value.allowedDecisions)
    ? value.allowedDecisions.filter(
        (decision): decision is ApprovalResolveMode =>
          decision === "approved" || decision === "always" || decision === "rejected",
      )
    : undefined;
  const permissionMode = typeof value.permissionMode === "string"
    ? value.permissionMode
    : undefined;
  if (allowedDecisions === undefined && permissionMode === undefined) {
    return undefined;
  }
  const metadata: ApprovalPermissionMetadata = {};
  if (allowedDecisions !== undefined) metadata.allowedDecisions = allowedDecisions;
  if (permissionMode !== undefined) metadata.permissionMode = permissionMode;
  return metadata;
}

function truncateText(
  value: unknown,
  maxBytes = MAX_COMPACT_TEXT_BYTES,
): unknown {
  if (typeof value !== "string") {
    return value;
  }

  const bytes = Buffer.byteLength(value, "utf-8");
  if (bytes <= maxBytes) {
    return value;
  }

  let next = "";
  let nextBytes = 0;
  for (const character of value) {
    const characterBytes = Buffer.byteLength(character, "utf-8");
    if (nextBytes + characterBytes > maxBytes) {
      break;
    }
    next += character;
    nextBytes += characterBytes;
  }

  return `${next}${COMPACT_TRUNCATION_NOTICE}`;
}

function compactToolValue(value: unknown): unknown {
  if (typeof value === "string") return truncateText(value);
  if (value === undefined) return undefined;
  // 小入参保留结构；超大结构降为有界 JSON 预览，避免对象绕过文本截断。
  const serialized = JSON.stringify(value);
  return serialized && Buffer.byteLength(serialized, "utf8") > MAX_COMPACT_TEXT_BYTES
    ? truncateText(serialized)
    : value;
}

function compactItemPayload(item: unknown): unknown {
  if (!isRecord(item)) {
    return item;
  }

  const compacted = pickFields(item, [
    "type",
    "id",
    "text",
    "contentBlocks",
    "phase",
    "command",
    "exitCode",
    "status",
    "aggregatedOutput",
    "changes",
    "diff",
    "kind",
    "agentThreadId",
    "agentPath",
    "textTruncated", "textChars", "textContent",
    // 子任务结构化快照已在 Claude 路由中安全限额，普通客户端也必须保留。
    "timelineItem",
  ]);

  if (item.type === "claudeTool") {
    Object.assign(compacted, pickCompactTextFields(item, ["toolName"]));
    for (const key of ["input", "output"]) {
      if (item[key] !== undefined) compacted[key] = compactToolValue(item[key]);
    }
  }
  if (typeof compacted.command === "string") {
    compacted.command = truncateText(compacted.command);
  }

  if (item.type === "contextCompaction") {
    Object.assign(compacted, pickFields(item, ["status", "trigger", "error", "summary", "summaryTruncated", "summaryContent", "tokensBefore"]));
  }
  if (item.type === "reasoning") {
    // 只透出可读摘要与明文思考段落，严禁下发加密推理负载。
    if (typeof item.summary === "string") {
      compacted.summary = truncateText(item.summary);
    } else if (Array.isArray(item.summary)) {
      compacted.summary = item.summary
        .slice(0, 32)
        .map((entry) => {
          if (typeof entry === "string") return truncateText(entry, 4000);
          if (isRecord(entry) && typeof entry.text === "string") return truncateText(entry.text, 4000);
          return undefined;
        })
        .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
    }
    if (typeof item.content === "string") {
      compacted.content = truncateText(item.content);
    } else if (Array.isArray(item.content)) {
      compacted.content = item.content
        .slice(0, 32)
        .map((entry) => {
          if (typeof entry === "string") return truncateText(entry, 4000);
          if (isRecord(entry) && typeof entry.text === "string") return truncateText(entry.text, 4000);
          return undefined;
        })
        .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
    }
  }

  if (typeof compacted.aggregatedOutput === "string") {
    compacted.aggregatedOutput = truncateText(compacted.aggregatedOutput);
  }
  if (typeof compacted.diff === "string") {
    compacted.diff = truncateText(compacted.diff);
  }
  if (Array.isArray(compacted.changes)) {
    compacted.changes = compacted.changes.map((change) => {
      if (!isRecord(change)) {
        return change;
      }

      return {
        ...change,
        diff: truncateText(change.diff),
      };
    });
  }

  return compacted;
}

function compactAntigravityToolItem(item: unknown): Record<string, unknown> | undefined {
  if (!isRecord(item) || (item.type !== "commandExecution" && item.type !== "dynamicToolCall")) return undefined;
  const next = pickCompactTextFields(item, ["id", "type", "kind", "title", "status", "output", "toolType", "command", "exitCode"]);
  if (Array.isArray(item.details)) next.details = item.details.slice(0, 256).filter(isRecord).map((detail) => ({
    ...pickCompactTextFields(detail, ["key", "title", "body", "format", "path"]),
    ...pickFields(detail, ["truncated", "content"]),
  }));
  if (Array.isArray(item.changes)) next.changes = item.changes.slice(0, 128).filter(isRecord).map((change) =>
    pickFields(change, ["path", "status", "diff", "diffTruncated", "diffContentRef", "insertions", "deletions"]));
  return next;
}

/** 判断事件载荷是否来自统一 ACP 协议族（兼容仅带历史 sourceProvider 的旧事件）。 */
function isAcpEventPayload(jsonPayload: Record<string, unknown>): boolean {
  return (
    jsonPayload.sourceProtocol === "acp"
    || isAcpSessionProvider(
      typeof jsonPayload.sourceProvider === "string" ? jsonPayload.sourceProvider : undefined,
    )
  );
}

/** 统一 ACP 协议工具项同构，共用同一压缩投影。 */
function compactAcpToolItem(
  jsonPayload: Record<string, unknown>,
  item: unknown,
): Record<string, unknown> | undefined {
  return isAcpEventPayload(jsonPayload) ? compactAntigravityToolItem(item) : undefined;
}

function sanitizeSessionOutputPayload<
  TPayload extends SessionOutputPayload | SessionSubagentOutputPayload,
>(payload: TPayload): TPayload {
  const jsonPayload = payload.jsonPayload;
  if (!jsonPayload) {
    return {
      ...payload,
      chunk: truncateText(payload.chunk) as string | undefined,
    } as TPayload;
  }

  const baseFields = pickFields(jsonPayload, [
    "threadId",
    "turnId",
    "itemId",
    "sourceProtocol",
    "sourceProvider",
  ]);
  const isAcpPayload = isAcpEventPayload(jsonPayload);
  const antigravityToolItem = compactAcpToolItem(jsonPayload, jsonPayload.item);
  let nextJsonPayload: Record<string, unknown>;
  let nextChunk: string | undefined;

  switch (payload.eventType) {
    case "provider/contextInjected":
      // 上下文注入只允许来源摘要进入普通客户端，正文、系统提示和技能条目保持服务端可见。
      nextJsonPayload = pickCompactTextFields(jsonPayload, [
        "sourceProvider",
        "contextType",
        "label",
        ...(jsonPayload.contextType === "skill-invocation" ? [] : ["path"]),
        "itemId",
        "turnId",
      ]);
      break;
    case "item/started":
    case "item/updated":
      if (antigravityToolItem) {
        nextJsonPayload = { ...baseFields, item: antigravityToolItem };
        break;
      }
      // DSH 已在 Provider 边界完成安全规范化；这里显式放行 Console 渲染需要的固定字段。
      nextJsonPayload = pickCompactTextFields(jsonPayload, [
        "sourceProvider",
        "turnId",
        "itemId",
        "itemType",
        "toolName",
        "summary",
        "command",
        "path",
      ]);
      if (isRecord(jsonPayload.item) && (
        jsonPayload.item.type === 'contextCompaction'
        || (jsonPayload.sourceProvider === 'claude-code'
          && ['claudeTool', 'commandExecution'].includes(String(jsonPayload.item.type)))
        || (jsonPayload.sourceProvider === 'deepseek-harness'
          && ['dynamicToolCall', 'commandExecution'].includes(String(jsonPayload.item.type)))
      )) {
        // 子详情的 started 与 completed 共用 item 协议，不能只保留终态。
        Object.assign(nextJsonPayload, baseFields);
        nextJsonPayload.item = compactItemPayload(jsonPayload.item);
      }
      break;
    case 'item/reasoning/textDelta':
      nextChunk = truncateText(payload.chunk) as string | undefined;
      nextJsonPayload = {
        ...baseFields,
        delta: truncateText(typeof jsonPayload.delta === 'string' ? jsonPayload.delta : payload.chunk),
      };
      break;
    case 'item/reasoning/summaryTextDelta':
      nextChunk = truncateText(payload.chunk) as string | undefined;
      nextJsonPayload = {
        ...baseFields,
        delta: truncateText(typeof jsonPayload.delta === 'string' ? jsonPayload.delta : payload.chunk),
      };
      break;
    case 'item/reasoning/completed':
      nextJsonPayload = pickFields(jsonPayload, ['sourceProvider', 'turnId', 'itemId', 'text', 'status', 'textTruncated', 'textChars', 'textContent']);
      break;
    case 'turn/plan/updated': {
      const sourceSteps = Array.isArray(jsonPayload.plan)
        ? jsonPayload.plan
        : Array.isArray(jsonPayload.steps)
          ? jsonPayload.steps
          : [];
      const plan = sourceSteps
        .slice(0, 256)
        .filter(isRecord)
        .map((entry) => ({
          step: truncateText(typeof entry.step === 'string' ? entry.step : entry.content, 4000),
          status: typeof entry.status === 'string' ? entry.status : 'pending',
        }))
        .filter((entry) => typeof entry.step === 'string' && entry.step.trim().length > 0);
      nextJsonPayload = {
        ...baseFields,
        ...(typeof jsonPayload.explanation === 'string' ? { explanation: truncateText(jsonPayload.explanation, 1000) } : {}),
        plan,
      };
      break;
    }
    case 'antigravity/notice':
    case 'deveco-code/notice':
      nextJsonPayload = {
        ...baseFields,
        ...pickCompactTextFields(jsonPayload, ['message', 'noticeKind']),
      };
      break;
    case 'pi-agent/toolSnapshot':
      nextJsonPayload = pickFields(jsonPayload, ['turnId', 'itemId', 'toolName', 'command', 'path', 'output',
        'outputTruncated', 'outputContent', 'status', 'exitCode', 'diff', 'diffFormat', 'diffTruncated',
        'diffContent', 'fileChanged', 'fileChangeKind', 'diffUnavailable', 'insertions', 'deletions']);
      break;
    case 'pi-agent/inputStatus':
      nextJsonPayload = pickFields(jsonPayload, ['turnId', 'inputId', 'status', 'mode']);
      break;
    case 'pi-agent/retryStatus':
      nextJsonPayload = pickFields(jsonPayload, ['turnId', 'status', 'attempt', 'maxAttempts']);
      break;
    case 'turn/started':
    case 'turn/completed':
      nextJsonPayload = { ...baseFields, turn: isRecord(jsonPayload.turn)
        ? pickFields(jsonPayload.turn, ['id', 'status', 'durationMs']) : undefined };
      break;
    case "item/agentMessage/delta": {
      // 兼容旧版网关已落盘的 DSH 思考碎片：在过滤边界自动还原为 item/reasoning/textDelta 并隔离 itemId。
      const dshData = jsonPayload.sourceProvider === "deepseek-harness" && isRecord(jsonPayload.data)
        ? jsonPayload.data
        : undefined;
      const dshChunk = dshData && isRecord(dshData.chunk) ? dshData.chunk : undefined;
      const dshChunkType = typeof dshChunk?.type === "string" ? dshChunk.type.trim().toLowerCase() : "";
      if (dshChunkType === "reasoning-delta" || dshChunkType === "reasoning") {
        const rawTurn = typeof jsonPayload.turnId === "string" ? jsonPayload.turnId : "";
        const rawItem = typeof jsonPayload.itemId === "string" ? jsonPayload.itemId : "current";
        const scopedReasonId = rawTurn ? `dsh-reasoning-${rawTurn}-${rawItem}` : `dsh-reasoning-${rawItem}`;
        nextChunk = truncateText(payload.chunk) as string | undefined;
        return {
          ...payload,
          eventType: "item/reasoning/textDelta",
          ...(nextChunk !== undefined ? { chunk: nextChunk } : {}),
          jsonPayload: {
            ...baseFields,
            itemId: scopedReasonId,
            delta: truncateText(typeof jsonPayload.delta === "string" ? jsonPayload.delta : payload.chunk),
          },
        } as TPayload;
      }
      nextChunk = jsonPayload.sourceProvider === 'pi-agent' ? payload.chunk : truncateText(payload.chunk) as string | undefined;
      nextJsonPayload = {
        ...baseFields,
        delta: jsonPayload.sourceProvider === 'pi-agent' ? (jsonPayload.delta ?? payload.chunk)
          : truncateText(typeof jsonPayload.delta === 'string' ? jsonPayload.delta : payload.chunk),
      };
      break;
    }
    case "item/commandExecution/outputDelta":
      nextChunk = truncateText(payload.chunk) as string | undefined;
      nextJsonPayload = {
        ...pickCompactTextFields(jsonPayload, [
          "threadId",
          "sourceProvider",
          "turnId",
          "itemId",
          "itemType",
          "toolName",
          "summary",
          "command",
          "path",
        ]),
        delta: truncateText(
          typeof jsonPayload.delta === "string"
            ? jsonPayload.delta
            : payload.chunk,
        ),
      };
      break;
    case "item/completed":
      nextJsonPayload = {
        ...pickFields(jsonPayload, [
          "threadId",
          "turnId",
          "itemId",
          "sourceProtocol",
          "sourceProvider",
          "completedAtMs",
        ]),
        item: antigravityToolItem ?? compactItemPayload(jsonPayload.item),
      };
      break;
    case "turn/diff/updated":
      nextJsonPayload = {
        ...baseFields,
        diff: truncateText(
          typeof jsonPayload.diff === "string"
            ? jsonPayload.diff
            : payload.chunk,
        ),
      };
      break;
    case "thread/tokenUsage/updated":
      nextJsonPayload = pickFields(jsonPayload, [
        "threadId",
        "turnId",
        "sourceProtocol",
        "sourceProvider",
        "tokenUsage",
      ]);
      break;
    case "thread/contextUsage/updated":
      nextJsonPayload = { ...baseFields, contextUsage: jsonPayload.contextUsage };
      break;
    case "thread/status/changed":
      nextJsonPayload = pickFields(jsonPayload, ["threadId", "status"]);
      break;
    case "foreground/approval-alert":
      nextJsonPayload = pickFields(jsonPayload, ["summary", "reason"]);
      break;
    case "account/failover":
      nextJsonPayload = pickFields(jsonPayload, [
        "provider",
        "fromAccountId",
        "fromAccountLabel",
        "toAccountId",
        "toAccountLabel",
        "exhausted",
        "cooldownUntil",
        "nextAvailableAccountLabel",
        "nextAvailableAt",
        "scopeKey",
        "retried",
        "message",
      ]);
      break;
    default:
      if (isAcpPayload && typeof payload.eventType === "string" && payload.eventType.endsWith("/notice")) {
        nextJsonPayload = {
          ...baseFields,
          ...pickCompactTextFields(jsonPayload, ["message", "noticeKind"]),
        };
        break;
      }
      // 默认只保留 App 可能用于归并和摘要展示的轻量字段。
      // 关闭详细事件时不再把底层原始上下文、系统指令或调试结构下发到客户端。
      nextJsonPayload = pickFields(jsonPayload, [
        "threadId",
        "turnId",
        "itemId",
        "summary",
        "reason",
        "status",
        "message",
        "error",
      ]);
      break;
  }

  return {
    ...payload,
    chunk: nextChunk,
    jsonPayload: nextJsonPayload,
  } as TPayload;
}

export function filterApprovalForClient(
  approval: ApprovalRequest,
): ApprovalRequest {
  const { rawEvent: _rawEvent, ...safeApproval } = approval;
  const currentMetadata = sanitizeApprovalPermissionMetadata(approval.permissionMetadata);
  if (currentMetadata) {
    return { ...safeApproval, permissionMetadata: currentMetadata };
  }

  // 兼容 Gateway 重启前已落库的审批：只提取按钮和权限模式元数据，绝不下发原始输入。
  if (!approval.rawEvent) {
    return safeApproval;
  }
  try {
    const raw = JSON.parse(approval.rawEvent) as Record<string, unknown>;
    const permissionMetadata = sanitizeApprovalPermissionMetadata(raw);
    if (!permissionMetadata) {
      return safeApproval;
    }
    return { ...safeApproval, permissionMetadata };
  } catch {
    return safeApproval;
  }
}

function getSessionOutputEventType(message: ServerMessage): string | undefined {
  if (
    message.type !== "session-output" &&
    message.type !== "session-subagent-output"
  ) {
    return undefined;
  }

  return message.payload.eventType;
}

function getSessionOutputItemId(message: ServerMessage): string | undefined {
  if (
    message.type !== "session-output" &&
    message.type !== "session-subagent-output"
  ) {
    return undefined;
  }

  const jsonPayload = message.payload.jsonPayload;
  const directItemId = jsonPayload?.itemId;
  if (typeof directItemId === "string" && directItemId.length > 0) {
    return directItemId;
  }

  const item = jsonPayload?.item;
  if (isRecord(item) && typeof item.id === "string" && item.id.length > 0) {
    return item.id;
  }

  return undefined;
}

function isDropEligibleDelta(message: ServerMessage): boolean {
  const eventType = getSessionOutputEventType(message);
  return (
    eventType === "item/agentMessage/delta" ||
    eventType === "item/commandExecution/outputDelta"
  );
}

function isReasoningDelta(message: ServerMessage): boolean {
  const eventType = getSessionOutputEventType(message);
  return (
    eventType === "item/reasoning/textDelta" ||
    eventType === "item/reasoning/summaryTextDelta"
  );
}

function isCompactableDelta(message: ServerMessage): boolean {
  return isDropEligibleDelta(message) || isReasoningDelta(message);
}

function hasReasoningPayloadText(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (typeof value.text === "string" && value.text.trim().length > 0) return true;
  for (const field of [value.summary, value.content]) {
    if (typeof field === "string" && field.trim().length > 0) return true;
    if (Array.isArray(field) && field.some((part) =>
      (typeof part === "string" && part.trim().length > 0)
      || (isRecord(part) && typeof part.text === "string" && part.text.trim().length > 0),
    )) {
      return true;
    }
  }
  return false;
}

/** 仅当完成事件确实携带思考正文时，才允许丢弃对应 item 的思考 delta；Codex 的空 item/completed 不得误删正文。 */
function collectCompletedReasoningTextItemIds<
  TEntry extends { message: ServerMessage },
>(entries: TEntry[]): Set<string> {
  const itemIds = new Set<string>();
  for (const entry of entries) {
    const eventType = getSessionOutputEventType(entry.message);
    if (eventType !== "item/reasoning/completed" && eventType !== "item/completed") {
      continue;
    }
    if (
      entry.message.type !== "session-output"
      && entry.message.type !== "session-subagent-output"
    ) {
      continue;
    }
    const jsonPayload = entry.message.payload.jsonPayload;
    const itemId = getSessionOutputItemId(entry.message);
    if (!itemId || !isRecord(jsonPayload)) continue;
    const source = eventType === "item/reasoning/completed" ? jsonPayload : jsonPayload.item;
    if (hasReasoningPayloadText(source)) {
      itemIds.add(itemId);
    }
  }
  return itemIds;
}

function isAlwaysDroppedCompactMessage(message: ServerMessage): boolean {
  // 父工具快照只供服务端变更索引统计，不能作为聊天卡片下发。
  // 仅过滤客户端视图；原始持久化/归档必须保留它，供重建统计使用。
  // 命令 delta 仍正常下发，并由文本截断限制大小。
  return getSessionOutputEventType(message) === "claude-code/toolSnapshot";
}

function collectCompletedItemIds<TEntry extends { message: ServerMessage }>(
  entries: TEntry[],
): Set<string> {
  const completedItemIds = new Set<string>();
  for (const entry of entries) {
    if (getSessionOutputEventType(entry.message) !== "item/completed") {
      continue;
    }

    const itemId = getSessionOutputItemId(entry.message);
    if (itemId) {
      completedItemIds.add(itemId);
    }
  }

  return completedItemIds;
}

function collectEmbeddedTimelineItemIds<
  TEntry extends { message: ServerMessage },
>(entries: TEntry[]): Set<string> {
  const itemIds = new Set<string>();
  for (const entry of entries) {
    if (entry.message.type !== "session-timeline") {
      continue;
    }
    for (const item of entry.message.payload.items) {
      if (typeof item.itemId === "string" && item.itemId.length > 0) {
        itemIds.add(item.itemId);
      }
    }
  }
  return itemIds;
}

function collectMaterializedTimelineIds<
  TEntry extends { message: ServerMessage },
>(
  entries: TEntry[],
  options: ClientEventViewOptions,
): Set<string> {
  const timelineItemIds = collectEmbeddedTimelineItemIds(entries);
  if (!options.hasMaterializedTimelineItem) {
    return timelineItemIds;
  }

  const probedItemIds = new Set<string>();
  for (const entry of entries) {
    if (!isCompactableDelta(entry.message)) {
      continue;
    }
    const itemId = getSessionOutputItemId(entry.message);
    if (
      !itemId
      || timelineItemIds.has(itemId)
      || probedItemIds.has(itemId)
    ) {
      continue;
    }
    probedItemIds.add(itemId);
    try {
      if (options.hasMaterializedTimelineItem(itemId)) {
        timelineItemIds.add(itemId);
      }
    } catch {
      // Timeline 读取异常时降级为传统事件投影，不能拖垮整个历史接口。
    }
  }
  return timelineItemIds;
}

function getJsonPayloadString(
  message: ServerMessage,
  key: string,
): string | undefined {
  if (
    message.type !== "session-output" &&
    message.type !== "session-subagent-output"
  ) {
    return undefined;
  }

  const value = message.payload.jsonPayload?.[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function getStateSnapshotCompactionKey(
  message: ServerMessage,
): string | undefined {
  if (message.type === "session-status") {
    return `session-status:${message.sessionId ?? message.payload.sessionId}`;
  }

  const eventType = getSessionOutputEventType(message);
  switch (eventType) {
    case "turn/diff/updated":
      return `turn/diff/updated:${getJsonPayloadString(message, "turnId") ?? message.sessionId ?? ""}`;
    case "thread/tokenUsage/updated":
      return `thread/tokenUsage/updated:${getJsonPayloadString(message, "turnId") ?? message.sessionId ?? ""}`;
    case "thread/status/changed":
      return `thread/status/changed:${message.sessionId ?? getJsonPayloadString(message, "threadId") ?? ""}`;
    default:
      return undefined;
  }
}

function collectLatestStateSnapshotIndexes<
  TEntry extends { message: ServerMessage },
>(entries: TEntry[]): Map<string, number> {
  const latestIndexes = new Map<string, number>();
  entries.forEach((entry, index) => {
    const key = getStateSnapshotCompactionKey(entry.message);
    if (key) {
      latestIndexes.set(key, index);
    }
  });

  return latestIndexes;
}

interface CompactTextAccumulator {
  parts: string[];
  bytes: number;
  truncated: boolean;
}

function createCompactTextAccumulator(): CompactTextAccumulator {
  return { parts: [], bytes: 0, truncated: false };
}

function appendCompactText(
  accumulator: CompactTextAccumulator,
  value: unknown,
): void {
  if (typeof value !== "string" || value.length === 0) {
    return;
  }
  if (accumulator.truncated || accumulator.bytes >= MAX_COMPACT_TEXT_BYTES) {
    accumulator.truncated = true;
    return;
  }

  let retained = "";
  for (const character of value) {
    const characterBytes = Buffer.byteLength(character, "utf-8");
    if (accumulator.bytes + characterBytes > MAX_COMPACT_TEXT_BYTES) {
      accumulator.truncated = true;
      break;
    }
    retained += character;
    accumulator.bytes += characterBytes;
  }
  if (retained.length > 0) {
    accumulator.parts.push(retained);
  }
}

function compactTextValue(accumulator: CompactTextAccumulator): string {
  const value = accumulator.parts.join("");
  return accumulator.truncated
    ? `${value}${COMPACT_TRUNCATION_NOTICE}`
    : value;
}

function deltaText(message: ServerMessage): string {
  if (
    message.type !== "session-output"
    && message.type !== "session-subagent-output"
  ) {
    return "";
  }
  const payloadDelta = message.payload.jsonPayload?.delta;
  if (typeof payloadDelta === "string") {
    return payloadDelta;
  }
  return typeof message.payload.chunk === "string"
    ? message.payload.chunk
    : "";
}

function deltaCompactionKey(message: ServerMessage): string | undefined {
  if (!isCompactableDelta(message)) {
    return undefined;
  }
  const itemId = getSessionOutputItemId(message);
  const eventType = getSessionOutputEventType(message);
  if (!itemId || !eventType) {
    return undefined;
  }
  return [message.type, message.sessionId ?? "", eventType, itemId].join("\u0000");
}

function buildCompactedDeltaEntry<
  TEntry extends { message: ServerMessage },
>(entry: TEntry, text: string): TEntry {
  const message = entry.message;
  if (
    message.type !== "session-output"
    && message.type !== "session-subagent-output"
  ) {
    return entry;
  }
  return {
    ...entry,
    message: {
      ...message,
      payload: {
        ...message.payload,
        chunk: text,
        jsonPayload: {
          ...(message.payload.jsonPayload ?? {}),
          delta: text,
        },
      },
    },
  } as TEntry;
}

export function filterServerMessageForClient(
  message: ServerMessage,
  options: ClientEventViewOptions,
): ServerMessage {
  if (options.includeRaw) {
    return message;
  }

  if (
    message.type === "session-output" ||
    message.type === "session-subagent-output"
  ) {
    return {
      ...message,
      payload: sanitizeSessionOutputPayload(message.payload),
    } as ServerMessage;
  }

  if (
    message.type === "approval-requested" ||
    message.type === "approval-resolved"
  ) {
    return {
      ...message,
      payload: {
        ...message.payload,
        approval: filterApprovalForClient(message.payload.approval),
      },
    } as ServerMessage;
  }

  return message;
}

export function shouldDropServerMessageForClient(
  message: ServerMessage,
  options: ClientEventViewOptions,
): boolean {
  if (options.includeRaw) {
    return false;
  }

  if (message.type === "session-timeline" && options.includeAgentTimeline !== true) {
    return true;
  }

  return isAlwaysDroppedCompactMessage(message);
}

export function filterSessionTimelineEntriesForClient<
  TEntry extends { message: ServerMessage },
>(entries: TEntry[], options: ClientEventViewOptions): TEntry[] {
  if (options.includeRaw) {
    return entries;
  }

  const completedItemIds = collectCompletedItemIds(entries);
  const materializedTimelineIds = collectMaterializedTimelineIds(entries, options);
  const completedReasoningTextItemIds = collectCompletedReasoningTextItemIds(entries);
  const latestStateSnapshotIndexes = collectLatestStateSnapshotIndexes(entries);
  const orderedEntries: Array<{ index: number; entry: TEntry }> = [];
  const deltaGroups = new Map<string, {
    index: number;
    entry: TEntry;
    text: CompactTextAccumulator;
  }>();

  entries.forEach((entry, index) => {
    if (shouldDropServerMessageForClient(entry.message, options)) {
      return;
    }

    if (isCompactableDelta(entry.message)) {
      const itemId = getSessionOutputItemId(entry.message);
      const canDrop = Boolean(
        itemId
        && (
          materializedTimelineIds.has(itemId)
          || (isReasoningDelta(entry.message)
            ? completedReasoningTextItemIds.has(itemId)
            : completedItemIds.has(itemId))
        ),
      );
      if (canDrop) {
        return;
      }

      const key = deltaCompactionKey(entry.message);
      if (!key) {
        orderedEntries.push({ index, entry });
        return;
      }

      const group = deltaGroups.get(key) ?? {
        index,
        entry,
        text: createCompactTextAccumulator(),
      };
      appendCompactText(group.text, deltaText(entry.message));
      // 聚合事件放在最后一个 delta 的位置，时间戳和 UI 顺序保持一致。
      group.index = index;
      group.entry = entry;
      deltaGroups.set(key, group);
      return;
    }

    const stateSnapshotKey = getStateSnapshotCompactionKey(entry.message);
    if (
      stateSnapshotKey
      && latestStateSnapshotIndexes.get(stateSnapshotKey) !== index
    ) {
      return;
    }
    orderedEntries.push({ index, entry });
  });

  for (const group of deltaGroups.values()) {
    orderedEntries.push({
      index: group.index,
      entry: buildCompactedDeltaEntry(
        group.entry,
        compactTextValue(group.text),
      ),
    });
  }

  return orderedEntries
    .sort((left, right) => left.index - right.index)
    .map(({ entry }) => ({
      ...entry,
      message: filterServerMessageForClient(entry.message, options),
    }));
}

export function parseIncludeRaw(
  value: string | null | undefined,
  fallback = true,
): boolean {
  if (value == null || value.trim().length === 0) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === "false" || normalized === "0" || normalized === "no") {
    return false;
  }
  if (normalized === "true" || normalized === "1" || normalized === "yes") {
    return true;
  }

  return fallback;
}
