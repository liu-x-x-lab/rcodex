import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { redactMemorySecrets } from "./gateway-memory-validation.js";
import type { TaskBotStore } from "./taskbot-store.js";
import {
  assertValidBotId,
  computeTaskBotLoadLevel,
  formatWorklogDateYmd,
  TASKBOT_ACTIVITY_SOURCES,
  TASKBOT_MAX_WORKLOG_BYTES,
  TASKBOT_MAX_WORKLOG_DAYS,
  TaskBotValidationError,
  type TaskBotActivityBySource,
  type TaskBotActivitySource,
  type TaskBotActivityState,
  type TaskBotActivitySummary,
  type TaskBotWorklogEntry,
  type TaskBotWorklogStatus,
} from "./taskbot-types.js";

const MAX_SUMMARY_CHARS = 240;
const MAX_SOURCE_TITLE_CHARS = 120;
const VALID_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_SOURCE_SET = new Set<string>(TASKBOT_ACTIVITY_SOURCES);

export interface RecordTaskBotWorklogInput {
  source: TaskBotActivitySource;
  sourceId?: string;
  sourceTitle?: string;
  summary: string;
  status: TaskBotWorklogStatus;
  durationMs?: number;
  model?: string;
  createdAt?: string;
}

export interface TaskBotWorklogsQueryResult {
  date: string;
  summary: TaskBotActivitySummary;
  entries: TaskBotWorklogEntry[];
  totalCount: number;
  availableDates: string[];
  report: null;
}

export interface TaskBotWorklogServiceOptions {
  now?: () => Date;
  onRecorded?: (entry: TaskBotWorklogEntry) => void;
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tmpPath, content, "utf8");
  await fs.rename(tmpPath, filePath);
}

async function readJsonOrUndefined<T>(filePath: string): Promise<T | undefined> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    return undefined;
  }
}

async function readTextOrEmpty(filePath: string): Promise<string> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return "";
    return "";
  }
}

function emptyBySource(): TaskBotActivityBySource {
  return { group: 0, chat: 0, task: 0, heartbeat: 0 };
}

