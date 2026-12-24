import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { MemoryBridgeService } from "./memory-bridge-service.js";
import { buildMemoryTags, normalizeVikingUri } from "./memory-bridge-types.js";
import { toFrontmatterMeta } from "./memory-governance-store.js";
import { MemoryGovernanceError, type LocalToOvSyncJob, type LocalToOvPreviewResponse } from "./memory-governance-types.js";

const digest = (raw: string) => createHash("sha256").update(raw).digest("hex");

export class LocalToOvSync {
  private job: LocalToOvSyncJob | null = null;
  private stopping = false;
  private failed = new Set<string>();
  private runningPreview?: { jobId: string; synced: number; counts: LocalToOvPreviewResponse };
  private readonly file: string;
  private previewFlight?: Promise<LocalToOvPreviewResponse>;

  constructor(private readonly bridge: MemoryBridgeService) {
    this.file = path.join(bridge.governanceStore.cacheRootDir, "local-to-ov-cursor.json");
  }

  private target() {
    const { baseUrl, apiKey } = this.bridge.client.getConfig();
    return digest(JSON.stringify([baseUrl, apiKey]));
  }

  private async cursor(target: string): Promise<Map<string, string>> {
    try {
      const doc = JSON.parse(await fs.readFile(this.file, "utf8"));
      return new Map(doc.target === target ? Object.entries<string>(doc.hashes) : []);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return new Map();
      throw err;
    }
  }

  private async save(target: string, hashes: Map<string, string>) {
    const tmp = this.file + "." + randomUUID();
    try {
      await fs.writeFile(tmp, JSON.stringify({ target, hashes: Object.fromEntries(hashes) }), { mode: 0o600, flag: "wx" });
      await fs.rename(tmp, this.file);
    } finally {
      await fs.rm(tmp, { force: true });
    }
  }

  private async eligible() {
    return (await this.bridge.governanceStore.listEntries()).filter(e => {
      if (e.status !== "active" || !this.bridge.canProjectToOv(e.uri)) return false;
      try {
        return normalizeVikingUri(e.uri) === e.uri;
      } catch (err) {
        if (err instanceof Error && err.message === "memory_uri_invalid") return false;
        throw err;
      }
    });
  }

  preview(): Promise<LocalToOvPreviewResponse> {
    // 同一任务的轮询只读进度，任务结束后重新按原件计算。
    const cached = this.runningPreview;
    if (cached && this.job?.status === "running" && cached.jobId === this.job.id) {
      const delta = Math.min(cached.counts.pendingCount, this.job.synced - cached.synced);
      return Promise.resolve({ ...cached.counts, alreadySyncedCount: cached.counts.alreadySyncedCount + delta,
        pendingCount: cached.counts.pendingCount - delta });
    }
    return this.previewFlight ??= this.inspect().finally(() => { this.previewFlight = undefined; });
  }

  private async inspect(): Promise<LocalToOvPreviewResponse> {
    const job = this.job;
    const entries = await this.eligible();
    const hashes = await this.cursor(this.target());
    let alreadySyncedCount = 0;
    for (const { uri } of entries) {
      if (!hashes.has(uri)) continue;
      const disk = await this.bridge.governanceStore.readEntryBody(uri);
      if (disk && hashes.get(uri) === digest(disk.raw)) alreadySyncedCount++;
    }
    const counts = { eligibleCount: entries.length, alreadySyncedCount,
      pendingCount: entries.length - alreadySyncedCount, activeJob: this.job };
    if (job && job === this.job && job.status === "running") {
      counts.alreadySyncedCount += Math.min(counts.pendingCount, job.synced);
      counts.pendingCount = entries.length - counts.alreadySyncedCount;
      this.runningPreview = { jobId: job.id, synced: job.synced, counts };
    }
    return counts;
  }

  resetTarget() {
    this.cancel();
    // 旧请求可能仍在等待响应，隔离其失败集合，避免重试时向新服务发送旧内容。
    this.failed = new Set();
    this.runningPreview = undefined;
    this.previewFlight = undefined;
    if (this.job?.status !== "running") this.job = null;
  }

  cancel() {
    if (this.job?.status === "running") this.stopping = true;
    return this.job;
  }

  start(retry = false): LocalToOvSyncJob {
    if (this.bridge.getActiveEngineMode() !== "openviking_native")
      throw new MemoryGovernanceError("请先开启 OpenViking", "openviking_not_enabled", 409);
    if (this.job?.status === "running") {
      if (this.stopping) throw new MemoryGovernanceError("上次投放正在取消", "sync_cancelling", 409);
      return this.job;
    }
    if (!this.bridge.remoteReady())
      throw new MemoryGovernanceError("OpenViking 暂不可用", "openviking_unavailable", 503);
    // 首次 await 前占位，取消时等待在途写入和游标落盘后再释放。
    const job: LocalToOvSyncJob = {
      id: randomUUID(), status: "running", startedAt: new Date().toISOString(),
      total: 0, synced: 0, skipped: 0, failed: 0, failedItems: [],
    };
    this.job = job;
    this.stopping = false;
    const failed = this.failed;
    void this.run(job, retry, failed).then(() => {
      job.status = this.stopping ? "cancelled" : job.failed ? "failed" : "completed";
    }, () => {
      job.status = "failed";
    }).finally(() => {
      if (failed !== this.failed && this.job === job) this.job = null;
      job.finishedAt = new Date().toISOString();
      this.bridge.invalidateSearchCache();
    });
    return job;
  }

  private async run(job: LocalToOvSyncJob, retry: boolean, failed: Set<string>) {
    const target = this.target();
    const store = this.bridge.governanceStore;
    const hashes = await this.cursor(target);
    const entries = (await this.eligible()).filter(e => !retry || failed.has(e.uri));
    job.total = entries.length;
    if (!retry) failed.clear();
    let dirty = false;
    for (let i = 0; i < entries.length && !this.stopping; i++) {
      if (i && i % 20 === 0) await delay(250);
      const entry = entries[i]!;
      const { uri, title } = entry;
      const disk = await store.readEntryBody(uri);
      const current = await store.getEntryById(entry.id);
      if (this.stopping) break;
      if (current !== entry || entry.status !== "active" || !this.bridge.canProjectToOv(uri)) {
        job.skipped++;
        continue;
      }
      try {
        if (!disk) throw new Error("missing");
        const hash = digest(disk.raw);
        if (hashes.get(uri) === hash) {
          job.skipped++;
        } else {
          if (!this.bridge.canAccessRemoteUri(uri)) throw new Error("offline");
          await this.bridge.client.writeContent({ uri, content: disk.raw, mode: "replace",
            wait: false, tags: buildMemoryTags(toFrontmatterMeta(entry)), tagMode: "replace" });
          hashes.set(uri, hash);
          dirty = true;
          job.synced++;
        }
        failed.delete(uri);
      } catch {
        failed.add(uri);
        job.failed++;
        if (job.failedItems.length < 50) job.failedItems.push({ uri, title, error: disk ? "投放失败" : "本地正文不可读" });
      }
    }
    if (dirty) await this.save(target, hashes);
  }
}
