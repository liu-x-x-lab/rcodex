export interface ExtractedTokenResult {
  token: string
  extracted: boolean
}

function stripWrappedQuotes(raw: string): string {
  const trimmed = raw.trim()
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

/**
 * 容错提取访问令牌：支持纯令牌、#token= 直登链接、GATEWAY_AUTH_TOKEN=.env 行及 Bearer 请求头。
 * 仅当剥离外壳后与原 .trim() 文本不同时标记 extracted = true。
 */
export function extractAccessToken(rawInput: string): ExtractedTokenResult {
  const originalTrimmed = String(rawInput ?? "").trim()
  if (!originalTrimmed) {
    return { token: "", extracted: false }
  }
  const text = stripWrappedQuotes(originalTrimmed)

  const hashMatch = text.match(/#(?:[^&]*&)?token=([^&\s]+)/i)
  if (hashMatch?.[1]) {
    let val = hashMatch[1]
    try {
      val = decodeURIComponent(val)
    } catch {
      // 保留原始片段值，避免非法百分号编码导致崩溃
    }
    const clean = val.trim()
    return { token: clean, extracted: clean !== originalTrimmed }
  }

  const envMatch = text.match(/^(?:export\s+)?GATEWAY_AUTH_TOKEN\s*=\s*(.+)$/im)
  if (envMatch?.[1]) {
    const withoutComment = envMatch[1].replace(/\s+#.*$/, "").trim()
    const clean = stripWrappedQuotes(withoutComment)
    return { token: clean, extracted: clean !== originalTrimmed }
  }

  const bearerMatch = text.match(/^(?:Authorization\s*:\s*)?Bearer\s+([^\s]+)$/i)
  if (bearerMatch?.[1]) {
    const clean = bearerMatch[1].trim()
    return { token: clean, extracted: clean !== originalTrimmed }
  }

  return { token: text, extracted: text !== originalTrimmed }
}

/** 从地址栏 hash 提取 #token=...（兼容 #token=xxx 与 #foo=bar&token=xxx）。 */
export function parseBootHashToken(hash: string): string {
  const trimmed = String(hash ?? "").trim()
  if (!trimmed.startsWith("#")) return ""
  const match = trimmed.match(/^#(?:[^&]*&)?token=([^&#\s]+)/i)
  if (!match?.[1]) return ""
  try {
    return decodeURIComponent(match[1]).trim()
  } catch {
    return match[1].trim()
  }
}

/**
 * 启动时同步捕获地址栏 #token= 并立即用 replaceState 抹除 hash（保留 Relay /gw-xxxx/console 路径前缀）。
 */
export function consumeBootHashToken(): string {
  if (typeof window === "undefined" || !window.location) return ""
  const token = parseBootHashToken(window.location.hash)
  if (!token) return ""
  try {
    const nextUrl = `${window.location.pathname}${window.location.search}`
    window.history.replaceState(null, "", nextUrl)
  } catch {
    // 忽略特殊嵌入式容器下的 history 限制
  }
  return token
}
