import fs from "node:fs/promises";
import path from "node:path";
import { readBoundedFile, syncUndoDirectory, undoHash, writeUndoJson } from "./turn-file-undo-files.js";
import { TurnFileUndoError, UNDO_LIMITS, type UndoImage, type UndoRecord, type UndoState } from "./turn-file-undo-types.js";

interface StoredEntry { bytes: number; contentBytes: number; updatedAt: number; state: UndoState; sessionId: string }
type StoredIndex = Record<string, StoredEntry>;
const validHash = (value: unknown): value is string => typeof value === "string" && /^[a-f\d]{64}$/.test(value);
export const undoRecordKey = (sessionId: string, turnId: string): string => undoHash(`${sessionId}\0${turnId}`);

/** 内容与小型操作日志分开保存；更新状态不重复写入整份源码。 */
export class TurnFileUndoStore {
  private index: StoredIndex = {};
  private tail: Promise<unknown> = Promise.resolve();
  private readonly pinned = new Map<string, number>();
  private needsReload = true;
  constructor(readonly root: string, private readonly limits: { bytes: number; records: number; retentionMs: number } = {
    bytes: UNDO_LIMITS.storeBytes, records: UNDO_LIMITS.records, retentionMs: UNDO_LIMITS.retentionMs,
  }) {}

  pin(sessionId: string, turnId: string): () => void {
    const key = undoRecordKey(sessionId, turnId);
    this.pinned.set(key, (this.pinned.get(key) ?? 0) + 1);
    return () => { const count = (this.pinned.get(key) ?? 1) - 1; if (count) this.pinned.set(key, count); else this.pinned.delete(key); };
  }

