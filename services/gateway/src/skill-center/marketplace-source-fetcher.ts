import { validateGitRef, validateGitRepoUrl } from "../user-plugins/git-installer.js";
import { assertSafePluginNetworkUrl, hostMatchesWhitelist, parseAllowedPluginHostsFromEnv, type NetworkGuardDnsLookup } from "../user-plugins/network-guard.js";
import { readResponseTextBounded } from "./marketplace-io.js";
import { parseMarketplaceIndexDocument, normalizeMarketplaceItem, parseMarketplaceCategory, parseMarketplaceRole,
  type SkillMarketplaceItem, type SkillMarketplaceIndexDocument } from "./marketplace-types.js";
import { INDEX_BYTES, SKILL_SOURCE_MAX_SKILLS, type SkillMarketplaceSourceConfig as Config, type SourceCache } from "./marketplace-source-types.js";
import { SkillCenterActionError } from "./types.js";
import type { GitRunner } from "./marketplace-git-scanner.js";

export interface SourceOptions {
  allowedHosts?: string[];
  dnsLookup?: NetworkGuardDnsLookup;
  fetchImpl?: typeof fetch;
  gitRunner?: GitRunner;
  now?: () => number;
}
export function invalid(message: string): never {
  throw new SkillCenterActionError(400, "marketplace_source_invalid", message);
}
export function httpsUrl(raw: string) {
  if (!raw || raw.length > 512 || !/^https:\/\//i.test(raw) || /[\\\s\x00-\x1f]/.test(raw)) invalid("请输入有效的 HTTPS 地址");
  let url: URL;
  try { url = new URL(raw); } catch { return invalid("无效的源地址"); }
  if (url.username || url.password || url.hash || url.search) invalid("源地址不能包含凭据、查询参数或片段");
  return url.href.replace(/\/$/, "");
}
export async function guardUrl(raw: string, options: SourceOptions, git = false) {
  const url = httpsUrl(raw);
  const allowedHosts = options.allowedHosts ?? parseAllowedPluginHostsFromEnv();
  if (git) validateGitRepoUrl(url, { allowedHosts });
  // 仅显式白名单允许私网，回环、元数据和链路本地始终由公共守卫拒绝。
  const allowPrivateNetwork = allowedHosts.length > 0 && hostMatchesWhitelist(new URL(url).hostname, allowedHosts);
  await assertSafePluginNetworkUrl(url, { allowedHosts, allowHttp: false, allowPrivateNetwork, dnsLookup: options.dnsLookup });
}
export function relativeDir(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 384 || /[\\:\x00-\x1f]/.test(raw) || raw.startsWith("/")) invalid("无效的相对目录");
  const dir = raw.replace(/^\.\//, "").replace(/\/+$/, "");
  if (!dir || dir === ".") return "";
  if (dir.split("/").some(p => !p || p === "." || p === ".." || p.toLowerCase() === ".git")) invalid("不允许越出仓库目录");
  return dir;
}
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => v && typeof v === "object" && !Array.isArray(v) ? v as Obj : {};
const str = (v: unknown) => typeof v === "string" ? v.trim() : "";
export function scriptFiles(paths: unknown) {
  return Array.isArray(paths) ? paths.filter((v): v is string => typeof v === "string" && v.length <= 384 &&
    !v.includes("..") && !/^[\\/]/.test(v) && /(?:^|\/)scripts\/|\.(?:sh|ps1|cmd|bat|py|js|mjs|cjs|ts|rb|pl|exe)$/i.test(v)).slice(0, 32) : [];
}
function preview(repo: string, ref: string, dir: string) {
  const url = new URL(repo);
  const slug = url.pathname.replace(/\.git$/i, "");
  const base = url.hostname === "github.com" ? "https://raw.githubusercontent.com" + slug : url.origin + slug + "/raw/branch";
  return [base, ref, ...dir.split("/").filter(Boolean).map(encodeURIComponent), "SKILL.md"].join("/");
}
export function fromRepo(repoUrl: string, gitRef: string, subdir: string, meta: Obj, sha?: string): SkillMarketplaceItem | undefined {
  const folder = (subdir || repoUrl).split("/").pop()!.replace(/\.git$/, "");
  const name = str(meta.name) || folder;
  const id = (name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|-+$/g, "") || folder.toLowerCase()).slice(0, 64);
  const keywords = Array.isArray(meta.keywords) ? meta.keywords : Array.isArray(meta.tags) ? meta.tags : [];
  const corpus = [name, meta.category, ...keywords].filter(v => typeof v === "string").join(" ");
  const category = parseMarketplaceCategory(meta.category) ?? (/react|vue|frontend|nextjs/i.test(corpus) ? "frontend"
    : /design|figma/i.test(corpus) ? "design" : /test|debug/i.test(corpus) ? "qa"
    : /deploy|docker|ops/i.test(corpus) ? "ops" : /api|backend|code/i.test(corpus) ? "backend" : "office");
  const role = parseMarketplaceRole(meta.role) ?? parseMarketplaceRole(category);
  return normalizeMarketplaceItem({
    id, name, summary: str(meta.description) || str(meta.previewExcerpt) || name,
    author: str(meta.author) || str(obj(meta.author).name), version: meta.version, keywords,
    categories: [category], roles: role ? [role] : [], previewExcerpt: meta.previewExcerpt,
    homepageUrl: repoUrl, previewMarkdownUrl: preview(repoUrl, gitRef, subdir),
    installSpec: { type: "git", repoUrl, gitRef, subdir, commitSha: sha },
  });
}

