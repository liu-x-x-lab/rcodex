import type { SessionOutputPayload } from "./protocol.js";

const MAX_TRACKED_SESSIONS = 256;
const MAX_ACTIVE_NON_LLM_KEYS = 128;
const MIN_GENERATION_MS = 50;

export interface TurnSpeedMetrics {
  tokensPerSecond: number;
  outputTokens: number;
  /** 参与 tok/s 计算的有效模型耗时（毫秒）。 */
  generationMs: number;
  /** 整轮端到端总耗时（毫秒）。 */
  totalMs?: number;
  /** 本轮已扣除的工具执行与人工审批/输入等待耗时（毫秒）。 */
  nonLlmMs?: number;
  /** 首字延迟（毫秒，从 turn/started 到首个流式输出 delta）。 */
  ttftMs?: number;
  toolCallCount?: number;
}

interface SessionTurnSpeedState {
  turnId: string;
  startedAtMs?: number;
  completedAtMs?: number;
  firstOutputAtMs?: number;
  lastOutputAtMs?: number;
  agentDeltaCount: number;
  reasoningDeltaCount: number;
  hadToolCall: boolean;
  toolCallCount: number;
  /** 正在执行的工具与人工等待集合（用区间并集扣除，并行工具和嵌套审批不会重复扣除）。 */
  activeNonLlmKeys: Set<string>;
  nonLlmPauseStartMs?: number;
  accumulatedNonLlmMs: number;
  /** 兼容累计模式（如 Codex app-server total）做轮次差值计算。 */
  prevTotalOutputTokens: number;
  turnStartTotalOutputTokens: number;
  prevTotalReasoningTokens: number;
  turnStartTotalReasoningTokens: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readPositiveInt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.trunc(value);
  }
  return 0;
}

function readTurnId(jsonPayload: Record<string, unknown> | undefined): string {
  if (!jsonPayload) return "";
  if (typeof jsonPayload.turnId === "string" && jsonPayload.turnId.trim()) {
    return jsonPayload.turnId.trim();
  }
  if (isRecord(jsonPayload.turn) && typeof jsonPayload.turn.id === "string" && jsonPayload.turn.id.trim()) {
    return jsonPayload.turn.id.trim();
  }
  return "";
}

function readItemIdentity(jsonPayload: Record<string, unknown> | undefined): {
  type: string;
  key: string;
  isAnonymous: boolean;
} {
  const item = isRecord(jsonPayload?.item) ? jsonPayload.item : undefined;
  const type = typeof item?.type === "string" ? item.type.trim() : "";
  const id = typeof item?.id === "string" && item.id.trim()
    ? item.id.trim()
    : typeof jsonPayload?.itemId === "string" && jsonPayload.itemId.trim()
      ? jsonPayload.itemId.trim()
      : "";
  if (id) {
    return { type, key: `tool:${id}`, isAnonymous: false };
  }
  return { type, key: `tool-anon:${type || "unknown"}`, isAnonymous: true };
}

function isTextGenerationItemType(itemType: string): boolean {
  return itemType === "agentMessage" || itemType === "reasoning";
}

/**
 * 全 Provider 统一的每轮生成速度（tok/s）与首字延迟（TTFT）追踪器。
 *
 * 口径原则（确保分子 outputTokens 与分母 generationMs 严格对齐）：
 * 1. Provider 返回的 outputTokens 是整轮所有模型调用的总输出（含正文、思考、工具调用参数）；
 * 2. 若本轮发生过工具调用/人工等待，或存在隐藏/非流式思考（reasoningOutputTokens > 0 但流式思考 delta < 2），
 *    采用排除法计时：generationMs = 整轮总耗时 - 工具执行与审批/输入等待耗时（区间并集，不重复扣除）；
 * 3. 若本轮为单步纯聊天（0 工具且无隐藏思考）且有连续多条流式 delta，采用纯流式解码耗时（扣除首字 TTFT）。
 *
 * 性能边界：最多保留 256 个活跃会话状态（LRU 淘汰），单会话并发非 LLM 键上限 128，每次事件处理 O(1)。
 */
export class TurnSpeedTracker {
  private readonly sessions = new Map<string, SessionTurnSpeedState>();

