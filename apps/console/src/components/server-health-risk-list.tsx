import type { ServerHealthRiskItem } from "@/lib/platform-api"

export function ServerHealthRiskList({ risks }: { risks?: ServerHealthRiskItem[] }) {
  const items = (risks ?? []).flatMap((risk, index) => {
    const text = [risk.label?.trim(), risk.detail?.trim()].filter(Boolean).join("：") || risk.message?.trim()
    if (!text) return []

    const color = (risk.tone ?? risk.level) === "risk"
      ? "border-destructive-border bg-destructive-soft text-destructive-foreground"
      : "border-warning-border bg-warning-soft text-warning-foreground"
    return [
      <li
        key={`${risk.id ?? risk.code ?? "risk"}-${index}`}
        className={`break-words rounded-lg border px-2.5 py-2 text-[11px] ${color}`}
      >
        {text}
      </li>,
    ]
  })

  if (items.length === 0) return null
  return <ul className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">{items}</ul>
}
