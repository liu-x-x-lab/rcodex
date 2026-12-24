import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { RemoteSession } from "./session.js";
import { captureTurnFiles, expectedUndoImage } from "./turn-file-undo-capture.js";
import { UndoWorkspaceAccess, canonicalUndoBoundary, imagesEqual, undoHash, type UndoWorkspace } from "./turn-file-undo-files.js";
import { TurnFileUndoGate, overlapsUndoWorkspace } from "./turn-file-undo-gate.js";
import { TurnFileUndoStore, undoRecordKey } from "./turn-file-undo-store.js";
import { TurnFileUndoError, UNDO_LIMITS, type UndoAction, type UndoImage, type UndoPreview, type UndoRecord } from "./turn-file-undo-types.js";

interface ActiveTurn { session: RemoteSession; turnId: string; diff: string; reason?: string; startedAt: number; hasDiff: boolean }
interface PendingCapture { turn: ActiveTurn; root: Promise<string>; task: Promise<void>; finish: () => void; started: boolean }
interface UndoDependencies {
  store: TurnFileUndoStore; access: UndoWorkspaceAccess;
  getSession: (id: string) => RemoteSession | undefined; listSessions: () => RemoteSession[];
  onError?: (code: string) => void;
}
const live = (session: RemoteSession): boolean => ["starting", "running", "waiting-approval"].includes(session.status);
const errorCode = (error: unknown): string => error instanceof TurnFileUndoError ? error.code : "storage_error";

export class TurnFileUndoService {
  private readonly gate = new TurnFileUndoGate();
  private readonly active = new Map<string, ActiveTurn>();
  private readonly pending = new Map<string, PendingCapture>();
  private readonly tokenSecret = randomBytes(32);
  private activeBytes = 0;
  private ioCount = 0;
  constructor(private readonly deps: UndoDependencies) {}

  /** 只接实时原始事件；历史恢复必须在调用方跳过，不能拿今天的文件重拍旧记录。 */
  observe(session: RemoteSession, method: string, params: Record<string, unknown>): void {
    if (method !== "turn/started" && method !== "turn/diff/updated" && method !== "turn/completed") return;
    if ((session.provider ?? "codex") !== "codex" || session.sessionType === "assistant") return;
    const turn = params.turn as Record<string, unknown> | undefined;
    const turnId = typeof params.turnId === "string" ? params.turnId : typeof turn?.id === "string" ? turn.id : "";
    if (!turnId || turnId.length > 128) return;
    const key = undoRecordKey(session.id, turnId);
    if (method === "turn/started") {
      // 只清理已明确终态或已进入另一轮的遗留事件，不按时长误删长任务。
      for (const [oldKey, old] of this.active) {
        const current = this.deps.getSession(old.session.id);
        if (oldKey !== key && (!current || !live(current) || (old.session.id === session.id && old.turnId !== turnId))) {
          this.activeBytes -= Buffer.byteLength(old.diff); this.active.delete(oldKey);
        }
      }
      if (!this.active.has(key) && this.active.size < 64 && session.lastCompletedTurnId !== turnId) {
        this.active.set(key, { session: { ...session }, turnId, diff: "", startedAt: Date.now(), hasDiff: false });
      }
      return;
    }
    const active = this.active.get(key);
    if (!active) return;
    if (method === "turn/diff/updated") {
      this.activeBytes -= Buffer.byteLength(active.diff); active.diff = ""; active.hasDiff = true;
      if (typeof params.diff !== "string") active.reason = "incomplete";
      else if (Buffer.byteLength(params.diff) > UNDO_LIMITS.diffBytes || this.activeBytes + Buffer.byteLength(params.diff) > UNDO_LIMITS.activeDiffBytes) active.reason = "too_large";
      else if (!active.reason) { active.diff = params.diff; this.activeBytes += Buffer.byteLength(active.diff); }
    }
    if (method !== "turn/completed") return;
    this.active.delete(key);
    if (this.pending.has(key) || this.pending.size >= UNDO_LIMITS.pendingCaptures) {
      this.activeBytes -= Buffer.byteLength(active.diff); this.deps.onError?.("capture_queue_full"); return;
    }
    let finish!: () => void;
    const task = new Promise<void>((resolve) => { finish = resolve; });
    const root = canonicalUndoBoundary(active.session.workspacePath);
    root.catch(() => undefined);
    this.pending.set(key, { turn: active, root, task, finish, started: false });
    this.pump();
  }