  observe(payload: SessionOutputPayload, nowMs = Date.now()): SessionOutputPayload {
    const sessionId = payload.sessionId;
    const eventType = payload.eventType;
    if (!sessionId || !eventType) {
      return payload;
    }

    const jsonPayload = isRecord(payload.jsonPayload) ? payload.jsonPayload : undefined;
    const turnId = readTurnId(jsonPayload);

    if (eventType === "turn/started") {
      this.beginTurn(sessionId, turnId, nowMs);
      return payload;
    }

    if (eventType === "item/agentMessage/delta" || eventType === "item/reasoning/textDelta" || eventType === "item/reasoning/summaryTextDelta") {
      const state = this.ensureActiveTurn(sessionId, turnId, nowMs);
      // 某些适配层未显式发出匿名工具的 item/completed，收到新流式输出说明模型已恢复生成，自动收口匿名工具停顿。
      this.closeAnonymousTools(state, nowMs);
      if (state.firstOutputAtMs === undefined) {
        state.firstOutputAtMs = nowMs;
      }
      state.lastOutputAtMs = nowMs;
      if (eventType === "item/reasoning/textDelta" || eventType === "item/reasoning/summaryTextDelta") {
        state.reasoningDeltaCount += 1;
      } else {
        state.agentDeltaCount += 1;
      }
      return payload;
    }

    if (eventType === "item/started") {
      const { type, key } = readItemIdentity(jsonPayload);
      if (type && !isTextGenerationItemType(type)) {
        const state = this.ensureActiveTurn(sessionId, turnId, nowMs);
        state.toolCallCount++;
        this.enterNonLlm(state, key, nowMs);
      }
      return payload;
    }

    if (eventType === "item/completed") {
      const { type, key } = readItemIdentity(jsonPayload);
      const state = this.sessions.get(sessionId);
      if (state && (!type || !isTextGenerationItemType(type))) {
        this.exitNonLlm(state, key, nowMs);
      }
      return payload;
    }

    if (eventType === "thread/tokenUsage/updated") {
      return this.enrichTokenUsage(payload, jsonPayload, turnId, nowMs);
    }

    if (eventType === "turn/completed") {
      const state = this.sessions.get(sessionId);
      // 收尾计量可能晚于完成事件，保留计时并冻结结束时间，下一轮启动立即重置。
      if (state && (!turnId || !state.turnId || state.turnId === turnId)) {
        state.completedAtMs ??= nowMs;
      }
      return payload;
    }

    return payload;
  }

  /**
   * 追踪审批与人工提问等非模型等待区间，与工具执行区间自动做并集，不重复扣除。
   */
  observeWaitEvent(
    sessionId: string,
    phase: "start" | "end",
    waitKey: string,
    nowMs = Date.now(),
  ): void {
    if (!sessionId || !waitKey) return;
    const state = this.sessions.get(sessionId);
    if (!state || state.startedAtMs === undefined) return;
    if (phase === "start") {
      this.enterNonLlm(state, waitKey, nowMs);
    } else {
      this.exitNonLlm(state, waitKey, nowMs);
    }
  }

