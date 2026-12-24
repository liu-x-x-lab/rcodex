import { useEffect, useState } from "react"
import { TrophyIcon } from "lucide-react"
import { useI18n } from "@/lib/i18n"
import { canSuggestJoin } from "@/lib/leaderboard"
import { leaderboardApi } from "@/lib/leaderboard-api"
import {
  LeaderboardProfileDialog,
  RankPreview,
} from "./leaderboard-profile-dialog"
import { Button } from "./ui/button"
import { toast } from "./ui/toast"

const key = "rcodex.console.leaderboard.optinBannerDismissed"

function dismissed() {
  try {
    return localStorage.getItem(key) === "1"
  } catch {
    return false
  }
}

// 仅个人统计挂载。独立请求，不阻塞用量加载，也不缓存榜单中的其他用户名片。
export function LeaderboardOptInBanner({
  viewBoard,
}: {
  viewBoard: () => void
}) {
  const { t } = useI18n()
  const [hint, setHint] = useState<{
    enable: boolean
    rank?: number | null
    percent?: number | null
  }>()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (dismissed()) return
    const controller = new AbortController()
    const { signal } = controller
    void leaderboardApi
      .board("today", 1, signal)
      .then((board) => {
        if (signal.aborted || !canSuggestJoin(board) || dismissed()) return
        setHint({
          enable: !board.telemetryEnabled,
          rank: board.me?.simulatedRank,
          percent: board.me?.beatPercent,
        })
      })
      .catch(() => {
        /* 离线时只显示本地统计。 */
      })
    return () => controller.abort()
  }, [])
  if (!hint) return null
  const preview =
    !hint.enable && (hint.rank != null || hint.percent != null) ? (
      <RankPreview today rank={hint.rank} percent={hint.percent} />
    ) : null
  function dismiss() {
    setHint(undefined)
    try {
      localStorage.setItem(key, "1")
    } catch {
      /* 禁用存储时本次仍收起。 */
    }
  }
  return (
    <>
      <div className="relative flex flex-wrap items-center justify-between gap-3 overflow-hidden rounded-xl bg-card px-4 py-3 pl-4.5 shadow-[var(--surface-shadow)]">
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 w-[2.5px] bg-[var(--brand-dot)]"
        />
        <div className="flex min-w-0 flex-1 basis-60 items-center gap-2.5 text-sm">
          <TrophyIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-[var(--brand-dot)]"
          />
          <span className="min-w-0 text-foreground tabular-nums">
            {preview ??
              t(
                hint.enable
                  ? "开启匿名统计并加入公开榜，查看全网排名与成就"
                  : "匿名统计已开启，加入公开榜解锁排名与成就"
              )}
          </span>
        </div>
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5">
          <Button type="button" size="sm" variant="ghost" onClick={dismiss}>
            {t("暂不加入")}
          </Button>
          <Button type="button" size="sm" onClick={() => setOpen(true)}>
            {t(hint.enable ? "开启并加入公开榜" : "加入公开榜")}
          </Button>
        </div>
      </div>
      {open && (
        <LeaderboardProfileDialog
          editing={false}
          enableTelemetry={hint.enable}
          previewHint={preview}
          close={(saved) => {
            setOpen(false)
            if (!saved) return
            setHint(undefined)
            toast.add({
              type: "success",
              title: t("已加入公开榜"),
              actionProps: { children: t("查看排行榜"), onClick: viewBoard },
            })
          }}
        />
      )}
    </>
  )
}
