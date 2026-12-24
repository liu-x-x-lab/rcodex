import type {
  ManagedWorkspaceDiskInfo,
  ManagedWorkspaceRootSnapshot,
} from "./platform-api.ts"

const KB = 1024
const MB = KB * 1024
const GB = MB * 1024
const TB = GB * 1024

/** 按易读单位格式化磁盘容量（去掉多余的 `.0` 尾缀）。 */
export function formatDiskBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ""
  const formatUnit = (value: number, unit: string) => {
    const rounded = Math.round(value * 10) / 10
    const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
    return `${text} ${unit}`
  }
  if (bytes >= TB) return formatUnit(bytes / TB, "TB")
  if (bytes >= GB) return formatUnit(bytes / GB, "GB")
  if (bytes >= MB) return formatUnit(bytes / MB, "MB")
  if (bytes >= KB) return formatUnit(bytes / KB, "KB")
  return `${Math.round(bytes)} B`
}

/** 生成当前生效路径右侧展示的磁盘可用容量文案；数据缺省或非法时返回空串。 */
export function formatDiskSpaceLabel(disk?: ManagedWorkspaceDiskInfo | null): string {
  if (
    !disk ||
    !Number.isFinite(disk.freeBytes) ||
    !Number.isFinite(disk.totalBytes) ||
    disk.freeBytes < 0 ||
    disk.totalBytes <= 0
  ) {
    return ""
  }
  const freeLabel = formatDiskBytes(disk.freeBytes)
  const totalLabel = formatDiskBytes(disk.totalBytes)
  if (!freeLabel || !totalLabel) return ""
  return `可用 ${freeLabel} / ${totalLabel}`
}

/** 仅当已加载快照、非提交中且输入了有变化的新非空路径时允许点击「保存」。 */
export function canSaveManagedWorkspaceRoot(input: {
  draftPath: string
  snapshot: ManagedWorkspaceRootSnapshot | null
  loading: boolean
  saving: boolean
  restoring: boolean
}): boolean {
  if (input.loading || input.saving || input.restoring || !input.snapshot) {
    return false
  }
  const next = input.draftPath.trim()
  if (!next) return false
  const current = (input.snapshot.managedWorkspaceRoot ?? "").trim()
  return next !== current
}

export function extractManagedWorkspaceError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim()
  }
  return fallback
}
