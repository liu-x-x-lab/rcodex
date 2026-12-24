import { requestJson, type TaskBot } from "./gateway-api.ts"
import type {
  OrgBlueprint,
  RoleTemplate,
  SanitizationFinding,
  TemplateCategory,
  ApplyOrgBlueprintResult,
} from "./template-library-helpers.ts"

export type Kind = "org_blueprint" | "role_template"
export type Status = "approved" | "pending" | "rejected" | "unlisted"
export interface Asset {
  id: string
  kind: Kind
  title: string
  summary: string
  category: TemplateCategory
  tags: string[]
  version: number
  schemaVersion: number
  installCount: number
  updatedAt: string
  authorName: string
  reviewStatus: Status
  reviewReason?: string
  sourceLocalId?: string
}
export type Detail = Asset & {
  payload: RoleTemplate | OrgBlueprint
  localId: string
  alreadyImported: boolean
}
export type Mine = {
  items: Asset[]
  defaultAuthorPreview: string
  quota: { used: number; limit: number }
}
export type Page = {
  items: Asset[]
  total: number
  hasMore: boolean
  page: number
}
export type Scan = {
  payloadSha256: string
  canPublish: boolean
  findings: SanitizationFinding[]
  previewPayload: unknown
}
export type MarketRef = { id: string; version: number; onGone: () => void }
export type AuthorMode = "auto" | "anonymous" | "custom"
export function safeToPublish(scan?: Scan) {
  return (
    scan?.canPublish === true &&
    !!scan.payloadSha256 &&
    scan.previewPayload != null &&
    Array.isArray(scan.findings) &&
    scan.findings.every(
      (f) => f.severity === "warn" && f.ruleId !== "secret_token"
    )
  )
}
export function marketError(e: unknown) {
  const { status, code } = (e ?? {}) as { status?: number; code?: string }
  if (code === "market_quota_exceeded")
    return "已达公开模板上限，请先下架旧模板"
  if (code === "market_secret_detected")
    return "检测到疑似密钥，请清理后重新扫描"
  if (code === "market_rejected_unchanged")
    return "请根据驳回原因修改模板后重新提交"
  if (code === "market_integrity_mismatch")
    return "模板内容校验异常，请刷新后重试"
  if (code === "market_invalid_metadata")
    return "请检查署名和更新说明是否包含敏感信息"
  switch (status) {
    case 404:
      return "该模板已下架或不存在"
    case 422:
      return "该模板需要更新版本的 rCodex 网关，请升级后再聘用或保存"
    case 429:
      return "操作过于频繁，请稍后再试"
    case 409:
      return "模板已变更或已保存，请刷新后查看"
    case 403:
      return "没有权限执行此操作"
    case 400:
      return "请检查模板内容和填写信息"
    default:
      return "社区服务暂不可用，请稍后重试"
  }
}
const base = "/templates/market/"
const asset = (id: string) => "assets/" + encodeURIComponent(id)
function post<T>(path: string, body: object, signal?: AbortSignal) {
  return requestJson<T>(base + path, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    timeoutMs: 30000,
  })
}
async function apply<T>(ref: MarketRef, input: object) {
  try {
    return await post<T>(asset(ref.id) + "/apply", {
      ...input,
      version: ref.version,
    })
  } catch (e) {
    if ((e as { status?: number }).status === 404) ref.onGone()
    throw new Error(marketError(e), { cause: e })
  }
}
export const marketApi = {
  list: (query: URLSearchParams, signal: AbortSignal) =>
    requestJson<Page>(base + "assets?" + query, { signal }),
  mine: (signal: AbortSignal) => requestJson<Mine>(base + "mine", { signal }),
  detail: (id: string, signal: AbortSignal) =>
    requestJson<{ asset: Detail }>(base + asset(id), { signal }),
  scan: (kind: Kind, localId: string, signal: AbortSignal) =>
    post<Scan>("preflight", { kind, localId }, signal),
  publish: (
    kind: Kind,
    localId: string,
    authorMode: AuthorMode,
    name: string,
    changelog: string,
    payloadSha256: string
  ) =>
    post<{ asset: Asset }>("publish", {
      payloadSha256,
      kind,
      localId,
      authorMode,
      ...(authorMode === "custom" ? { authorName: name.trim() } : {}),
      changelog: changelog.trim(),
      confirmRedaction: true,
    }),
  withdraw: (id: string) => post(asset(id) + "/unpublish", {}),
  save: (item: Pick<Asset, "id" | "version">) =>
    post(asset(item.id) + "/import", { version: item.version }),
  team: (ref: MarketRef, input: object) =>
    apply<ApplyOrgBlueprintResult>(ref, input),
  role: (ref: MarketRef, input: object) =>
    apply<{ bot: TaskBot; missingSkills: string[] }>(ref, input),
}
