import * as React from "react"
import {
  ArrowUpRightIcon,
  LayersIcon,
  RotateCcwIcon,
  SearchIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import { useI18n } from "@/lib/i18n"
import { useModelCatalog } from "@/lib/provider-catalog-store"
import {
  defaultModelGroupStore,
  useModelGroupStore,
} from "@/lib/taskbot-model-group-store"
import { switchModelGroupWithUndoToast } from "@/lib/taskbot-model-group-actions"
import { ProviderModelDualPicker } from "@/components/provider-model-dual-picker"
import {
  dedupeRecentSwitches,
  filterModelGroupsByQuery,
  findProviderInCatalog,
  formatShortEffortLabel,
  isSpecAvailableInCatalog,
  resolveActiveModelIdForGroup,
  sortModelGroupsForDeck,
  type ModelGroupView,
} from "@/components/taskbot-model-group-types"
import {
  ReasoningEffortSlider,
  getReasoningOptionsForModel,
  type ModelCatalogProvider,
} from "@/components/model-picker-popover"

function QuickGroupRow({
  group,
  catalog,
  pending,
  optimisticSpec,
  inCurrentGroup,
}: {
  group: ModelGroupView
  catalog: ModelCatalogProvider[]
  pending: boolean
  optimisticSpec?: {
    provider: string
    providerConfigId: string
    model?: string | null
    reasoningEffort?: string | null
  }
  inCurrentGroup: boolean
}) {
  const { t } = useI18n()
  const activeSpec = optimisticSpec ?? {
    provider: group.provider,
    providerConfigId: group.providerConfigId,
    model: group.model ?? null,
    reasoningEffort: group.reasoningEffort ?? null,
  }
  const activeProvider = findProviderInCatalog(activeSpec, catalog)
  // 乐观切回默认模型或跨源切换时禁用回落旧 group.effectiveModel，防止快切沿用旧模型档位列表触发 400
  const resolvedModelId = resolveActiveModelIdForGroup({
    activeSpec,
    group,
    activeProvider,
    isOptimistic: Boolean(optimisticSpec),
  })
  const activeModel = activeProvider?.models?.find((m) => m.id === resolvedModelId)
  const efforts = React.useMemo(
    () =>
      getReasoningOptionsForModel(activeModel).map((opt) => ({
        ...opt,
        label: t(opt.label),
      })),
    [activeModel, t]
  )
  const currentEffort =
    activeSpec.reasoningEffort || activeModel?.reasoning?.defaultEffort || ""
  const currentEffortIdx = Math.max(
    0,
    efforts.findIndex((o) => o.value === currentEffort)
  )
  const [previewEffortIdx, setPreviewEffortIdx] = React.useState<number | null>(null)
  const displayEffortIdx =
    previewEffortIdx !== null && previewEffortIdx < efforts.length
      ? previewEffortIdx
      : currentEffortIdx
  const activeEffortOption = efforts[displayEffortIdx] ?? efforts[0]
  const recent = dedupeRecentSwitches(
    group.recentSwitches,
    {
      provider: group.provider,
      providerConfigId: group.providerConfigId,
      model: group.model,
      reasoningEffort: group.reasoningEffort,
    },
    1
  )
  const lastSwitch = recent[0]
  const canRevert =
    lastSwitch && isSpecAvailableInCatalog(lastSwitch.from, catalog)

  return (
    <div
      aria-busy={pending}
      className={cn(
        "flex flex-col gap-2 rounded-xl bg-muted/45 p-2.5 transition-opacity",
        pending && "opacity-90"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              group.providerHealth !== "ready"
                ? "bg-warning-foreground"
                : group.runningMemberCount > 0
                  ? "bg-info"
                  : "bg-success"
            )}
            aria-hidden="true"
          />
          <span
            data-i18n-ignore="true"
            className="truncate text-xs font-semibold text-foreground"
          >
            {group.name}
          </span>
          {inCurrentGroup && (
            <span className="shrink-0 rounded-full bg-info-soft px-1.5 py-0.5 text-[10px] font-medium text-info-foreground">
              {t("本群涉及")}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
          {pending && <Spinner className="size-3" />}
          <span>{group.memberCount}</span>
          {canRevert && lastSwitch && (
            <button
              type="button"
              aria-label={t("切回上次")}
              title={`${t("切回上次")}: ${lastSwitch.from.model || lastSwitch.from.provider}${formatShortEffortLabel(lastSwitch.from.reasoningEffort) ? ` · ${formatShortEffortLabel(lastSwitch.from.reasoningEffort)}` : ""}`}
              onClick={() => {
                void switchModelGroupWithUndoToast({
                  group,
                  nextSpec: {
                    provider: lastSwitch.from.provider,
                    providerConfigId: lastSwitch.from.providerConfigId,
                    model: lastSwitch.from.model ?? null,
                    reasoningEffort: lastSwitch.from.reasoningEffort ?? null,
                  },
                  t,
                })
              }}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:size-6"
            >
              <RotateCcwIcon className="size-3" />
            </button>
          )}
        </div>
      </div>

      <ProviderModelDualPicker
        catalog={catalog}
        value={{
          provider: activeSpec.provider,
          providerConfigId: activeSpec.providerConfigId,
          model: activeSpec.model,
          reasoningEffort: activeSpec.reasoningEffort,
        }}
        providerDisplayName={group.providerDisplayName}
        providerHealth={group.providerHealth}
        memberCount={group.memberCount}
        runningMemberCount={group.runningMemberCount}
        compact
        nested
        onSelect={(next, label) => {
          void switchModelGroupWithUndoToast({
            group,
            nextSpec: next,
            targetLabel: label,
            t,
          })
        }}
      />

      {efforts.length > 0 && (
        <div className="flex flex-col gap-2 px-0.5 pt-0.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-muted-foreground">
              {t("推理强度")}
            </span>
            {activeEffortOption && (
              <Badge
                variant="secondary"
                className="h-5 px-2 text-[11px] font-semibold tabular-nums"
              >
                {activeEffortOption.label}
              </Badge>
            )}
          </div>
          <ReasoningEffortSlider
            effortOptions={efforts}
            currentEffortIdx={currentEffortIdx}
            currentEffortValue={currentEffort}
            ariaLabel={t("推理强度")}
            fallbackLabel={t("标准")}
            onPreviewIndex={setPreviewEffortIdx}
            onCommitIndex={(idx) => {
              const opt = efforts[idx]
              if (!opt) return
              if (opt.value === currentEffort && !pending) return
              // 读取当前 activeSpec（含乐观态），保持可连点进串行 coalescing 队列
              void switchModelGroupWithUndoToast({
                group,
                nextSpec: {
                  provider: activeSpec.provider,
                  providerConfigId: activeSpec.providerConfigId,
                  model: activeSpec.model ?? null,
                  reasoningEffort: opt.value,
                },
                targetLabel: `${activeModel?.label || resolvedModelId || group.provider} · ${formatShortEffortLabel(opt.value) || opt.label}`,
                t,
              })
            }}
          />
        </div>
      )}
    </div>
  )
}

/** 独立拆出浮窗内容体：关闭态完全不挂载，保证底栏未点开时零调用 useModelCatalog() / useModelGroupStore()。 */
function QuickPopoverBody({
  prioritizedGroupIds,
  onClose,
  onOpenFullConsole,
}: {
  prioritizedGroupIds?: ReadonlySet<string>
  onClose: () => void
  onOpenFullConsole?: () => void
}) {
  const { t } = useI18n()
  const [query, setQuery] = React.useState("")
  const store = useModelGroupStore(true)
  const catalog = useModelCatalog()

  const orderedGroups = React.useMemo(() => {
    const filtered = filterModelGroupsByQuery(store.groups, query)
    return sortModelGroupsForDeck(filtered, prioritizedGroupIds)
  }, [store.groups, query, prioritizedGroupIds])

  const inGroupList = React.useMemo(
    () =>
      prioritizedGroupIds && prioritizedGroupIds.size > 0
        ? orderedGroups.filter((g) => prioritizedGroupIds.has(g.id))
        : [],
    [orderedGroups, prioritizedGroupIds]
  )
  const otherGroupList = React.useMemo(
    () =>
      prioritizedGroupIds && prioritizedGroupIds.size > 0
        ? orderedGroups.filter((g) => !prioritizedGroupIds.has(g.id))
        : orderedGroups,
    [orderedGroups, prioritizedGroupIds]
  )
  const inGroupAgentCount = React.useMemo(
    () => inGroupList.reduce((sum, g) => sum + g.memberCount, 0),
    [inGroupList]
  )

  const handleOpenFull = () => {
    onClose()
    if (onOpenFullConsole) {
      onOpenFullConsole()
    } else {
      window.location.hash = "#taskbots/model-groups"
    }
  }

  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/50 px-3.5 py-2.5">
        <span className="text-xs font-semibold text-foreground">{t("模型调度")}</span>
        {store.groups.length > 0 && (
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {store.groups.length}
          </span>
        )}
      </div>

      {store.groups.length > 8 && (
        <div className="shrink-0 border-b border-border/50 px-3 py-2">
          <InputGroup className="h-8 border-0 bg-muted/65 focus-within:bg-card">
            <InputGroupAddon align="inline-start">
              <SearchIcon className="size-3.5" />
            </InputGroupAddon>
            <InputGroupInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("筛选分组或模型…")}
              className="text-xs"
            />
          </InputGroup>
        </div>
      )}

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-2 p-2.5">
          {store.loading && !store.loaded ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-20 w-full rounded-xl" />
              <Skeleton className="h-20 w-full rounded-xl" />
            </div>
          ) : store.error && store.groups.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-6 text-center text-xs text-muted-foreground">
              <span>{t(store.error)}</span>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => void defaultModelGroupStore.fetchGroups(true)}
              >
                {t("重试")}
              </Button>
            </div>
          ) : orderedGroups.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center text-xs text-muted-foreground">
              <span>{query.trim() ? t("没有匹配的模型分组") : t("还没有模型分组")}</span>
              {query.trim() ? (
                <Button size="xs" variant="secondary" onClick={() => setQuery("")}>
                  {t("重置筛选")}
                </Button>
              ) : (
                <Button size="xs" variant="secondary" onClick={handleOpenFull}>
                  {t("新建分组")}
                </Button>
              )}
            </div>
          ) : (
            <>
              {inGroupList.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between px-1 text-[11px] font-medium text-muted-foreground">
                    <span>{t("本群涉及")}</span>
                    <span className="tabular-nums">{t(`本群涉及 ${inGroupAgentCount} 人`)}</span>
                  </div>
                  {inGroupList.map((group) => (
                    <QuickGroupRow
                      key={group.id}
                      group={group}
                      catalog={catalog}
                      pending={Boolean(store.pendingByGroupId[group.id])}
                      optimisticSpec={store.optimisticSpecByGroupId[group.id]}
                      inCurrentGroup
                    />
                  ))}
                </div>
              )}

              {otherGroupList.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  {inGroupList.length > 0 && (
                    <div className="px-1 pt-1 text-[11px] font-medium text-muted-foreground">
                      {t("其他分组")}
                    </div>
                  )}
                  {otherGroupList.map((group) => (
                    <QuickGroupRow
                      key={group.id}
                      group={group}
                      catalog={catalog}
                      pending={Boolean(store.pendingByGroupId[group.id])}
                      optimisticSpec={store.optimisticSpecByGroupId[group.id]}
                      inCurrentGroup={false}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </ScrollArea>

      <div className="flex shrink-0 items-center justify-end border-t border-border/50 bg-muted/35 px-3 py-2">
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="gap-1 text-xs text-muted-foreground hover:text-foreground"
          onClick={handleOpenFull}
        >
          {t("打开全览调度台")}
          <ArrowUpRightIcon className="size-3.5" />
        </Button>
      </div>
    </>
  )
}

/**
 * 随手快切浮窗（420x460px，无全屏暗幕）：
 * - 关闭态 100% 懒加载（不订阅 modelCatalog、不触发 modelGroups 请求）
 * - 仅在已加载快照中存在异常分组时亮 6px 警告微点
 */
export function ModelGroupQuickPopover({
  prioritizedGroupIds,
  triggerVariant = "status-bar",
  side = "top",
  align = "end",
  onOpenFullConsole,
}: {
  prioritizedGroupIds?: ReadonlySet<string>
  triggerVariant?: "status-bar" | "header"
  side?: "top" | "bottom"
  align?: "start" | "center" | "end"
  onOpenFullConsole?: () => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const hasUnhealthy = React.useSyncExternalStore(
    defaultModelGroupStore.subscribe,
    () => {
      const snap = defaultModelGroupStore.getSnapshot()
      return snap.loaded && snap.groups.some((g) => g.providerHealth !== "ready")
    },
    () => false
  )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          triggerVariant === "status-bar" ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="relative h-5 shrink-0 gap-1 rounded-[5px] px-1.5 text-[11px] text-muted-foreground hover:bg-accent/70 hover:text-foreground"
              aria-label={t("模型调度")}
            />
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="relative h-8 shrink-0 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
              aria-label={t("模型调度")}
            />
          )
        }
      >
        <LayersIcon className={triggerVariant === "status-bar" ? "size-3" : "size-3.5"} />
        <span className={triggerVariant === "header" ? "hidden sm:inline" : undefined}>
          {t("模型调度")}
        </span>
        {hasUnhealthy && (
          <span
            aria-label={t("存在不可用模型源")}
            className="size-1.5 shrink-0 rounded-full bg-warning-foreground"
          />
        )}
      </PopoverTrigger>

      <PopoverContent
        side={side}
        align={align}
        sideOffset={6}
        className="flex max-h-[460px] w-[min(420px,calc(100vw-1rem))] flex-col gap-0 overflow-hidden rounded-2xl bg-popover p-0 shadow-lg"
      >
        {open && (
          <QuickPopoverBody
            prioritizedGroupIds={prioritizedGroupIds}
            onClose={() => setOpen(false)}
            onOpenFullConsole={onOpenFullConsole}
          />
        )}
      </PopoverContent>
    </Popover>
  )
}
