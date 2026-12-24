import { useEffect, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog"
import { Button } from "./ui/button"
import { toast } from "./ui/toast"
import { RankEmblemIcon } from "./badges/v3/rank-emblem-icon"
import { FlowingCrownIcon } from "./badges/v3/flowing-crown-icon"
import { LeaderboardAvatar } from "./leaderboard-avatar"
import {
  leaderboardApi,
  type CrownStripItem,
  type RankStatusSummary,
} from "@/lib/leaderboard-api"
import { remainingTime } from "@/lib/leaderboard"
import { formatCompactTokens as compact } from "@/lib/usage-tokens"
import { GatewayApiError } from "@/lib/gateway-api"

const standards = [
  ["tier_origin", "启程", "初始段位"],
  ["tier_craftsman_ti", "精工", "≥ 1B"],
  ["tier_artisan_bronze", "匠师", "≥ 5B · 前 45%"],
  ["tier_chief_obsidian", "首席", "≥ 15B · 前 18%"],
  ["tier_grandmaster_vermilion", "宗师", "≥ 40B · 前 5%"],
  ["tier_singularity_gold", "奇点", "≥ 100B · 前 1% · 前 10 名"],
]
export function RankPanel({
  rank,
  visible,
  disabled,
  received,
  refresh,
}: {
  rank: RankStatusSummary
  visible: boolean
  disabled: boolean
  received: number
  refresh: (next?: RankStatusSummary) => void
}) {
  const [mode, set] = useState<"rank" | "freeze" | null>(null)
  const [busy, saving] = useState(false)
  const [now, tick] = useState(Date.now)
  const { freeze, warning } = rank
  const duration = freeze.active
    ? freeze.remainingMs
    : warning?.active
      ? warning.remainingMs
      : 0
  // 使用快照接收时间，切换标签或后台休眠不重置计时。到点仅请求一次权威结算。
  useEffect(() => {
    if (duration <= 0) return
    const timer = setInterval(
      () => {
        tick(Date.now())
        if (Date.now() >= received + duration) {
          clearInterval(timer)
          refresh()
        }
      },
      Math.min(30000, duration)
    )
    return () => clearInterval(timer)
  }, [received, duration, refresh])
  const left = remainingTime(duration - Math.max(0, now - received))
  async function confirm() {
    if (busy || disabled || freeze.active || !freeze.quotaRemaining) return
    saving(true)
    try {
      const res = await leaderboardApi.freeze()
      refresh(res.rank)
      set(null)
    } catch (e) {
      toast.add({
        type: "error",
        title:
          e instanceof GatewayApiError && e.status === 409
            ? "冻结状态已变化，请查看剩余额度"
            : "未能确认冻结结果，请刷新查看",
      })
      set(null)
      refresh()
    } finally {
      saving(false)
    }
  }
  return (
    <div className="flex w-full flex-wrap items-center gap-3">
      <button
        type="button"
        className="flex items-center gap-2 rounded-lg text-left hover:bg-muted"
        onClick={() => set("rank")}
      >
        <RankEmblemIcon id={rank.tierId} size={48} warning={warning?.active} />
        <span className="grid gap-1">
          <strong>
            {!visible && "模拟段位 · "}
            {rank.tierName}
          </strong>
          <span className="text-xs tabular-nums text-muted-foreground">
            近 7 天 {compact(rank.rolling7dTokens)}
            {rank.percentileTop != null && <> · 前 {Number(rank.percentileTop.toFixed(1))}%</>}
          </span>
          {rank.nextTierGapTokens != null && (
            <span className="h-0.5 bg-muted">
              <span
                className="block h-full bg-primary"
                style={{
                  width:
                    (100 * rank.rolling7dTokens) /
                      Math.max(
                        1,
                        rank.rolling7dTokens + rank.nextTierGapTokens
                      ) +
                    "%",
                }}
              />
            </span>
          )}
        </span>
      </button>
      {rank.nextTierName && (
        <span className="text-xs text-muted-foreground">
          {rank.nextTierName}
          {!!rank.nextTierGapTokens && (
            <> · 还差 {compact(rank.nextTierGapTokens)}</>
          )}
        </span>
      )}
      {visible && (
        <div className="ml-auto">
          {freeze.active ? (
            <span className="rounded-lg bg-info-soft p-2 text-info-foreground">
              休假冻结中 · {left}
            </span>
          ) : (
            <Button
              variant="secondary"
              disabled={disabled || busy || !freeze.quotaRemaining}
              onClick={() => set("freeze")}
            >
              休假冻结 ({freeze.quotaRemaining})
            </Button>
          )}
        </div>
      )}
      {warning?.active && (
        <div
          role="status"
          className="w-full rounded-lg bg-warning-soft px-3 py-2 text-warning-foreground"
        >
          {rank.tierName}保级预警 · {freeze.active ? "倒计时已暂停" : left} ·{" "}
          {warning.reason}
          {warning.gapTokens > 0 && <> · 还差 {compact(warning.gapTokens)}</>}
        </div>
      )}
      <Dialog
        open={!!mode}
        onOpenChange={(v) => {
          if (!v && !busy) set(null)
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-auto border-0 bg-card ring-0">
          {mode === "freeze" ? (
            <>
              <DialogTitle>开启休假冻结？</DialogTitle>
              <DialogDescription>
                本月剩余 {freeze.quotaRemaining} / {freeze.quotaTotal} 天
              </DialogDescription>
              <p>
                暂停保级倒计时和降段 24 小时。确认后立即扣除一天，不可撤回。
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => set(null)}
                >
                  取消
                </Button>
                <Button
                  disabled={
                    busy || disabled || freeze.active || !freeze.quotaRemaining
                  }
                  onClick={confirm}
                >
                  确认冻结
                </Button>
              </div>
            </>
          ) : (
            <>
              <DialogTitle>段位标准</DialogTitle>
              <DialogDescription>近 7 天用量与全网排名</DialogDescription>
              {standards.map(([id, name, rule]) => (
                <div key={id} className="flex items-center gap-2 text-sm">
                  <RankEmblemIcon id={id} size={34} />
                  <strong>{name}</strong>
                  <span className="ml-auto text-right text-xs">{rule}</span>
                </div>
              ))}
              <h3>赛季履历</h3>
              {rank.seasonHistory.length ? (
                rank.seasonHistory.map((s) => (
                  <div className="flex items-center gap-2" key={s.month}>
                    {s.month}
                    <RankEmblemIcon id={s.peakTierId} size={24} />
                    {s.peakTierName}
                  </div>
                ))
              ) : (
                <p>暂无赛季记录</p>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

export function Crowns({ items }: { items: CrownStripItem[] }) {
  const [id, pick] = useState("")
  const detail = items.find((c) => c.id === id)
  if (!items.length) return null
  return (
    <section>
      <h2 className="mb-2 px-1 text-xs text-muted-foreground">全服流动王冠</h2>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {items.map((c) => {
          const first = c.holders.find((h) => h.isMe) ?? c.holders[0]
          return (
            <button
              key={c.id}
              className="flex min-w-0 flex-col items-center gap-1 rounded-xl bg-card p-3 text-sm hover:bg-muted"
              onClick={() => pick(c.id)}
            >
              <FlowingCrownIcon id={c.id} size={56} />
              <strong>{c.name}</strong>
              <bdi data-i18n-ignore className="max-w-full truncate">
                {first?.displayName || "--"}
              </bdi>
              <span className="text-xs text-muted-foreground">
                {first?.metricLabel || "暂无持有者"}
                {first?.isMe && <> · 持有中</>}
              </span>
            </button>
          )
        })}
      </div>
      {detail && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) pick("")
          }}
        >
          <DialogContent className="max-h-[85dvh] overflow-auto border-0 bg-card ring-0">
            <FlowingCrownIcon id={detail.id} size={108} />
            <DialogTitle>{detail.name}</DialogTitle>
            <DialogDescription>{detail.ruleText}</DialogDescription>
            {!detail.holders.length && <p>暂无持有者</p>}
            {detail.holders.map((h) => (
              <div className="flex items-center gap-2 text-sm" key={h.slot}>
                #{h.slot}
                <LeaderboardAvatar
                  top
                  user={{ ...h, avatarUrl: h.avatarUrl ?? null }}
                />
                <bdi data-i18n-ignore className="truncate">
                  {h.displayName}
                </bdi>
                {h.isMe && "我"}
                <span className="ml-auto shrink-0">{h.metricLabel}</span>
              </div>
            ))}
            {detail.myHistory && (
              <div className="grid gap-2 rounded-xl bg-muted p-4 text-sm">
                {detail.myHistory.holding
                  ? "持有中"
                  : detail.myHistory.gapToSeatLabel && (
                      <span>距入席还差 {detail.myHistory.gapToSeatLabel}</span>
                    )}
                <strong>永久碑文</strong>
                <span>
                  曾持有 {detail.myHistory.heldCount} 次 · 最长{" "}
                  {detail.myHistory.bestDays} 天
                </span>
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}
