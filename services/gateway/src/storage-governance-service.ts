import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { busyPaths, measure, missing, names, oldVersions, safeRemove } from "./storage-governance-files.js";
import { readPolicy, record, savePolicy, StorageError, validatePolicy } from "./storage-governance-policy.js";

const groups = {
  plugins: "运行时插件",
  profile_cache: "隔离账号缓存",
  history_backups: "历史备份",
  botgroup_worktrees: "协作群工作树",
  botgroup_archives: "协作群消息与文件",
  sessions_and_logs: "会话及其他数据",
};
type Category = keyof typeof groups;
type Item = {
  categoryId: Category;
  path: string;
  label: string;
  bytes: number;
  fileCount: number;
  id: string;
  active: boolean;
  lastModifiedAt: string;
  version?: string;
  root?: string;
  guard?: string;
};
type Runtime = { runtimeDir: string; installing?: boolean; onVersionChanged?: () => Promise<void> };
type Options = {
  dataDir: string;
  runtimes: Runtime[];
  readOnlyPlugins?: string[];
  retentionDays?: number;
  reclaimWorktrees?: (days: number) => Promise<number>;
  active?: (category: Category, key: string) => boolean;
};
const safe = ["plugins", "profile_cache", "history_backups"];
const hash = (file: string) => createHash("sha256").update(file).digest("hex");
let cleaning = false;
function conflict() {
  if (cleaning)
    throw new StorageError("storage_cleanup_in_progress", 409, "已有清理任务正在执行，请稍后再试");
}
function validateTargets(input: unknown) {
  if (
    !record(input) ||
    (input.mode !== "dry_run" && input.mode !== "execute") ||
    Object.keys(input).some((k) => !["mode", "targets", "policyOverrides"].includes(k)) ||
    !Array.isArray(input.targets) ||
    !input.targets.length ||
    input.targets.length > 3
  )
    throw new StorageError();
  const targets = new Map<string, Set<string> | undefined>();
  for (const t of input.targets) {
    if (
      !record(t) ||
      typeof t.categoryId !== "string" ||
      !safe.includes(t.categoryId) ||
      targets.has(t.categoryId) ||
      Object.keys(t).some((k) => !["categoryId", "itemIds"].includes(k))
    )
      throw new StorageError();
    const ids = t.itemIds;
    if (
      ids !== undefined &&
      (!Array.isArray(ids) ||
        !ids.length ||
        ids.length > 100 ||
        ids.some((id) => typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)))
    )
      throw new StorageError();
    targets.set(t.categoryId, ids ? new Set<string>(ids) : undefined);
  }
  const overrides = input.policyOverrides === undefined ? {} : input.policyOverrides;
  validatePolicy(overrides, true);
  return { targets, mode: input.mode, overrides };
}

export class StorageGovernanceService {
  private readonly data: string;
  private cached?: Awaited<ReturnType<StorageGovernanceService["scan"]>>;
  private scanning?: ReturnType<StorageGovernanceService["scan"]>;
  private operations = Promise.resolve();
  // 扫描、手动清理和升级裁剪共用队列，避免重复统计或并发超过四个文件操作。
  private serialize<T>(operation: () => Promise<T>) {
    const job = this.operations.then(operation);
    this.operations = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }
  constructor(private readonly opts: Options) {
    this.data = path.resolve(opts.dataDir);
    for (const runtime of opts.runtimes) runtime.onVersionChanged = () => this.prune(runtime.runtimeDir);
  }

  private diskCache?: { expires: number; result: ReturnType<StorageGovernanceService["probeDisk"]> };
  private timer?: NodeJS.Timeout;
  private sweep?: Promise<number>;

  private async probeDisk() {
    const stat = await fs.statfs(this.data);
    const totalBytes = stat.blocks * stat.bsize,
      freeBytes = stat.bavail * stat.bsize;
    const usedBytes = (stat.blocks - stat.bfree) * stat.bsize;
    return {
      path: this.data, totalBytes, freeBytes, usedBytes,
      usedPercent: totalBytes ? (100 * usedBytes) / totalBytes : 0,
      lowSpace: totalBytes > 0 && freeBytes <= totalBytes * 0.1,
      checkedAt: new Date().toISOString(),
    };
  }

  diskStatus() {
    if (!this.diskCache || Date.now() >= this.diskCache.expires) {
      this.diskCache = { expires: Date.now() + 300_000, result: this.probeDisk() };
    }
    return this.diskCache.result;
  }

  start() {
    if (this.timer || !this.opts.reclaimWorktrees) return;
    this.timer = setInterval(() => {
      void this.reclaim().catch(error => console.warn("[storage] 回收失败", error.code));
    }, 3600_000);
    this.timer.unref();
  }

