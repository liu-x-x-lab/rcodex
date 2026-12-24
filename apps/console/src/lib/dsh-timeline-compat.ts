/**
 * DeepSeek Harness 旧版落盘事件兼容解析：
 * - 为旧版未带 activeTurnId 前缀的 `dsh-assistant-*` 补齐轮次作用域，避免跨轮覆盖；
 * - 将旧版落盘在 `item/agentMessage/delta` 内的 `reasoning-delta` 还原为思考流；
 * - 兼容旧版未包装 `item` 结构的扁平工具事件载荷。
 */

function readStr(value: unknown): string {
  return typeof value === "string" ? value : ""
}

export function scopeDshItemId(rawId: string, turnId: string): string {
  if (rawId.startsWith("dsh-assistant-") && turnId && !rawId.includes(turnId)) {
    return `${turnId}::${rawId}`
  }
  return rawId
}

export function isLegacyDshReasoningChunk(jp: Record<string, unknown>): boolean {
  if (jp.sourceProvider !== "deepseek-harness" || !jp.data || typeof jp.data !== "object") {
    return false
  }
  const chunk = (jp.data as Record<string, unknown>).chunk as Record<string, unknown> | undefined
  const chunkType = chunk ? readStr(chunk.type).toLowerCase() : ""
  return chunkType === "reasoning-delta" || chunkType === "reasoning"
}

export function extractLegacyDshToolDeltaStep(
  eventType: string,
  jp: Record<string, unknown>,
  payload: { chunk?: unknown; text?: unknown },
  ts: string
): {
  id: string
  kind: "command" | "tool"
  title: string
  detail?: string
  status: "done"
  timestamp: string
} | null {
  if (eventType !== "item/commandExecution/outputDelta" || jp.sourceProvider !== "deepseek-harness") {
    return null
  }
  const toolId = readStr(jp.itemId)
  if (!toolId) return null
  const toolType = readStr(jp.itemType)
  const title = readStr(jp.summary) || readStr(jp.command) || readStr(jp.toolName) || "工具执行"
  const detail = readStr(payload.chunk) || readStr(payload.text)
  return {
    id: toolId,
    kind: toolType === "commandExecution" ? "command" : "tool",
    title: toolType === "commandExecution" ? `执行命令：${title.slice(0, 100)}` : title.slice(0, 110),
    detail: detail ? detail.slice(0, 1200) : undefined,
    status: "done",
    timestamp: ts,
  }
}

export function normalizeLegacyDshFlatToolItem(
  eventType: string,
  jp: Record<string, unknown>,
  fallbackKey: string
): Record<string, unknown> | null {
  if (
    jp.sourceProvider !== "deepseek-harness" ||
    (eventType !== "item/started" && eventType !== "item/completed") ||
    !readStr(jp.itemType)
  ) {
    return null
  }
  return {
    id: readStr(jp.itemId) || `dsh-tool-${fallbackKey}`,
    type: readStr(jp.itemType),
    title: readStr(jp.summary) || readStr(jp.toolName) || "工具执行",
    toolName: readStr(jp.toolName),
    command: readStr(jp.command),
    path: readStr(jp.path),
    turnId: readStr(jp.turnId),
    status: eventType === "item/completed" ? "completed" : "in_progress",
  }
}
