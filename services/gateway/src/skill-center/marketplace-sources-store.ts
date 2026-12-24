import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { validateGitRef } from "../user-plugins/git-installer.js";
import { SkillCenterActionError } from "./types.js";
import { AsyncSemaphore, writeJsonAtomic } from "./marketplace-io.js";
import { defaultSources, MAX_SOURCES, OFFICIAL, TTL, SKILL_SOURCE_MAX_SKILLS,
  type SkillMarketplaceSourceConfig as Config, type SkillMarketplaceSourceView as View, type SourceCache } from "./marketplace-source-types.js";
import { httpsUrl, invalid, JsonIndexSourceAdapter, relativeDir, scriptFiles, type SourceOptions } from "./marketplace-source-fetcher.js";
import { GitRepoSourceAdapter } from "./marketplace-git-scanner.js";
import { parseMarketplaceIndexDocument } from "./marketplace-types.js";

const protectedSource = () => new SkillCenterActionError(403, "marketplace_source_protected", "此来源受保护");
const busy = () => new SkillCenterActionError(429, "marketplace_busy", "操作频繁，请稍后重试");
const fingerprint = (c: Config) => JSON.stringify([c.kind, c.url, c.gitRef, c.scanRoots]);
const normalized = (url: string) => url.replace(/\.git$/i, "");
type Body = Record<string, unknown>;
function edit(c: Config, body: Body): Config {
  const next = { ...c };
  for (const key of Object.keys(body)) {
    if (!["name", "description", "enabled", "gitRef", "scanRoots"].includes(key)) invalid("不支持的来源字段");
    if (c.builtin || (c.preset && ["name", "description"].includes(key))) throw protectedSource();
  }
  if ("enabled" in body) {
    if (typeof body.enabled !== "boolean") invalid("启用状态无效");
    next.enabled = body.enabled;
  }
  for (const key of ["name", "description"] as const) {
    const value = body[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || (key === "name" && !value.trim()) || value.length > (key === "name" ? 80 : 200)) invalid("名称或说明无效");
    next[key] = value.trim();
  }
  if ("gitRef" in body) {
    if (typeof body.gitRef !== "string") invalid("分支格式无效");
    next.gitRef = validateGitRef(body.gitRef) ?? "main";
  }
  if ("scanRoots" in body) {
    if (c.kind !== "git_repo" || !Array.isArray(body.scanRoots) || body.scanRoots.length > 8) invalid("扫描目录最多 8 项");
    next.scanRoots = [...new Set(body.scanRoots.map(relativeDir))];
  }
  return next;
}

