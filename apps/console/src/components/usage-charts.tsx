import * as React from "react"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { useI18n } from "@/lib/i18n"
import type {
  UsageDailyActivityPoint,
  UsageRankingRow,
  UsageTrendPoint,
} from "@/lib/platform-api"
import { cn } from "@/lib/utils"
import { formatUsageTrendKey } from "@/lib/usage-periods"
import { formatCompactTokens } from "@/lib/usage-tokens"

/**
 * 构造单调三次贝塞尔曲线路径（Fritsch-Carlson 单调保形），
 * 既保持面积图平滑精致，又绝不会在零值或拐点处下探越界。
 */
function buildSmoothLinePath(pts: Array<{ x: number; y: number }>, minY: number, maxY: number): string {
  const n = pts.length
  if (n === 0) return ""
  if (n === 1) return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`
  if (n === 2) {
    return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} L ${pts[1].x.toFixed(2)} ${pts[1].y.toFixed(2)}`
  }

  const dx: number[] = []
  const dy: number[] = []
  const slopes: number[] = []
  for (let i = 0; i < n - 1; i += 1) {
    const dxi = Math.max(0.0001, pts[i + 1].x - pts[i].x)
    const dyi = pts[i + 1].y - pts[i].y
    dx.push(dxi)
    dy.push(dyi)
    slopes.push(dyi / dxi)
  }

  const tangents: number[] = new Array(n).fill(0)
  tangents[0] = slopes[0]
  tangents[n - 1] = slopes[n - 2]
  for (let i = 1; i < n - 1; i += 1) {
    const mPrev = slopes[i - 1]
    const mNext = slopes[i]
    if (mPrev * mNext <= 0) {
      tangents[i] = 0
    } else {
      const w1 = 2 * dx[i] + dx[i - 1]
      const w2 = dx[i] + 2 * dx[i - 1]
      tangents[i] = (w1 + w2) / (w1 / mPrev + w2 / mNext)
    }
  }

  const clampY = (y: number) => Math.max(minY, Math.min(maxY, y))
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`
  for (let i = 0; i < n - 1; i += 1) {
    const seg = dx[i] / 3
    const c1x = pts[i].x + seg
    const c1y = clampY(pts[i].y + tangents[i] * seg)
    const c2x = pts[i + 1].x - seg
    const c2y = clampY(pts[i + 1].y - tangents[i + 1] * seg)
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${pts[i + 1].x.toFixed(2)} ${pts[i + 1].y.toFixed(2)}`
  }
  return d
}

function buildSmoothAreaPath(
  pts: Array<{ x: number; y: number }>,
  baseY: number,
  minY: number
): string {
  if (pts.length === 0) return ""
  const line = buildSmoothLinePath(pts, minY, baseY)
  if (pts.length === 1) return ""
  const first = pts[0]
  const last = pts[pts.length - 1]
  return `${line} L ${last.x.toFixed(2)} ${baseY.toFixed(2)} L ${first.x.toFixed(2)} ${baseY.toFixed(2)} Z`
}

const CHART_VB_W = 600
const CHART_VB_H = 180
const CHART_TOP_PAD = 10
const CHART_BOTTOM_Y = 176

/**
 * 合并双层平滑面积趋势图（原始 Token + 有效 Token 同图叠加）：
 * - 上层浅渐变面积呈现「原始 Token」，前景层叠加「有效 Token」，两层差额直观体现缓存节省；
 * - 悬停交互采用精准垂直参考线 + 双色圆点 + 自适应防裁切浮窗，支持点击图例单独聚焦某一条曲线。
 */
