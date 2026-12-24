// 先按显示精度取整，再判断是否进位，避免 1000K、1000M 和浮点 toFixed 的半值误差。
export function formatCompactTokens(value?: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0"
  const count = Math.round(Math.abs(value))
  if (!count) return "0"
  const sign = value < 0 ? "-" : ""
  if (count < 1_000) return sign + count
  const tenthsK = Math.round(count / 100)
  if (tenthsK < 10_000) return `${sign}${tenthsK / 10}K`
  const hundredthsM = Math.round(count / 10_000)
  if (hundredthsM < 100_000) return `${sign}${hundredthsM / 100}M`
  return `${sign}${Math.round(count / 10_000_000) / 100}B`
}
