import * as React from "react"
import {
  ChevronDownIcon,
  CopyIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import { useI18n } from "@/lib/i18n"
import {
  ReasoningEffortSlider,
  getReasoningOptionsForModel,
  type ModelCatalogProvider,
} from "@/components/model-picker-popover"
import {
  ProviderModelDualPicker,
  type DualPickerSelection,
} from "@/components/provider-model-dual-picker"
import type { ModelGroupSpecInput } from "@/lib/taskbot-model-group-store"
import type { TaskBot } from "@/lib/gateway-api"
import {
  dedupeRecentSwitches,
  findProviderInCatalog,
  formatShortEffortLabel,
  healthLabel,
  isBotRunning,
  isSpecAvailableInCatalog,
  resolveActiveModelIdForGroup,
  type ModelGroupView,
} from "@/components/taskbot-model-group-types"

export interface ModelGroupDeckCardProps {
  group: ModelGroupView
  members: TaskBot[]
  catalog: ModelCatalogProvider[]
  pending: boolean
  pendingBotIds?: ReadonlySet<string>
  error?: string
  conflict?: boolean
  optimisticSpec?: ModelGroupSpecInput
  expanded: boolean
  onToggleExpand: (groupId: string) => void
  onSwitchModel: (group: ModelGroupView, next: DualPickerSelection, label?: string) => void
  onSwitchMemberModel?: (
    group: ModelGroupView,
    bot: TaskBot,
    next: DualPickerSelection,
    label?: string
  ) => void
  onSwitchEffort: (group: ModelGroupView, effort: string, modelLabel: string) => void
  onRevertSpec: (
    group: ModelGroupView,
    spec: ModelGroupSpecInput,
    label: string
  ) => void
  onAddMembers: (group: ModelGroupView) => void
  onRemoveMember: (group: ModelGroupView, bot: TaskBot) => void
  onEditMeta: (group: ModelGroupView) => void
  onDuplicateGroup: (group: ModelGroupView) => void
  onDeleteGroup: (group: ModelGroupView) => void
  onRefreshConflict: (groupId: string) => void
}

function formatSpecSummary(
  spec: { provider: string; providerConfigId: string; model?: string | null; reasoningEffort?: string | null },
  catalog: readonly ModelCatalogProvider[]
): string {
  const prov = findProviderInCatalog(spec, catalog)
  const modelObj = prov?.models?.find((m) => m.id === spec.model)
  const modelText = modelObj?.label || spec.model || prov?.defaultModel || spec.provider
  const provText = prov?.label || spec.provider
  const effort = formatShortEffortLabel(spec.reasoningEffort)
  return effort ? `${provText} · ${modelText} · ${effort}` : `${provText} · ${modelText}`
}

function areModelGroupDeckCardPropsEqual(
  prev: ModelGroupDeckCardProps,
  next: ModelGroupDeckCardProps
): boolean {
  if (
    prev.group !== next.group ||
    prev.members !== next.members ||
    prev.catalog !== next.catalog ||
    prev.pending !== next.pending ||
    prev.error !== next.error ||
    prev.conflict !== next.conflict ||
    prev.optimisticSpec !== next.optimisticSpec ||
    prev.expanded !== next.expanded ||
    prev.onToggleExpand !== next.onToggleExpand ||
    prev.onSwitchModel !== next.onSwitchModel ||
    prev.onSwitchMemberModel !== next.onSwitchMemberModel ||
    prev.onSwitchEffort !== next.onSwitchEffort ||
    prev.onRevertSpec !== next.onRevertSpec ||
    prev.onAddMembers !== next.onAddMembers ||
    prev.onRemoveMember !== next.onRemoveMember ||
    prev.onEditMeta !== next.onEditMeta ||
    prev.onDuplicateGroup !== next.onDuplicateGroup ||
    prev.onDeleteGroup !== next.onDeleteGroup ||
    prev.onRefreshConflict !== next.onRefreshConflict
  ) {
    return false
  }
  if (prev.pendingBotIds === next.pendingBotIds) return true
  // 仅当本组已有成员的 per-bot pending 状态发生变化时才重渲染该卡片，避免全表抖动
  for (const bot of next.members) {
    if (Boolean(prev.pendingBotIds?.has(bot.id)) !== Boolean(next.pendingBotIds?.has(bot.id))) {
      return false
    }
  }
  return true
}

/**
 * 单张全览调度通道卡（React.memo 隔离重渲染）：
 * - 375px 窄屏自动弹性折流为「上：名称+成员 / 中：全宽 Provider·模型胶囊 / 下：均分推理分段」
 * - 严守 Borderless Tonal Surfaces 与 Tag 去框四分法
 */
export const ModelGroupDeckCard = React.memo(function ModelGroupDeckCard({
  group,
  members,
  catalog,
  pending,
  pendingBotIds,
  error,
  conflict,
  optimisticSpec,
  expanded,
  onToggleExpand,
  onSwitchModel,
  onSwitchMemberModel,
  onSwitchEffort,
  onRevertSpec,
  onAddMembers,
  onRemoveMember,
  onEditMeta,
  onDuplicateGroup,
  onDeleteGroup,
  onRefreshConflict,
}: ModelGroupDeckCardProps) {
  const { t } = useI18n()

  const activeSpec: ModelGroupSpecInput = optimisticSpec ?? {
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
  const effortOptions = React.useMemo(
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
    effortOptions.findIndex((o) => o.value === currentEffort)
  )
  const [previewEffortIdx, setPreviewEffortIdx] = React.useState<number | null>(null)
  const displayEffortIdx =
    previewEffortIdx !== null && previewEffortIdx < effortOptions.length
      ? previewEffortIdx
      : currentEffortIdx
  const activeEffortOption = effortOptions[displayEffortIdx] ?? effortOptions[0]
  const handleCommitEffort = React.useCallback(
    (idx: number) => {
      const opt = effortOptions[idx]
      if (!opt) return
      if (opt.value === currentEffort && !pending) return
      const label = `${activeModel?.label || resolvedModelId || group.provider} · ${formatShortEffortLabel(opt.value) || opt.label}`
      onSwitchEffort(group, opt.value, label)
    },
    [
      activeModel?.label,
      currentEffort,
      effortOptions,
      group,
      onSwitchEffort,
      pending,
      resolvedModelId,
    ]
  )
  const recentSwitches = React.useMemo(
    () =>
      dedupeRecentSwitches(
        group.recentSwitches,
        {
          provider: group.provider,
          providerConfigId: group.providerConfigId,
          model: group.model,
          reasoningEffort: group.reasoningEffort,
        },
        5
      ),
    [
      group.recentSwitches,
      group.provider,
      group.providerConfigId,
      group.model,
      group.reasoningEffort,
    ]
  )
  const lastSwitch = recentSwitches[0]
  const lastAvailable =
    lastSwitch && isSpecAvailableInCatalog(lastSwitch.from, catalog)

  const visibleAvatars = members.slice(0, 5)
  const isUnhealthy = group.providerHealth !== "ready"

  return (
    <article
      aria-busy={pending}
      className={cn(
        "overflow-hidden rounded-[14px] bg-card shadow-2xs transition-opacity",
        pending && "opacity-90"
      )}
    >
      <div className="grid grid-cols-1 items-center gap-3 p-3.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-3.5 sm:px-4 sm:py-3.5 xl:grid-cols-[minmax(190px,1fr)_auto_auto_auto]">
        {/* 身份与成员堆叠 */}
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                isUnhealthy
                  ? "bg-warning-foreground"
                  : group.runningMemberCount > 0
                    ? "animate-pulse bg-info motion-reduce:animate-none"
                    : "bg-success"
              )}
              title={t(healthLabel(group.providerHealth))}
              aria-hidden="true"
            />
            <h3
              data-i18n-ignore="true"
              className="truncate text-[14.5px] font-semibold tracking-[-0.015em] text-foreground"
            >
              {group.name}
            </h3>
            {pending && <Spinner className="size-3.5 shrink-0 text-muted-foreground" />}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={t(expanded ? "收起成员" : "管理成员")}
              onClick={() => onToggleExpand(group.id)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-muted/75 py-0.5 pr-2 pl-1 transition-colors hover:bg-accent sm:min-h-7"
            >
              {visibleAvatars.length > 0 ? (
                <span className="inline-flex items-center">
                  {visibleAvatars.map((bot, idx) => {
                    const running = isBotRunning(bot)
                    return (
                      <span
                        key={bot.id}
                        className={cn("relative inline-flex rounded-[7px]", idx > 0 && "-ml-1")}
                      >
                        <BotAvatar
                          avatar={bot.avatar}
                          seed={bot.id}
                          size="xs"
                          className="ring-2 ring-muted"
                        />
                        {running && (
                          <span
                            className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-info ring-1 ring-card"
                            aria-hidden="true"
                          />
                        )}
                      </span>
                    )
                  })}
                </span>
              ) : null}
              <span className="text-[11.5px] font-medium text-muted-foreground tabular-nums">
                {group.memberCount > 0 ? `${group.memberCount}` : t("添加成员")}
              </span>
              <ChevronDownIcon
                className={cn(
                  "size-3 text-muted-foreground transition-transform",
                  expanded && "rotate-180"
                )}
                aria-hidden="true"
              />
            </button>

            {group.runningMemberCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-info-soft px-2 py-0.5 text-[11px] font-medium text-info-foreground tabular-nums">
                <span className="size-1.5 rounded-full bg-info" aria-hidden="true" />
                {t(`${group.runningMemberCount} 运行中 · 下轮生效`)}
              </span>
            )}
          </div>
        </div>

        {/* 双栏 Provider · 模型选择器 */}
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
          disabled={false}
          onSelect={(next, label) => onSwitchModel(group, next, label)}
        />

        {/* 外露推理强度星光滑轨（复用 ModelPickerPopover 统一 UI，支持拖拽、键盘与点击档位） */}
        {effortOptions.length > 0 ? (
          <div
            aria-busy={pending}
            className="flex w-full items-center gap-2.5 xl:w-[244px]"
          >
            <ReasoningEffortSlider
              effortOptions={effortOptions}
              currentEffortIdx={currentEffortIdx}
              currentEffortValue={currentEffort}
              ariaLabel={t("推理强度")}
              fallbackLabel={t("标准")}
              onPreviewIndex={setPreviewEffortIdx}
              onCommitIndex={handleCommitEffort}
              className="min-w-[132px] flex-1"
            />
            {activeEffortOption && (
              <Badge
                variant="secondary"
                className="h-6 w-[5.25rem] max-w-[5.25rem] shrink-0 justify-center truncate px-2 text-xs font-semibold tabular-nums"
              >
                {activeEffortOption.label}
              </Badge>
            )}
          </div>
        ) : (
          <span className="inline-flex h-9 items-center justify-center rounded-[10px] bg-muted/55 px-3 text-[11.5px] text-muted-foreground xl:w-[244px]">
            {t("标准")}
          </span>
        )}

        {/* 右侧：一键回切最近配置 + ··· 低频菜单（固定最小宽度防止相邻卡片第 4 列错位） */}
        <div className="flex items-center justify-between gap-1 sm:justify-end xl:min-w-[92px]">
          {recentSwitches.length > 0 ? (
            <div className="inline-flex items-center overflow-hidden rounded-[8px] bg-muted/75">
              <button
                type="button"
                disabled={pending || !lastAvailable}
                aria-label={t("切回上次")}
                title={
                  lastSwitch
                    ? lastAvailable
                      ? `${t("切回上次")}: ${formatSpecSummary(lastSwitch.from, catalog)}`
                      : t("源不可用")
                    : undefined
                }
                onClick={() => {
                  if (!lastSwitch || !lastAvailable) return
                  onRevertSpec(
                    group,
                    {
                      provider: lastSwitch.from.provider,
                      providerConfigId: lastSwitch.from.providerConfigId,
                      model: lastSwitch.from.model ?? null,
                      reasoningEffort: lastSwitch.from.reasoningEffort ?? null,
                    },
                    formatSpecSummary(lastSwitch.from, catalog)
                  )
                }}
                className="inline-flex h-9 items-center gap-1 px-2 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-45 sm:h-[30px]"
              >
                <RotateCcwIcon className="size-3" />
                <span className="sm:hidden">{t("切回上次")}</span>
              </button>
              {recentSwitches.length > 1 && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <button
                        type="button"
                        disabled={pending}
                        aria-label={t("最近配置")}
                        className="grid h-9 w-6 place-items-center border-l border-border/50 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:h-[30px]"
                      />
                    }
                  >
                    <ChevronDownIcon className="size-3" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-56">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>{t("最近配置")}</DropdownMenuLabel>
                      {recentSwitches.map((record) => {
                        const available = isSpecAvailableInCatalog(record.from, catalog)
                        const summary = formatSpecSummary(record.from, catalog)
                        return (
                          <DropdownMenuItem
                            key={`${record.revision}-${record.from.providerConfigId}-${record.from.model || ""}-${record.from.reasoningEffort || ""}`}
                            disabled={!available}
                            onClick={() =>
                              onRevertSpec(
                                group,
                                {
                                  provider: record.from.provider,
                                  providerConfigId: record.from.providerConfigId,
                                  model: record.from.model ?? null,
                                  reasoningEffort: record.from.reasoningEffort ?? null,
                                },
                                summary
                              )
                            }
                          >
                            <span data-i18n-ignore="true" className="min-w-0 flex-1 truncate text-xs">
                              {summary}
                            </span>
                            {!available && (
                              <span className="shrink-0 text-[10px] text-warning-foreground">
                                {t("源不可用")}
                              </span>
                            )}
                          </DropdownMenuItem>
                        )
                      })}
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          ) : (
            <span className="sm:hidden" />
          )}

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="size-9 text-muted-foreground hover:text-foreground sm:size-8"
                  aria-label={t("更多操作")}
                />
              }
            >
              <MoreHorizontalIcon className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => onEditMeta(group)}>
                  <PencilIcon />
                  {t("编辑名称与说明")}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onDuplicateGroup(group)}>
                  <CopyIcon />
                  {t("复制配置新建分组")}
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => onDeleteGroup(group)}
                >
                  <Trash2Icon />
                  {t("删除分组")}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* 行内错误 / 409 冲突提示条 */}
      {error && (
        <div
          role="alert"
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 border-t border-border/40 px-4 py-2 text-xs",
            conflict
              ? "bg-warning-soft text-warning-foreground"
              : "bg-danger-soft text-danger-foreground"
          )}
        >
          <span>{t(error)}</span>
          <Button
            size="xs"
            variant="secondary"
            onClick={() => onRefreshConflict(group.id)}
          >
            {t("刷新最新")}
          </Button>
        </div>
      )}

      {/* 原地展开的成员管理抽屉 */}
      {expanded && (
        <div className="border-t border-border/50 bg-muted/45 px-4 py-3">
          {group.description?.trim() && (
            <p
              data-i18n-ignore="true"
              className="m-0 mb-2.5 text-xs text-muted-foreground wrap-anywhere"
            >
              {group.description}
            </p>
          )}
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground tabular-nums">
              {t("组内智能体")} · {group.memberCount}
            </span>
            <Button
              size="xs"
              variant="secondary"
              disabled={pending}
              onClick={() => onAddMembers(group)}
            >
              <PlusIcon data-icon="inline-start" />
              {t("添加智能体")}
            </Button>
          </div>
          {members.length === 0 ? (
            <p className="m-0 py-2 text-xs text-muted-foreground">
              {t("还没有组内智能体")}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {members.map((bot) => {
                const running = isBotRunning(bot)
                const isBotPending = Boolean(pendingBotIds?.has(bot.id))
                const memberSpec = {
                  provider: bot.provider || activeSpec.provider,
                  providerConfigId: bot.providerConfigId || activeSpec.providerConfigId,
                  model: bot.model ?? activeSpec.model ?? null,
                  reasoningEffort: bot.reasoningEffort ?? activeSpec.reasoningEffort ?? null,
                }
                const memberProvider = findProviderInCatalog(memberSpec, catalog)
                return (
                  <div
                    key={bot.id}
                    aria-busy={isBotPending}
                    className={cn(
                      "flex flex-col gap-2 rounded-[10px] bg-card px-2.5 py-2 shadow-2xs transition-opacity sm:flex-row sm:items-center sm:justify-between",
                      isBotPending && "opacity-85"
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <BotAvatar avatar={bot.avatar} seed={bot.id} size="xs" />
                      <div className="flex min-w-0 flex-1 flex-col leading-tight">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            data-i18n-ignore="true"
                            className="truncate text-xs font-medium text-foreground"
                          >
                            {bot.name}
                          </span>
                          {isBotPending && (
                            <Spinner className="size-3 shrink-0 text-muted-foreground" />
                          )}
                        </div>
                        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          <span
                            className={cn(
                              "size-1.5 shrink-0 rounded-full",
                              running ? "bg-info" : "bg-success"
                            )}
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            {running ? t("运行中 · 下轮生效") : t("跟随分组")}
                          </span>
                        </span>
                      </div>
                    </div>

                    <div className="flex min-w-0 items-center gap-1.5 sm:shrink-0">
                      {onSwitchMemberModel && (
                        <div className="min-w-0 flex-1 sm:w-[216px] sm:flex-none">
                          <ProviderModelDualPicker
                            catalog={catalog}
                            value={memberSpec}
                            providerDisplayName={
                              memberProvider?.label ||
                              group.providerDisplayName ||
                              memberSpec.provider
                            }
                            providerHealth={group.providerHealth}
                            footerHint={
                              running
                                ? t("修改后移出分组，当前运行中将在下轮生效")
                                : t("修改后自动移出分组转为独立智能体")
                            }
                            compact
                            align="end"
                            disabled={pending || isBotPending}
                            onSelect={(next, label) =>
                              onSwitchMemberModel(group, bot, next, label)
                            }
                          />
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={pending || isBotPending}
                        aria-label={t(`将${bot.name}移出分组`)}
                        title={t("移出分组")}
                        onClick={() => onRemoveMember(group, bot)}
                        className="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-danger-soft hover:text-danger-foreground disabled:opacity-45 sm:size-7"
                      >
                        <XIcon className="size-3.5" />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </article>
  )
}, areModelGroupDeckCardPropsEqual)
