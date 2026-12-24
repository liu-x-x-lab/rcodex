import * as React from "react"

import type { DreamDailyTrendItem, DreamSimilarityBucket } from "@/lib/memory-api"
import {
  classifyDreamSimilarityZone,
  formatDreamTokenCompact,
  formatDreamTrendDateLabel,
  parseDreamBucketRange,
} from "./memory-dream-helpers"

const TREND_DEFAULT_W = 620
const TREND_H = 196
const TREND_PAD_L = 32
const TREND_PAD_R = 12
const TREND_PAD_T = 14
const TREND_PAD_B = 26

const SIM_DEFAULT_W = 430
const SIM_H = 164
const SIM_PAD_L = 24
const SIM_PAD_R = 14
const SIM_PAD_T = 24
const SIM_PAD_B = 22

/** 使用 ResizeObserver 实时测量图表容器宽度，确保 SVG 1:1 渲染不拉伸文字与圆角。 */
function useMeasuredChartWidth(
  ref: React.RefObject<HTMLDivElement | null>,
  fallbackWidth: number,
): number {
  const [width, setWidth] = React.useState(fallbackWidth)

  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      const next = Math.round(el.getBoundingClientRect().width)
      if (next >= 240) {
        setWidth(next)
      }
    }
    update()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])

  return width
}

function computeTooltipCoords(
  el: Element,
  wrap: HTMLDivElement,
  minPad: number,
  topOffset: number,
  minTop: number,
): { left: number; top: number } {
  const rect = el.getBoundingClientRect()
  const wrapRect = wrap.getBoundingClientRect()
  return {
    left: Math.min(Math.max(minPad, rect.left - wrapRect.left + rect.width / 2), wrapRect.width - minPad),
    top: Math.max(minTop, rect.top - wrapRect.top + topOffset),
  }
}