  private async initialize(readOnly: boolean): Promise<void> {
    if (!readOnly) await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    const stat = await fs.lstat(this.root).catch(error => {
      if (readOnly && error.code === "ENOENT" && !Object.keys(this.index).length) return undefined;
      throw error;
    });
    if (!stat) return;
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new TurnFileUndoError("storage_error");
    if (!readOnly) {
      await fs.chmod(this.root, 0o700);
      await syncUndoDirectory(path.dirname(this.root));
    }
    const indexBytes = await readBoundedFile(path.join(this.root, "index.json"), 1024 * 1024).catch((error) => {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
      throw new TurnFileUndoError("storage_error");
    });
    if (!indexBytes && Object.keys(this.index).length) throw new TurnFileUndoError("storage_error");
    try {
      const raw = indexBytes ? JSON.parse(indexBytes.toString("utf8")) as StoredIndex : {};
      if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length > 1024) throw new Error("invalid index");
      for (const [key, entry] of Object.entries(raw)) {
        if (!validHash(key) || !entry || !Number.isFinite(entry.bytes) || entry.bytes < 0
          || !Number.isFinite(entry.contentBytes) || entry.contentBytes < 0 || !Number.isFinite(entry.updatedAt)
          || !["ready", "undone", "applying", "unavailable"].includes(entry.state) || typeof entry.sessionId !== "string") throw new Error("invalid entry");
        // 索引先保护 applying，操作记录随后落盘；结束则反序。只用已落盘记录解除保护。
        if (entry.state === "applying") {
          const record = await this.readRecord(key);
          entry.state = record.state;
          entry.bytes = entry.contentBytes + Buffer.byteLength(JSON.stringify(record));
        }
      }
      this.index = raw;
    } catch { throw new TurnFileUndoError("storage_error"); }
    if (readOnly) return;
    const directory = await fs.opendir(this.root);
    for await (const item of directory) {
      if ((validHash(item.name) && !this.index[item.name]) || /^index\.json\.tmp-/.test(item.name)) {
        await fs.rm(path.join(this.root, item.name), { recursive: true, force: true });
      }
    }
    await this.prune();
    if (!indexBytes) await this.persistIndex(this.index);
  }

  private async serialized<T>(work: () => Promise<T>): Promise<T> {
    const task = this.tail.then(async () => {
      if (this.needsReload) {
        await this.initialize(false);
        this.needsReload = false;
      }
      return work();
    });
    this.tail = task.catch(() => undefined);
    return task;
  }

  private async readRecord(key: string): Promise<UndoRecord> {
    const directory = path.join(this.root, key);
    if (!(await fs.lstat(directory)).isDirectory()) throw new TurnFileUndoError("storage_error");
    const record = JSON.parse((await readBoundedFile(path.join(directory, "record.json"), 256 * 1024)).toString("utf8")) as UndoRecord;
    if (record.version !== 1 || undoRecordKey(record.sessionId, record.turnId) !== key
      || !Array.isArray(record.files) || record.files.length > UNDO_LIMITS.files * 2
      || !Array.isArray(record.changes) || record.changes.length > UNDO_LIMITS.files
      || !Array.isArray(record.receipts) || record.receipts.length > 16
      || !Number.isSafeInteger(record.revision) || !["ready", "undone", "applying", "unavailable"].includes(record.state)
      || typeof record.workspacePath !== "string" || typeof record.workspaceIdentity !== "string") throw new TurnFileUndoError("storage_error");
    return record;
  }

  async get(sessionId: string, turnId: string): Promise<UndoRecord | undefined> {
    return this.serialized(async () => {
      const key = undoRecordKey(sessionId, turnId), entry = this.index[key];
      if (!entry || (entry.state !== "applying" && entry.updatedAt < Date.now() - this.limits.retentionMs)) return undefined;
      return this.readRecord(key);
    });
  }

  async image(record: UndoRecord, image: UndoImage | null): Promise<Buffer | null> {
    if (!image) return null;
    if (!validHash(image.sha256) || !Number.isSafeInteger(image.bytes) || image.bytes < 0 || image.bytes > UNDO_LIMITS.fileBytes
      || !Number.isInteger(image.mode) || image.mode < 0 || image.mode > 0o777) throw new TurnFileUndoError("storage_error");
    const bytes = await readBoundedFile(path.join(this.root, undoRecordKey(record.sessionId, record.turnId), `${image.sha256}.blob`), UNDO_LIMITS.fileBytes);
    if (bytes.length !== image.bytes || undoHash(bytes) !== image.sha256) throw new TurnFileUndoError("storage_error");
    return bytes;
  }

  private async persistIndex(next: StoredIndex): Promise<void> {
    // 落盘错误可能发生于 rename 之后；下一次访问先从磁盘恢复，禁止沿用旧索引。
    try { await writeUndoJson(path.join(this.root, "index.json"), next); this.index = next; }
    catch { this.needsReload = true; throw new TurnFileUndoError("storage_error"); }
  }

  async save(record: UndoRecord, contents?: Map<string, Buffer>): Promise<void> {
    return this.serialized(async () => {
      const key = undoRecordKey(record.sessionId, record.turnId), existing = this.index[key];
      if (contents ? Boolean(existing) : !existing) throw new TurnFileUndoError("storage_error");
      const directory = path.join(this.root, key);
      let contentBytes = existing?.contentBytes ?? 0;
      const recordBytes = Buffer.byteLength(JSON.stringify(record));
      if (recordBytes > 256 * 1024) throw new TurnFileUndoError("too_large");
      if (contents) {
        for (const [hash, content] of contents) {
          contentBytes += content.length;
          if (!validHash(hash) || undoHash(content) !== hash || content.length > UNDO_LIMITS.fileBytes || contentBytes > UNDO_LIMITS.turnBytes) throw new TurnFileUndoError("too_large");
        }
      }
      const entry: StoredEntry = { bytes: contentBytes + recordBytes, contentBytes, updatedAt: record.updatedAt, state: record.state, sessionId: record.sessionId };
      await this.prune(key, entry.bytes);
      let registered = Boolean(existing);
      try {
        if (contents) {
          await fs.mkdir(directory, { mode: 0o700 });
          for (const [hash, content] of contents) {
            const handle = await fs.open(path.join(directory, `${hash}.blob`), "wx", 0o600);
            try { await handle.writeFile(content); await handle.sync(); } finally { await handle.close(); }
          }
        } else if (!(await fs.lstat(directory)).isDirectory()) throw new TurnFileUndoError("storage_error");
        if (record.state === "applying") await this.persistIndex({ ...this.index, [key]: entry });
        await writeUndoJson(path.join(directory, "record.json"), record);
        await syncUndoDirectory(this.root);
        // 先保存内容与记录，最后登记；索引失败时保留目录，交由下次访问核验。
        registered = true;
        await this.persistIndex({ ...this.index, [key]: entry });
      } catch (error) {
        if (!registered && !this.needsReload) await fs.rm(directory, { recursive: true, force: true });
        throw error;
      }
    });
  }

  private async prune(incoming?: string, incomingBytes = 0): Promise<void> {
    const ordered = Object.entries(this.index).sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    let bytes = ordered.reduce((sum, [key, entry]) => sum + (key === incoming ? 0 : entry.bytes), incomingBytes);
    let count = ordered.length + (incoming && !this.index[incoming] ? 1 : 0);
    const removed: string[] = [];
    for (const [key, entry] of ordered) {
      if (key === incoming || entry.state === "applying" || this.pinned.has(key)) continue;
      if (entry.updatedAt >= Date.now() - this.limits.retentionMs && bytes <= this.limits.bytes && count <= this.limits.records) continue;
      removed.push(key); bytes -= entry.bytes; count--;
    }
    if (incoming && (bytes > this.limits.bytes || count > this.limits.records)) throw new TurnFileUndoError("too_large");
    await this.remove(removed);
  }

  private async remove(keys: string[]): Promise<void> {
    if (!keys.length) return;
    const next = { ...this.index };
    for (const key of keys) delete next[key];
    // 先解除索引引用，再移除内容；中断最多留下可清理的孤立目录。
    await this.persistIndex(next);
    for (const key of keys) await fs.rm(path.join(this.root, key), { recursive: true, force: true });
    await syncUndoDirectory(this.root);
  }

  async interruptedRecords(): Promise<UndoRecord[]> {
    // 发消息只需核验中断记录，满盘时不能依赖索引重写或清理成功。
    const task = this.tail.then(async () => {
      if (this.needsReload) await this.initialize(true);
      const records: UndoRecord[] = [];
      for (const [key, entry] of Object.entries(this.index)) {
        if (entry.state === "applying") records.push(await this.readRecord(key));
      }
      return records;
    });
    this.tail = task.catch(() => undefined);
    return task;
  }

  async deleteSession(sessionId: string): Promise<void> {
    return this.serialized(async () => {
      const keys = Object.entries(this.index).filter(([, entry]) => entry.sessionId === sessionId);
      if (keys.some(([key, entry]) => this.pinned.has(key) || entry.state === "applying")) throw new TurnFileUndoError("workspace_busy");
      await this.remove(keys.map(([key]) => key));
    });
  }

  async flush(): Promise<void> { await this.serialized(async () => undefined); }
}
