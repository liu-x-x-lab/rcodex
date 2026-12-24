import type { BotGroupMessageUsage } from "@/lib/gateway-api"

/** 将 Token 计数格式化为紧凑可读摘要（如 `12.3k`、`1.2M`）。 */
export function formatCompactTokenCount(tokens?: number): string {
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens <= 0) return ""
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`
  return String(Math.round(tokens))
}

/** 校验并规范化单轮消息的用量快照；缺失或 totalTokens <= 0 时返回 null。 */
export function normalizeMessageUsage(raw: unknown): BotGroupMessageUsage | null {
  if (!raw || typeof raw !== "object") return null
  const rec = raw as Record<string, unknown>
  const inputTokens =
    typeof rec.inputTokens === "number" && Number.isFinite(rec.inputTokens) ? rec.inputTokens : 0
  const outputTokens =
    typeof rec.outputTokens === "number" && Number.isFinite(rec.outputTokens) ? rec.outputTokens : 0
  const totalTokens =
    typeof rec.totalTokens === "number" && Number.isFinite(rec.totalTokens)
      ? rec.totalTokens
      : inputTokens + outputTokens
  const cachedInputTokens =
    typeof rec.cachedInputTokens === "number" &&
    Number.isFinite(rec.cachedInputTokens) &&
    rec.cachedInputTokens > 0
      ? rec.cachedInputTokens
      : undefined
  const durationMs =
    typeof rec.durationMs === "number" && Number.isFinite(rec.durationMs) && rec.durationMs > 0
      ? rec.durationMs
      : undefined
  const tokensPerSecond =
    typeof rec.tokensPerSecond === "number" &&
    Number.isFinite(rec.tokensPerSecond) &&
    rec.tokensPerSecond > 0
      ? rec.tokensPerSecond
      : undefined
  if (totalTokens <= 0) return null
  return {
    inputTokens: Math.max(0, inputTokens),
    outputTokens: Math.max(0, outputTokens),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    totalTokens,
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(tokensPerSecond !== undefined ? { tokensPerSecond } : {}),
  }
}

export function readBotGroupMessageUsage(
  meta?: Record<string, unknown>
): BotGroupMessageUsage | null {
  if (!meta || typeof meta !== "object") return null
  return normalizeMessageUsage((meta as { usage?: unknown }).usage)
}

export function isMessageUsageEqual(
  a?: BotGroupMessageUsage,
  b?: BotGroupMessageUsage
): boolean {
  if (!a && !b) return true
  if (!a || !b) return false
  return (
    a.inputTokens === b.inputTokens &&
    a.outputTokens === b.outputTokens &&
    a.cachedInputTokens === b.cachedInputTokens &&
    a.totalTokens === b.totalTokens &&
    a.durationMs === b.durationMs &&
    a.tokensPerSecond === b.tokensPerSecond
  )
}

export function buildMessageUsageTitle(
  usage: BotGroupMessageUsage,
  t: (text: string) => string
): string {
  const hasSpeed =
    typeof usage.tokensPerSecond === "number" &&
    Number.isFinite(usage.tokensPerSecond) &&
    usage.tokensPerSecond > 0
  return [
    t(`输入 ${usage.inputTokens.toLocaleString()} tok`),
    ...(usage.cachedInputTokens
      ? [t(`缓存命中 ${usage.cachedInputTokens.toLocaleString()} tok`)]
      : []),
    t(`输出 ${usage.outputTokens.toLocaleString()} tok`),
    t(`总计 ${usage.totalTokens.toLocaleString()} tok`),
    ...(usage.durationMs ? [t(`耗时 ${(usage.durationMs / 1000).toFixed(1)}s`)] : []),
    ...(hasSpeed ? [t(`生成速度 ${usage.tokensPerSecond!.toFixed(1)} tok/s`)] : []),
  ].join(" · ")
}
