import { isConsoleUsagePeriod } from "../console-usage-period.js";
import { createHash } from "node:crypto";
import { LocalCliHistoryIndexer } from "../local-telemetry/local-cli-history-indexer.js";
import { LocalLive } from "../local-telemetry/local-live.js";
import { controlledTitle, workspaceBase } from "../llm-location.js";
import { LlmRequestTelemetryStore, safeSlot, type LlmRequestInput } from "../llm-request-telemetry-store.js";
import { LlmSessionTelemetry } from "../llm-session-telemetry.js";
import path from "node:path";
import type {
  AntigravityQuotaGroup,
  AntigravityRuntimeInstaller,
} from "../antigravity-runtime-installer.js";
import {
  aggregateDetailedPeriod,
  buildConsoleUsageAnalytics,
  buildSessionUsageRow,
  computeRankingCacheHitRate,
  DEFAULT_COST_PER_MILLION_TOKENS,
  type ConsoleUsageAnalytics,
  type ConsoleUsagePeriod,
} from "../console-usage-analytics.js";
import {
  calculateTokenCost,
  createModelPricingLookup,
  type ModelPricingCatalogSnapshot,
} from "../model-pricing-catalog.js";
import type { StoredProviderConfig } from "../provider-config.js";
import {
  buildProviderQuotaSummary,
  type AntigravityQuotaSummarySource,
  type QuotaSummaryEntry,
} from "../provider-quota-summary-route.js";
import type { ProviderUsageService } from "../provider-usage.js";
import type { ServerMessage } from "../protocol.js";
import type { RemoteSession } from "../session.js";
import type { SessionTokenUsageSnapshot } from "../session-token-usage.js";
import type { UsageHistorySupplementSnapshot } from "../usage-history-supplement.js";
import {
  isLightweightLedgerSession,
  type UsageLedgerSnapshot,
} from "../usage-ledger.js";
import {
  resolveUsageProviderDisplay,
  UNRECORDED_USAGE_MODEL,
  usageProviderTypeLabel,
} from "../usage-provider-display.js";

const TRACKER_MAX_SESSIONS = 50;
const TRACKER_WINDOW_SECONDS = 60;
const TRACKER_SPARKLINE_SECONDS = 30;
const TRACKER_RECENT_EVENTS_LIMIT = 200;
const LIVE_DEFAULT_LIMIT = 30;
const LIVE_MAX_LIMIT = 60;
const LIVE_SUBAGENTS_MAX_ITEMS = 8;
const BOT_RANKINGS_MAX_ROWS = 100;
const ACTIVE_RECENT_WINDOW_MS = 10_000;
const LIVE_RATE_WINDOW_SECONDS = 8;
const LIVE_RATE_WEIGHTS = Array.from({ length: LIVE_RATE_WINDOW_SECONDS }, (_, age) => Math.exp(-age / 3));
const ACTIVE_SUBAGENT_STATUSES = new Set(["pending", "running", "waitingApproval", "starting"]);
const STREAM_PUSH_THROTTLE_MS = 500;
const MAX_STREAM_ESTIMATE_SCAN_CHARS = 4096;
const MAX_STREAM_ESTIMATE_TOKENS_PER_CHUNK = 400;
/** 无有效耗时信息时，单秒内合理流式增量上限；超过则视为整轮汇总或历史回放，禁止堆入单秒桶。 */
const MAX_UNTRACKED_SINGLE_SECOND_TOKENS = 1500;

// 真实 ID 仅供内部桶和用量基线索引，快照和增量共用同一公开标识。
export function groupTelemetryId(id: string, subagent = false): string {
  const hash = createHash("sha256").update(id).digest("hex").slice(0, 16);
  return (subagent ? "botgroup-sub:" : "botgroup:") + hash;
}

function publicSessionId(session: RemoteSession): string {
  return session.internalOrigin === "botgroup" ? groupTelemetryId(session.id) : session.id;
}

// 历史标题可能是整段群提示词，归属反查和快照必须使用同一白名单。
export function controlledGroupNames(session: RemoteSession) {
  const candidate = controlledTitle(session);
  if (!candidate || /[\r\n\u2028\u2029]/.test(candidate)) return undefined;
  const match = /^\[(?:群协作|群聊)\]\s*([^·\n]{1,40})(?:\s*·\s*([^\n]{1,40}))?$/.exec(candidate);
  const group = match?.[1]?.trim();
  return group ? { group, bot: match?.[2]?.trim() } : undefined;
}

type SessionMetaResolver = (id: string) => {
  model?: string;
  provider?: string;
  publicSessionId?: string;
} | undefined;

export type PluginTelemetrySourceType = "session" | "taskbot" | "botgroup" | "schedule" | "local";

const VALID_TELEMETRY_SOURCE_TYPES = new Set<PluginTelemetrySourceType>([
  "session",
  "taskbot",
  "botgroup",
  "schedule",
  "local",
]);

const DEFAULT_SOURCE_LABELS: Record<PluginTelemetrySourceType, string> = {
  session: "会话",
  taskbot: "智能体",
  botgroup: "协作群",
  local: "本机",
  schedule: "定时任务",
};

const DEFAULT_TITLES_BY_SOURCE: Record<PluginTelemetrySourceType, string> = {
  session: "未命名会话",
  taskbot: "未命名智能体会话",
  botgroup: "未命名协作群会话",
  local: "本机 CLI",
  schedule: "未命名定时任务",
};

interface TpsBucket {
  sec: number;
  inputTokens: number;
  outputTokens: number;
  /** 流式文本估算 token（仅在回合末权威 tokenUsage 到达前用于实时展示，结算时清零避免双重计数）。 */
  estimatedTokens: number;
  events: number;
}

interface SessionTpsState {
  sessionId: string;
  buckets: TpsBucket[];
  prevCumulativeIn: number;
  prevCumulativeOut: number;
  hasCumulativeInBaseline: boolean;
  hasCumulativeBaseline: boolean;
  seenSessionStarted: boolean;
  turnStartedAtMs?: number;
  lastEventAtMs: number;
  lastTurnSpeedTps: number;
  active: boolean;
  /** 会话收到 session-finished / 非运行态 session-status 后立即冻结实时速率为 0，保留 60s 历史桶。 */
  terminated: boolean;
  /** 短 chunk 小数 token 累加器，避免英文短词/单字被截断为 0。 */
  streamingTokenRemainder: number;
  /** 节流窗口内尚未推送的流式估算 token 数。 */
  streamingUnsentTokens: number;
  /** 当前回合累计流式估算 token 数，用于判断回合末是否曾发生流式输出。 */
  streamingTurnEstimatedTokens: number;
  lastStreamPushAtMs: number;
}

export interface PluginLiveTpsTrackerOptions {
  /** 用于重启或淘汰后恢复累计输出基线，防止首次观测已有会话时将历史总量算作单秒增量。 */
  getBaselineOutputTokens?: (sessionId: string) => number | undefined;
  /** 获取会话当前已知真实累计 Token 快照，用于流式推送时回填 usage 避免前端累计统计归零闪烁。 */
  getSessionTokenUsage?: (sessionId: string) => SessionTokenUsageSnapshot | undefined;
}

export interface TelemetryRecentDeltaEvent {
  sessionId: string;
  timestamp: string;
  deltaOutputTokens: number;
  model?: string;
  provider?: string;
}

export interface PluginTelemetryTokenSummary {
  total: number;
  input: number;
  cachedInput: number;
  output: number;
  reasoning: number;
  lastTokens?: number;
  contextWindow?: number;
  costUsd: number;
}

export interface PluginSessionAttribution {
  scheduleName?: string;
  botId?: string;
  botName?: string;
  groupId?: string;
  groupName?: string;
  botHandle?: string;
}

export type PluginSessionAttributionResolver = (
  sessions: RemoteSession[],
) => Map<string, PluginSessionAttribution>;

export interface PluginLiveSubagentTelemetry {
  id: string;
  name: string;
  role?: string;
  status: string;
  model?: string;
  updatedAt: string;
}

export interface PluginLiveSubagentInput {
  id: string;
  name: string;
  role?: string;
  status: string;
  model?: string;
  updatedAt: string;
}

export interface PluginLiveSessionTelemetry {
  id: string;
  title: string;
  sourceType: PluginTelemetrySourceType;
  sourceLabel?: string;
  botId?: string;
  botName?: string;
  groupId?: string;
  groupName?: string;
  botHandle?: string;
  status: string;
  provider: string;
  providerName: string;
  model?: string;
  workspaceName: string;
  updatedAt: string;
  currentTps: number;
  liveInTps?: number;
  avgTps: number;
  peakTps: number;
  lastTurnSpeedTps?: number;
  sparkline: number[];
  outSeries?: number[];
  inSeries?: number[];
  subagents?: PluginLiveSubagentTelemetry[];
  usage: PluginTelemetryTokenSummary;
}

export interface PluginLiveTelemetryResult {
  generatedAt: string;
  liveTps: number;
  peakTps: number;
  avgTps: number;
  activeCostUsd: number;
  activeTokens: {
    total: number;
    input: number;
    cachedInput: number;
    output: number;
    reasoning: number;
  };
  sessions: PluginLiveSessionTelemetry[];
  recentEvents: TelemetryRecentDeltaEvent[];
}

export interface PluginTelemetryQuotaItem {
  providerId: string;
  providerName: string;
  providerType: StoredProviderConfig["type"];
  kind: QuotaSummaryEntry["kind"];
  accountLabel?: string;
  isActive?: boolean;
  loggedIn?: boolean;
  checkedAt?: string;
  stale?: boolean;
  refreshing?: boolean;
  windows?: Array<{
    id: string;
    name?: string;
    period: "primary" | "secondary";
    usedPercent: number;
    windowDurationMins?: number;
    resetsAt?: number;
  }>;
  balance?: {
    unit?: "USD" | "CNY" | "TOKENS" | "CUSTOM";
    unitSymbol?: string;
    unlimited?: boolean;
    limit?: number;
    used?: number;
    remaining?: number;
    expiresAt?: number;
  };
  antigravity?: {
    installed: boolean;
    version?: string;
    accountLabel?: string;
    tierName?: string;
    isActive?: boolean;
    loggedIn?: boolean;
    checkedAt?: string;
    stale?: boolean;
    refreshing?: boolean;
    groups?: AntigravityQuotaGroup[];
    note?: string;
  };
  error?: string;
}

