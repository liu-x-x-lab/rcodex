import { randomBytes } from "node:crypto";
import { type Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { parseSkillFrontmatter } from "../taskbot-skills.js";
import { HOSTED_CENTER_SKILL_PREFIX } from "./projections/symlink-adapter.js";
import { SKILL_CENTER_ID_RE } from "./secret-store.js";
import { SkillCenterActionError } from "./types.js";

const LEGACY_PLUGIN_SKILL_PREFIX = "rcodex-plugin--";
const MAX_CANDIDATES_PER_ROOT = 128;
const MAX_FRONTMATTER_BYTES = 4096;
const CANDIDATES_CACHE_TTL_MS = 30_000;

export interface LocalSkillRoot {
  source: "agents" | "codex" | "claude" | "gemini" | "pi-agent";
  dir: string;
}

export interface LocalSkillCandidate {
  id: string;
  suggestedId: string;
  name: string;
  description: string;
  source: LocalSkillRoot["source"];
  sourceDir: string;
  sourcePath: string;
  skillFilePath: string;
  isSymlink: boolean;
  conflictsWithGatewayId: boolean;
  duplicatePaths?: string[];
}

export function defaultLocalSkillRoots(homeDir: string): LocalSkillRoot[] {
  const piBase = process.env.PI_CODING_AGENT_DIR?.trim() || path.join(homeDir, ".pi", "agent");
  return [
    { source: "agents", dir: path.join(homeDir, ".agents", "skills") },
    { source: "codex", dir: path.join(homeDir, ".codex", "skills") },
    { source: "claude", dir: path.join(homeDir, ".claude", "skills") },
    { source: "gemini", dir: path.join(homeDir, ".gemini", "config", "skills") },
    { source: "pi-agent", dir: path.join(path.resolve(piBase), "skills") },
  ];
}

async function readHeadText(filePath: string, maxBytes: number): Promise<string> {
  const handle = await fs.open(filePath, "r");
  try {
    const buffer = Buffer.alloc(maxBytes);
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

function suggestSkillId(rawName: string): string {
  const cleaned = rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 64);
  if (SKILL_CENTER_ID_RE.test(cleaned)) return cleaned;
  const prefixed = `skill-${cleaned}`.replace(/[^a-z0-9_-]+/g, "-").slice(0, 64);
  return SKILL_CENTER_ID_RE.test(prefixed) ? prefixed : "local-skill";
}

function isSameOrInside(targetPath: string, parentDir: string): boolean {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedParent = path.resolve(parentDir);
  if (resolvedTarget === resolvedParent) return true;
  const rel = path.relative(resolvedParent, resolvedTarget);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * 扫描并纳管本机各 Provider 目录下的存量 Skill（带 30s TTL 缓存、并发合并与安全边界校验）。
 */
export class LocalSkillAdoptionService {
  private cache: {
    expiresAt: number;
    key: string;
    items: Omit<LocalSkillCandidate, "conflictsWithGatewayId">[];
  } | null = null;
  private cacheGeneration = 0;
  private inFlight = new Map<string, Promise<Omit<LocalSkillCandidate, "conflictsWithGatewayId">[]>>();

  constructor(
    private readonly options: {
      homeDir: string;
      gatewaySkillsDir: string;
      roots?: LocalSkillRoot[];
      now?: () => number;
    },
  ) {}

  getRoots(): LocalSkillRoot[] {
    return this.options.roots ?? defaultLocalSkillRoots(this.options.homeDir);
  }

  invalidateCache(): void {
    this.cacheGeneration += 1;
    this.cache = null;
    this.inFlight.clear();
  }

  async listCandidates(
    existingGatewayIds: ReadonlySet<string>,
    options: { forceRefresh?: boolean } = {},
  ): Promise<LocalSkillCandidate[]> {
    const roots = this.getRoots();
    const key = roots.map((r) => `${r.source}:${path.resolve(r.dir)}`).join("|");
    const now = this.options.now?.() ?? Date.now();

    let baseItems: Omit<LocalSkillCandidate, "conflictsWithGatewayId">[];
    if (!options.forceRefresh && this.cache && this.cache.key === key && this.cache.expiresAt > now) {
      baseItems = this.cache.items;
    } else {
      const existing = !options.forceRefresh ? this.inFlight.get(key) : undefined;
      if (existing) {
        baseItems = await existing;
      } else {
        const startGen = this.cacheGeneration;
        const scanPromise = this.scanRoots(roots).then((items) => {
          if (this.cacheGeneration === startGen) {
            this.cache = {
              expiresAt: (this.options.now?.() ?? Date.now()) + CANDIDATES_CACHE_TTL_MS,
              key,
              items,
            };
          }
          return items;
        });
        if (!options.forceRefresh) {
          this.inFlight.set(key, scanPromise);
        }
        try {
          baseItems = await scanPromise;
        } finally {
          if (this.inFlight.get(key) === scanPromise) {
            this.inFlight.delete(key);
          }
        }
      }
    }

    return baseItems.map((item) => ({
      ...item,
      ...(item.duplicatePaths ? { duplicatePaths: [...item.duplicatePaths] } : {}),
      conflictsWithGatewayId: existingGatewayIds.has(item.suggestedId),
    }));
  }

  private async scanRoots(
    roots: LocalSkillRoot[],
  ): Promise<Omit<LocalSkillCandidate, "conflictsWithGatewayId">[]> {
    const byId = new Map<string, Omit<LocalSkillCandidate, "conflictsWithGatewayId">>();
    const resolvedGatewaySkillsDir = await fs
      .realpath(this.options.gatewaySkillsDir)
      .catch(() => path.resolve(this.options.gatewaySkillsDir));

    for (const root of roots) {
      const resolvedRoot = path.resolve(root.dir);
      let entries: Dirent[];
      try {
        entries = await fs.readdir(resolvedRoot, { withFileTypes: true });
      } catch {
        continue;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));

      let countInRoot = 0;
      for (const entry of entries) {
        if (countInRoot >= MAX_CANDIDATES_PER_ROOT) break;
        const name = entry.name;
        if (!name || name.startsWith(".")) continue;
        if (name.startsWith(HOSTED_CENTER_SKILL_PREFIX) || name.startsWith(LEGACY_PLUGIN_SKILL_PREFIX)) {
          continue;
        }
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;

        const entryPath = path.join(resolvedRoot, name);
        const lstat = await fs.lstat(entryPath).catch(() => undefined);
        if (!lstat) continue;
        const isSymlink = lstat.isSymbolicLink();

        if (isSymlink) {
          const realEntry = await fs.realpath(entryPath).catch(() => undefined);
          if (realEntry && isSameOrInside(realEntry, resolvedGatewaySkillsDir)) {
            // 已指向 Gateway 托管目录的软链不再列为待纳管候选。
            continue;
          }
        }

        const skillFilePath = path.join(entryPath, "SKILL.md");
        const fileStat = await fs.stat(skillFilePath).catch(() => undefined);
        if (!fileStat || !fileStat.isFile()) continue;

        countInRoot += 1;
        const head = await readHeadText(skillFilePath, MAX_FRONTMATTER_BYTES).catch(() => "");
        const meta = parseSkillFrontmatter(head);
        const lowerKey = name.toLowerCase();
        const existing = byId.get(lowerKey);
        if (existing) {
          existing.duplicatePaths = [...(existing.duplicatePaths ?? []), entryPath];
          continue;
        }

        byId.set(lowerKey, {
          id: name,
          suggestedId: suggestSkillId(name),
          name: meta.name || name,
          description: meta.description || "",
          source: root.source,
          sourceDir: resolvedRoot,
          sourcePath: entryPath,
          skillFilePath,
          isSymlink,
        });
      }
    }

    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }

  /**
   * 校验待纳管路径是否严格位于受控本机 Skill 根目录下的一级子目录。
   */
  async validateAdoptSource(rawSourcePath: string): Promise<{
    resolvedSourcePath: string;
    matchedRoot: LocalSkillRoot;
    dirName: string;
    isSymlink: boolean;
    name: string;
    description: string;
  }> {
    if (typeof rawSourcePath !== "string" || !rawSourcePath.trim() || rawSourcePath.includes("\0")) {
      throw new SkillCenterActionError(400, "adopt_source_invalid", "请提供有效的本机 Skill 目录路径");
    }
    const resolvedSourcePath = path.resolve(rawSourcePath.trim());
    const roots = this.getRoots();
    const matchedRoot = roots.find((r) => {
      const rootDir = path.resolve(r.dir);
      return path.dirname(resolvedSourcePath) === rootDir;
    });
    if (!matchedRoot) {
      throw new SkillCenterActionError(
        403,
        "adopt_source_forbidden",
        "仅允许纳管本机已知 Skill 根目录（~/.agents/skills、~/.codex/skills、~/.claude/skills、~/.gemini/config/skills、~/.pi/agent/skills）下的直属目录",
      );
    }

    const dirName = path.basename(resolvedSourcePath);
    if (
      !dirName
      || dirName.startsWith(".")
      || dirName.startsWith(HOSTED_CENTER_SKILL_PREFIX)
      || dirName.startsWith(LEGACY_PLUGIN_SKILL_PREFIX)
    ) {
      throw new SkillCenterActionError(
        400,
        "adopt_source_managed",
        "该目录已是 Gateway 或插件托管软链，无需重复纳管",
      );
    }

    const lstat = await fs.lstat(resolvedSourcePath).catch(() => undefined);
    if (!lstat) {
      throw new SkillCenterActionError(404, "adopt_source_not_found", "待纳管的本机 Skill 目录不存在");
    }
    const isSymlink = lstat.isSymbolicLink();
    const stat = await fs.stat(resolvedSourcePath).catch(() => undefined);
    if (!stat || !stat.isDirectory()) {
      throw new SkillCenterActionError(400, "adopt_source_not_directory", "待纳管路径必须为 Skill 目录");
    }

    const skillFilePath = path.join(resolvedSourcePath, "SKILL.md");
    const skillStat = await fs.stat(skillFilePath).catch(() => undefined);
    if (!skillStat || !skillStat.isFile()) {
      throw new SkillCenterActionError(400, "adopt_skill_md_missing", "目标目录缺少 SKILL.md 文件");
    }

    const head = await readHeadText(skillFilePath, MAX_FRONTMATTER_BYTES).catch(() => "");
    const meta = parseSkillFrontmatter(head);
    return {
      resolvedSourcePath,
      matchedRoot,
      dirName,
      isSymlink,
      name: meta.name || dirName,
      description: meta.description || "",
    };
  }
}

/**
 * 以原子可回滚方式把待纳管目录复制或迁移（默认 move）到 Gateway 托管目录。
 */
export async function transferLocalSkillWithRollback<T>(params: {
  sourcePath: string;
  targetDir: string;
  isSymlink: boolean;
  mode: "move" | "copy";
  commit: () => Promise<T>;
}): Promise<{ result: T; removedOriginalPath?: string }> {
  const { sourcePath, targetDir, isSymlink, mode, commit } = params;
  await fs.cp(sourcePath, targetDir, {
    recursive: true,
    dereference: isSymlink,
    verbatimSymlinks: !isSymlink,
  });

  let backupPath: string | undefined;
  let symlinkTargetBeforeRemove: string | undefined;

  try {
    if (mode === "move") {
      if (isSymlink) {
        // 原路径是用户自定义软链：只移除原软链入口，保留其指向的外部源目录不动。
        symlinkTargetBeforeRemove = await fs.readlink(sourcePath);
        await fs.unlink(sourcePath);
      } else {
        backupPath = path.join(
          path.dirname(sourcePath),
          `.rcodex-adopt-bak-${process.pid}-${randomBytes(4).toString("hex")}`,
        );
        await fs.rename(sourcePath, backupPath);
      }
    }

    const result = await commit();

    if (backupPath) {
      await fs.rm(backupPath, { recursive: true, force: true }).catch(() => undefined);
    }

    return {
      result,
      ...(mode === "move" ? { removedOriginalPath: sourcePath } : {}),
    };
  } catch (error) {
    if (backupPath) {
      await fs.rename(backupPath, sourcePath).catch(() => undefined);
    } else if (symlinkTargetBeforeRemove !== undefined) {
      await fs
        .symlink(symlinkTargetBeforeRemove, sourcePath, process.platform === "win32" ? "junction" : "dir")
        .catch(() => undefined);
    }
    await fs.rm(targetDir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

export { suggestSkillId };
