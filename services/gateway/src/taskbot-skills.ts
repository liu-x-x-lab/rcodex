import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TaskBotValidationError } from "./taskbot-types.js";

/** 单个小助手最多绑定的技能卡片数量上限，避免系统提示词膨胀。 */
export const TASKBOT_MAX_SKILLS = 24;
/** 本机可用技能目录单次扫描上限，避免异常目录导致磁盘 IO 失控。 */
export const TASKBOT_MAX_CATALOG_SKILLS = 128;
const MAX_SKILL_FRONTMATTER_BYTES = 4096;
const SKILL_CATALOG_CACHE_TTL_MS = 30_000;

export interface TaskBotSkillBinding {
  /** 技能唯一标识（如 "shadcn"、"ui-ux-pro-max"）。 */
  id: string;
  /** 展示名称（默认取 SKILL.md frontmatter name 或 id）。 */
  name: string;
  /** 一句话技能简介，展示在技能卡片上。 */
  description?: string;
  /** SKILL.md 绝对路径，运行时注入给小助手按需读取。 */
  path: string;
  /** 可选补充说明（例如配套脚本或专用 Python 环境路径）。 */
  note?: string;
}

export interface TaskBotAvailableSkill {
  id: string;
  name: string;
  description: string;
  path: string;
  /** 来源目录标签：gateway / agents / gemini / codex / claude / custom */
  source: string;
  /** 区分 Gateway 统一托管与本机未纳管技能。 */
  origin?: "gateway" | "local-unmanaged";
}

interface ParsedSkillFrontmatter {
  name?: string;
  description?: string;
}

const VALID_SKILL_ID_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/** 轻量解析 SKILL.md 顶部 YAML frontmatter 中的 name 与 description（支持单行与多行折行块）。 */
export function parseSkillFrontmatter(markdown: string): ParsedSkillFrontmatter {
  const normalized = markdown.replace(/^\uFEFF/, "");
  if (!normalized.startsWith("---")) return {};
  const lines = normalized.split(/\r?\n/);
  let endIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i]!.trim() === "---") {
      endIndex = i;
      break;
    }
  }
  if (endIndex < 0) return {};

  let name: string | undefined;
  let description: string | undefined;
  let i = 1;
  while (i < endIndex) {
    const line = lines[i]!;
    const match = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!match) {
      i += 1;
      continue;
    }
    const key = match[1]!.toLowerCase();
    let value = match[2]!.trim();
    if (value === "|" || value === ">" || value === "|-" || value === ">-") {
      const blockLines: string[] = [];
      i += 1;
      while (i < endIndex && (/^\s+/.test(lines[i]!) || lines[i]!.trim() === "")) {
        blockLines.push(lines[i]!.trim());
        i += 1;
      }
      value = blockLines.filter(Boolean).join(" ").trim();
    } else {
      value = unquoteYamlScalar(value);
      i += 1;
      // 兼容不带 `>`/`|` 的 YAML 缩进续行描述
      if (key === "description") {
        const cont: string[] = value ? [value] : [];
        while (i < endIndex && /^\s+\S/.test(lines[i]!)) {
          cont.push(lines[i]!.trim());
          i += 1;
        }
        value = cont.join(" ").trim();
      }
    }
    if (key === "name" && value) name = value.slice(0, 80);
    if (key === "description" && value) description = value.replace(/\s+/g, " ").slice(0, 260);
  }
  return { name, description };
}

function defaultSkillSearchRoots(): Array<{ source: string; dir: string }> {
  const home = os.homedir();
  return [
    { source: "agents", dir: path.join(home, ".agents", "skills") },
    { source: "gemini", dir: path.join(home, ".gemini", "config", "skills") },
    { source: "codex", dir: path.join(home, ".codex", "skills") },
    { source: "claude", dir: path.join(home, ".claude", "skills") },
  ];
}

let cachedCatalog: { expiresAt: number; rootsKey: string; items: TaskBotAvailableSkill[] } | null = null;
let catalogGeneration = 0;
const inFlightCatalogByKey = new Map<string, Promise<TaskBotAvailableSkill[]>>();
let gatewaySkillsProvider: (() => TaskBotAvailableSkill[]) | undefined;

