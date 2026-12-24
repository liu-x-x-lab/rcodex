import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  buildProjectRepoMapIndexUri,
  buildProjectRepoMapModuleUri,
  resolveCanonicalProjectId,
  sanitizeSlug,
} from "./memory-bridge-types.js";
import type { FallbackMarkdownProvider } from "./fallback-markdown-provider.js";
import {
  isPureTestFilePath,
  type MemoryGovernanceStore,
} from "./memory-governance-store.js";
import type { MemoryRepoMapOverview } from "./memory-governance-types.js";
import type { OpenVikingClient } from "./openviking-client.js";

const execFileAsync = promisify(execFile);

const MAX_REPO_FILE_BYTES = 128 * 1024;
const DEFAULT_DEBOUNCE_MS = 10_000;
const MAX_BATCH_OPERATIONS = 50;
const MAX_INDEX_MODULES = 40;

const IGNORED_PATH_SEGMENTS = new Set([
  "node_modules",
  "dist",
  "build",
  ".git",
  ".next",
  ".nuxt",
  ".venv",
  "venv",
  "__pycache__",
  "target",
  "coverage",
]);

const IGNORED_FILENAMES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "Cargo.lock",
  "pubspec.lock",
]);

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".svg",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".pdf", ".zip", ".gz", ".tar", ".tgz", ".exe", ".dll", ".so", ".dylib",
  ".apk", ".ipa", ".bin", ".sqlite", ".db", ".mp4", ".mp3", ".wav",
]);

interface RepoMapSyncState {
  projectId: string;
  canonicalRepoRoot: string;
  lastSyncedCommit: string;
  updatedAt: string;
}

interface ModuleFileEntry {
  relPath: string;
  summary: string;
  symbols: string[];
}

function isIgnoredRepoPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/");
  const segments = normalized.split("/");
  if (segments.some((seg) => IGNORED_PATH_SEGMENTS.has(seg))) return true;
  const base = path.basename(normalized);
  if (IGNORED_FILENAMES.has(base)) return true;
  const ext = path.extname(base).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) return true;
  return false;
}

function resolveModuleKey(relPath: string): string {
  const dir = path.posix.dirname(relPath.replace(/\\/g, "/"));
  if (!dir || dir === ".") return "root";
  const parts = dir.split("/").filter(Boolean);
  if (parts.length <= 2) return parts.join("/");
  if ((parts[0] === "services" || parts[0] === "apps" || parts[0] === "packages") && parts[2] === "src") {
    return parts.slice(0, Math.min(parts.length, 4)).join("/");
  }
  return parts.slice(0, 2).join("/");
}

/**
 * 零原生依赖的轻量符号与摘要提取器：
 * 避免引入 C++ tree-sitter，直接提取导出符号、顶层类/函数及首行注释说明。
 */
