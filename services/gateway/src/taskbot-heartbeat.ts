import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type {
  RemoteSession,
  SessionApprovalDelegationPolicy,
  SessionInternalOrigin,
} from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import type { ScheduleStore } from "./schedule-store.js";
import type { SessionTokenUsageSnapshot } from "./session-token-usage.js";
import type { TaskBotStore } from "./taskbot-store.js";
import type { RecordTaskBotWorklogInput } from "./taskbot-worklog.js";
import {
  defaultTaskBotHeartbeatConfig,
  parseTaskBotHeartbeatConfig,
  TASKBOT_HEARTBEAT_MAX_HISTORY,
  TASKBOT_HEARTBEAT_PRECHECK_DEFAULT_TIMEOUT_MS,
  TASKBOT_HEARTBEAT_PRECHECK_MAX_COMMAND_CHARS,
  type TaskBotConfig,
  type TaskBotHeartbeatConfig,
  type TaskBotHeartbeatRunRecord,
  type TaskBotHeartbeatState,
} from "./taskbot-types.js";
import { finalAnswerFromSessionEvents } from "./session-final-answer.js";
import { MAX_ILINK_CONTENT_BYTES } from "./ilink-text-chunks.js";
import { supportsSessionPermissionModeOverride } from "./provider-capabilities.js";

const MAX_CONCURRENT_HEARTBEATS = 2;
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 5 * 60 * 1_000;
const HEARTBEAT_OK_MAX_CHARS = 300;
const HEARTBEAT_CHECK_INTERVAL_MS = 30_000;
const PRECHECK_MAX_OUTPUT_BYTES = 16 * 1024;
const PRECHECK_DIRECTIVE_RE = /<!--\s*precheck\s*:\s*([^\r\n]+?)\s*-->/i;

export interface HeartbeatPrecheckResult {
  exitCode: number | null;
  output: string;
  timedOut?: boolean;
}

export interface TaskBotHeartbeatSessionManager {
  startSession(input: {
    sessionType: "development" | "assistant";
    workspacePath?: string;
    prompt: string;
    hiddenInstructions?: string;
    title?: string;
    provider?: TaskBotConfig["provider"];
    providerConfigId?: string;
    runtimeConfig?: Record<string, unknown>;
    memoryMode?: "enabled" | "disabled";
    scheduleToolsEnabled?: boolean;
    approvalDelegationPolicy?: SessionApprovalDelegationPolicy;
    internalOrigin?: SessionInternalOrigin;
    hiddenAt?: string;
  }): Promise<RemoteSession>;
  waitForSessionTerminal(sessionId: string, timeoutMs: number): Promise<RemoteSession>;
  listRecentSessionEvents(sessionId: string, maxEntries: number): SessionTimelineEntry[];
  interruptSession(sessionId: string): Promise<RemoteSession | undefined>;
}

export interface TaskBotHeartbeatSchedulerDeps {
  store: TaskBotStore;
  sessions: TaskBotHeartbeatSessionManager;
  scheduleStore?: ScheduleStore;
  tokenUsage?: { getSession(sessionId: string): SessionTokenUsageSnapshot | undefined };
  isBotBusy: (botId: string) => boolean;
  onAlertMessage: (botId: string, input: {
    content: string;
    sessionId?: string;
    provider: TaskBotConfig["provider"];
    providerConfigId?: string;
    model?: string;
    sourceLabel: string;
    failed?: boolean;
  }) => Promise<void>;
  validateWorkspacePath?: (workspacePath: string) => void;
  runPrecheck?: (input: {
    command: string;
    cwd: string;
    timeoutMs: number;
  }) => Promise<HeartbeatPrecheckResult>;
  onWorklog?: (botId: string, entry: RecordTaskBotWorklogInput) => Promise<void> | void;
  onRunCompleted?: (botId: string, record: TaskBotHeartbeatRunRecord) => void;
  now?: () => Date;
}

/**
 * 解析 HEARTBEAT.md 顶部的只读预检脚本指令：`<!-- precheck: <command> -->`。
 * 仅扫描文档前 25 行，避免正文注释示例误触发。
 */
export function parseHeartbeatPrecheckDirective(markdown: string): string | undefined {
  const head = markdown.split(/\r?\n/).slice(0, 25).join("\n").slice(0, 2048);
  const matched = PRECHECK_DIRECTIVE_RE.exec(head);
  const cmd = matched?.[1]?.trim();
  if (!cmd) return undefined;
  return cmd.slice(0, TASKBOT_HEARTBEAT_PRECHECK_MAX_COMMAND_CHARS);
}

function buildSanitizedPrecheckEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, val] of Object.entries(process.env)) {
    if (val === undefined) continue;
    if (/(?:PASSWORD|TOKEN|SECRET|PRIVATE_KEY|API_KEY|COOKIE)/i.test(key)) continue;
    env[key] = val;
  }
  return env;
}

/**
 * 默认只读预检脚本执行器：限制输出大小与超时强杀进程组，防止子进程挂死或撑爆内存。
 */
export function runHeartbeatPrecheckCommand(input: {
  command: string;
  cwd: string;
  timeoutMs: number;
}): Promise<HeartbeatPrecheckResult> {
  return new Promise((resolve) => {
    const isWin = process.platform === "win32";
    const shell = isWin ? (process.env.ComSpec || "cmd.exe") : "/bin/sh";
    const args = isWin ? ["/d", "/s", "/c", input.command] : ["-lc", input.command];
    const child = spawn(shell, args, {
      cwd: input.cwd,
      detached: !isWin,
      stdio: ["ignore", "pipe", "pipe"],
      env: buildSanitizedPrecheckEnv(),
    });

    const chunks: Buffer[] = [];
    let collectedBytes = 0;
    let truncated = false;
    let timedOut = false;
    let settled = false;

    const appendChunk = (chunk: Buffer) => {
      if (collectedBytes >= PRECHECK_MAX_OUTPUT_BYTES) {
        truncated = true;
        return;
      }
      const remaining = PRECHECK_MAX_OUTPUT_BYTES - collectedBytes;
      if (chunk.length > remaining) {
        chunks.push(chunk.subarray(0, remaining));
        collectedBytes = PRECHECK_MAX_OUTPUT_BYTES;
        truncated = true;
      } else {
        chunks.push(chunk);
        collectedBytes += chunk.length;
      }
    };

    child.stdout?.on("data", appendChunk);
    child.stderr?.on("data", appendChunk);

    const timer = setTimeout(() => {
      timedOut = true;
      if (!isWin && child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          // 忽略已退出进程组
        }
      }
      try {
        child.kill("SIGKILL");
      } catch {
        // 忽略已退出进程
      }
    }, Math.max(100, input.timeoutMs));
    timer.unref?.();

    const finish = (exitCode: number | null, extraError?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const rawOutput = Buffer.concat(chunks).toString("utf8").trim();
      const combined = [rawOutput, extraError].filter(Boolean).join("\n");
      resolve({
        exitCode,
        output: truncated ? `${combined}\n…(输出已截断)` : combined,
        ...(timedOut ? { timedOut: true } : {}),
      });
    };

    child.on("error", (err) => {
      finish(null, err instanceof Error ? err.message : String(err));
    });
    child.on("close", (code) => {
      finish(code);
    });
  });
}

/** 剥离 HTML 注释、Markdown 标题与空白后判断 HEARTBEAT.md 是否存在实质巡检项。 */
export function hasActionableHeartbeatChecklist(markdown: string): boolean {
  const withoutComments = markdown.replace(/<!--[\s\S]*?-->/g, "");
  const lines = withoutComments
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      if (/^#{1,6}\s+/.test(line)) return false;
      if (/^[-*_]{3,}$/.test(line)) return false;
      if (/^[-*]\s*[（(].*[）)]$/.test(line)) return false;
      return true;
    });
  return lines.length > 0;
}

/** 判断指定时刻是否位于 HH:mm~HH:mm 活跃时段内（兼容跨午夜区间，如 22:00~08:00）。 */
export function isWithinHeartbeatActiveHours(
  config: TaskBotHeartbeatConfig["activeHours"],
  now: Date,
): boolean {
  if (!config?.enabled) return true;
  const parseMinutes = (hhmm: string): number => {
    const [h, m] = hhmm.split(":").map((part) => Number(part));
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  };
  const startMin = parseMinutes(config.start);
  const endMin = parseMinutes(config.end);
  if (startMin === endMin) return true;

  let currentMin: number;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: config.timezone || "Asia/Shanghai",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
    const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    currentMin = hour * 60 + minute;
  } catch {
    currentMin = now.getHours() * 60 + now.getMinutes();
  }

  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  return currentMin >= startMin || currentMin < endMin;
}

/**
 * 判定小助手巡检输出是否属于 OpenClaw 风格静默确认（HEARTBEAT_OK）：
 * - 纯 HEARTBEAT_OK（允许附带轻标点或极短无害附注，总长度 <= 300 字符）时静默吞掉，不刷屏、不推送。
 */
