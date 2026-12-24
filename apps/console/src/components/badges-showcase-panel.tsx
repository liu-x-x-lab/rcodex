import { useState } from "react"
import { PinIcon } from "lucide-react"

import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogHeader,
  DialogDescription,
} from "@/components/ui/dialog"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { MasteryBadgeIcon } from "./badges/v3/mastery-badge-icon"
import { ChallengeBadgeIcon } from "./badges/v3/challenge-badge-icon"
import { numeral } from "@/lib/leaderboard"
import { type Showcase, type Medal } from "@/lib/leaderboard-api"
import { togglePin } from "@/lib/leaderboard"
import { cn } from "@/lib/utils"

function earned(m: Medal) {
  return "stages" in m ? m.stage > 0 : m.unlocked
}
function art(m: Medal, size: number) {
  return "stages" in m ? (
    <MasteryBadgeIcon id={m.id} name={m.name} stage={m.stage} size={size} />
  ) : (
    <ChallengeBadgeIcon
      id={m.id}
      name={m.name}
      locked={!m.unlocked}
      size={size}
    />
  )
}
function progress(m: Medal) {
  const ratio = "stages" in m ? m.progressRatio : m.progress.ratio
  return (
    <div className="grid w-full gap-2 text-center text-xs text-muted-foreground tabular-nums">
      <span>
        {"stages" in m ? (
          m.progressLabel
        ) : m.unlocked ? (
          <>{m.unlockRate}% 达成</>
        ) : (
          m.progress.label
        )}
      </span>
      <div className="h-0.5 bg-muted">
        <div
          className="h-full bg-primary"
          style={{ width: 100 * Math.max(0, Math.min(1, ratio)) + "%" }}
        />
      </div>
    </div>
  )
}
const filters = { all: "全部", earned: "已解锁", locked: "未解锁" }
export function BadgesShowcasePanel({
  data,
  readOnly,
  update,
  selected,
  select,
}: {
  data: Showcase
  readOnly: boolean
  update: (ids: string[]) => void
  selected: string | null
  select: (id: string | null) => void
}) {
  const [filter, setFilter] = useState("all")
  const ids = data.equippedIds
  const detail = [...data.masteryBadges, ...data.challengeBadges].find(
    (m) => m.id === selected
  )
  function pin(m: Medal) {
    if (readOnly || !earned(m)) return
    const next = togglePin(ids, m.id)
    if (!next) {
      toast.add({ type: "warning", title: "最多展示 3 枚，请先取消一枚" })
      return
    }
    update(next)
  }
  function grid(items: Medal[], mastery: boolean) {
    const visible = items.filter(
      (m) => filter === "all" || earned(m) === (filter === "earned")
    )
    if (!visible.length) return null
    return (
      <section>
        <h2 className="mb-2 px-1 text-xs text-muted-foreground">
          {mastery ? "进化主章" : "复合挑战"}
        </h2>
        <div
          className={cn(
            "grid grid-cols-2 gap-3 sm:grid-cols-3",
            mastery ? "lg:grid-cols-5" : "lg:grid-cols-6"
          )}
        >
          {visible.map((m) => {
            const pinned = ids.includes(m.id)
            return (
              <div
                key={m.id}
                className="group relative flex min-w-0 rounded-xl bg-card"
              >
                <button
                  className="flex w-full flex-col items-center gap-2 rounded-xl p-4 hover:bg-muted/30"
                  onClick={() => select(m.id)}
                >
                  {art(m, 72)}
                  <strong className="mb-auto text-sm">
                    {m.name}{" "}
                    {"stages" in m && (
                      <span className="font-serif">{numeral[m.stage]}</span>
                    )}
                  </strong>
                  {progress(m)}
                </button>
                {earned(m) && (
                  <button
                    type="button"
                    aria-label={pinned ? "取消展示" : "在榜单展示"}
                    aria-pressed={pinned}
                    disabled={readOnly}
                    onClick={() => pin(m)}
                    className={cn(
                      "absolute top-1 right-1 rounded-lg p-2 hover:bg-muted",
                      pinned
                        ? "text-primary"
                        : "text-muted-foreground group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:hover)]:opacity-0"
                    )}
                  >
                    <PinIcon
                      className={cn("size-4", pinned && "fill-current")}
                    />
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </section>
    )
  }
  const masters = grid(data.masteryBadges, true)
  const challenges = grid(data.challengeBadges, false)
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm tabular-nums">
        <div>
          进化主章 {data.masteryUnlockedStages} / {data.masteryTotalStages} 阶 ·
          复合挑战 {data.challengeUnlocked} / {data.challengeTotal} · 榜单展示{" "}
          {ids.length} / 3
        </div>
        <ToggleGroup
          className="rounded-lg bg-muted p-1"
          value={[filter]}
          onValueChange={(v) => {
            if (v[0]) setFilter(v[0])
          }}
        >
          {Object.entries(filters).map(([key, label]) => (
            <ToggleGroupItem
              className="text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
              key={key}
              value={key}
            >
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {masters}
      {challenges}
      {!masters && !challenges && (
        <p className="p-8 text-center text-muted-foreground">
          暂无符合条件的徽章
        </p>
      )}
      {detail && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) select(null)
          }}
        >
          <DialogContent className="max-h-[90dvh] overflow-auto border-0 bg-card ring-0 sm:max-w-md">
            <DialogHeader className="items-center">
              {art(detail, 108)}
              <DialogTitle>
                {detail.name} {"stages" in detail && numeral[detail.stage]}
              </DialogTitle>
              <DialogDescription>{detail.description}</DialogDescription>
            </DialogHeader>
            {progress(detail)}
            {"stages" in detail && (
              <ol className="grid gap-1 rounded-xl bg-muted p-3">
                {detail.stages.map((s) => (
                  <li
                    key={s.stage}
                    className={cn(
                      "flex items-center gap-2 rounded-lg px-2 py-1 text-xs",
                      s.stage === detail.stage
                        ? "bg-card"
                        : !s.reached && "text-muted-foreground"
                    )}
                  >
                    <MasteryBadgeIcon
                      id={detail.id}
                      stage={s.stage}
                      size={32}
                    />
                    <b className="w-5 font-serif">{s.numeral}</b>
                    {s.materialName}
                    <span className="ml-auto text-right tabular-nums">
                      {s.targetLabel}
                      {s.reached && " ✓"}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {detail.ruleHint !== detail.description && (
              <p className="text-sm">{detail.ruleHint}</p>
            )}
            <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
              <span>{detail.unlockRate}% 达成</span>
              {detail.unlockedAt && (
                <span>
                  解锁于 {new Date(detail.unlockedAt).toLocaleDateString()}
                </span>
              )}
            </div>
            {earned(detail) && (
              <label className="flex items-center justify-between gap-2 text-sm">
                在榜单展示
                <Switch
                  disabled={readOnly}
                  checked={ids.includes(detail.id)}
                  onCheckedChange={() => pin(detail)}
                />
              </label>
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
