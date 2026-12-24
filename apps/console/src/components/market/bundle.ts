import { requestJson } from "../../lib/gateway-api.ts"
import type { Asset } from "../../lib/market-api.ts"
import type {
  PluginExecutionProfile,
  PluginView,
} from "../../lib/plugins-api.ts"
export type Kind = "skill" | "plugin"
export type Item = Omit<Asset, "kind"> & {
  kind: Kind
  preview: { riskCount: number; fileCount: number }
  moderationLocked?: boolean
}
export type Mine = { items: Item[]; defaultAuthorPreview: string }
export type Permissions = {
  executionProfile: PluginExecutionProfile
  capabilities: string[]
  egressDomains: string[]
  hasScriptHooks: boolean
  hasStdioMcp: boolean
  fingerprint: string
}
export type Report = {
  riskFlags: {
    file: string
    line: number
    level: string
    reason: string
    code: string
  }[]
  warnings: { file: string; line: number; redacted?: boolean }[]
}
export type Contents = {
  fileTree: { path: string; bytes: number; isText: boolean }[]
  bundleBytes: number
  bundleSha256: string
  permissions?: Permissions
  markdown?: string
  sanitizeReport: Report
}
export type Detail = Item & Contents & { payload: { id?: string } }
export type Scan = Contents & { canPublish: boolean }
export function call<T>(
  kind: Kind,
  path: string,
  body?: object,
  signal?: AbortSignal
) {
  return requestJson<T>("/" + kind + "s/market/relay/" + path, {
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    signal,
    timeoutMs: 30000,
  })
}
export function publishable(kind: Kind, s?: Scan) {
  return (
    s?.canPublish === true &&
    /^[a-f0-9]{64}$/.test(s.bundleSha256) &&
    !!s.fileTree?.length &&
    !!s.sanitizeReport?.warnings?.every((w) => w.redacted === true) &&
    Array.isArray(s.sanitizeReport.riskFlags) &&
    (kind === "skill" || !!s.permissions?.fingerprint)
  )
}
export function additions(p: Permissions, local: PluginView) {
  const origins = (local.networkEgressAllowlist ?? []).map((url) => {
    try {
      return new URL(url).origin
    } catch {
      return url
    }
  })
  return [
    ...p.capabilities.filter((c) => !local.declaredCapabilities?.includes(c)),
    ...p.egressDomains.filter((d) => !origins.includes(d)),
  ]
}
