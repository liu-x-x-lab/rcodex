import { EventEmitter } from "node:events";
import type {
  AgentContentPage,
  AgentContentStore,
} from "../agent-content-store.js";
import type { AgentRuntimeEvent, TimelineItem } from "../agent-runtime-event.js";
import { AgentTimelineSessionService } from "../agent-timeline-session-service.js";
import type { AgentTimelineStore } from "../agent-timeline-store.js";
import type { AgentTimelineUpdate } from "../agent-timeline-stream.js";
import type { ApprovalDecision, ApprovalRequest } from "../approval.js";
import type { ClaudeCodeRuntimeClient } from "../claude-code-runtime-client.js";
import type { InputRequest } from "../input-request.js";
import type {
  ApprovalRequestedPayload,
  ApprovalResolvedPayload,
  InputRequestedPayload,
  InputResolvedPayload,
  ServerMessage,
  SessionFinishedPayload,
  SessionGeneratedImagePayload,
  SessionMemoryCapturedPayload,
  SessionMemoryCitationPayload,
  SessionOutputPayload,
  SessionPlanUpdatedPayload,
  SessionStartedPayload,
  SessionStatusPayload,
  SessionTimelinePayload,
  SessionUserInputPayload,
} from "../protocol.js";
import type { RemoteSession, SessionAttachment } from "../session.js";
import type { SessionHistoryStore } from "../session-history.js";
import type { SessionInputService } from "../session-input-service.js";
import { TurnSpeedTracker } from "../turn-speed-tracker.js";
import type { WorkspaceFileReference } from "../workspace-file.js";
import type { SessionEventListener } from "./session-manager-types.js";
import { isTerminalTimelineItem, truncateText } from "./session-payload-helpers.js";
import { nowIso } from "./session-runtime-config.js";
import { normalizeSessionPlanPayload } from "./session-plan-snapshot.js";
import { buildCompletedSessionPlanPayload } from "./session-subagent-normalize.js";

const SESSION_ACTIVITY_EVENTS = new Set<ServerMessage["type"]>([
  "session-output",
  "session-timeline",
  "session-plan-updated",
  "session-generated-image",
  "approval-requested",
  "approval-resolved",
  "input-requested",
  "input-resolved",
]);

export interface WaitForSessionTerminalOptions {
  idleTimeoutMs?: number;
  maxWallClockMs?: number;
  abortSignal?: AbortSignal;
}

export type SessionTerminalTimeoutKind = "idle" | "wall_clock";

export class SessionTerminalWaitTimeoutError extends Error {
  readonly code = "session_terminal_wait_timeout";

  constructor(
    readonly kind: SessionTerminalTimeoutKind,
    readonly elapsedMs: number,
    readonly limitMs: number,
  ) {
    super("session_terminal_wait_timeout");
    this.name = "SessionTerminalWaitTimeoutError";
  }
}

export interface SessionEventPublisherDeps {
  historyStore: SessionHistoryStore;
  sessionInputs: SessionInputService;
  getSessionById: (sessionId: string) => RemoteSession | undefined;
  agentTimelineStore?: AgentTimelineStore;
  agentContentStore?: AgentContentStore;
  claudeCodeClient?: ClaudeCodeRuntimeClient;
  onSessionFinishedBeforeEmit: (session: RemoteSession) => void;
  onSessionFinishedAfterEmit: (session: RemoteSession) => void;
}

/**
 * 统一负责会话事件广播、历史写入、速度统计、计划快照与 Agent 时间线持久化。
 */
export class SessionEventPublisher {
  // SDK 可能在启动确认前同步回调。仅在成功后按原顺序落历史和推送。
  private readonly draftEvents = new Map<string, Array<[ServerMessage, ServerMessage]>>();
  stageDraftEvents(id: string) {
    const queue: Array<[ServerMessage, ServerMessage]> = [];
    this.draftEvents.set(id, queue);
    return (commit: boolean) => {
      this.draftEvents.delete(id);
      if (commit) for (const [live, stored] of queue) this.emit(live, stored);
    };
  }

