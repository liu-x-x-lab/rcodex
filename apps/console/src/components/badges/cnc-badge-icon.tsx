import { memo, useId } from "react"
import { motifs } from "./cnc-motifs"
import { CncShell } from "./cnc-shell"
import { cn } from "@/lib/utils"

export const CncBadgeIcon = memo(function CncBadgeIcon({
  id,
  name,
  size = 18,
  progress,
}: {
  id: string
  name: string
  size?: number
  progress?: number
}) {
  const uid = useId()
  if (!Object.hasOwn(motifs, id)) return null
  const { face, material, tint } = motifs[id as keyof typeof motifs]
  const small = size <= 24
  const locked = progress !== undefined
  const diameter = locked ? size + 12 : size
  const ratio = Math.min(1, Math.max(0, progress ?? 0))
  return (
    <span
      className="relative inline-grid shrink-0 place-items-center"
      style={{ width: diameter, height: diameter }}
      title={name}
    >
      <svg
        role="img"
        aria-label={name}
        width={size}
        height={size}
        viewBox="0 0 120 120"
        className={cn((small || locked) && "[&_.rcb-detail-lg]:hidden")}
      >
        {locked ? (
          <>
            <circle
              cx="60"
              cy="60"
              r="54"
              className="fill-muted stroke-border"
              strokeWidth="2"
            />
            <circle
              cx="60"
              cy="60"
              r="45"
              className="fill-foreground/5 stroke-background"
              strokeWidth="2"
            />
            <g
              className="[&_[fill]:not([fill=none])]:fill-background [&_[stroke]]:stroke-background"
              transform="translate(0 2)"
            >
              {face}
            </g>
            <g className="[&_[fill]:not([fill=none])]:fill-muted-foreground/40 [&_[stroke]]:stroke-muted-foreground/40">
              {face}
            </g>
          </>
        ) : (
          <>
            <CncShell uid={uid} material={material} tint={tint} small={small} />
            {face}
          </>
        )}
      </svg>
      {locked && (
        <svg
          aria-hidden
          width={diameter}
          height={diameter}
          className="absolute inset-0 -rotate-90"
          fill="none"
          strokeWidth="2"
        >
          <circle
            cx="50%"
            cy="50%"
            r={diameter / 2 - 1}
            className="stroke-border"
          />
          <circle
            cx="50%"
            cy="50%"
            r={diameter / 2 - 1}
            pathLength="1"
            strokeDasharray="1"
            strokeDashoffset={1 - ratio}
            className={
              ratio >= 0.8
                ? "stroke-[var(--brand-dot)]"
                : "stroke-foreground/35"
            }
          />
        </svg>
      )}
    </span>
  )
})