export function DreamTrendChart({ data }: { data: DreamDailyTrendItem[] }) {
  const wrapRef = React.useRef<HTMLDivElement | null>(null)
  const chartW = useMeasuredChartWidth(wrapRef, TREND_DEFAULT_W)
  const [hovered, setHovered] = React.useState<{
    index: number
    left: number
    top: number
  } | null>(null)

  const plotW = Math.max(120, chartW - TREND_PAD_L - TREND_PAD_R)
  const plotH = TREND_H - TREND_PAD_T - TREND_PAD_B
  const maxRaw = data.reduce(
    (acc, item) =>
      Math.max(acc, item.archivedSources + item.writeTimeDeduped, item.mergedClusters),
    0,
  )
  const stepUnit = Math.max(2, Math.ceil(Math.max(maxRaw, 6) / 3 / 2) * 2)
  const maxVal = stepUnit * 3
  const ticks = [0, stepUnit, stepUnit * 2, maxVal]
  const slotW = data.length > 0 ? plotW / data.length : plotW
  const hoveredItem = hovered ? data[hovered.index] : undefined

  const showTooltipFor = (index: number, target: Element) => {
    const wrap = wrapRef.current
    if (!wrap) return
    setHovered({
      index,
      ...computeTooltipCoords(target, wrap, 76, 28, 18),
    })
  }

  return (
    <article className="rounded-xl tonal-surface p-4 sm:px-5">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-foreground">近 14 天整理趋势</h3>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs bg-muted-foreground/25" />
            <span>已归并</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs bg-chart-1" />
            <span>合并产出</span>
          </span>
        </div>
      </div>

      {data.length === 0 ? (
        <div className="flex h-[196px] items-center justify-center text-xs text-muted-foreground">
          暂无近 14 天趋势数据
        </div>
      ) : (
        <div ref={wrapRef} className="relative h-[196px] w-full">
          <svg
            className="block h-full w-full overflow-visible"
            width={chartW}
            height={TREND_H}
            viewBox={`0 0 ${chartW} ${TREND_H}`}
            role="img"
            aria-label="近 14 天整理趋势"
          >
            {ticks.map((val) => {
              const y = TREND_PAD_T + plotH - (val / maxVal) * plotH
              return (
                <g key={val}>
                  <line
                    x1={TREND_PAD_L}
                    y1={y}
                    x2={chartW - TREND_PAD_R}
                    y2={y}
                    stroke="var(--border)"
                    strokeDasharray={val === 0 ? undefined : "3 3"}
                  />
                  <text
                    x={TREND_PAD_L - 7}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize="10"
                    fill="var(--muted-foreground)"
                    className="tabular-nums"
                  >
                    {val}
                  </text>
                </g>
              )
            })}

            {data.map((d, i) => {
              const totalSource = d.archivedSources + d.writeTimeDeduped
              const cx = TREND_PAD_L + i * slotW + slotW / 2
              const barW = Math.min(20, Math.max(4, slotW * 0.56))
              const x = cx - barW / 2
              const sourceH = (totalSource / maxVal) * plotH
              const mergeH = (d.mergedClusters / maxVal) * plotH
              const ySource = TREND_PAD_T + plotH - sourceH
              const yMerge = TREND_PAD_T + plotH - mergeH
              const showLabel = i % 2 === 0 || i === data.length - 1
              const dateLabel = formatDreamTrendDateLabel(d.date)
              return (
                <g
                  key={`${d.date}-${i}`}
                  tabIndex={0}
                  role="button"
                  aria-label={`${dateLabel} 已归并 ${d.archivedSources} 条，合并产出 ${d.mergedClusters} 条`}
                  className="cursor-pointer outline-none"
                  onMouseEnter={(e) => showTooltipFor(i, e.currentTarget)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={(e) => showTooltipFor(i, e.currentTarget)}
                  onBlur={() => setHovered(null)}
                >
                  <rect
                    x={TREND_PAD_L + i * slotW}
                    y={TREND_PAD_T}
                    width={slotW}
                    height={plotH}
                    fill="transparent"
                  />
                  <rect
                    x={x}
                    y={ySource}
                    width={barW}
                    height={Math.max(0, sourceH)}
                    rx={4}
                    fill="color-mix(in oklch, var(--muted-foreground) 22%, transparent)"
                  />
                  <rect
                    x={x}
                    y={yMerge}
                    width={barW}
                    height={Math.max(0, mergeH)}
                    rx={4}
                    fill="var(--chart-1)"
                  />
                  {showLabel && (
                    <text
                      x={cx}
                      y={TREND_H - 6}
                      textAnchor="middle"
                      fontSize="10"
                      fill="var(--muted-foreground)"
                      className="tabular-nums"
                    >
                      {dateLabel}
                    </text>
                  )}
                </g>
              )
            })}
          </svg>

          {hovered && hoveredItem && (
            <div
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-2.5 whitespace-nowrap rounded-lg bg-popover px-2.5 py-2 text-xs shadow-lg"
              style={{ left: hovered.left, top: hovered.top }}
            >
              <strong className="mb-1 block text-popover-foreground">
                {formatDreamTrendDateLabel(hoveredItem.date)} · 定时整理
              </strong>
              <div className="flex justify-between gap-3.5 text-muted-foreground">
                <span>已归并</span>
                <span className="font-semibold text-popover-foreground tabular-nums">
                  {hoveredItem.archivedSources} 条
                </span>
              </div>
              <div className="flex justify-between gap-3.5 text-muted-foreground">
                <span>合并产出</span>
                <span className="font-semibold text-popover-foreground tabular-nums">
                  {hoveredItem.mergedClusters} 条
                </span>
              </div>
              <div className="flex justify-between gap-3.5 text-muted-foreground">
                <span>写时防重</span>
                <span className="font-semibold text-popover-foreground tabular-nums">
                  {hoveredItem.writeTimeDeduped} 次
                </span>
              </div>
              <div className="flex justify-between gap-3.5 text-muted-foreground">
                <span>节省上下文</span>
                <span className="font-mono font-semibold text-popover-foreground tabular-nums">
                  {formatDreamTokenCompact(hoveredItem.tokensSaved)}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </article>
  )
}

export function DreamSimilarityChart({
  bins,
  grayZoneMin,
  autoMergeMin,
}: {
  bins: DreamSimilarityBucket[]
  grayZoneMin: number
  autoMergeMin: number
}) {
  const wrapRef = React.useRef<HTMLDivElement | null>(null)
  const chartW = useMeasuredChartWidth(wrapRef, SIM_DEFAULT_W)
  const [hovered, setHovered] = React.useState<{
    index: number
    zoneLabel: string
    left: number
    top: number
  } | null>(null)

  const parsedBins = React.useMemo(
    () => bins.map((raw) => ({ raw, ...parseDreamBucketRange(raw) })),
    [bins],
  )
  const domainMin = React.useMemo(() => {
    const earliest = parsedBins.reduce((acc, b) => Math.min(acc, b.min), 0.25)
    return Math.min(0.25, earliest, grayZoneMin)
  }, [grayZoneMin, parsedBins])
  const domainSpan = Math.max(0.1, 1.0 - domainMin)
  const axisTicks = React.useMemo(() => {
    const base = [0.25, 0.45, 0.6, 0.75, 0.85, 1.0]
    return base.filter((v) => v >= domainMin - 0.001)
  }, [domainMin])

  const plotW = Math.max(120, chartW - SIM_PAD_L - SIM_PAD_R)
  const plotH = SIM_H - SIM_PAD_T - SIM_PAD_B
  const maxCount = Math.max(8, parsedBins.reduce((acc, b) => Math.max(acc, b.raw.count), 0) + 2)
  const valToX = (v: number) =>
    SIM_PAD_L + ((Math.min(1, Math.max(domainMin, v)) - domainMin) / domainSpan) * plotW

  const xLow = valToX(grayZoneMin)
  const xHigh = valToX(autoMergeMin)
  const hoveredBin = hovered ? parsedBins[hovered.index] : undefined

  const showTooltipFor = (index: number, zoneLabel: string, target: Element) => {
    const wrap = wrapRef.current
    if (!wrap) return
    setHovered({
      index,
      zoneLabel,
      ...computeTooltipCoords(target, wrap, 80, 10, 14),
    })
  }

  return (
    <article className="flex flex-col rounded-xl tonal-surface p-4 sm:px-5">
      <div className="mb-3.5">
        <h3 className="text-sm font-semibold text-foreground">候选相似度分布</h3>
      </div>

      {parsedBins.length === 0 ? (
        <div className="flex h-[164px] items-center justify-center text-xs text-muted-foreground">
          暂无候选相似度分布数据
        </div>
      ) : (
        <div ref={wrapRef} className="relative h-[164px] w-full">
          <svg
            className="block h-full w-full overflow-visible"
            width={chartW}
            height={SIM_H}
            viewBox={`0 0 ${chartW} ${SIM_H}`}
            role="img"
            aria-label="候选相似度分布"
          >
            <rect
              x={xLow}
              y={SIM_PAD_T}
              width={Math.max(0, xHigh - xLow)}
              height={plotH}
              fill="var(--warning-soft)"
              opacity="0.65"
            />
            <rect
              x={xHigh}
              y={SIM_PAD_T}
              width={Math.max(0, chartW - SIM_PAD_R - xHigh)}
              height={plotH}
              fill="color-mix(in oklch, var(--chart-1) 12%, transparent)"
              opacity="0.85"
            />
            <line
              x1={SIM_PAD_L}
              y1={SIM_PAD_T + plotH}
              x2={chartW - SIM_PAD_R}
              y2={SIM_PAD_T + plotH}
              stroke="var(--border)"
            />

            {parsedBins.map((b, i) => {
              const xStart = valToX(b.min)
              const xEnd = valToX(b.max)
              const slotW = Math.max(16, xEnd - xStart)
              const barW = Math.max(8, slotW - 10)
              const x = xStart + (slotW - barW) / 2
              const totalH = (b.raw.count / maxCount) * plotH
              const mergedH = (Math.min(b.raw.mergedCount, b.raw.count) / maxCount) * plotH
              const mid = (b.min + b.max) / 2
              const zone = classifyDreamSimilarityZone(mid, grayZoneMin, autoMergeMin)
              const fill =
                zone === "high"
                  ? "var(--chart-1)"
                  : zone === "gray"
                    ? "var(--warning)"
                    : "color-mix(in oklch, var(--muted-foreground) 25%, transparent)"
              const zoneLabel =
                zone === "high"
                  ? "自动合并"
                  : zone === "gray"
                    ? "模型复核"
                    : "保持独立"
              return (
                <g
                  key={b.raw.bucket}
                  tabIndex={0}
                  role="button"
                  aria-label={`相似度 ${b.raw.bucket}，候选 ${b.raw.count} 对，合并 ${b.raw.mergedCount} 对，${zoneLabel}`}
                  className="cursor-pointer outline-none"
                  onMouseEnter={(e) => showTooltipFor(i, zoneLabel, e.currentTarget)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={(e) => showTooltipFor(i, zoneLabel, e.currentTarget)}
                  onBlur={() => setHovered(null)}
                >
                  <rect
                    x={xStart}
                    y={SIM_PAD_T}
                    width={slotW}
                    height={plotH}
                    fill="transparent"
                  />
                  <rect
                    x={x}
                    y={SIM_PAD_T + plotH - totalH}
                    width={barW}
                    height={Math.max(0, totalH)}
                    rx={4}
                    fill={fill}
                    opacity={b.raw.mergedCount > 0 && b.raw.mergedCount < b.raw.count ? 0.55 : 0.95}
                  />
                  {mergedH > 0 && (
                    <rect
                      x={x}
                      y={SIM_PAD_T + plotH - mergedH}
                      width={barW}
                      height={Math.max(0, mergedH)}
                      rx={4}
                      fill={fill}
                    />
                  )}
                </g>
              )
            })}

            {axisTicks.map((v) => (
              <text
                key={v}
                x={valToX(v)}
                y={SIM_H - 5}
                textAnchor="middle"
                fontSize="10"
                fill="var(--muted-foreground)"
                className="tabular-nums"
              >
                {v.toFixed(2)}
              </text>
            ))}

            <line
              x1={xLow}
              y1={SIM_PAD_T - 4}
              x2={xLow}
              y2={SIM_PAD_T + plotH}
              stroke="var(--warning)"
              strokeWidth="1.5"
              strokeDasharray="3 2.5"
            />
            <text
              x={xLow > SIM_PAD_L + 56 ? xLow - 4 : xLow + 4}
              y={SIM_PAD_T - 8}
              textAnchor={xLow > SIM_PAD_L + 56 ? "end" : "start"}
              fontSize="10"
              fontWeight="600"
              fill="var(--warning-foreground)"
              className="tabular-nums"
            >
              复核 {grayZoneMin.toFixed(2)}
            </text>

            <line
              x1={xHigh}
              y1={SIM_PAD_T - 4}
              x2={xHigh}
              y2={SIM_PAD_T + plotH}
              stroke="var(--chart-1)"
              strokeWidth="1.5"
              strokeDasharray="3 2.5"
            />
            <text
              x={xHigh > chartW - 64 ? xHigh - 4 : xHigh + 4}
              y={SIM_PAD_T - 8}
              textAnchor={xHigh > chartW - 64 ? "end" : "start"}
              fontSize="10"
              fontWeight="600"
              fill="var(--chart-1)"
              className="tabular-nums"
            >
              合并 {autoMergeMin.toFixed(2)}
            </text>
          </svg>

          {hovered && hoveredBin && (
            <div
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-2.5 whitespace-nowrap rounded-lg bg-popover px-2.5 py-2 text-xs shadow-lg"
              style={{ left: hovered.left, top: hovered.top }}
            >
              <strong className="mb-1 block text-popover-foreground tabular-nums">
                相似度 {hoveredBin.raw.bucket}
              </strong>
              <div className="flex justify-between gap-3.5 text-muted-foreground">
                <span>候选匹配</span>
                <span className="font-semibold text-popover-foreground tabular-nums">
                  {hoveredBin.raw.count} 对
                </span>
              </div>
              <div className="flex justify-between gap-3.5 text-muted-foreground">
                <span>实际合并</span>
                <span className="font-semibold text-popover-foreground tabular-nums">
                  {hoveredBin.raw.mergedCount} 对
                </span>
              </div>
              <div className="flex justify-between gap-3.5 text-muted-foreground">
                <span>当前归属</span>
                <span className="font-semibold text-popover-foreground">{hovered.zoneLabel}</span>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-xs bg-muted-foreground/30" />
          <span className="tabular-nums">{`保持独立 (<${grayZoneMin.toFixed(2)})`}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-xs bg-warning" />
          <span className="tabular-nums">
            模型复核 ({grayZoneMin.toFixed(2)}–{autoMergeMin.toFixed(2)})
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-xs bg-chart-1" />
          <span className="tabular-nums">自动合并 (≥{autoMergeMin.toFixed(2)})</span>
        </span>
      </div>
    </article>
  )
}
