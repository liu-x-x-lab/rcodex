import type { UsageProviderBreakdownRow } from "./platform-api"

// 只有归档桶由 Gateway 固定命名。自定义模型源即使与词典同名也必须原样展示。
export function usageProviderLabel(
  row: Pick<UsageProviderBreakdownRow, "id" | "label">,
  t: (text: string) => string
) {
  const label = row.label || row.id
  return row.id === "archived" && label === "已删除历史会话" ? t(label) : label
}