  private readonly eventEmitter = new EventEmitter();
  private readonly turnSpeedTracker = new TurnSpeedTracker();
  private readonly agentTimelineService: AgentTimelineSessionService;
  private readonly agentTimelineStore?: AgentTimelineStore;
  private readonly agentContentStore?: AgentContentStore;
  private readonly hydratedAgentTimelineSessionIds = new Set<string>();
  private readonly agentTimelinePersistenceWarningSessionIds = new Set<string>();
  private readonly latestPlanBySessionId = new Map<
    string,
    SessionPlanUpdatedPayload
  >();

  constructor(private readonly deps: SessionEventPublisherDeps) {
    this.agentTimelineStore = deps.agentTimelineStore;
    this.agentContentStore = deps.agentContentStore;
    this.agentTimelineService = new AgentTimelineSessionService(
      (updates) => {
        this.emitSessionTimeline(updates);
      },
      {},
      (event, item) => this.agentContentStore?.capture(event, item) ?? item,
      this.agentTimelineStore
        ? {
            loadItem: (sessionId, itemId) =>
              this.agentTimelineStore!.find(sessionId, itemId),
            loadSnapshot: (sessionId) =>
              this.agentTimelineStore!.load(sessionId),
          }
        : undefined,
    );
    this.agentTimelineStore?.onError((sessionId, error) => {
      this.reportAgentTimelinePersistenceError(sessionId, error);
    });
    this.agentContentStore?.onError((sessionId, error) => {
      this.reportAgentTimelinePersistenceError(sessionId, error);
    });
  }

  onSessionEvent(listener: SessionEventListener): () => void {
    this.eventEmitter.on("session-event", listener);
    return () => {
      this.eventEmitter.off("session-event", listener);
    };
  }

  emitLiveEvent(message: ServerMessage): void {
    this.eventEmitter.emit("session-event", message);
  }

  async waitForSessionTerminal(
    sessionId: string,
    timeoutMsOrOptions: number | WaitForSessionTerminalOptions,
    options?: WaitForSessionTerminalOptions,
  ): Promise<RemoteSession> {
    const isSettled = (session: RemoteSession): boolean =>
      session.status !== "starting" && session.status !== "running";
    const initial = this.deps.getSessionById(sessionId);
    if (!initial) {
      throw new Error("session_not_found");
    }
    const legacyTimeoutMs = typeof timeoutMsOrOptions === "number" ? timeoutMsOrOptions : undefined;
    const {
      idleTimeoutMs,
      maxWallClockMs = legacyTimeoutMs,
      abortSignal,
    } = typeof timeoutMsOrOptions === "number" ? options ?? {} : timeoutMsOrOptions;
    if (isSettled(initial) || abortSignal?.aborted) {
      return initial;
    }

    return await new Promise<RemoteSession>((resolve, reject) => {
      const startedAt = Date.now();
      let lastActivityAt = startedAt;
      let idleTimer: NodeJS.Timeout | undefined;
      let wallClockTimer: NodeJS.Timeout | undefined;
      const cleanup = () => {
        clearTimeout(idleTimer);
        clearTimeout(wallClockTimer);
        unsubscribe();
        abortSignal?.removeEventListener("abort", onAbort);
      };
      const finish = (session: RemoteSession) => {
        cleanup();
        resolve(session);
      };
      const fail = (error: Error) => {
        cleanup();
        reject(error);
      };
      const onAbort = () => finish(this.deps.getSessionById(sessionId) ?? initial);
      const listener: SessionEventListener = (message) => {
        if (message.sessionId !== sessionId) {
          return;
        }
        if (message.type === "session-status" && isSettled(message.payload.session)) {
          finish(message.payload.session);
          return;
        }
        if (message.type === "session-finished") {
          finish(message.payload.session);
        } else if (idleTimeoutMs !== undefined && SESSION_ACTIVITY_EVENTS.has(message.type)) {
          // 流式输出只记录时间戳，到期检查时才按需延后定时器。
          lastActivityAt = Date.now();
        }
      };

      const unsubscribe = this.onSessionEvent(listener);
      abortSignal?.addEventListener("abort", onAbort, { once: true });
      const afterSubscribe = this.deps.getSessionById(sessionId);
      if (!afterSubscribe) {
        fail(new Error("session_not_found"));
        return;
      }
      if (isSettled(afterSubscribe) || abortSignal?.aborted) {
        finish(afterSubscribe);
        return;
      }
      if (maxWallClockMs !== undefined) {
        const limitMs = Math.max(1, maxWallClockMs);
        wallClockTimer = setTimeout(() => {
          fail(new SessionTerminalWaitTimeoutError("wall_clock", Date.now() - startedAt, limitMs));
        }, limitMs);
        // 保留旧数字参数调用对进程存活的语义。
        if (legacyTimeoutMs === undefined || options) wallClockTimer.unref?.();
      }
      if (idleTimeoutMs !== undefined) {
        const limitMs = Math.max(1, idleTimeoutMs);
        const checkIdle = () => {
          const elapsedMs = Date.now() - lastActivityAt;
          if (elapsedMs >= limitMs) {
            fail(new SessionTerminalWaitTimeoutError("idle", elapsedMs, limitMs));
          } else {
            idleTimer = setTimeout(checkIdle, limitMs - elapsedMs);
            idleTimer.unref?.();
          }
        };
        idleTimer = setTimeout(checkIdle, limitMs);
        idleTimer.unref?.();
      }
    });
  }

