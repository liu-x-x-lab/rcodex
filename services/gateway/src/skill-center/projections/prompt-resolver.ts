import fs from "node:fs/promises";
import path from "node:path";
import { resolveCanonicalProjectId } from "../../memory-bridge/memory-bridge-types.js";
import { TASKBOT_MAX_SKILLS } from "../../taskbot-skills.js";
import {
  isSkillBoundToRuntime,
  mapProviderToSkillTargetRuntime,
  type SkillTargetRuntime,
} from "../types.js";
import type { SkillProjectionSkillInput } from "./types.js";

const DEEPSEEK_MAX_ITEM_CHARS = 300;
const DEEPSEEK_MAX_TOTAL_BYTES = 4096;

export interface SkillResolutionContext {
  runtime: SkillTargetRuntime | string;
  projectId?: string;
  cwd?: string;
  botId?: string;
  groupId?: string;
  /** 可选：调用方（如 TaskBot）已静态写入 Prompt 的技能 ID，避免重复注入。 */
  excludeSkillIds?: ReadonlySet<string>;
  maxSkills?: number;
}

export interface ResolvedPromptSkill {
  id: string;
  name: string;
  description: string;
  skillFilePath: string;
  scope: "global" | "scoped";
}

function isSameOrSubpath(targetPath: string, rootPath: string): boolean {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedRoot = path.resolve(rootPath);
  if (resolvedTarget === resolvedRoot) return true;
  const rel = path.relative(resolvedRoot, resolvedTarget);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function stripFrontmatter(markdown: string): string {
  const normalized = markdown.replace(/^\uFEFF/, "").trim();
  if (!normalized.startsWith("---")) return normalized;
  const lines = normalized.split(/\r?\n/);
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i]!.trim() === "---") {
      return lines.slice(i + 1).join("\n").trim();
    }
  }
  return normalized;
}

function truncateChars(text: string, maxChars: number): string {
  const compact = text.replace(/\s+/g, " ").trim();
  const chars = [...compact];
  if (chars.length <= maxChars) return compact;
  return `${chars.slice(0, Math.max(0, maxChars - 1)).join("")}…`;
}

/**
 * 判断一条 Skill 是否匹配当前运行上下文（多维交集判定：维度间 AND、维度内 OR）。
 */
export function matchesSkillResolutionContext(
  skill: SkillProjectionSkillInput,
  ctx: {
    runtime: SkillTargetRuntime;
    projectId?: string;
    cwd?: string;
    botId?: string;
    groupId?: string;
  },
): boolean {
  if (!skill.enabled) return false;
  if (!isSkillBoundToRuntime(skill.bindings, ctx.runtime)) return false;

  const { bindings } = skill;
  if (bindings.scope === "global") {
    // 本地软链型引擎已通过目录软链发现全局 Skill；仅无本地目录的远端/ACP 引擎在 Prompt 注入全局 Skill。
    return ctx.runtime === "deepseek-harness" || ctx.runtime === "deveco-code";
  }

  const hasProjectOrWorkspaceConstraint = Boolean(
    (bindings.projectIds && bindings.projectIds.length > 0)
    || (bindings.workspacePaths && bindings.workspacePaths.length > 0),
  );
  const hasBotConstraint = Boolean(bindings.botIds && bindings.botIds.length > 0);
  const hasGroupConstraint = Boolean(bindings.groupIds && bindings.groupIds.length > 0);

  // 未配置任何选择器的 scoped skill 保持隔离，不向任何会话泄漏。
  if (!hasProjectOrWorkspaceConstraint && !hasBotConstraint && !hasGroupConstraint) {
    return false;
  }

  // 1. 项目 / 工作区维度（projectIds 与 workspacePaths 互为补充，任一命中即可）
  if (hasProjectOrWorkspaceConstraint) {
    const matchedProject =
      Boolean(ctx.projectId && bindings.projectIds?.includes(ctx.projectId));
    const matchedWorkspace = Boolean(
      ctx.cwd
      && bindings.workspacePaths?.some((wp) => isSameOrSubpath(ctx.cwd!, wp)),
    );
    if (!matchedProject && !matchedWorkspace) return false;
  }

  // 2. 智能体（TaskBot）维度
  if (hasBotConstraint) {
    if (!ctx.botId || !bindings.botIds!.includes(ctx.botId)) return false;
  }

  // 3. 协作群（BotGroup）维度
  if (hasGroupConstraint) {
    if (!ctx.groupId || !bindings.groupIds!.includes(ctx.groupId)) return false;
  }

  return true;
}

