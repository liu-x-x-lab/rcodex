import type { ExtensionSource, ProviderConfigItem } from "@/lib/platform-api"

export type ProviderPresetGroup = "domestic" | "relay"

export type PresetRuntimeKind = "openai-compatible" | "claude-code" | "pi-agent"

export type PresetPiModelApi =
  | "auto"
  | "openai-completions"
  | "openai-responses"
  | "anthropic-messages"
  | "google-generative-ai"

export interface PresetRuntimeEndpoint {
  runtime: PresetRuntimeKind
  baseUrl: string
  /** PI Agent 专属协议与上游标识，便于开箱即用混跑多家族模型 */
  modelProvider?: string
  modelApi?: PresetPiModelApi
}

export interface PresetRuntimeMeta {
  id: PresetRuntimeKind
  label: string
  shortLabel: string
  summary: string
  urlLabel: string
}

export const PRESET_RUNTIME_META: PresetRuntimeMeta[] = [
  {
    id: "openai-compatible",
    label: "Codex（OpenAI 兼容）",
    shortLabel: "Codex",
    summary: "OpenAI 兼容接口 · GPT / DeepSeek / Qwen 等通用模型",
    urlLabel: "OpenAI Base URL",
  },
  {
    id: "claude-code",
    label: "Claude Code（CC）",
    shortLabel: "Claude Code",
    summary: "Anthropic 兼容端点 · 自动注入环境变量，适配 Claude 编程代理",
    urlLabel: "Anthropic Base URL",
  },
  {
    id: "pi-agent",
    label: "PI Agent（多协议全模型）",
    shortLabel: "PI Agent",
    summary: "原生多协议内核 · 适合 Gemini / Claude / OpenAI 混跑",
    urlLabel: "PI Agent Base URL",
  },
]

const PRESET_RUNTIME_META_MAP = new Map<PresetRuntimeKind, PresetRuntimeMeta>(
  PRESET_RUNTIME_META.map((item) => [item.id, item])
)

export function getPresetRuntimeMeta(runtime: PresetRuntimeKind): PresetRuntimeMeta {
  return (
    PRESET_RUNTIME_META_MAP.get(runtime) ?? {
      id: runtime,
      label: runtime,
      shortLabel: runtime,
      summary: "",
      urlLabel: "Base URL",
    }
  )
}

export interface ProviderPreset {
  id: string
  name: string
  group: ProviderPresetGroup
  domain: string
  baseUrl: string
  keyUrl: string
  desc: string
  brandKey: string
  badgeLabel: "官方直连" | "第三方中转"
  /** 该供应商明确支持并预置好端点的运行时列表 */
  supportedRuntimes: PresetRuntimeKind[]
  /** 分运行时端点映射，避免把 /v1 地址直接灌给 Anthropic 兼容端点导致 404 */
  runtimeEndpoints: Partial<Record<PresetRuntimeKind, PresetRuntimeEndpoint>>
}

/**
 * 开箱即用的明确供应商与精选聚合中转站预设目录：
 * - 国内大厂直连置顶，精选聚合中转站紧随其后；
 * - 每个预设按运行时精准映射 OpenAI 兼容 / Anthropic 兼容 / PI Agent 端点。
 */
