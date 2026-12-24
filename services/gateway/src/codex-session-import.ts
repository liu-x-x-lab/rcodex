import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import type { AppServerThread } from "./codex-app-server-client.js";
import type {
  ServerMessage,
  SessionFinishedPayload,
  SessionOutputPayload,
  SessionSubagent,
  SessionSubagentsUpdatedPayload,
  SessionUserInputPayload,
} from "./protocol.js";
import {
  MAX_GENERATED_IMAGE_BYTES,
  parseGeneratedImageBase64,
  type GeneratedImageResult,
} from "./generated-image-result.js";
import { asyncQuestionFields } from "./structured-input.js";
import { attachInlineVisualizationBlocks } from "./inline-visualization.js";
import { MAX_PROVIDER_CONFIGS } from "./provider-config.js";

export interface ImportableThreadSummary {
  id: string;
  /** 向后兼容别名，与 id 保持一致（供旧/新客户端统一读取 threadId）。 */
  threadId?: string;
  provider: "codex" | "claude-code" | "pi-agent" | "deepseek-harness" | "antigravity";
  title: string;
  preview: string;
  workspacePath: string;
  createdAt: string;
  updatedAt: string;
  hasReplayableHistory: boolean;
}

export interface ImportedSessionReplay {
  prompt: string;
  title: string;
  latestPrompt?: string;
  workspacePath: string;
  modelLabel?: string;
  modelProvider?: string;
  createdAt: string;
  updatedAt: string;
  events: ServerMessage[];
  archivePath?: string;
  archiveOffset?: number;
  archivePartialLine?: string;
}

export type CodexReplayImportStage = "reading" | "persisting";

export interface CodexReplayImportProgress {
  archivePath: string;
  bytesRead: number;
  totalBytes: number;
  parsedLineCount: number;
  persistedEventCount: number;
  stage: CodexReplayImportStage;
}

export interface CodexReplayStreamOptions {
  maxBytes?: number;
  onBatch?: (
    events: ServerMessage[],
    progress: CodexReplayImportProgress,
  ) => Promise<void> | void;
  onProgress?: (
    progress: CodexReplayImportProgress,
  ) => Promise<void> | void;
}

export interface CodexSessionMetadata {
  modelLabel?: string;
  modelProvider?: string;
}

export interface CodexArchivePendingToolCall {
  name: string;
  argumentsText: string;
  timestamp: string;
}

interface CodexArchivePendingMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
}

export interface CodexReplayParseState {
  metadata: CodexSessionMetadata;
  workspacePath: string;
  createdAt: string;
  prompt: string;
  latestPrompt: string;
  title: string;
  promptConsumed: boolean;
  parsedLineCount: number;
  eventSequence: number;
  pendingCalls: Map<string, CodexArchivePendingToolCall>;
  pendingMessages: Map<string, CodexArchivePendingMessage>;
  seenItemIds: Set<string>;
  seenMessageKeys: Set<string>;
  subagents: Map<string, SessionSubagent>;
}

export interface CodexReplayIncrementOptions {
  archivePath?: string;
  offset: number;
  partialLine?: string;
  maxBytes?: number;
  endOffset?: number;
  state?: Partial<CodexReplayParseState>;
}

export interface CodexReplayIncrement {
  archivePath: string;
  previousOffset: number;
  nextOffset: number;
  fileSize: number;
  partialLine: string;
  events: ServerMessage[];
  metadata?: CodexSessionMetadata;
  latestPrompt?: string;
  hasMore: boolean;
  parsedLineCount: number;
  state: CodexReplayParseState;
}

export interface CodexArchiveCursor {
  archivePath?: string;
  offset: number;
  partialLine: string;
  discardingOversizedLine?: boolean;
}

export interface CodexArchiveGeneratedImage {
  imageId: string;
  turnId?: string;
  revisedPrompt?: string;
  timestamp: string;
  result: GeneratedImageResult;
}

export interface CodexGeneratedImageIncrement extends CodexArchiveCursor {
  archivePath: string;
  previousOffset: number;
  nextOffset: number;
  fileSize: number;
  images: CodexArchiveGeneratedImage[];
  hasMore: boolean;
}

export interface CodexGeneratedImageIncrementOptions extends CodexArchiveCursor {
  maxBytes?: number;
}

interface SessionArchiveIndexEntry {
  threadId: string;
  filePath: string;
  mtimeMs?: number;
}

interface SessionArchiveLine {
  timestamp?: string;
  type?: string;
  payload?: Record<string, unknown>;
}

interface LocalArchiveListOptions {
  limit?: number;
}

interface ArchiveSummary {
  threadId: string;
  title: string;
  preview: string;
  workspacePath: string;
  createdAt: string;
  updatedAt: string;
  modelLabel?: string;
  modelProvider?: string;
  isSubagent: boolean;
}

const SUMMARY_SCAN_LINE_LIMIT = 200;
const ARCHIVE_SUMMARY_CACHE_LIMIT = 500;
const REPLAY_ROUND_LIMIT = 5;
const MAX_PENDING_TOOL_CALLS = 100;
const MAX_PENDING_MESSAGES = 100;
const MAX_REPLAY_DEDUPE_KEYS = 2_000;
const MAX_REPLAY_SUBAGENTS = 20;
const DEFAULT_INCREMENT_MAX_BYTES = 256 * 1024;
const MAX_GENERATED_IMAGE_ARCHIVE_LINE_CHARS =
  Math.ceil(MAX_GENERATED_IMAGE_BYTES / 3) * 4 + 64 * 1024;
const UNNAMED_IMPORTABLE_THREAD_TITLE = "未命名会话";
const IMPORTABLE_THREAD_TITLE_PLACEHOLDERS = new Set([
  "已存在会话",
  UNNAMED_IMPORTABLE_THREAD_TITLE,
]);
const UUID_LIKE_IMPORTABLE_TITLE_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-(?:[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f-]*(?:\.{3}|…))$/i;

function toIsoFromEpochSeconds(value: number | undefined): string {
  if (!value || Number.isNaN(value)) {
    return new Date(0).toISOString();
  }

  return new Date(value * 1000).toISOString();
}

function safeJsonParse(line: string): SessionArchiveLine | undefined {
  try {
    return JSON.parse(line) as SessionArchiveLine;
  } catch {
    return undefined;
  }
}

