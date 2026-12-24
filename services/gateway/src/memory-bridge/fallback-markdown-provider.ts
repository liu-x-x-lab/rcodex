import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  allowedUriPrefixesForScope,
  buildBotGlobalRuleUri,
  formatMemoryMarkdownWithFrontmatter,
  inferScopeFromUri,
  isUriAllowedForScope,
  normalizeVikingUri,
  parseMemoryFrontmatter,
  type MemoryHit,
  type MemoryScope,
  type MemoryScopeContext,
  type PendingConstitutionProposal,
} from "./memory-bridge-types.js";

function tokenizeForSearch(text: string): string[] {
  const normalized = text.normalize("NFKC").toLowerCase();
  const tokens = new Set<string>();
  for (const match of normalized.matchAll(/[\p{Script=Han}]+|[\p{L}\p{N}_.-]+/gu)) {
    const term = match[0];
    if (/\p{Script=Han}/u.test(term)) {
      const chars = [...term];
      for (let i = 0; i < chars.length; i += 1) {
        tokens.add(chars[i]!);
        if (i + 1 < chars.length) {
          tokens.add(chars[i]! + chars[i + 1]!);
        }
      }
    } else if (term.length >= 2) {
      tokens.add(term);
    }
  }
  return [...tokens];
}

function scoreTextOverlap(queryTokens: string[], haystack: string): number {
  if (queryTokens.length === 0 || !haystack.trim()) return 0;
  const target = new Set(tokenizeForSearch(haystack));
  let hits = 0;
  for (const token of queryTokens) {
    if (target.has(token)) hits += 1;
  }
  return hits / Math.max(1, queryTokens.length);
}

function safeRelativeFromUri(uri: string): string {
  const normalized = normalizeVikingUri(uri);
  const withoutScheme = normalized.slice("viking://".length);
  const parts = withoutScheme.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === "." || p === "..")) {
    throw new Error("memory_uri_invalid");
  }
  return path.join(...parts);
}

async function listMarkdownFilesRecursive(rootDir: string, limit = 250): Promise<string[]> {
  const results: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    if (results.length >= limit) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= limit) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        results.push(full);
      }
    }
  };
  await walk(rootDir);
  return results;
}

/**
 * 本地零外部依赖的 Markdown 记忆兜底提供者：
 * - 当未配置 OpenViking 或外部服务熔断降级时自动接管检索、读取与提案暂存；
 * - 持久化本地 Repo Map 缓存、本地记忆条目与 L3 待管理员审批收件箱。
 */
export class FallbackMarkdownProvider {
  readonly cacheRootDir: string;
  readonly repoMapRootDir: string;
  readonly entriesRootDir: string;
  readonly pendingProposalsPath: string;

  constructor(dataDir: string) {
    this.cacheRootDir = path.join(dataDir, "memory-cache");
    this.repoMapRootDir = path.join(this.cacheRootDir, "repo-map");
    this.entriesRootDir = path.join(this.cacheRootDir, "entries");
    this.pendingProposalsPath = path.join(this.cacheRootDir, "pending-proposals.json");
  }

  repoMapProjectDir(projectId: string): string {
    return path.join(this.repoMapRootDir, projectId);
  }

  private entryDiskPath(uri: string): string {
    const rel = safeRelativeFromUri(uri);
    const full = path.resolve(this.entriesRootDir, rel);
    const base = path.resolve(this.entriesRootDir);
    if (!full.startsWith(`${base}${path.sep}`) && full !== base) {
      throw new Error("memory_uri_invalid");
    }
    return full;
  }

  async writeLocalEntry(uri: string, content: string): Promise<void> {
    const diskPath = this.entryDiskPath(uri);
    await fs.mkdir(path.dirname(diskPath), { recursive: true, mode: 0o700 });
    await fs.writeFile(diskPath, content, { encoding: "utf8", mode: 0o600 });
  }

  async readRepoMapIndexOnly(projectId: string): Promise<string> {
    if (!projectId) return "";
    const projectDir = this.repoMapProjectDir(projectId);
    try {
      return await fs.readFile(path.join(projectDir, "_index.md"), "utf8");
    } catch {
      return "";
    }
  }

