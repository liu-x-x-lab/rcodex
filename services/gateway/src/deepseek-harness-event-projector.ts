import { randomUUID } from "node:crypto";
import {
  HARNESS_TOOL_OUTPUT_TRUNCATION_NOTICE,
  MAX_HARNESS_TOOL_OUTPUT_CHARS,
  type HarnessContextInjectionSummary,
  type HarnessToolCallSummary,
} from "./deepseek-harness-remote-runtime-client.js";

/**
 * DeepSeek Harness 远端事件流与工具调用投影纯函数集。
 * 独立拆出以控制运行时主客户端文件体积，并保持思考流、工具调用与文本分块的幂等映射。
 */
export function historyEvents(value: unknown): Array<Record<string, unknown>> {
  const record = asRecord(value);
  const candidates = [record?.events, record?.items, record?.messages];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate.flatMap((item) => {
        const entry = asRecord(item);
        const event = asRecord(entry?.event) ?? entry;
        return event ? [event] : [];
      });
    }
  }
  return [];
}

export function normalizeHarnessContextInjection(
  data: Record<string, unknown>,
  seq: number | undefined,
  turnId: string,
): HarnessContextInjectionSummary | undefined {
  const source = asRecord(data.source);
  const contextType = readString(source, "kind");
  if (!contextType || contextType === "user") return undefined;

  if (contextType === "agent-instructions") {
    const changes = Array.isArray(source?.changes) ? source.changes : [];
    const paths = [...new Set(changes.flatMap((change) => {
      const path = readString(asRecord(change), "path");
      return path ? [boundedHarnessText(path, 800)] : [];
    }))].slice(0, 3);
    const label = paths.length > 0 ? paths.join("、") : "工作区指令";
    return {
      sourceProvider: "deepseek-harness",
      contextType,
      label: boundedHarnessText(label, 240),
      ...(paths.length === 1 ? { path: paths[0] } : {}),
      itemId: harnessEventItemId("context", seq),
      turnId,
    };
  }

  if (contextType === "plugin") {
    const plugin = readString(source, "plugin") ?? "运行时上下文";
    return {
      sourceProvider: "deepseek-harness",
      contextType,
      label: boundedHarnessText(plugin, 240),
      itemId: harnessEventItemId("context", seq),
      turnId,
    };
  }

  if (contextType === "skill-catalog") {
    return {
      sourceProvider: "deepseek-harness",
      contextType,
      label: "skill-catalog",
      itemId: harnessEventItemId("context", seq),
      turnId,
    };
  }

  if (contextType === "skill-invocation") {
    const skillName = readString(source, "name") ?? "Skill";
    return {
      sourceProvider: "deepseek-harness",
      contextType,
      label: boundedHarnessText(skillName, 240),
      itemId: harnessEventItemId("context", seq),
      turnId,
    };
  }

  return undefined;
}

export function normalizeHarnessToolCall(
  data: Record<string, unknown>,
  seq: number | undefined,
  turnId: string,
): HarnessToolCallSummary {
  const rawName = readString(data, "toolName") ?? readString(data, "name") ?? "tool";
  const normalizedName = rawName.trim().toLowerCase();
  const argumentsRecord = parseHarnessToolArguments(data.arguments);
  const command = boundedOptionalHarnessText(
    readString(argumentsRecord, "command"),
    2_000,
  );
  const path = boundedOptionalHarnessText(
    readString(argumentsRecord, "file_path")
      ?? readString(argumentsRecord, "path"),
    800,
  );
  const description = boundedOptionalHarnessText(
    readString(argumentsRecord, "description"),
    500,
  );
  const itemId = readString(data, "callId")
    ?? harnessEventItemId("tool", seq);
  const toolName = harnessToolDisplayName(rawName);
  const summary = description ?? path ?? command ?? `执行 ${toolName}`;

  return {
    sourceProvider: "deepseek-harness",
    turnId,
    itemId: boundedHarnessText(itemId, 200),
    itemType: normalizedName === "bash" ? "commandExecution" : "dynamicToolCall",
    toolName,
    summary,
    ...(command ? { command } : {}),
    ...(path ? { path } : {}),
  };
}

