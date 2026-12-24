export type LiveElapsedFormat = "trace" | "short"

/**
 * 格式化简短耗时（用于协作群胶囊、委派卡等紧凑位置）。
 */
export function formatShortElapsedLabel(
  startedAt: string | undefined,
  nowMs: number,
  endedAt?: string
): string {
  if (!startedAt) return ""
  const startMs = Date.parse(startedAt)
  if (!Number.isFinite(startMs)) return ""
  const endMs = endedAt ? Date.parse(endedAt) : nowMs
  const sec = Math.max(0, Math.floor(((Number.isFinite(endMs) ? endMs : nowMs) - startMs) / 1000))
  if (sec < 60) return `${sec} 秒`
  const min = Math.floor(sec / 60)
  return `${min} 分 ${sec % 60} 秒`
}

/**
 * 格式化执行过程流水耗时（与 formatTraceElapsed 口径一致，纯函数便于跨模块复用与测试）。
 */
export function formatTraceElapsedLabel(
  startedAt: string | undefined,
  endedAt: string | undefined,
  running: boolean,
  nowMs: number
): string {
  if (!startedAt) return ""
  const startMs = Date.parse(startedAt)
  if (!Number.isFinite(startMs)) return ""
  const parsedEnd = endedAt ? Date.parse(endedAt) : NaN
  const endMs = !running && Number.isFinite(parsedEnd) ? parsedEnd : nowMs
  const sec = Math.max(0, Math.floor((endMs - startMs) / 1000))
  if (sec < 60) return `${Math.max(1, sec)}s`
  const min = Math.floor(sec / 60)
  const rem = sec % 60
  return rem > 0 ? `${min}m ${rem}s` : `${min}m`
}

/** 仅当任务运行中且页面可见时才允许开启 1 秒定时器。 */
export function shouldEnableLiveTick(running: boolean, isHidden: boolean): boolean {
  return Boolean(running) && !isHidden
}
