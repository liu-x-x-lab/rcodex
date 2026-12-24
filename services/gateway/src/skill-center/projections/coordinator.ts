import path from "node:path";
import { invalidateTaskBotSkillsCache } from "../../taskbot-skills.js";
import {
  ALL_SKILL_TARGET_RUNTIMES,
  isSkillBoundToRuntime,
  type SkillProjectionStatusItem,
  type SkillTargetRuntime,
} from "../types.js";
import { syncAntigravityProjections } from "./antigravity-adapter.js";
import { syncSkillSymlinksInDirectory } from "./symlink-adapter.js";
import type { DirectorySyncResult, SkillProjectionSkillInput } from "./types.js";

const DEFAULT_DEBOUNCE_MS = 150;

export interface SkillProjectionCoordinatorOptions {
  homeDir: string;
  /** Codex / Antigravity 宿主机共用目录（默认 `~/.agents/skills`）。 */
  agentsSkillsDir?: string;
  claudeSkillsDir?: string;
  piSkillsDir?: string;
  antigravityProfilesDir?: string;
  isRuntimeEnabled?: (runtime: SkillTargetRuntime) => boolean;
  debounceMs?: number;
  onAfterSync?: () => void;
}

function resolvePiSkillsDir(homeDir: string, override?: string): string {
  if (override) return path.resolve(override);
  const envDir = process.env.PI_CODING_AGENT_DIR?.trim();
  const baseDir = envDir || path.join(homeDir, ".pi", "agent");
  return path.join(path.resolve(baseDir), "skills");
}

function buildSymlinkRuntimeStatuses(
  runtime: SkillTargetRuntime,
  skills: SkillProjectionSkillInput[],
  result: DirectorySyncResult,
  notApplicableMessage: string,
): Map<string, SkillProjectionStatusItem> {
  const map = new Map<string, SkillProjectionStatusItem>();
  for (const skill of skills) {
    if (!skill.enabled) {
      map.set(skill.id, {
        runtime,
        mode: "skipped",
        state: "not_applicable",
        message: "Skill 已停用",
      });
      continue;
    }
    if (!isSkillBoundToRuntime(skill.bindings, runtime)) {
      map.set(skill.id, {
        runtime,
        mode: "skipped",
        state: "not_applicable",
        message: "未绑定该引擎",
      });
      continue;
    }
    if (skill.bindings.scope === "scoped") {
      map.set(skill.id, {
        runtime,
        mode: "prompt",
        state: "synced",
      });
      continue;
    }
    if (result.directoryError) {
      map.set(skill.id, {
        runtime,
        mode: "symlink",
        state: "error",
        targetCount: 0,
        message: result.directoryError,
      });
      continue;
    }
    if (!result.directoryExists) {
      map.set(skill.id, {
        runtime,
        mode: "skipped",
        state: "not_applicable",
        message: notApplicableMessage,
      });
      continue;
    }
    const failedMsg = result.failedSkills.get(skill.id);
    if (failedMsg) {
      map.set(skill.id, {
        runtime,
        mode: "symlink",
        state: "error",
        targetCount: 0,
        message: failedMsg,
      });
      continue;
    }
    map.set(skill.id, {
      runtime,
      mode: "symlink",
      state: result.syncedSkillIds.has(skill.id) ? "synced" : "degraded",
      targetCount: result.syncedSkillIds.has(skill.id) ? 1 : 0,
    });
  }
  return map;
}

function buildPromptOnlyRuntimeStatuses(
  runtime: SkillTargetRuntime,
  skills: SkillProjectionSkillInput[],
): Map<string, SkillProjectionStatusItem> {
  const map = new Map<string, SkillProjectionStatusItem>();
  for (const skill of skills) {
    if (!skill.enabled) {
      map.set(skill.id, {
        runtime,
        mode: "skipped",
        state: "not_applicable",
        message: "Skill 已停用",
      });
      continue;
    }
    if (!isSkillBoundToRuntime(skill.bindings, runtime)) {
      map.set(skill.id, {
        runtime,
        mode: "skipped",
        state: "not_applicable",
        message: "未绑定该引擎",
      });
      continue;
    }
    map.set(skill.id, {
      runtime,
      mode: "prompt",
      state: "synced",
    });
  }
  return map;
}

/**
 * 串行投影调度器：负责将 SkillCenter 真相源幂等投影至全部 6 类 Runtime，
 * 严格遵循 `enabled && scope === "global"` 才写目录软链，`scoped` 零全局目录写入。
 */