function parseArchiveGeneratedImage(
  line: SessionArchiveLine,
): CodexArchiveGeneratedImage | undefined {
  const payload = line.payload ?? {};
  if (
    line.type !== "response_item" ||
    payload.type !== "image_generation_call"
  ) {
    return undefined;
  }

  const result = parseGeneratedImageBase64(payload.result);
  if (!result) {
    return undefined;
  }

  const metadata = payload.internal_chat_message_metadata_passthrough;
  const turnId =
    metadata && typeof metadata === "object"
      ? normalizeText(
          (metadata as Record<string, unknown>).turn_id,
        )
      : "";
  return {
    imageId: normalizeText(payload.id) || result.sha256,
    turnId: turnId || undefined,
    revisedPrompt: normalizeText(payload.revised_prompt) || undefined,
    timestamp: relativeTimeIso(
      line.timestamp,
      new Date(0).toISOString(),
    ),
    result,
  };
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractStructuredText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => extractStructuredText(item)).join("");
  }
  if (!value || typeof value !== "object") {
    return "";
  }

  const record = value as Record<string, unknown>;
  if (typeof record.text === "string") {
    return record.text;
  }
  if (record.content !== undefined) {
    return extractStructuredText(record.content);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

function extractMessageContentText(value: unknown): string {
  if (!Array.isArray(value)) {
    return extractStructuredText(value).trim();
  }

  return value
    .map((item) => extractStructuredText(item).trim())
    .filter((item) => item.length > 0)
    .join("\n\n")
    .trim();
}

function decodeCompleteUtf8Prefix(
  buffer: Buffer,
  targetBytes: number,
): { text: string; bytesConsumed: number } {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const target = Math.max(0, Math.min(targetBytes, buffer.length));
  for (let length = target; length <= buffer.length; length += 1) {
    try {
      return {
        text: decoder.decode(buffer.subarray(0, length)),
        bytesConsumed: length,
      };
    } catch {
      // 最多向后补齐 3 字节，直到跨过当前 UTF-8 字符边界。
    }
  }
  for (let length = target - 1; length >= Math.max(0, target - 3); length -= 1) {
    try {
      return {
        text: decoder.decode(buffer.subarray(0, length)),
        bytesConsumed: length,
      };
    } catch {
      // 文件尾可能正处于写入中的字符，保留未消费字节供下一次读取。
    }
  }
  return { text: "", bytesConsumed: 0 };
}

export function isUsefulImportableThreadTitle(value: unknown): boolean {
  const normalized = normalizeText(value);
  return normalized.length > 0
    && !IMPORTABLE_THREAD_TITLE_PLACEHOLDERS.has(normalized)
    && !UUID_LIKE_IMPORTABLE_TITLE_PATTERN.test(normalized);
}

function firstUsefulImportableThreadTitle(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    const normalized = normalizeText(candidate);
    if (isUsefulImportableThreadTitle(normalized)) {
      return normalized;
    }
  }
  return "";
}

export function selectImportableThreadTitle(...candidates: unknown[]): string {
  return firstUsefulImportableThreadTitle(...candidates)
    || UNNAMED_IMPORTABLE_THREAD_TITLE;
}

function normalizeImportableThreadPreview(value: unknown): string {
  const normalized = normalizeText(value);
  return isUsefulImportableThreadTitle(normalized) ? normalized : "";
}

function isSubagentSessionSource(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const subagent = (value as Record<string, unknown>).subagent;
  return subagent !== undefined && subagent !== null;
}

function extractMessageText(payload: Record<string, unknown> | undefined): string {
  if (!payload) {
    return "";
  }

  const directMessage = normalizeText(payload.message);
  if (directMessage.length > 0) {
    return directMessage;
  }

  const content = Array.isArray(payload.content) ? payload.content : [];
  const parts = content.flatMap((item) => {
    const entry = item as Record<string, unknown>;
    const text = normalizeText(entry.text);
    return text.length > 0 ? [text] : [];
  });
  return parts.join("\n\n").trim();
}

function summarizeFunctionCall(
  name: string,
  argumentsText: string,
): string {
  if (name === "exec_command") {
    try {
      const parsed = JSON.parse(argumentsText) as Record<string, unknown>;
      const command = normalizeText(parsed.cmd);
      if (command.length > 0) {
        return command;
      }
    } catch {
      // 这里允许继续降级成原始调用名，避免单条历史因参数格式问题中断导入。
    }
  }

  if (argumentsText.trim().length == 0) {
    return name;
  }

  return `${name} ${argumentsText}`.trim();
}

function relativeTimeIso(timestamp: string | undefined, fallback: string): string {
  if (timestamp && Date.parse(timestamp)) {
    return new Date(timestamp).toISOString();
  }
  return fallback;
}

async function listJsonlFiles(directoryPath: string, budget = { remaining: 100_000 }, depth = 0): Promise<string[]> {
  if (depth > 8 || budget.remaining <= 0) return [];
  const entries = await fs.readdir(directoryPath, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];

  for (const entry of entries) {
    if (budget.remaining <= 0) break;
    const currentPath = path.join(directoryPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listJsonlFiles(currentPath, budget, depth + 1)));
      continue;
    }

    if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      files.push(currentPath);
      budget.remaining--;
    }
  }

  return files;
}

async function readArchiveLines(
  filePath: string,
  onLine: (line: SessionArchiveLine) => boolean | void,
): Promise<void> {
  const input = createReadStream(filePath, { encoding: "utf-8" });
  const lineReader = readline.createInterface({
    input,
    crlfDelay: Infinity,
  });

  try {
    for await (const rawLine of lineReader) {
      const trimmedLine = rawLine.trim();
      if (trimmedLine.length === 0) {
        continue;
      }

      const parsedLine = safeJsonParse(trimmedLine);
      if (!parsedLine) {
        continue;
      }

      if (onLine(parsedLine) === false) {
        break;
      }
    }
  } finally {
    lineReader.close();
    input.destroy();
  }
}

function capPendingCalls(
  pendingCalls: Map<string, CodexArchivePendingToolCall>,
): void {
  while (pendingCalls.size > MAX_PENDING_TOOL_CALLS) {
    const oldestKey = pendingCalls.keys().next().value as string | undefined;
    if (!oldestKey) {
      return;
    }
    pendingCalls.delete(oldestKey);
  }
}

function capMap<TKey, TValue>(values: Map<TKey, TValue>, limit: number): void {
  while (values.size > limit) {
    const oldestKey = values.keys().next().value as TKey | undefined;
    if (oldestKey === undefined) {
      return;
    }
    values.delete(oldestKey);
  }
}

function rememberBoundedKey(values: Set<string>, key: string): boolean {
  if (!key || values.has(key)) {
    return false;
  }
  values.add(key);
  while (values.size > MAX_REPLAY_DEDUPE_KEYS) {
    const oldestKey = values.values().next().value as string | undefined;
    if (!oldestKey) {
      break;
    }
    values.delete(oldestKey);
  }
  return true;
}

function messageSemanticKey(
  role: "user" | "assistant",
  text: string,
): string {
  return `${role}\u0000${text.trim().replace(/\s+/gu, " ")}`;
}

function isInjectedArchiveUserContext(text: string): boolean {
  const normalized = text.trim();
  if (
    normalized.startsWith("<environment_context>")
    && normalized.endsWith("</environment_context>")
  ) {
    return true;
  }
  return normalized.startsWith("# AGENTS.md instructions for ")
    && normalized.includes("\n<INSTRUCTIONS>")
    && normalized.includes("</INSTRUCTIONS>");
}

function removeMatchingPendingMessage(
  state: CodexReplayParseState,
  role: "user" | "assistant",
  text: string,
  itemId?: string,
): void {
  if (itemId) {
    state.pendingMessages.delete(itemId);
  }

  const semanticKey = messageSemanticKey(role, text);
  for (const [pendingId, pending] of state.pendingMessages) {
    if (messageSemanticKey(pending.role, pending.text) === semanticKey) {
      state.pendingMessages.delete(pendingId);
      break;
    }
  }
}