export function isSilentHeartbeatOk(rawOutput: string): boolean {
  const cleaned = rawOutput
    .trim()
    .replace(/^`{1,3}(?:text|markdown)?\s*/i, "")
    .replace(/\s*`{1,3}$/i, "")
    .replace(/[*~]/g, "")
    .trim();
  if (!cleaned) return true;
  if (cleaned.length > HEARTBEAT_OK_MAX_CHARS) return false;
  if (/^HEARTBEAT_OK[.!。！\s]*$/i.test(cleaned)) return true;
  if (/^HEARTBEAT_OK\b/i.test(cleaned) || /\bHEARTBEAT_OK[.!。！]*$/i.test(cleaned)) {
    const remainder = cleaned
      .replace(/\bHEARTBEAT_OK\b/gi, "")
      .replace(/[\s\-:：，,。.!！()（）]/g, "");
    return remainder.length <= 24;
  }
  return false;
}

function truncateText(value: string, maxChars: number): string {
  const normalized = value.trim();
  const chars = [...normalized];
  return chars.length <= maxChars ? normalized : `${chars.slice(0, maxChars - 1).join("")}…`;
}

/**
 * 小助手主动巡检（Heartbeat）调度器：
 * - 参考 OpenClaw：轻量隔离上下文、活跃时段、忙时跳过、空清单零 Token 跳过、HEARTBEAT_OK 静默抑制、连续失败熔断。
 * - 使用单周期检查定时器，无外部依赖，最多允许 2 个小助手并发巡检。
 */
export class TaskBotHeartbeatScheduler {
  private readonly now: () => Date;
  private timer?: NodeJS.Timeout;
  private started = false;
  private ticking = false;
  private activeCount = 0;
  private readonly runningBots = new Set<string>();
  private readonly activeSessionByBotId = new Map<string, string>();
  private readonly abortedRunBots = new Set<string>();
  private readonly nextDueByBotId = new Map<string, number>();

  constructor(private readonly deps: TaskBotHeartbeatSchedulerDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    void this.reconcileOnStart();
    this.timer = setInterval(() => {
      void this.tick();
    }, HEARTBEAT_CHECK_INTERVAL_MS);
    this.timer.unref?.();
  }