/** 注册 Gateway 统一技能中心数据源，使 TaskBot 可用技能清单优先读取 GW 托管资产。 */
export function registerGatewayTaskBotSkillsProvider(
  provider: (() => TaskBotAvailableSkill[]) | undefined,
): void {
  gatewaySkillsProvider = provider;
  invalidateTaskBotSkillsCache();
}

/** 在用户插件启用、停用或重新扫描后失效技能目录缓存，保证热生效。 */
export function invalidateTaskBotSkillsCache(): void {
  catalogGeneration += 1;
  cachedCatalog = null;
  inFlightCatalogByKey.clear();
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

/**
 * 扫描本机已安装的 SKILL.md 技能目录（30s TTL 内存缓存 + 128 条数量上限），
 * 同名技能按优先级去重（~/.agents/skills > ~/.gemini/config/skills > ~/.codex/skills > ~/.claude/skills）。
 */
export async function listAvailableTaskBotSkills(options?: {
  roots?: Array<{ source: string; dir: string }>;
  forceRefresh?: boolean;
  includeGatewaySkills?: boolean;
}): Promise<TaskBotAvailableSkill[]> {
  const roots = options?.roots ?? defaultSkillSearchRoots();
  const useGatewayProvider =
    options?.includeGatewaySkills ?? (options?.roots === undefined && gatewaySkillsProvider !== undefined);
  const rootsKey = `${useGatewayProvider ? "gw+" : ""}${roots.map((r) => `${r.source}:${r.dir}`).join("|")}`;
  const now = Date.now();
  if (!options?.forceRefresh && cachedCatalog && cachedCatalog.rootsKey === rootsKey && cachedCatalog.expiresAt > now) {
    return cachedCatalog.items;
  }
  if (!options?.forceRefresh) {
    const existingInFlight = inFlightCatalogByKey.get(rootsKey);
    if (existingInFlight) {
      return existingInFlight;
    }
  }

  const startGeneration = catalogGeneration;
  const scanPromise = (async (): Promise<TaskBotAvailableSkill[]> => {
    const byId = new Map<string, TaskBotAvailableSkill>();
    if (useGatewayProvider && gatewaySkillsProvider) {
      for (const gwSkill of gatewaySkillsProvider()) {
        if (byId.size >= TASKBOT_MAX_CATALOG_SKILLS) break;
        const lowerId = gwSkill.id.toLowerCase();
        if (byId.has(lowerId)) continue;
        byId.set(lowerId, {
          ...gwSkill,
          origin: "gateway",
        });
      }
    }
    for (const root of roots) {
      if (byId.size >= TASKBOT_MAX_CATALOG_SKILLS) break;
      let entries;
      try {
        entries = await fs.readdir(root.dir, { withFileTypes: true });
      } catch {
        continue;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (byId.size >= TASKBOT_MAX_CATALOG_SKILLS) break;
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
        const skillId = entry.name.trim();
        if (!skillId || skillId.startsWith(".") || !VALID_SKILL_ID_RE.test(skillId)) continue;
        if (useGatewayProvider && skillId.startsWith("rcodex-skill--")) {
          // GW 托管软链已在上方通过 SkillCenter 权威源收入，避免与 ~/.agents/skills/rcodex-skill--* 重复展示。
          const hostedId = skillId.slice("rcodex-skill--".length).toLowerCase();
          if (byId.has(hostedId)) continue;
        }
        const lowerId = skillId.toLowerCase();
        if (byId.has(lowerId)) continue;
        const skillFile = path.join(root.dir, skillId, "SKILL.md");
        let head = "";
        try {
          const stat = await fs.stat(skillFile);
          if (!stat.isFile()) continue;
          head = await readHeadText(skillFile, MAX_SKILL_FRONTMATTER_BYTES);
        } catch {
          continue;
        }
        const meta = parseSkillFrontmatter(head);
        byId.set(lowerId, {
          id: skillId,
          name: meta.name || skillId,
          description: meta.description || "",
          path: skillFile,
          source: root.source,
          origin: "local-unmanaged",
        });
      }
    }

    const items = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
    if (catalogGeneration === startGeneration) {
      cachedCatalog = {
        expiresAt: Date.now() + SKILL_CATALOG_CACHE_TTL_MS,
        rootsKey,
        items,
      };
    }
    return items;
  })();

  if (!options?.forceRefresh) {
    inFlightCatalogByKey.set(rootsKey, scanPromise);
  }
  try {
    return await scanPromise;
  } finally {
    if (inFlightCatalogByKey.get(rootsKey) === scanPromise) {
      inFlightCatalogByKey.delete(rootsKey);
    }
  }
}

/** 校验并规范化小助手绑定的技能列表（去重、限 24 项、禁止路径穿越）。 */
export function parseTaskBotSkills(raw: unknown): TaskBotSkillBinding[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new TaskBotValidationError("skills 必须为数组", "taskbot_invalid_skills", 400);
  }
  const results: TaskBotSkillBinding[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (results.length >= TASKBOT_MAX_SKILLS) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new TaskBotValidationError("技能条目必须为对象", "taskbot_invalid_skills", 400);
    }
    const rec = item as Record<string, unknown>;
    const rawPath = typeof rec.path === "string" ? rec.path.trim() : "";
    const derivedId =
      typeof rec.id === "string" && rec.id.trim()
        ? rec.id.trim()
        : rawPath
          ? path.basename(path.dirname(rawPath))
          : "";
    if (!derivedId || !VALID_SKILL_ID_RE.test(derivedId)) {
      throw new TaskBotValidationError(
        `技能标识不合法（${derivedId || "空"}）`,
        "taskbot_invalid_skill_id",
        400,
      );
    }
    if (!rawPath) {
      throw new TaskBotValidationError(
        `技能「${derivedId}」缺少 SKILL.md 路径`,
        "taskbot_invalid_skill_path",
        400,
      );
    }
    if (rawPath.includes("\0") || rawPath.split(/[\\/]+/).includes("..")) {
      throw new TaskBotValidationError(
        `技能「${derivedId}」路径不合法`,
        "taskbot_invalid_skill_path",
        400,
      );
    }
    const normalizedPath = path.normalize(rawPath);
    const key = derivedId.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const name =
      typeof rec.name === "string" && rec.name.trim()
        ? rec.name.trim().slice(0, 80)
        : derivedId;
    const description =
      typeof rec.description === "string" && rec.description.trim()
        ? rec.description.replace(/\s+/g, " ").trim().slice(0, 260)
        : undefined;
    const note =
      typeof rec.note === "string" && rec.note.trim()
        ? rec.note.replace(/\s+/g, " ").trim().slice(0, 220)
        : undefined;

    results.push({
      id: derivedId,
      name,
      ...(description ? { description } : {}),
      path: normalizedPath,
      ...(note ? { note } : {}),
    });
  }
  return results;
}