function baseRepo(config: Config) {
  const u = new URL(config.url);
  const [owner, repo, ref] = u.pathname.slice(1).split("/");
  if (u.hostname === "raw.githubusercontent.com" && owner && repo && ref) {
    return { repo: "https://github.com/" + owner + "/" + repo, ref: config.gitRef ?? ref };
  }
  const match = u.pathname.match(/^(.+?)\/raw\/(?:branch|tag)\/([^/]+)\//);
  return { repo: u.origin + (match?.[1] ?? u.pathname.replace(/\/(?:\.claude-plugin\/)?[^/]+\.json$/i, "")), ref: config.gitRef ?? match?.[2] ?? "main" };
}
export function parseCommunityIndex(raw: unknown, config: Config) {
  const doc = obj(raw);
  const items = new Map<string, SkillMarketplaceItem>();
  const add = (item: SkillMarketplaceItem | undefined, data: Obj) => {
    if (!item || item.installSpec.type !== "git" || items.has(item.id)) return;
    const spec = item.installSpec;
    spec.repoUrl = httpsUrl(spec.repoUrl);
    validateGitRef(spec.gitRef);
    const files = scriptFiles(data.scriptFiles);
    items.set(item.id, { ...item, trustLevel: config.trustLevel, hasScripts: files.length > 0 || data.hasScripts === true,
      scriptFiles: files, previewMarkdownUrl: item.previewMarkdownUrl ?? preview(spec.repoUrl, spec.gitRef ?? "main", spec.subdir ?? "") });
  };
  if (doc.schemaVersion === 1 && Array.isArray(doc.items)) {
    const data = new Map(doc.items.map(v => [str(obj(v).id).toLowerCase(), obj(v)]));
    for (const item of parseMarketplaceIndexDocument({ ...doc, starterPacks: [] }).items) {
      add(item, data.get(item.id) ?? {});
      if (items.size > SKILL_SOURCE_MAX_SKILLS) break;
    }
  } else if (Array.isArray(doc.plugins)) {
    const base = baseRepo(config);
    outer: for (const entry of doc.plugins) {
      const plugin = obj(entry);
      const source = obj(plugin.source);
      const rawSource = str(plugin.source);
      const github = source.source === "github";
      const external = github || /^https:\/\//i.test(rawSource) || !!source.url;
      if (github && !/^[\w.-]+\/[\w.-]+$/.test(str(source.repo))) continue;
      if (plugin.source && typeof plugin.source !== "string" && !external) continue;
      const repo = httpsUrl(github ? "https://github.com/" + source.repo : external ? rawSource || str(source.url) : base.repo);
      const ref = validateGitRef(str(source.ref)) ?? (external ? "main" : base.ref);
      const prefix = relativeDir(external ? str(source.path) : rawSource);
      const skills = Array.isArray(plugin.skills) ? plugin.skills : [""];
      for (const skill of skills) {
        if (typeof skill !== "string") continue;
        const dir = [prefix, relativeDir(skill)].filter(Boolean).join("/");
        const meta = { ...plugin, author: plugin.author ?? doc.owner, name: skill ? dir.split("/").pop() : plugin.name };
        add(fromRepo(repo, ref, dir, meta), plugin);
        if (items.size > SKILL_SOURCE_MAX_SKILLS) break outer;
      }
    }
  }
  if (!items.size) throw new SkillCenterActionError(502, "source_empty", "未发现可安装的技能");
  return { items: [...items.values()].slice(0, SKILL_SOURCE_MAX_SKILLS), truncated: items.size > SKILL_SOURCE_MAX_SKILLS };
}

export class JsonIndexSourceAdapter {
  constructor(private readonly options: SourceOptions) {}
  async fetch(config: Config, previous?: SourceCache): Promise<SourceCache> {
    const signal = AbortSignal.timeout(10_000);
    await guardUrl(config.url, this.options);
    const response = await (this.options.fetchImpl ?? fetch)(config.url, {
      signal, redirect: "manual", headers: { Accept: "application/json", ...(previous?.etag ? { "If-None-Match": previous.etag } : {}) },
    });
    const fetchedAt = (this.options.now ?? Date.now)();
    if (response.status === 304 && previous) return { ...previous, fetchedAt };
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("source_http_error");
    }
    const raw = JSON.parse((await readResponseTextBounded(response, INDEX_BYTES)).text);
    const community = config.builtin ? undefined : parseCommunityIndex(raw, config);
    const index: SkillMarketplaceIndexDocument = community
      ? { schemaVersion: 1, generatedAt: new Date(fetchedAt).toISOString(), items: community.items, starterPacks: [] }
      : parseMarketplaceIndexDocument(raw);
    if (!index.items.length) throw new Error("source_empty");
    return { index, fetchedAt, etag: response.headers.get("etag") ?? undefined, truncated: community?.truncated };
  }
}
