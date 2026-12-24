export const CODE_BLOCK_COLLAPSE_LINE_THRESHOLD = 80

/** 计算代码块有效行数（忽略末尾单个换行符）。 */
export function countCodeBlockLines(text: string): number {
  if (!text) return 0
  const normalized = text.endsWith("\n") ? text.slice(0, -1) : text
  if (!normalized) return 0
  return normalized.split("\n").length
}

/** 超过 80 行的代码块默认折叠限高，避免长日志或源码一次性撑爆重排。 */
export function shouldCollapseCodeBlock(text: string, threshold = CODE_BLOCK_COLLAPSE_LINE_THRESHOLD): boolean {
  return countCodeBlockLines(text) > threshold
}