/** 结合本机技能目录补齐缺失的简介与规范名称，便于前端技能卡片饱满展示。 */
export function enrichTaskBotSkills(
  skills: TaskBotSkillBinding[] | undefined,
  catalog: TaskBotAvailableSkill[],
): TaskBotSkillBinding[] {
  if (!skills || skills.length === 0) return [];
  const byId = new Map(catalog.map((item) => [item.id.toLowerCase(), item]));
  return skills.map((skill) => {
    const matched = byId.get(skill.id.toLowerCase());
    if (!matched) return skill;
    return {
      ...skill,
      name: skill.name || matched.name,
      description: skill.description || matched.description || undefined,
    };
  });
}

/** 将结构化技能卡片格式化为系统提示段落，自动注入给单聊小助手与 BOT 群成员。 */
export function formatTaskBotSkillsForPrompt(skills?: TaskBotSkillBinding[]): string {
  if (!skills || skills.length === 0) return "";
  const lines = skills.map((skill) => {
    const desc = skill.description ? ` — ${skill.description}` : "";
    const note = skill.note ? `（备注：${skill.note}）` : "";
    return `- **${skill.name}**（\`${skill.path}\`）${desc}${note}`;
  });
  return [
    "以下为你已装备的专属技能；执行相关任务前，请按需先读取对应 `SKILL.md` 遵循其中规范：",
    ...lines,
  ].join("\n");
}