export const UsageTrendChart = React.memo(function UsageTrendChart({
  points,
  showRaw = true,
  showEffective = true,
  onHoverPoint,
}: {
  points: UsageTrendPoint[]
  showRaw?: boolean
  showEffective?: boolean
  onHoverPoint?: (point: UsageTrendPoint | null) => void
}) {
  const { isEnglish } = useI18n()
  const [activeIndex, setActiveIndex] = React.useState<number | null>(null)
  const gradientPrefix = React.useId().replace(/:/g, "")

  const { maxVal, rawCoords, effectiveCoords, rawLine, rawArea, effectiveLine, effectiveArea } =
    React.useMemo(() => {
      const n = points.length
      if (n === 0) {
        return {
          maxVal: 0,
          rawCoords: [] as Array<{ x: number; y: number; pctX: number; pctY: number }>,
          effectiveCoords: [] as Array<{ x: number; y: number; pctX: number; pctY: number }>,
          rawLine: "",
          rawArea: "",
          effectiveLine: "",
          effectiveArea: "",
        }
      }

      let max = 0
      for (const p of points) {
        if (showRaw) max = Math.max(max, Math.max(0, p.rawTokens || 0))
        if (showEffective) max = Math.max(max, Math.max(0, p.effectiveTokens || 0))
      }
      const scaleMax = max > 0 ? max : 1
      const usableH = CHART_BOTTOM_Y - CHART_TOP_PAD

      const toCoord = (idx: number, val: number) => {
        const ratioX = n === 1 ? 0.5 : idx / (n - 1)
        const ratioY = Math.max(0, val) / scaleMax
        const x = ratioX * CHART_VB_W
        const y = CHART_BOTTOM_Y - ratioY * usableH
        return {
          x,
          y,
          pctX: ratioX * 100,
          pctY: (y / CHART_VB_H) * 100,
        }
      }

      const rCoords = points.map((p, idx) => toCoord(idx, p.rawTokens || 0))
      const eCoords = points.map((p, idx) => toCoord(idx, p.effectiveTokens || 0))

      return {
        maxVal: max,
        rawCoords: rCoords,
        effectiveCoords: eCoords,
        rawLine: buildSmoothLinePath(rCoords, CHART_TOP_PAD, CHART_BOTTOM_Y),
        rawArea: buildSmoothAreaPath(rCoords, CHART_BOTTOM_Y, CHART_TOP_PAD),
        effectiveLine: buildSmoothLinePath(eCoords, CHART_TOP_PAD, CHART_BOTTOM_Y),
        effectiveArea: buildSmoothAreaPath(eCoords, CHART_BOTTOM_Y, CHART_TOP_PAD),
      }
    }, [points, showRaw, showEffective])

  if (points.length === 0) {
    return (
      <Empty className="border-0 py-10">
        <EmptyHeader>
          <EmptyTitle className="text-sm">当前时间范围暂无趋势数据</EmptyTitle>
          <EmptyDescription>发起会话后会自动统计每日用量变化。</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  const labelStride =
    points.length <= 10
      ? 1
      : points.length <= 16
        ? 2
        : points.length <= 32
          ? 5
          : Math.ceil(points.length / 8)

  const ticks = maxVal > 0 ? [maxVal, Math.round(maxVal / 2), 0] : [0]

  const activePoint = activeIndex !== null ? points[activeIndex] ?? null : null
  const activeRawCoord = activeIndex !== null ? rawCoords[activeIndex] ?? null : null
  const activeEffCoord = activeIndex !== null ? effectiveCoords[activeIndex] ?? null : null
  const activeSavedPct =
    activePoint && activePoint.rawTokens > 0
      ? Math.max(
          0,
          Math.min(100, ((activePoint.rawTokens - activePoint.effectiveTokens) / activePoint.rawTokens) * 100)
        )
      : 0

  const handleEnter = (idx: number) => {
    setActiveIndex(idx)
    onHoverPoint?.(points[idx] ?? null)
  }

  const handleLeave = () => {
    setActiveIndex(null)
    onHoverPoint?.(null)
  }

  return (
    <div className="flex min-w-0 flex-col gap-2" onMouseLeave={handleLeave}>
      <div className="flex min-w-0 items-stretch gap-3">
        {/* 纵轴刻度 */}
        <div className="flex w-11 shrink-0 flex-col justify-between pb-6 text-right font-mono text-[10px] text-muted-foreground tabular-nums">
          {ticks.map((tick, idx) => (
            <span key={idx} data-i18n-ignore="true">
              {formatCompactTokens(tick)}
            </span>
          ))}
        </div>

        {/* 图表主体 + 横轴 */}
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="relative h-52 min-w-0 border-b border-border/70">
            {/* 水平参考虚线 */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-[6%] border-t border-dashed border-border/45"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-[52%] border-t border-dashed border-border/45"
            />

            {/* 双层平滑面积 SVG */}
            <svg
              viewBox={`0 0 ${CHART_VB_W} ${CHART_VB_H}`}
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 size-full overflow-visible"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id={`${gradientPrefix}-raw`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0.02" />
                </linearGradient>
                <linearGradient id={`${gradientPrefix}-eff`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-2)" stopOpacity="0.34" />
                  <stop offset="100%" stopColor="var(--chart-2)" stopOpacity="0.03" />
                </linearGradient>
              </defs>

              {showRaw && rawArea && (
                <path d={rawArea} fill={`url(#${gradientPrefix}-raw)`} />
              )}
              {showEffective && effectiveArea && (
                <path d={effectiveArea} fill={`url(#${gradientPrefix}-eff)`} />
              )}
              {showRaw && rawLine && (
                <path
                  d={rawLine}
                  fill="none"
                  stroke="var(--chart-1)"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}
              {showEffective && effectiveLine && (
                <path
                  d={effectiveLine}
                  fill="none"
                  stroke="var(--chart-2)"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}
            </svg>

            {/* 单点兜底圆点（例如仅有 1 个时间桶时） */}
            {points.length === 1 && (
              <>
                {showRaw && rawCoords[0] && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-chart-1 ring-2 ring-background"
                    style={{ left: `${rawCoords[0].pctX}%`, top: `${rawCoords[0].pctY}%` }}
                  />
                )}
                {showEffective && effectiveCoords[0] && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-chart-2 ring-2 ring-background"
                    style={{
                      left: `${effectiveCoords[0].pctX}%`,
                      top: `${effectiveCoords[0].pctY}%`,
                    }}
                  />
                )}
              </>
            )}

            {/* 悬停垂直准线与双色高亮点 */}
            {activePoint && activeRawCoord && activeEffCoord && (
              <>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 border-l border-dashed border-foreground/30"
                  style={{ left: `${activeRawCoord.pctX}%` }}
                />
                {showRaw && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-chart-1 shadow-xs ring-2 ring-background"
                    style={{ left: `${activeRawCoord.pctX}%`, top: `${activeRawCoord.pctY}%` }}
                  />
                )}
                {showEffective && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-chart-2 shadow-xs ring-2 ring-background"
                    style={{ left: `${activeEffCoord.pctX}%`, top: `${activeEffCoord.pctY}%` }}
                  />
                )}

                {/* 自适应左右翻转的悬浮详情卡 */}
                <div
                  className="pointer-events-none absolute top-1.5 z-20 w-[168px] max-w-full rounded-lg border border-border/80 bg-popover/98 px-2.5 py-2 text-[11px] shadow-md"
                  style={{
                    // 窄屏中点两侧均可能不足一张卡宽，限制在绘图区内。
                    left: `clamp(0px, ${activeRawCoord.pctX}% + ${activeRawCoord.pctX > 62 ? "-178px" : "10px"}, 100% - 168px)`,
                  }}
                >
                  <div
                    data-i18n-ignore="true"
                    className="mb-1 font-mono text-[10px] font-medium text-muted-foreground tabular-nums"
                  >
                    {formatUsageTrendKey(activePoint.key)}
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {showRaw && (
                      <div className="flex items-center justify-between gap-3">
                        <span className="flex items-center gap-1.5 text-muted-foreground">
                          <span className="size-1.5 rounded-full bg-chart-1" />
                          <span>原始</span>
                        </span>
                        <span data-i18n-ignore="true" className="font-mono font-medium tabular-nums">
                          {formatCompactTokens(activePoint.rawTokens)}
                        </span>
                      </div>
                    )}
                    {showEffective && (
                      <div className="flex items-center justify-between gap-3">
                        <span className="flex items-center gap-1.5 text-muted-foreground">
                          <span className="size-1.5 rounded-full bg-chart-2" />
                          <span>有效</span>
                        </span>
                        <span data-i18n-ignore="true" className="font-mono font-medium tabular-nums">
                          {formatCompactTokens(activePoint.effectiveTokens)}
                        </span>
                      </div>
                    )}
                    {((showRaw && showEffective && activePoint.rawTokens > 0) ||
                      (typeof activePoint.cacheHitRate === "number" &&
                        Number.isFinite(activePoint.cacheHitRate))) && (
                      <div className="mt-0.5 flex flex-col gap-0.5 border-t border-border/50 pt-1 text-[10px] text-muted-foreground">
                        {typeof activePoint.cacheHitRate === "number" &&
                          Number.isFinite(activePoint.cacheHitRate) && (
                            <div className="flex items-center justify-between gap-3">
                              <span>缓存命中率</span>
                              <span data-i18n-ignore="true" className="font-mono tabular-nums">
                                {activePoint.cacheHitRate.toFixed(1)}%
                              </span>
                            </div>
                          )}
                        {showRaw && showEffective && activePoint.rawTokens > 0 && (
                          <div className="flex items-center justify-between gap-3">
                            <span>缓存节省</span>
                            <span data-i18n-ignore="true" className="font-mono tabular-nums">
                              {activeSavedPct.toFixed(1)}%
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}

            {/* 透明热区列，确保任意横向位置都能丝滑拾取对应时间桶 */}
            <div className="absolute inset-0 z-10 flex">
              {points.map((point, idx) => (
                <button
                  key={point.key}
                  type="button"
                  aria-label={
                    isEnglish
                      ? `${point.label}: Raw ${formatCompactTokens(point.rawTokens)}, Effective ${formatCompactTokens(point.effectiveTokens)}`
                      : `${point.label}: 原始 ${formatCompactTokens(point.rawTokens)}，有效 ${formatCompactTokens(point.effectiveTokens)}`
                  }
                  onMouseEnter={() => handleEnter(idx)}
                  onFocus={() => handleEnter(idx)}
                  onBlur={handleLeave}
                  className="h-full min-w-0 flex-1 cursor-crosshair bg-transparent outline-none"
                />
              ))}
            </div>
          </div>

          {/* 横轴时间标签 */}
          <div className="flex min-w-0 items-center justify-between gap-1">
            {points.map((point, idx) => {
              const show = idx === 0 || idx === points.length - 1 || idx % labelStride === 0
              return (
                <div
                  key={point.key}
                  data-i18n-ignore="true"
                  className={cn(
                    "min-w-0 flex-1 truncate font-mono text-[10px] text-muted-foreground tabular-nums",
                    points.length === 1 ? "text-center" : idx === 0
                      ? "text-left"
                      : idx === points.length - 1
                        ? "text-right"
                        : "text-center"
                  )}
                >
                  {show ? point.label : ""}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
})

const DONUT_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
]

const DONUT_DOT_CLASSES = [
  "bg-chart-1",
  "bg-chart-2",
  "bg-chart-3",
  "bg-chart-4",
  "bg-chart-5",
]

/**
 * Top 模型消耗占比环形图（SVG Donut）：
 * 聚合前 4 名模型 + 其余合并为「其他」，悬停环段或图例可在环心即时显示对应模型用量与占比。
 */
export const UsageModelDonutChart = React.memo(function UsageModelDonutChart({
  models,
}: {
  models: UsageRankingRow[]
}) {
  const { t } = useI18n()
  const [hoveredIdx, setHoveredIdx] = React.useState<number | null>(null)

  const { slices, totalRaw } = React.useMemo(() => {
    const valid = models.filter((m) => (m.rawTokens || 0) > 0)
    const total = valid.reduce((sum, m) => sum + (m.rawTokens || 0), 0)
    if (total <= 0) return { slices: [] as Array<{ id: string; label: string; rawTokens: number; pct: number; color: string; dotClass: string }>, totalRaw: 0 }

    const top = valid.slice(0, 4)
    const rest = valid.slice(4)
    const restSum = rest.reduce((sum, m) => sum + (m.rawTokens || 0), 0)
    const rows = [
      ...top.map((m) => ({
        id: m.id,
        label: m.label || m.id,
        rawTokens: m.rawTokens,
      })),
      ...(restSum > 0
        ? [{ id: "__other__", label: t(`其他 ${rest.length} 个模型`), rawTokens: restSum }]
        : []),
    ]

    return {
      totalRaw: total,
      slices: rows.map((row, idx) => ({
        ...row,
        pct: (row.rawTokens / total) * 100,
        color: DONUT_COLORS[idx % DONUT_COLORS.length],
        dotClass: DONUT_DOT_CLASSES[idx % DONUT_DOT_CLASSES.length],
      })),
    }
  }, [models, t])

  if (slices.length === 0) {
    return (
      <div className="flex h-32 items-center justify-center text-xs text-muted-foreground">
        当前周期暂无模型用量记录
      </div>
    )
  }

  const radius = 42
  const circumference = 2 * Math.PI * radius
  const activeSlice = hoveredIdx !== null ? slices[hoveredIdx] ?? null : null
  const segments = slices.reduce<
    Array<{
      slice: (typeof slices)[number]
      idx: number
      dashLength: number
      dashOffset: number
    }>
  >((acc, slice, idx) => {
    const prevSum = acc.length > 0 ? acc[acc.length - 1].dashOffset + acc[acc.length - 1].dashLength : 0
    const segLen = (slice.pct / 100) * circumference
    acc.push({
      slice,
      idx,
      dashLength: segLen,
      dashOffset: prevSum,
    })
    return acc
  }, [])

  return (
    <div
      className="flex items-center gap-4"
      onMouseLeave={() => setHoveredIdx(null)}
    >
      <div className="relative size-[112px] shrink-0">
        <svg viewBox="0 0 112 112" className="size-full -rotate-90">
          <circle
            cx="56"
            cy="56"
            r={radius}
            fill="none"
            stroke="var(--muted)"
            strokeWidth="12"
          />
          {segments.map(({ slice, idx, dashLength, dashOffset }) => {
            const isHovered = hoveredIdx === idx
            const isDimmed = hoveredIdx !== null && !isHovered
            return (
              <circle
                key={slice.id}
                cx="56"
                cy="56"
                r={radius}
                fill="none"
                stroke={slice.color}
                strokeWidth={isHovered ? 15 : 12}
                strokeDasharray={`${Math.max(0, dashLength - 1.5)} ${circumference}`}
                strokeDashoffset={-dashOffset}
                className="cursor-pointer transition-[stroke-width,opacity] duration-150"
                style={{ opacity: isDimmed ? 0.35 : 1 }}
                onMouseEnter={() => setHoveredIdx(idx)}
              />
            )
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-2 text-center">
          <span
            data-i18n-ignore="true"
            className="font-mono text-xs font-semibold tracking-tight tabular-nums"
          >
            {activeSlice ? `${activeSlice.pct.toFixed(1)}%` : formatCompactTokens(totalRaw)}
          </span>
          <span className="max-w-[68px] truncate text-[10px] text-muted-foreground">
            {activeSlice ? activeSlice.label : `${models.length} 个模型`}
          </span>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {slices.map((slice, idx) => {
          const isHovered = hoveredIdx === idx
          return (
            <button
              key={slice.id}
              type="button"
              onMouseEnter={() => setHoveredIdx(idx)}
              onFocus={() => setHoveredIdx(idx)}
              onBlur={() => setHoveredIdx(null)}
              className={cn(
                "flex min-w-0 items-center justify-between gap-2 rounded-md px-1.5 py-0.5 text-left text-xs transition-colors outline-none",
                isHovered ? "bg-muted/70" : "hover:bg-muted/40"
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className={cn("size-2 shrink-0 rounded-full", slice.dotClass)} />
                <span data-i18n-ignore="true" className="truncate font-medium">
                  {slice.label}
                </span>
              </span>
              <span
                data-i18n-ignore="true"
                className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums"
              >
                {slice.pct.toFixed(1)}%
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
})

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const
const WEEKDAY_NAMES_ZH: Record<number, string> = {
  1: "一",
  2: "二",
  3: "三",
  4: "四",
  5: "五",
  6: "六",
  0: "日",
}
const WEEKDAY_NAMES_EN: Record<number, string> = {
  1: "Mon",
  2: "Tue",
  3: "Wed",
  4: "Thu",
  5: "Fri",
  6: "Sat",
  0: "Sun",
}

/**
 * 周内活跃节奏柱状图（周一～周日）：
 * 直接从近 365 天每日活跃数据聚合各星期累计用量，一眼看清工作日与周末的编码节奏。
 */
export const UsageWeekdayChart = React.memo(function UsageWeekdayChart({
  days,
}: {
  days: UsageDailyActivityPoint[]
}) {
  const { isEnglish } = useI18n()
  const [hoveredDayIdx, setHoveredDayIdx] = React.useState<number | null>(null)
  const weekdayMap = isEnglish ? WEEKDAY_NAMES_EN : WEEKDAY_NAMES_ZH

  const { buckets, maxTokens, peakIdx } = React.useMemo(() => {
    const map = new Map<number, { rawTokens: number; activeDays: number; sessions: number }>()
    for (const wd of WEEKDAY_ORDER) {
      map.set(wd, { rawTokens: 0, activeDays: 0, sessions: 0 })
    }
    for (const d of days) {
      const dt = new Date(`${d.date}T00:00:00`)
      if (!Number.isFinite(dt.getTime())) continue
      const wd = dt.getDay()
      const entry = map.get(wd)
      if (!entry) continue
      const val = Math.max(0, d.rawTokens || d.effectiveTokens || 0)
      entry.rawTokens += val
      entry.sessions += Math.max(0, d.sessionCount || 0)
      if (val > 0) entry.activeDays += 1
    }
    const list = WEEKDAY_ORDER.map((wd) => {
      const entry = map.get(wd)!
      return {
        weekday: wd,
        label: weekdayMap[wd],
        rawTokens: entry.rawTokens,
        activeDays: entry.activeDays,
        sessions: entry.sessions,
      }
    })
    let max = 0
    let pIdx = -1
    list.forEach((b, idx) => {
      if (b.rawTokens > max) {
        max = b.rawTokens
        pIdx = idx
      }
    })
    return { buckets: list, maxTokens: max, peakIdx: pIdx }
  }, [days, weekdayMap])

  if (maxTokens <= 0) {
    return (
      <div className="flex h-32 items-center justify-center text-xs text-muted-foreground">
        暂无星期活跃分布记录
      </div>
    )
  }

  const active = hoveredDayIdx !== null ? buckets[hoveredDayIdx] : peakIdx >= 0 ? buckets[peakIdx] : null

  return (
    <div
      className="flex h-full flex-col justify-between gap-2"
      onMouseLeave={() => setHoveredDayIdx(null)}
    >
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span data-i18n-ignore="true">
          {isEnglish
            ? hoveredDayIdx !== null
              ? active?.label
              : `Peak · ${active?.label ?? "-"}`
            : hoveredDayIdx !== null
              ? `周${active?.label}`
              : `峰值 · 周${active?.label ?? "-"}`}
        </span>
        {active && (
          <span data-i18n-ignore="true" className="font-mono tabular-nums">
            {formatCompactTokens(active.rawTokens)} ·{" "}
            {isEnglish ? `${active.activeDays}d` : `${active.activeDays} 天`}
          </span>
        )}
      </div>

      <div className="flex h-[88px] items-end gap-2 pt-1">
        {buckets.map((bucket, idx) => {
          const pct = maxTokens > 0 ? Math.max(bucket.rawTokens > 0 ? 8 : 0, (bucket.rawTokens / maxTokens) * 100) : 0
          const isPeak = idx === peakIdx
          const isHovered = idx === hoveredDayIdx
          const isDimmed = hoveredDayIdx !== null && !isHovered
          return (
            <button
              key={bucket.weekday}
              type="button"
              aria-label={
                isEnglish
                  ? `${bucket.label}: ${formatCompactTokens(bucket.rawTokens)} tokens`
                  : `周${bucket.label}: ${formatCompactTokens(bucket.rawTokens)} Token`
              }
              onMouseEnter={() => setHoveredDayIdx(idx)}
              onFocus={() => setHoveredDayIdx(idx)}
              onBlur={() => setHoveredDayIdx(null)}
              className="flex h-full min-w-0 flex-1 cursor-pointer flex-col items-center justify-end gap-1.5 outline-none"
            >
              <div className="flex w-full flex-1 items-end justify-center">
                <span
                  className={cn(
                    "w-full max-w-6 rounded-t-md transition-[height,opacity,background-color] duration-150",
                    isPeak || isHovered ? "bg-chart-1" : "bg-chart-1/40",
                    bucket.rawTokens === 0 && "h-1 bg-muted",
                    isDimmed && "opacity-45"
                  )}
                  style={bucket.rawTokens > 0 ? { height: `${pct}%` } : undefined}
                />
              </div>
              <span
                data-i18n-ignore="true"
                className={cn(
                  "text-[10px] leading-none",
                  isPeak || isHovered ? "font-medium text-foreground" : "text-muted-foreground"
                )}
              >
                {bucket.label}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
})

interface HeatmapCell {
  date: string
  rawTokens: number
  effectiveTokens: number
  sessionCount: number
  level: 0 | 1 | 2 | 3 | 4
  empty?: boolean
}

const HEATMAP_LEVEL_CLASSES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: "bg-muted",
  1: "bg-chart-2/25",
  2: "bg-chart-2/50",
  3: "bg-chart-2/75",
  4: "bg-chart-2",
}

const WEEKDAY_LABELS_ZH = ["", "一", "", "三", "", "五", ""]
const WEEKDAY_LABELS_EN = ["", "Mon", "", "Wed", "", "Fri", ""]
const MONTH_LABELS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/**
 * 365 天活跃日历热力图：
 * - 按分位数动态划分 5 档热度，采用主题语义色 --chart-2 阶梯透明度，亮/暗模式一致；
 * - 单一悬停状态回传给父级头部信息栏，避免为 366 个单元格挂载独立浮层造成 DOM 负担。
 */
export const UsageActivityHeatmap = React.memo(function UsageActivityHeatmap({
  days,
  onHoverDay,
}: {
  days: UsageDailyActivityPoint[]
  onHoverDay?: (day: UsageDailyActivityPoint | null) => void
}) {
  const { isEnglish } = useI18n()
  const [activeDate, setActiveDate] = React.useState<string | null>(null)
  const weekdayLabels = isEnglish ? WEEKDAY_LABELS_EN : WEEKDAY_LABELS_ZH

  const { weeks, monthLabels } = React.useMemo(() => {
    if (days.length === 0) {
      return { weeks: [] as HeatmapCell[][], monthLabels: [] as Array<{ col: number; label: string }> }
    }
    const nonZero = days
      .map((d) => Math.max(0, d.rawTokens || d.effectiveTokens || 0))
      .filter((v) => v > 0)
      .sort((a, b) => a - b)

    const quantile = (q: number) =>
      nonZero.length === 0 ? 0 : nonZero[Math.min(nonZero.length - 1, Math.floor(nonZero.length * q))]
    const q1 = quantile(0.25)
    const q2 = quantile(0.5)
    const q3 = quantile(0.8)

    const levelOf = (v: number): 0 | 1 | 2 | 3 | 4 => {
      if (v <= 0) return 0
      if (v <= q1) return 1
      if (v <= q2) return 2
      if (v <= q3) return 3
      return 4
    }

    const firstDate = new Date(`${days[0].date}T00:00:00`)
    const leadingEmpty = Number.isFinite(firstDate.getTime()) ? firstDate.getDay() : 0
    const padded: HeatmapCell[] = []
    for (let i = 0; i < leadingEmpty; i += 1) {
      padded.push({
        date: `pad-${i}`,
        rawTokens: 0,
        effectiveTokens: 0,
        sessionCount: 0,
        level: 0,
        empty: true,
      })
    }
    for (const day of days) {
      const val = Math.max(0, day.rawTokens || day.effectiveTokens || 0)
      padded.push({
        date: day.date,
        rawTokens: day.rawTokens,
        effectiveTokens: day.effectiveTokens,
        sessionCount: day.sessionCount,
        level: levelOf(val),
      })
    }

    // 补齐末周尾格为完整 7 行，确保左侧星期刻度与网格 7 行像素级对齐
    while (padded.length % 7 !== 0) {
      padded.push({
        date: `pad-tail-${padded.length}`,
        rawTokens: 0,
        effectiveTokens: 0,
        sessionCount: 0,
        level: 0,
        empty: true,
      })
    }

    const columns: HeatmapCell[][] = []
    for (let i = 0; i < padded.length; i += 7) {
      columns.push(padded.slice(i, i + 7))
    }

    const months: Array<{ col: number; label: string }> = []
    let lastMonth = ""
    columns.forEach((col, colIdx) => {
      const firstReal = col.find((c) => !c.empty)
      if (!firstReal) return
      const ym = firstReal.date.slice(0, 7)
      const monthNum = Number(firstReal.date.slice(5, 7))
      if (ym !== lastMonth && Number.isFinite(monthNum)) {
        // 避免首尾两列标签挤在一起
        const prev = months[months.length - 1]
        if (!prev || colIdx - prev.col >= 3) {
          months.push({
            col: colIdx,
            label: isEnglish ? MONTH_LABELS_EN[monthNum - 1] || `${monthNum}` : `${monthNum}月`,
          })
          lastMonth = ym
        }
      }
    })

    return { weeks: columns, monthLabels: months }
  }, [days, isEnglish])

  if (weeks.length === 0) {
    return (
      <Empty className="border-0 py-8">
        <EmptyHeader>
          <EmptyTitle className="text-sm">暂无年度活跃记录</EmptyTitle>
          <EmptyDescription>近一年有会话用量记录后会在此展示活跃分布。</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  const monthByCol = new Map(monthLabels.map((m) => [m.col, m.label]))

  const handleEnter = (cell: HeatmapCell) => {
    if (cell.empty) return
    setActiveDate(cell.date)
    onHoverDay?.({
      date: cell.date,
      rawTokens: cell.rawTokens,
      effectiveTokens: cell.effectiveTokens,
      sessionCount: cell.sessionCount,
    })
  }

  const handleLeave = () => {
    setActiveDate(null)
    onHoverDay?.(null)
  }

  const gridStyle: React.CSSProperties = {
    gridTemplateColumns: `repeat(${weeks.length}, minmax(10px, 1fr))`,
  }

  return (
    <div className="flex min-w-0 flex-col gap-2" onMouseLeave={handleLeave}>
      <div className="scroll-fade-x overflow-x-auto">
        {/* 宽屏按周数自适应铺满整张卡片，四周留安全内边距避免边缘方格放大时撑出滚动条 */}
        <div className="flex w-full min-w-[680px] flex-col gap-1.5 px-1.5 pt-1 pb-1.5">
          {/* 月份刻度行 */}
          <div className="grid items-center gap-[3px] pl-[22px]" style={gridStyle}>
            {weeks.map((_, colIdx) => (
              <span
                key={colIdx}
                data-i18n-ignore="true"
                className="overflow-visible text-[10px] leading-none whitespace-nowrap text-muted-foreground"
              >
                {monthByCol.get(colIdx) ?? ""}
              </span>
            ))}
          </div>

          {/* 7 行 × N 周自适应方格网格 */}
          <div className="flex items-stretch gap-1.5">
            <div className="grid w-4 shrink-0 grid-rows-7 gap-[3px] text-right text-[10px] leading-none text-muted-foreground">
              {weekdayLabels.map((label, idx) => (
                <span key={idx} data-i18n-ignore="true" className="flex items-center justify-end">
                  {label}
                </span>
              ))}
            </div>
            <div className="grid min-w-0 flex-1 gap-[3px]" style={gridStyle}>
              {weeks.map((col, colIdx) => (
                <div key={colIdx} className="grid grid-rows-7 gap-[3px]">
                  {col.map((cell) =>
                    cell.empty ? (
                      <span
                        key={cell.date}
                        className="aspect-square w-full"
                        aria-hidden="true"
                      />
                    ) : (
                      <button
                        key={cell.date}
                        type="button"
                        aria-label={
                          isEnglish
                            ? `${cell.date}: ${formatCompactTokens(cell.rawTokens)} tokens`
                            : `${cell.date}: ${formatCompactTokens(cell.rawTokens)} Token`
                        }
                        onMouseEnter={() => handleEnter(cell)}
                        onFocus={() => handleEnter(cell)}
                        onBlur={handleLeave}
                        className={cn(
                          "relative aspect-square w-full cursor-pointer rounded-[2.5px] transition-transform outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring",
                          HEATMAP_LEVEL_CLASSES[cell.level],
                          activeDate === cell.date && "z-10 scale-110 ring-1 ring-foreground/60"
                        )}
                      />
                    )
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 热度图例 */}
      <div className="flex items-center justify-end gap-1.5 text-[11px] text-muted-foreground">
        <span>低</span>
        {([0, 1, 2, 3, 4] as const).map((lv) => (
          <span key={lv} className={cn("size-2.5 rounded-[2px]", HEATMAP_LEVEL_CLASSES[lv])} />
        ))}
        <span>高</span>
      </div>
    </div>
  )
})
