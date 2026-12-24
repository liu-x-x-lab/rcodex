import { type Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { DirectorySyncResult } from "./types.js";

export const HOSTED_CENTER_SKILL_PREFIX = "rcodex-skill--";

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.lstat(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * 在单个目标 skills 目录中幂等同步 `rcodex-skill--<id>` 软链，并安全清理孤儿软链。
 * 双重防误删守卫：仅允许删除名称以 `rcodex-skill--` 开头且 `lstat().isSymbolicLink()` 为真的条目；
 * 绝不删除真实目录或 `rcodex-plugin--*` 软链。
 */
export async function syncSkillSymlinksInDirectory(
  targetDir: string,
  desiredSourceDirBySkillId: ReadonlyMap<string, string>,
  options: {
    createIfMissing: boolean;
    createWhenParentExists?: boolean;
  },
): Promise<DirectorySyncResult> {
  const resolvedTargetDir = path.resolve(targetDir);
  const exists = await pathExists(resolvedTargetDir);
  let createdDirectory = false;

  if (!exists) {
    const parentExists = options.createWhenParentExists === true
      ? await pathExists(path.dirname(resolvedTargetDir))
      : false;
    const shouldCreate =
      options.createIfMissing || (parentExists && desiredSourceDirBySkillId.size > 0);
    if (!shouldCreate) {
      return {
        directoryExists: false,
        createdDirectory: false,
        syncedSkillIds: new Set(),
        failedSkills: new Map(),
        orphanRemoved: 0,
      };
    }
    try {
      await fs.mkdir(resolvedTargetDir, { recursive: true });
      createdDirectory = true;
    } catch (error) {
      return {
        directoryExists: false,
        createdDirectory: false,
        syncedSkillIds: new Set(),
        failedSkills: new Map(),
        orphanRemoved: 0,
        directoryError: error instanceof Error ? error.message : String(error),
      };
    }
  }

  const syncedSkillIds = new Set<string>();
  const failedSkills = new Map<string, string>();
  const symlinkType = process.platform === "win32" ? "junction" : "dir";

  for (const [skillId, rawSourceDir] of desiredSourceDirBySkillId.entries()) {
    const sourceDir = path.resolve(rawSourceDir);
    const linkPath = path.join(resolvedTargetDir, `${HOSTED_CENTER_SKILL_PREFIX}${skillId}`);
    try {
      const existingStat = await fs.lstat(linkPath).catch(() => undefined);
      if (existingStat) {
        if (!existingStat.isSymbolicLink()) {
          // 保护用户手动创建的非软链真实目录，不强行覆盖。
          failedSkills.set(skillId, "目标路径存在非软链真实目录，已跳过覆盖");
          continue;
        }
        const currentTarget = await fs.readlink(linkPath).catch(() => "");
        const resolvedCurrent = currentTarget
          ? path.resolve(path.dirname(linkPath), currentTarget)
          : "";
        if (resolvedCurrent === sourceDir) {
          syncedSkillIds.add(skillId);
          continue;
        }
        await fs.unlink(linkPath).catch(async () => {
          await fs.rm(linkPath, { recursive: true, force: true });
        });
      }
      await fs.symlink(sourceDir, linkPath, symlinkType);
      syncedSkillIds.add(skillId);
    } catch (error) {
      failedSkills.set(skillId, error instanceof Error ? error.message : String(error));
    }
  }

  // 清理孤儿 rcodex-skill--* 软链
  let orphanRemoved = 0;
  let dirEntries: Dirent[] = [];
  try {
    dirEntries = await fs.readdir(resolvedTargetDir, { withFileTypes: true });
  } catch {
    return {
      directoryExists: true,
      createdDirectory,
      syncedSkillIds,
      failedSkills,
      orphanRemoved,
    };
  }

  for (const entry of dirEntries) {
    if (!entry.name.startsWith(HOSTED_CENTER_SKILL_PREFIX)) continue;
    const skillId = entry.name.slice(HOSTED_CENTER_SKILL_PREFIX.length);
    if (desiredSourceDirBySkillId.has(skillId)) continue;
    const entryPath = path.join(resolvedTargetDir, entry.name);
    try {
      const stat = await fs.lstat(entryPath);
      if (!stat.isSymbolicLink()) continue;
      if (process.platform === "win32") {
        await fs.rm(entryPath, { recursive: true, force: true });
      } else {
        await fs.unlink(entryPath);
      }
      orphanRemoved += 1;
    } catch {
      // 忽略并发移除或无权限条目
    }
  }

  return {
    directoryExists: true,
    createdDirectory,
    syncedSkillIds,
    failedSkills,
    orphanRemoved,
  };
}
