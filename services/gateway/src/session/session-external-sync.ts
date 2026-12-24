import type { CodexImportSyncCursorStoreLike } from "../codex-import-sync-cursor.js";
import type {
  CodexSessionImportService,
  ImportedSessionReplay,
} from "../codex-session-import.js";
import type { ServerMessage } from "../protocol.js";
import type { RemoteSession } from "../session.js";
import type { SessionHistoryStore } from "../session-history.js";
import type { SessionStore } from "../session-store.js";
import type { ExternalSessionSyncState } from "./session-manager-types.js";
import {
  agentMessageSemanticDedupeKey,
  messageTimestampMs,
  rebindReplayEvent,
  serverMessageDedupeKey,
} from "./session-payload-helpers.js";
import {
  getProviderSessionId,
  normalizeLatestPrompt,
  nowIso,
} from "./session-runtime-config.js";

const EXTERNAL_SYNC_ACTIVE_INTERVAL_MS = 1500;
const EXTERNAL_SYNC_IDLE_INTERVAL_MS = 5000;
const EXTERNAL_SYNC_IDLE_BACKOFF_POLLS = 4;
const EXTERNAL_SYNC_MAX_BYTES_PER_READ = 1024 * 1024;
const EXTERNAL_SYNC_MAX_READS_PER_TICK = 4;
const EXTERNAL_SYNC_SEMANTIC_DEDUPE_HISTORY_LIMIT = 500;
const EXTERNAL_SYNC_SEMANTIC_DEDUPE_MAX_KEYS = 1000;
const EXTERNAL_SYNC_AGENT_MESSAGE_DEDUPE_WINDOW_MS = 2 * 60 * 1000;

export interface SessionExternalSyncDeps {
  getSessionById: (sessionId: string) => RemoteSession | undefined;
  sessionStore: SessionStore;
  historyStore: SessionHistoryStore;
  importService: CodexSessionImportService;
  externalSyncCursorStore?: CodexImportSyncCursorStoreLike;
  emit: (message: ServerMessage, persistedMessage?: ServerMessage) => void;
  emitSessionStatus: (session: RemoteSession) => void;
}

/**
 * 负责已导入外部 Codex 会话的增量归档轮询、游标持久化与消息语义去重。
 */
export class SessionExternalSyncController {
  private readonly states = new Map<string, ExternalSessionSyncState>();

  constructor(private readonly deps: SessionExternalSyncDeps) {}

  isExternalCodexImportSession(
    session: RemoteSession | undefined,
  ): session is RemoteSession {
    if (!session || session.provider !== "codex") {
      return false;
    }

    if (!session.providerSessionId?.trim()) {
      return false;
    }

    return session.args.some((arg) =>
      ["history/import", "thread/import", "history/replay"].includes(arg),
    );
  }

  subscribe(sessionId: string): () => void {
    const session = this.deps.getSessionById(sessionId);
    if (!this.isExternalCodexImportSession(session)) {
      return () => undefined;
    }

    const state = this.getOrCreateState(session.id);
    const wasActive = state.subscriptionCount > 0;
    state.subscriptionCount += 1;
    if (!wasActive) {
      this.schedule(session.id, 0);
    }

    let unsubscribed = false;
    return () => {
      if (unsubscribed) {
        return;
      }
      unsubscribed = true;

      const currentState = this.states.get(session.id);
      if (!currentState) {
        return;
      }

      currentState.subscriptionCount = Math.max(0, currentState.subscriptionCount - 1);
      if (currentState.subscriptionCount > 0) {
        return;
      }

      if (currentState.timer) {
        clearTimeout(currentState.timer);
      }
      this.states.delete(session.id);
    };
  }

  async syncOnce(sessionId: string): Promise<number> {
    const session = this.deps.getSessionById(sessionId);
    if (!this.isExternalCodexImportSession(session)) {
      return 0;
    }

    const state = this.getOrCreateState(session.id);
    return this.pollArchive(session.id, state);
  }

