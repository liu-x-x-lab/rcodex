import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import type { SessionTokenUsageSnapshot } from "./session-token-usage.js";
import { updateTurnUsage, snapshotBaseline, codexFailureCode, type TurnUsage } from "./llm-turn-usage.js";
import { MAX_RECENT_LLM_REQUESTS, safeSlot, type LlmRequestInput, type LlmRequestTelemetryStore } from "./llm-request-telemetry-store.js";
import { AntigravityTranscriptTailer, validConversationId } from "./antigravity-transcript-tailer.js";
import { parseTokenUsage } from "./usage-ledger.js";

interface LiveModelWindow {
  startedAt: number;
  firstDeltaAt?: number;
  lastDeltaAt?: number;
  endedAt: number;
  deltaCount: number;
  tainted: boolean;
}

const MIN_STEP_GENERATION_MS = 50;
const noTiming = { ttftMs: undefined, generationMs: undefined, tokensPerSecond: undefined };

function computeStepTiming(win: LiveModelWindow, outputTokens: number) {
  const { startedAt, firstDeltaAt, endedAt } = win;
  const totalDurationMs = Math.max(0, endedAt - startedAt);
  if (win.tainted || (firstDeltaAt !== undefined && (firstDeltaAt < startedAt || firstDeltaAt > endedAt))) {
    return { ...noTiming, totalDurationMs };
  }
  // 工具参数可能在最后一段正文之后生成，窗口截止到交出控制权的时刻。
  const elapsed = endedAt - (firstDeltaAt ?? startedAt);
  const generationMs = outputTokens > 0 && elapsed >= MIN_STEP_GENERATION_MS ? elapsed : undefined;
  return { totalDurationMs, ttftMs: firstDeltaAt === undefined ? undefined : firstDeltaAt - startedAt,
    generationMs, tokensPerSecond: generationMs ? outputTokens * 1000 / generationMs : undefined };
}

function currentWindow(s: Turn, endedAt: number): LiveModelWindow {
  return { startedAt:s.stepStartedAt, endedAt, firstDeltaAt:s.stepFirstDeltaAt,
    lastDeltaAt:s.stepLastDeltaAt, deltaCount:s.stepDeltaCount,
    tainted:s.stepTainted || s.activeToolKeys.size > 0 || s.toolsOverflow };
}

function resetStep(s: Turn, at: number) {
  if (!s.activeToolKeys.size) s.stepStartedAt = at;
  s.stepFirstDeltaAt = s.stepLastDeltaAt = undefined;
  s.stepDeltaCount = 0;
  s.stepTainted = false;
  s.stepSettled = false;
}

function sealWindow(s: Turn, at: number) {
  if (s.liveWindows.length < 64) s.liveWindows.push(currentWindow(s,at));
  else s.windowsOverflow = true;
  resetStep(s,at);
}

function trackTool(s: Turn, key: string, starting: boolean, at: number) {
  if (starting) {
    // 用量先到时该步已结算，不把随后等待工具启动的间隙当成新模型步。
    if (!s.activeToolKeys.size && (s.stepDeltaCount || (!s.stepSettled && at > s.stepStartedAt))) {
      sealWindow(s,at);
    }
    if (s.activeToolKeys.size < 128) s.activeToolKeys.add(key);
    else s.toolsOverflow = true;
    s.toolCallCount++;
  } else if (s.activeToolKeys.delete(key) && !s.activeToolKeys.size && !s.stepDeltaCount) {
    resetStep(s,at);
  }
}

function codexTiming(s: Turn, at: number, output: number, late: boolean) {
  // 工具开始可能早于用量包，消费已封存的窗口时保留下一步已经建立的起点。
  const sealed = s.liveWindows[s.consumedWindowCount];
  if (sealed && !s.stepDeltaCount) {
    s.consumedWindowCount++;
    return computeStepTiming(sealed,output);
  }
  // 新流已经开始时不能再把上一窗口的计时套给本步，也不能留给下个用量包。
  s.consumedWindowCount = s.liveWindows.length;
  const win = currentWindow(s,at);
  if (s.windowsOverflow || (late && !win.deltaCount)) win.tainted = true;
  resetStep(s,at);
  s.stepSettled = true;
  return computeStepTiming(win,output);
}

