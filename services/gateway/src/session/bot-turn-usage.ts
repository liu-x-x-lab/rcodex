import { resolveSessionModelReasoning } from "../model-reasoning-policy.js";
import type { SessionProvider } from "../session.js";
import type { SessionTimelineEntry } from "../session-history.js";
import { SessionTokenUsageStore } from "../session-token-usage.js";

/** 单轮模型调用的增量 Token 用量与生成速度快照（智能体与协作群共用）。 */
export interface BotTurnUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  totalTokens: number;
  durationMs?: number;
  tokensPerSecond?: number;
}

function normalizeEffortToken(raw?: string | null): string | undefined {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed || trimmed.toLowerCase() === "default") return undefined;
  return trimmed;
}

/**
 * 解析成员发言或实时视图下真正生效的推理强度档位：
 * 优先级：底层会话实际生效档位 -> 成员显式配置 -> 模型策略 defaultEffort（严禁输出模糊 "default"）。
 */
export function resolveBotEffectiveReasoningEffort(input: {
  sessionEffort?: string | null;
  botEffort?: string | null;
  provider?: SessionProvider;
  model?: string | null;
  providerConfigId?: string;
}): string | undefined {
  const fromSession = normalizeEffortToken(input.sessionEffort);
  if (fromSession) return fromSession;
  const fromBot = normalizeEffortToken(input.botEffort);
  if (fromBot) return fromBot;
  const capability = resolveSessionModelReasoning(
    input.provider,
    input.model ?? undefined,
    input.providerConfigId,
  );
  if (capability && capability.efforts.length > 0) {
    return normalizeEffortToken(capability.defaultEffort);
  }
  return undefined;
}

/** 判断时间线条目是否为 `thread/tokenUsage/updated` 实时用量事件。 */
export function isTokenUsageTimelineEntry(entry: SessionTimelineEntry | undefined): boolean {
  const msg = entry?.message as unknown as Record<string, unknown> | undefined;
  if (!msg || msg.type !== "session-output") return false;
  const payload = msg.payload as Record<string, unknown> | undefined;
  return payload?.eventType === "thread/tokenUsage/updated";
}

function readLatestTurnSpeed(
  entries: SessionTimelineEntry[],
): { tokensPerSecond?: number; generationMs?: number } {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const msg = entries[i]?.message as unknown as Record<string, unknown> | undefined;
    const payload = msg?.payload as Record<string, unknown> | undefined;
    if (payload?.eventType !== "thread/tokenUsage/updated") continue;
    const jp = payload.jsonPayload as Record<string, unknown> | undefined;
    const tokenUsage = jp?.tokenUsage as Record<string, unknown> | undefined;
    const turnSpeed = tokenUsage?.turnSpeed as Record<string, unknown> | undefined;
    if (!turnSpeed || typeof turnSpeed !== "object") continue;
    const tps =
      typeof turnSpeed.tokensPerSecond === "number"
      && Number.isFinite(turnSpeed.tokensPerSecond)
      && turnSpeed.tokensPerSecond > 0
        ? Math.round(turnSpeed.tokensPerSecond * 10) / 10
        : undefined;
    const genMs =
      typeof turnSpeed.generationMs === "number"
      && Number.isFinite(turnSpeed.generationMs)
      && turnSpeed.generationMs > 0
        ? Math.round(turnSpeed.generationMs)
        : undefined;
    if (tps || genMs) {
      return { ...(tps ? { tokensPerSecond: tps } : {}), ...(genMs ? { generationMs: genMs } : {}) };
    }
  }
  return {};
}

/**
 * 复用 SessionTokenUsageStore 从本轮增量事件提取单轮 token 用量与 tok/s：
 * - 复用会话时用 priorEvents 建基线再喂入本轮增量，严禁把整段会话累计总量误记为单轮；
 * - 若因历史滑窗截断导致 priorEvents 中无基线事件，强制回退 last* 单轮字段，绝不读 total* 累计值。
 */
