export function updateMessage(message?: string | null) {
  const text = message?.trim() ?? ""
  if (!text) return ""
  if (/ENOTFOUND|EAI_AGAIN/i.test(text)) return "无法解析更新源域名"
  if (/TIMEOUT|TIMEDOUT/i.test(text)) return "连接更新源超时"
  if (/CERT_|SSL_|TLS_/i.test(text)) return "更新源安全证书校验失败"
  if (/fetch failed|failed to fetch|TypeError|UND_ERR_|https?:\/\//i.test(text))
    return "无法连接更新源，请检查网络后重试"
  return text
}

// 只呈现域名，避免泄露自定义更新地址中的凭据和查询参数。
export function updateHost(source?: string) {
  try {
    return new URL(source ?? "").hostname
  } catch {
    return ""
  }
}