  private pump(): void {
    for (const [key, item] of this.pending) {
      if (this.ioCount >= 2) return;
      if (item.started) continue;
      item.started = true; this.ioCount++;
      void this.capture(item.turn).catch((error) => this.deps.onError?.(errorCode(error))).finally(() => {
        this.activeBytes -= Buffer.byteLength(item.turn.diff);
        this.ioCount--; this.pending.delete(key); item.finish(); this.pump();
      });
    }
  }

  private async capture(turn: ActiveTurn): Promise<void> {
    const { session, turnId } = turn;
    const unpin = this.deps.store.pin(session.id, turnId);
    let release: (() => void) | undefined;
    const record: UndoRecord = { version: 1, sessionId: session.id, turnId, workspacePath: session.workspacePath,
      workspaceIdentity: "", createdAt: turn.startedAt, updatedAt: Date.now(), revision: 1,
      state: "ready", files: [], changes: [], receipts: [] };
    try {
      // 读取已有记录失败时不能用新的 unavailable 记录覆盖原操作日志。
      if (await this.deps.store.get(session.id, turnId)) return;
      let contents = new Map<string, Buffer>();
      try {
        if (turn.reason || !turn.hasDiff) throw new TurnFileUndoError(turn.reason ?? "incomplete");
        const workspace = await this.deps.access.resolve(session.workspacePath);
        release = this.gate.enter(workspace.root, "write");
        await this.assertIdle(workspace.root, { sessionId: session.id, turnId });
        contents = await captureTurnFiles(record, turn.diff, workspace, this.deps.access);
        await this.assertIdle(workspace.root, { sessionId: session.id, turnId });
      } catch (error) {
        record.state = "unavailable"; record.reason = errorCode(error); record.files = []; record.changes = [];
        contents.clear();
      }
      await this.deps.store.save(record, contents);
    } finally { release?.(); unpin(); }
  }

  /** 复用启动/撤销互斥，避免检查空闲与移除工作树之间启动新会话。 */
  async withIdleWorkspace(root: string, cutoff: number, work: () => Promise<void>): Promise<void> {
    const release = this.gate.enter(root, "write");
    try {
      for (const item of this.pending.values()) if (overlapsUndoWorkspace(root, await item.root)) return;
      await this.assertNoInterrupted(root);
      for (const session of this.deps.listSessions()) {
        if (!session.workspacePath || (!live(session) && Date.parse(session.lastUpdatedAt) <= cutoff)) continue;
        if (overlapsUndoWorkspace(root, await canonicalUndoBoundary(session.workspacePath))) return;
      }
      await work();
    } finally { release(); }
  }

  async beginRun(workspacePath: string): Promise<() => void> {
    const root = await canonicalUndoBoundary(workspacePath);
    // 保存结束记录通常只需几次文件读取；同一工作区的下一轮等待记录就绪，避免跨轮拍摄。
    for (const item of [...this.pending.values()]) {
      const target = await item.root.catch(() => "");
      if (target && overlapsUndoWorkspace(root, target)) await item.task;
    }
    const release = this.gate.enter(root, "run");
    try { await this.assertNoInterrupted(root); return release; }
    catch (error) { release(); throw error; }
  }

  private async assertNoInterrupted(root: string, except?: UndoRecord): Promise<void> {
    for (const record of await this.deps.store.interruptedRecords()) {
      if (except?.sessionId === record.sessionId && except.turnId === record.turnId) continue;
      if (overlapsUndoWorkspace(root, record.workspacePath)) throw new TurnFileUndoError("interrupted");
    }
  }

  private async assertIdle(root: string, completing?: { sessionId: string; turnId: string }): Promise<void> {
    for (const session of this.deps.listSessions()) {
      if (!live(session) || session.sessionType === "assistant" || !session.workspacePath) continue;
      if (completing?.sessionId === session.id && (!session.activeTurnId || session.activeTurnId === completing.turnId)) continue;
      const target = await canonicalUndoBoundary(session.workspacePath).catch(() => "");
      if (target && overlapsUndoWorkspace(root, target)) throw new TurnFileUndoError("workspace_busy");
    }
  }

  private async withRecord<T>(sessionId: string, turnId: string, work: (record: UndoRecord, workspace: UndoWorkspace) => Promise<T>): Promise<T> {
    if (this.ioCount >= 2) throw new TurnFileUndoError("workspace_busy", 429);
    this.ioCount++;
    const unpin = this.deps.store.pin(sessionId, turnId);
    let release: (() => void) | undefined;
    try {
      const record = await this.deps.store.get(sessionId, turnId);
      if (!record) throw new TurnFileUndoError("record_missing");
      if (record.state === "unavailable") throw new TurnFileUndoError(record.reason ?? "incomplete");
      const current = this.deps.getSession(sessionId);
      if (!current) throw new TurnFileUndoError("record_missing", 404);
      const workspace = await this.deps.access.resolve(current.workspacePath);
      if (workspace.root !== record.workspacePath || workspace.identity !== record.workspaceIdentity) throw new TurnFileUndoError("unsafe_path");
      release = this.gate.enter(workspace.root, "write");
      await this.assertIdle(workspace.root);
      await this.assertNoInterrupted(workspace.root, record);
      return await work(record, workspace);
    } finally { release?.(); unpin(); this.ioCount--; this.pump(); }
  }

