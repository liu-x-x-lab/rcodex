import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { parseSkillFrontmatter } from "../taskbot-skills.js";
import { validateGitRef } from "../user-plugins/git-installer.js";
import { guardUrl, fromRepo, parseCommunityIndex, scriptFiles, relativeDir, type SourceOptions } from "./marketplace-source-fetcher.js";
import { INDEX_BYTES, SKILL_SOURCE_GIT_MAX_DEPTH, SKILL_SOURCE_GIT_MAX_TREE_ENTRIES,
  SKILL_SOURCE_MAX_SKILLS, SKILL_SOURCE_MAX_SKILL_MD_BYTES, SKILL_SOURCE_GIT_LS_REMOTE_TIMEOUT_MS,
  SKILL_SOURCE_GIT_CLONE_TIMEOUT_MS, SKILL_SOURCE_GIT_TOTAL_TIMEOUT_MS, SKILL_SOURCE_GIT_MAX_STAGING_BYTES,
  type SkillMarketplaceSourceConfig as Config, type SourceCache } from "./marketplace-source-types.js";
import type { SkillMarketplaceItem } from "./marketplace-types.js";
import { SkillCenterActionError } from "./types.js";

interface GitOptions { cwd: string; timeout: number; limit: number; stdin?: string }
export type GitRunner = (args: string[], options: GitOptions) => Promise<string>;
const tooLarge = () => new SkillCenterActionError(502, "source_repo_too_large", "仓库临时文件超过 50 MB");
async function checkSize(root: string) {
  let total = 0;
  const pending = [root];
  while (pending.length) {
    const dir = pending.pop()!;
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) pending.push(file);
      if (entry.isFile()) total += (await fs.lstat(file)).size;
      if (total > SKILL_SOURCE_GIT_MAX_STAGING_BYTES) throw tooLarge();
    }
  }
}

// 禁用宿主凭据、协议重写和重定向；限时杀掉整个 Git 进程组，避免残留的远端助手继续写盘。
const runGit: GitRunner = (args, { cwd, timeout, limit, stdin }) => new Promise((resolve, reject) => {
  const grouped = process.platform !== "win32";
  const child = spawn("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.symlinks=false",
    "-c", "protocol.file.allow=never", "-c", "http.followRedirects=false", "-c", "credential.helper=", ...args], {
    cwd, detached: grouped, windowsHide: true,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP,
      GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: os.devNull, GIT_ALLOW_PROTOCOL: "https", LC_ALL: "C" },
  });
  const chunks: Buffer[] = [];
  let length = 0;
  let stderr = "";
  let failure: Error | undefined;
  let cut = false;
  function stop(error?: Error) {
    if (failure || cut) return;
    failure = error;
    cut = !error;
    if (!child.pid) return;
    try {
      if (grouped) process.kill(-child.pid, "SIGKILL");
      else child.kill("SIGKILL");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ESRCH") child.kill("SIGKILL");
    }
  }
  const timer = setTimeout(() => stop(new Error("source_timeout")), timeout);
  let checking = false;
  const monitor = args.includes("clone") || args.includes("fetch") ? setInterval(() => {
    if (checking) return;
    checking = true;
    void checkSize(cwd).catch(e => { if (e.code !== "ENOENT") stop(e); }).finally(() => { checking = false; });
  }, 100) : undefined;
  child.on("error", error => { failure = error; });
  child.stdin.on("error", e => { if ((e as NodeJS.ErrnoException).code !== "EPIPE") stop(e); });
  child.stdin.end(stdin);
  child.stderr.on("data", part => { if (stderr.length < 4096) stderr += String(part).slice(0, 4096); });
  child.stdout.on("data", (part: Buffer) => {
    if (cut || failure) return;
    chunks.push(part.subarray(0, limit - length));
    length += part.length;
    if (length > limit) stop();
  });
  child.on("close", code => {
    clearTimeout(timer);
    clearInterval(monitor);
    if (failure) return reject(failure);
    if (code && !cut) return reject(new Error(/filter.*(unsupported|not supported|not recognized|invalid)/i.test(stderr)
      ? "filter_unsupported" : "source_git_failed"));
    resolve(Buffer.concat(chunks).toString("utf8"));
  });
});

