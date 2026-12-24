export const MAX_URL_SCAN_CHARS = 8_000
export const MAX_COMPOSER_EXTRACTED_URLS = 5

export interface ComposerUrlItem {
  href: string
  displayLabel: string
}

export type TextWithUrlSegment =
  | { type: "text"; text: string }
  | { type: "url"; text: string; href: string }

const HTTP_URL_CANDIDATE_RE =
  /https?:\/\/[^\s<>"'`\u3000，。；：！？、（）【】《》「」『』“”’]+/gi
const TRAILING_PUNCT_RE = /[.,;:!?\]}>"']+$/

function countChar(str: string, target: string): number {
  let count = 0
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] === target) count += 1
  }
  return count
}

function trimTrailingUrlPunctuation(raw: string): string {
  let current = raw
  while (current.length > 0) {
    const trimmed = current.replace(TRAILING_PUNCT_RE, "")
    if (trimmed !== current) {
      current = trimmed
      continue
    }
    if (current.endsWith(")") && countChar(current, ")") > countChar(current, "(")) {
      current = current.slice(0, -1)
      continue
    }
    break
  }
  return current
}

function parseSafeHttpUrl(raw: string): { cleaned: string; parsed: URL } | null {
  const cleaned = trimTrailingUrlPunctuation(raw)
  if (!cleaned) return null
  try {
    const parsed = new URL(cleaned)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
    if (!parsed.hostname) return null
    return { cleaned, parsed }
  } catch {
    return null
  }
}

function formatUrlDisplayLabel(parsed: URL): string {
  const suffix =
    parsed.pathname === "/" && !parsed.search && !parsed.hash
      ? ""
      : `${parsed.pathname}${parsed.search}${parsed.hash}`
  return `${parsed.host}${suffix}`
}

/**
 * 从输入草稿中提取安全、去重且截断到上限的 http/https 网址列表：
 * - 超过 MAX_URL_SCAN_CHARS 只扫描前缀，避免大段粘贴引发主线程正则卡顿；
 * - 严格通过 URL 解析放行 http/https，并限制最多展示 5 条。
 */
export function extractComposerUrls(
  text: string,
  options?: { maxItems?: number; maxScanChars?: number }
): ComposerUrlItem[] {
  if (!text) return []
  const maxItems = Math.max(1, options?.maxItems ?? MAX_COMPOSER_EXTRACTED_URLS)
  const maxScanChars = Math.max(256, options?.maxScanChars ?? MAX_URL_SCAN_CHARS)
  const slice = text.length > maxScanChars ? text.slice(0, maxScanChars) : text
  if (!slice.includes("://")) return []

  const results: ComposerUrlItem[] = []
  const seen = new Set<string>()
  HTTP_URL_CANDIDATE_RE.lastIndex = 0

  let match: RegExpExecArray | null
  while ((match = HTTP_URL_CANDIDATE_RE.exec(slice)) !== null) {
    const valid = parseSafeHttpUrl(match[0])
    if (!valid) continue
    if (seen.has(valid.parsed.href)) continue
    seen.add(valid.parsed.href)
    results.push({
      href: valid.parsed.href,
      displayLabel: formatUrlDisplayLabel(valid.parsed),
    })
    if (results.length >= maxItems) break
  }

  return results
}

/**
 * 将纯文本片段切分为普通文本与安全 http/https 外链段落，供消息气泡内联高亮渲染；
 * 超长文本超出扫描预算后保留完整尾部原文，不丢内容。
 */
export function splitTextWithHttpUrls(
  text: string,
  maxScanChars = MAX_URL_SCAN_CHARS
): TextWithUrlSegment[] {
  if (!text) return []
  if (!text.includes("://")) return [{ type: "text", text }]

  const scanLimit = Math.min(text.length, Math.max(256, maxScanChars))
  const scanSlice = text.slice(0, scanLimit)
  const segments: TextWithUrlSegment[] = []
  let lastIndex = 0
  HTTP_URL_CANDIDATE_RE.lastIndex = 0

  let match: RegExpExecArray | null
  while ((match = HTTP_URL_CANDIDATE_RE.exec(scanSlice)) !== null) {
    const valid = parseSafeHttpUrl(match[0])
    if (!valid) continue

    const start = match.index
    const end = start + valid.cleaned.length
    if (start > lastIndex) {
      segments.push({ type: "text", text: text.slice(lastIndex, start) })
    }
    segments.push({
      type: "url",
      text: valid.cleaned,
      href: valid.parsed.href,
    })
    lastIndex = end
    HTTP_URL_CANDIDATE_RE.lastIndex = end
  }

  if (lastIndex < text.length) {
    segments.push({ type: "text", text: text.slice(lastIndex) })
  }

  return segments.length > 0 ? segments : [{ type: "text", text }]
}
