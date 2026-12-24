export type ProxyInput = {
  mode: "manual" | "off" | "env"
  httpProxy: string
  httpsProxy: string
  allProxy: string
  username: string
  password?: string
  clearAuth: boolean
  noProxy: string[]
  bypassPrivateNetworks: boolean
  proxyRelayWs: boolean
}
export type ProxySnapshot = Omit<
  ProxyInput,
  "password" | "username" | "clearAuth"
> & {
  auth: { username: string; hasPassword: boolean }
  effectiveSource: string
  envPreview: {
    httpProxyMasked: string | null
    httpsProxyMasked: string | null
    allProxyMasked: string | null
  }
  activeLongLivedRuntimes: string[]
}
export type ProxyResult = {
  ok: boolean
  statusCode: number | null
  latencyMs: number
  proxyProtocol: string | null
  message: string
  hint: string | null
}

export function validAddress(value: string, target = false) {
  if (!value) return true
  try {
    const u = new URL(value)
    return (
      (target ? /^https?:\/\//i : /^(https?|socks5h?):\/\//i).test(value) &&
      !!u.hostname &&
      !u.username &&
      !u.password &&
      !/\s/.test(value) &&
      u.port !== "0" &&
      (target || (!u.search && !u.hash && (!u.pathname || u.pathname === "/")))
    )
  } catch {
    return false
  }
}
export function proxyDraft(s: ProxySnapshot) {
  return {
    mode: s.mode,
    httpProxy: s.httpProxy,
    httpsProxy: s.httpsProxy,
    allProxy: s.allProxy,
    override: "",
    username: s.auth.username,
    password: "",
    clearAuth: false,
    noProxy: s.noProxy.join(", "),
    bypassPrivateNetworks: s.bypassPrivateNetworks,
    proxyRelayWs: s.proxyRelayWs,
  }
}
export function proxyPayload(d: ReturnType<typeof proxyDraft>): ProxyInput {
  const { override, password, noProxy, ...rest } = d
  return {
    ...rest,
    allProxy: override || d.allProxy,
    noProxy: noProxy
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean),
    ...(password && !d.clearAuth ? { password } : {}),
  }
}
