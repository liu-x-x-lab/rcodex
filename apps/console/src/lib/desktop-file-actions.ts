import { getActiveRemoteNode, LOCAL_NODE_ID } from "./remote-node-selection.ts"
import type { BotGroupFileScope } from "./gateway-api.ts"

export type DesktopFileAction = "default" | "reveal"

type DesktopFileCapabilities = {
  canOpenWithSystemApp: boolean
  canRevealInFolder: boolean
  platform: string
}

export type BotGroupFileLocator = { fileToken: string } | { scope: BotGroupFileScope; path: string }

export type DesktopFileTarget = {
  fileName: string
  revisionKey?: string
} & (
  | { kind: "workspace"; workspacePath: string; path: string; localHintPath?: string }
  | { kind: "session"; sessionId: string; path: string; worktreePath?: string }
  | { kind: "botgroup"; groupId: string; file: BotGroupFileLocator; localHintPath?: string }
)

type DesktopFileOpenRequest = {
  action: DesktopFileAction
  downloadPath: string
  fileName: string
  localHintPath?: string
  readonly?: boolean
  revisionKey?: string
}

type DesktopFileBridge = {
  getCapabilities: () => Promise<DesktopFileCapabilities>
  openRemoteOrLocalFile: (request: DesktopFileOpenRequest) => Promise<{ ok: boolean; message?: string }>
}

const NO_FILE_CAPABILITIES = Object.freeze({
  canOpenWithSystemApp: false,
  canRevealInFolder: false,
  platform: "",
})
let capabilities: DesktopFileCapabilities = NO_FILE_CAPABILITIES
let probe: Promise<void> | undefined
const listeners = new Set<() => void>()

function getBridge(): DesktopFileBridge | undefined {
  if (typeof window === "undefined") return
  const bridge = (window as Window & { rcodexDesktopShell?: Partial<DesktopFileBridge> }).rcodexDesktopShell
  if (typeof bridge?.getCapabilities === "function" && typeof bridge.openRemoteOrLocalFile === "function") {
    return bridge as DesktopFileBridge
  }
}

export function initializeDesktopFileCapabilities(): Promise<void> {
  return probe ??= (async () => {
    try {
      const bridge = getBridge()
      if (!bridge) return
      capabilities = Object.freeze(await bridge.getCapabilities())
      listeners.forEach((listener) => listener())
    } catch {
      // Web 和不支持文件打开的旧版桌面壳统一保留内置打开方式。
    }
  })()
}

export function getDesktopFileCapabilities(): DesktopFileCapabilities {
  return capabilities
}

export function subscribeDesktopFileCapabilities(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function canOpenFileWithSystemApp(fileName: string): boolean {
  return capabilities.canOpenWithSystemApp && supportsSystemFileType(fileName)
}

export function supportsSystemFileType(fileName: string): boolean {
  // SVG 保留内置预览；HTML 可在本机直连 Gateway 时交给系统默认浏览器。
  return !/\.svgz?$/i.test(fileName)
}

export function botGroupFileRoute(groupId: string, action: "content" | "download", file: BotGroupFileLocator): string {
  return `/botgroups/${encodeURIComponent(groupId)}/files/${action}?${new URLSearchParams(file)}`
}

export function buildDesktopFileOpenRequest(
  action: DesktopFileAction,
  target: DesktopFileTarget,
  nodeId = LOCAL_NODE_ID,
): DesktopFileOpenRequest {
  let path: string
  const request: Pick<DesktopFileOpenRequest, "localHintPath" | "readonly" | "revisionKey"> = {}
  if (target.kind === "workspace") {
    path = `/workspace/files/download?${new URLSearchParams({ workspacePath: target.workspacePath, path: target.path })}`
    if (target.localHintPath && nodeId === LOCAL_NODE_ID) request.localHintPath = target.localHintPath
  } else if (target.kind === "session") {
    const query = new URLSearchParams({ path: target.path })
    if (target.worktreePath) query.set("worktreePath", target.worktreePath)
    path = `/sessions/${encodeURIComponent(target.sessionId)}/files/download?${query}`
  } else {
    path = botGroupFileRoute(target.groupId, "download", target.file)
    if ("fileToken" in target.file) request.readonly = true
    else if (target.localHintPath && nodeId === LOCAL_NODE_ID) request.localHintPath = target.localHintPath
  }
  if (target.revisionKey) request.revisionKey = target.revisionKey
  // IPC 只接收逻辑路径；活动 Gateway、Relay 前缀和鉴权由主进程处理。
  const prefix = nodeId === LOCAL_NODE_ID ? "" : `/nodes/${encodeURIComponent(nodeId)}/api`
  return { action, downloadPath: `${prefix}${path}`, fileName: target.fileName, ...request }
}

export async function openFileInDesktop(
  action: DesktopFileAction,
  resolveTarget: () => DesktopFileTarget | Promise<DesktopFileTarget>,
): Promise<void> {
  const bridge = getBridge()
  const supported = action === "default" ? capabilities.canOpenWithSystemApp : capabilities.canRevealInFolder
  if (!bridge || !supported) throw new Error("当前无法使用本机应用打开文件")
  const node = getActiveRemoteNode()
  const target = await resolveTarget()
  node.signal.throwIfAborted()
  const result = await bridge.openRemoteOrLocalFile(buildDesktopFileOpenRequest(action, target, node.id))
  if (!result.ok) throw new Error(result.message || "无法在本机打开文件")
}
