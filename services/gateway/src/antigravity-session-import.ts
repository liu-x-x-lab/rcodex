import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { resolveRealHostHome } from "./antigravity-env-builder.js";
import {
  trimReplayEventsToRecentRounds,
  type ImportableThreadSummary,
  type ImportedSessionReplay,
} from "./codex-session-import.js";
import { attachInlineVisualizationBlocks } from "./inline-visualization.js";
import type { ServerMessage, SessionOutputPayload } from "./protocol.js";

const VALID_CONVERSATION_ID_PATTERN = /^[A-Za-z0-9._-]+$/;
const SUMMARY_CACHE_LIMIT = 1000;
const SUMMARY_HEAD_LINE_LIMIT = 20;
const MAX_REPLAY_ROUNDS = 5;
const MAX_REPLAY_TOOL_COMMAND_CHARS = 500;
const MAX_REPLAY_TOOL_OUTPUT_CHARS = 8000;
const MAX_PENDING_TOOL_CALLS = 100;

interface AntigravityTranscriptToolCall {
  name?: unknown;
  args?: unknown;
}

interface AntigravityTranscriptLine {
  step_index?: unknown;
  source?: unknown;
  type?: unknown;
  status?: unknown;
  created_at?: unknown;
  model?: unknown;
  content?: unknown;
  thinking?: unknown;
  tool_calls?: unknown;
  error?: unknown;
}

interface AntigravitySummaryIndexEntry {
  conversationId: string;
  title: string;
  preview: string;
  workspacePath: string;
  updatedAt: string;
  isSubagent: boolean;
}

interface CachedAntigravitySummary {
  mtimeMs: number;
  size: number;
  dbSignature: string;
  annotationMtimeMs: number;
  summary: ImportableThreadSummary;
}

interface AntigravitySummaryHead {
  createdAt: string;
  updatedAt: string;
  firstUserText: string;
  modelLabel: string;
  hasConversationEvents: boolean;
}

export interface AntigravityListOptions {
  limit?: number;
}

export function defaultAntigravityHomePath(): string {
  return path.join(resolveRealHostHome(), ".gemini", "antigravity-cli");
}