export const FEATURED_PROVIDER_PRESETS: ProviderPreset[] = [
  // ===== 分组 1：国内大厂直连（置顶） =====
  {
    id: "volcengine-ark",
    name: "火山引擎方舟",
    group: "domestic",
    domain: "ark.cn-beijing.volces.com",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    keyUrl: "https://console.volcengine.com/ark",
    desc: "豆包 / DeepSeek 企业级算力",
    brandKey: "volcengine",
    badgeLabel: "官方直连",
    supportedRuntimes: ["openai-compatible", "claude-code", "pi-agent"],
    runtimeEndpoints: {
      "openai-compatible": {
        runtime: "openai-compatible",
        baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      },
      "claude-code": {
        runtime: "claude-code",
        baseUrl: "https://ark.cn-beijing.volces.com/api/compatible",
      },
      "pi-agent": {
        runtime: "pi-agent",
        baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
        modelProvider: "openai",
        modelApi: "openai-completions",
      },
    },
  },
  {
    id: "aliyun-bailian",
    name: "阿里云百炼",
    group: "domestic",
    domain: "dashscope.aliyuncs.com",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    keyUrl: "https://bailian.console.aliyun.com/",
    desc: "通义千问 Qwen 全系直连",
    brandKey: "qwen",
    badgeLabel: "官方直连",
    supportedRuntimes: ["openai-compatible", "claude-code", "pi-agent"],
    runtimeEndpoints: {
      "openai-compatible": {
        runtime: "openai-compatible",
        baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      },
      "claude-code": {
        runtime: "claude-code",
        baseUrl: "https://dashscope.aliyuncs.com/apps/anthropic",
      },
      "pi-agent": {
        runtime: "pi-agent",
        baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        modelProvider: "openai",
        modelApi: "openai-completions",
      },
    },
  },
  {
    id: "deepseek-official",
    name: "DeepSeek 官方",
    group: "domestic",
    domain: "api.deepseek.com",
    baseUrl: "https://api.deepseek.com/v1",
    keyUrl: "https://platform.deepseek.com/",
    desc: "DeepSeek 官方直连 API",
    brandKey: "deepseek",
    badgeLabel: "官方直连",
    supportedRuntimes: ["openai-compatible", "claude-code", "pi-agent"],
    runtimeEndpoints: {
      "openai-compatible": {
        runtime: "openai-compatible",
        baseUrl: "https://api.deepseek.com/v1",
      },
      "claude-code": {
        runtime: "claude-code",
        baseUrl: "https://api.deepseek.com/anthropic",
      },
      "pi-agent": {
        runtime: "pi-agent",
        baseUrl: "https://api.deepseek.com/v1",
        modelProvider: "openai",
        modelApi: "openai-completions",
      },
    },
  },
  {
    id: "zhipu-glm",
    name: "智谱 GLM",
    group: "domestic",
    domain: "open.bigmodel.cn",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    keyUrl: "https://open.bigmodel.cn/",
    desc: "GLM 系列模型直连",
    brandKey: "zhipu",
    badgeLabel: "官方直连",
    supportedRuntimes: ["openai-compatible", "claude-code", "pi-agent"],
    runtimeEndpoints: {
      "openai-compatible": {
        runtime: "openai-compatible",
        baseUrl: "https://open.bigmodel.cn/api/paas/v4",
      },
      "claude-code": {
        runtime: "claude-code",
        baseUrl: "https://open.bigmodel.cn/api/anthropic",
      },
      "pi-agent": {
        runtime: "pi-agent",
        baseUrl: "https://open.bigmodel.cn/api/paas/v4",
        modelProvider: "openai",
        modelApi: "openai-completions",
      },
    },
  },
  {
    id: "moonshot-kimi",
    name: "月之暗面 Kimi",
    group: "domestic",
    domain: "api.moonshot.cn",
    baseUrl: "https://api.moonshot.cn/v1",
    keyUrl: "https://platform.moonshot.cn/",
    desc: "Kimi 长上下文模型",
    brandKey: "moonshot",
    badgeLabel: "官方直连",
    supportedRuntimes: ["openai-compatible", "claude-code", "pi-agent"],
    runtimeEndpoints: {
      "openai-compatible": {
        runtime: "openai-compatible",
        baseUrl: "https://api.moonshot.cn/v1",
      },
      "claude-code": {
        runtime: "claude-code",
        baseUrl: "https://api.moonshot.cn/anthropic",
      },
      "pi-agent": {
        runtime: "pi-agent",
        baseUrl: "https://api.moonshot.cn/v1",
        modelProvider: "openai",
        modelApi: "openai-completions",
      },
    },
  },
  {
    id: "siliconflow",
    name: "硅基流动",
    group: "domestic",
    domain: "api.siliconflow.cn",
    baseUrl: "https://api.siliconflow.cn/v1",
    keyUrl: "https://cloud.siliconflow.cn/",
    desc: "高性价比开源模型托管",
    brandKey: "siliconflow",
    badgeLabel: "官方直连",
    supportedRuntimes: ["openai-compatible", "claude-code", "pi-agent"],
    runtimeEndpoints: {
      "openai-compatible": {
        runtime: "openai-compatible",
        baseUrl: "https://api.siliconflow.cn/v1",
      },
      "claude-code": {
        runtime: "claude-code",
        baseUrl: "https://api.siliconflow.cn",
      },
      "pi-agent": {
        runtime: "pi-agent",
        baseUrl: "https://api.siliconflow.cn/v1",
        modelProvider: "openai",
        modelApi: "openai-completions",
      },
    },
  },

  // ===== 分组 2：精选聚合中转站 =====
  {
    id: "tokenz-vip",
    name: "TokenZ",
    group: "relay",
    domain: "tokenz.vip",
    baseUrl: "https://tokenz.vip/v1",
    keyUrl: "https://tokenz.vip",
    desc: "多模型中转站 · 一个 API 极速稳连顶尖模型",
    brandKey: "tokenz",
    badgeLabel: "第三方中转",
    supportedRuntimes: ["openai-compatible", "claude-code", "pi-agent"],
    runtimeEndpoints: {
      "openai-compatible": {
        runtime: "openai-compatible",
        baseUrl: "https://tokenz.vip/v1",
      },
      "claude-code": {
        runtime: "claude-code",
        baseUrl: "https://tokenz.vip",
      },
      "pi-agent": {
        runtime: "pi-agent",
        baseUrl: "https://tokenz.vip/v1",
        modelProvider: "openai",
        modelApi: "openai-completions",
      },
    },
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    group: "relay",
    domain: "openrouter.ai",
    baseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/keys",
    desc: "国际全模型统一聚合路由",
    brandKey: "openrouter",
    badgeLabel: "第三方中转",
    supportedRuntimes: ["openai-compatible", "claude-code", "pi-agent"],
    runtimeEndpoints: {
      "openai-compatible": {
        runtime: "openai-compatible",
        baseUrl: "https://openrouter.ai/api/v1",
      },
      "claude-code": {
        runtime: "claude-code",
        baseUrl: "https://openrouter.ai/api",
      },
      "pi-agent": {
        runtime: "pi-agent",
        baseUrl: "https://openrouter.ai/api/v1",
        modelProvider: "openrouter",
        modelApi: "openai-completions",
      },
    },
  },
]