export interface SessionUsageUpdatedPayload {
  sessionId: string;
  updatedAt: string;
  status?: string;
  currentTps: number;
  peakTps: number;
  avgTps: number;
  deltaOutputTokens: number;
  model?: string;
  provider?: string;
  usage: {
    total: number;
    input: number;
    cachedInput: number;
    output: number;
    reasoning: number;
  };
}

export interface PluginTelemetryBotRankingRow {
  id: string;
  label: string;
  sublabel: string;
  count: number;
  rawTokens: number;
  effectiveTokens: number;
  outputTokens: number;
  cacheHitRate?: number;
  estimatedCostUsd?: number;
  botId?: string;
  botName?: string;
  botHandle?: string;
  isManual?: boolean;
}

export type PluginTelemetrySummaryResult = Omit<ConsoleUsageAnalytics, "rankings"> & {
  rankings: ConsoleUsageAnalytics["rankings"] & {
    bots: PluginTelemetryBotRankingRow[];
  };
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function isJsonObjectEnvelopeChunk(chunk: string): boolean {
  const trimmed = chunk.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return false;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return Boolean(parsed && typeof parsed === "object" && !Array.isArray(parsed));
  } catch {
    return false;
  }
}

function readInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : 0;
}

function roundTps(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 10) / 10;
}

// 从最新秒向前扫描，分母只延伸到最早的非零桶，至少覆盖三秒。窗内停顿仍计入权重。
function weightedLiveRate(series: readonly number[]): number {
  let weightedTokens = 0;
  let weightSum = 0;
  let effectiveWeight = 0;
  for (let age = 0; age < LIVE_RATE_WINDOW_SECONDS; age += 1) {
    const tokens = series[series.length - 1 - age] ?? 0;
    const weight = LIVE_RATE_WEIGHTS[age]!;
    weightedTokens += tokens * weight;
    weightSum += weight;
    if (age === 2 || tokens > 0) effectiveWeight = weightSum;
  }
  const rate = weightedTokens / effectiveWeight;
  return rate < 0.1 ? 0 : roundTps(rate);
}

function roundCost(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 10_000) / 10_000;
}

function isCjkOrFullwidth(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff)
    || (code >= 0x3400 && code <= 0x4dbf)
    || (code >= 0x3040 && code <= 0x30ff)
    || (code >= 0x3000 && code <= 0x303f)
    || (code >= 0xac00 && code <= 0xd7af)
    || (code >= 0xf900 && code <= 0xfaff)
    || (code >= 0xff00 && code <= 0xffef)
  );
}

/** O(n) 轻量化流式文本 token 估算：中文/全角约 0.65 tok/字符，英文/符号约 0.25 tok/字符，带单条异常上限。 */
function estimateStreamingTokens(text: string): number {
  if (!text) return 0;
  const scanLen = Math.min(text.length, MAX_STREAM_ESTIMATE_SCAN_CHARS);
  let total = 0;
  for (let i = 0; i < scanLen; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    total += isCjkOrFullwidth(code) ? 0.65 : 0.25;
  }
  return Math.min(MAX_STREAM_ESTIMATE_TOKENS_PER_CHUNK, total);
}

export function sanitizeWorkspaceName(workspacePath?: string): string {
  const trimmed = workspacePath?.trim() ?? "";
  if (!trimmed) return "";
  const cleaned = trimmed.replace(/[\\/]+$/, "");
  if (!cleaned) return "";
  return path.basename(cleaned);
}

function scrubAccountLabel(label?: string): string | undefined {
  const trimmed = label?.trim();
  if (!trimmed) return undefined;
  // 若槽位标签为完整邮箱，仅保留打码局部名，防止暴露完整邮箱 PII
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    const local = trimmed.split("@")[0] ?? "";
    return local.length > 2 ? `${local.slice(0, 2)}***` : "***";
  }
  return trimmed.slice(0, 64);
}

/** 清理标题中的宿主机绝对路径与邮箱 PII，防止遥测接口泄漏敏感信息。 */
function sanitizeTelemetryTitle(rawTitle: string | undefined, sourceType: PluginTelemetrySourceType): string {
  const scrubbed = sanitizeTelemetryShortText(rawTitle, 120);
  return scrubbed || DEFAULT_TITLES_BY_SOURCE[sourceType];
}

/** 清理短文本中的控制符、宿主机绝对路径与邮箱 PII，并按上限截断。 */
export function sanitizeTelemetryShortText(raw: unknown, maxLen = 64): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const scrubbed = trimmed
    // 剥离常见 Unix 宿主机绝对路径前缀（至少两级目录），仅保留末段 basename
    .replace(
      /(?:^|(?<=[\s"'`(:：\[,]))\/(?:Users|home|data|var|opt|etc|root|tmp|mnt|srv|workspace|workspaces)\/[^\s"'`),;]+/gi,
      (fullPath) => {
        const base = sanitizeWorkspaceName(fullPath);
        return base || "[path]";
      },
    )
    // 剥离 Windows 盘符绝对路径，仅保留末段 basename
    .replace(/[A-Za-z]:\\[^\s"'`),;]+/g, (fullPath) => {
      const base = sanitizeWorkspaceName(fullPath);
      return base || "[path]";
    })
    // 脱敏内嵌邮箱地址
    .replace(/\b[^\s@]+@[^\s@]+\.[^\s@]+\b/g, (email) => scrubAccountLabel(email) ?? "***")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return scrubbed.slice(0, maxLen);
}

/**
 * 识别会话的遥测来源归属（session / taskbot / botgroup / schedule）与纯后台 heartbeat 巡检噪声标志：
 * 1. 优先识别显式 `internalOrigin`（heartbeat 标为噪声排除；botgroup/taskbot/schedule 纳入遥测）；
 * 2. 对未写 `internalOrigin` 的存量会话通过 `scheduleId`/`scheduleRunId` 与标题前缀兜底归类。
 */
export function classifyTelemetrySource(session: RemoteSession): {
  sourceType: PluginTelemetrySourceType;
  isHeartbeatNoise: boolean;
} {
  if (session.internalOrigin === "heartbeat") {
    return { sourceType: "taskbot", isHeartbeatNoise: true };
  }
  if (session.internalOrigin === "botgroup") {
    return { sourceType: "botgroup", isHeartbeatNoise: false };
  }
  if (session.internalOrigin === "taskbot") {
    return { sourceType: "taskbot", isHeartbeatNoise: false };
  }
  if (session.internalOrigin === "schedule" || session.scheduleId || session.scheduleRunId) {
    return { sourceType: "schedule", isHeartbeatNoise: false };
  }

  const title = (session.title ?? "").trim();
  if (title.startsWith("[巡检]") || title.startsWith("[主动巡检]")) {
    return { sourceType: "taskbot", isHeartbeatNoise: true };
  }
  if (title.startsWith("[群协作]") || title.startsWith("[群聊]") || /^\[#W\d+\]/i.test(title)) {
    return { sourceType: "botgroup", isHeartbeatNoise: false };
  }
  if (
    title.startsWith("[智能体]")
    || title.startsWith("[小助手")
    || /^\[[^\]]*小助手\]/.test(title)
    || /^\[[^\]]+\]\s*(?:分析|执行|任务)\s*·/.test(title)
  ) {
    return { sourceType: "taskbot", isHeartbeatNoise: false };
  }
  return { sourceType: "session", isHeartbeatNoise: false };
}

function resolveTelemetrySourceLabel(
  cleanTitle: string,
  sourceType: PluginTelemetrySourceType,
): string {
  if (sourceType === "botgroup") {
    // 提取 `[群协作] <群名> · ...` 或 `[<群名>]` 中的清晰来源名
    const groupMatch = cleanTitle.match(/^\[(?:群协作|群聊)\]\s*([^·|:\n]{1,40})/);
    if (groupMatch?.[1]?.trim()) {
      return groupMatch[1].trim().slice(0, 32);
    }
    return DEFAULT_SOURCE_LABELS.botgroup;
  }
  if (sourceType === "taskbot") {
    const taskbotMatch = cleanTitle.match(/^\[(?:智能体|小助手)\]\s*([^·|:\n]{1,40})/);
    if (taskbotMatch?.[1]?.trim()) {
      return taskbotMatch[1].trim().slice(0, 32);
    }
    const bracketMatch = cleanTitle.match(/^\[([^\]]{1,32})\]\s*(?:分析|执行|任务)\s*·/);
    if (bracketMatch?.[1]?.trim()) {
      return bracketMatch[1].trim().slice(0, 32);
    }
    return DEFAULT_SOURCE_LABELS.taskbot;
  }
  return DEFAULT_SOURCE_LABELS[sourceType];
}

function isRunningStatus(status?: string): boolean {
  return status === "running" || status === "starting";
}

function parsePeriod(raw?: unknown): ConsoleUsagePeriod {
  return isConsoleUsagePeriod(raw) ? raw : "7d";
}

/**
 * 纯内存 O(1) 实时 Token 速率追踪器：
 * - 最多追踪 50 个活跃会话（LRU 淘汰）；
 * - 单会话维护 60 个 1 秒循环桶（零磁盘 I/O）；
 * - 全局环形保留最近 200 条增量事件。
 */
export class PluginLiveTpsTracker {
  private readonly sessions = new Map<string, SessionTpsState>();
  private readonly recentEvents: TelemetryRecentDeltaEvent[] = [];
  private readonly listeners = new Set<(event: SessionUsageUpdatedPayload) => void>();
  private readonly getBaselineOutputTokens?: (sessionId: string) => number | undefined;
  private readonly getSessionTokenUsage?: (sessionId: string) => SessionTokenUsageSnapshot | undefined;

  constructor(options: PluginLiveTpsTrackerOptions = {}) {
    this.getBaselineOutputTokens = options.getBaselineOutputTokens;
    this.getSessionTokenUsage = options.getSessionTokenUsage;
  }