function buildReplayOutputEvent(
  threadId: string,
  timestamp: string,
  item: Record<string, unknown>,
  turnId?: string,
): ServerMessage {
  const normalizedItem = item.type === "agentMessage"
    ? attachInlineVisualizationBlocks(item)
    : item;
  const outputPayload: SessionOutputPayload = {
    sessionId: threadId,
    stream: "event",
    // 历史回放由 jsonPayload 提供结构化正文；chunk 不再复制同一 item，
    // 避免长命令输出、文件差异和模型正文落盘及传输时占用双倍空间。
    chunk: "",
    format: "jsonl",
    eventType: "item/completed",
    jsonPayload: {
      threadId,
      ...(turnId ? { turnId } : {}),
      item: normalizedItem,
    },
  };
  return {
    type: "session-output",
    sessionId: threadId,
    timestamp,
    payload: outputPayload,
  };
}

function appendUserReplayMessage(
  events: ServerMessage[],
  threadId: string,
  timestamp: string,
  userText: string,
  state: CodexReplayParseState,
  trimToRecentRounds: boolean,
): void {
  // Codex 会把运行环境和 AGENTS.md 作为 user role 写入归档，
  // 这些协议上下文不属于用户对话，不能覆盖标题和 latestPrompt。
  if (isInjectedArchiveUserContext(userText)) {
    return;
  }
  if (!state.promptConsumed) {
    state.prompt = userText;
    if (!isUsefulImportableThreadTitle(state.title)) {
      state.title = userText.slice(0, 48) || state.title;
    }
    state.promptConsumed = true;
  } else if (!state.prompt) {
    state.prompt = userText;
  }
  state.latestPrompt = userText;
  const userPayload: SessionUserInputPayload = {
    sessionId: threadId,
    prompt: userText,
  };
  appendReplayEvent(
    events,
    {
      type: "session-user-input",
      sessionId: threadId,
      timestamp,
      payload: userPayload,
    },
    trimToRecentRounds,
  );
}

function appendAssistantReplayMessage(
  events: ServerMessage[],
  threadId: string,
  timestamp: string,
  assistantText: string,
  itemId: string,
  phase: string,
  state: CodexReplayParseState,
  trimToRecentRounds: boolean,
  questionFields: Record<string, unknown> = {},
  turnId?: string,
): void {
  state.eventSequence += 1;
  appendReplayEvent(
    events,
    buildReplayOutputEvent(threadId, timestamp, {
      type: "agentMessage",
      id: itemId || `imported-agent-${state.eventSequence}`,
      text: assistantText,
      ...(phase ? { phase } : {}),
      ...questionFields,
    }, turnId),
    trimToRecentRounds,
  );
}

function normalizeCompletedCommand(item: Record<string, unknown>): string {
  if (Array.isArray(item.command)) {
    return item.command
      .map((part) => typeof part === "string" ? part : JSON.stringify(part))
      .join(" ")
      .trim();
  }
  return normalizeText(item.command) || "未知命令";
}

function normalizeCompletedCommandOutput(item: Record<string, unknown>): string {
  const aggregated = extractStructuredText(
    item.aggregated_output ?? item.aggregatedOutput,
  );
  if (aggregated.length > 0) {
    return aggregated;
  }

  const stdout = extractStructuredText(item.stdout);
  const stderr = extractStructuredText(item.stderr);
  return [stdout, stderr].filter((value) => value.length > 0).join("\n");
}

function normalizeCompletedFileChanges(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.filter(isRecord);
  }
  if (!isRecord(value)) {
    return [];
  }

  return Object.entries(value).map(([filePath, rawChange]) => {
    const change = isRecord(rawChange) ? rawChange : { content: rawChange };
    const diff = extractStructuredText(
      change.diff ?? change.unified_diff ?? change.content,
    );
    return {
      path: filePath,
      ...(normalizeText(change.type) ? { changeType: normalizeText(change.type) } : {}),
      diff,
    };
  });
}

function sanitizeUnknownCompletedItem(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeUnknownCompletedItem(item));
  }
  if (!isRecord(value)) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => ![
        "raw_content",
        "encrypted_content",
        "ciphertext",
      ].includes(key))
      .map(([key, item]) => [key, sanitizeUnknownCompletedItem(item)]),
  );
}

function appendCompletedArchiveItem(
  events: ServerMessage[],
  threadId: string,
  timestamp: string,
  item: Record<string, unknown>,
  state: CodexReplayParseState,
  trimToRecentRounds: boolean,
  turnId?: string,
): void {
  const archiveType = normalizeText(item.type);
  const itemId = normalizeText(item.id);
  const dedupeKey = itemId || `${archiveType}\u0000${timestamp}\u0000${JSON.stringify(item)}`;
  if (!rememberBoundedKey(state.seenItemIds, dedupeKey)) {
    return;
  }

  if (archiveType === "UserMessage") {
    const text = extractMessageContentText(item.content ?? item.message ?? item.text);
    if (!text) {
      return;
    }
    removeMatchingPendingMessage(state, "user", text, itemId);
    if (!rememberBoundedKey(state.seenMessageKeys, messageSemanticKey("user", text))) {
      return;
    }
    appendUserReplayMessage(
      events,
      threadId,
      timestamp,
      text,
      state,
      trimToRecentRounds,
    );
    return;
  }

  if (archiveType === "AgentMessage") {
    const text = extractMessageContentText(item.content ?? item.message ?? item.text);
    if (!text) {
      return;
    }
    removeMatchingPendingMessage(state, "assistant", text, itemId);
    if (item.delivery !== "async" && !rememberBoundedKey(
      state.seenMessageKeys,
      messageSemanticKey("assistant", text),
    )) {
      return;
    }
    appendAssistantReplayMessage(
      events,
      threadId,
      timestamp,
      text,
      itemId,
      normalizeText(item.phase),
      state,
      trimToRecentRounds,
      asyncQuestionFields(item),
      turnId,
    );
    return;
  }

  if (archiveType === "CommandExecution") {
    state.eventSequence += 1;
    appendReplayEvent(
      events,
      buildReplayOutputEvent(threadId, timestamp, {
        type: "commandExecution",
        id: itemId || `imported-command-${state.eventSequence}`,
        command: normalizeCompletedCommand(item),
        aggregatedOutput: normalizeCompletedCommandOutput(item),
        exitCode: typeof item.exit_code === "number"
          ? item.exit_code
          : typeof item.exitCode === "number"
            ? item.exitCode
            : normalizeText(item.status).toLowerCase() === "failed" ? 1 : 0,
        ...(normalizeText(item.cwd) ? { cwd: normalizeText(item.cwd) } : {}),
        ...(normalizeText(item.status) ? { status: normalizeText(item.status) } : {}),
      }),
      trimToRecentRounds,
    );
    return;
  }

  if (archiveType === "FileChange") {
    state.eventSequence += 1;
    const output = extractStructuredText(item.stdout);
    const error = extractStructuredText(item.stderr);
    appendReplayEvent(
      events,
      buildReplayOutputEvent(threadId, timestamp, {
        type: "fileChange",
        id: itemId || `imported-file-change-${state.eventSequence}`,
        changes: normalizeCompletedFileChanges(item.changes),
        ...(normalizeText(item.status) ? { status: normalizeText(item.status) } : {}),
        ...(output ? { output } : {}),
        ...(error ? { error } : {}),
      }),
      trimToRecentRounds,
    );
    return;
  }

  if (archiveType === "Reasoning") {
    const rawSummary = item.summary_text ?? item.summary;
    const summary = (Array.isArray(rawSummary) ? rawSummary : [rawSummary])
      .map((part) => extractStructuredText(part).trim())
      .filter((part) => part.length > 0);
    if (summary.length === 0) {
      return;
    }
    state.eventSequence += 1;
    appendReplayEvent(
      events,
      buildReplayOutputEvent(threadId, timestamp, {
        type: "reasoning",
        id: itemId || `imported-reasoning-${state.eventSequence}`,
        summary,
      }),
      trimToRecentRounds,
    );
    return;
  }

  if (archiveType === "ContextCompaction") {
    state.eventSequence += 1;
    appendReplayEvent(
      events,
      buildReplayOutputEvent(threadId, timestamp, {
        type: "contextCompaction",
        id: itemId || `imported-compaction-${state.eventSequence}`,
      }),
      trimToRecentRounds,
    );
    return;
  }

  state.eventSequence += 1;
  appendReplayEvent(
    events,
    buildReplayOutputEvent(threadId, timestamp, {
      type: "archiveItem",
      id: itemId || `imported-archive-item-${state.eventSequence}`,
      archiveType: archiveType || "Unknown",
      details: sanitizeUnknownCompletedItem(item),
    }),
    trimToRecentRounds,
  );
}