/**
 * 根据运行上下文解析并格式化需要注入会话 Prompt 的 Skills（支持 Scoped 防串味与 DeepSeek 远端摘要截断）。
 */
export class SkillRuntimeResolver {
  constructor(private readonly getSkills: () => SkillProjectionSkillInput[]) {}

  resolveForContext(context: SkillResolutionContext): ResolvedPromptSkill[] {
    const runtime = mapProviderToSkillTargetRuntime(context.runtime);
    if (!runtime) return [];
    const maxSkills = Math.min(context.maxSkills ?? TASKBOT_MAX_SKILLS, TASKBOT_MAX_SKILLS);
    const out: ResolvedPromptSkill[] = [];
    for (const skill of this.getSkills()) {
      if (out.length >= maxSkills) break;
      if (context.excludeSkillIds?.has(skill.id.toLowerCase())) continue;
      if (
        !matchesSkillResolutionContext(skill, {
          runtime,
          projectId: context.projectId,
          cwd: context.cwd,
          botId: context.botId,
          groupId: context.groupId,
        })
      ) {
        continue;
      }
      out.push({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        skillFilePath: path.join(skill.dirPath, "SKILL.md"),
        scope: skill.bindings.scope,
      });
    }
    return out;
  }

  /**
   * 异步补齐 cwd 对应的 canonicalRepoRoot projectId 后生成可直接拼入系统指令的 Skill 段落。
   */
  async buildPromptInstructions(context: SkillResolutionContext): Promise<string> {
    let projectId = context.projectId;
    if (!projectId && context.cwd?.trim()) {
      const resolved = await resolveCanonicalProjectId(context.cwd).catch(() => undefined);
      projectId = resolved?.projectId;
    }
    const items = this.resolveForContext({ ...context, projectId });
    if (items.length === 0) return "";

    const runtime = mapProviderToSkillTargetRuntime(context.runtime);
    if (runtime === "deepseek-harness") {
      return await this.formatDeepSeekSummaryBlock(items);
    }
    return formatLocalRuntimeSkillBlock(items);
  }

  private async formatDeepSeekSummaryBlock(items: ResolvedPromptSkill[]): Promise<string> {
    const header = "以下为当前会话激活的技能摘要（远端运行时按需遵循）：";
    const lines: string[] = [header];
    let totalBytes = Buffer.byteLength(header, "utf8");

    for (const item of items) {
      let summary = item.description.trim();
      if (!summary) {
        const raw = await fs.readFile(item.skillFilePath, "utf8").catch(() => "");
        summary = stripFrontmatter(raw);
      }
      const boundedSummary = truncateChars(summary || item.name, DEEPSEEK_MAX_ITEM_CHARS);
      const line = `- **${truncateChars(item.name, 60)}**（${item.id}）：${boundedSummary}`;
      const lineBytes = Buffer.byteLength(`\n${line}`, "utf8");
      if (totalBytes + lineBytes > DEEPSEEK_MAX_TOTAL_BYTES) {
        break;
      }
      lines.push(line);
      totalBytes += lineBytes;
    }

    return lines.length > 1 ? lines.join("\n") : "";
  }
}

export function formatLocalRuntimeSkillBlock(items: ResolvedPromptSkill[]): string {
  if (items.length === 0) return "";
  const lines = items.map((item) => {
    const desc = item.description ? ` — ${truncateChars(item.description, 220)}` : "";
    return `- **${item.name}**（\`${item.skillFilePath}\`）${desc}`;
  });
  return [
    "以下为当前上下文动态激活的技能；执行相关任务前，请按需读取对应 `SKILL.md` 遵循其中规范：",
    ...lines,
  ].join("\n");
}