export function normalizeHarnessToolResult(
  data: Record<string, unknown>,
  seq: number | undefined,
  turnId: string,
  toolCallsById: Map<string, HarnessToolCallSummary>,
): { text: string; isError: boolean; payload: HarnessToolCallSummary } | undefined {
  const resultEntry = harnessToolResultEntry(data);
  const callId = readString(resultEntry, "toolCallId")
    ?? readString(data, "callId")
    ?? harnessEventItemId("tool-result", seq);
  const tracked = toolCallsById.get(callId);
  const payload: HarnessToolCallSummary = tracked ?? {
    sourceProvider: "deepseek-harness",
    turnId,
    itemId: boundedHarnessText(callId, 200),
    itemType: "dynamicToolCall",
    toolName: "Tool",
    summary: "工具执行结果",
  };
  const isError = resultEntry?.isError === true || data.isError === true;
  const normalizedToolName = payload.toolName.trim().toLowerCase();
  if (normalizedToolName === "read") {
    const meta = asRecord(data.meta);
    const path = payload.path ?? boundedOptionalHarnessText(readString(meta, "path"), 800);
    const totalLines = meta ? readNumber(meta, "totalLines") : undefined;
    const target = path ?? "文件";
    return {
      text: totalLines === undefined
        ? `已读取 ${target}`
        : `已读取 ${target}（${totalLines} 行）`,
      isError,
      payload: {
        ...payload,
        ...(path ? { path } : {}),
      },
    };
  }

  const directText = readString(data, "text") ?? readString(data, "output");
  const nestedText = harnessToolResultText(resultEntry);
  const text = directText
    ?? nestedText
    ?? (isError ? "工具执行失败" : "工具执行完成");
  return {
    text: truncateHarnessToolOutput(text),
    isError,
    payload,
  };
}

export function buildHarnessToolItem(
  tool: HarnessToolCallSummary,
  status: "in_progress" | "completed" | "failed",
  output?: string,
): Record<string, unknown> {
  return {
    id: tool.itemId,
    type: tool.itemType,
    status,
    title: tool.summary ?? tool.toolName,
    toolName: tool.toolName,
    turnId: tool.turnId,
    ...(tool.command ? { command: tool.command } : {}),
    ...(tool.path ? { path: tool.path } : {}),
    ...(output ? { output } : {}),
  };
}

function harnessToolResultEntry(
  data: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const message = asRecord(data.message);
  const content = Array.isArray(message?.content) ? message.content : [];
  return content
    .map((item) => asRecord(item))
    .find((item) => item?.type === "tool-result");
}

function harnessToolResultText(
  resultEntry: Record<string, unknown> | undefined,
): string | undefined {
  const content = Array.isArray(resultEntry?.content) ? resultEntry.content : [];
  const texts = content.flatMap((item) => {
    if (typeof item === "string" && item.trim()) return [item];
    const text = readString(asRecord(item), "text");
    return text ? [text] : [];
  });
  return texts.length > 0 ? texts.join("\n") : undefined;
}

