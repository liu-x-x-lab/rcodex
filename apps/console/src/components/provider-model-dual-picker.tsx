import * as React from "react"
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  SearchIcon,
} from "lucide-react"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { cn } from "@/lib/utils"
import { useI18n } from "@/lib/i18n"
import { useQuotaSummary } from "@/lib/use-quota-summary"
import { refreshModelCatalogIfStale } from "@/lib/provider-catalog-store"
import type {
  ModelCatalogModel,
  ModelCatalogProvider,
} from "@/components/model-picker-popover"
import {
  getReasoningOptionsFromModel,
  healthLabel,
  matchExactModelInProvider,
  matchQuotaForProvider,
  resolveSameModelOrDefaultForProvider,
  type ModelGroupView,
} from "@/components/taskbot-model-group-types"

export interface DualPickerSelection {
  provider: string
  providerConfigId: string
  model: string | null
  reasoningEffort: string | null
}

/**
 * 双栏 Provider-First 模型选择器：
 * - 左栏：全部可用 Provider（附精确匹配的单一 useQuotaSummary(open) 额度条与健康圆点，支持悬停「同模型直切 ↗」）
 * - 右栏：选中 Provider 的模型列表与搜索（精确命中同名模型置顶标注「同名推荐」，缺项走默认规则不强取 models[0]）
 * - 不支持推理档位时显式返回 reasoningEffort: null
 */