  onUsageUpdated(listener: (event: SessionUsageUpdatedPayload) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private getOrCreateState(sessionId: string): SessionTpsState {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      // LRU 刷新位置
      this.sessions.delete(sessionId);
      this.sessions.set(sessionId, existing);
      return existing;
    }
    const snap = this.getSessionTokenUsage?.(sessionId);
    const baselineRaw = this.getBaselineOutputTokens?.(sessionId);
    const baseline =
      typeof baselineRaw === "number" && Number.isFinite(baselineRaw) && baselineRaw > 0
        ? Math.trunc(baselineRaw)
        : snap
          ? Math.max(0, Math.trunc(snap.totalOutputTokens) + Math.trunc(snap.totalReasoningOutputTokens))
          : 0;
    // Gateway 各运行时（Codex/Claude/ACP/Pi-Agent）的 inputTokens 已包含 cachedInputTokens，严禁再叠加造成双计
    const baselineIn = snap
      ? Math.max(0, Math.trunc(snap.totalInputTokens))
      : 0;
    const buckets: TpsBucket[] = Array.from({ length: TRACKER_WINDOW_SECONDS }, () => ({
      sec: -1,
      inputTokens: 0,
      outputTokens: 0,
      estimatedTokens: 0,
      events: 0,
    }));
    const state: SessionTpsState = {
      sessionId,
      buckets,
      prevCumulativeIn: baselineIn,
      prevCumulativeOut: baseline,
      hasCumulativeInBaseline: baselineIn > 0,
      hasCumulativeBaseline: baseline > 0,
      seenSessionStarted: false,
      lastEventAtMs: 0,
      lastTurnSpeedTps: 0,
      active: false,
      terminated: false,
      streamingTokenRemainder: 0,
      streamingUnsentTokens: 0,
      streamingTurnEstimatedTokens: 0,
      lastStreamPushAtMs: 0,
    };
    this.sessions.set(sessionId, state);
    while (this.sessions.size > TRACKER_MAX_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value;
      if (!oldestKey) break;
      this.sessions.delete(oldestKey);
    }
    return state;
  }

  private addBucketTokens(state: SessionTpsState, sec: number, deltaOut: number): void {
    const idx = ((sec % TRACKER_WINDOW_SECONDS) + TRACKER_WINDOW_SECONDS) % TRACKER_WINDOW_SECONDS;
    const bucket = state.buckets[idx]!;
    if (bucket.sec !== sec) {
      bucket.sec = sec;
      bucket.inputTokens = 0;
      bucket.outputTokens = deltaOut;
      bucket.estimatedTokens = 0;
      bucket.events = 1;
    } else {
      bucket.outputTokens += deltaOut;
      bucket.events += 1;
    }
  }

  private addBucketInputTokens(state: SessionTpsState, sec: number, deltaIn: number): void {
    if (deltaIn <= 0) return;
    const idx = ((sec % TRACKER_WINDOW_SECONDS) + TRACKER_WINDOW_SECONDS) % TRACKER_WINDOW_SECONDS;
    const bucket = state.buckets[idx]!;
    if (bucket.sec !== sec) {
      bucket.sec = sec;
      bucket.inputTokens = deltaIn;
      bucket.outputTokens = 0;
      bucket.estimatedTokens = 0;
      bucket.events = 1;
    } else {
      bucket.inputTokens += deltaIn;
    }
  }

  private addStreamingBucketTokens(state: SessionTpsState, sec: number, deltaEstimated: number): void {
    const idx = ((sec % TRACKER_WINDOW_SECONDS) + TRACKER_WINDOW_SECONDS) % TRACKER_WINDOW_SECONDS;
    const bucket = state.buckets[idx]!;
    if (bucket.sec !== sec) {
      bucket.sec = sec;
      bucket.inputTokens = 0;
      bucket.outputTokens = 0;
      bucket.estimatedTokens = deltaEstimated;
      bucket.events = 1;
    } else {
      bucket.estimatedTokens += deltaEstimated;
      bucket.events += 1;
    }
  }

  private clearStreamingEstimates(state: SessionTpsState): void {
    state.streamingTokenRemainder = 0;
    state.streamingUnsentTokens = 0;
    state.streamingTurnEstimatedTokens = 0;
    for (const bucket of state.buckets) {
      bucket.estimatedTokens = 0;
    }
  }

  clearLocal() {
    for (let i = this.recentEvents.length - 1; i >= 0; i--) {
      if (this.recentEvents[i]!.sessionId.startsWith("local:")) this.recentEvents.splice(i, 1);
    }
  }

  // 采集器按 500ms 窗口合并同会话增量，不将整步输出当作单秒峰值。
  publishLocal(row: PluginLiveSessionTelemetry, deltaOutputTokens: number) {
    const { id: sessionId, updatedAt, model, provider, usage, currentTps, peakTps, avgTps, status } = row;
    this.recentEvents.push({ sessionId, timestamp: updatedAt, model, provider, deltaOutputTokens });
    if (this.recentEvents.length > TRACKER_RECENT_EVENTS_LIMIT) this.recentEvents.shift();
    this.emitUsageUpdated({ sessionId, updatedAt, model, provider, usage: { ...usage },
      currentTps, peakTps, avgTps, status, deltaOutputTokens });
  }

  private emitUsageUpdated(payload: SessionUsageUpdatedPayload): void {
    for (const listener of this.listeners) {
      try {
        listener(payload);
      } catch {
        // 单播失败不阻断事件流
      }
    }
  }

  /**
   * 将整轮汇总型 Token 用量按真实生成耗时均匀分摊到窗口内秒桶，避免全部落入最后 1 秒制造假峰值。
   */
  private spreadBucketRate(
    state: SessionTpsState,
    endSec: number,
    perSecRate: number,
    rawSpanSeconds: number,
  ): void {
    const safeRate = roundTps(perSecRate);
    if (safeRate <= 0) return;
    const span = Math.max(1, Math.min(TRACKER_WINDOW_SECONDS, Math.round(rawSpanSeconds)));
    const startSec = endSec - span + 1;
    for (let s = startSec; s <= endSec; s += 1) {
      const idx = ((s % TRACKER_WINDOW_SECONDS) + TRACKER_WINDOW_SECONDS) % TRACKER_WINDOW_SECONDS;
      const bucket = state.buckets[idx]!;
      if (bucket.sec !== s) {
        bucket.sec = s;
        bucket.inputTokens = 0;
        bucket.outputTokens = safeRate;
        bucket.estimatedTokens = 0;
        bucket.events = 1;
      } else {
        bucket.outputTokens = Math.max(bucket.outputTokens, safeRate);
        bucket.events += 1;
      }
    }
  }

  /**
   * 构造并广播统一的 `session.usage.updated` 载荷（供流式推送、回合结算与终态归零复用）。
   */
  private buildAndEmitUsageUpdated(
    sessionId: string,
    eventMs: number,
    deltaOutputTokens: number,
    resolveSessionMeta?: SessionMetaResolver,
    extra?: {
      status?: string;
      usage?: { total: number; input: number; cachedInput: number; output: number; reasoning: number };
    },
  ): SessionUsageUpdatedPayload {
    const metrics = this.computeSessionMetrics(sessionId, eventMs);
    const meta = resolveSessionMeta?.(sessionId);
    const snap = this.getSessionTokenUsage?.(sessionId);
    const payload: SessionUsageUpdatedPayload = {
      sessionId: meta?.publicSessionId ?? sessionId,
      updatedAt: new Date(eventMs).toISOString(),
      ...(extra?.status ? { status: extra.status } : {}),
      currentTps: metrics.currentTps,
      peakTps: metrics.peakTps,
      avgTps: metrics.avgTps,
      deltaOutputTokens,
      ...(meta?.model ? { model: meta.model } : {}),
      ...(meta?.provider ? { provider: meta.provider } : {}),
      usage: extra?.usage ?? {
        total: snap?.totalTokens ?? 0,
        input: snap?.totalInputTokens ?? 0,
        cachedInput: snap?.totalCachedInputTokens ?? 0,
        output: snap?.totalOutputTokens ?? 0,
        reasoning: snap?.totalReasoningOutputTokens ?? 0,
      },
    };
    this.emitUsageUpdated(payload);
    return payload;
  }

  /** 累加流式估算 token 并在节流窗口到达时推送 `session.usage.updated` 事件。 */
  private recordStreamingEstimateAndMaybePush(
    state: SessionTpsState,
    sessionId: string,
    estimatedFloat: number,
    eventMs: number,
    resolveSessionMeta?: SessionMetaResolver,
  ): SessionUsageUpdatedPayload | undefined {
    if (estimatedFloat > 0) {
      state.streamingTokenRemainder += estimatedFloat;
      const wholeTokens = Math.floor(state.streamingTokenRemainder);
      if (wholeTokens > 0) {
        state.streamingTokenRemainder -= wholeTokens;
        const sec = Math.floor(eventMs / 1000);
        this.addStreamingBucketTokens(state, sec, wholeTokens);
        state.streamingTurnEstimatedTokens += wholeTokens;
        state.streamingUnsentTokens += wholeTokens;
      }
    }

    const canPush =
      state.streamingUnsentTokens > 0
      && (state.lastStreamPushAtMs === 0 || eventMs - state.lastStreamPushAtMs >= STREAM_PUSH_THROTTLE_MS);
    if (!canPush) return undefined;

    const deltaEstimated = state.streamingUnsentTokens;
    state.streamingUnsentTokens = 0;
    state.lastStreamPushAtMs = eventMs;

    return this.buildAndEmitUsageUpdated(sessionId, eventMs, deltaEstimated, resolveSessionMeta);
  }