function parseHarnessToolArguments(value: unknown): Record<string, unknown> | undefined {
  const direct = asRecord(value);
  if (direct) return direct;
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    return asRecord(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function harnessToolDisplayName(value: string): string {
  const normalized = value.trim().toLowerCase();
  const knownNames: Record<string, string> = {
    bash: "Bash",
    read: "Read",
    write: "Write",
    edit: "Edit",
    glob: "Glob",
    grep: "Grep",
  };
  if (knownNames[normalized]) return knownNames[normalized];
  const trimmed = value.trim();
  return trimmed
    ? `${trimmed.slice(0, 1).toUpperCase()}${trimmed.slice(1)}`
    : "Tool";
}

export function harnessEventItemId(kind: string, seq: number | undefined): string {
  return seq === undefined ? `dsh-${kind}-${randomUUID()}` : `dsh-${kind}-${seq}`;
}

export function harnessStepKey(
  data: Record<string, unknown>,
  activeTurnId: string,
): string {
  const turn = harnessEventCoordinate(data.turn) ?? "0";
  const step = harnessEventCoordinate(data.step) ?? "current";
  return `${activeTurnId}:${turn}:${step}`;
}

export function harnessAssistantItemId(
  data: Record<string, unknown>,
  activeTurnId: string,
): string {
  // 将 Gateway 唯一的 activeTurnId 编入 itemId，同时保留 DSH turn + step 坐标：
  // 同一步骤的流式 chunk 与最终 assistant/message 共享同一 ID，且跨轮/会话重建后绝不碰撞串台。
  const turn = harnessEventCoordinate(data.turn);
  const step = harnessEventCoordinate(data.step) ?? "current";
  const suffix = turn ? `${activeTurnId}-${turn}-${step}` : `${activeTurnId}-${step}`;
  return boundedHarnessText(`dsh-assistant-${suffix}`, 200);
}

export function harnessReasoningItemId(
  data: Record<string, unknown>,
  activeTurnId: string,
): string {
  const turn = harnessEventCoordinate(data.turn);
  const step = harnessEventCoordinate(data.step) ?? "current";
  const suffix = turn ? `${activeTurnId}-${turn}-${step}` : `${activeTurnId}-${step}`;
  return boundedHarnessText(`dsh-reasoning-${suffix}`, 200);
}

export function harnessAssistantReasoningText(
  data: Record<string, unknown>,
): string | undefined {
  const message = asRecord(data.message);
  const content = Array.isArray(message?.content) ? message.content : [];
  const text = content.flatMap((item) => {
    const record = asRecord(item);
    const type = readString(record, "type")?.toLowerCase();
    if (type !== "reasoning" && type !== "thinking") return [];
    const value = readTextChunk(record, "text") ?? readTextChunk(record, "reasoning");
    return value === undefined ? [] : [value];
  }).join("");
  return text.trim().length > 0 ? text : undefined;
}

export function harnessEventCoordinate(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value).toString();
  }
  if (typeof value === "string" && value.trim()) {
    return boundedHarnessText(value.trim(), 80);
  }
  const objectId = readString(asRecord(value), "id");
  return objectId ? boundedHarnessText(objectId, 80) : undefined;
}

export function harnessAssistantMessageText(
  data: Record<string, unknown>,
): string | undefined {
  const message = asRecord(data.message);
  const content = Array.isArray(message?.content) ? message.content : [];
  const text = content.flatMap((item) => {
    const record = asRecord(item);
    if (record?.type !== "text") return [];
    const value = readTextChunk(record, "text");
    return value === undefined ? [] : [value];
  }).join("");
  return text.length > 0 ? text : undefined;
}

export function harnessAssistantMessageHasToolCalls(
  data: Record<string, unknown>,
): boolean {
  const message = asRecord(data.message);
  const content = Array.isArray(message?.content) ? message.content : [];
  if (content.some((item) => {
    const type = readString(asRecord(item), "type")?.toLowerCase();
    return type === "tool-call" || type === "tool_call" || type === "tool-use" || type === "tool_use";
  })) {
    return true;
  }
  const stopReason = readString(message, "finishReason")?.toLowerCase()
    ?? readString(message, "stopReason")?.toLowerCase();
  return stopReason === "tool-calls"
    || stopReason === "tool_calls"
    || stopReason === "tool_use";
}

export function boundedHarnessText(value: string, maxChars: number): string {
  return value.length <= maxChars ? value : `${value.slice(0, maxChars)}…`;
}

export function boundedOptionalHarnessText(
  value: string | undefined,
  maxChars: number,
): string | undefined {
  return value ? boundedHarnessText(value, maxChars) : undefined;
}

function truncateHarnessToolOutput(value: string): string {
  if (value.length <= MAX_HARNESS_TOOL_OUTPUT_CHARS) return value;
  return `${value.slice(0, MAX_HARNESS_TOOL_OUTPUT_CHARS)}${HARNESS_TOOL_OUTPUT_TRUNCATION_NOTICE}`;
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export function readString(
  record: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const value = record?.[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

export function readTextChunk(
  record: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const value = record?.[key];
  // Markdown 的段落和列表可能由独立空白 chunk 承载，不能使用 trim() 判空。
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function readNumber(
  record: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value)
    ? Math.trunc(value)
    : undefined;
}

export function readPositiveInteger(
  record: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = record[key];
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && value > 0
    ? value
    : undefined;
}

export function compactRemoteError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 500);
}