  listAgentTimelineItems(
    sessionId: string,
    limit: number,
    beforeSequence?: number,
  ): TimelineItem[] {
    // 阅读历史只访问有界磁盘页，不为每个点开的会话创建运行态投影。
    if (!this.agentTimelineStore) this.hydrateAgentTimeline(sessionId);
    if (beforeSequence !== undefined) {
      return this.agentTimelineStore?.before(sessionId, beforeSequence, limit)
        ?? this.agentTimelineService.latest(sessionId, limit).filter(
          (item) => item.firstSequence < beforeSequence,
        ).slice(-Math.max(0, Math.trunc(limit)));
    }
    return this.agentTimelineStore?.latest(sessionId, limit)
      ?? this.agentTimelineService.latest(sessionId, limit);
  }

  listAgentTimelineItemsAfter(
    sessionId: string,
    afterSequence: number,
    limit: number,
  ): { items: TimelineItem[]; hasMore: boolean } {
    if (!this.agentTimelineStore) this.hydrateAgentTimeline(sessionId);
    if (this.agentTimelineStore) {
      return this.agentTimelineStore.after(sessionId, afterSequence, limit);
    }
    const items = this.agentTimelineService
      .latest(sessionId, limit + 1)
      .filter((item) => item.lastSequence > afterSequence);
    return {
      items: items.slice(0, limit),
      hasMore: items.length > limit,
    };
  }

  hasMaterializedAgentTimelineItem(
    sessionId: string,
    itemId: string,
  ): boolean {
    const normalizedItemId = itemId.trim();
    if (!normalizedItemId) {
      return false;
    }
    return this.agentTimelineService.find(sessionId, normalizedItemId) !== undefined;
  }

  getAgentTimelineSequence(sessionId: string): number {
    if (!this.agentTimelineStore) this.hydrateAgentTimeline(sessionId);
    return this.agentTimelineStore?.sequence(sessionId)
      ?? this.agentTimelineService.sequence(sessionId);
  }

  async readAgentContent(
    sessionId: string,
    contentRef: string,
    offset?: number,
    maxBytes?: number,
  ): Promise<AgentContentPage> {
    if (!this.agentContentStore) {
      throw new Error("agent_content_store_unavailable");
    }
    return await this.agentContentStore.read(
      sessionId,
      contentRef,
      offset,
      maxBytes,
    );
  }

