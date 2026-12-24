import type { ComputerUseSnapshot } from "./computer-use/computer-use-session.js";
import type { RemoteSession } from "./session.js";

export class SessionStore {
  // 运行时可读写启动中的快照，列表和持久化在首轮确认前仍只看到原草稿。
  private readonly staged = new Map<string, RemoteSession>();

  committedSession(id: string) { return this.sessions.get(id); }

  isStaging(id: string) { return this.staged.has(id); }

  stageDraft(draft: RemoteSession) {
    this.staged.set(draft.id, draft);
    return (commit: boolean) => {
      const current = this.staged.get(draft.id);
      this.staged.delete(draft.id);
      if (commit && current) this.saveSession(current);
    };
  }

  // 只索引暂存会话，查重和巡检无需遍历历史会话。
  private readonly drafts = new Map<string, RemoteSession>();

  listDrafts() { return Array.from(this.drafts.values()); }

  private setSession(id: string, session: RemoteSession) {
    this.sessions.set(id, session);
    if (session.pendingFirstTurn) this.drafts.set(id, session);
    else this.drafts.delete(id);
  }

  private readonly sessions = new Map<string, RemoteSession>();

  constructor(
    seedSessions: RemoteSession[],
    private readonly onChange?: (sessions: RemoteSession[]) => void,
  ) {
    for (const session of seedSessions) {
      // Computer Use 的租约不持久化，重启后状态一律收敛为失败。
      this.setSession(session.id, session.computerUse ? { ...session, computerUseSessionId: undefined, computerUse: {
        ...session.computerUse, status: ["completed", "failed", "expired", "stopped"].includes(session.computerUse.status)
          ? session.computerUse.status : "failed", control: "none", sensitiveInput: false,
      } } : session);
    }
  }

  listSessions(): RemoteSession[] {
    return Array.from(this.sessions.values());
  }

  getSessionById(sessionId: string): RemoteSession | undefined {
    return this.staged.get(sessionId) ?? this.sessions.get(sessionId);
  }

  saveSession(session: RemoteSession): RemoteSession {
    if (this.staged.has(session.id)) { this.staged.set(session.id, session); return session; }
    this.setSession(session.id, session);
    this.notifyChange();
    return session;
  }

  updateSession(sessionId: string, updater: (existingSession: RemoteSession) => RemoteSession): RemoteSession | undefined {
    const existingSession = this.getSessionById(sessionId);

    if (!existingSession) {
      return undefined;
    }

    const nextSession = updater(existingSession);
    if (this.staged.has(sessionId)) { this.staged.set(sessionId, nextSession); return nextSession; }
    this.setSession(sessionId, nextSession);
    this.notifyChange();
    return nextSession;
  }

  /**
   * 对一批会话执行内存更新，并把最终快照一次性交给持久化层。
   * 返回 undefined 表示当前会话无需修改，可避免启动迁移产生无效写入。
   */
  updateSessions(
    updater: (existingSession: RemoteSession) => RemoteSession | undefined,
  ): RemoteSession[] {
    const updatedSessions: RemoteSession[] = [];
    for (const [sessionId, existingSession] of this.sessions) {
      const nextSession = updater(existingSession);
      if (!nextSession || nextSession === existingSession) {
        continue;
      }
      this.setSession(sessionId, nextSession);
      updatedSessions.push(nextSession);
    }
    if (updatedSessions.length > 0) {
      this.notifyChange();
    }
    return updatedSessions;
  }

  deleteSession(sessionId: string): boolean {
    const deleted = this.sessions.delete(sessionId);
    if (deleted) {
      this.drafts.delete(sessionId);
      this.notifyChange();
    }
    return deleted;
  }

  updateComputerUseSnapshot(sessionId: string, snapshot: ComputerUseSnapshot): void {
    if (snapshot.gatewaySessionId !== sessionId) return;
    // 显式逐字段投影，禁止调用方夹带 leaseId、键盘事件或截图进入持久化层。
    this.updateSession(sessionId, session => {
      const terminal = ["completed", "failed", "expired", "stopped"].includes(snapshot.status);
      if (session.computerUseSessionId && session.computerUseSessionId !== snapshot.sessionId) return session;
      return { ...session, computerUseSessionId: terminal ? undefined : snapshot.sessionId, computerUse: {
        sessionId: snapshot.sessionId, gatewaySessionId: sessionId, status: snapshot.status,
        control: snapshot.control, expiresAt: snapshot.expiresAt, sensitiveInput: snapshot.sensitiveInput,
        ...(snapshot.reason ? { reason: snapshot.reason } : {}),
        ...(snapshot.summary ? { summary: snapshot.summary } : {}),
      } };
    });
  }

  private notifyChange(): void {
    this.onChange?.(this.listSessions());
  }
}