type Subagent = { role?: string; startedAt: number };
interface Turn extends TurnUsage {
  activeToolKeys: Set<string>;
  toolsOverflow: boolean;
  stepStartedAt: number;
  stepFirstDeltaAt?: number;
  stepLastDeltaAt?: number;
  stepDeltaCount: number;
  stepTainted: boolean;
  stepSettled?: boolean;
  liveWindows: LiveModelWindow[];
  windowsOverflow: boolean;
  consumedWindowCount: number;
  emittedSteps?: number;
  lastStepAt?: number;
  lastStep?: WeakRef<Saved>;
  subagents: Map<string, Subagent>;
  started: number;
  turnId?: string;
  errorCode?: string;
  toolCallCount: number;
  failoverCount: number;
  failoverChain: string[];
  ttftMs?: number;
  generationMs?: number;
  nonLlmMs?: number;
  tokensPerSecond?: number;
  totalMs?: number;
}
function newTurn(started: number): Turn {
  return { started, activeToolKeys:new Set(), toolsOverflow:false, stepStartedAt:started,
    stepDeltaCount:0, stepTainted:false, liveWindows:[], windowsOverflow:false,
    consumedWindowCount:0, subagents:new Map(), inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0,
    totalTokens: 0, toolCallCount: 0, failoverCount: 0, failoverChain: [] };
}
type Saved = ReturnType<LlmRequestTelemetryStore["record"]>;
function boundedSet<T>(map: Map<string,T>, id: string, value: T) {
  map.delete(id);
  map.set(id, value);
  if (map.size > MAX_RECENT_LLM_REQUESTS) map.delete(map.keys().next().value!);
}
const numeric = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
function appendSwitch(row: Turn, payload: Record<string, unknown>) {
  if (!payload.toAccountLabel) return;
  const chain = row.failoverChain ??= [];
  if (!chain.length) chain.push(safeSlot(payload.fromAccountLabel) ?? "匿名账号");
  chain.push(safeSlot(payload.toAccountLabel) ?? "匿名账号");
  if (chain.length > 4) chain.shift();
  row.failoverCount++;
}

type Metadata = Omit<LlmRequestInput, "status" | "streaming" | "totalDurationMs">;
type Recent = { row?: WeakRef<Saved>; state: Turn; at: number; antigravity?: boolean };

function stepUsage(message: ServerMessage, before: TurnUsage, state: Turn) {
  const parsed = parseTokenUsage(message);
  if (!parsed || message.type !== "session-output") return;
  const prev = before.latestTotal ?? before.baseline;
  const next = state.latestTotal;
  const usage = message.payload.jsonPayload?.tokenUsage as { turnUsage?: unknown };
  if (parsed.mode === "absolute" && prev && next && next !== before.latestTotal && next.totalTokens >= prev.totalTokens) {
    const diff = (key: keyof typeof next) => Math.max(0, next[key] - prev[key]);
    return { inputTokens: diff("inputTokens"), cachedInputTokens: diff("cachedInputTokens"),
      outputTokens: diff("outputTokens"), reasoningTokens: diff("reasoningOutputTokens"), totalTokens: diff("totalTokens") };
  }
  // 只有 turnUsage 的协议包是轮内累计值，不能把同一快照反复相加。
  if (usage.turnUsage && state.totalTokens >= before.totalTokens) {
    return { inputTokens: Math.max(0,state.inputTokens-before.inputTokens),
      cachedInputTokens: Math.max(0,state.cachedInputTokens-before.cachedInputTokens),
      outputTokens: Math.max(0,state.outputTokens-before.outputTokens),
      reasoningTokens: Math.max(0,state.reasoningTokens-before.reasoningTokens),
      totalTokens: state.totalTokens-before.totalTokens };
  }
  const b = parsed.lastBreakdown;
  return { inputTokens:b.inputTokens, cachedInputTokens:b.cachedInputTokens,
    outputTokens:b.outputTokens, reasoningTokens:b.reasoningOutputTokens, totalTokens:b.totalTokens };
}