export const DOMESTIC_PRESETS = FEATURED_PROVIDER_PRESETS.filter((p) => p.group === "domestic")
export const RELAY_PRESETS = FEATURED_PROVIDER_PRESETS.filter((p) => p.group === "relay")

const PRESET_CAPABLE_RUNTIMES = new Set<string>(["openai-compatible", "claude-code", "pi-agent"])

export function normalizeBaseUrl(url?: string): string {
  return String(url || "")
    .trim()
    .replace(/\/+$/, "")
    .toLowerCase()
}

export function isCliProviderType(type: string): boolean {
  return type !== "openai-compatible"
}

export function getPresetRuntimeEndpoint(
  preset: ProviderPreset,
  runtime: PresetRuntimeKind
): PresetRuntimeEndpoint {
  return (
    preset.runtimeEndpoints[runtime] ?? {
      runtime,
      baseUrl: preset.baseUrl,
    }
  )
}

function providerMatchesPreset(provider: ProviderConfigItem, preset: ProviderPreset): boolean {
  if (!PRESET_CAPABLE_RUNTIMES.has(provider.type)) return false
  const normUrl = normalizeBaseUrl(provider.baseUrl)
  const normName = String(provider.providerName || "").trim().toLowerCase()
  if (provider.type === "openai-compatible" && normName && preset.id.toLowerCase() === normName) {
    return true
  }
  if (!normUrl) return false
  if (normalizeBaseUrl(preset.baseUrl) === normUrl) return true
  for (const endpoint of Object.values(preset.runtimeEndpoints)) {
    if (endpoint && normalizeBaseUrl(endpoint.baseUrl) === normUrl) {
      return true
    }
  }
  try {
    const host = new URL(normUrl).hostname.replace(/^www\./, "")
    const presetHost = preset.domain.replace(/^www\./, "")
    if (host === presetHost) return true
  } catch {
    // 忽略非法 URL
  }
  return false
}

/** 判断某已配置模型源是否对应推荐预设（含 Codex / Claude Code / PI Agent 多运行时映射）。 */
export function matchPresetForProvider(provider: ProviderConfigItem): ProviderPreset | undefined {
  if (!PRESET_CAPABLE_RUNTIMES.has(provider.type)) return undefined
  return FEATURED_PROVIDER_PRESETS.find((preset) => providerMatchesPreset(provider, preset))
}

export function findProvidersForPreset(
  preset: ProviderPreset,
  providers: ProviderConfigItem[]
): ProviderConfigItem[] {
  return providers.filter((p) => providerMatchesPreset(p, preset))
}

/**
 * 为预设生成不冲突的显示名称：
 * - 单选沿用预设名（若该预设名已被占用且传入运行时，则回退加运行时后缀或序号）；
 * - 多选时固定附加「 · 运行时」后缀（如 `TokenZ · Claude Code`），防重名。
 */
export function nextPresetDisplayName(
  preset: ProviderPreset,
  providers: ProviderConfigItem[],
  options?: {
    runtime?: PresetRuntimeKind
    withRuntimeSuffix?: boolean
    reservedNames?: Iterable<string>
  }
): string {
  const existingNames = new Set(providers.map((p) => p.displayName.trim().toLowerCase()))
  if (options?.reservedNames) {
    for (const name of options.reservedNames) {
      if (name.trim()) existingNames.add(name.trim().toLowerCase())
    }
  }

  const runtimeLabel = options?.runtime
    ? getPresetRuntimeMeta(options.runtime).shortLabel
    : ""
  const baseName =
    options?.withRuntimeSuffix && runtimeLabel
      ? `${preset.name} · ${runtimeLabel}`
      : preset.name

  if (!existingNames.has(baseName.toLowerCase())) {
    return baseName
  }

  if (!options?.withRuntimeSuffix && runtimeLabel) {
    const suffixed = `${preset.name} · ${runtimeLabel}`
    if (!existingNames.has(suffixed.toLowerCase())) {
      return suffixed
    }
  }

  let index = 2
  while (existingNames.has(`${baseName} (${index})`.toLowerCase())) {
    index += 1
  }
  return `${baseName} (${index})`
}

/** 归属匹配某 Provider 的扩展源（包含 `codex:gateway` 全局兜底规则，按 sourceId 去重）。 */
export function matchExtensionSourcesForProvider(
  provider: ProviderConfigItem,
  sources: ExtensionSource[]
): ExtensionSource[] {
  const seen = new Set<string>()
  const matched: ExtensionSource[] = []
  for (const src of sources) {
    const isDirect =
      src.providerId === provider.id ||
      src.sourceId === `${provider.type}:${provider.id}` ||
      (provider.type === "codex" && src.sourceId === "codex:gateway")
    if (!isDirect || seen.has(src.sourceId)) continue
    seen.add(src.sourceId)
    matched.push(src)
  }
  return matched
}
