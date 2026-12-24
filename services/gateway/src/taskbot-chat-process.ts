import { existsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { redactMemorySecrets } from "./gateway-memory-validation.js";
import type { ServerMessage } from "./protocol.js";
import { isRecord } from "./session/session-payload-helpers.js";
import { turnIdOf } from "./taskbot-chat-turn-events.js";
import { TaskBotValidationError } from "./taskbot-types.js";

type ProcessItem =
  | { itemId: string; kind: "text"; op: "append" | "replace"; text: string;
      phase: "commentary" | "final_answer" | "unknown"; at?: string }
  | { itemId: string; kind: "command" | "file" | "tool"; title: string;
      status: "running" | "completed" | "failed"; at?: string; detail?: string };

const MAX_ITEM_AT_CACHE = 2_000;
const MAX_COMMAND_CHARS = 4_000;
const MAX_TOOL_DETAIL_CHARS = 2_000;
const MAX_TOOL_SUMMARY_CHARS = 120;

const PATH_ARG_KEYS = [
  "path",
  "file_path",
  "filePath",
  "TargetFile",
  "target_file",
  "targetFile",
  "AbsolutePath",
  "Path",
  "file",
  "notebook_path",
  "DirectoryPath",
  "SearchPath",
  "directory",
] as const;

const COMMAND_ARG_KEYS = ["CommandLine", "command", "cmd"] as const;
const QUERY_ARG_KEYS = ["query", "Query", "pattern", "SearchTerm", "keyword", "url", "uri"] as const;
const SUBAGENT_ARG_KEYS = ["agentType", "subagentType", "task", "description", "agentDescription", "Description", "prompt"] as const;
const SKIP_ARG_KEYS = new Set([
  "content",
  "text",
  "new_string",
  "old_string",
  "newString",
  "oldString",
  "CodeContent",
  "ReplacementContent",
  "diff",
  "patch",
  "output",
  "password",
  "token",
  "secret",
  "apiKey",
  "api_key",
]);

function truncateWithEllipsis(text: string, maxChars: number): string {
  const chars = [...text];
  if (chars.length <= maxChars) return text;
  if (maxChars <= 1) return chars.slice(0, maxChars).join("");
  return `${chars.slice(0, maxChars - 1).join("")}…`;
}

function formatReadablePath(rawPath: string): { display: string; full: string } {
  const full = rawPath.trim().replace(/^file:\/\//i, "").replace(/^(?:\.\.\/)+/, "");
  const parts = full.split("/").filter(Boolean);
  if (parts.length <= 3) {
    return { display: truncateWithEllipsis(full || "project-file", 96), full };
  }
  return { display: truncateWithEllipsis(`…/${parts.slice(-3).join("/")}`, 96), full };
}

function unwrapOuterQuotes(text: string): string {
  if (text.length < 2) return text;
  const first = text[0];
  const last = text[text.length - 1];
  if ((first === "'" || first === "\"") && last === first) {
    const inner = text.slice(1, -1);
    if (!inner.includes(first)) return inner;
  }
  return text;
}

/** 剥离 /bin/bash -lc、/bin/sh -c 等壳包装，同时保留多行换行符供行级折叠展开查看完整脚本。 */
function extractReadableCommand(rawCommand: unknown): string | undefined {
  let script: string | undefined;
  if (Array.isArray(rawCommand)) {
    const parts = rawCommand.filter((part): part is string => typeof part === "string" && part.length > 0);
    if (parts.length === 0) return undefined;
    if (
      parts.length >= 3
      && /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh$/i.test(parts[0]!.trim())
      && /^-[a-z]*c$/i.test(parts[1]!.trim())
    ) {
      script = parts.slice(2).join(" ");
    } else {
      script = parts.join(" ");
    }
  } else if (typeof rawCommand === "string") {
    script = rawCommand;
  }
  if (!script) return undefined;
  let cleaned = script.replace(/\r\n/g, "\n").trim();
  const shellMatch = /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh\s+-[a-z]*c\s+([\s\S]+)$/i.exec(cleaned);
  if (shellMatch?.[1]) {
    cleaned = unwrapOuterQuotes(shellMatch[1].trim()).trim();
  }
  if (!cleaned) return undefined;
  return truncateWithEllipsis(cleaned, MAX_COMMAND_CHARS);
}

function dedupeToolPrefix(toolName: string | undefined, target: string | undefined, fallbackTool: string): string {
  const cleanTool = toolName?.trim();
  const cleanTarget = target?.trim();
  const effectiveTool = cleanTool || fallbackTool;
  if (!cleanTarget) return effectiveTool;
  const lowerTool = effectiveTool.toLowerCase();
  const lowerTarget = cleanTarget.toLowerCase();
  if (
    lowerTarget === lowerTool
    || lowerTarget.startsWith(`${lowerTool} `)
    || lowerTarget.startsWith(`${lowerTool}:`)
    || lowerTarget.startsWith(`${lowerTool}\n`)
  ) {
    return cleanTarget;
  }
  return `${effectiveTool} ${cleanTarget}`;
}

function parseArgsObject(rawArgs: unknown): Record<string, unknown> | undefined {
  if (isRecord(rawArgs)) return rawArgs;
  if (typeof rawArgs === "string" && rawArgs.trim().startsWith("{") && rawArgs.length <= 4_096) {
    try {
      const parsed = JSON.parse(rawArgs);
      if (isRecord(parsed)) return parsed;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function extractToolArgsDetail(
  item: Record<string, unknown>,
): { summary?: string; detail?: string } {
  const containers = [
    item,
    parseArgsObject(item.arguments),
    parseArgsObject(item.input),
    parseArgsObject(item.params),
    parseArgsObject(item.action),
  ].filter((obj): obj is Record<string, unknown> => Boolean(obj));

  for (const container of containers) {
    for (const key of PATH_ARG_KEYS) {
      const val = container[key];
      if (typeof val === "string" && val.trim()) {
        const formatted = formatReadablePath(val);
        return {
          summary: formatted.display,
          ...(formatted.display !== formatted.full
            ? { detail: truncateWithEllipsis(formatted.full, MAX_TOOL_DETAIL_CHARS) }
            : {}),
        };
      }
    }
  }

  for (const container of containers) {
    for (const key of COMMAND_ARG_KEYS) {
      const cmd = extractReadableCommand(container[key]);
      if (cmd) {
        const firstLine = cmd.split("\n")[0]?.trim() ?? cmd;
        const compact = truncateWithEllipsis(firstLine, MAX_TOOL_SUMMARY_CHARS);
        return {
          summary: compact,
          ...(cmd.includes("\n") || compact !== cmd
            ? { detail: truncateWithEllipsis(cmd, MAX_TOOL_DETAIL_CHARS) }
            : {}),
        };
      }
    }
  }

  for (const container of containers) {
    for (const key of QUERY_ARG_KEYS) {
      const val = container[key];
      if (typeof val === "string" && val.trim()) {
        const full = val.trim().replace(/\r\n/g, "\n");
        const firstLine = full.split("\n")[0]?.trim() ?? full;
        const compact = truncateWithEllipsis(firstLine, MAX_TOOL_SUMMARY_CHARS);
        return {
          summary: compact,
          ...(full.includes("\n") || compact !== full
            ? { detail: truncateWithEllipsis(full, MAX_TOOL_DETAIL_CHARS) }
            : {}),
        };
      }
    }
    const queries = container.queries;
    if (Array.isArray(queries)) {
      const first = queries.find((q): q is string => typeof q === "string" && Boolean(q.trim()));
      if (first) {
        const compact = truncateWithEllipsis(first.trim(), MAX_TOOL_SUMMARY_CHARS);
        const fullList = queries.filter((q): q is string => typeof q === "string" && Boolean(q.trim())).join("\n");
        return {
          summary: compact,
          ...(queries.length > 1 || compact !== first.trim()
            ? { detail: truncateWithEllipsis(fullList, MAX_TOOL_DETAIL_CHARS) }
            : {}),
        };
      }
    }
  }

  for (const container of containers) {
    for (const key of SUBAGENT_ARG_KEYS) {
      const val = container[key];
      if (typeof val === "string" && val.trim()) {
        const full = val.trim().replace(/\r\n/g, "\n");
        const firstLine = full.split("\n")[0]?.trim() ?? full;
        const compact = truncateWithEllipsis(firstLine, MAX_TOOL_SUMMARY_CHARS);
        return {
          summary: compact,
          ...(full.includes("\n") || compact !== full
            ? { detail: truncateWithEllipsis(full, MAX_TOOL_DETAIL_CHARS) }
            : {}),
        };
      }
    }
  }

  // 兜底从 arguments/input/params 提取少量短标量参数，跳过大段文件内容与敏感字段
  for (const container of containers.slice(1)) {
    const pairs: string[] = [];
    for (const [k, v] of Object.entries(container)) {
      if (SKIP_ARG_KEYS.has(k) || /password|token|secret|key/i.test(k)) continue;
      if (typeof v === "string" && v.trim()) {
        pairs.push(`${k}=${truncateWithEllipsis(v.trim().replace(/\s+/g, " "), 48)}`);
      } else if (typeof v === "number" || typeof v === "boolean") {
        pairs.push(`${k}=${String(v)}`);
      }
      if (pairs.length >= 4) break;
    }
    if (pairs.length > 0) {
      const joined = pairs.join(", ");
      const compact = truncateWithEllipsis(joined, MAX_TOOL_SUMMARY_CHARS);
      return {
        summary: compact,
        ...(compact !== joined ? { detail: truncateWithEllipsis(joined, MAX_TOOL_DETAIL_CHARS) } : {}),
      };
    }
  }

  return {};
}

function buildStepProjection(
  kind: "command" | "file" | "tool",
  item: Record<string, unknown>,
): { title: string; detail?: string } {
  const toolName = nonBlank(
    item.tool,
    item.name,
    item.toolName,
    typeof item.server === "string" && item.server.trim() && typeof item.method === "string" && item.method.trim()
      ? `${item.server.trim()}:${item.method.trim()}`
      : undefined,
    item.method,
  );
  const rawTitle = nonBlank(item.title);

  if (kind === "command") {
    const cleanedCmd = extractReadableCommand(item.command);
    if (cleanedCmd) {
      return { title: dedupeToolPrefix(toolName, cleanedCmd, "Shell") };
    }
    if (rawTitle) {
      return { title: toolName ? dedupeToolPrefix(toolName, rawTitle, "Shell") : rawTitle };
    }
    return { title: toolName || "Shell" };
  }

  if (kind === "file") {
    const rawPaths: string[] = [];
    if (Array.isArray(item.changes)) {
      for (const ch of item.changes) {
        const candidate = typeof ch === "string"
          ? ch
          : isRecord(ch)
            ? nonBlank(ch.path, ch.filePath, ch.targetFile)
            : undefined;
        if (candidate) rawPaths.push(candidate);
      }
    }
    if (rawPaths.length === 0) {
      const single = nonBlank(item.path, item.filePath, item.targetFile);
      if (single) rawPaths.push(single);
    }
    if (rawPaths.length === 0 && rawTitle) {
      const stripped = rawTitle.trim().replace(/^(?:File|Read|Edit|Write)\s+/i, "");
      if (stripped) rawPaths.push(stripped);
    }

    const uniqueFullPaths = [...new Set(rawPaths.map((p) => formatReadablePath(p).full).filter(Boolean))];
    if (uniqueFullPaths.length > 0) {
      const first = formatReadablePath(uniqueFullPaths[0]!);
      const summary = uniqueFullPaths.length > 1
        ? `${first.display} 等 ${uniqueFullPaths.length} 处`
        : first.display;
      const detail = uniqueFullPaths.length > 1 || first.display !== first.full
        ? truncateWithEllipsis(uniqueFullPaths.join("\n"), MAX_TOOL_DETAIL_CHARS)
        : undefined;
      return {
        title: dedupeToolPrefix(toolName, summary, "Edit"),
        ...(detail ? { detail } : {}),
      };
    }
    return { title: toolName || "Edit" };
  }

  // kind === "tool"
  const fallbackTool = item.type === "webSearch" ? "Search" : "Tool";
  const argExtracted = extractToolArgsDetail(item);
  let targetSummary = argExtracted.summary;
  let detail = argExtracted.detail;

  if (rawTitle) {
    const fileMatch = rawTitle.trim().match(/^(File|Read|Edit|Write)\s+(?:\.\.\/)*(.+)$/i);
    if (fileMatch) {
      const formatted = formatReadablePath(fileMatch[2]!);
      const titleTool = toolName ?? fileMatch[1];
      const titleText = dedupeToolPrefix(titleTool, formatted.display, fallbackTool);
      if (!detail && formatted.display !== formatted.full) {
        detail = truncateWithEllipsis(formatted.full, MAX_TOOL_DETAIL_CHARS);
      }
      return {
        title: titleText,
        ...(detail ? { detail } : {}),
      };
    }
    if (!targetSummary) {
      targetSummary = rawTitle.trim().replace(/^(?:\.\.\/)+/, "");
    } else if (!detail && rawTitle.trim() !== targetSummary && rawTitle.trim() !== toolName) {
      // 参数提炼已作为首行摘要时，若原始 title 含补充上下文可收入 detail
      const fullTitle = rawTitle.trim();
      if (fullTitle.length > targetSummary.length) {
        detail = truncateWithEllipsis(fullTitle, MAX_TOOL_DETAIL_CHARS);
      }
    }
  }

  const title = dedupeToolPrefix(toolName, targetSummary, fallbackTool);
  return {
    title,
    ...(detail && detail !== title && detail !== targetSummary ? { detail } : {}),
  };
}

function resolveEventIsoTimestamp(...candidates: unknown[]): string {
  for (const raw of candidates) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString();
    }
  }
  return new Date().toISOString();
}

export function chatProcessFile(chatDir: string): string {
  return path.join(chatDir, "process.sqlite");
}

function nonBlank(...values: unknown[]): string | undefined {
  return values.find((v): v is string => typeof v === "string" && !!v.trim());
}

// 仅投影公开消息与脱敏后的步骤标题/精简详情，不复制原始命令输出、推理全文、文件正文或整个 JSON。
function publicText(text: string): string {
  if (!/password|token|secret|key|密码|口令|令牌|密钥|bearer|sshpass|sk-|gh[pousr]_|AKIA|:\/\//i.test(text)) return text;
  return redactMemorySecrets(text);
}

type Step = Exclude<ProcessItem, { kind: "text" }>;

function restoreTool(step: Step, previous?: Step): void {
  if (step.kind !== "tool" || previous?.kind !== "tool" || previous.title === "Tool") return;
  // Codex 完成包可能仅含 type/id。只继承已脱敏的展示字段，状态仍取当前事件。
  if (step.title === "Tool" || (!step.title.includes(" ") && previous.title.startsWith(step.title + " "))) {
    step.title = previous.title;
    if (!step.detail && previous.detail) step.detail = previous.detail;
  }
}

export class TaskBotChatProcess {
  private readonly db: DatabaseSync;
  private readonly insert: StatementSync;
  private seq = 0;
  private staged?: StatementSync;
  private fallbackId = 0;
  private pendingTextId?: string;
  private steeringTextId?: string;
  private prefix = "";
  private generation = 0;
  private closed = false;
  private readonly activeTools = new Map<string, Step>();
  private readonly itemFirstAt = new Map<string, string>();

  constructor(chatDir: string, readonly turnId: string) {
    this.db = new DatabaseSync(chatProcessFile(chatDir));
    try {
      // 每个智能体独立日志，按轮次和序号定位。单条 INSERT 原子提交，不在 JS 中积压写队列。
      this.db.exec(`PRAGMA journal_mode=WAL;
        PRAGMA synchronous=NORMAL;
        PRAGMA cache_size=-1024;
        CREATE TABLE IF NOT EXISTS events (
          turn TEXT NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL,
          PRIMARY KEY(turn,seq)
        ) WITHOUT ROWID`);
      this.insert = this.db.prepare("INSERT INTO events(turn,seq,body) VALUES(?,?,?)");
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  // 故障重试和 ACP 重启可能复用 itemId，用户轮次游标继续递增。
  nextAttempt(steered = false): void {
    this.pendingTextId = steered ? this.steeringTextId : undefined;
    this.steeringTextId = undefined;
    this.activeTools.clear();
    this.prefix = `attempt-${++this.generation}:`;
  }

  // 续聊握手返回前原生轮次尚未确认。仅暂存白名单投影，确认后一次提交并分配连续游标。
  resolveBinding(nativeId?: string, discard = false): void {
    if (discard) this.steeringTextId = undefined;
    if (!this.staged || this.closed) return;
    if (!discard) {
      const added = this.db.prepare(`INSERT INTO events(turn, seq, body)
        SELECT ?, ? + row_number() OVER (ORDER BY rowid), body FROM pending
        WHERE native IS NULL OR ? IS NULL OR native = ?`).run(this.turnId, this.seq, nativeId ?? null, nativeId ?? null);
      this.seq += Number(added.changes);
    }
    this.db.exec("DROP TABLE pending");
    this.staged = undefined;
  }

  capture(message: ServerMessage, stage: boolean | "steer" = false): void {
    if (this.closed || message.type !== "session-output") return;
    const { eventType, jsonPayload: json, chunk } = message.payload;
    const delta = eventType === "item/agentMessage/delta";
    if (!delta && eventType !== "item/started" && eventType !== "item/updated" && eventType !== "item/completed") return;
    const item = isRecord(json?.item) ? json.item : {};
    const id = nonBlank(item.id, json?.itemId, json?.item_id);
    // ACP 换轮的第一条事件可能早于 steer 返回，与换轮后的更新必须共享同一前缀。
    const prefix = stage === "steer" ? `attempt-${this.generation + 1}:` : this.prefix;
    const eventAt = resolveEventIsoTimestamp(item.at, item.timestamp, json?.timestamp, message.timestamp);
    const write = (entry: ProcessItem) => {
      const fullId = prefix + entry.itemId;
      let at = this.itemFirstAt.get(fullId);
      if (!at) {
        at = entry.at ?? eventAt;
        if (this.itemFirstAt.size >= MAX_ITEM_AT_CACHE) {
          const oldest = this.itemFirstAt.keys().next().value;
          if (oldest !== undefined) this.itemFirstAt.delete(oldest);
        }
        this.itemFirstAt.set(fullId, at);
      }
      // 暂存阶段尚未确定原生轮次，不允许被丢弃的事件污染后续工具。
      if (!stage && entry.kind === "tool" && id) {
        if (eventType !== "item/started") restoreTool(entry, this.activeTools.get(fullId));
        this.activeTools.delete(fullId);
        if (eventType !== "item/completed") {
          if (this.activeTools.size >= MAX_ITEM_AT_CACHE) {
            const oldest = this.activeTools.keys().next().value;
            if (oldest !== undefined) this.activeTools.delete(oldest);
          }
          this.activeTools.set(fullId, entry);
        }
      }
      const body = JSON.stringify({ ...entry, itemId: fullId, at });
      if (stage) {
        if (!this.staged) {
          this.db.exec("CREATE TEMP TABLE pending(native TEXT, body TEXT NOT NULL)");
          this.staged = this.db.prepare("INSERT INTO pending(native,body) VALUES(?,?)");
        }
        this.staged.run(turnIdOf(message) ?? null, body);
      } else {
        this.insert.run(this.turnId, this.seq + 1, body);
        this.seq++;
      }
    };
    if (delta || item.type === "agentMessage") {
      const text = delta ? (typeof json?.delta === "string" ? json.delta : chunk) : item.text;
      const pending = stage === "steer" ? "steeringTextId" : "pendingTextId";
      const itemId = id ?? this[pending] ?? `text-${++this.fallbackId}`;
      this[pending] = eventType === "item/completed" ? undefined : itemId;
      if (typeof text !== "string" || !text) return;
      const phase = item.phase ?? json?.phase;
      write({ itemId, kind: "text", op: delta ? "append" : "replace", text: publicText(text),
        phase: phase === "commentary" || phase === "final_answer" ? phase : "unknown" });
      return;
    }
    const kind = item.type === "commandExecution" ? "command" : item.type === "fileChange" ? "file"
      : ["toolCall", "dynamicToolCall", "mcpToolCall", "claudeTool", "webSearch", "collabAgentToolCall"].includes(String(item.type))
        ? "tool" : undefined;
    if (!kind) return;
    const projection = buildStepProjection(kind, item);
    const failed = ["failed", "declined", "error", "cancelled", "canceled"].includes(String(item.status))
      || item.success === false || (typeof item.exitCode === "number" && item.exitCode !== 0);
    write({
      itemId: id ?? `step-${++this.fallbackId}`,
      kind,
      title: publicText(projection.title),
      status: failed ? "failed" : eventType === "item/completed" || item.status === "completed" ? "completed" : "running",
      ...(projection.detail ? { detail: publicText(projection.detail) } : {}),
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}

export function readChatProcess(chatDir: string, turnId: string, after: number, limit: number) {
  if (!/^msg_[\w-]{1,80}$/.test(turnId) || !Number.isSafeInteger(after) || after < 0
    || !Number.isSafeInteger(limit) || limit < 1) {
    throw new TaskBotValidationError("过程轮次或分页参数无效", "taskbot_invalid_process_page", 400);
  }
  const events: (ProcessItem & { seq: number })[] = [];
  const file = chatProcessFile(chatDir);
  let hasMore = false;
  if (existsSync(file)) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const size = Math.min(limit, 200);
      const query = db.prepare("SELECT seq,body FROM events WHERE turn=? AND seq>? ORDER BY seq LIMIT ?");
      const tools = new Map<string, Step>();
      let checkedHistory = after === 0;
      let bytes = 0;
      // 逐条读取，超过软预算时留到下一页，单条长消息始终完整返回。
      for (const row of query.iterate(turnId, after, size + 1)) {
        const body = String(row.body);
        if (events.length === size) {
          hasMore = true;
          break;
        }
        let eventBytes = Buffer.byteLength(body);
        const event: ProcessItem = JSON.parse(body);
        if (event.kind === "tool") {
          // 旧流水仅在遇到跨页空标题时回看一次，按主键倒序，绝不扫描整轮或重写原记录。
          if (!checkedHistory && event.title === "Tool" && !tools.has(event.itemId)) {
            checkedHistory = true;
            const prior = db.prepare("SELECT body FROM events WHERE turn=? AND seq<=? ORDER BY seq DESC LIMIT 200");
            let remaining = 256 * 1024;
            for (const prev of prior.iterate(turnId, after)) {
              const raw = String(prev.body);
              remaining -= Buffer.byteLength(raw);
              if (remaining < 0) break;
              const old: ProcessItem = JSON.parse(raw);
              if (old.kind === "tool" && old.title !== "Tool" && !tools.has(old.itemId)) tools.set(old.itemId, old);
            }
          }
          const originalTitle = event.title;
          restoreTool(event, tools.get(event.itemId));
          if (event.title !== originalTitle) eventBytes = Buffer.byteLength(JSON.stringify(event));
          tools.set(event.itemId, event);
        }
        bytes += eventBytes;
        if (events.length && bytes > 256 * 1024) {
          hasMore = true;
          break;
        }
        events.push({ seq: Number(row.seq), ...event });
      }
    } finally {
      db.close();
    }
  }
  return { turnId, events, nextCursor: events.at(-1)?.seq ?? after, hasMore };
}
