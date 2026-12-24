import fs from "node:fs";
import { Worker } from "node:worker_threads";
import type { LegacyMemoryMode } from "./memory-bridge/memory-governance-types.js";
import type { MemoryStoreApi, MemorySettings, MemoryListQuery, MemoryEntryInput, MemoryUseInput, MemoryJobInput, MemoryJobFinish, MemoryJobState, MemoryContextState } from "./gateway-memory-types.js";

const DEFAULT_OFF_SETTINGS: MemorySettings = {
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

function emptyReadFallback<K extends keyof MemoryStoreApi>(method: K, args: unknown[]): unknown {
  if (method === "getSettings") return { ...DEFAULT_OFF_SETTINGS };
  if (method === "listEntries") {
    const query = (args[0] as MemoryListQuery | undefined) ?? {};
    return { items: [], total: 0, offset: query.offset ?? 0, limit: query.limit ?? 20 };
  }
  if (method === "graph") {
    const query = (args[0] as MemoryListQuery | undefined) ?? {};
    return {
      items: [],
      total: 0,
      offset: query.offset ?? 0,
      limit: query.limit ?? 200,
      counts: { preference: 0, resource: 0, decision: 0, experience: 0, temporary: 0 },
    };
  }
  if (method === "getEntry" || method === "resolveProject" || method === "getContextState") return null;
  if (method === "listProjects" || method === "searchEntries" || method === "listJobs") return [];
  if (method === "getStats") {
    return { activeEntries: 0, totalUses: 0, usedEntries: 0, lastUsedAt: null, queuedJobs: 0, runningJobs: 0, failedJobs: 0 };
  }
  if (method === "close") return undefined;
  return null;
}

const READONLY_READ_METHODS = new Set<keyof MemoryStoreApi>([
  "close",
  "getSettings",
  "listEntries",
  "graph",
  "getEntry",
  "searchEntries",
  "getStats",
  "listProjects",
  "resolveProject",
  "getContextState",
  "listJobs",
]);

/** SQLite 只在专用线程访问，HTTP 请求线程只传递有界参数与结果。 */
export class GatewayMemoryStore implements MemoryStoreApi {
  private readonly worker: Worker | null;
  private readonly mode: LegacyMemoryMode;
  private readonly initialized: Promise<void>;
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private sequence = 0;
  private closed = false;
  private closing: Promise<void> | null = null;
  private failure: Error | null = null;

  constructor(databasePath: string, options?: { mode?: LegacyMemoryMode }) {
    this.mode = options?.mode ?? "legacy";
    const canOpenReadOnly =
      this.mode === "readonly" && (databasePath === ":memory:" ? false : fs.existsSync(databasePath));
    // disabled 绝不起 Worker；readonly 且无历史库文件时不建库不写 schema，仅返回只读空视图
    if (this.mode === "disabled" || (this.mode === "readonly" && !canOpenReadOnly)) {
      this.worker = null;
      this.initialized = Promise.resolve();
      return;
    }

    const js = new URL("./gateway-memory-worker.js", import.meta.url);
    const workerOptions = {
      workerData: { databasePath, readOnly: this.mode === "readonly" },
      resourceLimits: { maxOldGenerationSizeMb: 128, stackSizeMb: 4 },
    };
    this.worker = fs.existsSync(js) ? new Worker(js, workerOptions) : new Worker(
      `import(${JSON.stringify(import.meta.resolve("tsx/esm/api"))}).then(({tsImport}) => tsImport(${JSON.stringify(new URL("./gateway-memory-worker.ts", import.meta.url).href)}, ${JSON.stringify(import.meta.url)}))`,
      { ...workerOptions, eval: true },
    );
    this.initialized = new Promise((resolve, reject) => {
      this.worker!.on("message", (message: { ready?: boolean; id?: number; result?: unknown; error?: string }) => {
        if (message.ready) { resolve(); return; }
        if (message.id === undefined) { if (message.error) reject(new Error(message.error)); return; }
        const waiter = this.pending.get(message.id);
        if (!waiter) return;
        this.pending.delete(message.id);
        if (message.error) waiter.reject(new Error(message.error)); else waiter.resolve(message.result);
      });
      this.worker!.on("error", (error) => { this.fail(error); reject(error); });
      this.worker!.on("exit", (code) => {
        if (!this.closed) { const error = new Error(`memory_worker_exited:${code}`); this.fail(error); reject(error); }
      });
    });
    // 模块初始化失败由 ready() 交给调用方降级，避免产生未处理 rejection。
    void this.initialized.catch(() => undefined);
  }

  private fail(error: Error): void {
    this.failure = error;
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }
  private async request<K extends keyof MemoryStoreApi>(method: K, args: unknown[]): Promise<Awaited<ReturnType<MemoryStoreApi[K]>>> {
    if (this.mode === "disabled") {
      throw new Error("legacy_memory_disabled");
    }
    if (!this.worker) {
      if (READONLY_READ_METHODS.has(method)) {
        return emptyReadFallback(method, args) as Awaited<ReturnType<MemoryStoreApi[K]>>;
      }
      throw new Error("legacy_memory_readonly");
    }
    if (this.mode === "readonly" && !READONLY_READ_METHODS.has(method)) {
      throw new Error("legacy_memory_readonly");
    }
    await this.ready();
    if (this.closed) throw new Error("memory_store_closed");
    if (this.failure) throw this.failure;
    if (this.pending.size >= 256) throw new Error("memory_busy");
    const id = ++this.sequence;
    return await new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.worker!.postMessage({ id, method, args });
    }) as Awaited<ReturnType<MemoryStoreApi[K]>>;
  }
  async ready(): Promise<void> { await this.initialized; if (this.failure) throw this.failure; }
  async close(): Promise<void> {
    if (this.closed) return;
    if (!this.worker) {
      this.closed = true;
      return;
    }
    if (this.closing) return await this.closing;
    const worker = this.worker;
    this.closing = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        // 初始化失败或线程迟迟未响应都不能卡住 Gateway 关闭；最终强制终止会回滚未提交事务。
        await Promise.race([
          this.request("close", []).catch(() => undefined),
          new Promise<void>((resolve) => { timer = setTimeout(resolve,1000); }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
        this.closed = true;
        this.fail(new Error("memory_store_closed"));
        await worker.terminate().catch(() => undefined);
      }
    })();
    await this.closing;
  }
  getSettings() { return this.request("getSettings", []); }
  updateSettings(patch: Partial<Omit<MemorySettings, "revision">>, expectedRevision: number) { return this.request("updateSettings", [patch, expectedRevision]); }
  listEntries(query?: MemoryListQuery) { return this.request("listEntries", [query]); }
  graph(query?: MemoryListQuery) { return this.request("graph", [query]); }
  getEntry(id: string) { return this.request("getEntry", [id]); }
  saveEntry(input: MemoryEntryInput, id?: string, expectedVersion?: number, policyRevision?: number) { return this.request("saveEntry", [input, id, expectedVersion, policyRevision]); }
  forgetEntry(id: string, expectedVersion: number, policyRevision?: number) { return this.request("forgetEntry", [id, expectedVersion, policyRevision]); }
  searchEntries(input: { query: string; projectId: string | null; limit?: number }) { return this.request("searchEntries", [input]); }
  recordUse(input: MemoryUseInput) { return this.request("recordUse", [input]); }
  getStats() { return this.request("getStats", []); }
  listProjects() { return this.request("listProjects", []); }
  saveProject(input: { id?: string; name: string; workspacePaths: string[] }) { return this.request("saveProject", [input]); }
  bindSession(sessionId: string, projectId: string | null) { return this.request("bindSession", [sessionId, projectId]); }
  resolveProject(sessionId: string, workspacePath?: string) { return this.request("resolveProject", [sessionId, workspacePath]); }
  ensureWorkspaceProject(sessionId: string, workspacePath: string) { return this.request("ensureWorkspaceProject", [sessionId, workspacePath]); }
  getContextState(sessionId: string) { return this.request("getContextState", [sessionId]); }
  setContextState(sessionId: string, state: MemoryContextState | null) { return this.request("setContextState", [sessionId,state]); }
  enqueueJob(input: MemoryJobInput) { return this.request("enqueueJob", [input]); }
  discardCaptureJobs(captureKey: string) { return this.request("discardCaptureJobs", [captureKey]); }
  cancelProjectEvidence(key: string, latest: boolean) { return this.request("cancelProjectEvidence", [key,latest]); }
  claimJob() { return this.request("claimJob", []); }
  finishJob(input: MemoryJobFinish) { return this.request("finishJob", [input]); }
  listJobs(query?: { limit?: number; offset?: number; state?: MemoryJobState }) { return this.request("listJobs", [query]); }
  recoverJobs() { return this.request("recoverJobs", []); }
}
