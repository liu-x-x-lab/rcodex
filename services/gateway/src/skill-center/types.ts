import path from "node:path";

/**
 * Gateway 级统一 Skill 目标运行时枚举（对齐 ProviderType 全部 7 类，其中 openai-compatible 复用 codex）。
 */
export const ALL_SKILL_TARGET_RUNTIMES = [
  "codex",
  "claude-code",
  "pi-agent",
  "antigravity",
  "deepseek-harness",
  "deveco-code",
] as const;

export type SkillTargetRuntime = (typeof ALL_SKILL_TARGET_RUNTIMES)[number];

/** 向下兼容历史 runtime 命名（"claude" -> "claude-code"，"acp" -> ["antigravity", "deveco-code"]）。 */
export type SkillRuntimeName = SkillTargetRuntime | "claude" | "acp";

export const SKILL_BINDING_MAX_ITEMS = 64;

export class SkillCenterActionError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "SkillCenterActionError";
  }
}

export interface SkillBindings {
  scope: "global" | "scoped";
  /** 留空表示对全部已启用 runtime 生效；非空则仅投影到所选 runtime。 */
  runtimes?: SkillTargetRuntime[];
  /** scope="scoped" 时生效：按项目 canonicalRepoRoot 哈希生效，兼容 Git worktree。 */
  projectIds?: string[];
  /** scope="scoped" 时生效：非 Git 目录兜底，按工作区路径匹配。 */
  workspacePaths?: string[];
  /** scope="scoped" 时生效：绑定的 TaskBot ID 列表。 */
  botIds?: string[];
  /** scope="scoped" 时生效：绑定的协作群 ID 列表。 */
  groupIds?: string[];
}

export interface SkillProjectionStatusItem {
  runtime: SkillTargetRuntime;
  mode: "symlink" | "prompt" | "skipped";
  state: "synced" | "degraded" | "error" | "not_applicable";
  targetCount?: number;
  message?: string;
}

export type SkillCenterSkillSource = "local" | "git" | "migrated" | "adopted";
export type SkillCenterSkillViewSource = SkillCenterSkillSource | "v1-plugin";

const TARGET_RUNTIME_SET = new Set<string>(ALL_SKILL_TARGET_RUNTIMES);

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** 将外部或历史 runtime 标识展开为标准 SkillTargetRuntime 列表。 */
export function expandRuntimeAlias(raw: unknown): SkillTargetRuntime[] {
  if (typeof raw !== "string") return [];
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return [];
  if (trimmed === "claude") return ["claude-code"];
  if (trimmed === "acp") return ["antigravity", "deveco-code"];
  if (trimmed === "openai-compatible") return ["codex"];
  if (TARGET_RUNTIME_SET.has(trimmed)) {
    return [trimmed as SkillTargetRuntime];
  }
  return [];
}

/** 将单值 ProviderType / 运行时别名映射为标准 SkillTargetRuntime。 */
export function mapProviderToSkillTargetRuntime(raw: string | undefined): SkillTargetRuntime | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === "codex" || trimmed === "openai-compatible") return "codex";
  if (trimmed === "claude-code" || trimmed === "claude") return "claude-code";
  if (trimmed === "pi-agent") return "pi-agent";
  if (trimmed === "antigravity") return "antigravity";
  if (trimmed === "deepseek-harness") return "deepseek-harness";
  if (trimmed === "deveco-code") return "deveco-code";
  return undefined;
}

/** 归一化 MCP / 历史 runtime 数组（空或非数组时默认全量 runtime）。 */
export function normalizeMcpRuntimes(raw: unknown): SkillTargetRuntime[] {
  if (!Array.isArray(raw)) return [...ALL_SKILL_TARGET_RUNTIMES];
  const collected = new Set<SkillTargetRuntime>();
  for (const item of raw) {
    for (const expanded of expandRuntimeAlias(item)) {
      collected.add(expanded);
    }
  }
  if (collected.size === 0) return [...ALL_SKILL_TARGET_RUNTIMES];
  return ALL_SKILL_TARGET_RUNTIMES.filter((runtime) => collected.has(runtime));
}

/** 归一化 SkillBindings.runtimes：留空或省略表示对所有已启用 runtime 生效。 */
export function normalizeOptionalSkillRuntimes(raw: unknown): SkillTargetRuntime[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const collected = new Set<SkillTargetRuntime>();
  for (const item of raw) {
    for (const expanded of expandRuntimeAlias(item)) {
      collected.add(expanded);
    }
  }
  if (collected.size === 0) return undefined;
  return ALL_SKILL_TARGET_RUNTIMES.filter((runtime) => collected.has(runtime));
}

function normalizeBoundedStringList(raw: unknown, maxItems = SKILL_BINDING_MAX_ITEMS): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.includes("\0") || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : undefined;
}

function normalizeWorkspacePathList(raw: unknown, maxItems = SKILL_BINDING_MAX_ITEMS): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.includes("\0")) continue;
    const resolved = path.resolve(trimmed);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    out.push(resolved);
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : undefined;
}

/**
 * 归一化并校验 SkillBindings。
 * 硬防泄漏规则：只要设置了 projectIds / workspacePaths / botIds / groupIds 任一条件，强制判定为 scoped。
 */
export function normalizeSkillBindings(raw: unknown): SkillBindings {
  const obj = asRecord(raw);
  const projectIds = normalizeBoundedStringList(obj.projectIds);
  const workspacePaths = normalizeWorkspacePathList(obj.workspacePaths);
  const botIds = normalizeBoundedStringList(obj.botIds);
  const groupIds = normalizeBoundedStringList(obj.groupIds);
  const runtimes = normalizeOptionalSkillRuntimes(obj.runtimes);

  const hasScopedSelector = Boolean(
    projectIds?.length || workspacePaths?.length || botIds?.length || groupIds?.length,
  );
  const scope: "global" | "scoped" =
    hasScopedSelector || obj.scope === "scoped" ? "scoped" : "global";

  return {
    scope,
    ...(runtimes ? { runtimes } : {}),
    ...(scope === "scoped" && projectIds ? { projectIds } : {}),
    ...(scope === "scoped" && workspacePaths ? { workspacePaths } : {}),
    ...(scope === "scoped" && botIds ? { botIds } : {}),
    ...(scope === "scoped" && groupIds ? { groupIds } : {}),
  };
}

/** 判断某条 Skill 是否允许向指定 runtime 投影（global 软链或 prompt 注入）。 */
export function isSkillBoundToRuntime(
  bindings: SkillBindings,
  runtime: SkillTargetRuntime,
): boolean {
  if (!bindings.runtimes || bindings.runtimes.length === 0) return true;
  return bindings.runtimes.includes(runtime);
}