export function extractLightweightSymbols(relPath: string, content: string): {
  summary: string;
  symbols: string[];
} {
  const ext = path.extname(relPath).toLowerCase();
  const lines = content.split(/\r?\n/);
  const symbols: string[] = [];
  const seen = new Set<string>();
  let summary = "";

  const pushSym = (sym: string) => {
    const clean = sym.trim();
    if (!clean || seen.has(clean) || symbols.length >= 14) return;
    seen.add(clean);
    symbols.push(clean);
  };

  for (let i = 0; i < Math.min(lines.length, 400); i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (!summary && i < 15) {
      if (trimmed.startsWith("/**") || trimmed.startsWith("//") || trimmed.startsWith("#")) {
        const cleaned = trimmed.replace(/^[/#*\s]+|\*\/$/g, "").trim();
        if (cleaned.length >= 4 && !cleaned.startsWith("eslint") && !cleaned.startsWith("@ts-")) {
          summary = cleaned.slice(0, 72);
        }
      }
    }

    if ([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].includes(ext)) {
      const m = /^export\s+(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|const|enum)\s+([A-Za-z0-9_$]+)/.exec(trimmed);
      if (m?.[1]) pushSym(m[1]);
    } else if (ext === ".py") {
      const m = /^(?:async\s+def|def|class)\s+([A-Za-z0-9_]+)/.exec(line);
      if (m?.[1] && !m[1].startsWith("_")) pushSym(m[1]);
    } else if (ext === ".dart") {
      const m = /^(?:abstract\s+)?(?:class|mixin|extension|enum|typedef)\s+([A-Za-z0-9_]+)/.exec(trimmed);
      if (m?.[1] && !m[1].startsWith("_")) pushSym(m[1]);
    } else if (ext === ".sh") {
      const m = /^(?:function\s+)?([A-Za-z0-9_]+)\s*\(\)\s*\{/.exec(trimmed);
      if (m?.[1]) pushSym(m[1]);
    } else if (ext === ".md") {
      const m = /^#{1,2}\s+(.+)$/.exec(trimmed);
      if (m?.[1]) pushSym(m[1].slice(0, 48));
    }
  }

  return { summary, symbols };
}

export interface RepoMapSyncResult {
  projectId: string;
  canonicalRepoRoot: string;
  headCommit: string;
  syncedModules: number;
  changedFiles: string[];
  staleUris: string[];
  skipped: boolean;
}

export interface ProjectRepoMapSyncOptions {
  fallback: FallbackMarkdownProvider;
  governanceStore?: MemoryGovernanceStore;
  client?: OpenVikingClient;
  debounceMs?: number;
  maxConcurrentSyncs?: number;
  manualCooldownMs?: number;
  onLog?: (message: string) => void;
  onSkippedRemotePush?: (moduleCount: number) => void;
  onStaleEntriesMarked?: (ctx: {
    projectId: string;
    canonicalRepoRoot: string;
    commitSha: string;
    staleUris: string[];
  }) => void;
}

const DEFAULT_MANUAL_COOLDOWN_MS = 10_000;
const DEFAULT_MAX_CONCURRENT_SYNCS = 2;

/**
 * 项目增量 Repo Map 同步器与 Git 失效联动器：
 * - 仅扫描 Git 跟踪源码，忽略构建产物/二进制与 >128KB 文件；
 * - 持久化 lastSyncedCommit，通过 git diff 仅增量重算变更模块并把相关记忆标为 stale；
 * - 全局并发上限 <= 2，手动触发防抖 10s，单批写入严格 <= 50 个模块文件。
 */
export class ProjectRepoMapSync {
  private readonly fallback: FallbackMarkdownProvider;
  private readonly governanceStore?: MemoryGovernanceStore;
  private readonly client?: OpenVikingClient;
  private readonly debounceMs: number;
  private readonly maxConcurrentSyncs: number;
  private readonly manualCooldownMs: number;
  private readonly onLog?: (message: string) => void;
  private readonly onSkippedRemotePush?: (moduleCount: number) => void;
  private readonly onStaleEntriesMarked?: ProjectRepoMapSyncOptions["onStaleEntriesMarked"];
  private readonly debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly inFlightByProject = new Map<string, Promise<RepoMapSyncResult>>();
  private readonly lastManualSyncAt = new Map<string, number>();
  private activeSyncCount = 0;
  private readonly syncWaiters: Array<() => void> = [];

  constructor(options: ProjectRepoMapSyncOptions) {
    this.fallback = options.fallback;
    this.governanceStore = options.governanceStore;
    this.client = options.client;
    this.debounceMs = Math.max(0, options.debounceMs ?? DEFAULT_DEBOUNCE_MS);
    this.maxConcurrentSyncs = Math.max(1, options.maxConcurrentSyncs ?? DEFAULT_MAX_CONCURRENT_SYNCS);
    this.manualCooldownMs = Math.max(0, options.manualCooldownMs ?? DEFAULT_MANUAL_COOLDOWN_MS);
    this.onLog = options.onLog;
    this.onSkippedRemotePush = options.onSkippedRemotePush;
    this.onStaleEntriesMarked = options.onStaleEntriesMarked;
  }

  private async acquireSyncSlot(): Promise<void> {
    if (this.activeSyncCount < this.maxConcurrentSyncs) {
      this.activeSyncCount += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.syncWaiters.push(resolve);
    });
    this.activeSyncCount += 1;
  }

  private releaseSyncSlot(): void {
    this.activeSyncCount = Math.max(0, this.activeSyncCount - 1);
    const next = this.syncWaiters.shift();
    if (next) next();
  }

  isSyncInProgress(projectId: string): boolean {
    return this.inFlightByProject.has(projectId);
  }

  getCooldownRemainingMs(projectId: string, nowMs = Date.now()): number {
    const last = this.lastManualSyncAt.get(projectId);
    if (!last) return 0;
    return Math.max(0, this.manualCooldownMs - (nowMs - last));
  }

  markManualSyncTriggered(projectId: string, nowMs = Date.now()): void {
    this.lastManualSyncAt.set(projectId, nowMs);
  }

  scheduleSync(workspacePath: string, reason: "startup" | "git_change" | "manual"): void {
    const key = path.resolve(workspacePath);
    if (this.debounceTimers.has(key)) return;
    if (this.debounceMs === 0 || reason === "manual") {
      void this.syncNow(key, reason).catch(() => undefined);
      return;
    }
    const timer = setTimeout(() => {
      this.debounceTimers.delete(key);
      void this.syncNow(key, reason).catch(() => undefined);
    }, this.debounceMs);
    timer.unref?.();
    this.debounceTimers.set(key, timer);
  }

  dispose(): void {
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
  }

  async syncNow(
    workspacePath: string,
    reason: "startup" | "git_change" | "manual" = "manual",
    opts?: { forceFull?: boolean },
  ): Promise<RepoMapSyncResult> {
    const { projectId, canonicalRepoRoot } = await resolveCanonicalProjectId(workspacePath);
    const existing = this.inFlightByProject.get(projectId);
    if (existing) return existing;

    const task = (async () => {
      await this.acquireSyncSlot();
      try {
        return await this.runSync(projectId, canonicalRepoRoot, reason, opts?.forceFull === true);
      } finally {
        this.releaseSyncSlot();
      }
    })().finally(() => {
      if (this.inFlightByProject.get(projectId) === task) {
        this.inFlightByProject.delete(projectId);
      }
    });
    this.inFlightByProject.set(projectId, task);
    return task;
  }

  async getProjectOverview(projectId: string, canonicalRepoRoot?: string): Promise<MemoryRepoMapOverview> {
    const projectDir = this.fallback.repoMapProjectDir(projectId);
    const state = await readJsonSafe<RepoMapSyncState>(path.join(projectDir, "_state.json"));
    const resolvedRoot = canonicalRepoRoot || state?.canonicalRepoRoot || "";
    const [indexMarkdown, currentHeadCommit, moduleFiles] = await Promise.all([
      fs.readFile(path.join(projectDir, "_index.md"), "utf8").catch(() => ""),
      resolvedRoot ? readGitHead(resolvedRoot) : Promise.resolve(""),
      fs.readdir(path.join(projectDir, "modules")).catch(() => [] as string[]),
    ]);

    const modules: MemoryRepoMapOverview["modules"] = [];
    for (const file of moduleFiles.filter((f) => f.endsWith(".md")).sort().slice(0, 60)) {
      const slug = file.replace(/\.md$/, "");
      const raw = await fs.readFile(path.join(projectDir, "modules", file), "utf8").catch(() => "");
      const headerMatch = /^#\s*模块结构：(.+)$/m.exec(raw);
      const fileLines = [...raw.matchAll(/^-\s*`([^`]+)`/gm)].map((m) => m[1]!);
      modules.push({
        slug,
        moduleKey: headerMatch?.[1]?.trim() || slug,
        fileCount: fileLines.length,
        uri: buildProjectRepoMapModuleUri(projectId, slug),
        sampleFiles: fileLines.slice(0, 4),
      });
    }

    const lastSyncedCommit = state?.lastSyncedCommit ?? "";
    const behindHead = Boolean(
      currentHeadCommit && (!lastSyncedCommit || lastSyncedCommit !== currentHeadCommit),
    );

    return {
      projectId,
      canonicalRepoRoot: resolvedRoot,
      lastSyncedCommit,
      currentHeadCommit,
      behindHead,
      updatedAt: state?.updatedAt ?? null,
      syncInProgress: this.isSyncInProgress(projectId),
      cooldownRemainingMs: this.getCooldownRemainingMs(projectId),
      indexMarkdown,
      modules,
    };
  }

  async readModuleMarkdown(projectId: string, moduleSlug: string): Promise<{ uri: string; content: string } | undefined> {
    const cleanSlug = sanitizeSlug(moduleSlug, "root");
    const modulePath = path.join(this.fallback.repoMapProjectDir(projectId), "modules", `${cleanSlug}.md`);
    try {
      const content = await fs.readFile(modulePath, "utf8");
      return {
        uri: buildProjectRepoMapModuleUri(projectId, cleanSlug),
        content,
      };
    } catch {
      return undefined;
    }
  }

  private async runSync(
    projectId: string,
    canonicalRepoRoot: string,
    reason: "startup" | "git_change" | "manual",
    forceFull = false,
  ): Promise<RepoMapSyncResult> {
    const projectDir = this.fallback.repoMapProjectDir(projectId);
    const statePath = path.join(projectDir, "_state.json");
    const indexPath = path.join(projectDir, "_index.md");
    const prevState = await readJsonSafe<RepoMapSyncState>(statePath);
    const headCommit = await readGitHead(canonicalRepoRoot);

    const hasIndex = await fs.access(indexPath).then(() => true).catch(() => false);
    if (
      !forceFull
      && reason !== "manual"
      && hasIndex
      && prevState?.lastSyncedCommit
      && headCommit
      && prevState.lastSyncedCommit === headCommit
    ) {
      return {
        projectId,
        canonicalRepoRoot,
        headCommit,
        syncedModules: 0,
        changedFiles: [],
        staleUris: [],
        skipped: true,
      };
    }

    const trackedFiles = await listGitTrackedFiles(canonicalRepoRoot);
    const filteredFiles = trackedFiles.filter((f) => !isIgnoredRepoPath(f));

    let changedFiles: string[] = [];
    let staleCandidateFiles: string[] = [];
    let incrementalOnly = false;
    if (!forceFull && prevState?.lastSyncedCommit && headCommit && prevState.lastSyncedCommit !== headCommit) {
      const detailed = await diffGitChangedFilesDetailed(
        canonicalRepoRoot,
        prevState.lastSyncedCommit,
        headCommit,
      );
      changedFiles = detailed.allChangedFiles;
      staleCandidateFiles = detailed.staleCandidateFiles;
      if (changedFiles.length > 0 && hasIndex) {
        incrementalOnly = true;
      }
    }

    // 聚合并过滤模块列表
    const filesByModule = new Map<string, string[]>();
    for (const relPath of filteredFiles) {
      const modKey = resolveModuleKey(relPath);
      let list = filesByModule.get(modKey);
      if (!list) {
        list = [];
        filesByModule.set(modKey, list);
      }
      list.push(relPath);
    }

    const changedModuleKeys = new Set<string>();
    if (incrementalOnly) {
      for (const cf of changedFiles) {
        if (!isIgnoredRepoPath(cf)) {
          changedModuleKeys.add(resolveModuleKey(cf));
        }
      }
    } else {
      for (const modKey of filesByModule.keys()) {
        changedModuleKeys.add(modKey);
      }
    }

    const modulesDir = path.join(projectDir, "modules");
    await fs.mkdir(modulesDir, { recursive: true, mode: 0o700 });

    const operations: Array<{ uri: string; content: string; tags: string[] }> = [];
    const sortedModules = [...filesByModule.entries()].sort((a, b) => b[1].length - a[1].length);

    for (const [modKey, modFiles] of sortedModules) {
      if (!changedModuleKeys.has(modKey)) continue;
      if (operations.length >= MAX_BATCH_OPERATIONS - 1) break;

      const entries: ModuleFileEntry[] = [];
      for (const relPath of modFiles.slice(0, 30)) {
        const abs = path.join(canonicalRepoRoot, relPath);
        try {
          const stat = await fs.stat(abs);
          if (!stat.isFile() || stat.size > MAX_REPO_FILE_BYTES) continue;
          const content = await fs.readFile(abs, "utf8");
          const extracted = extractLightweightSymbols(relPath, content);
          entries.push({ relPath, summary: extracted.summary, symbols: extracted.symbols });
        } catch {
          continue;
        }
      }

      const modSlug = sanitizeSlug(modKey.replace(/\//g, "-"), "root");
      const moduleMarkdown = renderModuleMarkdown(projectId, modKey, headCommit, entries);
      await fs.writeFile(path.join(modulesDir, `${modSlug}.md`), moduleMarkdown, {
        encoding: "utf8",
        mode: 0o600,
      });

      operations.push({
        uri: buildProjectRepoMapModuleUri(projectId, modSlug),
        content: moduleMarkdown,
        tags: [`scope=project`, `tier=L1_CACHE`, `status=active`, `project=${projectId}`, `module=${modSlug}`],
      });
    }

    const indexMarkdown = renderIndexMarkdown(
      projectId,
      canonicalRepoRoot,
      headCommit,
      sortedModules.slice(0, MAX_INDEX_MODULES),
    );
    await fs.writeFile(indexPath, indexMarkdown, { encoding: "utf8", mode: 0o600 });

    operations.unshift({
      uri: buildProjectRepoMapIndexUri(projectId),
      content: indexMarkdown,
      tags: [`scope=project`, `tier=L1_CACHE`, `status=active`, `project=${projectId}`],
    });

    // Repo Map 仅保留本地高速索引缓存，不再推送 OpenViking 做向量化与 VLM 摘要，节省无效模型消耗且防止挤占语义召回前排。
    if (operations.length > 0) {
      this.onSkippedRemotePush?.(Math.max(0, operations.length - 1));
    }

    // 代码变更自动标 stale（已过微改动 <15 行 / 纯测试 / 浅目录降噪；再触发静默自治核验）
    let staleUris: string[] = [];
    if (staleCandidateFiles.length > 0 && headCommit) {
      staleUris = this.governanceStore
        ? await this.governanceStore.markProjectEntriesStale(projectId, staleCandidateFiles, headCommit)
        : await this.fallback.markProjectEntriesStale(projectId, staleCandidateFiles, headCommit);
      if (this.client?.isAvailable() && staleUris.length > 0) {
        await Promise.all(
          staleUris.slice(0, 20).map((uri) =>
            this.client!
              .setTags({
                uri,
                tags: ["status=stale", `commit=${headCommit.slice(0, 8)}`],
                mode: "append",
              })
              .catch(() => undefined),
          ),
        );
      }
      if (staleUris.length > 0) {
        this.onStaleEntriesMarked?.({
          projectId,
          canonicalRepoRoot,
          commitSha: headCommit,
          staleUris,
        });
      }
    }

    const nextState: RepoMapSyncState = {
      projectId,
      canonicalRepoRoot,
      lastSyncedCommit: headCommit,
      updatedAt: new Date().toISOString(),
    };
    await fs.writeFile(statePath, JSON.stringify(nextState, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });

    return {
      projectId,
      canonicalRepoRoot,
      headCommit,
      syncedModules: Math.max(0, operations.length - 1),
      changedFiles,
      staleUris,
      skipped: false,
    };
  }
}

function renderIndexMarkdown(
  projectId: string,
  canonicalRepoRoot: string,
  headCommit: string,
  modules: Array<[string, string[]]>,
): string {
  const lines = [
    `# 项目结构地图（L0 Repo Map）`,
    `- projectId: \`${projectId}\``,
    `- canonicalRepoRoot: \`${canonicalRepoRoot}\``,
    ...(headCommit ? [`- headCommit: \`${headCommit.slice(0, 8)}\``] : []),
    `- 模块总数: ${modules.length}`,
    "",
    "## 核心模块索引",
  ];
  for (const [modKey, files] of modules) {
    const sample = files.slice(0, 4).map((f) => path.basename(f)).join("、");
    lines.push(`- \`${modKey}\`（${files.length} 文件）：${sample}`);
  }
  return lines.join("\n");
}

function renderModuleMarkdown(
  projectId: string,
  modKey: string,
  headCommit: string,
  entries: ModuleFileEntry[],
): string {
  const lines = [
    `# 模块结构：${modKey}`,
    `- projectId: \`${projectId}\``,
    ...(headCommit ? [`- commit: \`${headCommit.slice(0, 8)}\``] : []),
    "",
  ];
  for (const entry of entries) {
    const symPart = entry.symbols.length > 0 ? ` — 符号: \`${entry.symbols.join("`, `")}\`` : "";
    const sumPart = entry.summary ? `（${entry.summary}）` : "";
    lines.push(`- \`${entry.relPath}\`${sumPart}${symPart}`);
  }
  return lines.join("\n");
}

async function readJsonSafe<T>(filePath: string): Promise<T | undefined> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

async function readGitHead(repoRoot: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", ["-C", repoRoot, "rev-parse", "HEAD"], {
      timeout: 3_000,
    });
    return stdout.trim();
  } catch {
    return "";
  }
}

