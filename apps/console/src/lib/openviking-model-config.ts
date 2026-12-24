export interface ModelSettings {
  provider: string
  model: string
  apiBase: string
  hasApiKey: boolean
  apiKeyMasked?: string
  temperature?: number
  thinking?: boolean
  dimension?: number
}
export interface Preset {
  providerId: string
  name: string
  baseUrl: string
  defaultModel?: string
  models: string[]
  hasApiKey: boolean
}
interface Models {
  vlm: ModelSettings
  embedding: ModelSettings
  rawText?: string | null
}
export interface ModelConfig {
  accessMode:
    "disabled" | "unavailable" | "unsupported" | "readonly" | "writable"
  version: string | null
  healthy: boolean
  revision: string | null
  pendingRestart: boolean
  connectionSource: string
  credentialSource: string
  readonlyReason: string | null
  providers: Preset[]
  file: Models | null
  runtime: Models | null
}
export function draft(m?: ModelSettings) {
  return {
    model: m?.model ?? "",
    provider: m?.provider ?? "",
    apiBase: m?.apiBase ?? "",
    dimension: String(m?.dimension ?? ""),
    temperature: String(m?.temperature ?? ""),
    thinking: m?.thinking ?? false,
    providerId: "",
    apiKey: "",
  }
}
export type Draft = ReturnType<typeof draft>
export function applyPreset(d: Draft, p?: Preset): Draft {
  if (!p) return { ...d, providerId: "", apiKey: "" }
  return {
    ...d,
    providerId: p.hasApiKey ? p.providerId : "",
    apiKey: "",
    provider: "openai",
    apiBase: p.baseUrl,
    model: p.defaultModel || p.models[0] || d.model,
  }
}
export function errors(d: Draft, dense: boolean) {
  const base = d.apiBase.trim()
  let invalid = false
  if (base) {
    try {
      const url = new URL(base)
      invalid =
        !/^https?:$/.test(url.protocol) ||
        !!url.username ||
        !!url.password ||
        /[?#]/.test(base) ||
        base.length > 1024
    } catch {
      invalid = true
    }
  }
  const n = Number(d.dimension)
  const temp = Number(d.temperature)
  return {
    model: !d.model.trim() || d.model.trim().length > 256,
    provider: !d.provider,
    apiBase: invalid,
    apiKey:
      /[*•…]|^\[?redacted\]?$/i.test(d.apiKey.trim()) ||
      d.apiKey.trim().length > 8192,
    dimension: dense && (!Number.isInteger(n) || n < 1 || n > 65536),
    temperature: !dense && (!Number.isFinite(temp) || temp < 0 || temp > 2),
  }
}
// 仅发送变化字段，服务端的脱敏摘要永远不进入密钥输入框或写请求。
export function changes(
  m: ModelSettings | undefined,
  d: Draft,
  dense: boolean
) {
  const old = draft(m)
  const fields = {
    ...(old.provider !== d.provider && { provider: d.provider }),
    ...(old.model !== d.model.trim() && { model: d.model.trim() }),
    ...(old.apiBase.replace(/\/+$/, "") !==
      d.apiBase.trim().replace(/\/+$/, "") && { apiBase: d.apiBase.trim() }),
    ...(dense &&
      d.dimension !== "" &&
      Number(d.dimension) !== m?.dimension && {
        dimension: Number(d.dimension),
      }),
  }
  const extra = {
    ...(!dense &&
      d.temperature !== "" &&
      Number(d.temperature) !== m?.temperature && {
        temperature: Number(d.temperature),
      }),
    ...(!dense && old.thinking !== d.thinking && { thinking: d.thinking }),
  }
  const key = d.providerId
    ? { apiKeyMode: "provider", providerId: d.providerId }
    : d.apiKey.trim()
      ? { apiKeyMode: "manual", apiKey: d.apiKey.trim() }
      : { apiKeyMode: "keep" }
  const risk = dense && Object.keys(fields).length > 0
  const changed =
    Object.keys(fields).length + Object.keys(extra).length > 0 ||
    key.apiKeyMode !== "keep"
  return {
    risk,
    patch: changed ? { ...fields, ...extra, ...key } : undefined,
    invalid: changed && Object.values(errors(d, dense)).some(Boolean),
  }
}

// 保存后服务可能立即离线。仅合并可展示字段，避免回显旧模型或缓存新密钥。
export function savedModel(
  m: ModelSettings,
  d: Draft,
  dense: boolean
): ModelSettings {
  const patch = changes(m, d, dense).patch
  if (!patch) return m
  return {
    ...m,
    model: d.model.trim(),
    provider: d.provider,
    apiBase: d.apiBase.trim(),
    ...(dense
      ? { dimension: Number(d.dimension) }
      : {
          thinking: d.thinking,
          temperature:
            d.temperature === "" ? m.temperature : Number(d.temperature),
        }),
    ...(patch.apiKeyMode === "keep"
      ? {}
      : { hasApiKey: true, apiKeyMasked: "****" }),
  }
}
