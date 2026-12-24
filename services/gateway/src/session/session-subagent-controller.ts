import type { ClaudeCodeRuntimeClient } from "../claude-code-runtime-client.js";
import type { CodexAppServerClient } from "../codex-app-server-client.js";
import { attachInlineVisualizationBlocks } from "../inline-visualization.js";
import type {
  ServerMessage,
  SessionSubagent,
  SessionSubagentOutputPayload,
  SessionSubagentStatus,
  SessionSubagentsUpdatedPayload,
} from "../protocol.js";
import type { RemoteSession } from "../session.js";
import type { SessionHistoryStore } from "../session-history.js";
import type { SessionSubagentHistoryStore } from "../session-subagent-history.js";
import {
  isTerminalSubagentStatus,
  mergeSessionSubagentPayload,
} from "../session-subagent-state.js";
import type { JsonRpcNotification } from "./session-manager-types.js";
import {
  compactSessionOutput,
  extractTurnId,
  firstText,
  isRecord,
  normalizeOptionalText,
  stringifyPayload,
} from "./session-payload-helpers.js";
import { nowIso } from "./session-runtime-config.js";
import {
  extractSubagentActivity,
  MAX_SESSION_SUBAGENTS,
  MAX_SUBAGENT_DETAIL_LENGTH,
  MAX_SUBAGENT_NAME_LENGTH,
  normalizeSubagentStatus,
  normalizeTimestamp,
  SUBAGENT_ACTIVITY_PAGE_LIMIT,
  SUBAGENT_REFRESH_INTERVAL_MS,
  subagentThreadStatus,
  type SubagentActivitySnapshot,
  type SubagentRefreshState,
} from "./session-subagent-normalize.js";

const SUBAGENT_HISTORY_PAGE_SIZE = 500;
const SUBAGENT_HISTORY_MAX_PAGES = 4;
const SUBAGENT_HISTORY_MAX_ENTRIES = 2_000;

export interface SessionSubagentControllerDeps {
  getSessionById: (sessionId: string) => RemoteSession | undefined;
  historyStore: SessionHistoryStore;
  subagentHistoryStore: SessionSubagentHistoryStore;
  appServerClient: CodexAppServerClient;
  claudeCodeClient?: ClaudeCodeRuntimeClient;
  registerSessionThread: (sessionId: string, threadId: string) => void;
  emit: (message: ServerMessage, persistedMessage?: ServerMessage) => void;
  emitLiveEvent: (message: ServerMessage) => void;
}

/**
 * 统一管理会话内子 Agent 快照、历史回溯、实时通知投影、节流查询刷新与终态收敛。
 */
export class SessionSubagentController {
  /** 按父会话 ID 缓存最新子 Agent 快照（供外部只读诊断与测试断言）。 */
  readonly latestBySessionId = new Map<string, SessionSubagentsUpdatedPayload>();
  private readonly refreshStates = new Map<string, SubagentRefreshState>();

  constructor(private readonly deps: SessionSubagentControllerDeps) {}

  getLatest(sessionId: string): SessionSubagentsUpdatedPayload | undefined {
    return this.latestBySessionId.get(sessionId);
  }

  deleteSession(sessionId: string): void {
    this.latestBySessionId.delete(sessionId);
    this.clearRefreshStates(sessionId);
  }

  findSessionIdByThreadId(threadId: string): string | undefined {
    for (const [sessionId, payload] of this.latestBySessionId) {
      if (payload.agents.some((agent) => agent.threadId === threadId)) {
        return sessionId;
      }
    }
    return undefined;
  }

  getStopCapabilities(sessionId: string) {
    if (this.deps.getSessionById(sessionId)?.provider !== "claude-code") return [];
    return this.deps.claudeCodeClient?.getSubagentStopCapabilities(sessionId) ?? [];
  }