  /**
   * 消费会话消息流并更新 O(1) 实时速率桶，当发生 Token 用量变化时触发 `session.usage.updated` 事件。
   */
  observeServerMessage(
    message: ServerMessage,
    resolveSessionMeta?: SessionMetaResolver,
    nowMs = Date.now(),
  ): SessionUsageUpdatedPayload | undefined {
    const sessionId = message.sessionId;
    if (!sessionId) return undefined;

    if (message.type === "session-started") {
      const st = this.getOrCreateState(sessionId);
      st.active = true;
      st.terminated = false;
      st.seenSessionStarted = true;
      st.turnStartedAtMs = nowMs;
      st.lastEventAtMs = nowMs;
      return undefined;
    }

    if (message.type === "session-status") {
      const parsedTs = Date.parse(message.timestamp);
      const eventMs = Number.isFinite(parsedTs) ? parsedTs : nowMs;
      const nextStatus = message.payload.status;
      if (isRunningStatus(nextStatus)) {
        const st = this.sessions.get(sessionId);
        if (st) {
          st.active = true;
          st.terminated = false;
        }
        return undefined;
      }
      const st = this.sessions.get(sessionId);
      if (st && (st.active || !st.terminated)) {
        st.active = false;
        st.terminated = true;
        st.turnStartedAtMs = undefined;
        st.lastEventAtMs = eventMs;
        st.streamingTokenRemainder = 0;
        st.streamingUnsentTokens = 0;
        st.streamingTurnEstimatedTokens = 0;
        return this.buildAndEmitUsageUpdated(sessionId, eventMs, 0, resolveSessionMeta, {
          status: nextStatus,
        });
      }
      return undefined;
    }

    if (message.type === "session-finished") {
      const parsedTs = Date.parse(message.timestamp);
      const eventMs = Number.isFinite(parsedTs) ? parsedTs : nowMs;
      const st = this.sessions.get(sessionId);
      if (st) {
        const shouldEmit = st.active || !st.terminated;
        st.active = false;
        st.terminated = true;
        st.turnStartedAtMs = undefined;
        st.lastEventAtMs = eventMs;
        st.streamingTokenRemainder = 0;
        st.streamingUnsentTokens = 0;
        st.streamingTurnEstimatedTokens = 0;
        if (shouldEmit) {
          return this.buildAndEmitUsageUpdated(sessionId, eventMs, 0, resolveSessionMeta, {
            status: message.payload.session?.status || "completed",
          });
        }
      }
      return undefined;
    }

    if (message.type !== "session-output") return undefined;

    const eventType = message.payload.eventType;
    const parsedTs = Date.parse(message.timestamp);
    const eventMs = Number.isFinite(parsedTs) ? parsedTs : nowMs;
    const jsonPayload = asRecord(message.payload.jsonPayload);
    const tokenUsage = asRecord(jsonPayload.tokenUsage);
    if (Object.keys(tokenUsage).length === 0) {
      if (eventType === "turn/started") {
        const st = this.getOrCreateState(sessionId);
        st.active = true;
        st.terminated = false;
        st.turnStartedAtMs = eventMs;
        st.lastEventAtMs = eventMs;
        st.streamingTokenRemainder = 0;
        st.streamingUnsentTokens = 0;
        st.streamingTurnEstimatedTokens = 0;
      } else if (eventType === "turn/completed") {
        const st = this.sessions.get(sessionId);
        if (st) {
          st.active = false;
          st.turnStartedAtMs = undefined;
          st.lastEventAtMs = eventMs;
          st.streamingTokenRemainder = 0;
          st.streamingUnsentTokens = 0;
        }
      } else if (
        eventType === "item/agentMessage/delta"
        || eventType === "item/reasoning/textDelta"
        || eventType === "item/reasoning/summaryTextDelta"
      ) {
        const state = this.getOrCreateState(sessionId);
        state.active = true;
        state.terminated = false;
        if (state.turnStartedAtMs === undefined) {
          state.turnStartedAtMs = eventMs;
        }
        state.lastEventAtMs = eventMs;

        // 优先提取结构化 delta/text；回退 payload.chunk 时仅跳过 JSONL/元数据上下文下的 JSON 对象外壳，
        // 确保 ACP / Pi-Agent 的纯文本 chunk + 元数据 jsonPayload 正常计入流式 TPS，同时继续拦截 Codex/DeepSeek 序列化外壳
        const hasJsonEnvelopeContext =
          message.payload.format === "jsonl" || Object.keys(jsonPayload).length > 0;
        const fallbackChunk =
          typeof message.payload.chunk === "string" && message.payload.chunk.length > 0
            ? message.payload.chunk
            : "";
        const rawChunk =
          typeof jsonPayload.delta === "string" && jsonPayload.delta.length > 0
            ? jsonPayload.delta
            : typeof jsonPayload.text === "string" && jsonPayload.text.length > 0
              ? jsonPayload.text
              : fallbackChunk && !(hasJsonEnvelopeContext && isJsonObjectEnvelopeChunk(fallbackChunk))
                ? fallbackChunk
                : "";
        return this.recordStreamingEstimateAndMaybePush(
          state,
          sessionId,
          estimateStreamingTokens(rawChunk),
          eventMs,
          resolveSessionMeta,
        );
      } else if (eventType === "item/agentMessage/thinking") {
        // Claude Code 思考阶段仅上报 thinkingTokensDelta 增量，需计入流式桶以免长思考期实时速率显示为 0
        const thinkingDelta =
          typeof jsonPayload.thinkingTokensDelta === "number"
          && Number.isFinite(jsonPayload.thinkingTokensDelta)
          && jsonPayload.thinkingTokensDelta > 0
            ? Math.min(MAX_STREAM_ESTIMATE_TOKENS_PER_CHUNK, jsonPayload.thinkingTokensDelta)
            : 0;
        if (thinkingDelta > 0) {
          const state = this.getOrCreateState(sessionId);
          state.active = true;
          state.terminated = false;
          if (state.turnStartedAtMs === undefined) {
            state.turnStartedAtMs = eventMs;
          }
          state.lastEventAtMs = eventMs;
          return this.recordStreamingEstimateAndMaybePush(
            state,
            sessionId,
            thinkingDelta,
            eventMs,
            resolveSessionMeta,
          );
        }
      }
      return undefined;
    }

    const state = this.getOrCreateState(sessionId);
    state.active = true;
    state.terminated = false;
    const sec = Math.floor(eventMs / 1000);
    state.lastEventAtMs = eventMs;

    const totalBlock = asRecord(tokenUsage.total);
    const lastBlock = asRecord(tokenUsage.last);
    const turnUsageBlock = asRecord(tokenUsage.turnUsage);
    const turnSpeed = asRecord(tokenUsage.turnSpeed);
    const isDelta = tokenUsage.mode === "delta";

    let deltaOut = 0;
    let deltaIn = 0;
    let baselineCalibratedOnly = false;
    if (isDelta) {
      const src = Object.keys(turnUsageBlock).length > 0 ? turnUsageBlock : lastBlock;
      deltaOut = readInt(src.outputTokens) + readInt(src.reasoningOutputTokens);
      // inputTokens 已包含 cachedInputTokens，仅取 inputTokens 避免输入吞吐双计
      deltaIn = readInt(src.inputTokens);
      state.prevCumulativeOut += deltaOut;
      state.prevCumulativeIn += deltaIn;
      state.hasCumulativeBaseline = true;
      state.hasCumulativeInBaseline = true;
    } else if (Object.keys(totalBlock).length > 0) {
      const cumOut = readInt(totalBlock.outputTokens) + readInt(totalBlock.reasoningOutputTokens);
      const cumIn = readInt(totalBlock.inputTokens);
      const turnSrc = Object.keys(turnUsageBlock).length > 0 ? turnUsageBlock : lastBlock;
      if (!state.hasCumulativeBaseline && !state.seenSessionStarted) {
        // 首次观测到未在本进程启动的累计会话（如重启恢复/LRU 重新命中），仅校准基线不倒灌 1 秒桶；
        // 若同包携带单轮 turnUsage/last 则取单轮增量，否则依赖 turnSpeed.tokensPerSecond 写入速率桶。
        state.prevCumulativeOut = cumOut;
        state.prevCumulativeIn = cumIn;
        state.hasCumulativeBaseline = true;
        state.hasCumulativeInBaseline = true;
        if (Object.keys(turnSrc).length > 0) {
          deltaOut = readInt(turnSrc.outputTokens) + readInt(turnSrc.reasoningOutputTokens);
          deltaIn = readInt(turnSrc.inputTokens);
        }
        if (deltaOut === 0) {
          baselineCalibratedOnly = true;
        }
      } else {
        if (cumOut >= state.prevCumulativeOut) {
          deltaOut = cumOut - state.prevCumulativeOut;
          state.prevCumulativeOut = cumOut;
          state.hasCumulativeBaseline = true;
        } else {
          // 新会话计数重置
          deltaOut = cumOut;
          state.prevCumulativeOut = cumOut;
          state.hasCumulativeBaseline = true;
        }
        // inputTokens（已含 cachedInputTokens）沿用同等防首包倒灌与重置口径
        if (!state.hasCumulativeInBaseline && !state.seenSessionStarted) {
          state.prevCumulativeIn = cumIn;
          state.hasCumulativeInBaseline = true;
        } else if (cumIn >= state.prevCumulativeIn) {
          deltaIn = cumIn - state.prevCumulativeIn;
          state.prevCumulativeIn = cumIn;
          state.hasCumulativeInBaseline = true;
        } else {
          deltaIn = cumIn;
          state.prevCumulativeIn = cumIn;
          state.hasCumulativeInBaseline = true;
        }
      }
    } else if (Object.keys(turnUsageBlock).length > 0 || Object.keys(lastBlock).length > 0) {
      const src = Object.keys(turnUsageBlock).length > 0 ? turnUsageBlock : lastBlock;
      deltaOut = readInt(src.outputTokens) + readInt(src.reasoningOutputTokens);
      deltaIn = readInt(src.inputTokens);
    }

    const reportedTps = typeof turnSpeed.tokensPerSecond === "number" && Number.isFinite(turnSpeed.tokensPerSecond)
      ? turnSpeed.tokensPerSecond
      : 0;
    const reportedGenerationMs =
      typeof turnSpeed.generationMs === "number" && Number.isFinite(turnSpeed.generationMs) && turnSpeed.generationMs > 0
        ? turnSpeed.generationMs
        : 0;
    const reportedTurnOut = readInt(turnSpeed.outputTokens);
    if (reportedTps > 0) {
      state.lastTurnSpeedTps = reportedTps;
    }

    const hadStreamingEstimate = state.streamingTurnEstimatedTokens > 0;
    const elapsedMs = state.turnStartedAtMs !== undefined ? Math.max(0, eventMs - state.turnStartedAtMs) : 0;
    // 回合末收到权威 tokenUsage 时先清空流式估算桶与小数累加器，再写入真实增量/速率，严禁双重计数
    this.clearStreamingEstimates(state);

    if (baselineCalibratedOnly && reportedTps <= 0) {
      state.turnStartedAtMs = undefined;
      return undefined;
    }

    if (reportedTps > 0 && deltaOut > 0 && (reportedGenerationMs >= 1500 || deltaOut > reportedTps * 1.5)) {
      const spanSecs = reportedGenerationMs > 0
        ? Math.max(1, Math.round(reportedGenerationMs / 1000))
        : Math.max(1, Math.round(deltaOut / reportedTps));
      this.spreadBucketRate(state, sec, reportedTps, spanSecs);
    } else if (deltaOut > 0) {
      if (reportedTps <= 0 && deltaOut > MAX_UNTRACKED_SINGLE_SECOND_TOKENS) {
        if (elapsedMs >= 1500) {
          const spanSecs = Math.max(1, Math.round(elapsedMs / 1000));
          this.spreadBucketRate(state, sec, deltaOut / (elapsedMs / 1000), spanSecs);
        }
        // 缺失耗时基准的异常单条大脉冲跳过写入 1 秒桶，避免制造数万 t/s 假峰值。
      } else if (reportedTps <= 0 && hadStreamingEstimate && elapsedMs >= 1500) {
        const spanSecs = Math.max(1, Math.round(elapsedMs / 1000));
        this.spreadBucketRate(state, sec, deltaOut / (elapsedMs / 1000), spanSecs);
      } else {
        this.addBucketTokens(state, sec, deltaOut);
      }
    } else if (reportedTps > 0) {
      if (reportedGenerationMs >= 1500) {
        this.spreadBucketRate(state, sec, reportedTps, Math.round(reportedGenerationMs / 1000));
      } else if (hadStreamingEstimate || reportedTurnOut > 0) {
        this.spreadBucketRate(state, sec, reportedTps, 1);
      } else if (state.buckets[sec % TRACKER_WINDOW_SECONDS]!.sec !== sec) {
        this.addBucketTokens(state, sec, 0);
      }
    }
    if (deltaIn > 0) {
      this.addBucketInputTokens(state, sec, deltaIn);
    }
    state.turnStartedAtMs = undefined;

    const metrics = this.computeSessionMetrics(sessionId, eventMs);

    const meta = resolveSessionMeta?.(sessionId);
    if (deltaOut > 0 || reportedTps > 0) {
      this.recentEvents.push({
        sessionId: meta?.publicSessionId ?? sessionId,
        timestamp: new Date(eventMs).toISOString(),
        deltaOutputTokens: deltaOut,
        ...(meta?.model ? { model: meta.model } : {}),
        ...(meta?.provider ? { provider: meta.provider } : {}),
      });
      while (this.recentEvents.length > TRACKER_RECENT_EVENTS_LIMIT) {
        this.recentEvents.shift();
      }
    }

    const activeBlock = Object.keys(totalBlock).length > 0
      ? totalBlock
      : Object.keys(turnUsageBlock).length > 0
        ? turnUsageBlock
        : lastBlock;
    const payload: SessionUsageUpdatedPayload = {
      sessionId: meta?.publicSessionId ?? sessionId,
      updatedAt: new Date(eventMs).toISOString(),
      currentTps: metrics.currentTps,
      peakTps: metrics.peakTps,
      avgTps: metrics.avgTps,
      deltaOutputTokens: deltaOut,
      ...(meta?.model ? { model: meta.model } : {}),
      ...(meta?.provider ? { provider: meta.provider } : {}),
      usage: {
        total: readInt(activeBlock.totalTokens),
        input: readInt(activeBlock.inputTokens),
        cachedInput: readInt(activeBlock.cachedInputTokens),
        output: readInt(activeBlock.outputTokens),
        reasoning: readInt(activeBlock.reasoningOutputTokens),
      },
    };

    this.emitUsageUpdated(payload);
    return payload;
  }