export function extractBotTurnUsage(input: {
  sessionId: string;
  reusedSession: boolean;
  priorEvents: SessionTimelineEntry[];
  turnEvents: SessionTimelineEntry[];
  capturedUsageEvents?: SessionTimelineEntry[];
  turnDurationMs: number;
}): BotTurnUsage | undefined {
  const fromTurn = input.turnEvents.filter(isTokenUsageTimelineEntry);
  const fromCaptured = (input.capturedUsageEvents ?? []).filter(isTokenUsageTimelineEntry);
  const usageEntries = fromCaptured.length >= fromTurn.length && fromCaptured.length > 0
    ? fromCaptured
    : fromTurn;
  if (usageEntries.length === 0) return undefined;

  const store = new SessionTokenUsageStore();
  if (input.reusedSession && input.priorEvents.length > 0) {
    for (const entry of input.priorEvents) {
      if (isTokenUsageTimelineEntry(entry)) {
        store.recordTimelineEntry(entry);
      }
    }
  }
  const beforeSnap = input.reusedSession ? store.getSession(input.sessionId) : undefined;
  for (const entry of usageEntries) {
    store.recordTimelineEntry(entry);
  }
  const afterSnap = store.getSession(input.sessionId);
  if (!afterSnap) return undefined;

  let inputTokens = 0;
  let outputTokens = 0;
  let cachedInputTokens = 0;
  let totalTokens = 0;

  if (input.reusedSession && beforeSnap) {
    const deltaTotal = afterSnap.totalTokens - beforeSnap.totalTokens;
    if (deltaTotal > 0) {
      inputTokens = Math.max(0, afterSnap.totalInputTokens - beforeSnap.totalInputTokens);
      outputTokens = Math.max(0, afterSnap.totalOutputTokens - beforeSnap.totalOutputTokens);
      cachedInputTokens = Math.max(0, afterSnap.totalCachedInputTokens - beforeSnap.totalCachedInputTokens);
      totalTokens = deltaTotal;
    } else {
      inputTokens = afterSnap.lastInputTokens;
      outputTokens = afterSnap.lastOutputTokens;
      cachedInputTokens = afterSnap.lastCachedInputTokens;
      totalTokens = afterSnap.lastTokens;
    }
  } else if (input.reusedSession && !beforeSnap) {
    inputTokens = afterSnap.lastInputTokens;
    outputTokens = afterSnap.lastOutputTokens;
    cachedInputTokens = afterSnap.lastCachedInputTokens;
    totalTokens = afterSnap.lastTokens;
  } else {
    inputTokens = afterSnap.totalTokens > 0 ? afterSnap.totalInputTokens : afterSnap.lastInputTokens;
    outputTokens = afterSnap.totalTokens > 0 ? afterSnap.totalOutputTokens : afterSnap.lastOutputTokens;
    cachedInputTokens = afterSnap.totalTokens > 0 ? afterSnap.totalCachedInputTokens : afterSnap.lastCachedInputTokens;
    totalTokens = afterSnap.totalTokens > 0 ? afterSnap.totalTokens : afterSnap.lastTokens;
  }

  if (totalTokens <= 0 && inputTokens <= 0 && outputTokens <= 0) {
    return undefined;
  }

  const speed = readLatestTurnSpeed(usageEntries);
  const effectiveDurationMs =
    speed.generationMs ?? (input.turnDurationMs > 0 ? Math.round(input.turnDurationMs) : undefined);
  const tokensPerSecond = speed.tokensPerSecond
    ?? (outputTokens > 0 && effectiveDurationMs && effectiveDurationMs > 0
      ? Math.round((outputTokens / (effectiveDurationMs / 1000)) * 10) / 10
      : undefined);

  return {
    inputTokens,
    outputTokens,
    ...(cachedInputTokens > 0 ? { cachedInputTokens } : {}),
    totalTokens,
    ...(effectiveDurationMs && effectiveDurationMs > 0 ? { durationMs: effectiveDurationMs } : {}),
    ...(tokensPerSecond && tokensPerSecond > 0 ? { tokensPerSecond } : {}),
  };
}