  saveImportedReplayCursor(
    providerSessionId: string,
    replay: ImportedSessionReplay,
  ): void {
    if (
      !this.deps.externalSyncCursorStore ||
      typeof replay.archiveOffset !== "number" ||
      !Number.isFinite(replay.archiveOffset)
    ) {
      return;
    }

    this.deps.externalSyncCursorStore.upsert(providerSessionId, {
      archivePath: replay.archivePath,
      offset: replay.archiveOffset,
      partialLine: replay.archivePartialLine ?? "",
    });
  }

  private getOrCreateState(sessionId: string): ExternalSessionSyncState {
    const existingState = this.states.get(sessionId);
    if (existingState) {
      return existingState;
    }

    const session = this.deps.getSessionById(sessionId);
    const providerSessionId = session ? getProviderSessionId(session) : sessionId;
    const persistedCursor = this.deps.externalSyncCursorStore?.get(providerSessionId);
    const recentEntries = this.deps.historyStore.listRecentEntries(sessionId, 200);
    const cursorTimestampMs = recentEntries.reduce(
      (latest, entry) => Math.max(latest, messageTimestampMs(entry.message)),
      0,
    );
    const state: ExternalSessionSyncState = {
      subscriptionCount: 0,
      archivePath: persistedCursor?.archivePath,
      offset: persistedCursor?.offset ?? 0,
      partialLine: persistedCursor?.partialLine ?? "",
      cursorTimestampMs,
      cursorBootstrapped: Boolean(persistedCursor),
      seenEventKeys: new Set(
        recentEntries.map((entry) => serverMessageDedupeKey(entry.message)),
      ),
      seenAgentMessageSemanticKeys: this.collectAgentMessageSemanticKeys(recentEntries),
      syncing: false,
      idlePolls: 0,
    };
    this.states.set(sessionId, state);
    return state;
  }

  private schedule(sessionId: string, delayMs: number): void {
    const state = this.states.get(sessionId);
    if (!state || state.subscriptionCount <= 0 || state.timer) {
      return;
    }

    state.timer = setTimeout(() => {
      state.timer = undefined;
      void this.runSync(sessionId);
    }, delayMs);
    (state.timer as { unref?: () => void }).unref?.();
  }

  private async runSync(sessionId: string): Promise<void> {
    const state = this.states.get(sessionId);
    if (!state || state.subscriptionCount <= 0) {
      return;
    }

    const appendedCount = await this.pollArchive(sessionId, state);
    const currentState = this.states.get(sessionId);
    if (!currentState || currentState.subscriptionCount <= 0) {
      return;
    }

    const delayMs =
      appendedCount > 0 ||
      currentState.idlePolls < EXTERNAL_SYNC_IDLE_BACKOFF_POLLS
        ? EXTERNAL_SYNC_ACTIVE_INTERVAL_MS
        : EXTERNAL_SYNC_IDLE_INTERVAL_MS;
    this.schedule(sessionId, delayMs);
  }

  private async pollArchive(
    sessionId: string,
    state: ExternalSessionSyncState,
  ): Promise<number> {
    if (state.syncing) {
      return 0;
    }

    const session = this.deps.getSessionById(sessionId);
    if (!this.isExternalCodexImportSession(session)) {
      return 0;
    }

    state.syncing = true;
    let appendedCount = 0;
    let hasMore = false;
    try {
      if (
        this.deps.externalSyncCursorStore &&
        !state.cursorBootstrapped &&
        !(await this.bootstrapCursor(session, state))
      ) {
        return 0;
      }

      for (
        let readCount = 0;
        readCount < EXTERNAL_SYNC_MAX_READS_PER_TICK;
        readCount += 1
      ) {
        const increment = await this.deps.importService.loadReplayIncrementByThreadId(
          getProviderSessionId(session),
          {
            archivePath: state.archivePath,
            offset: state.offset,
            partialLine: state.partialLine,
            state: state.parseState,
            maxBytes: EXTERNAL_SYNC_MAX_BYTES_PER_READ,
          },
        );

        if (!increment) {
          break;
        }

        state.archivePath = increment.archivePath;
        state.offset = increment.nextOffset;
        state.partialLine = increment.partialLine;
        state.parseState = increment.state;
        state.cursorBootstrapped = true;
        this.saveCursor(session, state);
        hasMore = increment.hasMore;

        appendedCount += this.appendReplayEvents(
          sessionId,
          state,
          increment.events,
          {
            latestPrompt: increment.latestPrompt,
            modelLabel: increment.metadata?.modelLabel,
            modelProvider: increment.metadata?.modelProvider,
          },
        );

        if (!increment.hasMore) {
          break;
        }
      }
    } catch (error) {
      console.warn(
        "[gateway] Codex external session sync failed:",
        error instanceof Error ? error.message : error,
      );
    } finally {
      state.syncing = false;
      state.idlePolls = appendedCount > 0 || hasMore ? 0 : state.idlePolls + 1;
    }

    return appendedCount;
  }