  deleteSession(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  private getOrCreate(sessionId: string): SessionTurnSpeedState {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      this.sessions.delete(sessionId);
      this.sessions.set(sessionId, existing);
      return existing;
    }
    const created: SessionTurnSpeedState = {
      turnId: "",
      agentDeltaCount: 0,
      reasoningDeltaCount: 0,
      hadToolCall: false,
      toolCallCount: 0,
      activeNonLlmKeys: new Set<string>(),
      accumulatedNonLlmMs: 0,
      prevTotalOutputTokens: 0,
      turnStartTotalOutputTokens: 0,
      prevTotalReasoningTokens: 0,
      turnStartTotalReasoningTokens: 0,
    };
    this.sessions.set(sessionId, created);
    while (this.sessions.size > MAX_TRACKED_SESSIONS) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) break;
      this.sessions.delete(oldest);
    }
    return created;
  }

  private beginTurn(sessionId: string, turnId: string, nowMs: number): SessionTurnSpeedState {
    const state = this.getOrCreate(sessionId);
    this.resetTurnTiming(state);
    state.turnId = turnId;
    state.startedAtMs = nowMs;
    return state;
  }

  private resetTurnTiming(state: SessionTurnSpeedState): void {
    state.completedAtMs = undefined;
    state.startedAtMs = undefined;
    state.firstOutputAtMs = undefined;
    state.lastOutputAtMs = undefined;
    state.agentDeltaCount = 0;
    state.reasoningDeltaCount = 0;
    state.hadToolCall = false;
    state.toolCallCount = 0;
    state.activeNonLlmKeys.clear();
    state.nonLlmPauseStartMs = undefined;
    state.accumulatedNonLlmMs = 0;
    state.turnStartTotalOutputTokens = state.prevTotalOutputTokens;
    state.turnStartTotalReasoningTokens = state.prevTotalReasoningTokens;
  }

  private ensureActiveTurn(sessionId: string, turnId: string, nowMs: number): SessionTurnSpeedState {
    const state = this.getOrCreate(sessionId);
    if (turnId && state.turnId && state.turnId !== turnId) {
      return this.beginTurn(sessionId, turnId, nowMs);
    }
    if (turnId && !state.turnId) {
      state.turnId = turnId;
    }
    if (state.startedAtMs === undefined) {
      state.startedAtMs = nowMs;
      state.turnStartTotalOutputTokens = state.prevTotalOutputTokens;
      state.turnStartTotalReasoningTokens = state.prevTotalReasoningTokens;
    }
    return state;
  }

  private enterNonLlm(state: SessionTurnSpeedState, key: string, nowMs: number): void {
    state.hadToolCall = true;
    if (state.activeNonLlmKeys.size === 0) {
      state.nonLlmPauseStartMs = nowMs;
    }
    if (state.activeNonLlmKeys.size < MAX_ACTIVE_NON_LLM_KEYS) {
      state.activeNonLlmKeys.add(key);
    }
  }

  private exitNonLlm(state: SessionTurnSpeedState, key: string, nowMs: number): void {
    if (!state.activeNonLlmKeys.delete(key)) {
      return;
    }
    if (state.activeNonLlmKeys.size === 0 && state.nonLlmPauseStartMs !== undefined) {
      state.accumulatedNonLlmMs += Math.max(0, nowMs - state.nonLlmPauseStartMs);
      state.nonLlmPauseStartMs = undefined;
    }
  }

  private closeAnonymousTools(state: SessionTurnSpeedState, nowMs: number): void {
    if (state.activeNonLlmKeys.size === 0) return;
    let removed = false;
    for (const key of [...state.activeNonLlmKeys]) {
      if (key.startsWith("tool-anon:")) {
        state.activeNonLlmKeys.delete(key);
        removed = true;
      }
    }
    if (removed && state.activeNonLlmKeys.size === 0 && state.nonLlmPauseStartMs !== undefined) {
      state.accumulatedNonLlmMs += Math.max(0, nowMs - state.nonLlmPauseStartMs);
      state.nonLlmPauseStartMs = undefined;
    }
  }

  private enrichTokenUsage(
    payload: SessionOutputPayload,
    jsonPayload: Record<string, unknown> | undefined,
    turnId: string,
    nowMs: number,
  ): SessionOutputPayload {
    const tokenUsage = isRecord(jsonPayload?.tokenUsage) ? jsonPayload.tokenUsage : undefined;
    if (!jsonPayload || !tokenUsage) {
      return payload;
    }
    if (isRecord(tokenUsage.turnSpeed) && typeof tokenUsage.turnSpeed.tokensPerSecond === "number") {
      return payload;
    }

    const current = this.sessions.get(payload.sessionId);
    if (current?.turnId && turnId && current.turnId !== turnId) return payload;
    if (current?.completedAtMs !== undefined) {
      if (nowMs - current.completedAtMs > 2000) return payload;
      nowMs = current.completedAtMs;
    }
    const state = this.ensureActiveTurn(payload.sessionId, turnId, nowMs);
    const { outputTokens, reasoningOutputTokens } = this.extractTurnOutputTokens(tokenUsage, state);
    if (outputTokens <= 0) {
      return payload;
    }

    const totalMs = state.startedAtMs !== undefined ? Math.max(0, nowMs - state.startedAtMs) : 0;
    const nonLlmMs = state.accumulatedNonLlmMs
      + (state.nonLlmPauseStartMs !== undefined ? Math.max(0, nowMs - state.nonLlmPauseStartMs) : 0);
    const llmActiveMs = Math.max(0, totalMs - nonLlmMs);

    const hasHiddenReasoning = reasoningOutputTokens > 0 && state.reasoningDeltaCount < 2;
    const totalDeltaCount = state.agentDeltaCount + state.reasoningDeltaCount;
    const streamSpanMs = state.firstOutputAtMs !== undefined
      ? Math.max(0, (state.lastOutputAtMs ?? nowMs) - state.firstOutputAtMs)
      : 0;

    // 仅在单步纯聊天（无工具、无隐藏思考）且有连续流式输出时使用纯解码窗口；
    // 其余多步工具或隐藏思考轮次使用扣除全部工具/等待后的完整模型耗时，与总 outputTokens 严格同口径。
    const usePureDecodeWindow = !state.hadToolCall
      && !hasHiddenReasoning
      && totalDeltaCount >= 2
      && streamSpanMs >= MIN_GENERATION_MS;

    const generationMs = usePureDecodeWindow ? streamSpanMs : llmActiveMs;
    if (generationMs < MIN_GENERATION_MS) {
      return payload;
    }

    const tokensPerSecond = Math.round((outputTokens / (generationMs / 1000)) * 10) / 10;
    if (!Number.isFinite(tokensPerSecond) || tokensPerSecond <= 0) {
      return payload;
    }

    const ttftMs = state.firstOutputAtMs !== undefined && state.startedAtMs !== undefined
      ? Math.max(0, Math.round(state.firstOutputAtMs - state.startedAtMs))
      : undefined;

    const turnSpeed: TurnSpeedMetrics = {
      toolCallCount: state.toolCallCount,
      tokensPerSecond,
      outputTokens,
      generationMs: Math.round(generationMs),
      ...(totalMs > 0 ? { totalMs: Math.round(totalMs) } : {}),
      ...(nonLlmMs > 0 ? { nonLlmMs: Math.round(nonLlmMs) } : {}),
      ...(ttftMs !== undefined ? { ttftMs } : {}),
    };

    return {
      ...payload,
      jsonPayload: {
        ...jsonPayload,
        tokenUsage: {
          ...tokenUsage,
          turnSpeed,
        },
      },
    };
  }

  private extractTurnOutputTokens(
    tokenUsage: Record<string, unknown>,
    state: SessionTurnSpeedState,
  ): { outputTokens: number; reasoningOutputTokens: number } {
    const turnUsage = isRecord(tokenUsage.turnUsage) ? tokenUsage.turnUsage : undefined;
    const last = isRecord(tokenUsage.last) ? tokenUsage.last : undefined;
    const total = isRecord(tokenUsage.total) ? tokenUsage.total : undefined;
    const isDelta = tokenUsage.mode === "delta";

    if (!isDelta && total) {
      const totalOutput = readPositiveInt(total.outputTokens);
      if (totalOutput > state.prevTotalOutputTokens) {
        state.prevTotalOutputTokens = totalOutput;
      }
      const totalReasoning = readPositiveInt(total.reasoningOutputTokens);
      if (totalReasoning > state.prevTotalReasoningTokens) {
        state.prevTotalReasoningTokens = totalReasoning;
      }
    }

    // 1. 优先读取明确的本轮计账块（Claude Code / Antigravity / PI Agent）
    const fromTurnUsage = readPositiveInt(turnUsage?.outputTokens);
    if (fromTurnUsage > 0) {
      return {
        outputTokens: fromTurnUsage,
        reasoningOutputTokens: readPositiveInt(turnUsage?.reasoningOutputTokens),
      };
    }

    // 2. 累计模式通过与本轮起始总输出做差得到本轮输出 Token
    if (!isDelta && total) {
      const totalOutput = readPositiveInt(total.outputTokens);
      if (totalOutput > state.turnStartTotalOutputTokens) {
        const totalReasoning = readPositiveInt(total.reasoningOutputTokens);
        return {
          outputTokens: totalOutput - state.turnStartTotalOutputTokens,
          reasoningOutputTokens: Math.max(0, totalReasoning - state.turnStartTotalReasoningTokens),
        };
      }
    }
    // 3. 兜底读取单轮 last 块（DeepSeek / Codex 单次更新）
    const fromLast = readPositiveInt(last?.outputTokens);
    if (fromLast > 0) {
      return {
        outputTokens: fromLast,
        reasoningOutputTokens: readPositiveInt(last?.reasoningOutputTokens),
      };
    }

    return { outputTokens: 0, reasoningOutputTokens: 0 };
  }
}