  async readRepoMap(
    projectId: string,
    opts?: { focusPath?: string; query?: string },
  ): Promise<string> {
    const projectDir = this.repoMapProjectDir(projectId);
    const focus = opts?.focusPath?.trim().replace(/\\/g, "/").replace(/^\/+/, "");
    const query = opts?.query?.trim().toLowerCase();

    if (focus || query) {
      const modulesDir = path.join(projectDir, "modules");
      try {
        const files = await fs.readdir(modulesDir);
        const scored: Array<{ name: string; content: string; score: number }> = [];
        for (const file of files) {
          if (!file.endsWith(".md")) continue;
          const content = await fs.readFile(path.join(modulesDir, file), "utf8");
          const lower = content.toLowerCase();
          let score = 0;
          if (focus && lower.includes(focus.toLowerCase())) score += 5;
          if (query) {
            const qTokens = tokenizeForSearch(query);
            score += scoreTextOverlap(qTokens, content) * 3;
          }
          if (score > 0) {
            scored.push({ name: file, content, score });
          }
        }
        scored.sort((a, b) => b.score - a.score);
        if (scored.length > 0) {
          return scored
            .slice(0, 3)
            .map((s) => s.content.trim())
            .join("\n\n---\n\n");
        }
      } catch {
        // 模块目录尚不存在时回落读取总索引
      }
    }

    try {
      return await fs.readFile(path.join(projectDir, "_index.md"), "utf8");
    } catch {
      return "";
    }
  }

  async read(
    ctx: MemoryScopeContext,
    uri: string,
    level: "abstract" | "overview" | "full" = "full",
    opts?: { userNamespace?: string },
  ): Promise<string> {
    const normalized = normalizeVikingUri(uri);
    if (!isUriAllowedForScope(normalized, ctx, opts)) {
      throw new Error("memory_uri_forbidden");
    }

    if (ctx.projectId) {
      const repoPrefix = `viking://resources/projects/${ctx.projectId}/repo-map/`;
      if (normalized.startsWith(repoPrefix)) {
        const rel = normalized.slice(repoPrefix.length);
        const target = path.resolve(this.repoMapProjectDir(ctx.projectId), rel);
        const root = path.resolve(this.repoMapProjectDir(ctx.projectId));
        if (!target.startsWith(`${root}${path.sep}`)) {
          throw new Error("memory_uri_invalid");
        }
        const raw = await fs.readFile(target, "utf8");
        return sliceByLevel(raw, level);
      }
    }

    if (ctx.botId && ctx.botHomeDir && normalized === buildBotGlobalRuleUri(ctx.botId, "legacy-memory")) {
      const raw = await fs.readFile(path.join(ctx.botHomeDir, "MEMORY.md"), "utf8");
      return sliceByLevel(raw, level);
    }

    const diskPath = this.entryDiskPath(normalized);
    const raw = await fs.readFile(diskPath, "utf8");
    return sliceByLevel(raw, level);
  }