const ignored = new Set([".git", ".github", "node_modules", "dist", "build", "vendor", "__pycache__"]);
function included(file: string, roots: string[]) {
  const parts = file.split("/").slice(0, -1);
  if (parts.some(p => ignored.has(p) || (p.startsWith(".") && ![".curated", ".claude-plugin"].includes(p)))) return false;
  return roots.some(root => (!root || file.startsWith(root + "/")) &&
    parts.length - (root ? root.split("/").length : 0) <= SKILL_SOURCE_GIT_MAX_DEPTH);
}
function metadata(text: string) {
  const header = text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const fields: Record<string, unknown> = {};
  for (const [, key, value] of (header?.[1] ?? "").matchAll(/^(version|author|category|role|tags|keywords):[ \t]*(.*)$/gm)) {
    const v = value.trim().replace(/^['"]|['"]$/g, "");
    fields[key] = key === "keywords" || key === "tags" ? v.replace(/[\[\]"']/g, "").split(",") : v;
  }
  const previewExcerpt = text.slice(header?.[0].length ?? 0).trim().split(/\r?\n\s*\r?\n/)[0]?.slice(0, 600);
  return { ...fields, ...parseSkillFrontmatter(text), previewExcerpt };
}
export class GitRepoSourceAdapter {
  constructor(private readonly options: SourceOptions) {}
  async fetch(config: Config, previous?: SourceCache): Promise<SourceCache> {
    const until = Date.now() + SKILL_SOURCE_GIT_TOTAL_TIMEOUT_MS;
    const git = this.options.gitRunner ?? runGit;
    const run = (args: string[], cwd: string, limit: number, timeout = SKILL_SOURCE_GIT_TOTAL_TIMEOUT_MS, stdin?: string) => {
      const remaining = Math.min(until - Date.now(), timeout);
      if (remaining <= 0) throw new Error("source_timeout");
      return git(args, { cwd, timeout: remaining, limit, stdin });
    };
    await guardUrl(config.url, this.options, true);
    const ref = validateGitRef(config.gitRef) ?? "main";
    const probe = await run(["ls-remote", "--heads", "--", config.url, ref], os.tmpdir(), 4096, SKILL_SOURCE_GIT_LS_REMOTE_TIMEOUT_MS);
    const sha = probe.split("\n").find(line => line.endsWith("\trefs/heads/" + ref))?.split("\t")[0];
    const now = this.options.now ?? Date.now;
    if (sha && previous?.commitSha === sha) return { ...previous, fetchedAt: now() };
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-market-"));
    const repo = path.join(tmp, "repo");
    try {
      const args = ["--no-checkout", "--depth=1", "--single-branch", "--branch", ref, "--", config.url, repo];
      try {
        await run(["clone", "--filter=blob:none", ...args], tmp, 4096, SKILL_SOURCE_GIT_CLONE_TIMEOUT_MS);
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "filter_unsupported") throw error;
        await fs.rm(repo, { recursive: true, force: true });
        await run(["clone", ...args], tmp, 4096, SKILL_SOURCE_GIT_CLONE_TIMEOUT_MS);
      }
      await checkSize(tmp);
      const commitSha = (await run(["rev-parse", "HEAD"], repo, 128)).trim();
      if (!/^[0-9a-f]{40,64}$/.test(commitSha)) throw new Error("source_git_failed");
      const tree = await run(["ls-tree", "-r", "-z", "HEAD"], repo, INDEX_BYTES);
      const records = tree.split("\0");
      records.pop();
      let truncated = records.length > SKILL_SOURCE_GIT_MAX_TREE_ENTRIES || !tree.endsWith("\0");
      const files = new Map<string, string>();
      for (const entry of records.slice(0, SKILL_SOURCE_GIT_MAX_TREE_ENTRIES)) {
        const match = entry.match(/^100(?:644|755) blob ([a-f0-9]{40,64})\t([^\x00-\x1f\\:]{1,384})$/);
        if (match) files.set(match[2], match[1]);
      }
      const roots = config.scanRoots?.length ? config.scanRoots.map(relativeDir) : [""];
      const paths = [...files.keys()].filter(p => /(^|\/)SKILL\.md$/.test(p) && included(p, roots)).sort();
      truncated ||= paths.length > SKILL_SOURCE_MAX_SKILLS;
      paths.length = Math.min(paths.length, SKILL_SOURCE_MAX_SKILLS);
      const manifest = ".claude-plugin/marketplace.json";
      // 批量预取所需对象，避免 partial clone 对每个 SKILL.md 各发一次远端请求。
      if (!this.options.gitRunner && paths.length && await fs.stat(path.join(repo, ".git", "objects", "pack")).then(s => s.isDirectory())) {
        const packs = await fs.readdir(path.join(repo, ".git", "objects", "pack"));
        if (packs.some(p => p.endsWith(".promisor"))) {
          const ids = [...new Set([...paths, manifest].map(p => files.get(p)).filter(Boolean))];
          await run(["-c", "fetch.negotiationAlgorithm=noop", "fetch", "--no-tags", "--no-write-fetch-head", "--recurse-submodules=no", "--filter=blob:none", "--stdin", "origin"], repo, 4096, undefined, ids.join("\n") + "\n");
          await checkSize(tmp);
        }
      }
      const extras = new Map<string, SkillMarketplaceItem>();
      if (files.has(manifest)) {
        const raw = await run(["show", "HEAD:" + manifest], repo, INDEX_BYTES);
        try {
          for (const item of parseCommunityIndex(JSON.parse(raw), config).items) {
            if (item.installSpec.type === "git") extras.set(item.installSpec.subdir ?? "", item);
          }
        } catch {
          // 可选插件描述不兼容时仍以实际 SKILL.md 为准。
        }
      }
      const items = new Map<string, SkillMarketplaceItem>();
      const scripts = [...files.keys()].filter(file => scriptFiles([file]).length);
      for (const file of paths) {
        const text = await run(["show", "HEAD:" + file], repo, SKILL_SOURCE_MAX_SKILL_MD_BYTES);
        const dir = file.slice(0, -"SKILL.md".length).replace(/\/$/, "");
        const extra = extras.get(dir);
        const item = fromRepo(config.url, ref, dir, { author: extra?.author, version: extra?.version,
          category: extra?.categories[0], keywords: extra?.keywords, ...metadata(text) }, commitSha);
        if (!item || items.has(item.id)) continue;
        const scriptPaths = scripts.filter(p => !dir || p.startsWith(dir + "/")).slice(0, 32).map(p => p.slice(dir ? dir.length + 1 : 0));
        items.set(item.id, { ...item, trustLevel: config.trustLevel, scriptFiles: scriptPaths, hasScripts: !!scriptPaths.length });
      }
      if (!items.size) throw new SkillCenterActionError(502, "source_empty", "仓库中未发现可用技能");
      const fetchedAt = now();
      return { fetchedAt, commitSha, truncated, index: { schemaVersion: 1, generatedAt: new Date(fetchedAt).toISOString(),
        items: [...items.values()], starterPacks: [] } };
    } finally {
      await fs.rm(tmp, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