async function read(file: string) {
  try { return JSON.parse(await fs.readFile(file, "utf8")); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}

export class MarketplaceSourcesStore {
  private configs: Config[];
  private readonly cache = new Map<string, SourceCache>();
  private readonly failures = new Map<string, { at: number; code: string }>();
  private readonly flights = new Map<string, Promise<boolean>>();
  private readonly semaphore = new AsyncSemaphore(2);
  private readonly writes = new AsyncSemaphore(1);
  private readonly now: () => number;
  private loading?: Promise<void>;
  private adding = 0;
  private readonly configFile: string;
  constructor(private readonly dir: string, officialUrl: string, private readonly options: SourceOptions) {
    this.now = options.now ?? Date.now;
    this.configs = defaultSources(officialUrl, this.time());
    this.configFile = path.join(dir, "marketplace-sources.json");
  }
  private time() { return new Date(this.now()).toISOString(); }
  private file(id: string) {
    if (!/^[a-z0-9][a-z0-9-]{1,47}$/.test(id)) invalid("来源标识无效");
    return id === OFFICIAL ? path.join(this.dir, "marketplace-cache.json")
      : path.join(this.dir, "marketplace-sources-cache", id + ".cache.json");
  }
  private async load() {
    const saved = await read(this.configFile);
    if (saved !== undefined && !Array.isArray(saved?.items)) invalid("来源配置损坏");
    for (const c of (saved?.items ?? []).slice(0, MAX_SOURCES) as Config[]) {
      if (!c || c.id === OFFICIAL) continue;
      const preset = this.configs.find(v => v.id === c.id);
      if (preset?.preset) {
        Object.assign(preset, edit(preset, { enabled: c.enabled, gitRef: c.gitRef, scanRoots: c.scanRoots }), { updatedAt: c.updatedAt });
      } else if (!preset && /^custom-[a-f0-9]{16}$/.test(c.id) && this.configs.length < MAX_SOURCES) {
        this.configs.push({ ...c, url: httpsUrl(c.url), builtin: false, preset: false, trustLevel: "custom" });
      }
    }
    await Promise.all(this.configs.map(async c => {
      try {
        const raw: SourceCache | undefined = await read(this.file(c.id));
        if (!raw || !Number.isFinite(raw.fetchedAt) || (raw.fingerprint !== fingerprint(c) && !(c.builtin && !raw.fingerprint))) return;
        const index = parseMarketplaceIndexDocument(raw.index);
        if (!c.builtin) {
          const prior = new Map(raw.index.items.map(item => [item.id, item]));
          index.items = index.items.slice(0, SKILL_SOURCE_MAX_SKILLS).map(item => {
            const files = scriptFiles(prior.get(item.id)?.scriptFiles);
            return { ...item, scriptFiles: files, hasScripts: !!files.length || !!prior.get(item.id)?.hasScripts };
          });
        }
        if (index.items.length) this.cache.set(c.id, { ...raw, index });
      } catch {
        this.failures.set(c.id, { code: "source_cache_invalid", at: 0 });
      }
    }));
  }
  ready() { return this.loading ??= this.load(); }
  get(id: string) {
    const config = this.configs.find(v => v.id === id);
    if (!config) throw new SkillCenterActionError(404, "marketplace_source_missing", "找不到该来源");
    return config;
  }
  cached(id: string) { return this.cache.get(id); }
  views(builtinCount: number): View[] {
    return this.configs.map(c => {
      const data = this.cache.get(c.id);
      const lastError = this.failures.get(c.id)?.code;
      return { ...c, skillCount: c.builtin ? builtinCount : data?.index.items.length ?? 0,
        ...(data ? { lastSyncedAt: new Date(data.fetchedAt).toISOString(), commitSha: data.commitSha, truncated: data.truncated } : {}),
        stale: !!c.url && (!!lastError || !data || this.now() - data.fetchedAt >= TTL),
        syncing: this.flights.has(c.id), ...(lastError ? { lastError } : {}) };
    });
  }
  private async save(configs: Config[]) {
    await writeJsonAtomic(this.configFile, { version: 1, items: configs.filter(c => !c.builtin) });
    this.configs = configs;
  }
  private async fetch(c: Config) {
    const adapter = c.kind === "git_repo" ? new GitRepoSourceAdapter(this.options) : new JsonIndexSourceAdapter(this.options);
    const result = await adapter.fetch(c, this.cache.get(c.id));
    return { ...result, fingerprint: fingerprint(c) };
  }
  // 单飞覆盖等待信号量的请求。提交时再次比较配置对象，丢弃停用、删除或改分支前的旧结果。
  refresh(id: string): Promise<boolean> {
    const c = this.get(id);
    if (!c.enabled || !c.url) return Promise.resolve(false);
    const pending = this.flights.get(id);
    if (pending) return pending;
    const flight = this.semaphore.run(async () => {
      if (!this.configs.includes(c)) return false;
      try {
        const previous = this.cache.get(id);
        const next = await this.fetch(c);
        return await this.writes.run(async () => {
          if (!this.configs.includes(c)) return false;
          if (!next.commitSha || next.index !== previous?.index) await writeJsonAtomic(this.file(id), next);
          this.cache.set(id, next);
          this.failures.delete(id);
          return true;
        });
      } catch (error) {
        const code = error instanceof SkillCenterActionError ? error.code : "source_fetch_failed";
        if (this.configs.includes(c)) this.failures.set(id, { at: this.now(), code });
        return false;
      }
    }).finally(() => {
      this.flights.delete(id);
      const current = this.configs.find(v => v.id === id);
      if (current && current !== c && current.enabled) this.warm(id);
    });
    this.flights.set(id, flight);
    return flight;
  }
  warm(only?: string) {
    for (const c of this.configs) {
      if (!c.enabled || !c.url || (only && c.id !== only)) continue;
      const failure = this.failures.get(c.id);
      if (failure && this.now() - failure.at < 60_000) continue;
      const data = this.cache.get(c.id);
      if (failure || !data || this.now() - data.fetchedAt >= TTL) void this.refresh(c.id);
    }
  }
  refreshAll() {
    return Promise.all(this.configs.filter(c => c.enabled && c.url).map(c => this.refresh(c.id)));
  }
  async add(body: Body) {
    if (typeof body.url !== "string") invalid("请填写来源地址");
    const url = httpsUrl(body.url.trim());
    const kind = body.kind === undefined || body.kind === "auto" ? (/\.json$/i.test(url) ? "json_index" : "git_repo") : body.kind;
    if (kind !== "git_repo" && kind !== "json_index") invalid("不支持的来源类型");
    const { url: _url, kind: _kind, ...fields } = body;
    const time = this.time();
    const c = edit({ id: "custom-" + randomBytes(8).toString("hex"), url, name: new URL(url).hostname.slice(0, 80),
      kind, enabled: true, builtin: false, preset: false, trustLevel: "custom", addedAt: time, updatedAt: time,
      ...(kind === "git_repo" ? { gitRef: "main", scanRoots: [] } : {}) }, fields);
    const check = () => {
      if (this.configs.length >= MAX_SOURCES) throw new SkillCenterActionError(409, "marketplace_source_limit", "来源数量已达上限");
      if (this.configs.some(v => normalized(v.url) === normalized(url))) throw new SkillCenterActionError(409, "marketplace_source_duplicate", "来源已存在");
    };
    check();
    if (this.adding >= MAX_SOURCES) throw busy();
    this.adding++;
    try {
      const data = await this.semaphore.run(() => this.fetch(c)).catch(e => {
        if (e instanceof SkillCenterActionError || (e instanceof Error && "statusCode" in e)) throw e;
        throw new SkillCenterActionError(502, "source_fetch_failed", "无法读取技能来源");
      });
      return await this.writes.run(async () => {
        check();
        await writeJsonAtomic(this.file(c.id), data);
        try { await this.save([...this.configs, c]); }
        catch (e) { await fs.rm(this.file(c.id), { force: true }); throw e; }
        this.cache.set(c.id, data);
        return c.id;
      });
    } finally { this.adding--; }
  }
  async change(id: string, body?: Body) {
    await this.writes.run(async () => {
      const c = this.get(id);
      if (c.builtin || (!body && c.preset)) throw protectedSource();
      const next = body ? { ...edit(c, body), updatedAt: this.time() } : undefined;
      await this.save(next ? this.configs.map(v => v === c ? next : v) : this.configs.filter(v => v !== c));
      this.failures.delete(id);
      if (!next || fingerprint(next) !== fingerprint(c)) {
        this.cache.delete(id);
        await fs.rm(this.file(id), { force: true });
      }
      if (next?.enabled) this.warm(id);
    });
  }
}
