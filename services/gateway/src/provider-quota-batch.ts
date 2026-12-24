import { randomUUID } from "node:crypto";
import type http from "node:http";
import type { QuotaSummaryEntry } from "./provider-quota-summary-route.js";

const HEARTBEAT_MS = 10_000;
const MAX_BATCHES = 16;
const MAX_WAITERS = 64;
const MAX_LIFETIME_MS = 5 * 60_000;
const FINISHED_TTL_MS = 60_000;

export interface QuotaSourceRead {
  done: Promise<void>;
  read(): QuotaSummaryEntry[];
  dispose?(): void;
}

type Registry = Map<string, QuotaBatch>;
const registries = new WeakMap<object, Registry>();

/** 只保留当前 Gateway 实例上的短期批次。补拉仅重新投影快照，不调用探测入口。 */
class QuotaBatch {
  readonly id = randomUUID();
  revision = 0;
  private readonly waiters = new Set<() => void>();
  private readonly sources: QuotaSourceRead[];
  private remaining: number;
  private expiry: NodeJS.Timeout;
  private expired = false;

  constructor(
    private readonly registry: Registry,
    readonly scope: string,
    readonly force: boolean,
    start: (changed: () => void) => QuotaSourceRead[],
  ) {
    this.sources = start(this.changed);
    this.remaining = this.sources.length;
    this.expiry = this.expireAfter(this.pending ? MAX_LIFETIME_MS : FINISHED_TTL_MS);
    for (const source of this.sources) {
      const finish = () => {
        if (this.expired) return;
        if (--this.remaining === 0) {
          for (const reader of this.sources) reader.dispose?.();
          clearTimeout(this.expiry);
          this.expiry = this.expireAfter(FINISHED_TTL_MS);
        }
        this.changed();
      };
      void source.done.then(finish, finish);
    }
  }

  get pending() { return this.remaining > 0; }

  private readonly changed = () => {
    if (this.expired) return;
    this.revision++;
    for (const wake of this.waiters) wake();
  };

  private expireAfter(ms: number) {
    return setTimeout(() => this.close(), ms).unref();
  }

  close() {
    this.expired = true;
    clearTimeout(this.expiry);
    this.registry.delete(this.id);
    if (this.pending) for (const source of this.sources) source.dispose?.();
    for (const wake of this.waiters) wake();
  }

  snapshot() {
    const items = this.sources.flatMap(source => source.read());
    return {
      batchId: this.id, revision: this.revision, pending: this.pending, supportsAccountRefresh: true,
      items,
      ...(items.length === 1 && items[0].retryAfterMs ? { retryAfterMs: items[0].retryAfterMs } : {}),
      fetchedAt: new Date().toISOString(),
    };
  }

  async wait(res: http.ServerResponse, after: number): Promise<"ready" | "busy" | "closed"> {
    if (res.destroyed || res.writableEnded) return "closed";
    if (!this.pending || this.revision !== after) return "ready";
    if (this.waiters.size >= MAX_WAITERS) return "busy";
    // 同步检查版本并登记，避免检查与订阅之间错过完成通知。
    return new Promise(resolve => {
      const finish = (status: "ready" | "closed") => {
        clearTimeout(timer);
        this.waiters.delete(wake);
        res.off("close", onClose);
        resolve(status);
      };
      const wake = () => finish("ready");
      const onClose = () => finish("closed");
      const timer = setTimeout(wake, HEARTBEAT_MS);
      this.waiters.add(wake);
      res.once("close", onClose);
    });
  }
}

export async function handleQuotaBatch(
  res: http.ServerResponse,
  params: URLSearchParams,
  service: object,
  scope: () => string,
  force: boolean,
  start: (changed: () => void) => QuotaSourceRead[],
  write: (res: http.ServerResponse, status: number, payload: unknown) => void,
): Promise<void> {
  const registry = registries.get(service) ?? new Map<string, QuotaBatch>();
  registries.set(service, registry);
  const key = scope();
  const id = params.get("batchId");
  const after = params.get("after");
  const missing = () => write(res, 404, { error: "quota_batch_not_found" });
  const busy = () => write(res, 429, { error: "quota_batch_busy" });
  if (id !== null || after !== null) {
    if (!id || !after || params.getAll("batchId").length !== 1 || params.getAll("after").length !== 1
      || !/^\d+$/.test(after) || !Number.isSafeInteger(Number(after))) {
      return write(res, 400, { error: "invalid_quota_cursor" });
    }
    const batch = registry.get(id);
    if (!batch || batch.scope !== key) return missing();
    if (Number(after) > batch.revision) return write(res, 400, { error: "invalid_quota_cursor" });
    const status = await batch.wait(res, Number(after));
    if (status === "busy") return busy();
    if (status === "closed" || res.destroyed || res.writableEnded) return;
    if (registry.get(id) !== batch || batch.scope !== scope()) return missing();
    return write(res, 200, batch.snapshot());
  }

  let batch = [...registry.values()].find(b => b.scope === key && b.pending && (!force || b.force));
  if (!batch) {
    if (registry.size >= MAX_BATCHES) {
      const finished = [...registry.values()].find(b => !b.pending);
      if (!finished) return busy();
      finished.close();
    }
    batch = new QuotaBatch(registry, key, force, start);
    registry.set(batch.id, batch);
  }
  write(res, 200, batch.snapshot());
}