  async stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.sweep;
  }

  reclaim() {
    return this.sweep ??= this.serialize(async () => {
      const policy = await readPolicy(this.data);
      if (!policy.autoReclaimWorktrees || !this.opts.reclaimWorktrees) return 0;
      const removed = await this.opts.reclaimWorktrees(policy.worktreeIdleDays);
      if (removed) this.cached = undefined;
      return removed;
    }).finally(() => { this.sweep = undefined; });
  }

  summary(refresh = false) {
    if (this.scanning) return this.scanning;
    if (!refresh && this.cached && Date.now() - Date.parse(this.cached.scannedAt) < 300_000)
      return Promise.resolve(this.cached);
    this.scanning = this.serialize(() => this.scan())
      .then((result) => (this.cached = result))
      .finally(() => {
        this.scanning = undefined;
      });
    return this.scanning;
  }

  async patch(value: unknown) {
    validatePolicy(value);
    return this.serialize(async () => {
      const policy = { ...(await readPolicy(this.data)), ...value };
      await savePolicy(this.data, policy);
      this.cached = undefined;
      return { ok: true, policy };
    });
  }

  private expired(time: number) {
    const days = this.opts.retentionDays ?? 90;
    return days > 0 && time < Date.now() - days * 86400000;
  }

  private async inventory(keep: number, targets?: Map<string, Set<string> | undefined>) {
    const items: Item[] = [];
    const checked = new Map<string, boolean>();
    const add = async (categoryId: Category, file: string, root?: string, guard?: string) => {
      const id = hash(file);
      if (
        targets &&
        (!targets.has(categoryId) || (targets.get(categoryId) && !targets.get(categoryId)!.has(id)))
      )
        return;
      if ((await fs.realpath(file).catch(missing)) !== file) return;
      const stat = await fs.lstat(file).catch(missing);
      if (!stat || (!stat.isDirectory() && !stat.isFile())) return;
      if (
        root &&
        (categoryId === "history_backups"
          ? !stat.isFile() || !this.expired(stat.mtimeMs)
          : !stat.isDirectory())
      )
        root = undefined;
      if (guard && !checked.has(guard)) checked.set(guard, !!this.opts.active?.(categoryId, guard));
      const active = !!guard && checked.get(guard) === true;
      const size = stat.isDirectory() ? await measure(file) : { bytes: stat.size, fileCount: 1 };
      items.push({
        categoryId,
        path: file,
        label: root ? path.relative(root, file) : path.basename(file),
        ...size,
        id,
        root,
        guard,
        active,
        lastModifiedAt: stat.mtime.toISOString(),
        ...(categoryId === "plugins" && root ? { version: path.basename(file) } : {}),
      });
    };
    if (!targets || targets.has("plugins"))
      for (const runtime of this.opts.runtimes) {
        const dir = path.resolve(runtime.runtimeDir);
        const old = new Set(await oldVersions(dir, keep));
        for (const name of await names(dir)) {
          const file = path.join(dir, name);
          if (name !== "versions") {
            await add("plugins", file);
            continue;
          }
          for (const v of await names(file)) {
            const version = path.join(file, v);
            await add("plugins", version, old.has(version) && !runtime.installing ? dir : undefined, dir);
          }
        }
      }
    if (!targets) for (const dir of this.opts.readOnlyPlugins ?? []) await add("plugins", path.resolve(dir));
    for (const name of await names(this.data)) {
      const file = path.join(this.data, name);
      if (name === "antigravity-profiles") {
        if (targets && !targets.has("profile_cache")) continue;
        for (const account of await names(file)) {
          const profile = path.join(file, account);
          for (const sub of await names(profile)) {
            const child = path.join(profile, sub);
            const root = /^acct-[\w-]+$/.test(account) ? file : undefined;
            if (sub === ".cache") await add("profile_cache", child, root, profile);
            else if (sub === ".npm") {
              for (const entry of await names(child))
                await add(
                  "profile_cache",
                  path.join(child, entry),
                  entry === "_cacache" ? root : undefined,
                  profile,
                );
            } else await add("sessions_and_logs", child);
          }
        }
      } else if (name === "events-backup") {
        if (targets && !targets.has("history_backups")) continue;
        for (const session of await names(file)) {
          const dir = path.join(file, session);
          for (const entry of await names(dir)) {
            const allowed = /^(?:\d{12}|legacy(?:-\d+)?)\.jsonl$/.test(entry);
            await add("history_backups", path.join(dir, entry), allowed ? file : undefined, session);
          }
        }
      } else if (!targets && name === "botgroups") {
        for (const group of await names(file))
          await add(
            group === "_worktrees" ? "botgroup_worktrees" : "botgroup_archives",
            path.join(file, group),
          );
      } else if (!targets) await add("sessions_and_logs", file);
    }
    const paths = items
      .filter((i) => i.root && i.categoryId !== "history_backups")
      .map((i) => (i.categoryId === "plugins" ? i.path : i.guard!));
    const busy = await busyPaths([...new Set(paths)]);
    for (const item of items) {
      item.active ||= busy.has(item.path) || busy.has(item.guard!);
      if (item.active) item.root = undefined;
    }
    return items.sort((a, b) => b.bytes - a.bytes);
  }

  private async scan() {
    const policy = await readPolicy(this.data);
    const items = await this.inventory(policy.keepPluginVersions);
    const disk = await this.diskStatus();
    const categories = Object.entries(groups).map(([id, label]) => {
      const list = items.filter((i) => i.categoryId === id);
      return {
        id,
        label,
        bytes: list.reduce((n, i) => n + i.bytes, 0),
        fileCount: list.reduce((n, i) => n + i.fileCount, 0),
        reclaimableBytes: list.reduce((n, i) => n + (i.root ? i.bytes : 0), 0),
        autoCleanable: safe.includes(id),
        riskLevel: safe.includes(id) ? "safe" : "caution",
        topItems: list.slice(0, 3).map(({ root, guard, categoryId, fileCount, ...item }) => item),
      };
    });
    return {
      ok: true,
      scannedAt: new Date().toISOString(),
      scanning: false,
      stale: false,
      policy,
      categories,
      disk,
      rcodexTotalBytes: categories.reduce((n, c) => n + c.bytes, 0),
      reclaimableBytes: categories.reduce((n, c) => n + c.reclaimableBytes, 0),
    };
  }

  private async remove(
    item: Pick<Item, "categoryId" | "root" | "path" | "guard">,
    keep: number,
    automatic = false,
  ) {
    const root = item.root!;

    if (item.categoryId === "plugins") {
      if (!automatic && this.opts.runtimes.some((r) => path.resolve(r.runtimeDir) === root && r.installing))
        return false;
      if (!(await oldVersions(root, keep)).includes(item.path)) return false;
    }
    if (item.categoryId === "history_backups" && !this.expired((await fs.lstat(item.path)).mtimeMs))
      return false;
    if (
      item.categoryId !== "history_backups" &&
      (await busyPaths([item.categoryId === "plugins" ? item.path : item.guard!])).size
    )
      return false;
    if (this.opts.active?.(item.categoryId, item.guard!)) return false;
    await safeRemove(root, item.path, item.categoryId !== "history_backups");
    return true;
  }

  async prune(runtimeDir: string) {
    conflict();
    cleaning = true;
    return this.serialize(async () => {
      const root = path.resolve(runtimeDir);
      if (!this.opts.runtimes.some((r) => path.resolve(r.runtimeDir) === root)) throw new StorageError();
      const { keepPluginVersions } = await readPolicy(this.data);
      for (const file of await oldVersions(root, keepPluginVersions)) {
        await this.remove({ categoryId: "plugins", root, path: file, guard: root }, keepPluginVersions, true);
      }
    }).finally(() => {
      cleaning = false;
      this.cached = undefined;
    });
  }

  async cleanup(value: unknown) {
    conflict();
    const { targets, mode, overrides } = validateTargets(value);
    cleaning = true;
    return this.serialize(async () => {
      const keep = overrides.keepPluginVersions ?? (await readPolicy(this.data)).keepPluginVersions;
      const items = await this.inventory(keep, targets);
      const plannedItems = [],
        skipped = [],
        errors = [];
      let estimatedBytes = 0,
        reclaimedBytes = 0,
        deletedCount = 0,
        totalPlannedCount = 0;
      for (const item of items) {
        if (!item.root) {
          if (skipped.length < 100)
            skipped.push({ path: item.path, reason: item.active ? "正在使用" : "保留项" });
          continue;
        }
        const { categoryId, label, path: file, bytes } = item;
        estimatedBytes += bytes;
        totalPlannedCount++;
        if (plannedItems.length < 100) plannedItems.push({ categoryId, label, path: file, bytes });
        if (mode === "dry_run") continue;
        try {
          if (!(await this.remove(item, keep))) {
            if (skipped.length < 100) skipped.push({ path: file, reason: "状态已变化" });
            continue;
          }
          reclaimedBytes += bytes;
          deletedCount++;
        } catch {
          if (errors.length < 100) errors.push("无法清理 " + file);
        }
      }
      return {
        ok: true,
        mode,
        estimatedBytes,
        reclaimedBytes,
        deletedCount,
        plannedItems,
        totalPlannedCount,
        skipped,
        errors,
      };
    }).finally(() => {
      cleaning = false;
      if (mode === "execute") this.cached = undefined;
    });
  }
}