  private async inspect(record: UndoRecord, workspace: UndoWorkspace): Promise<{ observed: Array<UndoImage | null>; conflicts: Set<string> }> {
    const observed: Array<UndoImage | null> = [], conflicts = new Set<string>();
    for (const file of record.files) {
      const current = (await this.deps.access.read(workspace, file.path))?.image ?? null;
      observed.push(current);
      const valid = record.state === "applying" ? imagesEqual(current, file.before) || imagesEqual(current, file.after)
        : imagesEqual(current, expectedUndoImage(record, file));
      if (!valid) conflicts.add(file.path);
    }
    return { observed, conflicts };
  }

  private action(record: UndoRecord): UndoAction {
    if (record.state === "applying") {
      if (!record.operation || !["ready", "undone"].includes(record.operation.origin)) throw new TurnFileUndoError("storage_error");
      return "recover";
    }
    return record.state === "undone" ? "redo" : "undo";
  }

  private token(record: UndoRecord, action: UndoAction, observed: Array<UndoImage | null>): string {
    const body = Buffer.from(JSON.stringify({ key: undoRecordKey(record.sessionId, record.turnId), revision: record.revision,
      action, digest: undoHash(JSON.stringify(observed)), expires: Date.now() + UNDO_LIMITS.previewMs })).toString("base64url");
    return `${body}.${createHmac("sha256", this.tokenSecret).update(body).digest("base64url")}`;
  }

  private checkToken(token: string, record: UndoRecord, action: UndoAction, observed: Array<UndoImage | null>): void {
    try {
      const [body, encoded, extra] = token.split(".");
      const signature = Buffer.from(encoded ?? "", "base64url");
      const actual = createHmac("sha256", this.tokenSecret).update(body ?? "").digest();
      if (extra || signature.length !== actual.length || !timingSafeEqual(signature, actual)) throw new Error();
      const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
      if (data.key !== undoRecordKey(record.sessionId, record.turnId) || data.revision !== record.revision
        || data.action !== action || !Number.isFinite(data.expires) || data.expires < Date.now()
        || data.digest !== undoHash(JSON.stringify(observed))) throw new Error();
    } catch { throw new TurnFileUndoError("expired_preview"); }
  }

  private async view(record: UndoRecord, workspace: UndoWorkspace): Promise<UndoPreview> {
    const { observed, conflicts } = await this.inspect(record, workspace);
    const action = this.action(record);
    const reason = conflicts.size ? "conflict" : record.state === "applying" ? "interrupted" : undefined;
    return { sessionId: record.sessionId, turnId: record.turnId, state: record.state,
      completedRequestIds: record.receipts.map((receipt) => receipt.requestId),
      action: conflicts.size ? null : action, ...(conflicts.size ? {} : { token: this.token(record, action, observed) }),
      ...(reason ? { reason, message: new TurnFileUndoError(reason).message } : {}),
      files: record.changes.map((file) => ({ ...file, conflict: conflicts.has(file.path) || Boolean(file.previousPath && conflicts.has(file.previousPath)) })) };
  }

  async preview(sessionId: string, turnId: string): Promise<UndoPreview> {
    const session = this.deps.getSession(sessionId);
    if (!session) throw new TurnFileUndoError("record_missing", 404);
    let reason = (session.provider ?? "codex") !== "codex" ? "unsupported_provider" : undefined;
    if (this.pending.has(undoRecordKey(sessionId, turnId))) reason = "recording";
    try {
      if (reason) throw new TurnFileUndoError(reason);
      return await this.withRecord(sessionId, turnId, (record, workspace) => this.view(record, workspace));
    } catch (error) {
      if (!(error instanceof TurnFileUndoError)) throw error;
      return { sessionId, turnId, state: error.code === "recording" ? "recording" : "unavailable", action: null,
        reason: error.code, message: error.message, files: [] };
    }
  }