  async search(
    ctx: MemoryScopeContext,
    query: string,
    opts?: { scope?: MemoryScope; limit?: number; userNamespace?: string },
  ): Promise<MemoryHit[]> {
    const limit = Math.max(1, Math.min(20, opts?.limit ?? 5));
    const queryTokens = tokenizeForSearch(query);
    const prefixes = allowedUriPrefixesForScope(ctx, opts?.scope, opts);
    const hits: MemoryHit[] = [];

    // 1. 检索本地 entries 缓存
    const files = await listMarkdownFilesRecursive(this.entriesRootDir, 300);
    const baseEntries = path.resolve(this.entriesRootDir);
    for (const fullPath of files) {
      const rel = path.relative(baseEntries, fullPath).split(path.sep).join("/");
      const uri = `viking://${rel}`;
      if (!prefixes.some((p) => uri.startsWith(p))) continue;
      let raw: string;
      try {
        raw = await fs.readFile(fullPath, "utf8");
      } catch {
        continue;
      }
      const parsed = parseMemoryFrontmatter(raw);
      const status = parsed.meta.status ?? "active";
      if (status === "forgotten") continue;
      const bodyText = `${parsed.title ?? ""}\n${parsed.body}`;
      const score = queryTokens.length === 0 ? 0.4 : scoreTextOverlap(queryTokens, bodyText);
      if (queryTokens.length > 0 && score <= 0) continue;
      const adjustedScore = status === "stale" ? score * 0.65 : score;
      const abstract = summarizeSnippet(parsed.body, 180);
      hits.push({
        uri,
        title: parsed.title || path.basename(fullPath, ".md"),
        scope: parsed.meta.scope ?? inferScopeFromUri(uri),
        tier: parsed.meta.tier ?? "L2_EXPERIENCE",
        status: status === "stale" || status === "superseded" || status === "pending_approval"
          ? status
          : "active",
        score: adjustedScore,
        abstract,
        overview: summarizeSnippet(parsed.body, 480),
        ...(parsed.meta.relatedPaths ? { relatedPaths: parsed.meta.relatedPaths } : {}),
        ...(parsed.meta.sourceCommit ? { sourceCommit: parsed.meta.sourceCommit } : {}),
        ...(parsed.meta.staleReason ? { staleReason: parsed.meta.staleReason } : {}),
      });
    }

    // 2. 检索本地 Repo Map 模块缓存（scope 未限定或为 project 时纳入）
    if (ctx.projectId && (!opts?.scope || opts.scope === "project")) {
      const modulesDir = path.join(this.repoMapProjectDir(ctx.projectId), "modules");
      const moduleFiles = await listMarkdownFilesRecursive(modulesDir, 100);
      for (const fullPath of moduleFiles) {
        let raw: string;
        try {
          raw = await fs.readFile(fullPath, "utf8");
        } catch {
          continue;
        }
        const score = queryTokens.length === 0 ? 0.35 : scoreTextOverlap(queryTokens, raw);
        if (queryTokens.length > 0 && score <= 0) continue;
        const rel = path.relative(this.repoMapProjectDir(ctx.projectId), fullPath).split(path.sep).join("/");
        hits.push({
          uri: `viking://resources/projects/${ctx.projectId}/repo-map/${rel}`,
          title: `RepoMap: ${path.basename(fullPath, ".md")}`,
          scope: "project",
          tier: "L1_CACHE",
          status: "active",
          score,
          abstract: summarizeSnippet(raw, 180),
          overview: summarizeSnippet(raw, 480),
        });
      }
    }

    // 3. 兜底读取 Bot 现有 MEMORY.md
    if (ctx.botId && ctx.botHomeDir && (!opts?.scope || opts.scope === "bot_global" || opts.scope === "bot_project")) {
      try {
        const legacyMemory = await fs.readFile(path.join(ctx.botHomeDir, "MEMORY.md"), "utf8");
        if (legacyMemory.trim()) {
          const score = queryTokens.length === 0 ? 0.3 : scoreTextOverlap(queryTokens, legacyMemory);
          if (score > 0 || queryTokens.length === 0) {
            hits.push({
              uri: buildBotGlobalRuleUri(ctx.botId, "legacy-memory"),
              title: "智能体长期记忆 (MEMORY.md)",
              scope: "bot_global",
              tier: "L2_EXPERIENCE",
              status: "active",
              score: Math.max(0.2, score),
              abstract: summarizeSnippet(legacyMemory, 180),
              overview: summarizeSnippet(legacyMemory, 480),
            });
          }
        }
      } catch {
        // 无 MEMORY.md 时跳过
      }
    }

    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, limit);
  }

  async appendPendingProposal(input: Omit<PendingConstitutionProposal, "id" | "status" | "createdAt">): Promise<PendingConstitutionProposal> {
    await fs.mkdir(this.cacheRootDir, { recursive: true, mode: 0o700 });
    const list = await this.listPendingProposals();
    const record: PendingConstitutionProposal = {
      ...input,
      id: `prop_${randomUUID().slice(0, 10)}`,
      status: "pending_approval",
      createdAt: new Date().toISOString(),
    };
    list.push(record);
    const bounded = list.slice(-200);
    await fs.writeFile(this.pendingProposalsPath, JSON.stringify(bounded, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    return record;
  }

  async listPendingProposals(): Promise<PendingConstitutionProposal[]> {
    try {
      const raw = await fs.readFile(this.pendingProposalsPath, "utf8");
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as PendingConstitutionProposal[]) : [];
    } catch {
      return [];
    }
  }

  async markProjectEntriesStale(
    projectId: string,
    changedPaths: string[],
    commitSha: string,
  ): Promise<string[]> {
    if (changedPaths.length === 0) return [];
    const normalizedChanged = new Set(changedPaths.map((p) => p.replace(/\\/g, "/")));
    const files = await listMarkdownFilesRecursive(this.entriesRootDir, 300);
    const baseEntries = path.resolve(this.entriesRootDir);
    const staleUris: string[] = [];

    for (const fullPath of files) {
      const rel = path.relative(baseEntries, fullPath).split(path.sep).join("/");
      const uri = `viking://${rel}`;
      if (!uri.includes(`/projects/${projectId}/`)) continue;
      let raw: string;
      try {
        raw = await fs.readFile(fullPath, "utf8");
      } catch {
        continue;
      }
      const parsed = parseMemoryFrontmatter(raw);
      if (!parsed.meta.relatedPaths || parsed.meta.relatedPaths.length === 0) continue;
      const hitPath = parsed.meta.relatedPaths.find((rp) => {
        const clean = rp.replace(/\\/g, "/");
        if (normalizedChanged.has(clean)) return true;
        return [...normalizedChanged].some((cp) => cp.startsWith(`${clean}/`) || clean.startsWith(`${cp}/`));
      });
      if (!hitPath) continue;
      if (parsed.meta.status === "stale" && parsed.meta.sourceCommit === commitSha) continue;

      const reason = `关联文件 ${hitPath} 已于提交 ${commitSha.slice(0, 8)} 变更`;
      const updated = formatMemoryMarkdownWithFrontmatter(
        {
          id: parsed.meta.id || path.basename(fullPath, ".md"),
          scope: parsed.meta.scope || inferScopeFromUri(uri),
          tier: parsed.meta.tier || "L2_EXPERIENCE",
          status: "stale",
          ...(parsed.meta.projectId ? { projectId: parsed.meta.projectId } : { projectId }),
          ...(parsed.meta.botId ? { botId: parsed.meta.botId } : {}),
          ...(parsed.meta.groupId ? { groupId: parsed.meta.groupId } : {}),
          sourceCommit: commitSha.slice(0, 8),
          relatedPaths: parsed.meta.relatedPaths,
          ...(parsed.meta.sourceRef ? { sourceRef: parsed.meta.sourceRef } : {}),
          staleReason: reason,
          updatedAt: new Date().toISOString(),
        },
        parsed.title || path.basename(fullPath, ".md"),
        parsed.body,
      );
      await fs.writeFile(fullPath, updated, { encoding: "utf8", mode: 0o600 });
      staleUris.push(uri);
    }
    return staleUris;
  }
}