/** 剥离内部控制块与多余 Markdown 符号，并对敏感字段脱敏后截断为单行紧凑摘要。 */
export function sanitizeWorklogText(raw: string, maxChars = MAX_SUMMARY_CHARS): string {
  const withoutBlocks = raw
    .replace(/```(?:botgroup-action|rcodex-schedule-action)[\s\S]*?```/gi, "")
    .replace(/```[\s\S]*?```/g, " [代码块] ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  const safe = redactMemorySecrets(withoutBlocks).trim();
  const chars = [...safe];
  if (chars.length <= maxChars) return safe;
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join("")}…`;
}

function sourceLabelZh(source: TaskBotActivitySource): string {
  switch (source) {
    case "group":
      return "协作群";
    case "chat":
      return "私聊";
    case "task":
      return "后台任务";
    case "heartbeat":
      return "主动巡检";
  }
}

/**
 * 小助手每日工作流水服务：
 * - 彻底隔离于 MEMORY.md，不灌入常规对话 Prompt；
 * - 记录协作群、私聊、后台任务、巡检 4 渠道工作流水与活动负荷；
 * - 单日 JSONL 严格限制 64 KiB，滚动保留 60 天。
 */
export class TaskBotWorklogService {
  private readonly now: () => Date;
  private readonly onRecorded?: (entry: TaskBotWorklogEntry) => void;
  private readonly writeLocks = new Map<string, Promise<unknown>>();
  private readonly pendingWrites = new Set<Promise<unknown>>();

  constructor(
    private readonly store: TaskBotStore,
    options: TaskBotWorklogServiceOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.onRecorded = options.onRecorded;
  }

  private async serialized<T>(botId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.writeLocks.get(botId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(fn);
    this.writeLocks.set(botId, next);
    try {
      return await next;
    } finally {
      if (this.writeLocks.get(botId) === next) {
        this.writeLocks.delete(botId);
      }
    }
  }

  /** 等待当前在途的异步流水写入完成，供测试清理或服务停机使用。 */
  async flush(): Promise<void> {
    while (this.pendingWrites.size > 0) {
      await Promise.allSettled([...this.pendingWrites]);
    }
  }

  private assertDateStr(rawDate?: string): string {
    const clean = rawDate?.trim();
    if (!clean) return formatWorklogDateYmd(this.now());
    if (!VALID_DATE_RE.test(clean)) {
      throw new TaskBotValidationError("日期格式不正确（应为 YYYY-MM-DD）", "taskbot_invalid_worklog_date", 400);
    }
    return clean;
  }

  /**
   * 异步埋点入口（0 Token）：更新小助手活动态并追加当日工作流水。
   * 写入异常静默吞掉或降级，避免阻塞或破坏主业务回合。
   */
  async record(botId: string, input: RecordTaskBotWorklogInput): Promise<TaskBotWorklogEntry | undefined> {
    const task = this.recordInternal(botId, input);
    this.pendingWrites.add(task);
    try {
      return await task;
    } finally {
      this.pendingWrites.delete(task);
    }
  }

  private async recordInternal(botId: string, input: RecordTaskBotWorklogInput): Promise<TaskBotWorklogEntry | undefined> {
    const id = assertValidBotId(botId);
    const bot = await this.store.getBot(id).catch(() => undefined);
    if (!bot) return undefined;

    const eventDate = input.createdAt ? new Date(input.createdAt) : this.now();
    const validDate = Number.isFinite(eventDate.getTime()) ? eventDate : this.now();
    const createdAt = input.createdAt && Number.isFinite(Date.parse(input.createdAt))
      ? new Date(input.createdAt).toISOString()
      : validDate.toISOString();
    const dateKey = formatWorklogDateYmd(validDate);
    const durationMs = typeof input.durationMs === "number" && Number.isFinite(input.durationMs)
      ? Math.max(0, Math.round(input.durationMs))
      : undefined;
    const summary = sanitizeWorklogText(input.summary, MAX_SUMMARY_CHARS) || `${sourceLabelZh(input.source)}处理`;
    const sourceTitle = input.sourceTitle
      ? sanitizeWorklogText(input.sourceTitle, MAX_SOURCE_TITLE_CHARS)
      : undefined;

    const entry: TaskBotWorklogEntry = {
      id: `wl_${randomUUID().slice(0, 10)}`,
      botId: id,
      source: input.source,
      ...(input.sourceId?.trim() ? { sourceId: input.sourceId.trim().slice(0, 120) } : {}),
      ...(sourceTitle ? { sourceTitle } : {}),
      summary,
      status: input.status,
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(input.model?.trim() ? { model: input.model.trim().slice(0, 120) } : {}),
      createdAt,
    };

    return await this.serialized(id, async () => {
      const stillExists = await this.store.getBot(id).catch(() => undefined);
      if (!stillExists) return undefined;
      const botDir = this.store.botDir(id);
      const worklogsDir = this.store.worklogsDir(id);
      await fs.mkdir(worklogsDir, { recursive: true });

      // 1. 更新 activity-state.json（按事件所属自然日累计当日负荷，且仅在事件更新时刷新 lastActiveAt）
      const statePath = path.join(botDir, "activity-state.json");
      const currentState = await readJsonOrUndefined<Partial<TaskBotActivityState>>(statePath);
      const todayKey = formatWorklogDateYmd(this.now());
      const prevActiveMs = currentState?.lastActiveAt ? Date.parse(currentState.lastActiveAt) : 0;
      const entryMs = Date.parse(createdAt);
      const isLatest = !Number.isFinite(prevActiveMs) || entryMs >= prevActiveMs;

      const baseSameDay = currentState?.todayDate === dateKey;
      const baseBySource: TaskBotActivityBySource = baseSameDay && currentState?.bySource
        ? {
            group: Math.max(0, Number(currentState.bySource.group ?? 0)),
            chat: Math.max(0, Number(currentState.bySource.chat ?? 0)),
            task: Math.max(0, Number(currentState.bySource.task ?? 0)),
            heartbeat: Math.max(0, Number(currentState.bySource.heartbeat ?? 0)),
          }
        : emptyBySource();

      // 若记录恰好属于当前系统日（绝大多数场景）或更新同一天统计
      const shouldUpdateTodayBucket = dateKey === todayKey || !currentState?.todayDate || currentState.todayDate <= dateKey;
      const nextState: TaskBotActivityState = shouldUpdateTodayBucket
        ? {
            lastActiveAt: isLatest ? createdAt : currentState?.lastActiveAt,
            lastSource: isLatest ? entry.source : currentState?.lastSource,
            ...(isLatest
              ? (entry.sourceTitle ? { lastSourceTitle: entry.sourceTitle } : {})
              : (currentState?.lastSourceTitle ? { lastSourceTitle: currentState.lastSourceTitle } : {})),
            lastStatus: isLatest ? entry.status : currentState?.lastStatus,
            todayDate: dateKey,
            todayTotal: (baseSameDay ? Math.max(0, Number(currentState?.todayTotal ?? 0)) : 0) + 1,
            todayFailed: (baseSameDay ? Math.max(0, Number(currentState?.todayFailed ?? 0)) : 0) + (entry.status === "failed" ? 1 : 0),
            todayDurationMs: (baseSameDay ? Math.max(0, Number(currentState?.todayDurationMs ?? 0)) : 0) + (durationMs ?? 0),
            bySource: {
              ...baseBySource,
              [entry.source]: baseBySource[entry.source] + 1,
            },
          }
        : {
            lastActiveAt: isLatest ? createdAt : currentState?.lastActiveAt,
            lastSource: isLatest ? entry.source : currentState?.lastSource,
            ...(isLatest
              ? (entry.sourceTitle ? { lastSourceTitle: entry.sourceTitle } : {})
              : (currentState?.lastSourceTitle ? { lastSourceTitle: currentState.lastSourceTitle } : {})),
            lastStatus: isLatest ? entry.status : currentState?.lastStatus,
            todayDate: currentState?.todayDate ?? todayKey,
            todayTotal: Math.max(0, Number(currentState?.todayTotal ?? 0)),
            todayFailed: Math.max(0, Number(currentState?.todayFailed ?? 0)),
            todayDurationMs: Math.max(0, Number(currentState?.todayDurationMs ?? 0)),
            bySource: currentState?.bySource ? { ...emptyBySource(), ...currentState.bySource } : emptyBySource(),
          };

      await atomicWriteFile(statePath, `${JSON.stringify(nextState, null, 2)}\n`);

      // 2. 追加写入 worklogs/YYYY-MM-DD.jsonl（单日上限 64 KiB，超出从头部裁剪完整行）
      const logPath = path.join(worklogsDir, `${dateKey}.jsonl`);
      const existingRaw = await readTextOrEmpty(logPath);
      const line = JSON.stringify(entry);
      const lines = existingRaw
        ? existingRaw.split(/\r?\n/).filter((l) => l.trim().length > 0)
        : [];
      lines.push(line);

      let serialized = `${lines.join("\n")}\n`;
      while (Buffer.byteLength(serialized, "utf8") > TASKBOT_MAX_WORKLOG_BYTES && lines.length > 1) {
        lines.shift();
        serialized = `${lines.join("\n")}\n`;
      }
      if (Buffer.byteLength(serialized, "utf8") > TASKBOT_MAX_WORKLOG_BYTES) {
        // 极端单条超限兜底截断摘要
        const trimmedEntry: TaskBotWorklogEntry = {
          ...entry,
          summary: sanitizeWorklogText(entry.summary, 120),
        };
        serialized = `${JSON.stringify(trimmedEntry)}\n`;
      }
      await atomicWriteFile(logPath, serialized);
      try {
        this.onRecorded?.(entry);
      } catch {
        // 活动通知失败不得影响已完成的流水落盘。
      }

      // 3. 仅清理超过 60 天保留上限的流水，保留历史日报文件
      await this.pruneOldWorklogFiles(id);

      return entry;
    });
  }

  private async pruneOldWorklogFiles(botId: string): Promise<void> {
    const dates = await this.listAvailableDates(botId);
    if (dates.length <= TASKBOT_MAX_WORKLOG_DAYS) return;
    const dir = this.store.worklogsDir(botId);
    for (const staleDate of dates.slice(TASKBOT_MAX_WORKLOG_DAYS)) {
      await fs.unlink(path.join(dir, `${staleDate}.jsonl`)).catch(() => undefined);
    }
  }

  async listAvailableDates(botId: string): Promise<string[]> {
    const id = assertValidBotId(botId);
    const dir = this.store.worklogsDir(id);
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const dates = new Set<string>();
    for (const item of entries) {
      if (!item.isFile()) continue;
      const match = item.name.match(/^(\d{4}-\d{2}-\d{2})\.jsonl$/);
      if (match?.[1]) dates.add(match[1]);
    }
    return [...dates].sort((a, b) => b.localeCompare(a));
  }

  async readEntriesForDate(botId: string, date: string): Promise<TaskBotWorklogEntry[]> {
    const id = assertValidBotId(botId);
    const cleanDate = this.assertDateStr(date);
    const raw = await readTextOrEmpty(path.join(this.store.worklogsDir(id), `${cleanDate}.jsonl`));
    if (!raw) return [];
    const entries: TaskBotWorklogEntry[] = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as TaskBotWorklogEntry;
        if (parsed && typeof parsed.id === "string" && typeof parsed.summary === "string") {
          entries.push(parsed);
        }
      } catch {
        // 跳过个别损坏行，保证其余流水可读。
      }
    }
    return entries;
  }

  private buildSummaryFromEntries(
    date: string,
    entries: TaskBotWorklogEntry[],
    liveSummary: TaskBotActivitySummary,
  ): TaskBotActivitySummary {
    const todayDate = formatWorklogDateYmd(this.now());
    if (date === todayDate && liveSummary.todayDate === todayDate && liveSummary.todayTotal >= entries.length) {
      return liveSummary;
    }
    const bySource = emptyBySource();
    let failed = 0;
    let durationMs = 0;
    for (const entry of entries) {
      if (VALID_SOURCE_SET.has(entry.source)) {
        bySource[entry.source] += 1;
      }
      if (entry.status === "failed") failed += 1;
      if (typeof entry.durationMs === "number" && Number.isFinite(entry.durationMs)) {
        durationMs += Math.max(0, entry.durationMs);
      }
    }
    const total = entries.length;
    return {
      ...(liveSummary.lastActiveAt ? { lastActiveAt: liveSummary.lastActiveAt } : {}),
      ...(liveSummary.lastSource ? { lastSource: liveSummary.lastSource } : {}),
      ...(liveSummary.lastSourceTitle ? { lastSourceTitle: liveSummary.lastSourceTitle } : {}),
      todayDate: date,
      todayTotal: total,
      todayFailed: failed,
      todayDurationMs: durationMs,
      bySource,
      loadLevel: computeTaskBotLoadLevel(total, durationMs),
    };
  }

  async queryWorklogs(
    botId: string,
    query: { date?: string; source?: string; limit?: number } = {},
  ): Promise<TaskBotWorklogsQueryResult> {
    const id = assertValidBotId(botId);
    await this.store.requireBot(id);
    const date = this.assertDateStr(query.date);
    const rawSource = query.source?.trim();
    if (rawSource && rawSource !== "all" && !VALID_SOURCE_SET.has(rawSource)) {
      throw new TaskBotValidationError("工作流水渠道筛选参数不正确", "taskbot_invalid_worklog_source", 400);
    }
    const sourceFilter = rawSource && rawSource !== "all" ? (rawSource as TaskBotActivitySource) : undefined;
    const limit = typeof query.limit === "number" && Number.isFinite(query.limit)
      ? Math.max(1, Math.min(500, Math.floor(query.limit)))
      : 100;

    const [allEntries, liveSummary, availableDates] = await Promise.all([
      this.readEntriesForDate(id, date),
      this.store.readActivitySummary(id),
      this.listAvailableDates(id),
    ]);

    const summary = this.buildSummaryFromEntries(date, allEntries, liveSummary);
    const filtered = sourceFilter
      ? allEntries.filter((item) => item.source === sourceFilter)
      : allEntries;
    // 最新发生的工作排在最前
    const ordered = [...filtered].reverse().slice(0, limit);

    return {
      date,
      summary,
      entries: ordered,
      totalCount: filtered.length,
      availableDates,
      // 保留旧客户端依赖的响应字段，不读取历史日报。
      report: null,
    };
  }
}