  private async bootstrapCursor(
    session: RemoteSession,
    state: ExternalSessionSyncState,
  ): Promise<boolean> {
    const increment = await this.deps.importService.loadReplayIncrementByThreadId(
      getProviderSessionId(session),
      {
        archivePath: state.archivePath,
        offset: Number.MAX_SAFE_INTEGER,
        partialLine: "",
        maxBytes: 1,
      },
    );
    if (!increment) {
      return false;
    }

    state.archivePath = increment.archivePath;
    state.offset = increment.nextOffset;
    state.partialLine = "";
    state.parseState = increment.state;
    state.cursorBootstrapped = true;
    this.saveCursor(session, state);
    return true;
  }

  private saveCursor(
    session: RemoteSession,
    state: ExternalSessionSyncState,
  ): void {
    this.deps.externalSyncCursorStore?.upsert(getProviderSessionId(session), {
      archivePath: state.archivePath,
      offset: state.offset,
      partialLine: state.partialLine,
    });
  }

  private collectAgentMessageSemanticKeys(
    entries: { message: ServerMessage }[],
  ): Map<string, number> {
    const semanticKeys = new Map<string, number>();
    for (const entry of entries) {
      const key = agentMessageSemanticDedupeKey(entry.message);
      if (!key) {
        continue;
      }

      const timestampMs = messageTimestampMs(entry.message);
      semanticKeys.set(key, Math.max(semanticKeys.get(key) ?? 0, timestampMs));
    }
    return semanticKeys;
  }

  private refreshAgentMessageSemanticKeys(
    sessionId: string,
    state: ExternalSessionSyncState,
  ): void {
    const recentEntries = this.deps.historyStore.listRecentEntries(
      sessionId,
      EXTERNAL_SYNC_SEMANTIC_DEDUPE_HISTORY_LIMIT,
    );
    for (const [key, timestampMs] of this.collectAgentMessageSemanticKeys(recentEntries)) {
      state.seenAgentMessageSemanticKeys.set(
        key,
        Math.max(state.seenAgentMessageSemanticKeys.get(key) ?? 0, timestampMs),
      );
    }
    this.pruneAgentMessageSemanticKeys(state);
  }

  private rememberAgentMessageSemanticKey(
    state: ExternalSessionSyncState,
    key: string,
    timestampMs: number,
  ): void {
    state.seenAgentMessageSemanticKeys.set(
      key,
      Math.max(state.seenAgentMessageSemanticKeys.get(key) ?? 0, timestampMs),
    );
    this.pruneAgentMessageSemanticKeys(state);
  }

  private pruneAgentMessageSemanticKeys(state: ExternalSessionSyncState): void {
    if (state.seenAgentMessageSemanticKeys.size <= EXTERNAL_SYNC_SEMANTIC_DEDUPE_MAX_KEYS) {
      return;
    }

    const sortedEntries = [...state.seenAgentMessageSemanticKeys.entries()].sort(
      (first, second) => second[1] - first[1],
    );
    state.seenAgentMessageSemanticKeys = new Map(
      sortedEntries.slice(0, EXTERNAL_SYNC_SEMANTIC_DEDUPE_MAX_KEYS),
    );
  }