function summarizeSnippet(raw: string, maxChars: number): string {
  const cleaned = raw
    .replace(/^---[\s\S]*?---\n*/m, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...cleaned];
  return chars.length <= maxChars ? cleaned : `${chars.slice(0, maxChars - 1).join("")}…`;
}

function sliceByLevel(raw: string, level: "abstract" | "overview" | "full"): string {
  if (level === "full") return raw;
  if (level === "abstract") return summarizeSnippet(raw, 280);
  return summarizeSnippet(raw, 1_400);
}

interface ParsedRepoMapModule {
  modKey: string;
  fileCount: number;
  samples: string;
}

/**
 * 按需精简本地 L0 Repo Map 索引：
 * - 命中相关模块时输出 100~200 字符的 Top 2~3 相关入口；
 * - 未命中具体模块或 _index.md 缺失但有 projectId 时输出 <= 90 字符的极简指针，不扫描全仓。
 */
export function formatCompactRepoMap(input: {
  projectId: string;
  indexMarkdown?: string;
  query: string;
  targetPaths?: readonly string[];
}): { text: string; headCommit?: string; matchedModulesCount: number } {
  const indexText = input.indexMarkdown ?? "";
  const commitMatch = /headCommit:\s*`([a-f0-9]+)`/i.exec(indexText);
  const shortCommit = commitMatch?.[1]?.slice(0, 8);
  const totalMatch = /模块总数:\s*(\d+)/.exec(indexText);
  const parsedModules: ParsedRepoMapModule[] = [];

  for (const line of indexText.split(/\r?\n/)) {
    const m = /^-\s+`([^`]+)`（(\d+)\s*文件）[：:]\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    const modKey = m[1]!.trim();
    const fileCount = Number.parseInt(m[2] ?? "0", 10);
    const samples = (m[3] ?? "").trim();
    if (modKey) {
      parsedModules.push({ modKey, fileCount: Number.isFinite(fileCount) ? fileCount : 0, samples });
    }
  }

  const totalModules = totalMatch
    ? Number.parseInt(totalMatch[1] ?? "0", 10)
    : parsedModules.length;
  const normalizedTargets = (input.targetPaths ?? [])
    .map((p) => p.trim().replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase())
    .filter(Boolean);
  const queryLower = input.query.toLowerCase();
  const queryTokens = tokenizeForSearch(input.query);

  const scored: Array<{ mod: ParsedRepoMapModule; score: number }> = [];
  for (const mod of parsedModules) {
    const modLower = mod.modKey.toLowerCase();
    const modBase = path.posix.basename(modLower);
    const samplesLower = mod.samples.toLowerCase();
    let score = 0;

    for (const tp of normalizedTargets) {
      if (tp === modLower || tp.startsWith(`${modLower}/`) || modLower.startsWith(`${tp}/`)) {
        score += 10;
      } else if (modBase.length >= 3 && tp.includes(modBase)) {
        score += 4;
      }
    }
    if (queryLower.includes(modLower)) {
      score += 8;
    } else if (modBase.length >= 3 && queryLower.includes(modBase)) {
      score += 4;
    }

    const haystack = `${modLower} ${samplesLower}`;
    for (const tok of queryTokens) {
      if (tok.length >= 2 && haystack.includes(tok)) {
        score += modLower.includes(tok) ? 3 : 2;
      }
    }

    if (score > 0) {
      scored.push({ mod, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.mod.fileCount - a.mod.fileCount);
  const commitTag = shortCommit ? ` (@${shortCommit})` : "";
  const headerPrefix = `项目: ${input.projectId}${commitTag}`;

  if (scored.length > 0) {
    const topCandidates = scored.slice(0, 3).map(({ mod }) => `${mod.modKey}(${mod.fileCount}文件)`);
    const selected: string[] = [];
    for (const entryText of topCandidates) {
      const candidateList = [...selected, entryText].join(", ");
      const candidatePrompt = `${headerPrefix} | 相关入口: ${candidateList} | 详情调 repo_map(focusPath)`;
      if (selected.length === 0 || [...candidatePrompt].length <= 200) {
        selected.push(entryText);
      } else {
        break;
      }
    }
    const text = `${headerPrefix} | 相关入口: ${selected.join(", ")} | 详情调 repo_map(focusPath)`;
    return {
      text: [...text].length <= 200 ? text : [...text].slice(0, 200).join(""),
      headCommit: shortCommit,
      matchedModulesCount: selected.length,
    };
  }

  // 未匹配具体模块或缺失 _index.md 时输出极简指针（严格 <= 90 字符）
  const modulePart = totalModules > 0 ? `共 ${totalModules} 模块，` : "";
  const candidates = [
    `${headerPrefix} | ${modulePart}查目录与符号请调用 repo_map(focusPath)`,
    `项目: ${input.projectId} | ${modulePart}查目录与符号请调用 repo_map(focusPath)`,
    `项目: ${input.projectId} | 查目录与符号请调用 repo_map(focusPath)`,
    `${modulePart}查目录与符号请调用 repo_map(focusPath)`,
  ];
  const compact = candidates.find((c) => [...c].length <= 90) ?? candidates[candidates.length - 1]!.slice(0, 90);
  return {
    text: compact,
    headCommit: shortCommit,
    matchedModulesCount: 0,
  };
}