  computeSessionMetrics(sessionId: string, nowMs = Date.now()): {
    currentTps: number;
    liveInTps: number;
    avgTps: number;
    peakTps: number;
    lastTurnSpeedTps: number;
    sparkline: number[];
    outSeries: number[];
    inSeries: number[];
  } {
    const state = this.sessions.get(sessionId);
    if (!state) {
      return {
        currentTps: 0,
        liveInTps: 0,
        avgTps: 0,
        peakTps: 0,
        lastTurnSpeedTps: 0,
        sparkline: [],
        outSeries: [],
        inSeries: [],
      };
    }

    const nowSec = Math.floor(nowMs / 1000);
    const minWindowSec = nowSec - TRACKER_WINDOW_SECONDS + 1;
    let windowTokens = 0;
    let activeSecs = 0;
    // 严格在 60s 滑窗内统计峰值，确保旧峰值随时间窗口滑动自然衰减
    let maxBucketTps = 0;

    const bucketBySec = new Map<number, number>();
    const inputBySec = new Map<number, number>();
    for (const b of state.buckets) {
      if (b.sec >= minWindowSec && b.sec <= nowSec) {
        const effectiveTokens = b.outputTokens > 0 ? b.outputTokens : b.estimatedTokens;
        bucketBySec.set(b.sec, (bucketBySec.get(b.sec) ?? 0) + effectiveTokens);
        inputBySec.set(b.sec, (inputBySec.get(b.sec) ?? 0) + b.inputTokens);
        windowTokens += effectiveTokens;
        if (effectiveTokens > 0) activeSecs += 1;
        if (effectiveTokens > maxBucketTps) maxBucketTps = effectiveTokens;
      }
    }

    const outSeries: number[] = [];
    const inSeries: number[] = [];
    for (let s = minWindowSec; s <= nowSec; s += 1) {
      outSeries.push(bucketBySec.get(s) ?? 0);
      inSeries.push(inputBySec.get(s) ?? 0);
    }
    const sparkline = outSeries.slice(outSeries.length - TRACKER_SPARKLINE_SECONDS);

    const isFresh = !state.terminated && nowMs - state.lastEventAtMs <= ACTIVE_RECENT_WINDOW_MS;
    const currentTps = isFresh ? weightedLiveRate(outSeries) : 0;
    const liveInTps = isFresh ? weightedLiveRate(inSeries) : 0;

    let avgTps = activeSecs > 0 ? roundTps(windowTokens / activeSecs) : 0;
    if (avgTps === 0 && state.lastTurnSpeedTps > 0 && nowMs - state.lastEventAtMs <= TRACKER_WINDOW_SECONDS * 1000) {
      avgTps = roundTps(state.lastTurnSpeedTps);
    }

    return {
      currentTps,
      liveInTps,
      avgTps,
      peakTps: roundTps(maxBucketTps),
      lastTurnSpeedTps: roundTps(state.lastTurnSpeedTps),
      sparkline,
      outSeries,
      inSeries,
    };
  }

  getRecentEvents(limit = 50): TelemetryRecentDeltaEvent[] {
    const capped = Math.max(1, Math.min(TRACKER_RECENT_EVENTS_LIMIT, Math.trunc(limit)));
    return this.recentEvents.slice(-capped);
  }
}

export interface PluginTelemetryServiceOptions {
  localHistoryDirectory?: string;
  onLocalHistoryChanged?: () => void;
  resolveAccountLabel?: (session: RemoteSession) => string | undefined;
  resolveScheduleName?: (id: string) => string | undefined;
  listSessions: () => RemoteSession[];
  resolveAntigravityHomeDir?: (accountId?: string) => string | undefined;
  getTokenUsage: (sessionId: string) => SessionTokenUsageSnapshot | undefined;
  getTokenUsageSnapshot: () => { version: 1; sessions: Record<string, SessionTokenUsageSnapshot>; updatedAt?: string };
  getProviders: () => StoredProviderConfig[];
  getUsageLedgerSnapshot: () => UsageLedgerSnapshot;
  getUsageHistorySupplement: () => UsageHistorySupplementSnapshot | undefined;
  getPricingCatalog?: () => ModelPricingCatalogSnapshot | undefined;
  usageService?: ProviderUsageService;
  antigravityInstaller?: AntigravityRuntimeInstaller;
  antigravityAccountService?: AntigravityQuotaSummarySource;
  getAntigravityAccountInfo?: () => { tierName?: string; accountLabel?: string } | undefined;
  tracker?: PluginLiveTpsTracker;
  resolveSessionAttributions?: PluginSessionAttributionResolver;
  prepareAttributions?: () => Promise<void>;
  getSessionSubagents?: (sessionId: string) => ReadonlyArray<PluginLiveSubagentInput> | undefined;
  now?: () => number;
}

/**
 * 面向扩展插件的标准遥测只读聚合服务：
 * 100% 复用 Gateway 既有会话、账本、定价与配额服务，严格剥离宿主机绝对路径、邮箱与凭据。
 */
export class PluginTelemetryService {
  readonly local: LocalLive;
  readonly requests: LlmRequestTelemetryStore;
  readonly turns: LlmSessionTelemetry;
  readonly tracker: PluginLiveTpsTracker;

  getRecentRequests(query: Record<string, unknown> = {}) {
    return this.requests.getRecentRequests(query);
  }

  private readonly now: () => number;

  constructor(private readonly deps: PluginTelemetryServiceOptions) {
    this.requests = new LlmRequestTelemetryStore(sanitizeTelemetryShortText, deps.getPricingCatalog);
    this.turns = new LlmSessionTelemetry(this.requests, session => {
      const providers = new Map(deps.getProviders().map(p => [p.id,p]));
      const config = providers.get(session.providerConfigId ?? "");
      const meta = this.resolveProviderMeta(session, providers);
      const location = this.requestLocation(session);
      const snap = deps.getTokenUsage(session.id);
      const engine = session.provider ?? "codex";
      const label = deps.resolveAccountLabel?.(session);
      const accountLabel = label && label !== "default" ? safeSlot(scrubAccountLabel(label)) : undefined;
      return { ...meta, ...location, model: this.resolveSessionModel(session,config) ?? "unknown",
        operation: location.sourceType === "draft" ? "draft" : "turn",
        reasoningEffort: session.reasoningEffort,
        runtimeEngine: engine === "claude-code" ? "claude" : engine === "deveco-code" || engine === "deepseek-harness" ? "acp" : engine,
        accountLabel: accountLabel ?? (engine === "codex" ? "Codex 默认账号"
          : engine === "antigravity" ? "Antigravity 默认账号" : undefined),
        pricingMode: config?.apiKey || config?.type === "openai-compatible" ? "api"
          : ["codex","antigravity","claude-code"].includes(engine) ? "subscription" : "unknown",
        contextUsedTokens: snap?.lastEventTokens || snap?.lastTokens, contextWindowTokens: snap?.modelContextWindow };
    }, deps.getTokenUsage, deps.resolveAntigravityHomeDir);
    this.tracker = deps.tracker ?? new PluginLiveTpsTracker({
      getBaselineOutputTokens: (sessionId) => {
        const snap = deps.getTokenUsage(sessionId);
        if (!snap) return undefined;
        return snap.totalOutputTokens + snap.totalReasoningOutputTokens;
      },
      getSessionTokenUsage: (sessionId) => deps.getTokenUsage(sessionId),
    });
    this.now = deps.now ?? Date.now;
    this.local = new LocalLive(deps.listSessions, this.requests, this.tracker,
      deps.localHistoryDirectory ? new LocalCliHistoryIndexer(deps.localHistoryDirectory, deps.onLocalHistoryChanged) : undefined);
    this.local.setEnabled(!/^(false|0|off)$/i.test(process.env.GATEWAY_LOCAL_CLI_TELEMETRY?.trim() ?? ""));
  }

  private resolveProviderMeta(session: RemoteSession, providersById: Map<string, StoredProviderConfig>): {
    provider: string;
    providerName: string;
  } {
    const bound = session.providerConfigId ? providersById.get(session.providerConfigId) : undefined;
    const providerType = bound?.type ?? session.provider ?? "codex";
    const resolvedName = resolveUsageProviderDisplay({
      providerConfigId: session.providerConfigId,
      providerType,
      storedDisplayName: bound?.displayName ?? session.providerDisplayName,
      providerById: providersById,
    });
    return {
      provider: providerType,
      providerName: resolvedName || usageProviderTypeLabel(providerType),
    };
  }

