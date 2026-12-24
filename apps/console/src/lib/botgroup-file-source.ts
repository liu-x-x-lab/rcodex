import {
  gatewayApi,
  GatewayApiError,
  getConsoleAuthRevision,
  getGatewayBasePrefix,
  getStoredToken,
  requestBlob,
  requestJson,
  requestText,
  type OwnedBotGroupFile,
  type ResolvedBotGroupFile,
} from "./gateway-api.ts"
import { botGroupFileRoute, supportsSystemFileType, type BotGroupFileLocator, type DesktopFileTarget } from "./desktop-file-actions.ts"
import { blobToBase64, triggerBrowserBlobDownload, type FileActionSource, type FileViewerSource } from "./file-viewer-source.ts"
import { getActiveRemoteNode } from "./remote-node-selection.ts"
import { isDirectLocalGateway, setLocalAppOpenEnabled } from "./local-app-open-state.ts"

export class LocalAppUnavailableError extends Error {}

export function canOpenGroupFileLocally(source: FileActionSource) {
  return Boolean(source.groupId && source.resolveDesktopTarget && supportsSystemFileType(source.fileName)
    && isDirectLocalGateway())
}

export async function openGroupFileLocally(source: FileActionSource) {
  return openResolvedGroupFile(source, "default", () => true)
}

async function openResolvedGroupFile(source: FileActionSource, action: "default" | "browser", current: () => boolean) {
  if (!canOpenGroupFileLocally(source)) throw new Error("当前无法使用本机应用打开文件")
  const scope = readScope()
  const target = await source.resolveDesktopTarget!()
  assertScope(scope)
  if (target.kind !== "botgroup" || target.groupId !== source.groupId || !supportsSystemFileType(target.fileName)) {
    throw new Error("当前无法使用本机应用打开文件")
  }
  if (!current() || (action === "browser" && !/\.html?$/i.test(target.fileName))) throw new Error()
  // 仅提交已解析的群作用域或票据，不把桌面路径提示传给 Gateway。
  const locator = "fileToken" in target.file ? { fileToken: target.file.fileToken }
    : { scope: target.file.scope, path: target.file.path }
  return submitLocalOpen(scope, action, target.groupId, locator, current)
}

export type BrowserSource =
  | { kind: "viewerSource"; source: FileActionSource }
  | { kind: "attachment"; groupId: string; attachment: { id: string; originalName: string } }

export async function openGroupHtmlInBrowser(source: BrowserSource, current: () => boolean) {
  const scope = readScope()
  if (!isDirectLocalGateway() || !current()) throw new LocalAppUnavailableError()
  if (source.kind === "attachment") {
    if (!source.groupId || !source.attachment.id || !/\.html?$/i.test(source.attachment.originalName)) throw new Error()
    return submitLocalOpen(scope, "browser", source.groupId, { attachmentId: source.attachment.id }, current)
  }
  if (!/\.html?$/i.test(source.source.fileName)) throw new Error()
  return openResolvedGroupFile(source.source, "browser", current)
}

async function submitLocalOpen(
  scope: FileScope, action: "default" | "browser", groupId: string,
  locator: BotGroupFileLocator | { attachmentId: string }, current: () => boolean,
) {
  try {
    const result = await requestJson<{ ok: boolean }>("/files/open-local", {
      method: "POST", body: JSON.stringify({ action, groupId, ...locator }),
      signal: scope.node.signal, redirect: "error", timeoutMs: 30_000,
    })
    if (!result?.ok) throw new Error("无法在本机打开文件")
  } catch (error) {
    if (!current()) throw error
    if (error instanceof GatewayApiError && error.code === "local_app_open_disabled") {
      assertScope(scope)
      setLocalAppOpenEnabled(false)
      throw new LocalAppUnavailableError("本机未开启应用打开权限")
    }
    if (error instanceof GatewayApiError && error.code === "local_app_open_direct_loopback_required") {
      assertScope(scope)
      setLocalAppOpenEnabled(false, true)
      throw new LocalAppUnavailableError("请直接连接本机网关")
    }
    throw error
  }
}

