import { canOpenGroupFileLocally, LocalAppUnavailableError, openGroupFileLocally } from "./botgroup-file-source.ts"
import { GatewayApiError } from "./gateway-api.ts"
import { ensureLocalAppOpenState, localAppScope } from "./local-app-open-state.ts"
import type { FileActionSource } from "./file-viewer-source.ts"
import { accessibleViewers } from "./file-viewer-access.ts"
import { resolvePreferredFileAction, type MatchedFileViewer } from "./file-viewer-matcher.ts"
import type { FileViewerSource } from "./file-viewer-source.ts"
import { isHtmlFileName } from "./html-artifact-links.ts"

export function resolveGroupFileAction(source: FileViewerSource, matches: MatchedFileViewer[],
  text: boolean, systemAvailable: boolean) {
  const html = text && isHtmlFileName(source.fileName)
  const allowed = accessibleViewers(matches, source.accessMode)
  const candidates = html ? allowed.filter(match => match.viewer.effectiveMode === "offline") : allowed
  const preferred = resolvePreferredFileAction(source.fileName, candidates, systemAvailable)
  return !preferred && html ? { kind: "html" } as const : preferred
}

export function resolveGroupFileFallbackAction(file: { readonly?: boolean; previewKind: string },
  desktop: boolean, local: boolean) {
  if (file.readonly && file.previewKind === "text") return "source"
  if (!file.readonly && file.previewKind !== "binary") return "locate"
  return desktop ? "desktop" : local ? "local" : "download"
}

export function shouldFallbackToDownloadAfterLocalOpenError(error: unknown) {
  return error instanceof LocalAppUnavailableError || (error instanceof GatewayApiError && [
    "local_app_open_dangerous_type", "local_app_open_unsupported_platform", "botgroup_file_copy_too_large",
  ].includes(error.code))
}

// 仅全局禁用由 openGroupFileLocally 更新缓存，单个文件受限不影响后续文件。
export async function tryLocalFileOpen(source: FileActionSource, current: () => boolean) {
  if (!canOpenGroupFileLocally(source)) return false
  const sameScope = localAppScope()
  const enabled = await ensureLocalAppOpenState()
  if (!current() || !sameScope()) throw new DOMException("File access scope changed", "AbortError")
  if (!enabled) return false
  try {
    await openGroupFileLocally(source)
    return true
  } catch (error) {
    if (!shouldFallbackToDownloadAfterLocalOpenError(error)) throw error
    if (!current() || !sameScope()) throw new DOMException("File access scope changed", "AbortError")
    return false
  }
}
