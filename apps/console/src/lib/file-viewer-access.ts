import { getNormalizedFileExtension, type MatchedFileViewer } from "./file-viewer-matcher.ts"
import type { FileViewerSource } from "./file-viewer-source.ts"

export function resolveViewerForFileAccess(
  match: MatchedFileViewer | null,
  accessMode: FileViewerSource["accessMode"],
): MatchedFileViewer | null {
  if (!match) return null
  const { viewer } = match
  const readonly = accessMode === "referenced-readonly"
  if (match.pluginId !== "drawio-viewer" || viewer.id !== "drawio") {
    if (readonly && viewer.effectiveMode !== "offline") return null
    return readonly && viewer.editable ? { ...match, viewer: { ...viewer, editable: false } } : match
  }
  if (readonly && viewer.effectiveMode !== "offline") {
    // 群外引用使用 Draw.io 的离线包，既不加载编辑器也不向外部引擎发送引用内容。
    return {
      ...match,
      viewer: {
        ...viewer,
        effectiveMode: "offline",
        embedProtocol: "rcodex-v1",
        embedUrl: undefined,
        effectiveOrigin: undefined,
        configError: undefined,
        editable: false,
      },
    }
  }
  const editable = viewer.effectiveMode !== "offline" && viewer.embedProtocol === "drawio-embed-json" &&
    Boolean(viewer.embedUrl) && !viewer.configError
  return Boolean(viewer.editable) === editable ? match : { ...match, viewer: { ...viewer, editable } }
}

export function canWriteViewerFile(source: FileViewerSource, match: MatchedFileViewer | null): boolean {
  if (source.accessMode === "referenced-readonly" || source.allowWorkspaceWriteback === false || !match?.viewer.editable) return false
  if (match.viewer.embedProtocol === "drawio-embed-json" && getNormalizedFileExtension(source.fileName) === ".drawio.svg") return false
  return Boolean(match.plugin.approvedCapabilities?.includes("workspace:write") ||
    match.plugin.declaredCapabilities?.includes("workspace:write"))
}

// 先按访问权限降级或排除插件，再选择默认项，避免联网插件遮挡可用的离线插件。
export function accessibleViewers(matches: MatchedFileViewer[], accessMode: FileViewerSource["accessMode"]) {
  return matches.map(match => resolveViewerForFileAccess(match, accessMode)).filter(match => match !== null)
}