  async readAllRetainedAgentContent(
    sessionId: string,
    contentRef: string,
  ): Promise<AgentContentPage> {
    if (!this.agentContentStore) {
      throw new Error("agent_content_store_unavailable");
    }
    return await this.agentContentStore.readAllRetained(sessionId, contentRef);
  }

  async flushAgentPersistence(): Promise<void> {
    await Promise.all([
      this.agentTimelineStore?.flush(),
      this.agentContentStore?.flush(),
    ]);
  }

  acceptAgentRuntimeEvent(sessionId: string, event: AgentRuntimeEvent): void {
    if (this.agentTimelinePersistenceWarningSessionIds.has(sessionId)) {
      return;
    }
    try {
      this.hydrateAgentTimeline(sessionId);
      const result = this.agentTimelineService.accept(event);
      if (result.accepted && result.item) {
        this.agentTimelineStore?.append(
          { sessionId, sequence: result.sequence, item: result.item },
          { terminal: isTerminalTimelineItem(result.item) },
        );
      }
    } catch (error) {
      this.reportAgentTimelinePersistenceError(
        sessionId,
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  retryAgentPersistence(sessionId: string): void {
    this.agentTimelinePersistenceWarningSessionIds.delete(sessionId);
    this.agentContentStore?.retrySession(sessionId);
    this.agentTimelineStore?.retrySession(sessionId);
  }

  clearRuntimeTimelineProjection(sessionId: string): void {
    this.agentTimelineService.delete(sessionId);
    this.hydratedAgentTimelineSessionIds.delete(sessionId);
  }

  deleteSessionState(sessionId: string): void {
    this.agentTimelineService.delete(sessionId);
    this.hydratedAgentTimelineSessionIds.delete(sessionId);
    this.agentTimelinePersistenceWarningSessionIds.delete(sessionId);
    void this.agentTimelineStore?.delete(sessionId).catch(() => undefined);
    void this.agentContentStore?.delete(sessionId).catch(() => undefined);
    this.latestPlanBySessionId.delete(sessionId);
  }

  emit(
    message: ServerMessage,
    persistedMessage: ServerMessage = message,
  ): void {
    const queue = message.sessionId && this.draftEvents.get(message.sessionId);
    if (queue) {
      if (message.type === "session-started") queue.length = 0;
      if (queue.length >= 1024) throw new Error("session_start_event_limit");
      queue.push([message, persistedMessage]);
      return;
    }
    // 审批与人工输入等待不计入模型生成耗时；与工具区间自动取并集，不重复扣除。
    if (message.sessionId) {
      if (message.type === "approval-requested" && message.payload.approval?.id) {
        this.turnSpeedTracker.observeWaitEvent(
          message.sessionId,
          "start",
          `approval:${message.payload.approval.id}`,
        );
      } else if (message.type === "approval-resolved" && message.payload.approval?.id) {
        this.turnSpeedTracker.observeWaitEvent(
          message.sessionId,
          "end",
          `approval:${message.payload.approval.id}`,
        );
      } else if (message.type === "input-requested" && message.payload.request?.id) {
        this.turnSpeedTracker.observeWaitEvent(
          message.sessionId,
          "start",
          `input:${message.payload.request.id}`,
        );
      } else if (message.type === "input-resolved" && message.payload.request?.id) {
        this.turnSpeedTracker.observeWaitEvent(
          message.sessionId,
          "end",
          `input:${message.payload.request.id}`,
        );
      }
    }
    // 独立时间线已经有分页存储，不能再把每个流式物化快照重复写进旧事件归档。
    if (
      persistedMessage.sessionId
      && !(persistedMessage.type === "session-timeline" && this.agentTimelineStore)
    ) {
      this.deps.historyStore.append(persistedMessage.sessionId, persistedMessage);
    }

    this.eventEmitter.emit("session-event", message);
  }

  emitSessionStarted(session: RemoteSession): void {
    const payload: SessionStartedPayload = { session };
    this.emit({
      type: "session-started",
      sessionId: session.id,
      timestamp: nowIso(),
      payload,
    });
  }

  emitSessionStatus(session: RemoteSession): void {
    this.deps.sessionInputs.closeInactive(session.id);
    const payload: SessionStatusPayload = {
      sessionId: session.id,
      status: session.status,
      session,
    };

    this.emit({
      type: "session-status",
      sessionId: session.id,
      timestamp: nowIso(),
      payload,
    });
  }

  emitSessionUserInput(
    sessionId: string,
    prompt: string,
    attachments: SessionAttachment[] = [],
    workspaceFileRefs: WorkspaceFileReference[] = [],
    clientUserMessageId?: string,
  ): void {
    const payload: SessionUserInputPayload = {
      sessionId,
      prompt,
      ...(clientUserMessageId ? { clientUserMessageId } : {}),
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(workspaceFileRefs.length > 0 ? { workspaceFileRefs } : {}),
    };

    this.emit({
      type: "session-user-input",
      sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  emitSessionOutput(payload: SessionOutputPayload): void {
    const enriched = this.turnSpeedTracker.observe(payload);
    this.emit({
      type: "session-output",
      sessionId: enriched.sessionId,
      timestamp: nowIso(),
      payload: enriched,
    });
  }

  emitSessionTimeline(updates: AgentTimelineUpdate[]): void {
    const sessionId = updates[0]?.sessionId;
    if (!sessionId || updates.length === 0) {
      return;
    }
    const payload: SessionTimelinePayload = {
      sessionId,
      sequence: Math.max(...updates.map((update) => update.sequence)),
      items: updates.map((update) => update.item),
    };
    this.emit({
      type: "session-timeline",
      sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  hydrateAgentTimeline(sessionId: string): void {
    if (this.hydratedAgentTimelineSessionIds.has(sessionId)) {
      return;
    }
    const persistedTimeline = this.agentTimelineStore?.load(sessionId);
    if (
      persistedTimeline
      && (persistedTimeline.sequence > 0 || persistedTimeline.items.length > 0)
    ) {
      this.agentTimelineService.hydrate(
        sessionId,
        persistedTimeline.items,
        persistedTimeline.sequence,
      );
      this.hydratedAgentTimelineSessionIds.add(sessionId);
      return;
    }
    const latestByItemId = new Map<string, AgentTimelineUpdate["item"]>();
    let sequence = 0;
    for (const entry of this.deps.historyStore.listRecentEntries(sessionId, 2_000)) {
      if (entry.message.type !== "session-timeline") {
        continue;
      }
      sequence = Math.max(sequence, entry.message.payload.sequence);
      for (const item of entry.message.payload.items) {
        const existing = latestByItemId.get(item.itemId);
        if (!existing || item.lastSequence > existing.lastSequence) {
          latestByItemId.set(item.itemId, item);
        }
      }
    }
    const recoveredItems = [...latestByItemId.values()];
    this.agentTimelineService.hydrate(
      sessionId,
      recoveredItems,
      sequence,
    );
    if (this.agentTimelineStore && (sequence > 0 || recoveredItems.length > 0)) {
      recoveredItems
        .sort((left, right) => left.firstSequence - right.firstSequence)
        .forEach((item, index) => {
          this.agentTimelineStore?.append(
            { sessionId, sequence: item.lastSequence, item },
            { terminal: index === recoveredItems.length - 1 },
          );
        });
    }
    this.hydratedAgentTimelineSessionIds.add(sessionId);
  }

  reportAgentTimelinePersistenceError(
    sessionId: string,
    error: Error,
  ): void {
    if (this.agentTimelinePersistenceWarningSessionIds.has(sessionId)) {
      return;
    }
    console.error(`[agent-timeline] 会话 ${sessionId} 持久化失败: ${truncateText(error.message, 300)}`);
    const session = this.deps.getSessionById(sessionId);
    if (!session) {
      return;
    }
    this.agentTimelinePersistenceWarningSessionIds.add(sessionId);
    this.agentContentStore?.markFailed(sessionId, error);
    // 报错走原有轻量输出通道，不能再次进入已经超限的时间线/内容存储。
    this.emitSessionOutput({
      sessionId,
      stream: "stderr",
      chunk: "会话记录暂时无法继续保存，已停止本次执行以保护服务。请检查磁盘空间或稍后重试；已保存的历史不受影响。",
    });
    void this.deps.claudeCodeClient?.interruptSession(sessionId).catch(() => undefined);
  }

  emitSessionMemoryCitation(
    payload: SessionMemoryCitationPayload,
  ): void {
    this.emit({
      type: "session-memory-citation",
      sessionId: payload.sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  emitSessionMemoryCaptured(
    payload: SessionMemoryCapturedPayload,
  ): void {
    this.emit({
      type: "session-memory-captured",
      sessionId: payload.sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  emitSessionGeneratedImage(
    payload: SessionGeneratedImagePayload,
    sourceTimestamp?: string,
  ): void {
    const parsedSourceTimestamp = sourceTimestamp
      ? Date.parse(sourceTimestamp)
      : Number.NaN;
    // 归档回退可能晚于最终回答到达，保留原始时间避免旧图片伪装成最新输出。
    const timestamp = Number.isFinite(parsedSourceTimestamp)
      ? new Date(parsedSourceTimestamp).toISOString()
      : nowIso();
    const liveMessage: ServerMessage = {
      type: "session-generated-image",
      sessionId: payload.sessionId,
      timestamp,
      payload,
    };
    const { base64: _base64, ...persistedPayload } = payload;
    const persistedMessage: ServerMessage = {
      type: "session-generated-image",
      sessionId: payload.sessionId,
      timestamp,
      payload: persistedPayload,
    };
    this.emit(liveMessage, persistedMessage);
  }

  emitSessionPlanUpdated(payload: SessionPlanUpdatedPayload): void {
    const normalized = normalizeSessionPlanPayload(payload);
    this.latestPlanBySessionId.set(normalized.sessionId, normalized);
    this.emit({
      type: "session-plan-updated",
      sessionId: normalized.sessionId,
      timestamp: nowIso(),
      payload: normalized,
    });
  }

  emitCompletedSessionPlanIfNeeded(
    sessionId: string,
    turnId: string | undefined,
  ): void {
    if (!turnId) {
      return;
    }

    const latestPlan = this.latestPlanBySessionId.get(sessionId);
    if (latestPlan?.turnId !== turnId) {
      return;
    }

    const completedPayload = buildCompletedSessionPlanPayload(latestPlan);
    if (completedPayload) {
      this.emitSessionPlanUpdated(completedPayload);
    }
  }

  emitSessionFinished(
    session: RemoteSession,
    exitCode: number | null,
  ): void {
    this.deps.onSessionFinishedBeforeEmit(session);
    const payload: SessionFinishedPayload = {
      sessionId: session.id,
      status: session.status,
      exitCode,
      session,
    };

    this.emit({
      type: "session-finished",
      sessionId: session.id,
      timestamp: nowIso(),
      payload,
    });
    this.deps.onSessionFinishedAfterEmit(session);
  }

  emitApprovalRequested(
    sessionId: string,
    approval: ApprovalRequest,
  ): void {
    const payload: ApprovalRequestedPayload = {
      sessionId,
      approval,
    };

    this.emit({
      type: "approval-requested",
      sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  emitApprovalResolved(
    sessionId: string,
    approval: ApprovalRequest,
    decision: ApprovalDecision,
  ): void {
    const payload: ApprovalResolvedPayload = {
      sessionId,
      approval,
      decision,
    };

    this.emit({
      type: "approval-resolved",
      sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  emitInputRequested(sessionId: string, request: InputRequest): void {
    const payload: InputRequestedPayload = {
      sessionId,
      request,
    };

    this.emit({
      type: "input-requested",
      sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  emitInputResolved(sessionId: string, request: InputRequest): void {
    const payload: InputResolvedPayload = {
      sessionId,
      request,
    };

    this.emit({
      type: "input-resolved",
      sessionId,
      timestamp: nowIso(),
      payload,
    });
  }
}