export function ProviderModelDualPicker({
  catalog,
  value,
  providerDisplayName,
  providerHealth = "ready",
  memberCount = 0,
  runningMemberCount = 0,
  footerHint,
  compact = false,
  nested = false,
  disabled = false,
  align = "start",
  onSelect,
}: {
  catalog: ModelCatalogProvider[]
  value: {
    provider: string
    providerConfigId: string
    model?: string | null
    reasoningEffort?: string | null
  }
  providerDisplayName?: string
  providerHealth?: ModelGroupView["providerHealth"]
  memberCount?: number
  runningMemberCount?: number
  /** 单智能体场景可覆盖底部静默影响预览文案，省略时沿用分组统计文案 */
  footerHint?: string
  compact?: boolean
  /** 嵌套在其他 Popover 内时关闭 modal 暗幕，避免双遮罩冲突 */
  nested?: boolean
  disabled?: boolean
  align?: "start" | "center" | "end"
  onSelect: (next: DualPickerSelection, label?: string) => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [focusProviderKey, setFocusProviderKey] = React.useState("")
  const searchInputRef = React.useRef<HTMLInputElement>(null)

  // 严格复用单例 useQuotaSummary(open)，仅弹层打开期间订阅，禁止逐行调用
  const quota = useQuotaSummary(open)

  const enabledProviders = React.useMemo(
    () => catalog.filter((p) => p.enabled),
    [catalog]
  )

  const currentProvider = React.useMemo(
    () =>
      enabledProviders.find(
        (p) =>
          (value.providerConfigId && p.providerConfigId === value.providerConfigId) ||
          (!value.providerConfigId && p.provider === value.provider)
      ),
    [enabledProviders, value.provider, value.providerConfigId]
  )

  const providerKey = (p: ModelCatalogProvider) =>
    p.providerConfigId || p.provider

  const focusedProvider = React.useMemo(() => {
    if (focusProviderKey) {
      const hit = enabledProviders.find((p) => providerKey(p) === focusProviderKey)
      if (hit) return hit
    }
    return currentProvider ?? enabledProviders[0]
  }, [enabledProviders, currentProvider, focusProviderKey])

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen)
      if (nextOpen) {
        setQuery("")
        // 异常源打开时自动聚焦首个可用 Provider，便于用户一键迁移
        const initial =
          providerHealth !== "ready"
            ? enabledProviders[0]
            : (currentProvider ?? enabledProviders[0])
        setFocusProviderKey(initial ? providerKey(initial) : "")
        void refreshModelCatalogIfStale()
        requestAnimationFrame(() => searchInputRef.current?.focus())
      }
    },
    [currentProvider, enabledProviders, providerHealth]
  )

  const currentModelId = value.model || ""

  const rightModels = React.useMemo(() => {
    if (!focusedProvider) return [] as Array<{ model: ModelCatalogModel; isSame: boolean }>
    const q = query.trim().toLowerCase()
    const raw = Array.isArray(focusedProvider.models) ? focusedProvider.models : []
    const exactMatch = currentModelId
      ? matchExactModelInProvider(focusedProvider, currentModelId)
      : undefined
    const filtered = raw.filter(
      (m) =>
        !q ||
        m.id.toLowerCase().includes(q) ||
        (m.label || "").toLowerCase().includes(q)
    )
    const mapped = filtered.map((model) => ({
      model,
      isSame: Boolean(exactMatch && model.id === exactMatch.id),
    }))
    mapped.sort((a, b) => Number(b.isSame) - Number(a.isSame))
    return mapped
  }, [focusedProvider, query, currentModelId])

  const triggerProviderLabel =
    currentProvider?.label || providerDisplayName || value.provider || t("未选择")
  const triggerModelObj = currentProvider?.models?.find((m) => m.id === value.model)
  const triggerModelLabel =
    triggerModelObj?.label ||
    value.model ||
    currentProvider?.defaultModel ||
    t("默认模型")
  const isUnhealthy = providerHealth !== "ready"

  function commitProviderDefault(prov: ModelCatalogProvider) {
    const resolved = resolveSameModelOrDefaultForProvider(
      prov,
      null,
      value.reasoningEffort
    )
    onSelect(
      {
        provider: resolved.provider,
        providerConfigId: resolved.providerConfigId,
        model: resolved.model,
        reasoningEffort: resolved.reasoningEffort,
      },
      `${prov.label} · ${prov.defaultModel || t("默认模型")}`
    )
    setOpen(false)
  }

  function commitSameModelOrDefault(prov: ModelCatalogProvider) {
    const resolved = resolveSameModelOrDefaultForProvider(
      prov,
      currentModelId || currentProvider?.defaultModel,
      value.reasoningEffort
    )
    const matchedLabel = resolved.matchedSameModel
      ? prov.models?.find((m) => m.id === resolved.model)?.label || resolved.model
      : prov.defaultModel || t("默认模型")
    onSelect(
      {
        provider: resolved.provider,
        providerConfigId: resolved.providerConfigId,
        model: resolved.model,
        reasoningEffort: resolved.reasoningEffort,
      },
      `${prov.label} · ${matchedLabel}`
    )
    setOpen(false)
  }

  function commitModel(prov: ModelCatalogProvider, model: ModelCatalogModel) {
    const effortOptions = getReasoningOptionsFromModel(model)
    const keepEffort =
      value.reasoningEffort &&
      effortOptions.some((opt) => opt.value === value.reasoningEffort)
        ? value.reasoningEffort
        : effortOptions.length > 0
          ? model.reasoning?.defaultEffort &&
            effortOptions.some((opt) => opt.value === model.reasoning?.defaultEffort)
            ? model.reasoning.defaultEffort
            : null
          : null
    onSelect(
      {
        provider: prov.provider,
        providerConfigId: prov.providerConfigId || prov.provider,
        model: model.id,
        // 不支持推理档位或未命中原档位时显式传 null，避免残留旧档位触发 400
        reasoningEffort: keepEffort,
      },
      `${prov.label} · ${model.label || model.id}`
    )
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange} modal={!nested}>
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={disabled}
            aria-label={`${t("切换模型")} · ${triggerProviderLabel} / ${triggerModelLabel}`}
            className={cn(
              "group/pm flex min-w-0 items-center gap-2 rounded-[10px] text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
              compact
                ? "min-h-10 w-full px-2 py-1 sm:min-h-8"
                : "min-h-11 w-full px-2.5 py-1.5 sm:min-h-[38px] xl:w-[252px] xl:max-w-[295px]",
              isUnhealthy
                ? "bg-warning-soft text-warning-foreground hover:bg-warning-soft/85"
                : "bg-muted/75 hover:bg-accent"
            )}
          />
        }
      >
        <span className="grid size-6 shrink-0 place-items-center rounded-[7px] bg-card shadow-2xs sm:size-[26px]">
          <ModelBrandIcon
            modelId={value.model || currentProvider?.defaultModel}
            provider={currentProvider?.provider || value.provider}
            providerLabel={triggerProviderLabel}
            size={compact ? 13 : 14}
          />
        </span>
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
            <span
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                isUnhealthy ? "bg-warning-foreground" : "bg-success"
              )}
              aria-hidden="true"
            />
            <span data-i18n-ignore="true" className="truncate">
              {triggerProviderLabel}
            </span>
            {isUnhealthy && (
              <span className="shrink-0 font-medium text-warning-foreground">
                · {t(healthLabel(providerHealth))}
              </span>
            )}
          </span>
          <span
            data-i18n-ignore="true"
            className={cn(
              "truncate font-semibold text-foreground",
              compact ? "text-xs" : "text-[13px]"
            )}
          >
            {triggerModelLabel}
          </span>
        </span>
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground opacity-70 transition-transform group-hover/pm:opacity-100" />
      </PopoverTrigger>

      <PopoverContent
        align={align}
        sideOffset={6}
        showBackdrop={!nested}
        onClick={(e) => e.stopPropagation()}
        className="w-[min(436px,calc(100vw-1.5rem))] gap-0 overflow-hidden rounded-2xl bg-popover p-0 shadow-lg"
      >
        <PopoverClose className="sr-only">{t("关闭模型选择器")}</PopoverClose>
        <div className="grid min-h-[280px] max-h-[min(390px,70dvh)] grid-cols-[124px_minmax(0,1fr)] sm:grid-cols-[168px_minmax(0,1fr)]">
          {/* 左栏：Provider 列表（含精确匹配额度条与悬停同模型直切） */}
          <ScrollArea className="h-full border-r border-border/50 bg-muted/35 p-1.5">
            <div className="flex flex-col gap-0.5">
              {enabledProviders.length === 0 ? (
                <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                  {t("暂无可用模型源")}
                </p>
              ) : (
                enabledProviders.map((prov) => {
                  const key = providerKey(prov)
                  const focused = focusedProvider && providerKey(focusedProvider) === key
                  const isCurrent =
                    (value.providerConfigId && prov.providerConfigId === value.providerConfigId) ||
                    (!value.providerConfigId && prov.provider === value.provider)
                  const qInfo = matchQuotaForProvider(quota.items, prov, catalog)
                  const hasSameModel = Boolean(
                    currentModelId && matchExactModelInProvider(prov, currentModelId)
                  )
                  return (
                    <div
                      key={key}
                      className={cn(
                        "group/prov flex flex-col gap-1 rounded-[9px] px-2 py-1.5 transition-colors",
                        focused ? "bg-card shadow-2xs" : "hover:bg-accent/60"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setFocusProviderKey(key)}
                        className="flex min-w-0 items-center gap-1.5 text-left"
                      >
                        <ModelBrandIcon
                          modelId={prov.defaultModel}
                          provider={prov.provider || prov.providerType}
                          providerLabel={prov.label}
                          size={14}
                        />
                        <span
                          data-i18n-ignore="true"
                          className={cn(
                            "min-w-0 flex-1 truncate text-xs",
                            focused || isCurrent ? "font-semibold text-foreground" : "text-foreground/85"
                          )}
                        >
                          {prov.label}
                        </span>
                        <span
                          className={cn(
                            "size-1.5 shrink-0 rounded-full",
                            qInfo?.variant === "danger"
                              ? "bg-destructive"
                              : qInfo?.variant === "warning"
                                ? "bg-warning-foreground"
                                : "bg-success"
                          )}
                          aria-hidden="true"
                        />
                      </button>
                      <div className="flex items-center justify-between gap-1 pl-5 text-[11px] text-muted-foreground">
                        {qInfo?.remaining !== undefined ? (
                          <span className="flex min-w-0 flex-1 items-center gap-1.5">
                            <span className="h-1 w-10 overflow-hidden rounded-full bg-muted-foreground/20">
                              <span
                                className={cn(
                                  "block h-full rounded-full",
                                  qInfo.variant === "danger"
                                    ? "bg-destructive"
                                    : qInfo.variant === "warning"
                                      ? "bg-warning-foreground"
                                      : "bg-success"
                                )}
                                style={{ width: `${qInfo.remaining}%` }}
                              />
                            </span>
                            <span className="tabular-nums">{qInfo.label}</span>
                          </span>
                        ) : (
                          <span className="truncate">{t("额度未知")}</span>
                        )}
                        {!isCurrent && hasSameModel && (
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation()
                              commitSameModelOrDefault(prov)
                            }}
                            aria-label={`${t("同模型直切")} ${prov.label}`}
                            title={t("同模型直切")}
                            className="inline-flex min-h-9 shrink-0 items-center gap-0.5 rounded-md bg-info-soft px-1.5 text-[11px] font-medium text-info-foreground transition-opacity hover:opacity-100 sm:min-h-7 sm:opacity-0 sm:group-hover/prov:opacity-100 sm:focus-visible:opacity-100"
                          >
                            <span className="hidden sm:inline">{t("直切")}</span>
                            <ArrowUpRightIcon className="size-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </ScrollArea>

          {/* 右栏：模型搜索与选择 */}
          <div className="flex min-w-0 flex-col">
            <div className="border-b border-border/50 p-2">
              <InputGroup className="h-8 border-0 bg-muted/65 focus-within:bg-card">
                <InputGroupAddon align="inline-start">
                  <SearchIcon className="size-3.5" />
                </InputGroupAddon>
                <InputGroupInput
                  ref={searchInputRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("搜索模型…")}
                  className="text-xs"
                />
              </InputGroup>
            </div>
            <ScrollArea className="min-h-0 flex-1 p-1.5">
              {!focusedProvider ? (
                <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                  {t("无匹配模型")}
                </p>
              ) : (
                <div className="flex flex-col gap-0.5">
                  {!query.trim() && (
                    <button
                      type="button"
                      onClick={() => commitProviderDefault(focusedProvider)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                        currentProvider &&
                          providerKey(currentProvider) === providerKey(focusedProvider) &&
                          !value.model
                          ? "bg-accent font-medium text-foreground"
                          : "text-foreground/90 hover:bg-accent/60"
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {focusedProvider.defaultModel
                          ? `${t("默认模型")} (${focusedProvider.defaultModel})`
                          : t("默认模型")}
                      </span>
                      {currentProvider &&
                        providerKey(currentProvider) === providerKey(focusedProvider) &&
                        !value.model && <CheckIcon className="size-3.5 shrink-0" />}
                    </button>
                  )}
                  {rightModels.map(({ model, isSame }) => {
                    const selected =
                      currentProvider &&
                      providerKey(currentProvider) === providerKey(focusedProvider) &&
                      value.model === model.id
                    return (
                      <button
                        key={model.id}
                        type="button"
                        onClick={() => commitModel(focusedProvider, model)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                          selected
                            ? "bg-accent font-semibold text-foreground"
                            : "text-foreground/90 hover:bg-accent/60"
                        )}
                      >
                        <span data-i18n-ignore="true" className="min-w-0 flex-1 truncate">
                          {model.label || model.id}
                        </span>
                        {isSame && (
                          <span className="shrink-0 rounded-full bg-info-soft px-1.5 py-0.5 text-[10px] font-medium text-info-foreground">
                            {t("同名推荐")}
                          </span>
                        )}
                        {selected && <CheckIcon className="size-3.5 shrink-0" />}
                      </button>
                    )
                  })}
                  {rightModels.length === 0 && query.trim() && (
                    <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                      {t("无匹配模型")}
                    </p>
                  )}
                </div>
              )}
            </ScrollArea>
          </div>
        </div>

        {/* 底部静默影响预览 */}
        <div className="flex items-center justify-between gap-2 border-t border-border/50 bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground tabular-nums">
          <span>
            {footerHint
              ? footerHint
              : memberCount > 0
                ? runningMemberCount > 0
                  ? t(`同步 ${memberCount} 人 · ${runningMemberCount} 运行中下轮生效`)
                  : t(`同步 ${memberCount} 人`)
                : t("空分组，将作为新成员默认配置")}
          </span>
        </div>
      </PopoverContent>
    </Popover>
  )
}