  requestLocation(session: RemoteSession): Pick<LlmRequestInput,
    "sourceType" | "sourceLabel" | "locationDetail" | "workspaceName" | "actorName" | "jumpTarget"> {
    const attr = this.deps.resolveSessionAttributions?.([session]).get(session.id);
    const sourceType = session.internalOrigin === "ai-draft" ? "draft" : classifyTelemetrySource(session).sourceType;
    const workspaceName = safeSlot(workspaceBase(session.workspacePath));
    const title = sourceType === "draft" ? "AI 草稿"
      : safeSlot(sanitizeTelemetryTitle(controlledTitle(session),sourceType)) || DEFAULT_TITLES_BY_SOURCE[sourceType];
    const actorName = safeSlot(attr?.botName);
    const group = safeSlot(attr?.groupName);
    const sourceLabel = sourceType === "botgroup" ? group || "协作群"
      : sourceType === "taskbot" ? actorName || "智能体"
      : sourceType === "schedule" ? safeSlot(attr?.scheduleName || (session.scheduleId && this.deps.resolveScheduleName?.(session.scheduleId))) || title
      : title;
    const parts = sourceType === "botgroup" ? [sourceLabel,actorName,workspaceName]
      : sourceType === "taskbot" ? [sourceLabel,title,workspaceName]
      : sourceType === "schedule" ? [sourceLabel,workspaceName]
      : [workspaceName,sourceType === "draft" ? "草稿生成" : title];
    return { sourceType, sourceLabel, actorName, workspaceName,
      locationDetail: [...new Set(parts.filter(Boolean))].join(" · "),
      jumpTarget: attr?.groupId ? { kind:"botgroup", id:attr.groupId }
        : attr?.botId ? { kind:"taskbot", id:attr.botId }
        : !session.internalOrigin ? { kind:"session", id:session.id } : undefined };
  }

  private resolveSessionModel(session: RemoteSession, config?: StoredProviderConfig): string | undefined {
    return session.modelOverride?.trim() || session.modelLabel?.trim() || config?.defaultModel?.trim() || undefined;
  }

  private computeSessionCostUsd(
    session: RemoteSession,
    snap: SessionTokenUsageSnapshot | undefined,
    pricingLookup: ReturnType<typeof createModelPricingLookup> | undefined,
  ): number {
    const modelName = this.resolveSessionModel(session);
    if (!snap || !pricingLookup || !modelName) return 0;
    const effective =
      Math.max(0, snap.totalInputTokens - snap.totalCachedInputTokens)
      + Math.round(snap.totalCachedInputTokens * 0.1)
      + snap.totalOutputTokens;
    const result = calculateTokenCost(
      {
        rawTokens: snap.totalTokens,
        effectiveTokens: effective,
        inputTokens: snap.totalInputTokens,
        cachedInputTokens: snap.totalCachedInputTokens,
        outputTokens: snap.totalOutputTokens,
      },
      pricingLookup(modelName),
      3,
    );
    return roundCost(result.costUsd);
  }

  /** 预热归属缓存（供异步 RPC 入口调用，命中缓存时 0ms；不阻塞同步 getLive()）。 */
  async prepareAttributions(): Promise<void> {
    if (this.deps.prepareAttributions) {
      await this.deps.prepareAttributions();
    }
  }

  /** 对外透出的归属文本统一去控制符、路径与邮箱并按上限截断。 */
  private sanitizeAttributionText(raw?: string, maxLen = 64): string | undefined {
    const clean = sanitizeTelemetryShortText(raw, maxLen);
    return clean || undefined;
  }

  private sanitizeAttributionId(raw?: string): string | undefined {
    const trimmed = raw?.trim();
    if (!trimmed || trimmed.length > 128) return undefined;
    if (/[\u0000-\u001f\u007f/\\]/.test(trimmed)) return undefined;
    return trimmed;
  }

  /** O(1) 读取并严格脱敏当前会话活跃子智能体（最多 8 条）。 */
  private buildSanitizedSubagents(
    session: RemoteSession,
    nowMs: number,
  ): PluginLiveSubagentTelemetry[] | undefined {
    const rawList = this.deps.getSessionSubagents?.(session.id);
    if (!rawList || rawList.length === 0) return undefined;

    const sanitized: PluginLiveSubagentTelemetry[] = [];
    for (const item of rawList) {
      if (!ACTIVE_SUBAGENT_STATUSES.has(item.status)) continue;
      const id = this.sanitizeAttributionId(item.id);
      if (!id) continue;
      const name = sanitizeTelemetryShortText(item.name, 64) || "子智能体";
      const role = sanitizeTelemetryShortText(item.role, 32) || undefined;
      const status = sanitizeTelemetryShortText(item.status, 24) || "running";
      const model = sanitizeTelemetryShortText(item.model, 64) || undefined;
      const updatedAt = sanitizeTelemetryShortText(item.updatedAt, 40) || new Date(nowMs).toISOString();
      sanitized.push({
        id: session.internalOrigin === "botgroup" ? groupTelemetryId(item.id, true) : id,
        name,
        ...(role ? { role } : {}),
        status,
        ...(model ? { model } : {}),
        updatedAt,
      });
      if (sanitized.length >= LIVE_SUBAGENTS_MAX_ITEMS) break;
    }
    return sanitized.length > 0 ? sanitized : undefined;
  }

  /** 生成供 `sessions.list` 扩展字段与 `telemetry.getLive` 共用的脱敏会话条目。 */
  buildSanitizedSessionInfo(session: RemoteSession, nowMs = this.now()): PluginLiveSessionTelemetry {
    const providersById = new Map(this.deps.getProviders().map((p) => [p.id, p]));
    const pricingCatalog = this.deps.getPricingCatalog?.();
    const pricingLookup = pricingCatalog ? createModelPricingLookup(pricingCatalog) : undefined;
    const snap = this.deps.getTokenUsage(session.id);
    const rawTps = this.tracker.computeSessionMetrics(session.id, nowMs);
    const tps = isRunningStatus(session.status)
      ? rawTps
      : { ...rawTps, currentTps: 0, liveInTps: 0 };
    const attribution = this.deps.resolveSessionAttributions?.([session]).get(session.id);
    const subagents = this.buildSanitizedSubagents(session, nowMs);
    return this.formatSanitizedSessionInfo(session, {
      nowMs,
      providersById,
      pricingLookup,
      snap,
      tps,
      attribution,
      subagents,
    });
  }

  private formatSanitizedSessionInfo(
    session: RemoteSession,
    ctx: {
      nowMs: number;
      providersById: Map<string, StoredProviderConfig>;
      pricingLookup: ReturnType<typeof createModelPricingLookup> | undefined;
      snap: SessionTokenUsageSnapshot | undefined;
      tps: {
        currentTps: number;
        liveInTps: number;
        avgTps: number;
        peakTps: number;
        lastTurnSpeedTps: number;
        sparkline: number[];
        outSeries: number[];
        inSeries: number[];
      };
      costUsd?: number;
      attribution?: PluginSessionAttribution;
      subagents?: PluginLiveSubagentTelemetry[];
    },
  ): PluginLiveSessionTelemetry {
    const { sourceType } = classifyTelemetrySource(session);

    const botId = this.sanitizeAttributionId(ctx.attribution?.botId);
    const botName = this.sanitizeAttributionText(ctx.attribution?.botName, 64);
    const groupId = this.sanitizeAttributionId(ctx.attribution?.groupId);
    const groupName = this.sanitizeAttributionText(ctx.attribution?.groupName, 64);
    let title: string;
    let sourceLabel: string;
    if (sourceType === "botgroup") {
      const fallback = ctx.attribution ? undefined : controlledGroupNames(session);
      const group = groupName || this.sanitizeAttributionText(fallback?.group);
      const bot = botName || this.sanitizeAttributionText(fallback?.bot);
      const names = [group, bot].filter(Boolean).join(" · ");
      title = names ? "[群协作] " + names : "协作群会话";
      sourceLabel = groupName || "协作群";
    } else {
      title = sanitizeTelemetryTitle(session.displayName || session.title, sourceType);
      sourceLabel = resolveTelemetrySourceLabel(title, sourceType);
    }
    const botHandle = this.sanitizeAttributionText(ctx.attribution?.botHandle, 48);
    const { provider, providerName } = this.resolveProviderMeta(session, ctx.providersById);
    const modelName = this.resolveSessionModel(session,ctx.providersById.get(session.providerConfigId ?? ""));
    const costUsd = ctx.costUsd ?? this.computeSessionCostUsd(session, ctx.snap, ctx.pricingLookup);
    const persistedTurnSpeed = ctx.snap?.lastTurnSpeedTps && ctx.snap.lastTurnSpeedTps > 0
      ? roundTps(ctx.snap.lastTurnSpeedTps)
      : 0;
    const effectiveLastTurnSpeed = ctx.tps.lastTurnSpeedTps > 0
      ? ctx.tps.lastTurnSpeedTps
      : persistedTurnSpeed;
    // 内存 60s 窗口无实时样本时，用持久化最近一轮速度作为静态 avgTps 兜底，避免重启后或历史会话显示 "--"
    const effectiveAvgTps = ctx.tps.avgTps > 0 ? ctx.tps.avgTps : persistedTurnSpeed;

    return {
      id: publicSessionId(session),
      title,
      sourceType,
      sourceLabel,
      ...(botId ? { botId } : {}),
      ...(botName ? { botName } : {}),
      ...(groupId ? { groupId } : {}),
      ...(groupName ? { groupName } : {}),
      ...(botHandle ? { botHandle } : {}),
      status: session.status,
      provider,
      providerName,
      ...(modelName ? { model: modelName } : {}),
      workspaceName: sanitizeWorkspaceName(session.workspacePath),
      updatedAt: session.lastUpdatedAt || session.createdAt,
      currentTps: ctx.tps.currentTps,
      liveInTps: ctx.tps.liveInTps,
      avgTps: effectiveAvgTps,
      peakTps: ctx.tps.peakTps,
      ...(effectiveLastTurnSpeed > 0 ? { lastTurnSpeedTps: effectiveLastTurnSpeed } : {}),
      sparkline: ctx.tps.sparkline,
      outSeries: ctx.tps.outSeries,
      inSeries: ctx.tps.inSeries,
      ...(ctx.subagents && ctx.subagents.length > 0 ? { subagents: ctx.subagents } : {}),
      usage: {
        total: ctx.snap?.totalTokens ?? 0,
        input: ctx.snap?.totalInputTokens ?? 0,
        cachedInput: ctx.snap?.totalCachedInputTokens ?? 0,
        output: ctx.snap?.totalOutputTokens ?? 0,
        reasoning: ctx.snap?.totalReasoningOutputTokens ?? 0,
        ...(ctx.snap ? { lastTokens: ctx.snap.lastEventTokens || ctx.snap.lastTokens, contextWindow: ctx.snap.modelContextWindow } : {}),
        costUsd,
      },
    };
  }

