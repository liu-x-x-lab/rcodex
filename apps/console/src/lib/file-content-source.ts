import type { EntityFilesAdapter } from "@/components/entity-files-sheet"
import { sessionsApi } from "@/lib/sessions-api"
import { blobToBase64, triggerBrowserBlobDownload, type FileViewerSource } from "./file-viewer-source"

export { triggerBrowserBlobDownload, type FileViewerSource } from "./file-viewer-source"

export function createWorkspaceFileSource(params: {
  workspacePath: string
  relativePath: string
  fileName?: string
  sizeBytes?: number | null
  onLocateInSheet?: () => void
}): FileViewerSource {
  const fileName =
    params.fileName ||
    params.relativePath.split(/[/\\]/).pop() ||
    params.relativePath
  return {
    sourceKey: `ws:${params.workspacePath}:${params.relativePath}`,
    fileName,
    displayPath: params.relativePath,
    sizeBytes: params.sizeBytes ?? null,
    onLocateInSheet: params.onLocateInSheet,
    resolveDesktopTarget: () => ({
      kind: "workspace",
      workspacePath: params.workspacePath,
      path: params.relativePath,
      fileName,
      localHintPath: `${params.workspacePath.replace(/[/\\]+$/, "")}/${params.relativePath}`,
    }),
    statSize: (signal) =>
      sessionsApi.statWorkspaceFileSize(params.workspacePath, params.relativePath, signal),
    readContent: async (format, signal) => {
      const blob = await sessionsApi.downloadWorkspaceFileBlob(
        params.workspacePath,
        params.relativePath,
        signal
      )
      return format === "base64" ? blobToBase64(blob) : await blob.text()
    },
    downloadOriginal: async () => {
      const blob = await sessionsApi.downloadWorkspaceFileBlob(
        params.workspacePath,
        params.relativePath
      )
      triggerBrowserBlobDownload(blob, fileName)
    },
  }
}

export function createSessionFileSource(params: {
  sessionId: string
  relativePath: string
  worktreePath?: string
  fileName?: string
  sizeBytes?: number | null
  onLocateInSheet?: () => void
}): FileViewerSource {
  const fileName =
    params.fileName ||
    params.relativePath.split(/[/\\]/).pop() ||
    params.relativePath
  return {
    sourceKey: `session:${params.sessionId}:${params.worktreePath ?? ""}:${params.relativePath}`,
    fileName,
    displayPath: params.relativePath,
    sizeBytes: params.sizeBytes ?? null,
    onLocateInSheet: params.onLocateInSheet,
    resolveDesktopTarget: () => ({
      kind: "session",
      sessionId: params.sessionId,
      path: params.relativePath,
      worktreePath: params.worktreePath,
      fileName,
    }),
    statSize: (signal) =>
      sessionsApi.statSessionFileSize(
        params.sessionId,
        params.relativePath,
        params.worktreePath,
        signal
      ),
    readContent: async (format, signal) => {
      if (format === "text") {
        return sessionsApi.readSessionFileText(
          params.sessionId,
          params.relativePath,
          params.worktreePath,
          signal
        )
      }
      const blob = await sessionsApi.downloadSessionFileBlob(
        params.sessionId,
        params.relativePath,
        params.worktreePath,
        signal
      )
      return blobToBase64(blob)
    },
    downloadOriginal: async () => {
      const blob = await sessionsApi.downloadSessionFileBlob(
        params.sessionId,
        params.relativePath,
        params.worktreePath
      )
      triggerBrowserBlobDownload(blob, fileName)
    },
  }
}

export function createEntityFileSource<TScope extends string>(params: {
  adapter: EntityFilesAdapter<TScope>
  scope: TScope
  path: string
  fileName?: string
  sizeBytes?: number | null
  onLocateInSheet?: () => void
}): FileViewerSource {
  const fileName =
    params.fileName || params.path.split(/[/\\]/).pop() || params.path
  return {
    sourceKey: `entity:${params.scope}:${params.path}`,
    groupId: params.adapter.groupId,
    fileName,
    displayPath: params.path,
    sizeBytes: params.sizeBytes ?? null,
    onLocateInSheet: params.onLocateInSheet,
    allowWorkspaceWriteback: params.adapter.allowWorkspaceWriteback,
    resolveDesktopTarget: params.adapter.resolveDesktopTarget
      ? () => params.adapter.resolveDesktopTarget!(params.scope, params.path, fileName)
      : undefined,
    readContent: async (format, signal) => {
      if (format === "text") {
        return params.adapter.readText(params.scope, params.path, signal)
      }
      const blob = await params.adapter.downloadBlob(params.scope, params.path, { signal })
      return blobToBase64(blob)
    },
    downloadOriginal: async () => {
      const blob = await params.adapter.downloadBlob(params.scope, params.path)
      triggerBrowserBlobDownload(blob, fileName)
    },
  }
}