export class SkillProjectionCoordinator {
  readonly agentsSkillsDir: string;
  readonly claudeSkillsDir: string;
  readonly piSkillsDir: string;
  readonly antigravityProfilesDir?: string;

  private readonly isRuntimeEnabled?: (runtime: SkillTargetRuntime) => boolean;
  private readonly debounceMs: number;
  private readonly onAfterSync?: () => void;

  private syncTail: Promise<void> = Promise.resolve();
  private lastStatusesBySkillId = new Map<string, SkillProjectionStatusItem[]>();
  private lastSyncedAt?: string;
  private debounceTimer?: ReturnType<typeof setTimeout>;
  private pendingScheduledWaiters: Array<{
    resolve: (summary: { syncedAt: string; skillCount: number }) => void;
    reject: (error: unknown) => void;
  }> = [];
  private latestSkillsProvider?: () => SkillProjectionSkillInput[];

  constructor(options: SkillProjectionCoordinatorOptions) {
    this.agentsSkillsDir = path.resolve(
      options.agentsSkillsDir ?? path.join(options.homeDir, ".agents", "skills"),
    );
    this.claudeSkillsDir = path.resolve(
      options.claudeSkillsDir ?? path.join(options.homeDir, ".claude", "skills"),
    );
    this.piSkillsDir = resolvePiSkillsDir(options.homeDir, options.piSkillsDir);
    this.antigravityProfilesDir = options.antigravityProfilesDir
      ? path.resolve(options.antigravityProfilesDir)
      : undefined;
    this.isRuntimeEnabled = options.isRuntimeEnabled;
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.onAfterSync = options.onAfterSync;
  }

  getSkillProjections(skillId: string): SkillProjectionStatusItem[] {
    return this.lastStatusesBySkillId.get(skillId) ?? [];
  }

  getLastSyncedAt(): string | undefined {
    return this.lastSyncedAt;
  }

  /** 绑定最新全量技能快照读取器，供防抖调度与槽位变更事件回调使用。 */
  setSkillsProvider(provider: () => SkillProjectionSkillInput[]): void {
    this.latestSkillsProvider = provider;
  }