  getLive(options: { limit?: number; sourceTypes?: PluginTelemetrySourceType[] } = {}): PluginLiveTelemetryResult {
    const nowMs = this.now();
    const limit = Math.max(1, Math.min(LIVE_MAX_LIMIT, Math.trunc(options.limit ?? LIVE_DEFAULT_LIMIT)));
    const sourceFilter = Array.isArray(options.sourceTypes)
      ? new Set(options.sourceTypes.filter((t): t is PluginTelemetrySourceType => VALID_TELEMETRY_SOURCE_TYPES.has(t)))
      : undefined;
    const hasSourceFilter = Boolean(sourceFilter && sourceFilter.size > 0);

    // 实时会话与最近事件共用可见范围，即使插件未指定来源也不能返回群过程。
    const allSessions = this.deps.listSessions().filter((s) => {
      if (s.hiddenAt) return false;
      const { sourceType, isHeartbeatNoise } = classifyTelemetrySource(s);
      if (isHeartbeatNoise) return false;
      if (hasSourceFilter && !sourceFilter!.has(sourceType)) return false;
      return true;
    });
    const providersById = new Map(this.deps.getProviders().map((p) => [p.id, p]));
    const pricingCatalog = this.deps.getPricingCatalog?.();
    const pricingLookup = pricingCatalog ? createModelPricingLookup(pricingCatalog) : undefined;

    // 活跃会话优先排序，其次按最近更新时间降序
    const sorted = allSessions.slice().sort((a, b) => {
      const aActive = isRunningStatus(a.status) ? 1 : 0;
      const bActive = isRunningStatus(b.status) ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      return Date.parse(b.lastUpdatedAt || b.createdAt) - Date.parse(a.lastUpdatedAt || a.createdAt);
    });

    const selected = sorted.slice(0, limit);
    const attributionsBySessionId = this.deps.resolveSessionAttributions?.(selected);
    const rows: PluginLiveSessionTelemetry[] = [];
    const allowedSessionIds = new Set(sorted.map(publicSessionId));

    let liveTps = 0;
    let peakTps = 0;
    let avgTpsSum = 0;
    let avgTpsCount = 0;
    let activeCostUsd = 0;
    const activeTokens = { total: 0, input: 0, cachedInput: 0, output: 0, reasoning: 0 };

    for (const s of sorted) {
      const snap = this.deps.getTokenUsage(s.id);
      const rawTps = this.tracker.computeSessionMetrics(s.id, nowMs);
      const running = isRunningStatus(s.status);
      const tps = running ? rawTps : { ...rawTps, currentTps: 0, liveInTps: 0 };
      const costUsd = this.computeSessionCostUsd(s, snap, pricingLookup);

      if (tps.peakTps > peakTps) peakTps = tps.peakTps;
      if (running) {
        liveTps += tps.currentTps;
        const persistedTps = snap?.lastTurnSpeedTps && snap.lastTurnSpeedTps > 0
          ? roundTps(snap.lastTurnSpeedTps)
          : 0;
        const effectiveAvgTps = tps.avgTps > 0 ? tps.avgTps : persistedTps;
        if (effectiveAvgTps > 0) {
          avgTpsSum += effectiveAvgTps;
          avgTpsCount += 1;
        }
        activeCostUsd += costUsd;
        activeTokens.total += snap?.totalTokens ?? 0;
        activeTokens.input += snap?.totalInputTokens ?? 0;
        activeTokens.cachedInput += snap?.totalCachedInputTokens ?? 0;
        activeTokens.output += snap?.totalOutputTokens ?? 0;
        activeTokens.reasoning += snap?.totalReasoningOutputTokens ?? 0;
      }

      if (rows.length < selected.length) {
        rows.push(
          this.formatSanitizedSessionInfo(s, {
            nowMs,
            providersById,
            pricingLookup,
            snap,
            tps,
            costUsd,
            attribution: attributionsBySessionId?.get(s.id),
            subagents: this.buildSanitizedSubagents(s, nowMs),
          }),
        );
      }
    }

    if (!hasSourceFilter || sourceFilter!.has("local")) {
      const local = this.local.live(nowMs);
      for (const row of local) {
        allowedSessionIds.add(row.id);
        rows.push(row);
        peakTps = Math.max(peakTps, row.peakTps);
        if (row.status !== "running") continue;
        liveTps += row.currentTps;
        if (row.avgTps > 0) { avgTpsSum += row.avgTps; avgTpsCount++; }
        activeCostUsd += row.usage.costUsd;
        for (const key of ["input", "cachedInput", "output", "reasoning", "total"] as const) {
          activeTokens[key] += row.usage[key];
        }
      }
      if (local.length) {
        rows.sort((a, b) => Number(isRunningStatus(b.status)) - Number(isRunningStatus(a.status))
          || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
        rows.splice(limit);
      }
    }

    const recentEvents = this.tracker.getRecentEvents(200).filter(e => allowedSessionIds.has(e.sessionId)).slice(-50);

    return {
      generatedAt: new Date(nowMs).toISOString(),
      liveTps: roundTps(liveTps),
      peakTps: roundTps(peakTps),
      avgTps: avgTpsCount > 0 ? roundTps(avgTpsSum / avgTpsCount) : 0,
      activeCostUsd: roundCost(activeCostUsd),
      activeTokens,
      sessions: rows,
      recentEvents,
    };
  }

  /**
   * 按与主榜单一致的周期口径聚合 Bot 维度消耗榜；
   * 若当前周期无任何 Bot 归属会话，返回空数组以配合前端渐进隐藏 Bot 筛选/维度。
   */
  private buildBotRankings(ctx: {
    period: ConsoleUsagePeriod;
    now: Date;
    rawSessions: RemoteSession[];
    usageLedgerSnapshot: UsageLedgerSnapshot;
    tokenUsageSnapshot: { version: 1; sessions: Record<string, SessionTokenUsageSnapshot>; updatedAt?: string };
    pricingLookup: ReturnType<typeof createModelPricingLookup> | undefined;
  }): PluginTelemetryBotRankingRow[] {
    if (!this.deps.resolveSessionAttributions) {
      return [];
    }

    const ledgerSessions = ctx.usageLedgerSnapshot.sessions ?? {};
    const sessionById = new Map(ctx.rawSessions.map((s) => [s.id, s]));
    const periodAgg = aggregateDetailedPeriod(ctx.usageLedgerSnapshot, ctx.period, ctx.now);

    const candidates: Array<{
      sessionId: string;
      session: RemoteSession | undefined;
      rawTokens: number;
      effectiveTokens: number;
      inputTokens: number;
      cachedInputTokens: number;
      outputTokens: number;
    }> = [];

    if (periodAgg.hasDetailedBuckets) {
      for (const [sessionId, stats] of periodAgg.perSession) {
        candidates.push({
          sessionId,
          session: sessionById.get(sessionId),
          rawTokens: stats.rawTokens,
          effectiveTokens: stats.effectiveTokens,
          inputTokens: stats.inputTokens,
          cachedInputTokens: stats.cachedInputTokens,
          outputTokens: stats.outputTokens,
        });
      }
    } else {
      for (const s of ctx.rawSessions) {
        const row = buildSessionUsageRow(s, ledgerSessions[s.id], ctx.tokenUsageSnapshot.sessions?.[s.id]);
        if (row.rawTokens <= 0 && row.effectiveTokens <= 0) continue;
        candidates.push({
          sessionId: s.id,
          session: s,
          rawTokens: row.rawTokens,
          effectiveTokens: row.effectiveTokens,
          inputTokens: row.token?.totalInputTokens ?? 0,
          cachedInputTokens: row.token?.totalCachedInputTokens ?? 0,
          outputTokens: row.token?.totalOutputTokens ?? 0,
        });
      }
    }

    if (candidates.length === 0) {
      return [];
    }

    // 对仅存在于历史账本分桶的已删除会话补充最小占位对象，以便持久化 Bot 索引仍可归属
    const sessionsToResolve: RemoteSession[] = [...ctx.rawSessions];
    for (const item of candidates) {
      if (item.session) continue;
      if (isLightweightLedgerSession(item.sessionId, ledgerSessions[item.sessionId]?.meta)) continue;
      sessionsToResolve.push({ id: item.sessionId } as RemoteSession);
    }
    const attributions = this.deps.resolveSessionAttributions(sessionsToResolve);

    interface BotRankingAccumulator {
      id: string;
      label: string;
      sublabel: string;
      count: number;
      rawTokens: number;
      effectiveTokens: number;
      outputTokens: number;
      inputTokens: number;
      cachedInputTokens: number;
      estimatedCostUsd: number;
      botId?: string;
      botName?: string;
      botHandle?: string;
      isManual?: boolean;
    }

    const botBuckets = new Map<string, BotRankingAccumulator>();
    const manualBucket: BotRankingAccumulator = {
      id: "__manual__",
      label: "手动会话",
      sublabel: "普通会话",
      count: 0,
      rawTokens: 0,
      effectiveTokens: 0,
      outputTokens: 0,
      inputTokens: 0,
      cachedInputTokens: 0,
      estimatedCostUsd: 0,
      isManual: true,
    };
    let hasAttributedBot = false;

    const addStats = (acc: BotRankingAccumulator, item: typeof candidates[number], isLightweight: boolean, costUsd: number) => {
      acc.count += 1;
      acc.rawTokens += item.rawTokens;
      acc.effectiveTokens += item.effectiveTokens;
      acc.outputTokens += item.outputTokens;
      if (!isLightweight && item.inputTokens > 0) {
        acc.inputTokens += item.inputTokens;
        acc.cachedInputTokens += Math.min(item.inputTokens, item.cachedInputTokens);
      }
      acc.estimatedCostUsd += costUsd;
    };

    for (const item of candidates) {
      const isLightweight = isLightweightLedgerSession(item.sessionId, ledgerSessions[item.sessionId]?.meta);
      const rawAttr = attributions.get(item.sessionId);
      const botId = this.sanitizeAttributionId(rawAttr?.botId);
      const botName = this.sanitizeAttributionText(rawAttr?.botName, 64);
      const botHandle = this.sanitizeAttributionText(rawAttr?.botHandle, 48);
      const groupName = this.sanitizeAttributionText(rawAttr?.groupName, 64);

      let costUsd = 0;
      if (ctx.pricingLookup) {
        const modelId = item.session?.modelOverride?.trim();
        const modelName = item.session?.modelLabel?.trim() || modelId;
        const knownModel = modelName && modelName !== UNRECORDED_USAGE_MODEL ? modelName : undefined;
        const pricing = knownModel ? ctx.pricingLookup(modelId) ?? ctx.pricingLookup(knownModel) : undefined;
        costUsd = calculateTokenCost(
          {
            rawTokens: item.rawTokens,
            effectiveTokens: item.effectiveTokens,
            inputTokens: item.inputTokens,
            cachedInputTokens: item.cachedInputTokens,
            outputTokens: item.outputTokens,
          },
          pricing,
          DEFAULT_COST_PER_MILLION_TOKENS,
        ).costUsd;
      }

      if (botId || botName) {
        hasAttributedBot = true;
        const key = botId ? `bot:${botId}` : `name:${botName}`;
        const rowId = botId || `name:${botName}`;
        const label = botName || botId!;
        const sublabel = botHandle ? `@${botHandle}` : groupName || "智能体";
        let bucket = botBuckets.get(key);
        if (!bucket) {
          bucket = {
            id: rowId,
            label,
            sublabel,
            count: 0,
            rawTokens: 0,
            effectiveTokens: 0,
            outputTokens: 0,
            inputTokens: 0,
            cachedInputTokens: 0,
            estimatedCostUsd: 0,
            ...(botId ? { botId } : {}),
            ...(botName ? { botName } : {}),
            ...(botHandle ? { botHandle } : {}),
          };
          botBuckets.set(key, bucket);
        } else {
          if (!bucket.botHandle && botHandle) {
            bucket.botHandle = botHandle;
            bucket.sublabel = `@${botHandle}`;
          } else if (bucket.sublabel === "智能体" && groupName) {
            bucket.sublabel = groupName;
          }
        }
        addStats(bucket, item, isLightweight, costUsd);
        continue;
      }

      // 未归属到 Bot 的轻量系统调度与已删除历史会话不计入「手动会话」
      if (isLightweight || !item.session) {
        continue;
      }
      addStats(manualBucket, item, false, costUsd);
    }

    if (!hasAttributedBot) {
      return [];
    }

    const combined = [...botBuckets.values()];
    if (manualBucket.count > 0) {
      combined.push(manualBucket);
    }

    return combined
      .sort((left, right) => (
        right.rawTokens - left.rawTokens
        || right.effectiveTokens - left.effectiveTokens
        || right.count - left.count
        || left.label.localeCompare(right.label, "zh-CN")
      ))
      .slice(0, BOT_RANKINGS_MAX_ROWS)
      .map((acc) => {
        const cacheHitRate = computeRankingCacheHitRate(acc.inputTokens, acc.cachedInputTokens);
        return {
          id: acc.id,
          label: acc.label,
          sublabel: acc.sublabel,
          count: acc.count,
          rawTokens: acc.rawTokens,
          effectiveTokens: acc.effectiveTokens,
          outputTokens: acc.outputTokens,
          ...(cacheHitRate !== undefined ? { cacheHitRate } : {}),
          ...(ctx.pricingLookup ? { estimatedCostUsd: roundCost(acc.estimatedCostUsd) } : {}),
          ...(acc.botId ? { botId: acc.botId } : {}),
          ...(acc.botName ? { botName: acc.botName } : {}),
          ...(acc.botHandle ? { botHandle: acc.botHandle } : {}),
          ...(acc.isManual ? { isManual: true } : {}),
        };
      });
  }

  getSummary(options: { period?: ConsoleUsagePeriod | string } = {}): PluginTelemetrySummaryResult {
    const period = parsePeriod(options.period);
    const now = new Date(this.now());
    const rawSessions = this.deps.listSessions();
    const sanitizedSessions = rawSessions.map((s) => ({
      ...s,
      workspacePath: sanitizeWorkspaceName(s.workspacePath),
    }));
    const usageLedgerSnapshot = this.deps.getUsageLedgerSnapshot();
    const tokenUsageSnapshot = this.deps.getTokenUsageSnapshot();
    const pricingCatalog = this.deps.getPricingCatalog?.();
    const pricingLookup = pricingCatalog ? createModelPricingLookup(pricingCatalog) : undefined;
    const analytics = buildConsoleUsageAnalytics({
      now,
      period,
      sessions: sanitizedSessions,
      providers: this.deps.getProviders(),
      usageLedgerSnapshot,
      tokenUsageSnapshot,
      usageHistorySupplement: this.deps.getUsageHistorySupplement(),
      localHistory: this.local.history?.snapshot,
      pricingCatalog,
    });
    const botRankings = this.buildBotRankings({
      period,
      now,
      rawSessions,
      usageLedgerSnapshot,
      tokenUsageSnapshot,
      pricingLookup,
    });

    // 脱敏处理：剥离榜单与上下文压力中的宿主机绝对路径，仅保留目录 basename
    const sanitizeRankingRow = (row: ConsoleUsageAnalytics["rankings"]["workspaces"][number]) => ({
      ...row,
      id: sanitizeWorkspaceName(row.id) || row.id,
      label: sanitizeWorkspaceName(row.label) || row.label,
      sublabel: row.sublabel && /[\\/]/.test(row.sublabel)
        ? sanitizeWorkspaceName(row.sublabel) || row.sublabel
        : row.sublabel,
    });

    return {
      ...analytics,
      rankings: {
        ...analytics.rankings,
        workspaces: analytics.rankings.workspaces.map(sanitizeRankingRow),
        sessions: analytics.rankings.sessions.map((row) => ({
          ...row,
          sublabel: row.sublabel && /[\\/]/.test(row.sublabel)
            ? sanitizeWorkspaceName(row.sublabel) || row.sublabel
            : row.sublabel,
        })),
        bots: botRankings,
      },
      contextPressure: analytics.contextPressure.map((row) => ({
        ...row,
        workspacePath: sanitizeWorkspaceName(row.workspacePath),
      })),
    };
  }

  async getQuotas(options: { refresh?: boolean } = {}): Promise<{
    fetchedAt: string;
    items: PluginTelemetryQuotaItem[];
  }> {
    if (!this.deps.usageService || !this.deps.antigravityInstaller) {
      return {
        fetchedAt: new Date(this.now()).toISOString(),
        items: [],
      };
    }

    const summary = await buildProviderQuotaSummary(
      {
        getProviders: this.deps.getProviders,
        usageService: this.deps.usageService,
        antigravityInstaller: this.deps.antigravityInstaller,
        antigravityAccountService: this.deps.antigravityAccountService,
        getAntigravityAccountInfo: this.deps.getAntigravityAccountInfo,
      },
      options.refresh === true,
    );

    const items: PluginTelemetryQuotaItem[] = summary.items.map((entry) => {
      const safeLabel = scrubAccountLabel(entry.accountLabel);
      const base: PluginTelemetryQuotaItem = {
        providerId: entry.providerId,
        providerName: entry.providerName,
        providerType: entry.providerType,
        kind: entry.kind,
        ...(safeLabel ? { accountLabel: safeLabel } : {}),
        ...(entry.isActive !== undefined ? { isActive: entry.isActive } : {}),
        ...(entry.loggedIn !== undefined ? { loggedIn: entry.loggedIn } : {}),
        ...(entry.checkedAt ? { checkedAt: entry.checkedAt } : {}),
        ...(entry.stale !== undefined ? { stale: entry.stale } : {}),
        ...(entry.refreshing !== undefined ? { refreshing: entry.refreshing } : {}),
        ...(entry.error ? { error: entry.error } : {}),
      };

      if (entry.snapshot?.kind === "rate-limits") {
        base.windows = entry.snapshot.windows.map((w) => ({
          id: w.id,
          ...(w.name ? { name: w.name } : {}),
          period: w.period,
          usedPercent: w.usedPercent,
          ...(w.windowDurationMins !== undefined ? { windowDurationMins: w.windowDurationMins } : {}),
          ...(w.resetsAt !== undefined ? { resetsAt: w.resetsAt } : {}),
        }));
      } else if (entry.snapshot?.kind === "balance") {
        base.balance = {
          ...(entry.snapshot.unit ? { unit: entry.snapshot.unit } : {}),
          ...(entry.snapshot.unitSymbol ? { unitSymbol: entry.snapshot.unitSymbol } : {}),
          ...(entry.snapshot.unlimited !== undefined ? { unlimited: entry.snapshot.unlimited } : {}),
          ...(entry.snapshot.limit !== undefined ? { limit: entry.snapshot.limit } : {}),
          ...(entry.snapshot.used !== undefined ? { used: entry.snapshot.used } : {}),
          ...(entry.snapshot.remaining !== undefined ? { remaining: entry.snapshot.remaining } : {}),
          ...(entry.snapshot.expiresAt !== undefined ? { expiresAt: entry.snapshot.expiresAt } : {}),
        };
      }

      if (entry.antigravity) {
        const agLabel = scrubAccountLabel(entry.antigravity.accountLabel);
        base.antigravity = {
          installed: entry.antigravity.installed,
          ...(entry.antigravity.version ? { version: entry.antigravity.version } : {}),
          ...(agLabel ? { accountLabel: agLabel } : {}),
          ...(entry.antigravity.tierName ? { tierName: entry.antigravity.tierName } : {}),
          ...(entry.antigravity.isActive !== undefined ? { isActive: entry.antigravity.isActive } : {}),
          ...(entry.antigravity.loggedIn !== undefined ? { loggedIn: entry.antigravity.loggedIn } : {}),
          ...(entry.antigravity.checkedAt ? { checkedAt: entry.antigravity.checkedAt } : {}),
          ...(entry.antigravity.stale !== undefined ? { stale: entry.antigravity.stale } : {}),
          ...(entry.antigravity.refreshing !== undefined ? { refreshing: entry.antigravity.refreshing } : {}),
          ...(entry.antigravity.groups ? { groups: entry.antigravity.groups } : {}),
          ...(entry.antigravity.note ? { note: entry.antigravity.note } : {}),
        };
      }
      return base;
    });

    return {
      fetchedAt: summary.fetchedAt,
      items,
    };
  }
}
