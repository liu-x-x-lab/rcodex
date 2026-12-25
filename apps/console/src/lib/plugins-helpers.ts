export type PluginCapabilityId =
  | "workspace:read"
  | "workspace:write"
  | "session:read"
  | "session:write"
  | "botgroup:read"
  | "botgroup:write"
  | "agent:read"
  | "agent:invoke"
  | "storage:plugin"
  | "network:egress"
  | "network:private"
  | "telemetry:read"
  | "ui:notify"
  | "hooks:execute"

export const PLUGIN_CAPABILITY_LABELS: Record<
  PluginCapabilityId,
  { label: string; highRisk: boolean }
> = {
  "workspace:read": { label: "读取工作区文件", highRisk: false },
  "workspace:write": { label: "写入工作区文件", highRisk: true },
  "session:read": { label: "读取会话记录", highRisk: false },
  "session:write": { label: "发送会话消息", highRisk: true },
  "botgroup:read": { label: "读取协作群消息", highRisk: false },
  "botgroup:write": { label: "向协作群发消息或克隆建群", highRisk: true },
  "agent:read": { label: "读取智能体与模型列表", highRisk: false },
  "agent:invoke": { label: "调用已配模型推理", highRisk: true },
  "storage:plugin": { label: "读写插件独立存储", highRisk: false },
  "network:egress": { label: "访问指定外部域名", highRisk: true },
  "network:private": { label: "访问局域网或内网地址", highRisk: true },
  "telemetry:read": { label: "读取实时用量与配额遥测", highRisk: false },
  "ui:notify": { label: "弹出通知与确认框", highRisk: false },
  "hooks:execute": { label: "后台响应事件钩子", highRisk: true },
}

export function formatPluginCapabilityLabel(cap: string, allowlist?: string[]): string {
  if (cap === "network:egress" && allowlist && allowlist.length > 0) {
    return `访问外部域名（${allowlist.join("、")}）`
  }
  return (PLUGIN_CAPABILITY_LABELS as Record<string, { label: string } | undefined>)[cap]?.label ?? cap
}

export function isHighRiskPluginCapability(cap: string): boolean {
  return (
    (PLUGIN_CAPABILITY_LABELS as Record<string, { highRisk: boolean } | undefined>)[cap]?.highRisk ===
    true
  )
}

/** 将中文或任意插件名称转为合法的插件目录 ID（^[a-z0-9][a-z0-9-]{1,47}$） */
export function slugifyPluginId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 48)
  return cleaned.replace(/-+$/, "")
}

export type BridgeErrorCode =
  | "PERMISSION_DENIED"
  | "RATE_LIMITED"
  | "INVALID_PARAMS"
  | "NOT_FOUND"
  | "PAYLOAD_TOO_LARGE"
  | "NETWORK_BLOCKED"
  | "TIMEOUT"
  | "PLUGIN_DISABLED"
  | "INTERNAL_ERROR"

const VALID_BRIDGE_ERROR_CODES = new Set<string>([
  "PERMISSION_DENIED",
  "RATE_LIMITED",
  "INVALID_PARAMS",
  "NOT_FOUND",
  "PAYLOAD_TOO_LARGE",
  "NETWORK_BLOCKED",
  "TIMEOUT",
  "PLUGIN_DISABLED",
  "INTERNAL_ERROR",
])

/** 识别并透传本地 Host Bridge 抛出的结构化错误对象 { code, message, retryAfterMs? }。 */
export function parseBridgeErrorObject(err: unknown): {
  code: BridgeErrorCode
  message: string
  retryAfterMs?: number
} | null {
  if (!err || typeof err !== "object" || !("code" in err)) return null
  const rec = err as { code?: unknown; message?: unknown; retryAfterMs?: unknown }
  if (typeof rec.code !== "string" || !VALID_BRIDGE_ERROR_CODES.has(rec.code)) return null
  return {
    code: rec.code as BridgeErrorCode,
    message: typeof rec.message === "string" && rec.message ? rec.message : "Plugin RPC error",
    ...(typeof rec.retryAfterMs === "number" ? { retryAfterMs: rec.retryAfterMs } : {}),
  }
}

export const PLUGIN_ID_PATTERN = /^(?:[a-z0-9][a-z0-9-]{1,31}\.)?[a-z0-9][a-z0-9-]{1,47}$/

const IPV4_DOTTED_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
const LAN_HOST_SUFFIX_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:local|lan|internal)$/i

function parseIpv4Octets(hostname: string): [number, number, number, number] | null {
  const m = IPV4_DOTTED_RE.exec(hostname)
  if (!m) return null
  const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  return [parts[0]!, parts[1]!, parts[2]!, parts[3]!]
}

/** 校验 hostname 是否属于本机、RFC1918 私网或局域网后缀（排除 169.254.0.0/16 云元数据与公网域名）。 */
export function isPrivateOrLanHostname(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "")
  if (!host) return false
  if (host === "localhost" || host === "::1" || host === "0:0:0:0:0:0:0:1") {
    return true
  }
  const octets = parseIpv4Octets(host)
  if (octets) {
    const [a, b] = octets
    if (a === 127) return true
    if (a === 10) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    return false
  }
  return LAN_HOST_SUFFIX_RE.test(host)
}

/** 校验插件 Git 仓库地址：永久拦截 file://、ext:: 与 '-' 开头；http:// 仅放行局域网/内网地址。 */
export function validatePluginGitUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return "请输入 Git 仓库地址"
  if (trimmed.startsWith("-")) {
    return "不支持以连字符开头的仓库地址"
  }
  if (/^(?:file:\/\/|ext::)/i.test(trimmed)) {
    return "不支持 file:// 或 ext:: 协议地址"
  }
  if (/^(?:https:\/\/|ssh:\/\/|git@)/i.test(trimmed)) {
    if (/^https:\/\//i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed)
        if (!parsed.hostname) return "请输入合法的 Git 仓库地址"
      } catch {
        return "请输入合法的 Git 仓库地址"
      }
    }
    return ""
  }
  if (/^http:\/\//i.test(trimmed)) {
    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch {
      return "请输入合法的 Git 仓库地址"
    }
    if (!parsed.hostname) return "请输入合法的 Git 仓库地址"
    if (isPrivateOrLanHostname(parsed.hostname)) {
      return ""
    }
    return "公网仓库请使用 https://；局域网/内网自建仓库支持 http://"
  }
  return "仅支持 https://、ssh://、git@ 或局域网 http:// 地址"
}

/** 判断输入是否为合法的局域网/内网 http:// Git 仓库地址（用于展示非阻断安全提示）。 */
export function isLanHttpGitUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!/^http:\/\//i.test(trimmed)) return false
  return validatePluginGitUrl(trimmed) === ""
}