  /** 150ms 合并防抖异步同步（不阻塞高频变更调用方）。 */
  scheduleSync(skillsProvider?: () => SkillProjectionSkillInput[]): Promise<{ syncedAt: string; skillCount: number }> {
    if (skillsProvider) {
      this.latestSkillsProvider = skillsProvider;
    }
    return new Promise((resolve, reject) => {
      this.pendingScheduledWaiters.push({ resolve, reject });
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
      }
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = undefined;
        const waiters = this.pendingScheduledWaiters.splice(0);
        const skills = this.latestSkillsProvider ? this.latestSkillsProvider() : [];
        void this.syncNow(skills).then(
          (res) => waiters.forEach((w) => w.resolve(res)),
          (err) => waiters.forEach((w) => w.reject(err)),
        );
      }, this.debounceMs);
      this.debounceTimer.unref?.();
    });
  }

  /** 立即串行执行一次全量投影对账，返回同步完成时间与投影数量。 */
  syncNow(
    skills: SkillProjectionSkillInput[],
    options: { skipCacheInvalidate?: boolean; runtime?: SkillTargetRuntime } = {},
  ): Promise<{ syncedAt: string; skillCount: number }> {
    const run = this.syncTail.then(() => this.performSync(skills, options));
    this.syncTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async performSync(
    skills: SkillProjectionSkillInput[],
    options: { skipCacheInvalidate?: boolean; runtime?: SkillTargetRuntime },
  ): Promise<{ syncedAt: string; skillCount: number }> {
    const onlyRuntime = options.runtime;
    const perRuntime = new Map<SkillTargetRuntime, Map<string, SkillProjectionStatusItem>>();

    // 1. 宿主机 ~/.agents/skills 由 codex 与 antigravity 共同使用：取两者的全局启用并集，避免互相删除对方软链
    let sharedAgentsResult: DirectorySyncResult | undefined;
    if (!onlyRuntime || onlyRuntime === "codex" || onlyRuntime === "antigravity") {
      const desiredAgents = new Map<string, string>();
      for (const skill of skills) {
        if (!skill.enabled || skill.bindings.scope !== "global") continue;
        if (
          isSkillBoundToRuntime(skill.bindings, "codex")
          || isSkillBoundToRuntime(skill.bindings, "antigravity")
        ) {
          desiredAgents.set(skill.id, skill.dirPath);
        }
      }
      // Codex 为默认主工作目录（且 tests 通过 skillsTargetDir 注入），无条件确保可写
      sharedAgentsResult = await syncSkillSymlinksInDirectory(this.agentsSkillsDir, desiredAgents, {
        createIfMissing: true,
      });

      if (!onlyRuntime || onlyRuntime === "codex") {
        // 对于 Codex 单项视图，仅把未绑定 codex 的技能标为 skipped（即使文件因 antigravity 存在）
        const codexRes = buildSymlinkRuntimeStatuses(
          "codex",
          skills,
          sharedAgentsResult,
          "未检测到 Codex 技能目录",
        );
        perRuntime.set("codex", codexRes);
      }
    }

    // 2. Claude Code (~/.claude/skills)
    if (!onlyRuntime || onlyRuntime === "claude-code") {
      const desiredClaude = new Map<string, string>();
      for (const skill of skills) {
        if (
          skill.enabled
          && skill.bindings.scope === "global"
          && isSkillBoundToRuntime(skill.bindings, "claude-code")
        ) {
          desiredClaude.set(skill.id, skill.dirPath);
        }
      }
      const claudeResult = await syncSkillSymlinksInDirectory(this.claudeSkillsDir, desiredClaude, {
        createIfMissing: this.isRuntimeEnabled?.("claude-code") === true,
        createWhenParentExists: true,
      });
      perRuntime.set(
        "claude-code",
        buildSymlinkRuntimeStatuses(
          "claude-code",
          skills,
          claudeResult,
          "未安装或未启用 Claude Code",
        ),
      );
    }

    // 3. Pi Agent ($PI_CODING_AGENT_DIR/skills 或 ~/.pi/agent/skills)
    if (!onlyRuntime || onlyRuntime === "pi-agent") {
      const desiredPi = new Map<string, string>();
      for (const skill of skills) {
        if (
          skill.enabled
          && skill.bindings.scope === "global"
          && isSkillBoundToRuntime(skill.bindings, "pi-agent")
        ) {
          desiredPi.set(skill.id, skill.dirPath);
        }
      }
      const piResult = await syncSkillSymlinksInDirectory(this.piSkillsDir, desiredPi, {
        createIfMissing: this.isRuntimeEnabled?.("pi-agent") === true,
        createWhenParentExists: true,
      });
      perRuntime.set(
        "pi-agent",
        buildSymlinkRuntimeStatuses("pi-agent", skills, piResult, "未安装或未启用 Pi Agent"),
      );
    }

    // 4. Antigravity（宿主机共用目录 + 全部隔离槽位）
    if (!onlyRuntime || onlyRuntime === "antigravity") {
      const antigravity = await syncAntigravityProjections(skills, {
        hostSkillsDir: this.agentsSkillsDir,
        profilesDir: this.antigravityProfilesDir,
        isEnabled: () => this.isRuntimeEnabled?.("antigravity") === true,
        hostSyncResultOverride: sharedAgentsResult,
      });
      perRuntime.set("antigravity", antigravity.statusesBySkillId);
    }

    // 5. DeepSeek Harness & DevEco Code（无本地目录软链，走会话 Prompt 注入）
    if (!onlyRuntime || onlyRuntime === "deepseek-harness") {
      perRuntime.set(
        "deepseek-harness",
        buildPromptOnlyRuntimeStatuses("deepseek-harness", skills),
      );
    }
    if (!onlyRuntime || onlyRuntime === "deveco-code") {
      perRuntime.set("deveco-code", buildPromptOnlyRuntimeStatuses("deveco-code", skills));
    }

    // 汇总每个 Skill 的 6 类 Runtime 投影快照（保留部分同步时的未刷新项）
    const nextBySkillId = new Map<string, SkillProjectionStatusItem[]>();
    for (const skill of skills) {
      const previousByRuntime = new Map<SkillTargetRuntime, SkillProjectionStatusItem>();
      for (const prev of this.lastStatusesBySkillId.get(skill.id) ?? []) {
        previousByRuntime.set(prev.runtime, prev);
      }
      const merged: SkillProjectionStatusItem[] = [];
      for (const runtime of ALL_SKILL_TARGET_RUNTIMES) {
        const fresh = perRuntime.get(runtime)?.get(skill.id) ?? previousByRuntime.get(runtime);
        if (fresh) {
          merged.push(fresh);
        }
      }
      nextBySkillId.set(skill.id, merged);
    }
    this.lastStatusesBySkillId = nextBySkillId;
    const syncedAt = new Date().toISOString();
    this.lastSyncedAt = syncedAt;

    if (!options.skipCacheInvalidate) {
      invalidateTaskBotSkillsCache();
      this.onAfterSync?.();
    }

    return { syncedAt, skillCount: skills.length };
  }
}