function flushPendingReplayMessages(
  threadId: string,
  state: CodexReplayParseState,
  trimToRecentRounds: boolean,
): ServerMessage[] {
  const events: ServerMessage[] = [];
  for (const pending of state.pendingMessages.values()) {
    const semanticKey = messageSemanticKey(pending.role, pending.text);
    if (!rememberBoundedKey(state.seenMessageKeys, semanticKey)) {
      continue;
    }
    if (pending.role === "user") {
      appendUserReplayMessage(
        events,
        threadId,
        pending.timestamp,
        pending.text,
        state,
        trimToRecentRounds,
      );
      continue;
    }
    appendAssistantReplayMessage(
      events,
      threadId,
      pending.timestamp,
      pending.text,
      pending.id,
      "",
      state,
      trimToRecentRounds,
    );
  }
  state.pendingMessages.clear();
  return events;
}

function createReplayParseState(
  threadId: string,
  seed: Partial<CodexReplayParseState> = {},
): CodexReplayParseState {
  return {
    metadata: seed.metadata ?? {},
    workspacePath: seed.workspacePath ?? "",
    createdAt: seed.createdAt ?? new Date(0).toISOString(),
    prompt: seed.prompt ?? "",
    latestPrompt: seed.latestPrompt ?? "",
    title: selectImportableThreadTitle(seed.title, threadId),
    promptConsumed: seed.promptConsumed ?? false,
    parsedLineCount: seed.parsedLineCount ?? 0,
    eventSequence: seed.eventSequence ?? 0,
    pendingCalls: seed.pendingCalls ?? new Map(),
    pendingMessages: seed.pendingMessages ?? new Map(),
    seenItemIds: seed.seenItemIds ?? new Set(),
    seenMessageKeys: seed.seenMessageKeys ?? new Set(),
    subagents: seed.subagents ?? new Map(),
  };
}