  async execute(input: { sessionId: string; turnId: string; action: UndoAction; token: string; requestId: string }): Promise<UndoPreview> {
    if (!/^[A-Za-z\d_-]{16,100}$/.test(input.requestId) || !["undo", "redo", "recover"].includes(input.action)
      || typeof input.token !== "string" || input.token.length > 2048) throw new TurnFileUndoError("invalid_request", 400);
    return this.withRecord(input.sessionId, input.turnId, async (record, workspace) => {
      const receipt = record.receipts.find((r) => r.requestId === input.requestId);
      if (receipt) {
        if (receipt.action !== input.action) throw new TurnFileUndoError("request_conflict");
        return this.view(record, workspace);
      }
      if (this.action(record) !== input.action) throw new TurnFileUndoError("expired_preview");
      const { observed, conflicts } = await this.inspect(record, workspace);
      if (conflicts.size) throw new TurnFileUndoError("conflict");
      this.checkToken(input.token, record, input.action, observed);
      const previousState = record.state;
      const previousOperation = record.operation;
      const origin = record.state === "applying" ? record.operation!.origin : record.state as "ready" | "undone";
      const destination = input.action === "recover" ? origin : input.action === "undo" ? "undone" : "ready";
      const desired = record.files.map((file) => destination === "undone" ? file.before : file.after);
      const targets: Array<Buffer | null> = [], originals: Array<Buffer | null> = [];
      for (let i = 0; i < record.files.length; i++) {
        targets.push(await this.deps.store.image(record, desired[i]));
        originals.push(await this.deps.store.image(record, observed[i]));
      }
      record.state = "applying"; record.operation = { requestId: input.requestId, action: input.action, origin };
      record.revision++; record.updatedAt = Date.now();
      await this.deps.store.save(record);
      const attempted: number[] = [];
      let finalizing = false;
      try {
        for (let i = 0; i < record.files.length; i++) {
          if (imagesEqual(observed[i], desired[i])) continue;
          await this.assertIdle(workspace.root);
          attempted.push(i);
          await this.deps.access.write(workspace, record.files[i].path, observed[i], desired[i], targets[i]);
        }
        await this.assertIdle(workspace.root);
        for (let i = 0; i < record.files.length; i++) {
          if (!imagesEqual((await this.deps.access.read(workspace, record.files[i].path))?.image ?? null, desired[i])) throw new TurnFileUndoError("conflict");
        }
        finalizing = true;
        record.state = destination; delete record.operation; record.revision++; record.updatedAt = Date.now();
        record.receipts = [...record.receipts, { requestId: input.requestId, action: input.action }].slice(-16);
        await this.deps.store.save(record);
      } catch (error) {
        // 最终日志可能已原子替换成功。此时不能回滚文件，否则磁盘会出现“已完成但内容被回退”。
        // 保留目标文件；重读日志后，要么看到完成回执，要么仍是 applying，可显式恢复。
        if (finalizing) throw new TurnFileUndoError("storage_error");
        let restored = true;
        for (const i of attempted.reverse()) {
          try {
            const current = (await this.deps.access.read(workspace, record.files[i].path))?.image ?? null;
            if (imagesEqual(current, observed[i])) continue;
            if (!imagesEqual(current, desired[i])) { restored = false; continue; }
            await this.deps.access.write(workspace, record.files[i].path, desired[i], observed[i], originals[i]);
          } catch { restored = false; }
        }
        record.state = restored ? previousState : "applying";
        record.receipts = record.receipts.filter((r) => r.requestId !== input.requestId);
        record.operation = restored ? previousOperation : { requestId: input.requestId, action: input.action, origin };
        record.revision++; record.updatedAt = Date.now();
        await this.deps.store.save(record).catch(() => undefined);
        throw new TurnFileUndoError(restored ? errorCode(error) : "interrupted");
      }
      return this.view(record, workspace);
    });
  }

  async deleteSession(sessionId: string, removeSession?: () => void): Promise<void> {
    const session = this.deps.getSession(sessionId);
    if ([...this.pending.values()].some((p) => p.turn.session.id === sessionId) || (session && live(session))) throw new TurnFileUndoError("workspace_busy");
    const release = session?.workspacePath ? this.gate.enter(await canonicalUndoBoundary(session.workspacePath), "write") : undefined;
    try {
      await this.deps.store.deleteSession(sessionId);
      removeSession?.();
      for (const [key, turn] of this.active) {
        if (turn.session.id === sessionId) { this.activeBytes -= Buffer.byteLength(turn.diff); this.active.delete(key); }
      }
    } finally { release?.(); }
  }
  async flush(): Promise<void> {
    while (this.pending.size) await Promise.all([...this.pending.values()].map((p) => p.task));
    await this.deps.store.flush();
  }
}