const RESOLVE_TTL_MS = 60_000
const MAX_CACHED_RESOLVES = 128
const MAX_PENDING_RESOLVES = 32

function readScope() {
  return {
    gateway: `${window.location.origin}${getGatewayBasePrefix()}`,
    node: getActiveRemoteNode(),
    authRevision: getConsoleAuthRevision(),
    token: getStoredToken(),
  }
}

type FileScope = ReturnType<typeof readScope>
type ResolveEntry = { file: ResolvedBotGroupFile; until: number }
let cacheScope: FileScope | undefined
const resolved = new Map<string, ResolveEntry>()
const pending = new Map<string, Promise<ResolvedBotGroupFile>>()

function sameScope(prev: FileScope, next: FileScope): boolean {
  return prev.gateway === next.gateway && prev.node === next.node &&
    prev.authRevision === next.authRevision && prev.token === next.token
}

function assertScope(scope: FileScope): void {
  if (!sameScope(scope, readScope())) throw new DOMException("File access scope changed", "AbortError")
}

// 授权确认可能跨越登录、节点或网关切换，不能把旧目录提交到新的目标。
export function captureGroupFileScope() {
  const scope = readScope()
  return () => sameScope(scope, readScope())
}

export function invalidateBotGroupFile(groupId: string, href: string) {
  const key = JSON.stringify([groupId, href])
  resolved.delete(key)
  pending.delete(key)
}

async function resolveFile(groupId: string, href: string, scope: FileScope): Promise<ResolvedBotGroupFile> {
  if (!cacheScope || !sameScope(cacheScope, scope)) {
    cacheScope = scope
    resolved.clear()
    pending.clear()
  }
  const key = JSON.stringify([groupId, href])
  const cached = resolved.get(key)
  if (cached) {
    resolved.delete(key)
    if (cached.until > Date.now()) {
      resolved.set(key, cached)
      return cached.file
    }
  }
  const inFlight = pending.get(key)
  if (inFlight) return inFlight
  if (pending.size >= MAX_PENDING_RESOLVES) throw new Error("文件请求较多，请稍后重试")

  // 合并同一文件的动作请求；失败和已过期票据均不能进入缓存。
  const request = gatewayApi.resolveBotGroupFileLink(groupId, href).then(({ file }) => {
    assertScope(scope)
    // 已失效的在途解析即使迟到也不能覆盖新票据。
    if (pending.get(key) !== request) throw new DOMException("File request superseded", "AbortError")
    if (!file) throw new Error("未定位到群内对应文件")
    const now = Date.now()
    const until = Math.min(now + RESOLVE_TTL_MS, file.accessMode === "referenced-readonly" ? Date.parse(file.expiresAt) : Infinity)
    if (until > now) {
      resolved.set(key, { file, until })
      if (resolved.size > MAX_CACHED_RESOLVES) resolved.delete(resolved.keys().next().value!)
    }
    return file
  }).finally(() => {
    if (pending.get(key) === request) pending.delete(key)
  })
  pending.set(key, request)
  return request
}

type LocateGroupFile = (groupId: string, file: OwnedBotGroupFile) => void