function isValidConversationId(conversationId: string): boolean {
  return (
    conversationId.length > 0
    && conversationId !== "."
    && conversationId !== ".."
    && VALID_CONVERSATION_ID_PATTERN.test(conversationId)
  );
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function truncateText(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}…`;
}

function parseTimestampIso(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  // SQLite conversation_summaries.db 的 datetime 带空格和纳秒精度（如 2026-12-10 09:41:49.142924739+00:00）。
  const normalized = trimmed
    .replace(/^(\d{4}-\d{2}-\d{2})\s+/, "$1T")
    .replace(/(\.\d{3})\d+/, "$1");
  const parsed = Date.parse(normalized);
  if (!Number.isFinite(parsed)) return undefined;
  return new Date(parsed).toISOString();
}

function unwrapQuotedString(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed.trim();
    } catch {
      // 保留原始文本
    }
  }
  return trimmed;
}

function parseWorkspaceUris(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return "";
  }
  if (!Array.isArray(parsed)) return "";
  for (const entry of parsed) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("file://")) {
      try {
        const localPath = fileURLToPath(trimmed).trim();
        if (localPath) return localPath;
      } catch {
        continue;
      }
    } else if (path.isAbsolute(trimmed)) {
      return trimmed;
    }
  }
  return "";
}

function parseAnnotationPbtxtTitle(content: string): string {
  const match = /(?:^|\n)\s*title\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(content);
  if (!match?.[1]) return "";
  try {
    const parsed = JSON.parse(`"${match[1]}"`);
    return typeof parsed === "string" ? parsed.trim() : "";
  } catch {
    return match[1].replace(/\\"/g, "\"").replace(/\\\\/g, "\\").trim();
  }
}

function safeJsonParse(line: string): AntigravityTranscriptLine | undefined {
  try {
    const parsed = JSON.parse(line);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as AntigravityTranscriptLine)
      : undefined;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatToolCommand(call: AntigravityTranscriptToolCall): string {
  const name = normalizeText(call.name) || "tool";
  const args = isRecord(call.args) ? call.args : undefined;
  if (!args) return name;

  if (typeof args.CommandLine === "string" && args.CommandLine.trim()) {
    return truncateText(unwrapQuotedString(args.CommandLine), MAX_REPLAY_TOOL_COMMAND_CHARS);
  }
  const pathCandidate = [args.Path, args.TargetFile, args.AbsolutePath, args.DirectoryPath]
    .find((item): item is string => typeof item === "string" && item.trim().length > 0);
  if (pathCandidate) {
    return truncateText(`${name} ${unwrapQuotedString(pathCandidate)}`, MAX_REPLAY_TOOL_COMMAND_CHARS);
  }
  const queryCandidate = [args.Query, args.query, args.Description]
    .find((item): item is string => typeof item === "string" && item.trim().length > 0);
  if (queryCandidate) {
    return truncateText(`${name} ${unwrapQuotedString(queryCandidate)}`, MAX_REPLAY_TOOL_COMMAND_CHARS);
  }
  return truncateText(`${name} ${JSON.stringify(args)}`, MAX_REPLAY_TOOL_COMMAND_CHARS);
}

function detectGenericToolExitCode(line: AntigravityTranscriptLine, output: string): number {
  if (line.error !== undefined && line.error !== null && line.error !== "") {
    return 1;
  }
  if (normalizeText(line.status).toUpperCase() === "ERROR") {
    return 1;
  }
  const match = /\bCommand exited with code (\d+)/.exec(output);
  if (match?.[1]) {
    const code = Number.parseInt(match[1], 10);
    if (Number.isFinite(code) && code !== 0) return code;
  }
  return 0;
}

function buildAgentMessageOutputPayload(
  sessionId: string,
  itemId: string,
  text: string,
): SessionOutputPayload {
  const item = attachInlineVisualizationBlocks({
    type: "agentMessage",
    id: itemId,
    text,
  });
  return {
    sessionId,
    stream: "event",
    chunk: "",
    format: "jsonl",
    eventType: "item/completed",
    jsonPayload: {
      threadId: sessionId,
      item,
    },
  };
}

function buildReasoningOutputPayload(
  sessionId: string,
  itemId: string,
  thinking: string,
): SessionOutputPayload {
  return {
    sessionId,
    stream: "event",
    chunk: "",
    format: "jsonl",
    eventType: "item/completed",
    jsonPayload: {
      threadId: sessionId,
      item: {
        type: "reasoning",
        id: itemId,
        summary: [thinking],
      },
    },
  };
}

function buildCommandOutputPayload(
  sessionId: string,
  itemId: string,
  command: string,
  aggregatedOutput: string,
  exitCode: number,
): SessionOutputPayload {
  return {
    sessionId,
    stream: "event",
    chunk: "",
    format: "jsonl",
    eventType: "item/completed",
    jsonPayload: {
      threadId: sessionId,
      item: {
        type: "commandExecution",
        id: itemId,
        command,
        aggregatedOutput,
        exitCode,
      },
    },
  };
}

async function readTranscriptHead(filePath: string): Promise<AntigravitySummaryHead> {
  const stream = createReadStream(filePath, {
    encoding: "utf-8",
    highWaterMark: 16 * 1024,
  });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let createdAt = "";
  let updatedAt = "";
  let firstUserText = "";
  let modelLabel = "";
  let hasConversationEvents = false;
  let lineCount = 0;

  try {
    for await (const rawLine of rl) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      lineCount += 1;
      const parsed = safeJsonParse(trimmed);
      if (parsed) {
        const ts = parseTimestampIso(parsed.created_at);
        if (ts) {
          if (!createdAt) createdAt = ts;
          updatedAt = ts;
        }
        if (parsed.type === "USER_INPUT") {
          hasConversationEvents = true;
          const text = normalizeText(parsed.content);
          if (text && !firstUserText) {
            firstUserText = text;
          }
        } else if (parsed.type === "PLANNER_RESPONSE") {
          hasConversationEvents = true;
          const model = normalizeText(parsed.model);
          if (model && !modelLabel) modelLabel = model;
        }
      }
      if (
        (firstUserText && createdAt && lineCount >= 3)
        || lineCount >= SUMMARY_HEAD_LINE_LIMIT
      ) {
        break;
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  return {
    createdAt,
    updatedAt,
    firstUserText,
    modelLabel,
    hasConversationEvents,
  };
}

/**
 * 扫描并解析宿主机默认 Antigravity CLI（`$HOME/.gemini/antigravity-cli`）历史会话。
 * 仅读取宿主机默认目录，不越界扫描隔离账号槽位，且通过头行流式扫描与有界缓存控制列表开销。
 */
export class AntigravitySessionImportService {
  private readonly antigravityHomePath: string;
  private readonly brainRootPath: string;
  private readonly annotationsRootPath: string;
  private readonly summariesDbPath: string;
  private readonly historyFilePath: string;
  private readonly summaryCache = new Map<string, CachedAntigravitySummary>();

  constructor(antigravityHomePath = defaultAntigravityHomePath()) {
    this.antigravityHomePath = antigravityHomePath;
    this.brainRootPath = path.join(antigravityHomePath, "brain");
    this.annotationsRootPath = path.join(antigravityHomePath, "annotations");
    this.summariesDbPath = path.join(antigravityHomePath, "conversation_summaries.db");
    this.historyFilePath = path.join(antigravityHomePath, "history.jsonl");
  }

  async listImportableThreads(
    existingSessionIds: Set<string>,
    options: AntigravityListOptions = {},
  ): Promise<ImportableThreadSummary[]> {
    const brainEntries = await fs
      .readdir(this.brainRootPath, { withFileTypes: true })
      .catch(() => []);
    if (brainEntries.length === 0) {
      return [];
    }

    const dbIndex = await this.loadSummaryIndex();
    let historyWorkspaces: Map<string, string> | undefined;
    const summaries: ImportableThreadSummary[] = [];

    for (const entry of brainEntries) {
      if (!entry.isDirectory() || !isValidConversationId(entry.name)) {
        continue;
      }
      const conversationId = entry.name;
      if (existingSessionIds.has(conversationId)) {
        continue;
      }
      const dbEntry = dbIndex.get(conversationId);
      if (dbEntry?.isSubagent) {
        continue;
      }

      const transcript = await this.resolveTranscriptFile(conversationId, true);
      if (!transcript) {
        continue;
      }

      const annotation = await this.readAnnotationMeta(conversationId);
      const dbSignature = dbEntry
        ? `${dbEntry.updatedAt}\u0000${dbEntry.title}\u0000${dbEntry.preview}\u0000${dbEntry.workspacePath}`
        : "";
      const cached = this.summaryCache.get(conversationId);
      if (
        cached
        && cached.mtimeMs === transcript.mtimeMs
        && cached.size === transcript.size
        && cached.dbSignature === dbSignature
        && cached.annotationMtimeMs === annotation.mtimeMs
      ) {
        summaries.push(cached.summary);
        continue;
      }

      const head = await readTranscriptHead(transcript.filePath).catch(() => undefined);
      if (!head || !head.hasConversationEvents) {
        continue;
      }

      let workspacePath = dbEntry?.workspacePath ?? "";
      if (!workspacePath) {
        historyWorkspaces ??= await this.loadHistoryWorkspaces();
        workspacePath = historyWorkspaces.get(conversationId) ?? "";
      }

      const title =
        dbEntry?.title
        || annotation.title
        || head.firstUserText.slice(0, 48)
        || conversationId;
      const preview =
        dbEntry?.preview
        || head.firstUserText.slice(0, 200)
        || title;
      const updatedAt =
        dbEntry?.updatedAt
        || head.updatedAt
        || head.createdAt
        || transcript.mtimeIso
        || new Date(0).toISOString();
      const createdAt = head.createdAt || updatedAt;

      const summary: ImportableThreadSummary = {
        id: conversationId,
        provider: "antigravity",
        title,
        preview,
        workspacePath,
        createdAt,
        updatedAt,
        hasReplayableHistory: true,
      };
      this.rememberSummaryCache(conversationId, {
        mtimeMs: transcript.mtimeMs,
        size: transcript.size,
        dbSignature,
        annotationMtimeMs: annotation.mtimeMs,
        summary,
      });
      summaries.push(summary);
    }

    const sorted = summaries.sort((left, right) => {
      const timeOrder = right.updatedAt.localeCompare(left.updatedAt);
      if (timeOrder !== 0) return timeOrder;
      return left.id.localeCompare(right.id);
    });
    const limit = typeof options.limit === "number" && Number.isFinite(options.limit) && options.limit > 0
      ? Math.floor(options.limit)
      : undefined;
    return limit ? sorted.slice(0, limit) : sorted;
  }

  async loadReplayByConversationId(
    conversationId: string,
  ): Promise<ImportedSessionReplay | undefined> {
    if (!isValidConversationId(conversationId)) {
      return undefined;
    }

    const dbEntry = await this.loadSummaryEntryById(conversationId);
    if (dbEntry?.isSubagent) {
      return undefined;
    }

    const transcript = await this.resolveTranscriptFile(conversationId, false);
    if (!transcript) {
      return undefined;
    }

    const annotation = await this.readAnnotationMeta(conversationId);
    let workspacePath = dbEntry?.workspacePath ?? "";
    if (!workspacePath) {
      const historyWorkspaces = await this.loadHistoryWorkspaces();
      workspacePath = historyWorkspaces.get(conversationId) ?? "";
    }

    let title = dbEntry?.title || annotation.title || conversationId;
    let prompt = "";
    let latestPrompt = "";
    let modelLabel = "";
    let createdAt = "";
    let updatedAt = "";
    let eventSequence = 0;
    const replayEvents: ServerMessage[] = [];
    const pendingToolCalls: Array<{ itemId: string; command: string }> = [];

    const flushPendingToolCalls = (timestamp: string) => {
      while (pendingToolCalls.length > 0) {
        const pending = pendingToolCalls.shift()!;
        replayEvents.push({
          type: "session-output",
          sessionId: conversationId,
          timestamp,
          payload: buildCommandOutputPayload(
            conversationId,
            pending.itemId,
            pending.command,
            "",
            0,
          ),
        });
      }
    };

    const stream = createReadStream(transcript.filePath, {
      encoding: "utf-8",
      highWaterMark: 64 * 1024,
    });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    try {
      for await (const rawLine of rl) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;
        const line = safeJsonParse(trimmed);
        if (!line) continue;

        const timestamp =
          parseTimestampIso(line.created_at)
          ?? (updatedAt || createdAt || transcript.mtimeIso);
        if (!createdAt) createdAt = timestamp;
        updatedAt = timestamp;

        if (line.type === "USER_INPUT") {
          const userText = normalizeText(line.content);
          if (!userText) continue;
          flushPendingToolCalls(timestamp);
          if (!prompt) {
            prompt = userText;
            if (title === conversationId) {
              title = userText.slice(0, 48) || title;
            }
          }
          latestPrompt = userText;
          replayEvents.push({
            type: "session-user-input",
            sessionId: conversationId,
            timestamp,
            payload: {
              sessionId: conversationId,
              prompt: userText,
            },
          });
          continue;
        }

        if (line.type === "PLANNER_RESPONSE") {
          const model = normalizeText(line.model);
          if (model) modelLabel = model;

          const thinking = normalizeText(line.thinking);
          if (thinking) {
            eventSequence += 1;
            replayEvents.push({
              type: "session-output",
              sessionId: conversationId,
              timestamp,
              payload: buildReasoningOutputPayload(
                conversationId,
                `agy-imported-reasoning-${eventSequence}`,
                thinking,
              ),
            });
          }

          if (Array.isArray(line.tool_calls)) {
            for (const rawCall of line.tool_calls) {
              if (!isRecord(rawCall)) continue;
              if (pendingToolCalls.length >= MAX_PENDING_TOOL_CALLS) {
                pendingToolCalls.shift();
              }
              eventSequence += 1;
              pendingToolCalls.push({
                itemId: `agy-imported-tool-${eventSequence}`,
                command: formatToolCommand(rawCall as AntigravityTranscriptToolCall),
              });
            }
          }

          const assistantText = normalizeText(line.content);
          if (assistantText) {
            flushPendingToolCalls(timestamp);
            eventSequence += 1;
            replayEvents.push({
              type: "session-output",
              sessionId: conversationId,
              timestamp,
              payload: buildAgentMessageOutputPayload(
                conversationId,
                `agy-imported-agent-${eventSequence}`,
                assistantText,
              ),
            });
          }
          continue;
        }

        if (line.type === "GENERIC" && pendingToolCalls.length > 0) {
          const pending = pendingToolCalls.shift()!;
          const rawOutput = normalizeText(line.content);
          const output = rawOutput
            ? truncateText(rawOutput, MAX_REPLAY_TOOL_OUTPUT_CHARS)
            : "";
          replayEvents.push({
            type: "session-output",
            sessionId: conversationId,
            timestamp,
            payload: buildCommandOutputPayload(
              conversationId,
              pending.itemId,
              pending.command,
              output,
              detectGenericToolExitCode(line, rawOutput),
            ),
          });
        }
      }
    } finally {
      rl.close();
      stream.destroy();
    }

    if (replayEvents.length === 0 && !prompt && title === conversationId) {
      return undefined;
    }

    const baseTime = createdAt || dbEntry?.updatedAt || transcript.mtimeIso || new Date(0).toISOString();
    const finalUpdatedAt = dbEntry?.updatedAt || updatedAt || baseTime;
    flushPendingToolCalls(finalUpdatedAt);

    return {
      prompt: prompt || title,
      title,
      latestPrompt: latestPrompt || prompt || title,
      workspacePath,
      modelLabel: modelLabel || undefined,
      modelProvider: "Antigravity",
      createdAt: baseTime,
      updatedAt: finalUpdatedAt,
      events: [
        ...trimReplayEventsToRecentRounds(replayEvents, MAX_REPLAY_ROUNDS),
        {
          type: "session-finished",
          sessionId: conversationId,
          timestamp: finalUpdatedAt,
          payload: {
            sessionId: conversationId,
            status: "completed",
            exitCode: 0,
            session: undefined as never,
          },
        },
      ],
    };
  }

  private rememberSummaryCache(
    conversationId: string,
    entry: CachedAntigravitySummary,
  ): void {
    this.summaryCache.delete(conversationId);
    this.summaryCache.set(conversationId, entry);
    while (this.summaryCache.size > SUMMARY_CACHE_LIMIT) {
      const oldest = this.summaryCache.keys().next().value as string | undefined;
      if (!oldest) break;
      this.summaryCache.delete(oldest);
    }
  }

  private async resolveTranscriptFile(
    conversationId: string,
    preferCompact: boolean,
  ): Promise<{ filePath: string; mtimeMs: number; size: number; mtimeIso: string } | undefined> {
    const logsDir = path.join(this.brainRootPath, conversationId, ".system_generated", "logs");
    const candidates = preferCompact
      ? [path.join(logsDir, "transcript.jsonl"), path.join(logsDir, "transcript_full.jsonl")]
      : [path.join(logsDir, "transcript_full.jsonl"), path.join(logsDir, "transcript.jsonl")];

    for (const candidate of candidates) {
      const stats = await fs.stat(candidate).catch(() => undefined);
      if (stats?.isFile() && stats.size > 0) {
        return {
          filePath: candidate,
          mtimeMs: stats.mtimeMs,
          size: stats.size,
          mtimeIso: stats.mtime.toISOString(),
        };
      }
    }
    return undefined;
  }

  private async readAnnotationMeta(
    conversationId: string,
  ): Promise<{ title: string; mtimeMs: number }> {
    const filePath = path.join(this.annotationsRootPath, `${conversationId}.pbtxt`);
    const stats = await fs.stat(filePath).catch(() => undefined);
    if (!stats?.isFile()) {
      return { title: "", mtimeMs: 0 };
    }
    const content = await fs.readFile(filePath, "utf-8").catch(() => "");
    return {
      title: parseAnnotationPbtxtTitle(content),
      mtimeMs: stats.mtimeMs,
    };
  }

  private async loadSummaryIndex(): Promise<Map<string, AntigravitySummaryIndexEntry>> {
    const index = new Map<string, AntigravitySummaryIndexEntry>();
    const stats = await fs.stat(this.summariesDbPath).catch(() => undefined);
    if (!stats?.isFile()) return index;

    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(this.summariesDbPath, { readOnly: true });
      const rows = db.prepare(`
        SELECT conversation_id, title, preview, last_modified_time, workspace_uris,
               parent_conversation_id, nesting_depth
        FROM conversation_summaries
      `).all() as Array<Record<string, unknown>>;
      for (const row of rows) {
        const entry = this.mapSummaryRow(row);
        if (entry) index.set(entry.conversationId, entry);
      }
    } catch {
      // conversation_summaries.db 损坏、被占用或结构不兼容时静默降级为纯文件扫描。
    } finally {
      db?.close();
    }
    return index;
  }

  private async loadSummaryEntryById(
    conversationId: string,
  ): Promise<AntigravitySummaryIndexEntry | undefined> {
    const stats = await fs.stat(this.summariesDbPath).catch(() => undefined);
    if (!stats?.isFile()) return undefined;

    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(this.summariesDbPath, { readOnly: true });
      const row = db.prepare(`
        SELECT conversation_id, title, preview, last_modified_time, workspace_uris,
               parent_conversation_id, nesting_depth
        FROM conversation_summaries
        WHERE conversation_id = ?
        LIMIT 1
      `).get(conversationId) as Record<string, unknown> | undefined;
      return row ? this.mapSummaryRow(row) : undefined;
    } catch {
      return undefined;
    } finally {
      db?.close();
    }
  }

  private mapSummaryRow(
    row: Record<string, unknown>,
  ): AntigravitySummaryIndexEntry | undefined {
    const conversationId = normalizeText(row.conversation_id);
    if (!isValidConversationId(conversationId)) return undefined;
    const parentId = normalizeText(row.parent_conversation_id);
    const nestingDepth = typeof row.nesting_depth === "number" ? row.nesting_depth : 0;
    return {
      conversationId,
      title: normalizeText(row.title),
      preview: normalizeText(row.preview),
      workspacePath: parseWorkspaceUris(row.workspace_uris),
      updatedAt: parseTimestampIso(row.last_modified_time) ?? "",
      isSubagent: Boolean(parentId) || nestingDepth > 0,
    };
  }

  private async loadHistoryWorkspaces(): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const content = await fs.readFile(this.historyFilePath, "utf-8").catch(() => "");
    if (!content) return map;
    for (const rawLine of content.split("\n")) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (!isRecord(parsed)) continue;
      const conversationId = normalizeText(parsed.conversationId);
      const workspace = normalizeText(parsed.workspace);
      if (isValidConversationId(conversationId) && workspace && path.isAbsolute(workspace)) {
        map.set(conversationId, workspace);
      }
    }
    return map;
  }
}
