import { LeaderboardAvatar } from "./leaderboard-avatar"
import { useRef, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Sculpture } from "./badges/v3/sculpture"
import { RankEmblemIcon } from "./badges/v3/rank-emblem-icon"
import { FlowingCrownIcon } from "./badges/v3/flowing-crown-icon"
import { cn } from "@/lib/utils"
import type { Board, Stats, RankRow } from "@/lib/leaderboard-api"
import { pageCount, cachePercent } from "@/lib/leaderboard"
import { formatCompactTokens as compact } from "@/lib/usage-tokens"

const metals = [
  "text-[#B8891E] dark:text-[#E6BF63]",
  "text-[#6B7280] dark:text-[#CBD5E1]",
  "text-[#A0522D] dark:text-[#DCA07A]",
]
export function Developer({
  user,
  top = false,
}: {
  top?: boolean
  user: Stats | RankRow
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      {user.heldCrownIds?.length > 0 && (
        <span className="grid shrink-0 grid-cols-1 sm:flex">
          {user.heldCrownIds.slice(0, 4).map((id) => (
            <FlowingCrownIcon id={id} key={id} size={16} />
          ))}
        </span>
      )}
      <LeaderboardAvatar user={user} top={top} />
      <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        <bdi
          data-i18n-ignore="true"
          className="truncate font-medium"
          title={user.displayName}
        >
          {user.displayName}
        </bdi>
        <span className="inline-flex max-w-full flex-wrap items-center gap-1">
          {"rankTierId" in user && (
            <RankEmblemIcon
              id={user.rankTierId}
              name={user.rankTierName}
              warning={user.rankWarning}
              size={20}
            />
          )}
          {user.equippedBadges.slice(0, 3).map((m) => (
            <Sculpture
              size={18}
              stage={m.stage}
              key={m.id}
              id={m.id}
              name={m.name}
            />
          ))}
        </span>
      </div>
    </div>
  )
}
export function LeaderboardTable({
  board,
  go,
  locate,
}: {
  board: Board
  go: (page: number) => void
  locate: boolean
}) {
  const mine = useRef<HTMLTableRowElement>(null)
  useEffect(() => {
    if (locate) mine.current?.scrollIntoView({ block: "center" })
  }, [board, locate])
  const pages = pageCount(board.publicCount)
  return (
    <div className="overflow-hidden rounded-xl bg-card px-4">
      <table className="w-full table-fixed text-right text-sm tabular-nums">
        <thead className="h-10 text-xs text-muted-foreground">
          <tr>
            <th className="w-12 text-center sm:w-16">排名</th>
            <th className="text-left">开发者</th>
            <th className="w-24 pr-4 sm:w-44">总 Token</th>
            <th className="hidden w-24 pr-4 sm:table-cell">缓存命中</th>
            <th className="hidden w-24 pr-5 md:table-cell">连胜</th>
          </tr>
        </thead>
        <tbody>
          {board.items.map((row) => {
            const top = row.rank <= 3
            const rate = row.cacheHitRate
            return (
              <tr
                key={row.rank}
                ref={row.isMe ? mine : null}
                className={cn(
                  "[&:not(:last-child)>td]:border-b [&:not(:last-child)>td]:border-border/40",
                  top ? "h-[60px] text-[15px]" : "h-[52px]",
                  row.isMe &&
                    "bg-[var(--brand-dot)]/[0.045] shadow-[inset_2px_0_var(--brand-dot)] dark:bg-[var(--brand-dot)]/[0.075]"
                )}
              >
                <td
                  className={cn(
                    "text-center font-mono",
                    top ? metals[row.rank - 1] : "text-muted-foreground"
                  )}
                >
                  <span className="relative">
                    {top && (
                      <span className="absolute top-1/2 -left-2 size-1 -translate-y-1/2 rounded-full bg-current" />
                    )}
                    {String(row.rank).padStart(2, "0")}
                  </span>
                </td>
                <td className="text-left">
                  <div className="flex items-center gap-2">
                    <Developer user={row} top={top} />
                    {row.isMe && (
                      <span className="shrink-0 rounded bg-muted px-1 text-xs">
                        我
                      </span>
                    )}
                  </div>
                </td>
                <td
                  className="pr-4 font-mono font-semibold"
                  title={row.totalTokens.toLocaleString()}
                >
                  {compact(row.totalTokens)}
                  <div className="mt-1 ml-auto h-0.5 w-3/4 bg-muted">
                    <div
                      className="h-full bg-foreground/40"
                      style={{
                        width:
                          Math.min(
                            100,
                            (100 * row.totalTokens) /
                              Math.max(1, board.maxTokensInBoard)
                          ) + "%",
                      }}
                    />
                  </div>
                </td>
                <td
                  className={cn(
                    "hidden pr-4 font-mono sm:table-cell",
                    rate != null && rate >= 0.7 && "text-success-foreground",
                    rate != null && rate < 0.4 && "text-warning-foreground"
                  )}
                >
                  {cachePercent(rate)}
                </td>
                <td className="hidden pr-5 font-mono text-muted-foreground md:table-cell">
                  {row.streakDays ? <>{row.streakDays} 天</> : "--"}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {!board.items.length && (
        <p className="p-8 text-center text-sm text-muted-foreground">
          暂无公开排名
        </p>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-center gap-4 p-3 text-sm">
          <Button
            variant="secondary"
            disabled={board.page <= 1}
            onClick={() => go(board.page - 1)}
          >
            上一页
          </Button>
          {board.page} / {pages}
          <Button
            variant="secondary"
            disabled={board.page >= pages}
            onClick={() => go(board.page + 1)}
          >
            下一页
          </Button>
        </div>
      )}
    </div>
  )
}