export class LlmSessionTelemetry {
  private active = new Map<string,Turn>();
  private terminals = new Map<string,string>();
  private recent = new Map<string,Recent>();
  private tailer = new AntigravityTranscriptTailer();
  private queue = Promise.resolve();
  private pending = 0;
  constructor(private store: LlmRequestTelemetryStore, private metadata: (s: RemoteSession) => Metadata,
    private snapshot?: (id: string) => SessionTokenUsageSnapshot | undefined,
    private resolveAntigravityHomeDir?: (accountId?: string) => string | undefined) {}

  drain() { return this.queue; }

  private enqueue(home: string, parent: string | undefined, recent: Recent, input: LlmRequestInput) {
    // 轮间串行，防止相邻轮争用同一游标；轮内最多并发四次读取。
    this.pending++;
    this.queue = this.queue.then(async () => {
      const { state, at } = recent;
      const targets = new Map<string, Subagent | undefined>(state.subagents);
      if (validConversationId(parent)) targets.set(parent, undefined);
      const entries = [...targets];
      const rows: LlmRequestInput[] = [];
      const newestFirst = (a:LlmRequestInput,b:LlmRequestInput) => b.timestamp!.localeCompare(a.timestamp!);
      for (let i = 0; i < entries.length; i += 4) {
        await Promise.all(entries.slice(i,i+4).map(async ([id,child]) => {
          const role = child?.role;
          let previous = child?.startedAt ?? state.started;
          const steps = await this.tailer.read(home,id,state.started,at);
          const wins = state.liveWindows;
          // 无流片段、无工具边界的整轮兜底窗口无法归属到多个步骤中的某一步。
          const wholeTurnOnly = steps.length > 1 && wins.length === 1 && !wins[0].deltaCount
            && wins[0].startedAt === state.started && wins[0].endedAt === at;
          if (id === parent) steps.sort((a,b) => a.timestamp.localeCompare(b.timestamp));
          let cursor = 0;
          // created_at 是建步时间。容差重叠时优先最近起点，已跨过的窗口不再复用。
          const matchWindow = (time: number) => {
            let best = -1;
            for (let i = cursor; i < wins.length; i++) {
              const win = wins[i];
              if (time < win.startedAt - 2000) break;
              if (time > win.endedAt + 3000 || win.tainted) continue;
              if (best < 0 || Math.abs(time-win.startedAt) < Math.abs(time-wins[best].startedAt)) best = i;
            }
            if (best < 0) return undefined;
            cursor = best + 1;
            return wins[best];
          };
          // 环形缓冲以外的旧步骤无需再展开为完整请求对象。
          const start = Math.max(0,steps.length-MAX_RECENT_LLM_REQUESTS);
          if (start) previous = Date.parse(steps[start-1].timestamp);
          for (let j = start; j < steps.length; j++) {
            const step = steps[j];
            const time = Date.parse(step.timestamp);
            // 子会话没有独立流式事件，不能用落盘间隔推算速率。
            const win = id === parent && !wholeTurnOnly ? matchWindow(time) : undefined;
            const timing = win ? computeStepTiming(win,step.outputTokens)
              : { ...noTiming, totalDurationMs:Math.max(0,time-previous) };
            rows.push({ ...input, ...step, status:"ok", errorCode:undefined, reasoningTokens:undefined,
              operation:id === parent ? "turn_step" : "subagent_step", operationLabel:undefined,
              actorName:id !== parent && role ? (input.actorName || "主会话") + " · " + role : input.actorName,
              ...timing, nonLlmMs:undefined,
              failoverCount:0, failoverChain:undefined, toolCallCount:undefined });
            previous = time;
          }
        }));
        if (rows.length > MAX_RECENT_LLM_REQUESTS) rows.sort(newestFirst).length = MAX_RECENT_LLM_REQUESTS;
      }
      rows.sort(newestFirst).reverse();
      const last = rows.at(-1);
      if (last) {
        last.status = input.status;
        last.errorCode = input.errorCode;
        last.failoverCount = state.failoverCount;
        last.failoverChain = state.failoverChain;
      } else rows.push({ ...input, failoverCount:state.failoverCount });
      for (const row of rows) recent.row = new WeakRef(this.store.record(row));
    }).catch(() => {
      // 已经落过步骤时，即使出现异常也不能再叠加整轮。
      if (!recent.row) {
        try { recent.row = new WeakRef(this.store.record(input)); } catch { /* 观测失败不影响会话 */ }
      }
    }).finally(() => { this.pending--; });
  }