async function listGitTrackedFiles(repoRoot: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync("git", ["-C", repoRoot, "ls-files", "-z"], {
      timeout: 5_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    return stdout.split("\0").filter(Boolean);
  } catch {
    return [];
  }
}

const MIN_STALE_DIFF_LINES = 15;

async function diffGitChangedFilesDetailed(
  repoRoot: string,
  fromCommit: string,
  toCommit: string,
): Promise<{ allChangedFiles: string[]; staleCandidateFiles: string[] }> {
  try {
    const [numstatRes, statusRes] = await Promise.all([
      execFileAsync(
        "git",
        ["-C", repoRoot, "diff", "--numstat", "--no-renames", `${fromCommit}..${toCommit}`],
        { timeout: 5_000, maxBuffer: 2 * 1024 * 1024 },
      ),
      execFileAsync(
        "git",
        ["-C", repoRoot, "diff", "--name-status", "--no-renames", `${fromCommit}..${toCommit}`],
        { timeout: 5_000, maxBuffer: 2 * 1024 * 1024 },
      ),
    ]);

    const deletedSet = new Set<string>();
    for (const line of statusRes.stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split("\t");
      if (parts[0] === "D" && parts[1]) {
        deletedSet.add(parts[1].trim());
      }
    }

    const allChangedFiles: string[] = [];
    const staleCandidateFiles: string[] = [];
    for (const line of numstatRes.stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split("\t");
      if (parts.length < 3) continue;
      const relPath = parts.slice(2).join("\t").trim();
      if (!relPath) continue;
      allChangedFiles.push(relPath);

      if (isIgnoredRepoPath(relPath) || isPureTestFilePath(relPath)) continue;
      if (deletedSet.has(relPath)) {
        staleCandidateFiles.push(relPath);
        continue;
      }
      const added = Number.parseInt(parts[0] ?? "", 10);
      const deleted = Number.parseInt(parts[1] ?? "", 10);
      const changedLines = (Number.isFinite(added) ? added : 0) + (Number.isFinite(deleted) ? deleted : 0);
      if (changedLines >= MIN_STALE_DIFF_LINES) {
        staleCandidateFiles.push(relPath);
      }
    }
    return { allChangedFiles, staleCandidateFiles };
  } catch {
    return { allChangedFiles: [], staleCandidateFiles: [] };
  }
}
