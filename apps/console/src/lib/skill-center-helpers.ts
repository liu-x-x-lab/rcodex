export const ALL_SKILL_TARGET_RUNTIMES = [
  "codex",
  "claude-code",
  "pi-agent",
  "antigravity",
  "deepseek-harness",
  "deveco-code",
] as const

export type SkillTargetRuntime = (typeof ALL_SKILL_TARGET_RUNTIMES)[number]

/** 兼容旧引用别名：统一指向 6 类标准 SkillTargetRuntime。 */
export type SkillRuntimeId = SkillTargetRuntime

export type McpTransportType = "stdio" | "http" | "sse"

export const SKILL_BINDING_MAX_ITEMS = 64

export const SKILL_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,63}$/

export const SKILL_RUNTIME_LABELS: Record<SkillTargetRuntime, string> = {
  codex: "Codex",
  "claude-code": "Claude Code",
  "pi-agent": "Pi Agent",
  antigravity: "Antigravity",
  "deepseek-harness": "DeepSeek Harness",
  "deveco-code": "DevEco Code",
}

const TARGET_RUNTIME_SET = new Set<string>(ALL_SKILL_TARGET_RUNTIMES)

/** 将历史或别名 runtime 列表归一化为去重后的标准 6 引擎集合；留空或全空视为全选。 */
export function normalizeSkillRuntimes(raw?: readonly string[] | null): SkillTargetRuntime[] {
  if (!raw || raw.length === 0) return [...ALL_SKILL_TARGET_RUNTIMES]
  const collected = new Set<SkillTargetRuntime>()
  for (const item of raw) {
    const key = typeof item === "string" ? item.trim().toLowerCase() : ""
    if (!key) continue
    if (key === "claude") {
      collected.add("claude-code")
    } else if (key === "acp") {
      collected.add("antigravity")
      collected.add("deveco-code")
    } else if (key === "openai-compatible") {
      collected.add("codex")
    } else if (TARGET_RUNTIME_SET.has(key)) {
      collected.add(key as SkillTargetRuntime)
    }
  }
  if (collected.size === 0) return [...ALL_SKILL_TARGET_RUNTIMES]
  return ALL_SKILL_TARGET_RUNTIMES.filter((rt) => collected.has(rt))
}

/** 将运行引擎 ID 或历史别名格式化为标准展示名称。 */
export function formatSkillRuntimeLabel(runtime: string): string {
  const key = runtime.trim().toLowerCase()
  if (key in SKILL_RUNTIME_LABELS) {
    return SKILL_RUNTIME_LABELS[key as SkillTargetRuntime]
  }
  if (key === "claude") return "Claude Code"
  if (key === "acp") return "ACP"
  if (key === "openai-compatible") return "Codex"
  return runtime
}

/** 序列化绑定引擎列表：全选时返回 undefined（对齐后端“留空即全部已启用引擎生效”）。 */
export function serializeSelectedSkillRuntimes(
  selected: readonly SkillTargetRuntime[],
): SkillTargetRuntime[] | undefined {
  const canonical = normalizeSkillRuntimes(selected)
  if (canonical.length === ALL_SKILL_TARGET_RUNTIMES.length) return undefined
  return canonical
}

export interface SkillBindingsSummaryInput {
  scope?: string
  projectIds?: string[]
  workspacePaths?: string[]
  botIds?: string[]
  groupIds?: string[]
}

/** 汇总技能生效范围文案：同时服务卡片范围短标签、绑定抽屉实时摘要条及删除确认提示。 */
export function summarizeScopedSkillBindings(bindings?: SkillBindingsSummaryInput): {
  isGlobal: boolean
  isEmptyScoped: boolean
  shortLabel: string
  conditionSummary: string
} {
  if (bindings?.scope !== "scoped") {
    return {
      isGlobal: true,
      isEmptyScoped: false,
      shortLabel: "全局",
      conditionSummary: "在全部已启用引擎中生效",
    }
  }
  const projectCount = bindings.projectIds?.length ?? 0
  const workspaceCount = bindings.workspacePaths?.length ?? 0
  const botCount = bindings.botIds?.length ?? 0
  const groupCount = bindings.groupIds?.length ?? 0

  const shortParts: string[] = []
  const conditionParts: string[] = []
  if (projectCount > 0) {
    shortParts.push(`${projectCount} 项目`)
    conditionParts.push(`${projectCount} 个项目`)
  }
  if (workspaceCount > 0) {
    shortParts.push(`${workspaceCount} 目录`)
    conditionParts.push(`${workspaceCount} 个工作区目录`)
  }
  if (botCount > 0) {
    shortParts.push(`${botCount} 智能体`)
    conditionParts.push(`${botCount} 个智能体`)
  }
  if (groupCount > 0) {
    shortParts.push(`${groupCount} 群`)
    conditionParts.push(`${groupCount} 个协作群`)
  }

  if (shortParts.length === 0) {
    return {
      isGlobal: false,
      isEmptyScoped: true,
      shortLabel: "未分配",
      conditionSummary: "请至少选择一个生效范围",
    }
  }

  const joinerWord = "且"
  return {
    isGlobal: false,
    isEmptyScoped: false,
    shortLabel: shortParts.join(" · "),
    conditionSummary: `生效条件：${conditionParts.join(` ${joinerWord} `)}`,
  }
}