  private isDuplicateAgentMessage(
    state: ExternalSessionSyncState,
    event: ServerMessage,
    timestampMs: number,
  ): boolean {
    const key = agentMessageSemanticDedupeKey(event);
    if (!key) {
      return false;
    }

    const seenTimestampMs = state.seenAgentMessageSemanticKeys.get(key);
    if (typeof seenTimestampMs !== "number") {
      return false;
    }

    if (timestampMs <= 0 || seenTimestampMs <= 0) {
      return true;
    }

    return (
      Math.abs(timestampMs - seenTimestampMs) <=
      EXTERNAL_SYNC_AGENT_MESSAGE_DEDUPE_WINDOW_MS
    );
  }

  private appendReplayEvents(
    sessionId: string,
    state: ExternalSessionSyncState,
    events: ServerMessage[],
    metadata: {
      latestPrompt?: string;
      modelLabel?: string;
      modelProvider?: string;
    },
  ): number {
    let appendedCount = 0;
    let latestPrompt = normalizeLatestPrompt(metadata.latestPrompt ?? "");
    let newestTimestampMs = state.cursorTimestampMs;
    this.refreshAgentMessageSemanticKeys(sessionId, state);

    for (const event of events) {
      if (event.type === "session-finished") {
        continue;
      }

      const reboundEvent = rebindReplayEvent(event, sessionId);
      const timestampMs = messageTimestampMs(reboundEvent);
      const eventKey = serverMessageDedupeKey(reboundEvent);
      if (timestampMs < state.cursorTimestampMs) {
        continue;
      }
      if (state.seenEventKeys.has(eventKey)) {
        continue;
      }
      if (this.isDuplicateAgentMessage(state, reboundEvent, timestampMs)) {
        continue;
      }

      state.seenEventKeys.add(eventKey);
      const semanticKey = agentMessageSemanticDedupeKey(reboundEvent);
      if (semanticKey) {
        this.rememberAgentMessageSemanticKey(state, semanticKey, timestampMs);
      }
      newestTimestampMs = Math.max(newestTimestampMs, timestampMs);
      if (reboundEvent.type === "session-user-input") {
        latestPrompt = normalizeLatestPrompt(
          String((reboundEvent.payload as { prompt?: unknown }).prompt ?? ""),
        );
      }
      this.deps.emit(reboundEvent);
      appendedCount += 1;
    }

    if (
      appendedCount === 0 &&
      !latestPrompt &&
      !metadata.modelLabel &&
      !metadata.modelProvider
    ) {
      return 0;
    }

    state.cursorTimestampMs = Math.max(state.cursorTimestampMs, newestTimestampMs);
    // 超量时按插入顺序淘汰最旧的一半，而不是整表清空：
    // 清空后紧接着的下一次增量读取若与上次窗口重叠，会把刚处理过的事件重复写入。
    if (state.seenEventKeys.size > 2000) {
      let overflow = state.seenEventKeys.size - 1000;
      for (const key of state.seenEventKeys) {
        if (overflow <= 0) {
          break;
        }
        state.seenEventKeys.delete(key);
        overflow -= 1;
      }
    }

    const currentSession = this.deps.getSessionById(sessionId);
    if (!currentSession) {
      return appendedCount;
    }
    const nextLatestPrompt = latestPrompt ?? currentSession.latestPrompt;
    const nextModelLabel = metadata.modelLabel ?? currentSession.modelLabel;
    const nextModelProvider = metadata.modelProvider ?? currentSession.modelProvider;
    const hasSessionChange =
      appendedCount > 0 ||
      currentSession.latestPrompt !== nextLatestPrompt ||
      currentSession.modelLabel !== nextModelLabel ||
      currentSession.modelProvider !== nextModelProvider;
    if (!hasSessionChange) {
      return appendedCount;
    }

    const nextUpdatedAt =
      newestTimestampMs > 0 ? new Date(newestTimestampMs).toISOString() : nowIso();
    const updatedSession = this.deps.sessionStore.updateSession(
      sessionId,
      (existingSession) => ({
        ...existingSession,
        latestPrompt: nextLatestPrompt,
        modelLabel: nextModelLabel,
        modelProvider: nextModelProvider,
        lastUpdatedAt: nextUpdatedAt,
      }),
    );

    if (updatedSession) {
      this.deps.emitSessionStatus(updatedSession);
    }

    return appendedCount;
  }
}