  stop(): void {
    this.started = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  isRunning(botId: string): boolean {
    return this.runningBots.has(botId);
  }

  /** 配置变更后刷新某个小助手的下一次心跳计划时间。 */
  async refreshBot(botId: string): Promise<void> {
    const bot = await this.deps.store.getBot(botId).catch(() => undefined);
    if (!bot || !bot.enabled || !bot.heartbeat?.enabled) {
      this.nextDueByBotId.delete(botId);
      if (bot) {
        await this.deps.store.updateHeartbeatState(botId, (cur) => ({
          ...cur,
          running: this.runningBots.has(botId),
          nextRunAt: undefined,
        })).catch(() => undefined);
      }
      return;
    }
    const hb = parseTaskBotHeartbeatConfig(bot.heartbeat, defaultTaskBotHeartbeatConfig());
    const nextMs = this.now().getTime() + hb.intervalMinutes * 60_000;
    this.nextDueByBotId.set(botId, nextMs);
    await this.deps.store.updateHeartbeatState(botId, (cur) => ({
      ...cur,
      nextRunAt: new Date(nextMs).toISOString(),
      autoPausedReason: undefined,
    })).catch(() => undefined);
  }

  /** 手动立即触发一次巡检（跳过活跃时段限制，仍遵循空清单校验和防重入保护）。 */
  async runNow(botId: string): Promise<TaskBotHeartbeatRunRecord> {
    const bot = await this.deps.store.requireBot(botId);
    if (this.runningBots.has(bot.id)) {
      const state = await this.deps.store.readHeartbeatState(bot.id);
      const current = state.recentRuns[0];
      if (current && current.status === "running") {
        return current;
      }
    }
    return await this.executeForBot(bot, { manual: true });
  }

  /** 仅中止当次正在执行的主动巡检会话，绝不修改或暂停心跳规则配置。 */
  async interruptRun(botId: string): Promise<boolean> {
    if (!this.runningBots.has(botId)) return false;
    this.abortedRunBots.add(botId);
    const sessionId = this.activeSessionByBotId.get(botId);
    if (sessionId) {
      await this.deps.sessions.interruptSession(sessionId).catch(() => undefined);
    }
    return true;
  }

  private async reconcileOnStart(): Promise<void> {
    const bots = await this.deps.store.listBots().catch(() => []);
    const nowMs = this.now().getTime();
    for (const bot of bots) {
      const state = await this.deps.store.readHeartbeatState(bot.id).catch(() => undefined);
      const hb = parseTaskBotHeartbeatConfig(bot.heartbeat, defaultTaskBotHeartbeatConfig());
      if (state?.running) {
        // 清理进程重启遗留的 running 态。
        await this.deps.store.updateHeartbeatState(bot.id, (cur) => ({
          ...cur,
          running: false,
          currentRunId: undefined,
          currentStartedAt: undefined,
        })).catch(() => undefined);
      }
      if (!bot.enabled || !hb.enabled) {
        this.nextDueByBotId.delete(bot.id);
        continue;
      }
      const persistedNext = state?.nextRunAt ? Date.parse(state.nextRunAt) : NaN;
      const nextMs = Number.isFinite(persistedNext) && persistedNext > nowMs
        ? persistedNext
        : nowMs + hb.intervalMinutes * 60_000;
      this.nextDueByBotId.set(bot.id, nextMs);
      await this.deps.store.updateHeartbeatState(bot.id, (cur) => ({
        ...cur,
        running: false,
        nextRunAt: new Date(nextMs).toISOString(),
      })).catch(() => undefined);
    }
  }

  async tick(): Promise<void> {
    if (!this.started || this.ticking) return;
    this.ticking = true;
    try {
      const bots = await this.deps.store.listBots().catch(() => []);
      const now = this.now();
      const nowMs = now.getTime();
      for (const botView of bots) {
        if (this.activeCount >= MAX_CONCURRENT_HEARTBEATS) break;
        const hb = parseTaskBotHeartbeatConfig(botView.heartbeat, defaultTaskBotHeartbeatConfig());
        if (!botView.enabled || !hb.enabled) {
          this.nextDueByBotId.delete(botView.id);
          continue;
        }
        let dueAt = this.nextDueByBotId.get(botView.id);
        if (dueAt === undefined) {
          const persistedNext = botView.heartbeatState?.nextRunAt
            ? Date.parse(botView.heartbeatState.nextRunAt)
            : NaN;
          dueAt = Number.isFinite(persistedNext)
            ? persistedNext
            : nowMs + hb.intervalMinutes * 60_000;
          this.nextDueByBotId.set(botView.id, dueAt);
        }
        if (dueAt > nowMs || this.runningBots.has(botView.id)) continue;

        const bot = await this.deps.store.getBot(botView.id).catch(() => undefined);
        if (!bot || !bot.enabled || !bot.heartbeat?.enabled) continue;
        // 先推进下一次触发时间，避免执行耗时导致重复触发。
        const nextMs = nowMs + hb.intervalMinutes * 60_000;
        this.nextDueByBotId.set(bot.id, nextMs);
        void this.executeForBot(bot, { manual: false });
      }
    } finally {
      this.ticking = false;
    }
  }

  private async executeForBot(
    bot: TaskBotConfig,
    options: { manual: boolean },
  ): Promise<TaskBotHeartbeatRunRecord> {
    const hb = parseTaskBotHeartbeatConfig(bot.heartbeat, defaultTaskBotHeartbeatConfig());
    const now = this.now();
    const startedAt = now.toISOString();
    const runId = `hb_${randomUUID().slice(0, 10)}`;
    const nextRunAt = hb.enabled
      ? new Date(now.getTime() + hb.intervalMinutes * 60_000).toISOString()
      : undefined;
    if (nextRunAt) {
      this.nextDueByBotId.set(bot.id, Date.parse(nextRunAt));
    }

    const coreFiles = await this.deps.store.readCoreFiles(bot.id);

    // 1. 活跃时段保护（手动触发除外）
    if (!options.manual && !isWithinHeartbeatActiveHours(hb.activeHours, now)) {
      const skipped: TaskBotHeartbeatRunRecord = {
        id: runId,
        startedAt,
        finishedAt: startedAt,
        status: "skipped_quiet_hours",
        summary: `当前处于静默时段（活跃窗口 ${hb.activeHours.start}-${hb.activeHours.end}），已跳过。`,
      };
      await this.recordCompletedRun(bot.id, skipped, { nextRunAt, resetFailures: false });
      return skipped;
    }

    const directivePrecheck = hb.precheck?.enabled === false
      ? undefined
      : parseHeartbeatPrecheckDirective(coreFiles.heartbeat);
    const effectivePrecheck = hb.precheck?.enabled && hb.precheck.command?.trim()
      ? {
          command: hb.precheck.command.trim(),
          timeoutMs: hb.precheck.timeoutMs ?? TASKBOT_HEARTBEAT_PRECHECK_DEFAULT_TIMEOUT_MS,
        }
      : directivePrecheck
        ? {
            command: directivePrecheck,
            timeoutMs: hb.precheck?.timeoutMs ?? TASKBOT_HEARTBEAT_PRECHECK_DEFAULT_TIMEOUT_MS,
          }
        : undefined;

    // 2. 空清单零 Token 跳过（配置了有效预检脚本时不视为空清单）
    if (!hasActionableHeartbeatChecklist(coreFiles.heartbeat) && !effectivePrecheck) {
      const skipped: TaskBotHeartbeatRunRecord = {
        id: runId,
        startedAt,
        finishedAt: startedAt,
        status: "skipped_empty",
        summary: "HEARTBEAT.md 尚未配置实质巡检项，已零消耗跳过。",
      };
      await this.recordCompletedRun(bot.id, skipped, { nextRunAt, resetFailures: false });
      return skipped;
    }

    // 3. 忙时跳过
    if (!options.manual && hb.skipWhenBusy && this.deps.isBotBusy(bot.id)) {
      const skipped: TaskBotHeartbeatRunRecord = {
        id: runId,
        startedAt,
        finishedAt: startedAt,
        status: "skipped_busy",
        summary: "智能体正在处理对话或任务，已跳过本次巡检。",
      };
      await this.recordCompletedRun(bot.id, skipped, { nextRunAt, resetFailures: false });
      return skipped;
    }

    this.runningBots.add(bot.id);
    this.abortedRunBots.delete(bot.id);
    this.activeCount += 1;

    const runningRecord: TaskBotHeartbeatRunRecord = {
      id: runId,
      startedAt,
      status: "running",
      model: hb.patrolModel || bot.model || bot.provider,
    };
    await this.deps.store.updateHeartbeatState(bot.id, (cur) => ({
      ...cur,
      running: true,
      currentRunId: runId,
      currentStartedAt: startedAt,
      ...(nextRunAt ? { nextRunAt } : {}),
      recentRuns: [runningRecord, ...cur.recentRuns.filter((r) => r.id !== runId)].slice(
        0,
        TASKBOT_HEARTBEAT_MAX_HISTORY,
      ),
    })).catch(() => undefined);

    try {
      const workspacePath = bot.workspacePath ? path.normalize(bot.workspacePath) : this.deps.store.botDir(bot.id);
      if (bot.workspacePath) {
        this.deps.validateWorkspacePath?.(workspacePath);
      }

      let precheckFailureSection = "";
      if (effectivePrecheck) {
        const precheckRunner = this.deps.runPrecheck ?? runHeartbeatPrecheckCommand;
        let precheckResult: HeartbeatPrecheckResult;
        try {
          precheckResult = await precheckRunner({
            command: effectivePrecheck.command,
            cwd: workspacePath,
            timeoutMs: effectivePrecheck.timeoutMs,
          });
        } catch (err) {
          precheckResult = {
            exitCode: null,
            output: err instanceof Error ? err.message : String(err),
          };
        }

        if (precheckResult.exitCode === 0 && !precheckResult.timedOut) {
          const finishedDate = this.now();
          const finishedAt = finishedDate.toISOString();
          const durationMs = Math.max(0, finishedDate.getTime() - now.getTime());
          const okRecord: TaskBotHeartbeatRunRecord = {
            id: runId,
            startedAt,
            finishedAt,
            status: "ok_silent",
            summary: "预检脚本通过（exit=0），已零消耗跳过 LLM 巡检。",
            model: hb.patrolModel ?? bot.model,
            totalTokens: 0,
          };
          await this.recordCompletedRun(bot.id, okRecord, { nextRunAt, resetFailures: true });
          void Promise.resolve(this.deps.onWorklog?.(bot.id, {
            source: "heartbeat",
            sourceId: runId,
            sourceTitle: "主动巡检",
            summary: "预检脚本通过（零 LLM 跳过）",
            status: "ok_silent",
            durationMs,
            model: okRecord.model,
          })).catch(() => undefined);
          return okRecord;
        }

        const reasonLabel = precheckResult.timedOut
          ? `执行超时（>${effectivePrecheck.timeoutMs}ms）`
          : `非零退出（exitCode=${precheckResult.exitCode ?? "null"}）`;
        const clippedOutput = truncateText(precheckResult.output || "(无输出)", 2_000);
        precheckFailureSection = [
          "=== 预检脚本异常输出（已自动唤起深度巡检） ===",
          `命令：${effectivePrecheck.command}`,
          `状态：${reasonLabel}`,
          "输出摘要：",
          clippedOutput,
        ].join("\n");
      }

      const provider = hb.patrolProvider ?? bot.provider;
      const providerConfigId = hb.patrolProvider
        ? hb.patrolProviderConfigId
        : (hb.patrolProviderConfigId ?? bot.providerConfigId);
      const model = hb.patrolModel ?? bot.model;

      // 轻量隔离巡检提示词：仅注入精简 IDENTITY + 精简 MEMORY + 完整 HEARTBEAT.md，大幅节省 Token。
      const hiddenInstructions = [
        `[TaskBot 主动巡检模式（Heartbeat） | 小助手: ${bot.name} (${bot.id})]`,
        `当前时间：${startedAt}`,
        coreFiles.identity.trim()
          ? `=== 身份定位（精简） ===\n${truncateText(coreFiles.identity, 1_500)}`
          : "",
        coreFiles.memory.trim()
          ? `=== 长期记忆（精简） ===\n${truncateText(coreFiles.memory, 2_500)}`
          : "",
        "=== 巡检执行规则 ===",
        "1. 严格按下方「巡检清单（HEARTBEAT.md）」逐项检查；默认以只读排查、状态核验、待办提醒为主，不要擅自执行高风险写操作或生产发布。",
        "2. **静默抑制契约**：如果所有巡检项均正常、没有任何需要用户关注或处理的新情况，请**仅回复 `HEARTBEAT_OK`**（不要附加多余客套或解释），系统会自动静默吞掉本次回复，避免打扰用户。",
        "3. 如果发现真实异常、到期事项或需要汇报的进展，请直接输出简洁、结构化的中文汇报（不要再包含 `HEARTBEAT_OK`）。",
      ].filter(Boolean).join("\n\n");

      const prompt = [
        precheckFailureSection,
        precheckFailureSection ? "" : undefined,
        "请执行本次主动巡检，严格依据以下 HEARTBEAT.md 清单逐项核查：",
        "",
        coreFiles.heartbeat.trim(),
      ]
        .filter((line): line is string => line !== undefined)
        .join("\n");

      const patrolPermissionMode = bot.permissionMode === "full" ? "full" : "auto";
      const session = await this.deps.sessions.startSession({
        sessionType: "development",
        workspacePath,
        prompt,
        hiddenInstructions,
        title: `[主动巡检] ${bot.name}`.slice(0, 120),
        provider,
        ...(providerConfigId ? { providerConfigId } : {}),
        runtimeConfig: {
          ...(model ? { model } : {}),
          // 无人值守主动巡检至少使用 auto，并配合 patrol-readonly 托管策略自动放行只读核查、拦截写/敏感操作。
          ...(supportsSessionPermissionModeOverride(provider) ? { permissionMode: patrolPermissionMode } : {}),
        },
        memoryMode: "disabled",
        scheduleToolsEnabled: false,
        approvalDelegationPolicy: "patrol-readonly",
        internalOrigin: "heartbeat",
      });
      this.activeSessionByBotId.set(bot.id, session.id);
      if (this.abortedRunBots.has(bot.id)) {
        await this.deps.sessions.interruptSession(session.id).catch(() => undefined);
      }

      const timeoutMs = Math.min(bot.taskTimeoutMs || DEFAULT_HEARTBEAT_TIMEOUT_MS, DEFAULT_HEARTBEAT_TIMEOUT_MS);
      let terminal: RemoteSession;
      try {
        terminal = await this.deps.sessions.waitForSessionTerminal(session.id, timeoutMs);
      } catch (err) {
        await this.deps.sessions.interruptSession(session.id).catch(() => undefined);
        throw err;
      }

      // 兜底保护：若底层 Provider 仍因交互式提问或未覆盖授权停在 waiting-approval，立即中断会话避免挂死 10 分钟。
      if (terminal.status === "waiting-approval") {
        await this.deps.sessions.interruptSession(session.id).catch(() => undefined);
      }

      const events = this.deps.sessions.listRecentSessionEvents(terminal.id, 300);
      const answer = finalAnswerFromSessionEvents(events, { allowLegacyFallback: true })?.trim() || "";
      const usage = this.deps.tokenUsage?.getSession(terminal.id);
      const finishedDate = this.now();
      const finishedAt = finishedDate.toISOString();
      const durationMs = Math.max(0, finishedDate.getTime() - now.getTime());

      if (terminal.status !== "completed") {
        const manuallyAborted = this.abortedRunBots.has(bot.id) || terminal.status === "cancelled";
        const errorMsg = answer || (
          manuallyAborted
            ? "当次主动巡检已被用户手动中止。"
            : terminal.status === "waiting-approval"
              ? "巡检触发了待人工确认或交互请求，已按巡检安全策略自动中止，请检查 HEARTBEAT.md 是否包含需人工审批的敏感操作"
              : `巡检会话未正常完成（${terminal.status}）`
        );
        const failedRecord: TaskBotHeartbeatRunRecord = {
          id: runId,
          startedAt,
          finishedAt,
          status: "failed",
          errorMessage: truncateText(errorMsg, 400),
          sessionId: terminal.id,
          model: terminal.modelOverride ?? terminal.modelLabel ?? model,
          totalTokens: usage?.lastTokens,
        };
        if (manuallyAborted) {
          // 手动停止仅中止当次执行，绝不累计连续失败次数或自动暂停心跳配置。
          await this.recordCompletedRun(bot.id, failedRecord, { nextRunAt, resetFailures: false });
        } else {
          await this.handleFailure(bot, hb, failedRecord, nextRunAt);
        }
        void Promise.resolve(this.deps.onWorklog?.(bot.id, {
          source: "heartbeat",
          sourceId: runId,
          sourceTitle: "主动巡检",
          summary: `主动巡检失败：${failedRecord.errorMessage ?? "执行异常"}`,
          status: "failed",
          durationMs,
          model: failedRecord.model,
        })).catch(() => undefined);
        return failedRecord;
      }

      if (isSilentHeartbeatOk(answer)) {
        const okRecord: TaskBotHeartbeatRunRecord = {
          id: runId,
          startedAt,
          finishedAt,
          status: "ok_silent",
          summary: "巡检全部正常（HEARTBEAT_OK，已静默）",
          sessionId: terminal.id,
          model: terminal.modelOverride ?? terminal.modelLabel ?? model,
          totalTokens: usage?.lastTokens,
        };
        await this.recordCompletedRun(bot.id, okRecord, { nextRunAt, resetFailures: true });
        void Promise.resolve(this.deps.onWorklog?.(bot.id, {
          source: "heartbeat",
          sourceId: runId,
          sourceTitle: "主动巡检",
          summary: "巡检全部正常（静默）",
          status: "ok_silent",
          durationMs,
          model: okRecord.model,
        })).catch(() => undefined);
        return okRecord;
      }

      const summary = truncateText(answer, 320);
      const alertedRecord: TaskBotHeartbeatRunRecord = {
        id: runId,
        startedAt,
        finishedAt,
        status: "alerted",
        summary,
        sessionId: terminal.id,
        model: terminal.modelOverride ?? terminal.modelLabel ?? model,
        totalTokens: usage?.lastTokens,
      };
      await this.recordCompletedRun(bot.id, alertedRecord, { nextRunAt, resetFailures: true });
      void Promise.resolve(this.deps.onWorklog?.(bot.id, {
        source: "heartbeat",
        sourceId: runId,
        sourceTitle: "主动巡检",
        summary,
        status: "alerted",
        durationMs,
        model: alertedRecord.model,
      })).catch(() => undefined);

      await this.deps.onAlertMessage(bot.id, {
        content: answer,
        sessionId: terminal.id,
        provider,
        providerConfigId,
        model: alertedRecord.model,
        sourceLabel: "主动巡检 · Heartbeat",
      }).catch(() => undefined);

      this.enqueueNotifications(bot, hb, runId, `${bot.name} · 主动巡检提醒`, summary, answer, terminal.id, finishedAt);
      return alertedRecord;
    } catch (error) {
      const finishedDate = this.now();
      const finishedAt = finishedDate.toISOString();
      const durationMs = Math.max(0, finishedDate.getTime() - now.getTime());
      const message = error instanceof Error ? error.message : "主动巡检执行失败";
      const failedRecord: TaskBotHeartbeatRunRecord = {
        id: runId,
        startedAt,
        finishedAt,
        status: "failed",
        errorMessage: truncateText(message, 400),
        model: hb.patrolModel ?? bot.model,
      };
      await this.handleFailure(bot, hb, failedRecord, nextRunAt);
      void Promise.resolve(this.deps.onWorklog?.(bot.id, {
        source: "heartbeat",
        sourceId: runId,
        sourceTitle: "主动巡检",
        summary: `主动巡检失败：${failedRecord.errorMessage ?? message}`,
        status: "failed",
        durationMs,
        model: failedRecord.model,
      })).catch(() => undefined);
      return failedRecord;
    } finally {
      this.runningBots.delete(bot.id);
      this.activeSessionByBotId.delete(bot.id);
      this.abortedRunBots.delete(bot.id);
      this.activeCount = Math.max(0, this.activeCount - 1);
    }
  }

  private async handleFailure(
    bot: TaskBotConfig,
    hb: TaskBotHeartbeatConfig,
    record: TaskBotHeartbeatRunRecord,
    nextRunAt?: string,
  ): Promise<void> {
    const state = await this.deps.store.updateHeartbeatState(bot.id, (cur) => {
      const nextFailures = cur.consecutiveFailures + 1;
      const shouldAutoPause = hb.enabled && nextFailures >= hb.maxConsecutiveFailures;
      return {
        ...cur,
        running: false,
        currentRunId: undefined,
        currentStartedAt: undefined,
        nextRunAt: shouldAutoPause ? undefined : nextRunAt,
        lastRunAt: record.finishedAt ?? record.startedAt,
        lastStatus: "failed",
        lastSummary: record.errorMessage,
        consecutiveFailures: nextFailures,
        autoPausedReason: shouldAutoPause
          ? `连续失败 ${nextFailures} 次已自动暂停：${record.errorMessage ?? "执行异常"}`
          : cur.autoPausedReason,
        recentRuns: [record, ...cur.recentRuns.filter((r) => r.id !== record.id)].slice(
          0,
          TASKBOT_HEARTBEAT_MAX_HISTORY,
        ),
      };
    });

    if (hb.enabled && state.consecutiveFailures >= hb.maxConsecutiveFailures) {
      this.nextDueByBotId.delete(bot.id);
      await this.deps.store.updateBot(bot.id, {
        heartbeat: { enabled: false },
      }).catch(() => undefined);
      const notice = `主动巡检连续失败 ${state.consecutiveFailures} 次，已自动暂停以防浪费额度。\n最近错误：${record.errorMessage ?? "未知异常"}`;
      await this.deps.onAlertMessage(bot.id, {
        content: notice,
        provider: bot.provider,
        providerConfigId: bot.providerConfigId,
        model: bot.model,
        sourceLabel: "主动巡检 · 已自动暂停",
        failed: true,
      }).catch(() => undefined);
      this.enqueueNotifications(
        bot,
        hb,
        record.id,
        `${bot.name} · 主动巡检已自动暂停`,
        notice,
        notice,
        record.sessionId,
        record.finishedAt ?? record.startedAt,
      );
    }
  }

  private async recordCompletedRun(
    botId: string,
    record: TaskBotHeartbeatRunRecord,
    options: { nextRunAt?: string; resetFailures: boolean },
  ): Promise<void> {
    await this.deps.store.updateHeartbeatState(botId, (cur) => ({
      ...cur,
      running: false,
      currentRunId: undefined,
      currentStartedAt: undefined,
      nextRunAt: options.nextRunAt,
      lastRunAt: record.finishedAt ?? record.startedAt,
      lastStatus: record.status,
      lastSummary: record.summary ?? record.errorMessage,
      consecutiveFailures: options.resetFailures ? 0 : cur.consecutiveFailures,
      ...(options.resetFailures ? { autoPausedReason: undefined } : {}),
      recentRuns: [record, ...cur.recentRuns.filter((r) => r.id !== record.id)].slice(
        0,
        TASKBOT_HEARTBEAT_MAX_HISTORY,
      ),
    })).catch(() => undefined);
    if (!record.status.startsWith("skipped_")) {
      try {
        this.deps.onRunCompleted?.(botId, record);
      } catch {
        // 不影响巡检完成状态落盘
      }
    }
  }

  private enqueueNotifications(
    bot: TaskBotConfig,
    hb: TaskBotHeartbeatConfig,
    runId: string,
    title: string,
    summary: string,
    fullContent: string,
    sessionId: string | undefined,
    nowIso: string,
  ): void {
    const store = this.deps.scheduleStore;
    if (!store || hb.notificationChannelIds.length === 0) return;
    for (const channelId of hb.notificationChannelIds) {
      const channel = store.getChannel(channelId);
      if (!channel || !channel.enabled) continue;
      const isIlink = channel.type === "ilink";
      const isFeishu = channel.type === "feishu";
      const tooLong = isIlink && Buffer.byteLength(`${title}\n\n${fullContent}`, "utf8") > MAX_ILINK_CONTENT_BYTES;
      store.enqueueNotification({
        scheduleRunId: `heartbeat:${bot.id}:${runId}`,
        scheduleId: `heartbeat:${bot.id}`,
        channelId,
        title,
        summary: truncateText(summary, 800),
        // 微信与飞书均透传完整正文；飞书在 24 KiB 内单条直发，微信走保守分片发送。
        content: (isIlink && !tooLong) || isFeishu ? fullContent : undefined,
        preparationErrorCode: tooLong ? "ilink_message_too_long" : undefined,
        sessionId,
        now: nowIso,
      });
    }
  }
}