export interface ProjectionAggregateInput {
  mode: "symlink" | "prompt" | "skipped"
  state: "synced" | "degraded" | "error" | "not_applicable"
}

export interface AggregatedProjectionStatus {
  visible: boolean
  kind: "error" | "degraded" | "synced" | "prompt" | "none"
  label: string
  syncedCount: number
  degradedCount: number
  errorCount: number
}

/** 聚合 6 引擎投影状态，收敛为卡片底部单枚可展开徽标。 */
export function aggregateSkillProjectionState(
  projections?: readonly ProjectionAggregateInput[],
  enabled = true,
): AggregatedProjectionStatus {
  if (!enabled || !projections || projections.length === 0) {
    return {
      visible: false,
      kind: "none",
      label: "",
      syncedCount: 0,
      degradedCount: 0,
      errorCount: 0,
    }
  }

  let syncedCount = 0
  let degradedCount = 0
  let errorCount = 0
  let hasSymlinkSynced = false

  for (const item of projections) {
    if (item.state === "error") {
      errorCount += 1
    } else if (item.state === "degraded") {
      degradedCount += 1
    } else if (item.state === "synced") {
      syncedCount += 1
      if (item.mode === "symlink") {
        hasSymlinkSynced = true
      }
    }
  }

  if (errorCount > 0) {
    return {
      visible: true,
      kind: "error",
      label: errorCount > 1 ? `${errorCount} 项异常` : "同步异常",
      syncedCount,
      degradedCount,
      errorCount,
    }
  }

  if (degradedCount > 0) {
    return {
      visible: true,
      kind: "degraded",
      label: syncedCount > 0 ? `已同步 ${syncedCount} · 降级 ${degradedCount}` : `${degradedCount} 项降级`,
      syncedCount,
      degradedCount,
      errorCount,
    }
  }

  if (hasSymlinkSynced) {
    return {
      visible: true,
      kind: "synced",
      label: `已同步 ${syncedCount} 引擎`,
      syncedCount,
      degradedCount,
      errorCount,
    }
  }

  return {
    visible: true,
    kind: "prompt",
    label: "按需注入",
    syncedCount,
    degradedCount,
    errorCount,
  }
}

/** 校验纳管改名后的 ID 是否合法且不与已有技能标识冲突。 */
export function validateLocalSkillNewId(
  rawId: string,
  existingIds: ReadonlySet<string>,
): string {
  const trimmed = rawId.trim()
  if (!SKILL_ID_PATTERN.test(trimmed)) {
    return "标识须为 2~64 位小写字母、数字、连字符或下划线"
  }
  if (existingIds.has(trimmed)) {
    return "该标识已存在，请更换"
  }
  return ""
}

/** 将名称转为合法技能/MCP 标识（小写字母、数字、连字符/下划线）。 */
export function slugifySkillId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 64)
  return cleaned.replace(/[-_]+$/, "")
}

/** 构造脱敏后的 MCP 目标摘要（隐藏认证查询参数或多余参数）。 */
export function redactMcpTarget(mcp: {
  transport: McpTransportType
  command?: string
  args?: string[]
  url?: string
}): string {
  if (mcp.transport === "stdio") {
    const cmd = mcp.command?.trim() || ""
    const argPreview = (mcp.args ?? []).slice(0, 2).join(" ")
    return [cmd, argPreview].filter(Boolean).join(" ") || "stdio"
  }
  const rawUrl = mcp.url?.trim() || ""
  if (!rawUrl) return mcp.transport.toUpperCase()
  try {
    const parsed = new URL(rawUrl)
    return `${parsed.origin}${parsed.pathname === "/" ? "" : parsed.pathname}`
  } catch {
    return rawUrl.split("?")[0] || rawUrl
  }
}

/** 将技能导出为标准 SKILL.md 文本内容。 */
export function buildSkillExportMarkdown(skill: {
  id: string
  name: string
  description?: string
  markdown?: string
}): string {
  const body = (skill.markdown || "").trim()
  if (body.startsWith("---")) return body + "\n"
  const lines = ["---", `name: ${skill.name || skill.id}`]
  if (skill.description?.trim()) {
    lines.push(`description: ${skill.description.trim()}`)
  }
  lines.push("---", "")
  if (body) lines.push(body, "")
  return lines.join("\n")
}
