import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { MemorySettings, MemoryEntry, MemoryEntryInput, MemoryListQuery, MemoryPage, MemoryProject, MemoryUseInput, MemoryJobInput, MemoryJobFinish, MemoryJobState, MemoryStats, MemoryContextState, MemoryGraphPage, MemoryKind } from "./gateway-memory-types.js";
import { initializeMemorySchema, memoryTokens, memoryMatch, memoryFingerprint, pageBounds } from "./gateway-memory-repository-schema.js";
import { GatewayMemoryJobRepository } from "./gateway-memory-repository-jobs.js";
import { cancelEvidence, indexProjectEvidence } from "./project-memory-repository.js";

const READONLY_DEFAULT_SETTINGS: MemorySettings = {
  mode: "off",
  providerId: null,
  model: null,
  maxContextTokens: 1200,
  maxSessionTokens: 4000,
  monthlyTokenBudget: 0,
  maxInputTokens: 6000,
  maxOutputTokens: 1000,
  revision: 1,
};

export class GatewayMemoryRepository {
  private readonly db: DatabaseSync;
  private readonly jobs: GatewayMemoryJobRepository;
  private readonly readOnly: boolean;
  constructor(databasePath: string, options?: { readOnly?: boolean }) {
    this.readOnly = Boolean(options?.readOnly);
    if (this.readOnly) {
      this.db = new DatabaseSync(databasePath, { readOnly: true });
      this.jobs = new GatewayMemoryJobRepository(this.db, {
        settings: () => this.getSettings(),
        save: () => {
          throw new Error("legacy_memory_readonly");
        },
        suppressed: () => false,
      });
      return;
    }
    if (databasePath !== ":memory:") fs.mkdirSync(path.dirname(databasePath), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(databasePath);
    if (databasePath !== ":memory:") fs.chmodSync(databasePath,0o600);
    initializeMemorySchema(this.db);
    indexProjectEvidence(this.db);
    this.jobs = new GatewayMemoryJobRepository(this.db, {
      settings: () => this.getSettings(),
      save: (input, id, expectedVersion) => this.writeEntry(input, id, expectedVersion),
      suppressed: (input) => this.suppressed(input),
    });
  }
  close(): void { this.db.close(); }
  private transaction<T>(run: () => T): T {
    if (this.readOnly) throw new Error("legacy_memory_readonly");
    this.db.exec("BEGIN IMMEDIATE");
    try { const result = run(); this.db.exec("COMMIT"); return result; }
    catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  getSettings(): MemorySettings {
    if (this.readOnly) {
      try {
        const row = this.db.prepare("SELECT json FROM settings WHERE id=1").get() as { json?: string } | undefined;
        return row?.json ? JSON.parse(row.json) : { ...READONLY_DEFAULT_SETTINGS };
      } catch {
        return { ...READONLY_DEFAULT_SETTINGS };
      }
    }
    return JSON.parse(this.db.prepare("SELECT json FROM settings WHERE id=1").get()!.json as string);
  }
  private bumpRevision(): void {
    const current = this.getSettings();
    current.revision++;
    this.db.prepare("UPDATE settings SET json=? WHERE id=1").run(JSON.stringify(current));
    this.jobs.discardInvalidQueuedJobs();
  }
  updateSettings(patch: Partial<Omit<MemorySettings, "revision">>, expectedRevision: number): MemorySettings {
    return this.transaction(() => {
      const current = this.getSettings();
      if (current.revision !== expectedRevision) throw new Error("memory_conflict");
      const next: MemorySettings = { ...current, ...patch, revision: current.revision + 1 };
      if (!["off","manual","automatic"].includes(next.mode)) throw new Error("memory_settings_invalid");
      for (const key of ["maxContextTokens","maxSessionTokens","monthlyTokenBudget","maxInputTokens","maxOutputTokens"] as const) {
        if (!Number.isSafeInteger(next[key]) || next[key] < 0 || next[key] > 100_000_000) throw new Error("memory_settings_invalid");
      }
      this.db.prepare("UPDATE settings SET json=? WHERE id=1").run(JSON.stringify(next));
      this.jobs.discardInvalidQueuedJobs();
      return next;
    });
  }
  private entry(row: Record<string, unknown>): MemoryEntry {
    const entry: MemoryEntry = JSON.parse(row.json as string);
    const usage = this.db.prepare("SELECT use_count,last_used_at FROM entry_use_totals WHERE entry_id=?").get(entry.id);
    return { ...entry, useCount: Number(usage?.use_count ?? 0), lastUsedAt: (usage?.last_used_at ?? null) as string | null };
  }
  getEntry(id: string): MemoryEntry | null {
    const row = this.db.prepare("SELECT json FROM entries WHERE id=?").get(id);
    return row ? this.entry(row) : null;
  }
  private validateEntry(input: MemoryEntryInput): void {
    if (!["preference","resource","decision","experience","temporary"].includes(input.kind) || !["personal","project"].includes(input.scope) || !input.subject?.trim() || !input.text?.trim() || input.subject.length > 300 || input.text.length > 12_000 || !Array.isArray(input.aliases) || input.aliases.length > 30 || input.aliases.some((alias) => typeof alias !== "string" || alias.length > 200) || !input.source?.eventId || input.source.excerpt.length > 12_000) throw new Error("memory_entry_invalid");
    if ((input.scope === "personal" && input.projectId !== null) || (input.scope === "project" && (!input.projectId || !this.db.prepare("SELECT 1 FROM projects WHERE id=?").get(input.projectId)))) throw new Error("memory_project_invalid");
    if (input.resource && JSON.stringify(input.resource).length > 6000) throw new Error("memory_entry_invalid");
  }
  private writeEntry(input: MemoryEntryInput, id?: string, expectedVersion?: number): MemoryEntry {
    this.validateEntry(input);
    const existing = id ? this.getEntry(id) : null;
    if (id && !existing) throw new Error("memory_not_found");
    if (existing && (expectedVersion === undefined || existing.version !== expectedVersion)) throw new Error("memory_conflict");
    if (!existing && Number(this.db.prepare("SELECT count(*) AS count FROM entries").get()!.count) >= 50_000) throw new Error("memory_capacity_reached");
    const now = new Date().toISOString();
    const entry: MemoryEntry = { ...input, aliases: [...new Set(input.aliases.map((alias) => alias.trim()).filter(Boolean))], id: existing?.id ?? randomUUID(), version: (existing?.version ?? 0) + 1, createdAt: existing?.createdAt ?? now, updatedAt: now, useCount: existing?.useCount ?? 0, lastUsedAt: existing?.lastUsedAt ?? null };
    this.db.prepare("INSERT INTO entries(id,kind,scope,project_id,version,updated_at,json,expires_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,scope=excluded.scope,project_id=excluded.project_id,version=excluded.version,updated_at=excluded.updated_at,json=excluded.json,expires_at=excluded.expires_at").run(entry.id,entry.kind,entry.scope,entry.projectId,entry.version,entry.updatedAt,JSON.stringify(entry),entry.expiresAt ?? null);
    this.db.prepare("DELETE FROM aliases WHERE entry_id=?").run(entry.id);
    for (const alias of [entry.subject,...entry.aliases]) this.db.prepare("INSERT OR IGNORE INTO aliases(alias,entry_id) VALUES(?,?)").run(alias.normalize("NFKC").toLowerCase(),entry.id);
    const rowid = this.db.prepare("SELECT rowid FROM entries WHERE id=?").get(entry.id)!.rowid as number;
    this.db.prepare("DELETE FROM entries_fts WHERE rowid=?").run(rowid);
    this.db.prepare("INSERT INTO entries_fts(rowid,entry_id,tokens) VALUES(?,?,?)").run(rowid,entry.id,memoryTokens([entry.subject,entry.text,...entry.aliases,entry.resource ? JSON.stringify(entry.resource) : ""].join(" ")).join(" "));
    return entry;
  }
  private requireRuntimePolicy(policyRevision?: number): void {
    if (policyRevision === undefined) return;
    // 与写入同事务复核，防止关闭或项目重绑定穿过主线程的 await 边界。
    const current = this.getSettings();
    if (current.revision !== policyRevision || current.mode === "off") throw new Error("memory_policy_changed");
  }
  saveEntry(input: MemoryEntryInput, id?: string, expectedVersion?: number, policyRevision?: number): MemoryEntry {
    return this.transaction(() => {
      this.requireRuntimePolicy(policyRevision);
      if (id) {
        const previous = this.getEntry(id);
        if (previous) this.addTombstone(memoryFingerprint(previous));
      }
      const result = this.writeEntry(input,id,expectedVersion);
      if (id) this.bumpRevision();
      return result;
    });
  }
  private addTombstone(key: string): void { this.db.prepare("INSERT OR IGNORE INTO tombstones(key,created_at) VALUES(?,?)").run(key,new Date().toISOString()); }
  private suppressed(input: MemoryEntryInput): boolean {
    return !!this.db.prepare("SELECT 1 FROM tombstones WHERE key IN (?,?) LIMIT 1").get(`source:${input.source.eventId}`, memoryFingerprint(input));
  }
  forgetEntry(id: string, expectedVersion: number, policyRevision?: number): void {
    this.transaction(() => {
      this.requireRuntimePolicy(policyRevision);
      const entry = this.getEntry(id);
      if (!entry) throw new Error("memory_not_found");
      if (entry.version !== expectedVersion) throw new Error("memory_conflict");
      this.addTombstone(`source:${entry.source.eventId}`);
      this.addTombstone(memoryFingerprint(entry));
      this.addTombstone(`entry:${entry.id}`);
      // 清理同源任务的原文；在途 finish 只更新计量，不把请求快照写回。
      this.jobs.forgetSource(entry.source.eventId);
      this.db.prepare("DELETE FROM entries_fts WHERE rowid=(SELECT rowid FROM entries WHERE id=?)").run(id);
      this.db.prepare("DELETE FROM entries WHERE id=?").run(id);
      this.bumpRevision();
    });
  }
  listEntries(query?: MemoryListQuery): MemoryPage<MemoryEntry> {
    const { limit,offset } = pageBounds(query);
    const filters: string[] = [], args: SQLInputValue[] = [];
    if (query?.kind) { filters.push("e.kind=?"); args.push(query.kind); }
    if (query?.scope) { filters.push("e.scope=?"); args.push(query.scope); }
    if (query?.projectId) { filters.push("e.project_id=?"); args.push(query.projectId); }
    if (query?.query?.trim()) {
      const match = memoryMatch(query.query.slice(0,1000),"AND");
      filters.push("(e.id IN (SELECT entry_id FROM entries_fts WHERE entries_fts MATCH ?) OR e.id IN (SELECT entry_id FROM aliases WHERE alias=?))");
      args.push(match || '"nomatch"',query.query.normalize("NFKC").toLowerCase().trim());
    }
    const where = filters.length ? ` WHERE ${filters.join(" AND ")}` : "";
    const total = Number(this.db.prepare(`SELECT count(*) AS count FROM entries e${where}`).get(...args)!.count);
    const items = this.db.prepare(`SELECT e.json FROM entries e${where} ORDER BY e.updated_at DESC,e.id LIMIT ? OFFSET ?`).all(...args,limit,offset).map((row) => this.entry(row));
    return { items,total,offset,limit };
  }
  graph(query?: MemoryListQuery): MemoryGraphPage {
    const limit = Math.max(1, Math.min(200, Math.trunc(query?.limit ?? 200) || 200));
    const offset = Math.max(0, Math.min(50_000, Math.trunc(query?.offset ?? 0) || 0));
    const now = new Date().toISOString();
    const counts: Record<MemoryKind, number> = { preference: 0, resource: 0, decision: 0, experience: 0, temporary: 0 };
    for (const row of this.db.prepare("SELECT kind,count(*) AS total FROM entries WHERE expires_at IS NULL OR expires_at>? GROUP BY kind").all(now)) counts[row.kind as MemoryKind] = Number(row.total);
    const filters = ["(e.expires_at IS NULL OR e.expires_at>?)"], args: SQLInputValue[] = [now];
    if (query?.kind) { filters.push("e.kind=?"); args.push(query.kind); }
    if (query?.scope) { filters.push("e.scope=?"); args.push(query.scope); }
    if (query?.projectId) { filters.push("e.project_id=?"); args.push(query.projectId); }
    if (query?.query?.trim()) {
      filters.push("(e.id IN (SELECT entry_id FROM entries_fts WHERE entries_fts MATCH ?) OR e.id IN (SELECT entry_id FROM aliases WHERE alias=?))");
      args.push(memoryMatch(query.query.slice(0,1000),"AND") || '"nomatch"', query.query.normalize("NFKC").toLowerCase().trim());
    }
    const where = filters.join(" AND ");
    const total = Number(this.db.prepare(`SELECT count(*) AS total FROM entries e WHERE ${where}`).get(...args)!.total);
    // 只从数据库投影短标题和计数；星系首页不读取/传输完整正文与来源。
    const items = this.db.prepare(`SELECT e.id,e.kind,e.scope,e.project_id,e.updated_at,substr(json_extract(e.json,'$.subject'),1,80) AS subject,coalesce(u.use_count,0) AS use_count FROM entries e LEFT JOIN entry_use_totals u ON u.entry_id=e.id WHERE ${where} ORDER BY e.updated_at DESC,e.id LIMIT ? OFFSET ?`).all(...args,limit,offset).map(row => ({
      id: String(row.id), subject: String(row.subject), kind: row.kind as MemoryKind, scope: row.scope as MemoryEntry["scope"],
      projectId: row.project_id as string | null, updatedAt: String(row.updated_at), useCount: Number(row.use_count),
      importance: (row.kind === "preference" || Number(row.use_count) >= 10 ? "core" : ["resource","decision"].includes(String(row.kind)) || Number(row.use_count) >= 3 ? "important" : "normal") as "core" | "important" | "normal",
    }));
    return { items, total, offset, limit, counts, activeTotal: Object.values(counts).reduce((a,b) => a+b,0) };
  }
  searchEntries(input: { query: string; projectId: string | null; limit?: number }): MemoryEntry[] {
    const limit = Math.max(1,Math.min(30,input.limit ?? 8));
    const scope = "(e.scope='personal' OR (e.scope='project' AND e.project_id=?))";
    const query = input.query.trim().slice(0,1000);
    if (!query) return this.db.prepare("SELECT e.json FROM entries e WHERE e.scope='personal' AND e.kind='preference' ORDER BY e.updated_at DESC LIMIT ?").all(limit).map((row) => this.entry(row)).filter((entry) => !entry.expiresAt || entry.expiresAt > new Date().toISOString());
    const normalized = query.normalize("NFKC").toLowerCase();
    const exact = this.db.prepare(`SELECT e.json FROM aliases a JOIN entries e ON e.id=a.entry_id WHERE ${scope} AND a.alias=? ORDER BY e.updated_at DESC LIMIT ?`).all(input.projectId,normalized,limit).map((row) => this.entry(row));
    const match = memoryMatch(query);
    const searched = match ? this.db.prepare(`SELECT e.json FROM entries_fts JOIN entries e ON e.rowid=entries_fts.rowid WHERE entries_fts MATCH ? AND ${scope} ORDER BY bm25(entries_fts),e.updated_at DESC LIMIT ?`).all(match,input.projectId,limit).map((row) => this.entry(row)) : [];
    return [...new Map([...exact,...searched].filter((entry) => !entry.expiresAt || entry.expiresAt > new Date().toISOString()).map((entry) => [entry.id,entry])).values()].slice(0,limit);
  }
  recordUse(input: MemoryUseInput): void {
    if (input.entries.length > 30 || !input.sessionId || !input.turnId) throw new Error("memory_use_invalid");
    this.transaction(() => {
      for (const reference of input.entries) {
        const entry = this.getEntry(reference.id);
        // 已纠正、遗忘的旧版本不登记为新的成功提供。
        if (!entry || entry.version !== reference.version) continue;
        this.db.prepare("INSERT OR IGNORE INTO uses(session_id,turn_id,entry_id,version,provider_id,created_at) VALUES(?,?,?,?,?,?)").run(input.sessionId,input.turnId,entry.id,entry.version,input.providerId,new Date().toISOString());
      }
    });
  }
  listProjects(): MemoryProject[] { return this.db.prepare("SELECT json FROM projects ORDER BY id LIMIT 100").all().map((row) => JSON.parse(row.json as string)); }
  saveProject(input: { id?: string; name: string; workspacePaths: string[] }): MemoryProject {
    return this.transaction(() => {
      const previous = input.id ? this.db.prepare("SELECT json FROM projects WHERE id=?").get(input.id) : null;
      if (input.id && !previous) throw new Error("memory_project_invalid");
      if (!input.name.trim() || input.name.length > 200 || input.workspacePaths.length > 100) throw new Error("memory_project_invalid");
      if (!previous && this.listProjects().length >= 100) throw new Error("memory_project_capacity_reached");
      const now = new Date().toISOString();
      const project: MemoryProject = { id: input.id ?? randomUUID(), name: input.name.trim(), workspacePaths: [...new Set(input.workspacePaths.map((item) => path.resolve(item)))],createdAt: previous ? JSON.parse(previous.json as string).createdAt : now,updatedAt: now };
      for (const workspacePath of project.workspacePaths) {
        const bound = this.db.prepare("SELECT project_id FROM project_paths WHERE path=?").get(workspacePath);
        if (bound && bound.project_id !== project.id) throw new Error("memory_project_conflict");
      }
      this.db.prepare("INSERT INTO projects(id,json) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json").run(project.id,JSON.stringify(project));
      this.db.prepare("DELETE FROM project_paths WHERE project_id=?").run(project.id);
      for (const workspacePath of project.workspacePaths) this.db.prepare("INSERT INTO project_paths(path,project_id) VALUES(?,?)").run(workspacePath,project.id);
      this.bumpRevision();
      return project;
    });
  }
  bindSession(sessionId: string,projectId: string | null): void {
    this.transaction(() => {
      if (projectId && !this.db.prepare("SELECT 1 FROM projects WHERE id=?").get(projectId)) throw new Error("memory_project_invalid");
      const current = this.db.prepare("SELECT project_id FROM bindings WHERE session_id=?").get(sessionId);
      if (current && current.project_id === projectId) return;
      this.db.prepare("INSERT INTO bindings(session_id,project_id) VALUES(?,?) ON CONFLICT(session_id) DO UPDATE SET project_id=excluded.project_id").run(sessionId,projectId);
      this.bumpRevision();
    });
  }
  resolveProject(sessionId: string,workspacePath?: string): MemoryProject | null {
    const explicit = this.db.prepare("SELECT project_id FROM bindings WHERE session_id=?").get(sessionId);
    const projectId = explicit ? explicit.project_id : workspacePath ? this.db.prepare("SELECT project_id FROM project_paths WHERE path=?").get(path.resolve(workspacePath))?.project_id : null;
    const row = projectId ? this.db.prepare("SELECT json FROM projects WHERE id=?").get(projectId as string) : null;
    return row ? JSON.parse(row.json as string) : null;
  }
  ensureWorkspaceProject(sessionId: string, workspacePath: string): MemoryProject | null {
    if (!path.isAbsolute(workspacePath) || workspacePath.length > 2048) return null;
    return this.transaction(() => {
      const current = this.resolveProject(sessionId, workspacePath);
      // 显式个人范围优先；只使用运行时提供的准确目录，不推断相近项目。
      if (current || this.db.prepare("SELECT 1 FROM bindings WHERE session_id=?").get(sessionId)) return current;
      if (this.listProjects().length >= 100) return null;
      const directory = path.resolve(workspacePath), now = new Date().toISOString();
      const project: MemoryProject = { id: randomUUID(), name: path.basename(directory) || directory, workspacePaths: [directory], createdAt: now, updatedAt: now };
      this.db.prepare("INSERT INTO projects(id,json) VALUES(?,?)").run(project.id,JSON.stringify(project));
      this.db.prepare("INSERT INTO project_paths(path,project_id) VALUES(?,?)").run(directory,project.id);
      // 新目录的首次登记不改变已有归属，不使其他会话的整理任务全部失效。
      return project;
    });
  }
  getContextState(sessionId: string): MemoryContextState | null {
    const row = this.db.prepare("SELECT json FROM context_states WHERE session_id=?").get(sessionId);
    return row ? JSON.parse(row.json as string) : null;
  }
  setContextState(sessionId: string,state: MemoryContextState | null): void {
    if (!state) { this.db.prepare("DELETE FROM context_states WHERE session_id=?").run(sessionId); return; }
    if (state.entries.length > 512 || !Number.isSafeInteger(state.estimatedTokens) || state.estimatedTokens < 0) throw new Error("memory_context_invalid");
    this.db.prepare("INSERT INTO context_states(session_id,json) VALUES(?,?) ON CONFLICT(session_id) DO UPDATE SET json=excluded.json").run(sessionId,JSON.stringify(state));
  }
  enqueueJob(input: MemoryJobInput) { return this.jobs.enqueueJob(input); }
  discardCaptureJobs(captureKey: string) { return this.jobs.discardCaptureJobs(captureKey); }
  cancelProjectEvidence(key: string, latest: boolean) { cancelEvidence(this.db, key, latest, (id, version) => this.forgetEntry(id,version)); }
  claimJob() { return this.jobs.claimJob(); }
  finishJob(input: MemoryJobFinish) { return this.jobs.finishJob(input); }
  listJobs(query?: { limit?: number; offset?: number; state?: MemoryJobState }) { return this.jobs.listJobs(query); }
  recoverJobs() { return this.jobs.recoverJobs(); }
  getStats(): MemoryStats {
    const usage = this.db.prepare("SELECT total_uses,used_entries,last_used_at FROM use_totals WHERE id=1").get()!;
    return { activeEntries: Number(this.db.prepare("SELECT count(*) AS count FROM entries WHERE expires_at IS NULL OR expires_at>?").get(new Date().toISOString())!.count),totalUses: Number(usage.total_uses),usedEntries: Number(usage.used_entries),lastUsedAt: usage.last_used_at as string | null,...this.jobs.stats() };
  }
}
