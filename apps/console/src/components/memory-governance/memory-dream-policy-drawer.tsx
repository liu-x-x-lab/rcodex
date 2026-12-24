import * as React from "react"
import { LockIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import type { DreamConfig, MemoryScope } from "@/lib/memory-api"
import {
  DEFAULT_DREAM_CONFIG,
  DREAM_BUDGET_OPTIONS,
  DREAM_GRAY_ZONE_MAX_BOUND,
  DREAM_GRAY_ZONE_MIN_BOUND,
  DREAM_INCREMENTAL_TRIGGER_OPTIONS,
  DREAM_MAX_CLUSTERS_OPTIONS,
  DREAM_RETENTION_OPTIONS,
  DREAM_SCHEDULE_OPTIONS,
  DREAM_SCOPE_OPTIONS,
  clampDreamThresholds,
  formatDreamTokenCompact,
  resolveDreamScheduleTime,
} from "./memory-dream-helpers"

export function DreamPolicyDrawer({
  open,
  config,
  resolvedModelLabel,
  saving,
  disabledSave,
  onOpenChange,
  onPreviewThresholds,
  onSave,
}: {
  open: boolean
  config: DreamConfig
  resolvedModelLabel: string
  saving: boolean
  disabledSave?: boolean
  onOpenChange: (open: boolean) => void
  onPreviewThresholds: (thresholds: { grayZoneMin: number; autoMergeMin: number } | null) => void
  onSave: (nextConfig: DreamConfig) => Promise<void>
}) {
  const [draft, setDraft] = React.useState<DreamConfig>(config)

  React.useEffect(() => {
    if (open) {
      const clampedLow = Math.min(
        DREAM_GRAY_ZONE_MAX_BOUND,
        Math.max(DREAM_GRAY_ZONE_MIN_BOUND, config.grayZoneMin),
      )
      setDraft({
        ...DEFAULT_DREAM_CONFIG,
        ...config,
        grayZoneMin: Number(clampedLow.toFixed(2)),
        scheduleTime: resolveDreamScheduleTime(config),
        scopes: [...(config.scopes ?? DEFAULT_DREAM_CONFIG.scopes ?? [])],
      })
      onPreviewThresholds(null)
    }
  }, [config, onPreviewThresholds, open])

  const scheduleTime = resolveDreamScheduleTime(draft)
  const currentBudget = draft.dailyTokenBudget ?? DEFAULT_DREAM_CONFIG.dailyTokenBudget ?? 120_000
  const currentRetention = draft.retentionDays ?? DEFAULT_DREAM_CONFIG.retentionDays ?? 30
  const currentIncremental =
    draft.minIncrementalTrigger ?? DEFAULT_DREAM_CONFIG.minIncrementalTrigger ?? 20
  const currentScopes = draft.scopes ?? DEFAULT_DREAM_CONFIG.scopes ?? []

  const scheduleItems = React.useMemo(
    () =>
      Object.fromEntries(
        Array.from(new Set([...DREAM_SCHEDULE_OPTIONS, scheduleTime])).map((t) => [t, t]),
      ),
    [scheduleTime],
  )

  const clusterLimitItems = React.useMemo(
    () =>
      Object.fromEntries(
        Array.from(new Set([...DREAM_MAX_CLUSTERS_OPTIONS, draft.maxClustersPerRun]))
          .sort((a, b) => a - b)
          .map((n) => [String(n), `${n} 组`]),
      ),
    [draft.maxClustersPerRun],
  )

  const incrementalItems = React.useMemo(
    () =>
      Object.fromEntries(
        Array.from(new Set([...DREAM_INCREMENTAL_TRIGGER_OPTIONS, currentIncremental])).map((n) => [
          String(n),
          `${n} 条`,
        ]),
      ),
    [currentIncremental],
  )

  const budgetItems = React.useMemo(
    () =>
      Object.fromEntries(
        Array.from(new Set([...DREAM_BUDGET_OPTIONS, currentBudget])).map((val) => [
          String(val),
          `${formatDreamTokenCompact(val)} tok`,
        ]),
      ),
    [currentBudget],
  )

  const retentionItems = React.useMemo(
    () =>
      Object.fromEntries(
        Array.from(new Set([...DREAM_RETENTION_OPTIONS, currentRetention])).map((days) => [
          String(days),
          `${days} 天`,
        ]),
      ),
    [currentRetention],
  )

  const handleThresholdChange = (changed: "low" | "high", nextValue: number) => {
    const next = clampDreamThresholds(
      changed,
      nextValue,
      draft.grayZoneMin,
      draft.autoMergeMin,
    )
    setDraft((prev) => ({
      ...prev,
      grayZoneMin: next.grayZoneMin,
      autoMergeMin: next.autoMergeMin,
    }))
    onPreviewThresholds(next)
  }

  const toggleScope = (scope: MemoryScope, checked: boolean) => {
    setDraft((prev) => {
      const list = prev.scopes ?? []
      const has = list.includes(scope)
      if (checked && !has) {
        return { ...prev, scopes: [...list, scope] }
      }
      if (!checked && has) {
        return { ...prev, scopes: list.filter((s) => s !== scope) }
      }
      return prev
    })
  }

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      onPreviewThresholds(null)
    }
    onOpenChange(nextOpen)
  }

  return (
    <Sheet open={open} onOpenChange={handleClose}>
      <SheetContent
        side="right"
        showCloseButton={!saving}
        className="tonal-form bg-background w-full sm:max-w-[440px] p-0 flex flex-col gap-0"
      >
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle className="text-sm font-semibold">整理设置</SheetTitle>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* 1. 触发策略 */}
          <div className="space-y-2">
            <div className="px-1 text-xs font-medium text-muted-foreground">触发策略</div>
            <div className="rounded-xl tonal-surface px-3.5 py-3 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs font-medium text-foreground">每日整理时间</div>
                <Select
                  value={scheduleTime}
                  items={scheduleItems}
                  onValueChange={(val) => {
                    if (!val) return
                    const hour = Number(val.split(":")[0])
                    setDraft((prev) => ({
                      ...prev,
                      scheduleTime: val,
                      scheduleHour: Number.isFinite(hour) ? hour : prev.scheduleHour,
                    }))
                  }}
                >
                  <SelectTrigger size="sm" className="w-24 text-xs tabular-nums">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.keys(scheduleItems).map((time) => (
                      <SelectItem key={time} value={time} className="text-xs tabular-nums">
                        {time}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="text-xs font-medium text-foreground">增量触发阈值</div>
                <Select
                  value={String(currentIncremental)}
                  items={incrementalItems}
                  onValueChange={(val) => {
                    if (val) setDraft((prev) => ({ ...prev, minIncrementalTrigger: Number(val) }))
                  }}
                >
                  <SelectTrigger size="sm" className="w-24 text-xs tabular-nums">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(incrementalItems).map(([val, label]) => (
                      <SelectItem key={val} value={val} className="text-xs tabular-nums">
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-foreground">仅空闲时触发</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    有活跃会话时顺延 15 分钟
                  </div>
                </div>
                <Switch
                  aria-label="仅空闲时触发"
                  checked={Boolean(draft.idleOnly ?? true)}
                  onCheckedChange={(checked) =>
                    setDraft((prev) => ({ ...prev, idleOnly: Boolean(checked) }))
                  }
                />
              </div>
            </div>
          </div>

          {/* 2. 相似度阈值 */}
          <div className="space-y-2">
            <div className="px-1 text-xs font-medium text-muted-foreground">相似度阈值</div>
            <div className="rounded-xl tonal-surface px-3.5 py-3 space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">模型复核下限</span>
                  <strong className="font-mono tabular-nums text-warning-foreground">
                    {draft.grayZoneMin.toFixed(2)}
                  </strong>
                </div>
                <input
                  type="range"
                  aria-label="模型复核下限"
                  min={DREAM_GRAY_ZONE_MIN_BOUND}
                  max={DREAM_GRAY_ZONE_MAX_BOUND}
                  step={0.01}
                  value={draft.grayZoneMin}
                  onChange={(e) => handleThresholdChange("low", Number(e.target.value))}
                  className="w-full cursor-pointer accent-primary"
                />
                <div className="text-xs text-muted-foreground">低于此值保持独立</div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">自动合并阈值</span>
                  <strong className="font-mono tabular-nums text-primary">
                    {draft.autoMergeMin.toFixed(2)}
                  </strong>
                </div>
                <input
                  type="range"
                  aria-label="自动合并阈值"
                  min={0.75}
                  max={0.96}
                  step={0.02}
                  value={draft.autoMergeMin}
                  onChange={(e) => handleThresholdChange("high", Number(e.target.value))}
                  className="w-full cursor-pointer accent-primary"
                />
              </div>
            </div>
          </div>

          {/* 3. 模型与处理上限 */}
          <div className="space-y-2">
            <div className="px-1 text-xs font-medium text-muted-foreground">模型与处理上限</div>
            <div className="rounded-xl tonal-surface px-3.5 py-3 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs font-medium text-foreground">单次最多合并组数</div>
                <Select
                  value={String(draft.maxClustersPerRun)}
                  items={clusterLimitItems}
                  onValueChange={(val) => {
                    if (val) setDraft((prev) => ({ ...prev, maxClustersPerRun: Number(val) }))
                  }}
                >
                  <SelectTrigger size="sm" className="w-24 text-xs tabular-nums">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(clusterLimitItems).map(([val, label]) => (
                      <SelectItem key={val} value={val} className="text-xs tabular-nums">
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="text-xs font-medium text-foreground">所用模型</div>
                <span
                  data-testid="dream-drawer-resolved-model"
                  className="inline-flex max-w-48 items-center truncate rounded-md bg-muted px-2.5 py-1 font-mono text-xs font-medium text-foreground/90"
                >
                  {resolvedModelLabel}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="text-xs font-medium text-foreground">每日 Token 预算</div>
                <Select
                  value={String(currentBudget)}
                  items={budgetItems}
                  onValueChange={(val) => {
                    if (val) setDraft((prev) => ({ ...prev, dailyTokenBudget: Number(val) }))
                  }}
                >
                  <SelectTrigger size="sm" className="w-28 text-xs tabular-nums">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(budgetItems).map(([val, label]) => (
                      <SelectItem key={val} value={val} className="text-xs tabular-nums">
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="text-xs font-medium text-foreground">回滚快照保留天数</div>
                <Select
                  value={String(currentRetention)}
                  items={retentionItems}
                  onValueChange={(val) => {
                    if (val) setDraft((prev) => ({ ...prev, retentionDays: Number(val) }))
                  }}
                >
                  <SelectTrigger size="sm" className="w-24 text-xs tabular-nums">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(retentionItems).map(([val, label]) => (
                      <SelectItem key={val} value={val} className="text-xs tabular-nums">
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          {/* 4. 整理范围与保护 */}
          <div className="space-y-2">
            <div className="px-1 text-xs font-medium text-muted-foreground">整理范围与保护</div>
            <div className="grid grid-cols-2 gap-2">
              {DREAM_SCOPE_OPTIONS.map((opt) => {
                const checked = currentScopes.includes(opt.value)
                return (
                  <Label
                    key={opt.value}
                    className="flex cursor-pointer items-center gap-2 rounded-lg bg-muted px-2.5 py-2 text-xs font-normal text-foreground"
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(val) => toggleScope(opt.value, Boolean(val))}
                    />
                    <span>{opt.label}</span>
                  </Label>
                )
              })}
            </div>
            <div className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2.5 text-xs leading-relaxed text-warning-foreground">
              <LockIcon className="mt-0.5 size-3.5 shrink-0" />
              <span>已置顶的记忆默认跳过，不会被自动合并或修改。</span>
            </div>
          </div>
        </div>

        <SheetFooter className="border-t border-border px-5 py-3.5 flex-row justify-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={saving}
            onClick={() => handleClose(false)}
          >
            取消
          </Button>
          <Button
            size="sm"
            disabled={saving || disabledSave || currentScopes.length === 0}
            onClick={() => {
              const nextDraft: DreamConfig = { ...draft, model: "" }
              delete nextDraft.resolvedModel
              void onSave(nextDraft)
            }}
          >
            {saving && <Spinner data-icon="inline-start" />}
            保存设置
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