  // 仅在用量、切号和插话时查会话，文本增量不查表。
  observe(message: ServerMessage, lookup?: (id: string) => RemoteSession | undefined) {
    const id = message.sessionId;
    if (!id) return;
    const payload = message.type === "session-output" ? message.payload : undefined;
    const event = payload?.eventType;
    if (!payload && message.type !== "session-started" && message.type !== "session-user-input" && message.type !== "session-finished") return;
    const data = payload?.jsonPayload;
    const parsedAt = Date.parse(message.timestamp);
    const at = Number.isFinite(parsedAt) ? parsedAt : Date.now();
    const finished = message.type === "session-finished" ? message.payload.session : undefined;
    // 前置失败可能沿用上一次成功轮次 ID，结束时间和状态共同标识本次终态。
    const terminal = finished
      ? `${finished.lastCompletedTurnId ?? ""}|${finished.finishedAt ?? ""}|${finished.status}` : undefined;
    const turn = data?.turn as { id?: string; status?: string; error?: { codexErrorInfo?: unknown } } | undefined;
    const turnId = typeof data?.turnId === "string" ? data.turnId : turn?.id;
    const failure = event === "turn/completed" && turn?.status === "failed"
      ? codexFailureCode(turn.error?.codexErrorInfo) : undefined;
    let state = this.active.get(id);
    const recent = this.recent.get(id);
    let tail: Saved | undefined;
    let baseline = recent?.state.latestTotal;
    if (state && turnId && state.turnId && state.turnId !== turnId
      && (event === "turn/completed" || event === "thread/tokenUsage/updated")) return;
    // 群与智能体的切号判定晚于底层终态，原位补齐最近一条，避免重复入账。
    if (!state && recent) {
      if (event === "account/failover" && data) {
        appendSwitch(recent.state, data);
        const row = recent.row?.deref();
        if (row) {
          this.store.revise(row, { ...row, failoverChain:recent.state.failoverChain, failoverCount:recent.state.failoverCount });
        }
        return;
      }
      if (terminal && terminal === this.terminals.get(id)) return;
      // 原生完成通知可能晚于 session-finished，只在短窗口内回填同轮数据。
      if ((failure || event === "thread/tokenUsage/updated") && Math.abs(at - recent.at) <= 2000
        && (!turnId || !recent.state.turnId || turnId === recent.state.turnId)) {
        if (recent.antigravity) return;
        tail = recent.row?.deref();
        if (!tail) return;
        state = recent.state;
      } else {
        if (!terminal && event !== "turn/started" && message.type !== "session-user-input" && message.type !== "session-started") return;
        this.recent.delete(id);
      }
    }
    const switchAccount = event === "account/failover" && data?.fromAccountLabel && data.toAccountLabel;
    const cancelled = event === "turn/completed"
      && ((data?.turn as {status?: string} | undefined)?.status ?? data?.status) === "cancelled";
    if (state && (switchAccount || cancelled)) {
      const session = lookup?.(id);
      // 普通取消先保存终态再发事件，插话则仍在运行，且不会另发 session-finished。
      if (session?.runtime === "assistant-api" || (cancelled && session?.status === "cancelled")) return;
      const meta = this.metadata(session ?? { id } as RemoteSession);
      this.store.record({ ...meta, ...(state.emittedSteps ? newTurn(at) : state), timestamp:message.timestamp, streaming: true,
        status: cancelled ? "cancelled" : "error",
        errorCode: cancelled ? "steered" : "account_failover",
        accountLabel: cancelled ? meta.accountLabel : safeSlot(data?.fromAccountLabel),
        // 切号链只在最终记录汇总，避免多次切号重复计算。
        failoverCount: cancelled ? state.failoverCount : 0,
        failoverChain: cancelled ? state.failoverChain : undefined,
        totalDurationMs: state.emittedSteps ? Math.max(0,at-state.lastStepAt!) : state.totalMs ?? Math.max(0, at-state.started) });
      if (cancelled) {
        this.active.delete(id);
        return;
      }
      state = { ...newTurn(at), baseline:state.latestTotal, failoverCount: state.failoverCount, failoverChain: state.failoverChain };
      boundedSet(this.active,id,state);
    }
    // 只接收模型参数片段，命令 stdout/stderr 不属于模型生成。
    const modelDelta = event === "item/agentMessage/delta" || event === "item/reasoning/textDelta" || event === "item/reasoning/summaryTextDelta"
      || (event === "response.function_call_arguments.delta" && typeof data?.delta === "string" && data.delta.length > 0);
    if (!state) {
      if (!failure && event === "turn/completed") return;
      if (payload && !modelDelta && !["turn/started","thread/tokenUsage/updated","account/failover","item/started","item/completed","turn/completed"].includes(event ?? "")) return;
      const snap = this.snapshot?.(id);
      if (!baseline && event !== "thread/tokenUsage/updated" && (!turnId || snap?.turnId !== turnId)) {
        baseline = snapshotBaseline(snap);
      }
      state = { ...newTurn(at), baseline };
      boundedSet(this.active,id,state);
    }
    if (turnId && (!state.turnId || event === "turn/started")) state.turnId = turnId;
    if (failure) state.errorCode = failure;
    if (event === "account/failover" && data) appendSwitch(state, data);
    if (modelDelta) {
      state.ttftMs ??= Math.max(0,at-state.started);
      if (state.activeToolKeys.size) {
        state.activeToolKeys.clear();
        state.stepTainted = true;
      }
      state.stepFirstDeltaAt ??= at;
      state.stepLastDeltaAt = at;
      state.stepDeltaCount++;
    }
    if (event === "item/started" || event === "item/completed") {
      const sub = (data?.item as { subagent?: { conversationId?: unknown; role?: unknown } })?.subagent;
      if (validConversationId(sub?.conversationId)) {
        const children = state.subagents;
        if (children.size < 16 || children.has(sub.conversationId)) {
          const role = typeof sub.role === "string" && /^[\p{L}\p{N} _-]{1,32}$/u.test(sub.role) ? sub.role : undefined;
          const old = children.get(sub.conversationId);
          children.set(sub.conversationId,{ role:role ?? old?.role, startedAt:old?.startedAt ?? at });
        }
      }
      const item = data?.item as { id?: string; type?: string } | undefined;
      const type = item?.type;
      const key = item?.id ?? data?.itemId;
      if (type !== "agentMessage" && type !== "reasoning" && (type || (key && event === "item/completed"))) {
        trackTool(state,typeof key === "string" ? key : "anon:" + type,event === "item/started",at);
      }
    }
    if (event === "thread/tokenUsage/updated") {
      const before = { ...state };
      updateTurnUsage(state,message);
      const speed = (data?.tokenUsage as { turnSpeed?: Record<string,unknown> } | undefined)?.turnSpeed;
      if (speed) {
        state.ttftMs = numeric(speed.ttftMs) ?? state.ttftMs;
        state.tokensPerSecond = numeric(speed.tokensPerSecond);
        state.totalMs = numeric(speed.totalMs);
        state.generationMs = numeric(speed.generationMs);
        state.nonLlmMs = numeric(speed.nonLlmMs);
        state.toolCallCount = Math.max(state.toolCallCount, numeric(speed.toolCallCount) ?? 0);
      }
      const live = lookup?.(id);
      // 迟到时运行时可能已经释放会话，只复用已确认的 Codex 步骤元数据。
      const prior = tail && state.emittedSteps ? state.lastStep?.deref() : undefined;
      const codex = live?.provider === "codex" && live.runtime !== "assistant-api" ? live : undefined;
      if ((!tail || state.emittedSteps) && (codex || prior)) {
        const delta = stepUsage(message,before,state);
        if (delta && delta.totalTokens > 0) {
          const meta = codex ? this.metadata(codex) : prior!;
          const row = this.store.record({ ...meta, ...delta, timestamp:message.timestamp,
            failoverCount:0, failoverChain:undefined,
            operation:"turn_step", operationLabel:undefined, streaming:true, status:"ok",
            ...codexTiming(state,at,delta.outputTokens,!!tail) });
          state.emittedSteps = (state.emittedSteps ?? 0) + 1;
          state.lastStepAt = at;
          state.lastStep = new WeakRef(row);
          if (tail?.status === "ok" && recent) recent.row = state.lastStep;
        }
      }
    }
    if (tail) {
      if (state.emittedSteps) {
        if (failure && tail.status === "error") this.store.revise(tail,{ ...tail, errorCode:failure });
        return;
      }
      const snap = this.snapshot?.(id);
      this.store.revise(tail, { ...tail, ...state,
        errorCode: tail.status === "error" ? state.errorCode ?? tail.errorCode : tail.errorCode,
        totalDurationMs: state.totalMs ?? tail.totalDurationMs,
        contextUsedTokens: snap?.lastEventTokens || snap?.lastTokens || tail.contextUsedTokens,
        contextWindowTokens: snap?.modelContextWindow ?? tail.contextWindowTokens });
      return;
    }
    if (message.type !== "session-finished") return;
    this.active.delete(id);
    const session = message.payload.session;
    if (session.runtime === "assistant-api") return;
    const status = session.status === "cancelled" ? "cancelled" : session.status === "failed" ? "error" : "ok";
    boundedSet(this.terminals,id,terminal!);
    state.turnId ??= session.lastCompletedTurnId;
    const done: Recent = { state, at, antigravity:session.provider === "antigravity" };
    boundedSet(this.recent,id,done);
    if (state.emittedSteps && status === "ok") {
      done.row = state.lastStep;
      const last = done.row?.deref();
      if (last && state.failoverCount) this.store.revise(last,{ ...last,
        failoverCount:state.failoverCount, failoverChain:state.failoverChain });
      return;
    }
    const input: LlmRequestInput = { ...this.metadata(session), ...(state.emittedSteps ? newTurn(at) : state),
      status, timestamp:message.timestamp, streaming:true, failoverCount:state.failoverCount, failoverChain:state.failoverChain,
      errorCode: status === "error" ? state.errorCode ?? "turn_failed" : undefined,
      totalDurationMs: state.emittedSteps ? Math.max(0,at-state.lastStepAt!) : state.totalMs ?? Math.max(0, at-state.started) };
    if (done.antigravity && this.pending < 64) {
      let home: string | undefined;
      try { home = this.resolveAntigravityHomeDir?.(session.antigravityAccountId); } catch { /* 静默回退 */ }
      if (home) {
        if (!state.activeToolKeys.size && (state.stepDeltaCount || !state.liveWindows.length)) sealWindow(state,at);
        this.enqueue(home,session.providerSessionId,done,input);
        return;
      }
    }
    done.row = new WeakRef(this.store.record(input));
  }
}
