export type QuotaProgressVariant = "success" | "warning" | "danger"

export function clampQuotaPercent(value: number | undefined | null): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, Math.round(value)))
}

/** 按剩余百分比返回「剩余/电量模型」语义变体：>30% 绿色，10%~30% 琥珀色，<=10% 红色。 */
export function getRemainingQuotaVariant(remainingPercent: number): QuotaProgressVariant {
  const rem = clampQuotaPercent(remainingPercent)
  if (rem <= 10) return "danger"
  if (rem <= 30) return "warning"
  return "success"
}

export function getRemainingQuotaBarClass(remainingPercent: number): string {
  switch (getRemainingQuotaVariant(remainingPercent)) {
    case "danger":
      return "bg-destructive"
    case "warning":
      return "bg-warning"
    case "success":
      return "bg-success"
  }
}