function parseJsonRecord(value: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

function normalizedCollaborationCallName(name: string): string {
  return name.trim().toLowerCase().replaceAll("-", "_");
}

function capReplaySubagents(subagents: Map<string, SessionSubagent>): void {
  while (subagents.size > MAX_REPLAY_SUBAGENTS) {
    const oldestKey = subagents.keys().next().value as string | undefined;
    if (!oldestKey) {
      return;
    }
    subagents.delete(oldestKey);
  }
}

function appendReplaySubagentSnapshot(
  events: ServerMessage[],
  threadId: string,
  timestamp: string,
  state: CodexReplayParseState,
  trimToRecentRounds: boolean,
): void {
  const payload: SessionSubagentsUpdatedPayload = {
    sessionId: threadId,
    threadId,
    agents: [...state.subagents.values()],
  };
  appendReplayEvent(
    events,
    {
      type: "session-subagents-updated",
      sessionId: threadId,
      timestamp,
      payload,
    },
    trimToRecentRounds,
  );
}

function appendCollaborationReplayEvent(
  events: ServerMessage[],
  threadId: string,
  timestamp: string,
  pendingCall: CodexArchivePendingToolCall,
  outputText: string,
  state: CodexReplayParseState,
  trimToRecentRounds: boolean,
): void {
  const callName = normalizedCollaborationCallName(pendingCall.name);
  const argumentsPayload = parseJsonRecord(pendingCall.argumentsText) ?? {};
  const outputPayload = parseJsonRecord(outputText) ?? {};

  if (callName.endsWith("spawn_agent")) {
    const id = normalizeText(outputPayload.agent_id)
      || normalizeText(outputPayload.task_name)
      || normalizeText(argumentsPayload.task_name);
    if (!id) {
      return;
    }
    const summary = normalizeText(argumentsPayload.message)
      || normalizeText(argumentsPayload.prompt);
    const name = normalizeText(outputPayload.nickname)
      || normalizeText(argumentsPayload.task_name)
      || summary.split(/\r?\n/).find((line) => line.trim().length > 0)?.trim()
      || `Agent ${id.slice(0, 6)}`;
    state.subagents.set(id, {
      id,
      name: name.slice(0, 80),
      status: "running",
      ...(summary ? { summary: summary.slice(0, 400) } : {}),
      updatedAt: timestamp,
    });
    capReplaySubagents(state.subagents);
    appendReplaySubagentSnapshot(
      events,
      threadId,
      timestamp,
      state,
      trimToRecentRounds,
    );
    return;
  }

  if (callName.endsWith("close_agent")) {
    const id = normalizeText(argumentsPayload.target)
      || normalizeText(argumentsPayload.agent_id);
    const existing = state.subagents.get(id);
    if (!existing) {
      return;
    }
    const previousStatus = normalizeText(outputPayload.previous_status).toLowerCase();
    state.subagents.set(id, {
      ...existing,
      status: previousStatus === "failed" ? "failed" : "completed",
      updatedAt: timestamp,
    });
    appendReplaySubagentSnapshot(
      events,
      threadId,
      timestamp,
      state,
      trimToRecentRounds,
    );
  }
}

function appendReplayEvent(
  events: ServerMessage[],
  event: ServerMessage,
  trimToRecentRounds: boolean,
): void {
  events.push(event);
  if (!trimToRecentRounds) {
    return;
  }

  const trimmed = trimReplayEventsToRecentRounds(events, REPLAY_ROUND_LIMIT);
  if (trimmed.length === events.length) {
    return;
  }

  events.splice(0, events.length, ...trimmed);
}

function parseArchiveLineIntoReplay(
  threadId: string,
  line: SessionArchiveLine,
  state: CodexReplayParseState,
  options: {
    consumeInitialPrompt: boolean;
    trimToRecentRounds: boolean;
  },
): ServerMessage[] {
  state.parsedLineCount += 1;
  const events: ServerMessage[] = [];
  const payload = line.payload ?? {};
  const timestamp = relativeTimeIso(line.timestamp, state.createdAt);

  updateSessionMetadataFromLine(state.metadata, line);

  if (line.type === "session_meta") {
    const sessionMetaId = normalizeText(payload.id);
    if (
      sessionMetaId
      && sessionMetaId.toLowerCase() !== threadId.toLowerCase()
    ) {
      return events;
    }
    state.workspacePath = normalizeText(payload.cwd) || state.workspacePath;
    state.createdAt = relativeTimeIso(line.timestamp, state.createdAt);
    state.title = selectImportableThreadTitle(
      payload.preview,
      payload.name,
      state.title,
    );
    return events;
  }

  if (line.type === "event_msg" && payload.type === "user_message") {
    const userText = extractMessageText(payload);
    if (userText.length === 0) {
      return events;
    }
    removeMatchingPendingMessage(state, "user", userText);
    if (!rememberBoundedKey(
      state.seenMessageKeys,
      messageSemanticKey("user", userText),
    )) {
      return events;
    }
    appendUserReplayMessage(
      events,
      threadId,
      timestamp,
      userText,
      state,
      options.trimToRecentRounds,
    );
    return events;
  }

  if (line.type === "event_msg" && payload.type === "agent_message") {
    const assistantText = extractMessageText(payload);
    if (assistantText.length === 0) {
      return events;
    }
    removeMatchingPendingMessage(state, "assistant", assistantText);
    if (!rememberBoundedKey(
      state.seenMessageKeys,
      messageSemanticKey("assistant", assistantText),
    )) {
      return events;
    }
    appendAssistantReplayMessage(
      events,
      threadId,
      timestamp,
      assistantText,
      "",
      "",
      state,
      options.trimToRecentRounds,
    );
    return events;
  }

  if (line.type === "event_msg" && payload.type === "item_completed") {
    if (isRecord(payload.item)) {
      appendCompletedArchiveItem(
        events,
        threadId,
        timestamp,
        payload.item,
        state,
        options.trimToRecentRounds,
        normalizeText(payload.turn_id),
      );
    }
    return events;
  }

  if (line.type === "response_item" && payload.type === "message") {
    const role = normalizeText(payload.role) === "user" ? "user" : "assistant";
    const text = extractMessageContentText(payload.content ?? payload.text);
    if (!text) {
      return events;
    }
    const itemId = normalizeText(payload.id)
      || `fallback-message-${state.parsedLineCount}-${state.pendingMessages.size}`;
    state.pendingMessages.set(itemId, {
      id: itemId,
      role,
      text,
      timestamp,
    });
    capMap(state.pendingMessages, MAX_PENDING_MESSAGES);
    return events;
  }

  if (
    line.type === "response_item"
    && (payload.type === "function_call" || payload.type === "custom_tool_call")
  ) {
    const callId = normalizeText(payload.call_id);
    if (callId.length === 0) {
      return events;
    }

    if (payload.name === "request_user_input_async" && typeof payload.arguments === "string") {
      try {
        const args = JSON.parse(payload.arguments);
        const fields = asyncQuestionFields({ delivery: "async", questions: args.questions });
        if (fields.delivery === "async") {
          const questions = args.questions as Array<{ title: string; options?: string[] }>;
          appendCompletedArchiveItem(events, threadId, timestamp, {
            type: "AgentMessage", id: callId, ...fields,
            text: questions.map((q) => [q.title, ...(q.options ?? []).map((o) => "- " + o)].join("\n")).join("\n\n"),
          }, state, options.trimToRecentRounds,
          isRecord(payload.internal_chat_message_metadata_passthrough) ? normalizeText(payload.internal_chat_message_metadata_passthrough.turn_id) : undefined);
          return events;
        }
      } catch { /* 历史工具参数不完整时沿用原有文本回放。 */ }
    }

    state.pendingCalls.set(callId, {
      name: normalizeText(payload.name) || "tool_call",
      argumentsText: extractStructuredText(
        payload.arguments ?? payload.input,
      ).trim(),
      timestamp,
    });
    capPendingCalls(state.pendingCalls);
    return events;
  }

  if (
    line.type === "response_item"
    && (
      payload.type === "function_call_output"
      || payload.type === "custom_tool_call_output"
    )
  ) {
    const callId = normalizeText(payload.call_id);
    const pendingCall = state.pendingCalls.get(callId);
    if (!pendingCall) {
      return events;
    }

    state.eventSequence += 1;
    const outputText = extractStructuredText(payload.output).trim();
    appendReplayEvent(
      events,
      buildReplayOutputEvent(threadId, timestamp, {
        type: "commandExecution",
        id: `imported-command-${callId}`,
        command: summarizeFunctionCall(pendingCall.name, pendingCall.argumentsText),
        aggregatedOutput: outputText,
        exitCode: 0,
      }),
      options.trimToRecentRounds,
    );
    appendCollaborationReplayEvent(
      events,
      threadId,
      timestamp,
      pendingCall,
      outputText,
      state,
      options.trimToRecentRounds,
    );
    state.pendingCalls.delete(callId);
    return events;
  }

  return events;
}

function updateSessionMetadataFromLine(
  metadata: CodexSessionMetadata,
  line: SessionArchiveLine,
): void {
  const payload = line.payload ?? {};
  if (line.type === "session_meta") {
    metadata.modelProvider = normalizeText(payload.model_provider) || metadata.modelProvider;
  }

  if (line.type === "turn_context") {
    // Codex app-server 实时事件当前不直接给基础模型名，
    // 但本地 session 归档会在每轮 turn_context 中记录真实 model。
    metadata.modelLabel = normalizeText(payload.model) || metadata.modelLabel;
  }
}

export class CodexSessionImportService {
  private readonly archivePathCache = new Map<string, string>();
  private readonly archiveSummaryCache = new Map<
    string,
    { mtimeMs: number; summary: ArchiveSummary | undefined }
  >();
  private archiveIndexCache?: { rootsKey: string; expiresAt: number; entries: SessionArchiveIndexEntry[] };
  private archiveIndexTask?: { rootsKey: string; task: Promise<SessionArchiveIndexEntry[]> };

  constructor(
    private readonly sessionsRootPath: string | (() => string[]) = path.join(os.homedir(), ".codex", "sessions"),
  ) {}

  async listImportableThreads(
    threads: AppServerThread[],
    existingSessionIds: Set<string>,
  ): Promise<ImportableThreadSummary[]> {
    const archiveIndex = await this.buildArchiveIndex();
    const archiveEntries = new Map(
      archiveIndex.map((entry) => [entry.threadId, entry]),
    );
    const summaries: ImportableThreadSummary[] = [];

    for (const thread of threads) {
      if (existingSessionIds.has(thread.id)) {
        continue;
      }

      const archiveEntry = archiveEntries.get(thread.id);
      // 本地列表和 app-server 合并会访问同一归档，摘要缓存避免重复读取 JSONL。
      const archiveSummary = archiveEntry
        ? await this.readArchiveSummary(archiveEntry)
        : undefined;
      if (archiveSummary?.isSubagent) {
        continue;
      }

      const preview = normalizeImportableThreadPreview(thread.preview)
        || archiveSummary?.preview
        || "";
      summaries.push({
        id: thread.id,
        provider: "codex" as const,
        title: selectImportableThreadTitle(
          thread.preview,
          thread.name,
          archiveSummary?.title,
        ),
        preview,
        workspacePath: normalizeText(thread.cwd)
          || archiveSummary?.workspacePath
          || "",
        createdAt: thread.createdAt
          ? toIsoFromEpochSeconds(thread.createdAt)
          : archiveSummary?.createdAt ?? new Date(0).toISOString(),
        updatedAt: thread.updatedAt
          ? toIsoFromEpochSeconds(thread.updatedAt)
          : archiveSummary?.updatedAt ?? new Date(0).toISOString(),
        hasReplayableHistory: Boolean(archiveEntry),
      });
    }

    return summaries.sort((left, right) =>
      right.updatedAt.localeCompare(left.updatedAt),
    );
  }

  async listLocalArchiveThreads(
    existingSessionIds: Set<string>,
    options: LocalArchiveListOptions = {},
  ): Promise<ImportableThreadSummary[]> {
    const limit = Math.max(1, options.limit ?? Number.POSITIVE_INFINITY);
    const archiveIndex = (await this.buildArchiveIndex())
      .sort((left, right) => (right.mtimeMs ?? 0) - (left.mtimeMs ?? 0))
      .filter((entry) => !existingSessionIds.has(entry.threadId));
    const summaries: ImportableThreadSummary[] = [];

    // 默认发现全部历史；逐个读取轻量摘要，沿用摘要行数与缓存边界。
    for (const entry of archiveIndex) {
      if (summaries.length >= limit) break;
      const summary = await this.readArchiveSummary(entry);
      if (!summary || summary.isSubagent) {
        continue;
      }

      summaries.push({
        id: summary.threadId,
        provider: "codex",
        title: summary.title,
        preview: summary.preview,
        workspacePath: summary.workspacePath,
        createdAt: summary.createdAt,
        updatedAt: summary.updatedAt,
        hasReplayableHistory: true,
      });
    }

    return summaries.sort((left, right) =>
      right.updatedAt.localeCompare(left.updatedAt),
    );
  }

  async loadReplayByThreadId(threadId: string): Promise<ImportedSessionReplay | undefined> {
    const archiveFilePath = await this.findArchivePathByThreadId(threadId);
    if (!archiveFilePath) {
      return undefined;
    }

    const state = createReplayParseState(threadId);
    let replayEvents: ServerMessage[] = [];

    await readArchiveLines(archiveFilePath, (line) => {
      replayEvents.push(
        ...parseArchiveLineIntoReplay(threadId, line, state, {
          consumeInitialPrompt: true,
          trimToRecentRounds: false,
        }),
      );
    });
    replayEvents.push(...flushPendingReplayMessages(threadId, state, false));
    const archiveStat = await fs.stat(archiveFilePath).catch(() => undefined);

    if (state.parsedLineCount === 0) {
      return undefined;
    }

    if (state.prompt.length === 0) {
      state.prompt = state.title;
    }

    const updatedAt = replayEvents.at(-1)?.timestamp ?? state.createdAt;
    const finishedPayload: SessionFinishedPayload = {
      sessionId: threadId,
      status: "completed",
      exitCode: 0,
      session: undefined as never,
    };

    return {
      prompt: state.prompt,
      title: state.title,
      latestPrompt: state.latestPrompt || state.prompt,
      workspacePath: state.workspacePath,
      modelLabel: state.metadata.modelLabel,
      modelProvider: state.metadata.modelProvider,
      createdAt: state.createdAt,
      updatedAt,
      events: [
        ...replayEvents,
        {
          type: "session-finished",
          sessionId: threadId,
          timestamp: updatedAt,
          payload: finishedPayload,
        },
      ],
      archivePath: archiveFilePath,
      archiveOffset: archiveStat?.size,
    };
  }

  async streamReplayByThreadId(
    threadId: string,
    options: CodexReplayStreamOptions = {},
  ): Promise<ImportedSessionReplay | undefined> {
    const archivePath = await this.findArchivePathByThreadId(threadId);
    if (!archivePath) {
      return undefined;
    }
    const initialStat = await fs.stat(archivePath).catch(() => undefined);
    if (!initialStat) {
      return undefined;
    }

    const totalBytes = initialStat.size;
    const maxBytes = Math.max(
      1,
      options.maxBytes ?? DEFAULT_INCREMENT_MAX_BYTES,
    );
    let offset = 0;
    let partialLine = "";
    let state = createReplayParseState(threadId);
    let persistedEventCount = 0;
    let updatedAt = state.createdAt;

    while (offset < totalBytes || (offset === 0 && totalBytes === 0)) {
      const increment = await this.loadReplayIncrementByThreadId(threadId, {
        archivePath,
        offset,
        partialLine,
        maxBytes,
        endOffset: totalBytes,
        state,
      });
      if (!increment) {
        return undefined;
      }

      const readProgress: CodexReplayImportProgress = {
        archivePath,
        bytesRead: increment.nextOffset,
        totalBytes,
        parsedLineCount: increment.state.parsedLineCount,
        persistedEventCount,
        stage: "reading",
      };
      await options.onProgress?.(readProgress);

      if (increment.events.length > 0) {
        const persistProgress: CodexReplayImportProgress = {
          ...readProgress,
          stage: "persisting",
        };
        await options.onBatch?.(increment.events, persistProgress);
        persistedEventCount += increment.events.length;
        updatedAt = increment.events.at(-1)?.timestamp ?? updatedAt;
        await options.onProgress?.({
          ...persistProgress,
          persistedEventCount,
        });
      }

      if (increment.nextOffset <= offset && increment.hasMore) {
        throw new Error("Codex 会话归档读取未推进");
      }
      offset = increment.nextOffset;
      partialLine = increment.partialLine;
      state = increment.state;
      if (!increment.hasMore) {
        break;
      }
    }

    if (state.parsedLineCount === 0) {
      return undefined;
    }
    if (!state.prompt) {
      state.prompt = state.title;
    }

    return {
      prompt: state.prompt,
      title: state.title,
      latestPrompt: state.latestPrompt || state.prompt,
      workspacePath: state.workspacePath,
      modelLabel: state.metadata.modelLabel,
      modelProvider: state.metadata.modelProvider,
      createdAt: state.createdAt,
      updatedAt,
      events: [],
      archivePath,
      archiveOffset: offset,
      archivePartialLine: partialLine,
    };
  }

  async loadReplayIncrementByThreadId(
    threadId: string,
    options: CodexReplayIncrementOptions,
  ): Promise<CodexReplayIncrement | undefined> {
    const archivePath =
      await this.resolveIncrementArchivePath(threadId, options.archivePath);
    if (!archivePath) {
      return undefined;
    }

    const stat = await fs.stat(archivePath).catch(() => undefined);
    if (!stat) {
      return undefined;
    }

    const fileSize = Math.max(
      0,
      Math.min(
        stat.size,
        typeof options.endOffset === "number" && Number.isFinite(options.endOffset)
          ? options.endOffset
          : stat.size,
      ),
    );
    const previousOffset = Math.max(0, Math.min(options.offset, fileSize));
    const state = createReplayParseState(threadId, options.state);
    if (previousOffset >= fileSize) {
      return {
        archivePath,
        previousOffset,
        nextOffset: fileSize,
        fileSize,
        partialLine: options.partialLine ?? "",
        events: [],
        hasMore: false,
        parsedLineCount: 0,
        state,
      };
    }

    const maxBytes = Math.max(
      1,
      options.maxBytes ?? DEFAULT_INCREMENT_MAX_BYTES,
    );
    const targetBytes = Math.min(maxBytes, fileSize - previousOffset);
    const bytesToRead = Math.min(
      targetBytes + 3,
      fileSize - previousOffset,
    );
    const buffer = Buffer.allocUnsafe(bytesToRead);
    const file = await fs.open(archivePath, "r");
    let bytesRead = 0;
    try {
      const result = await file.read(
        buffer,
        0,
        bytesToRead,
        previousOffset,
      );
      bytesRead = result.bytesRead;
    } finally {
      await file.close().catch(() => undefined);
    }

    const decoded = decodeCompleteUtf8Prefix(
      buffer.subarray(0, bytesRead),
      targetBytes,
    );
    const nextOffset = previousOffset + decoded.bytesConsumed;
    const rawChunk = decoded.text;
    const combined = `${options.partialLine ?? ""}${rawChunk}`;
    const endsWithNewline = combined.endsWith("\n") || combined.endsWith("\r");
    const parts = combined.split(/\r?\n/);
    const completeLines = endsWithNewline ? parts : parts.slice(0, -1);
    const partialLine = endsWithNewline ? "" : parts.at(-1) ?? "";
    const events: ServerMessage[] = [];

    for (const rawLine of completeLines) {
      const trimmedLine = rawLine.trim();
      if (trimmedLine.length === 0) {
        continue;
      }

      const parsedLine = safeJsonParse(trimmedLine);
      if (!parsedLine) {
        continue;
      }

      events.push(
        ...parseArchiveLineIntoReplay(threadId, parsedLine, state, {
          consumeInitialPrompt: false,
          trimToRecentRounds: false,
        }),
      );
    }

    let remainingPartialLine = partialLine;
    if (nextOffset >= fileSize && partialLine.trim().length > 0) {
      const parsedLine = safeJsonParse(partialLine.trim());
      if (parsedLine) {
        events.push(
          ...parseArchiveLineIntoReplay(threadId, parsedLine, state, {
            consumeInitialPrompt: false,
            trimToRecentRounds: false,
          }),
        );
        remainingPartialLine = "";
      }
    }
    if (nextOffset >= fileSize && remainingPartialLine.length === 0) {
      events.push(...flushPendingReplayMessages(threadId, state, false));
    }

    return {
      archivePath,
      previousOffset,
      nextOffset,
      fileSize,
      partialLine: remainingPartialLine,
      events,
      metadata:
        state.metadata.modelLabel || state.metadata.modelProvider
          ? state.metadata
          : undefined,
      latestPrompt: state.latestPrompt || undefined,
      hasMore: nextOffset < fileSize,
      parsedLineCount: state.parsedLineCount,
      state,
    };
  }

  async captureArchiveCursorByThreadId(
    threadId: string,
  ): Promise<CodexArchiveCursor | undefined> {
    const archivePath = await this.findArchivePathByThreadId(threadId);
    if (!archivePath) {
      return undefined;
    }
    const stat = await fs.stat(archivePath).catch(() => undefined);
    if (!stat) {
      return undefined;
    }
    return {
      archivePath,
      offset: stat.size,
      partialLine: "",
    };
  }

  async loadGeneratedImageIncrementByThreadId(
    threadId: string,
    options: CodexGeneratedImageIncrementOptions,
  ): Promise<CodexGeneratedImageIncrement | undefined> {
    const archivePath =
      await this.resolveIncrementArchivePath(threadId, options.archivePath);
    if (!archivePath) {
      return undefined;
    }

    const stat = await fs.stat(archivePath).catch(() => undefined);
    if (!stat) {
      return undefined;
    }
    const previousOffset = Math.max(0, Math.min(options.offset, stat.size));
    if (previousOffset >= stat.size) {
      return {
        archivePath,
        previousOffset,
        nextOffset: stat.size,
        fileSize: stat.size,
        partialLine: options.partialLine,
        discardingOversizedLine: options.discardingOversizedLine,
        images: [],
        hasMore: false,
        offset: stat.size,
      };
    }

    const maxBytes = Math.max(
      1,
      options.maxBytes ?? DEFAULT_INCREMENT_MAX_BYTES,
    );
    const bytesToRead = Math.min(maxBytes, stat.size - previousOffset);
    const buffer = Buffer.allocUnsafe(bytesToRead);
    const file = await fs.open(archivePath, "r");
    let bytesRead = 0;
    try {
      const result = await file.read(buffer, 0, bytesToRead, previousOffset);
      bytesRead = result.bytesRead;
    } finally {
      await file.close().catch(() => undefined);
    }

    const nextOffset = previousOffset + bytesRead;
    let rawChunk = buffer.subarray(0, bytesRead).toString("utf-8");
    let discardingOversizedLine =
      options.discardingOversizedLine === true;
    if (discardingOversizedLine) {
      const newlineIndex = rawChunk.indexOf("\n");
      if (newlineIndex < 0) {
        return {
          archivePath,
          previousOffset,
          nextOffset,
          fileSize: stat.size,
          partialLine: "",
          discardingOversizedLine: true,
          images: [],
          hasMore: nextOffset < stat.size,
          offset: nextOffset,
        };
      }
      rawChunk = rawChunk.slice(newlineIndex + 1);
      discardingOversizedLine = false;
    }

    const combined = `${options.partialLine}${rawChunk}`;
    const endsWithNewline = combined.endsWith("\n") || combined.endsWith("\r");
    const parts = combined.split(/\r?\n/);
    const completeLines = endsWithNewline ? parts : parts.slice(0, -1);
    let partialLine = endsWithNewline ? "" : parts.at(-1) ?? "";
    if (partialLine.length > MAX_GENERATED_IMAGE_ARCHIVE_LINE_CHARS) {
      partialLine = "";
      discardingOversizedLine = true;
    }

    const images: CodexArchiveGeneratedImage[] = [];
    for (const rawLine of completeLines) {
      const trimmedLine = rawLine.trim();
      if (
        trimmedLine.length === 0 ||
        trimmedLine.length > MAX_GENERATED_IMAGE_ARCHIVE_LINE_CHARS ||
        !trimmedLine.includes('"image_generation_call"')
      ) {
        continue;
      }
      const parsedLine = safeJsonParse(trimmedLine);
      const image = parsedLine
        ? parseArchiveGeneratedImage(parsedLine)
        : undefined;
      if (image) {
        images.push(image);
      }
    }

    return {
      archivePath,
      previousOffset,
      nextOffset,
      fileSize: stat.size,
      partialLine,
      discardingOversizedLine: discardingOversizedLine || undefined,
      images,
      hasMore: nextOffset < stat.size,
      offset: nextOffset,
    };
  }

  async loadMetadataByThreadId(threadId: string): Promise<CodexSessionMetadata | undefined> {
    const archiveFilePath = await this.findArchivePathByThreadId(threadId);
    if (!archiveFilePath) {
      return undefined;
    }

    const metadata: CodexSessionMetadata = {};
    await readArchiveLines(archiveFilePath, (line) => {
      updateSessionMetadataFromLine(metadata, line);
    });
    return metadata.modelLabel || metadata.modelProvider ? metadata : undefined;
  }

  async findArchivePathByThreadId(threadId: string): Promise<string | undefined> {
    return this.findArchiveFileByThreadId(threadId);
  }

  invalidateArchiveIndex(): void { this.archiveIndexCache = undefined; this.archivePathCache.clear(); }

  private async resolveIncrementArchivePath(threadId: string, cursorPath?: string): Promise<string | undefined> {
    // 多根环境优先已经迁移的私有副本，字节内容不变所以沿用原游标偏移。
    // 单根导入保留原来的显式游标热路径，不增加目录扫描。
    return typeof this.sessionsRootPath === "string" ? cursorPath ?? await this.findArchivePathByThreadId(threadId)
      : await this.findArchivePathByThreadId(threadId) ?? cursorPath;
  }

  private async buildArchiveIndex(): Promise<SessionArchiveIndexEntry[]> {
    // 每份配置的私有归档加一份旧全局归档，仍保持扫描总量有界。
    const roots = (typeof this.sessionsRootPath === "string" ? [this.sessionsRootPath] : this.sessionsRootPath())
      .slice(0, MAX_PROVIDER_CONFIGS + 1);
    const rootsKey = JSON.stringify(roots);
    if (this.archiveIndexCache?.rootsKey === rootsKey && this.archiveIndexCache.expiresAt > Date.now()) return this.archiveIndexCache.entries;
    if (this.archiveIndexTask?.rootsKey === rootsKey) return this.archiveIndexTask.task;
    const task = this.scanArchiveIndex(roots).then((entries) => {
      this.archiveIndexCache = { rootsKey, expiresAt: Date.now() + 5000, entries };
      this.archivePathCache.clear();
      for (const entry of entries) this.archivePathCache.set(entry.threadId, entry.filePath);
      return entries;
    });
    this.archiveIndexTask = { rootsKey, task };
    try { return await task; } finally { if (this.archiveIndexTask?.task === task) this.archiveIndexTask = undefined; }
  }

  private async scanArchiveIndex(roots: string[]): Promise<SessionArchiveIndexEntry[]> {
    const budget = { remaining: 100_000 };
    const files: string[] = [];
    for (const root of roots) files.push(...await listJsonlFiles(root, budget));
    const entries: SessionArchiveIndexEntry[] = [];
    const seen = new Set<string>();

    for (const filePath of files) {
      const fileName = path.basename(filePath);
      const matched = fileName.match(/([0-9a-f-]{36})\.jsonl$/i);
      if (!matched || seen.has(matched[1])) {
        continue;
      }
      seen.add(matched[1]);

      entries.push({
        threadId: matched[1],
        filePath,
        mtimeMs: await fs.stat(filePath).then((stat) => stat.mtimeMs).catch(() => 0),
      });
    }

    return entries;
  }

  private async findArchiveFileByThreadId(threadId: string): Promise<string | undefined> {
    await this.buildArchiveIndex();
    return this.archivePathCache.get(threadId);
  }

  private async readArchiveSummary(
    entry: SessionArchiveIndexEntry,
  ): Promise<ArchiveSummary | undefined> {
    const cached = this.archiveSummaryCache.get(entry.filePath);
    if (cached && cached.mtimeMs === (entry.mtimeMs ?? 0)) {
      return cached.summary;
    }

    const metadata: CodexSessionMetadata = {};
    let explicitTitle = "";
    let preview = "";
    let workspacePath = "";
    let createdAt = "";
    let updatedAt = "";
    let scannedLines = 0;
    let matchedSessionMeta = false;
    let isSubagent = false;

    await readArchiveLines(entry.filePath, (line) => {
      scannedLines += 1;
      const payload = line.payload ?? {};
      updateSessionMetadataFromLine(metadata, line);

      if (line.timestamp) {
        updatedAt = relativeTimeIso(line.timestamp, updatedAt || new Date(0).toISOString());
      }

      if (line.type === "session_meta") {
        const sessionMetaId = normalizeText(payload.id);
        const isCurrentArchiveMeta =
          !matchedSessionMeta
          && (
            !sessionMetaId
            || sessionMetaId.toLowerCase() === entry.threadId.toLowerCase()
          );
        if (isCurrentArchiveMeta) {
          matchedSessionMeta = true;
          isSubagent = isSubagentSessionSource(payload.source);
          workspacePath = normalizeText(payload.cwd) || workspacePath;
          createdAt = relativeTimeIso(
            line.timestamp,
            createdAt || new Date(0).toISOString(),
          );
          explicitTitle = firstUsefulImportableThreadTitle(
            payload.preview,
            payload.name,
          );
          if (isSubagent) {
            return false;
          }
        }
      }

      if (line.type === "event_msg" && payload.type === "user_message") {
        const userText = extractMessageText(payload);
        if (userText.length > 0) {
          preview = preview || userText;
        }
      }

      if (
        line.type === "event_msg"
        && payload.type === "item_completed"
        && isRecord(payload.item)
        && payload.item.type === "UserMessage"
      ) {
        const userText = extractMessageContentText(
          payload.item.content ?? payload.item.message ?? payload.item.text,
        );
        if (userText.length > 0) {
          preview = preview || userText;
        }
      }

      if (
        scannedLines >= SUMMARY_SCAN_LINE_LIMIT ||
        (workspacePath && preview && metadata.modelLabel)
      ) {
        return false;
      }
      return true;
    });

    if (!createdAt) {
      createdAt = entry.mtimeMs
        ? new Date(entry.mtimeMs).toISOString()
        : new Date(0).toISOString();
    }

    const summary: ArchiveSummary = {
      threadId: entry.threadId,
      title: selectImportableThreadTitle(explicitTitle, preview.slice(0, 48)),
      preview,
      workspacePath,
      createdAt,
      updatedAt:
        updatedAt ||
        (entry.mtimeMs
          ? new Date(entry.mtimeMs).toISOString()
          : createdAt),
      modelLabel: metadata.modelLabel,
      modelProvider: metadata.modelProvider,
      isSubagent,
    };
    this.archiveSummaryCache.delete(entry.filePath);
    this.archiveSummaryCache.set(entry.filePath, {
      mtimeMs: entry.mtimeMs ?? 0,
      summary,
    });
    while (this.archiveSummaryCache.size > ARCHIVE_SUMMARY_CACHE_LIMIT) {
      const oldestPath = this.archiveSummaryCache.keys().next().value as
        | string
        | undefined;
      if (!oldestPath) {
        break;
      }
      this.archiveSummaryCache.delete(oldestPath);
    }
    return summary;
  }
}

function extractSessionMetadata(lines: SessionArchiveLine[]): CodexSessionMetadata {
  let modelLabel = "";
  let modelProvider = "";

  for (const line of lines) {
    const payload = line.payload ?? {};
    if (line.type === "session_meta") {
      modelProvider = normalizeText(payload.model_provider) || modelProvider;
    }

    if (line.type === "turn_context") {
      // Codex app-server 实时事件当前不直接给基础模型名，
      // 但本地 session 归档会在每轮 turn_context 中记录真实 model。
      modelLabel = normalizeText(payload.model) || modelLabel;
    }
  }

  return {
    modelLabel: modelLabel || undefined,
    modelProvider: modelProvider || undefined,
  };
}

export function trimReplayEventsToRecentRounds(
  events: ServerMessage[],
  maxRounds: number,
): ServerMessage[] {
  if (maxRounds <= 0 || events.length === 0) {
    return [];
  }

  const userIndexes: number[] = [];
  for (let index = 0; index < events.length; index += 1) {
    if (events[index]?.type === "session-user-input") {
      userIndexes.push(index);
    }
  }

  const totalRounds = userIndexes.length + 1;
  const roundsToDrop = totalRounds - maxRounds;
  if (roundsToDrop <= 0) {
    return [...events];
  }

  const startIndex = userIndexes[roundsToDrop - 1];
  if (typeof startIndex !== "number") {
    return [...events];
  }

  return events.slice(startIndex);
}