  async stopSubagent(sessionId: string, threadId: string) {
    if (
      this.deps.getSessionById(sessionId)?.provider !== "claude-code"
      || !this.deps.claudeCodeClient
    ) {
      return { threadId, status: "unavailable" as const };
    }
    return this.deps.claudeCodeClient.stopSubagent(sessionId, threadId);
  }

  private restoreHistoricalSubagent(
    session: RemoteSession,
    agent: SessionSubagent,
  ): SessionSubagent {
    // 旧 Claude 快照的 agent.turnId 记录父轮次；Codex 的同名字段是子轮次，不能通用推断。
    // 只补缺失的父锚，不使用快照当前 turnId，也不伪造 originToolCallId。
    if (session.provider === "claude-code" && !agent.parentTurnId && agent.turnId?.trim()) {
      return { ...agent, parentTurnId: agent.turnId };
    }
    return agent;
  }

  getByThreadId(sessionId: string, threadId: string): SessionSubagent | undefined {
    const normalizedThreadId = threadId.trim();
    const session = this.deps.getSessionById(sessionId);
    if (!normalizedThreadId || !session) {
      return undefined;
    }
    const latest = this.latestBySessionId.get(sessionId)?.agents.find(
      (agent) => agent.threadId === normalizedThreadId,
    );
    if (latest) return this.restoreHistoricalSubagent(session, latest);

    // latest 仍只保留 20 项；详情授权必须来自指定父会话的快照，不能按任意 thread 直读。
    // 同毫秒组可能超过页大小，额外条目也占扫描预算；命中不回填 latest 或运行期线程映射。
    let beforeTimestamp: string | undefined;
    let scanned = 0;
    for (let page = 0; page < SUBAGENT_HISTORY_MAX_PAGES; page += 1) {
      const entries = beforeTimestamp
        ? this.deps.historyStore.listRecentEntriesBefore(
            sessionId,
            SUBAGENT_HISTORY_PAGE_SIZE,
            beforeTimestamp,
          )
        : this.deps.historyStore.listRecentEntries(sessionId, SUBAGENT_HISTORY_PAGE_SIZE);
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        if (scanned >= SUBAGENT_HISTORY_MAX_ENTRIES) return undefined;
        scanned += 1;
        const message = entries[index]!.message;
        if (
          message.type !== "session-subagents-updated"
          || message.sessionId !== sessionId
          || message.payload.sessionId !== sessionId
        ) {
          continue;
        }
        const agent = message.payload.agents.find((entry) => entry.threadId === normalizedThreadId);
        if (agent) return this.restoreHistoricalSubagent(session, agent);
      }
      const oldestTimestamp = entries[0]?.message.timestamp;
      const oldestMs = Date.parse(oldestTimestamp ?? "");
      // 首屏 loader 只读活动段，短页不代表备份历史耗尽，仍需用 before 探测下一页。
      if (
        entries.length === 0
        || scanned >= SUBAGENT_HISTORY_MAX_ENTRIES
        || !Number.isFinite(oldestMs)
        || (beforeTimestamp && oldestMs >= Date.parse(beforeTimestamp))
      ) {
        return undefined;
      }
      beforeTimestamp = oldestTimestamp;
    }
    return undefined;
  }

  getSnapshot(sessionId: string): SessionSubagentsUpdatedPayload | undefined {
    const latest = this.latestBySessionId.get(sessionId);
    if (latest) {
      return latest;
    }

    const historicalSnapshot = this.deps.historyStore
      .listRecentEntries(sessionId, 500)
      .reverse()
      .find(
        (entry) => entry.message.type === "session-subagents-updated"
          && entry.message.sessionId === sessionId
          && entry.message.payload.sessionId === sessionId,
      )?.message;
    if (!historicalSnapshot || historicalSnapshot.type !== "session-subagents-updated") {
      return undefined;
    }

    const session = this.deps.getSessionById(sessionId);
    if (!session) return undefined;
    const payload = {
      ...historicalSnapshot.payload,
      agents: historicalSnapshot.payload.agents.map((agent) =>
        this.restoreHistoricalSubagent(session, agent),
      ),
    };
    this.latestBySessionId.set(sessionId, payload);
    for (const agent of payload.agents) {
      if (agent.threadId) {
        this.deps.registerSessionThread(sessionId, agent.threadId);
      }
    }
    return payload;
  }

  handleNotification(
    sessionId: string,
    threadId: string,
    message: JsonRpcNotification,
  ): void {
    const latest = this.latestBySessionId.get(sessionId);
    const agent = latest?.agents.find((item) => item.threadId === threadId);
    if (!latest || !agent) {
      // 已能通过父子线程索引定位会话，但快照可能仍处于启动竞态。
      // 此时宁可暂缓展示，也不能让子线程终态覆盖父会话状态。
      return;
    }

    const params = message.params ?? {};
    const turnId = extractTurnId(params) ?? agent.turnId;
    const updatedAt = nowIso();
    let status = agent.status;
    let activityType = agent.activityType;
    let activitySummary = agent.activitySummary;

    if (message.method === "item/agentMessage/delta") {
      const delta = String(params.delta ?? "");
      this.emitOutput({
        sessionId,
        threadId,
        agentId: agent.id,
        stream: "event",
        chunk: delta,
        format: "jsonl",
        eventType: message.method,
        jsonPayload: params,
      });
      activityType = "message";
      activitySummary = normalizeOptionalText(delta, 160) ?? activitySummary;
    } else if (message.method === "item/commandExecution/outputDelta") {
      const delta = String(params.delta ?? "");
      this.emitOutput({
        sessionId,
        threadId,
        agentId: agent.id,
        stream: "stdout",
        chunk: delta,
        format: "jsonl",
        eventType: message.method,
        jsonPayload: params,
      });
      activityType = "command";
    } else {
      let compactPayload = compactSessionOutput(message.method, params);
      if (
        compactPayload &&
        message.method === "item/completed" &&
        isRecord(compactPayload.item)
      ) {
        compactPayload = {
          ...compactPayload,
          item: attachInlineVisualizationBlocks(compactPayload.item),
        };
      }
      if (compactPayload) {
        this.emitOutput({
          sessionId,
          threadId,
          agentId: agent.id,
          stream: "event",
          chunk: stringifyPayload(compactPayload),
          format: "jsonl",
          eventType: message.method,
          jsonPayload: compactPayload,
        });
      }
      const activity = extractSubagentActivity([params], updatedAt);
      if (activity) {
        activityType = activity.activityType;
        activitySummary = activity.activitySummary;
      }
    }

    // 历史输出仍保留在子线程详情，但旧轮次不能改写当前状态或活动摘要。
    const incomingTurnId = extractTurnId(params);
    const turn = isRecord(params.turn) ? params.turn : undefined;
    const startedAt = normalizeTimestamp(turn?.startedAt);
    if (message.method === "turn/started") {
      if (
        !incomingTurnId
        || (agent.turnStartedAt && startedAt && startedAt < agent.turnStartedAt)
        || (incomingTurnId === agent.turnId
          && (agent.turnStartedAt || agent.awaitingTurnStart
            || isTerminalSubagentStatus(agent.status) || agent.status === "interrupted"))
      ) {
        return;
      }
      status = "running";
      activityType = "starting";
      activitySummary = "子 Agent 正在处理任务";
    } else if (
      agent.awaitingTurnStart
      || (incomingTurnId && agent.turnId && incomingTurnId !== agent.turnId)
    ) {
      return;
    } else if (message.method === "thread/status/changed") {
      status = subagentThreadStatus(params.status, agent.status);
      // 线程 active 也可能来自上一轮残留命令；只有新 turn/started 或再次派活可跨终态。
      if (status === "running" && isTerminalSubagentStatus(agent.status)) return;
      // 无轮次 idle 无法区分上一轮与当前轮，已知轮次由 turn/completed 确认结束。
      if (
        status === "completed" && !incomingTurnId
        && (agent.turnId || agent.activityType === "starting")
      ) {
        return;
      }
      if (status === "completed") {
        activityType = "completed";
        activitySummary = "子 Agent 已完成";
      } else if (status === "failed") {
        activityType = "failed";
        activitySummary = "子 Agent 执行失败";
      } else if (status === "running") {
        activityType = agent.activityType ?? "starting";
      }
    } else if (message.method === "turn/completed") {
      status = normalizeSubagentStatus(turn?.status ?? "completed");
      activityType = status === "interrupted" ? "interrupted" : status === "failed" ? "failed" : "completed";
      activitySummary = status === "failed"
        ? "子 Agent 执行失败"
        : status === "interrupted" ? "子 Agent 已中断"
        : "子 Agent 已完成";
    }

    if (
      status === agent.status &&
      activityType === agent.activityType &&
      activitySummary === agent.activitySummary &&
      turnId === agent.turnId &&
      !(message.method === "turn/started" && agent.awaitingTurnStart)
    ) {
      return;
    }

    this.emitUpdated({
      ...latest,
      agents: [{
        ...agent,
        status,
        ...(turnId ? { turnId } : {}),
        ...(message.method === "turn/started" ? {
          awaitingTurnStart: false,
          toolCallCount: undefined,
          lastToolActivityAt: undefined,
          ...(startedAt ? { turnStartedAt: startedAt } : {}),
        } : {}),
        ...(activityType ? { activityType } : {}),
        ...(activitySummary ? { activitySummary } : {}),
        lastActivityAt: updatedAt,
        updatedAt,
      }],
    });
  }

  emitOutput(payload: SessionSubagentOutputPayload): void {
    const params = payload.jsonPayload;
    const item = isRecord(params?.item) ? params.item : undefined;
    const timeline = isRecord(item?.timelineItem) ? item.timelineItem : undefined;
    // 只接受 Claude router 的工具首次观测时间；progress/result 的 updatedAt 和普通活动不计入。
    // 快照最多 20 项，不读工具历史，也不按最近若干条记录推算累计次数。
    if (
      params?.sourceProvider === "claude-code" && timeline?.kind === "tool-call"
      && typeof timeline.createdAt === "string" && Number.isFinite(Date.parse(timeline.createdAt))
    ) {
      const latest = this.latestBySessionId.get(payload.sessionId);
      const agent = latest?.agents.find(
        (entry) => entry.id === payload.agentId && entry.threadId === payload.threadId,
      );
      if (
        latest && agent && !agent.awaitingTurnStart && agent.turnId === timeline.turnId
        && (!agent.lastToolActivityAt || Date.parse(timeline.createdAt) > Date.parse(agent.lastToolActivityAt))
      ) {
        this.emitUpdated({
          ...latest,
          agents: [{
            ...agent,
            lastToolActivityAt: timeline.createdAt,
            updatedAt: nowIso(),
          }],
        });
      }
    }
    const message: ServerMessage = {
      type: "session-subagent-output",
      sessionId: payload.sessionId,
      timestamp: nowIso(),
      payload,
    };
    this.deps.subagentHistoryStore.append(payload.sessionId, payload.threadId, message);
    this.deps.emitLiveEvent(message);
  }

  emitUpdated(payload: SessionSubagentsUpdatedPayload): void {
    const previousPayload = this.latestBySessionId.get(payload.sessionId);
    const mergedPayload = mergeSessionSubagentPayload(previousPayload, payload, MAX_SESSION_SUBAGENTS);
    for (const agent of mergedPayload.agents) {
      if (agent.threadId) {
        this.deps.registerSessionThread(payload.sessionId, agent.threadId);
      }
    }
    if (previousPayload && JSON.stringify(previousPayload) === JSON.stringify(mergedPayload)) {
      return;
    }
    this.latestBySessionId.set(payload.sessionId, mergedPayload);
    this.deps.emit({
      type: "session-subagents-updated",
      sessionId: payload.sessionId,
      timestamp: nowIso(),
      payload: mergedPayload,
    });
  }

  requestRefresh(sessionId: string, agentIds: string[]): void {
    // Claude 详情来自 SDK 实时转发与本地历史，合成详情 ID 不能交给 Codex RPC。
    if (this.deps.getSessionById(sessionId)?.provider === "claude-code") return;
    const latest = this.latestBySessionId.get(sessionId);
    if (!latest) {
      return;
    }
    const existingIds = new Set(latest.agents.map((agent) => agent.id));
    const boundedIds = [...new Set(agentIds)]
      .filter((agentId) => existingIds.has(agentId))
      .slice(0, MAX_SESSION_SUBAGENTS);
    const prefix = `${sessionId}\u0000`;
    let trackedAgentCount = [...this.refreshStates.keys()]
      .filter((key) => key.startsWith(prefix)).length;
    for (const agentId of boundedIds) {
      const key = `${prefix}${agentId}`;
      if (!this.refreshStates.has(key)) {
        if (trackedAgentCount >= MAX_SESSION_SUBAGENTS) {
          continue;
        }
        trackedAgentCount += 1;
      }
      this.scheduleRefresh(sessionId, agentId);
    }
  }

  clearRefreshStates(sessionId: string): void {
    const prefix = `${sessionId}\u0000`;
    for (const [key, state] of this.refreshStates) {
      if (!key.startsWith(prefix)) {
        continue;
      }
      if (state.timer) {
        clearTimeout(state.timer);
      }
      state.pending = false;
      this.refreshStates.delete(key);
    }
  }

  emitTerminalSubagents(session: RemoteSession): void {
    // Claude 父会话结束不代表后台子任务成功或失败；缺少真实终态时只能标记中断。
    const terminalStatus: SessionSubagentStatus | undefined = session.status === "completed"
      ? session.provider === "claude-code" ? "interrupted" : "completed"
      : session.status === "failed" || session.status === "cancelled"
        ? session.provider === "claude-code" ? "interrupted" : "failed"
        : undefined;
    const latest = this.latestBySessionId.get(session.id);
    if (!terminalStatus || !latest) {
      return;
    }

    let changed = false;
    const agents = latest.agents.map((agent) => {
      if (isTerminalSubagentStatus(agent.status) || agent.status === "interrupted") {
        return agent;
      }
      changed = true;
      const updatedAt = nowIso();
      return {
        ...agent,
        status: terminalStatus,
        activityType: terminalStatus,
        activitySummary: terminalStatus === "interrupted"
          ? "父会话已结束，未收到子 Agent 终态"
          : terminalStatus === "completed" ? "子 Agent 已完成" : "子 Agent 执行失败",
        lastActivityAt: updatedAt,
        updatedAt,
      };
    });
    if (!changed) {
      return;
    }

    this.emitUpdated({
      ...latest,
      parentWaiting: false,
      agents,
    });
  }

  private scheduleRefresh(sessionId: string, agentId: string): void {
    const key = `${sessionId}\u0000${agentId}`;
    let state = this.refreshStates.get(key);
    if (!state) {
      state = { lastStartedAt: 0, pending: false };
      this.refreshStates.set(key, state);
    }

    if (state.inFlight || state.timer) {
      state.pending = true;
      return;
    }

    const remaining = SUBAGENT_REFRESH_INTERVAL_MS - (Date.now() - state.lastStartedAt);
    if (remaining > 0) {
      state.pending = true;
      state.timer = setTimeout(() => {
        state!.timer = undefined;
        if (state!.pending) {
          state!.pending = false;
          this.scheduleRefresh(sessionId, agentId);
        }
      }, remaining);
      state.timer.unref();
      return;
    }

    state.lastStartedAt = Date.now();
    state.pending = false;
    const refresh = this.refreshOne(sessionId, agentId)
      .catch(() => {
        // 子线程可能尚未加载或随 app-server 重连消失，生命周期快照仍可正常展示。
      })
      .finally(() => {
        state!.inFlight = undefined;
        if (this.refreshStates.get(key) === state && state!.pending) {
          this.scheduleRefresh(sessionId, agentId);
        }
      });
    state.inFlight = refresh;
  }

  private async refreshOne(sessionId: string, agentId: string): Promise<void> {
    if (this.deps.getSessionById(sessionId)?.provider === "claude-code") return;
    const latest = this.latestBySessionId.get(sessionId);
    const existing = latest?.agents.find((agent) => agent.id === agentId);
    const threadId = existing?.threadId?.trim();
    if (!latest || !existing || !threadId) {
      return;
    }

    const [threadResponse, itemsResponse] = await Promise.all([
      this.deps.appServerClient.request<{ thread?: Record<string, unknown> }>("thread/read", {
        threadId,
        includeTurns: false,
      }),
      this.deps.appServerClient.request<{ data?: unknown[] }>("thread/items/list", {
        threadId,
        limit: SUBAGENT_ACTIVITY_PAGE_LIMIT,
        sortDirection: "desc",
      }),
    ]);
    const thread = threadResponse.thread;
    if (!isRecord(thread)) {
      return;
    }

    const current = this.latestBySessionId.get(sessionId);
    const currentAgent = current?.agents.find((agent) => agent.id === agentId);
    const refreshKey = `${sessionId}\u0000${agentId}`;
    if (
      !current || !currentAgent || !this.refreshStates.has(refreshKey)
      // 请求发出后收到新事件，整份旧响应作废，避免旧 idle/活动覆盖新轮次。
      || currentAgent !== existing
    ) {
      return;
    }

    const threadActivityAt = normalizeTimestamp(thread.updatedAt);
    const extractedActivity = extractSubagentActivity(itemsResponse.data, threadActivityAt);
    if (
      currentAgent.turnId && extractedActivity?.turnId
      && currentAgent.turnId !== extractedActivity.turnId
    ) {
      return;
    }
    let status = subagentThreadStatus(thread.status, currentAgent.status);
    // 旧版快照没有 revision，可能已把活跃子线程锁成终态，允许首次权威查询纠正。
    if (currentAgent.revision && isTerminalSubagentStatus(currentAgent.status) && status === "running") {
      return;
    }
    if (
      extractedActivity?.activityType === "approval" &&
      !isTerminalSubagentStatus(status) &&
      status !== "interrupted"
    ) {
      status = "waitingApproval";
    }

    let lifecycleActivity: SubagentActivitySnapshot | undefined;
    if (!extractedActivity && status === "completed") {
      lifecycleActivity = {
        activityType: "completed",
        activitySummary: "子 Agent 已完成",
        ...(threadActivityAt ? { lastActivityAt: threadActivityAt } : {}),
      };
    } else if (!extractedActivity && status === "failed") {
      lifecycleActivity = {
        activityType: "failed",
        activitySummary: "子 Agent 执行失败",
        ...(threadActivityAt ? { lastActivityAt: threadActivityAt } : {}),
      };
    }

    const activity = extractedActivity ?? lifecycleActivity;
    const name = firstText(thread, ["agentNickname", "name"], MAX_SUBAGENT_NAME_LENGTH);
    const role = firstText(thread, ["agentRole"], MAX_SUBAGENT_NAME_LENGTH);
    const error = status === "failed"
      ? firstText(thread, ["error", "lastError", "statusMessage"], MAX_SUBAGENT_DETAIL_LENGTH)
      : undefined;
    const lastActivityAt = activity?.lastActivityAt ?? threadActivityAt;
    this.emitUpdated({
      ...current,
      agents: [{
        ...currentAgent,
        ...(name ? { name } : {}),
        ...(role ? { role } : {}),
        status,
        ...(error ? { error } : {}),
        ...(activity ?? {}),
        ...(lastActivityAt ? { lastActivityAt } : {}),
        updatedAt: nowIso(),
      }],
    });
  }
}
