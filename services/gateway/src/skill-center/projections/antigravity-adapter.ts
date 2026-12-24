import fs from "node:fs/promises";
import path from "node:path";
import { isSkillBoundToRuntime, type SkillProjectionStatusItem } from "../types.js";
import { syncSkillSymlinksInDirectory } from "./symlink-adapter.js";
import type { DirectorySyncResult, SkillProjectionSkillInput } from "./types.js";

const ANTIGRAVITY_SLOT_CONCURRENCY = 4;

export interface AntigravityProjectionOptions {
  hostSkillsDir: string;
  profilesDir?: string;
  isEnabled?: () => boolean;
}

export interface AntigravitySlotSyncSummary {
  hostResult: DirectorySyncResult;
  slotIds: string[];
  slotResults: Map<string, DirectorySyncResult>;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workerCount = Math.min(limit, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= items.length) break;
        results[idx] = await fn(items[idx]!);
      }
    }),
  );
  return results;
}

/**
 * 扫描并返回所有非 default 的 Antigravity 隔离账号槽位目录。
 * default 槽位沿用宿主机 HOME/.agents/skills；新增隔离槽位位于 antigravity-profiles/<slotId>/.agents/skills。
 */
export async function listAntigravityIsolatedSlotIds(profilesDir?: string): Promise<string[]> {
  if (!profilesDir) return [];
  const resolved = path.resolve(profilesDir);
  let entries;
  try {
    entries = await fs.readdir(resolved, { withFileTypes: true });
  } catch {
    return [];
  }
  const slotIds: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith(".") || entry.name === "default") continue;
    slotIds.push(entry.name);
  }
  return slotIds.sort();
}

/**
 * 同步 Antigravity 宿主机与全部隔离槽位的 `.agents/skills` 目录（并发度 ≤ 4，单槽位失败隔离降级）。
 */
export async function syncAntigravityProjections(
  skills: SkillProjectionSkillInput[],
  options: AntigravityProjectionOptions & {
    /** 若宿主机目录同时被 Codex 使用，传入合并后的宿主机期望映射以避免互相清理对方软链。 */
    hostDesiredOverride?: ReadonlyMap<string, string>;
    hostSyncResultOverride?: DirectorySyncResult;
  },
): Promise<{
  statusesBySkillId: Map<string, SkillProjectionStatusItem>;
  summary: AntigravitySlotSyncSummary;
}> {
  const desiredForAntigravity = new Map<string, string>();
  for (const skill of skills) {
    if (
      skill.enabled
      && skill.bindings.scope === "global"
      && isSkillBoundToRuntime(skill.bindings, "antigravity")
    ) {
      desiredForAntigravity.set(skill.id, skill.dirPath);
    }
  }

  const slotIds = await listAntigravityIsolatedSlotIds(options.profilesDir);
  const antigravityActive =
    options.isEnabled?.() === true || slotIds.length > 0;

  const hostResult = options.hostSyncResultOverride
    ?? (await syncSkillSymlinksInDirectory(
      options.hostSkillsDir,
      options.hostDesiredOverride ?? desiredForAntigravity,
      {
        createIfMissing: antigravityActive,
        createWhenParentExists: true,
      },
    ));

  const slotResults = new Map<string, DirectorySyncResult>();
  await mapWithConcurrency(slotIds, ANTIGRAVITY_SLOT_CONCURRENCY, async (slotId) => {
    const slotSkillsDir = path.join(path.resolve(options.profilesDir!), slotId, ".agents", "skills");
    const result = await syncSkillSymlinksInDirectory(slotSkillsDir, desiredForAntigravity, {
      createIfMissing: true,
    });
    slotResults.set(slotId, result);
  });

  const statusesBySkillId = new Map<string, SkillProjectionStatusItem>();
  for (const skill of skills) {
    if (!skill.enabled) {
      statusesBySkillId.set(skill.id, {
        runtime: "antigravity",
        mode: "skipped",
        state: "not_applicable",
        message: "Skill 已停用",
      });
      continue;
    }
    if (!isSkillBoundToRuntime(skill.bindings, "antigravity")) {
      statusesBySkillId.set(skill.id, {
        runtime: "antigravity",
        mode: "skipped",
        state: "not_applicable",
        message: "未绑定该引擎",
      });
      continue;
    }
    if (skill.bindings.scope === "scoped") {
      statusesBySkillId.set(skill.id, {
        runtime: "antigravity",
        mode: "prompt",
        state: "synced",
      });
      continue;
    }

    let okTargets = 0;
    let totalTargets = 0;
    const errorMessages: string[] = [];

    if (hostResult.directoryExists) {
      totalTargets += 1;
      if (hostResult.syncedSkillIds.has(skill.id)) {
        okTargets += 1;
      } else {
        const msg = hostResult.failedSkills.get(skill.id) ?? hostResult.directoryError;
        if (msg) errorMessages.push(`host: ${msg}`);
      }
    } else if (hostResult.directoryError) {
      totalTargets += 1;
      errorMessages.push(`host: ${hostResult.directoryError}`);
    }

    for (const slotId of slotIds) {
      const slotRes = slotResults.get(slotId);
      if (!slotRes) continue;
      totalTargets += 1;
      if (slotRes.syncedSkillIds.has(skill.id)) {
        okTargets += 1;
      } else {
        const msg = slotRes.failedSkills.get(skill.id) ?? slotRes.directoryError ?? "同步失败";
        errorMessages.push(`${slotId}: ${msg}`);
      }
    }

    if (totalTargets === 0) {
      statusesBySkillId.set(skill.id, {
        runtime: "antigravity",
        mode: "skipped",
        state: "not_applicable",
        message: "未检测到 Antigravity 目录或账号槽位",
      });
    } else if (okTargets === totalTargets) {
      statusesBySkillId.set(skill.id, {
        runtime: "antigravity",
        mode: "symlink",
        state: "synced",
        targetCount: okTargets,
      });
    } else if (okTargets > 0) {
      statusesBySkillId.set(skill.id, {
        runtime: "antigravity",
        mode: "symlink",
        state: "degraded",
        targetCount: okTargets,
        message: errorMessages.slice(0, 2).join("；"),
      });
    } else {
      statusesBySkillId.set(skill.id, {
        runtime: "antigravity",
        mode: "symlink",
        state: "error",
        targetCount: 0,
        message: errorMessages.slice(0, 2).join("；") || "Antigravity 软链同步失败",
      });
    }
  }

  return {
    statusesBySkillId,
    summary: {
      hostResult,
      slotIds,
      slotResults,
    },
  };
}