function makeResolvedSource(
  groupId: string,
  file: ResolvedBotGroupFile,
  displayPath: string,
  scope: FileScope,
  onLocate?: LocateGroupFile,
  link?: { href: string; absolutePathHint?: string },
): FileViewerSource {
  const referenced = file.accessMode === "referenced-readonly"
  const locator: BotGroupFileLocator = referenced
    ? { fileToken: file.fileToken }
    : { scope: file.scope, path: file.relativePath }
  const downloadPath = botGroupFileRoute(groupId, "download", locator)
  const fileName = file.displayName
  const source: FileViewerSource = {
    groupId,
    sourceKey: JSON.stringify(["botgroup", groupId, referenced ? "reference" : file.scope, referenced ? link?.href : file.relativePath]),
    fileName,
    displayPath,
    sizeBytes: file.size,
    // 通用插件工作区 RPC 没有群目录上下文，不能用文件名回写到活跃工作区。
    allowWorkspaceWriteback: false,
    onLocateInSheet: !referenced && onLocate ? () => {
      if (sameScope(scope, readScope())) onLocate(groupId, file)
    } : undefined,
    resolveDesktopTarget: (): DesktopFileTarget => {
      assertScope(scope)
      return {
        kind: "botgroup",
        groupId,
        file: locator,
        fileName,
        revisionKey: referenced ? file.modifiedAt : file.etag || file.modifiedAt,
        localHintPath: referenced ? undefined : link?.absolutePathHint,
      }
    },
    readContent: async (format, signal) => {
      assertScope(scope)
      const content = format === "text"
        ? await requestText(botGroupFileRoute(groupId, "content", locator), signal)
        : await blobToBase64(await requestBlob(downloadPath, "*/*", signal, 120_000))
      assertScope(scope)
      return content
    },
    downloadOriginal: async () => {
      assertScope(scope)
      const blob = await requestBlob(downloadPath, "*/*", undefined, 120_000)
      assertScope(scope)
      triggerBrowserBlobDownload(blob, fileName)
    },
  }

  if (referenced) {
    source.accessMode = file.accessMode
    if (file.canArchiveToDeliverables) {
      source.archiveToDeliverables = async () => {
        assertScope(scope)
        // 使用当前预览的票据，避免过期重解后误归档已被替换的文件。
        const result = await requestJson<{ file: OwnedBotGroupFile }>(
          `/botgroups/${encodeURIComponent(groupId)}/files/archive-referenced`,
          { method: "POST", body: JSON.stringify({ fileToken: file.fileToken }), timeoutMs: 120_000 },
        )
        assertScope(scope)
        if (result.file?.scope !== "deliverables" || !result.file.relativePath || result.file.readonly !== false) {
          throw new Error("未找到已复制的交付文件")
        }
        return makeResolvedSource(groupId, result.file, result.file.relativePath, scope, onLocate)
      }
    }
  }
  return source
}

export type BotGroupFileLink = FileActionSource & {
  href: string
  groupId: string
  resolve: () => Promise<{ file: ResolvedBotGroupFile; source: FileViewerSource }>
}

export function createBotGroupFileLink(groupId: string, href: string, label: string, onLocate?: LocateGroupFile): BotGroupFileLink {
  const cleanPath = href.replace(/^file:\/\//i, "").replace(/#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?$/i, "").replace(/:\d+(?::\d+)?(?:-\d+)?$/, "")
  const baseName = cleanPath.split(/[/\\]/).pop() || label || href
  let fileName = baseName
  try { fileName = decodeURIComponent(baseName) } catch { /* 非 URL 编码的文件名原样展示。 */ }
  // 消息里的绝对路径仅作提示，Desktop 仍须用 Gateway 的文件指纹核验。
  let absolutePathHint: string | undefined
  try {
    const path = decodeURIComponent(cleanPath).replace(/^\/(?=[a-z]:[/\\])/i, "")
    if (/^(?:\/(?!\/)|[a-z]:[/\\])/i.test(path)) absolutePathHint = path
  } catch { /* 不可靠的路径提示不影响下载打开。 */ }

  const resolve = async () => {
    const scope = readScope()
    const file = await resolveFile(groupId, href, scope)
    assertScope(scope)
    return {
      file,
      source: makeResolvedSource(groupId, file, file.readonly ? fileName : file.relativePath, scope, onLocate, { href, absolutePathHint }),
    }
  }

  return {
    groupId,
    href,
    fileName,
    displayPath: cleanPath || label,
    resolve,
    resolveDesktopTarget: async () => (await resolve()).source.resolveDesktopTarget!(),
    downloadOriginal: async () => (await resolve()).source.downloadOriginal(),
  }
}
