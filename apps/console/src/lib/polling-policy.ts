export const WS_CONNECTED_FALLBACK_POLL_MS = 60_000
export const WS_DISCONNECTED_SUMMARY_POLL_MS = 10_000
export const E2EE_FEED_WS_CONNECTED_POLL_MS = 60_000
export const E2EE_FEED_DISCONNECTED_POLL_MS = 5_000

/**
 * 根据实时 WS 连通状态与页面可见性计算轮询周期：
 * - 页面隐藏（document.hidden）返回 null，强制暂停周期轮询；
 * - WS 正常连通期拉宽至兜底长周期（默认 60s），避免冗余高频拉取。
 */
export function resolveAdaptivePollIntervalMs(options: {
  wsConnected: boolean
  hidden: boolean
  connectedMs?: number
  disconnectedMs?: number
}): number | null {
  if (options.hidden) return null
  const connectedMs = options.connectedMs ?? WS_CONNECTED_FALLBACK_POLL_MS
  const disconnectedMs = options.disconnectedMs ?? WS_DISCONNECTED_SUMMARY_POLL_MS
  return options.wsConnected ? connectedMs : disconnectedMs
}
