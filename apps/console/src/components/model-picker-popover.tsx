import * as React from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  SearchIcon,
  ZapIcon,
} from "lucide-react"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import {
  fetchModelCatalog as storeFetchModelCatalog,
  refreshModelCatalogIfStale,
  useModelCatalog as useStoreModelCatalog,
  useModelCatalogState as useStoreModelCatalogState,
} from "@/lib/provider-catalog-store"
import {
  filterProvidersForSessionType,
  type SessionDraftType,
  type SessionModelCatalogItem,
  type SessionModelCatalogProvider,
  type SessionModelPickerValue,
} from "@/lib/session-model-selection"

export type ModelCatalogModel = SessionModelCatalogItem

export type ModelCatalogProvider = SessionModelCatalogProvider

export const EFFORT_LABELS: Record<string, string> = {
  "": "默认",
  minimal: "极低",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  ultra: "Ultra",
  max: "Max",
}

/** 格式化推理强度档位标签；忽略空值与模糊的 "default"，未收录的原生档位原样透出。 */
export function formatReasoningEffortLabel(effort?: string | null): string | undefined {
  const trimmed = typeof effort === "string" ? effort.trim() : ""
  if (!trimmed || trimmed.toLowerCase() === "default") return undefined
  return EFFORT_LABELS[trimmed] ?? trimmed
}

const ULTRA_EFFORTS = new Set(["xhigh", "ultra", "max"])

export async function fetchModelCatalog(force = false): Promise<ModelCatalogProvider[]> {
  return storeFetchModelCatalog(force)
}

export function useModelCatalogState(): {
  catalog: ModelCatalogProvider[]
  loaded: boolean
} {
  return useStoreModelCatalogState()
}

export function useModelCatalog(): ModelCatalogProvider[] {
  return useStoreModelCatalog()
}

export function getReasoningOptionsForModel(
  model?: ModelCatalogModel
): Array<{ value: string; label: string }> {
  if (!model || model.reasoning?.status === "unsupported") return []
  const efforts = model.reasoning?.efforts
  if (Array.isArray(efforts) && efforts.length > 0) {
    return efforts.map((e) => ({
      value: e.id,
      label: e.label || EFFORT_LABELS[e.id] || e.id,
    }))
  }
  const supported = model.supportedReasoningEfforts
  if (Array.isArray(supported) && supported.length > 0) {
    return supported.map((id) => ({
      value: id,
      label: EFFORT_LABELS[id] || id,
    }))
  }
  return []
}

function modelSupportsFast(model?: ModelCatalogModel, prov?: ModelCatalogProvider): boolean {
  if (Array.isArray(model?.supportedServiceTiers)) {
    return model.supportedServiceTiers.some((t) => String(t) === "fast")
  }
  return Boolean(prov?.capabilities?.runtimeConfig?.serviceTier)
}

function progressForIndex(index: number, count: number): number {
  if (count <= 1) return index >= 0 ? 1 : 0
  return Math.max(0, Math.min(1, index / (count - 1)))
}

interface KeyedProvider {
  key: string
  provider: ModelCatalogProvider
  models: ModelCatalogModel[]
}

export type ModelPickerValue = SessionModelPickerValue

export interface ReasoningEffortSliderProps {
  effortOptions: Array<{ value: string; label: string }>
  currentEffortIdx: number
  currentEffortValue: string
  fastEnabled?: boolean
  disabled?: boolean
  ariaLabel?: string
  fallbackLabel?: string
  className?: string
  onCommitIndex: (idx: number) => void
  onToggleFast?: () => void
  onPreviewIndex?: (idx: number | null) => void
}

/** 全站统一的星光粒子流推理强度滑轨（支持拖拽、键盘方向键与点击档位圆点，超高档自动切换极光色）。 */
export function ReasoningEffortSlider({
  effortOptions,
  currentEffortIdx,
  currentEffortValue,
  fastEnabled = false,
  disabled = false,
  ariaLabel = "推理强度",
  fallbackLabel = "标准",
  className,
  onCommitIndex,
  onToggleFast,
  onPreviewIndex,
}: ReasoningEffortSliderProps) {
  const [dragIndex, setDragIndex] = React.useState<number | null>(null)
  const trackRef = React.useRef<HTMLDivElement | null>(null)

  const displayIdx = dragIndex !== null ? dragIndex : currentEffortIdx
  const activeEffortOption = effortOptions[displayIdx] ?? effortOptions[0]
  const effortProgress = progressForIndex(displayIdx, effortOptions.length)
  const isUltra = Boolean(
    activeEffortOption && ULTRA_EFFORTS.has(activeEffortOption.value.toLowerCase())
  )

  function resolvePointerIndex(clientX: number): number {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || effortOptions.length <= 1) return 0
    const inset = 18
    const usable = Math.max(1, rect.width - inset * 2)
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left - inset) / usable))
    return Math.round(ratio * (effortOptions.length - 1))
  }

  function handleTrackPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (disabled || effortOptions.length === 0) return
    if (e.pointerType === "mouse" && e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const nextIdx = resolvePointerIndex(e.clientX)
    setDragIndex(nextIdx)
    onPreviewIndex?.(nextIdx)
  }

  function handleTrackPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (dragIndex === null) return
    const nextIdx = resolvePointerIndex(e.clientX)
    if (nextIdx === dragIndex) return
    setDragIndex(nextIdx)
    onPreviewIndex?.(nextIdx)
  }

  function handleTrackPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (dragIndex === null) return
    const finalIdx = resolvePointerIndex(e.clientX)
    setDragIndex(null)
    onPreviewIndex?.(null)
    if (finalIdx !== currentEffortIdx || !currentEffortValue) {
      onCommitIndex(finalIdx)
    }
  }

  function handleTrackPointerCancel() {
    setDragIndex(null)
    onPreviewIndex?.(null)
  }

  function handleTrackKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (disabled || effortOptions.length === 0) return
    const maxIdx = effortOptions.length - 1
    let nextIdx: number | null = null
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      nextIdx = Math.max(0, currentEffortIdx - 1)
    } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      nextIdx = Math.min(maxIdx, currentEffortIdx + 1)
    } else if (e.key === "Home") {
      nextIdx = 0
    } else if (e.key === "End") {
      nextIdx = maxIdx
    }
    if (nextIdx === null) return
    e.preventDefault()
    if (nextIdx !== currentEffortIdx || !currentEffortValue) {
      onCommitIndex(nextIdx)
    }
  }

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled || effortOptions.length === 0 ? -1 : 0}
      aria-label={ariaLabel}
      aria-disabled={disabled}
      aria-valuemin={0}
      aria-valuemax={Math.max(0, effortOptions.length - 1)}
      aria-valuenow={displayIdx}
      aria-valuetext={activeEffortOption?.label || (fastEnabled ? "Fast" : fallbackLabel)}
      onPointerDown={effortOptions.length > 0 ? handleTrackPointerDown : onToggleFast}
      onPointerMove={handleTrackPointerMove}
      onPointerUp={handleTrackPointerUp}
      onPointerCancel={handleTrackPointerCancel}
      onLostPointerCapture={handleTrackPointerCancel}
      onKeyDown={handleTrackKeyDown}
      style={
        {
          "--effort-progress": String(
            effortOptions.length > 0 ? effortProgress : fastEnabled ? 1 : 0
          ),
        } as React.CSSProperties
      }
      className={cn(
        "rc-effort-track focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        isUltra && "is-ultra",
        fastEnabled && "is-fast",
        dragIndex !== null && "is-dragging",
        className
      )}
    >
      <span className="rc-effort-fill" />
      {effortOptions.length > 0 && (
        <div className="absolute inset-0">
          {effortOptions.map((opt, idx) => {
            const stopPct = progressForIndex(idx, effortOptions.length)
            const filled = idx <= displayIdx
            return (
              <button
                key={opt.value}
                type="button"
                tabIndex={-1}
                disabled={disabled}
                title={opt.label}
                aria-label={opt.label}
                onClick={(ev) => {
                  ev.stopPropagation()
                  if (idx !== currentEffortIdx || !currentEffortValue) {
                    onCommitIndex(idx)
                  }
                }}
                style={{
                  left: `calc(18px + (100% - 36px) * ${stopPct} - 12px)`,
                }}
                className="absolute top-0 grid h-full w-6 place-items-center bg-transparent p-0"
              >
                <span
                  className={cn(
                    "size-1 rounded-full",
                    filled ? "bg-white/70" : "bg-muted-foreground/45"
                  )}
                />
              </button>
            )
          })}
        </div>
      )}
      <span className="rc-effort-thumb" />
    </div>
  )
}

/**
 * 统一模型、推理强度粒子滑轨与 Fast 加速开关选择器：
 * - 支持迷你触发器（ghost/outline）与全宽表单卡片（field，可选内联推理控制区）
 * - 使用模态 Popover + 透明遮罩与受约束 ScrollArea，防止点击穿透、滚动穿透和列表溢出重叠
 * - 多 Provider 使用排他手风琴（Accordion），默认仅展开当前选中分组，展开一个自动收起其余
 */
export function ModelPickerPopover({
  catalog,
  value,
  sessionType,
  lockedProvider,
  lockedProviderConfigId,
  disabled = false,
  align = "start",
  placeholder,
  showRuntimeControls = true,
  showServiceTier = true,
  inlineRuntimeControls = false,
  triggerVariant = "ghost",
  triggerClassName,
  onChange,
}: {
  catalog: ModelCatalogProvider[]
  value: ModelPickerValue
  sessionType?: SessionDraftType
  lockedProvider?: string
  lockedProviderConfigId?: string
  disabled?: boolean
  align?: "start" | "center" | "end"
  placeholder?: string
  showRuntimeControls?: boolean
  showServiceTier?: boolean
  inlineRuntimeControls?: boolean
  triggerVariant?: "ghost" | "outline" | "field"
  triggerClassName?: string
  onChange: (next: ModelPickerValue) => void
}) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  // Base UI Accordion 单选模式受控值：最多仅包含 1 个展开的 Provider Key
  const [expandedProviders, setExpandedProviders] = React.useState<string[]>([])

  const visibleProviders = React.useMemo<KeyedProvider[]>(() => {
    const enabled = filterProvidersForSessionType(catalog, sessionType)
    let scoped = enabled
    if (lockedProviderConfigId) {
      const exact = enabled.filter((p) => p.providerConfigId === lockedProviderConfigId)
      if (exact.length > 0) scoped = exact
    } else if (lockedProvider) {
      const matched = enabled.filter((p) => p.provider === lockedProvider)
      if (matched.length > 0) scoped = matched
    }
    const seen = new Map<string, number>()
    return scoped.map((provider, idx) => {
      const base = provider.providerConfigId
        ? `${provider.provider}:${provider.providerConfigId}`
        : `${provider.provider}:${provider.label || idx}`
      const count = seen.get(base) ?? 0
      seen.set(base, count + 1)
      const key = count === 0 ? base : `${base}#${count}`
      return {
        key,
        provider,
        models: Array.isArray(provider.models) ? provider.models : [],
      }
    })
  }, [catalog, sessionType, lockedProvider, lockedProviderConfigId])

  const isUnset =
    Boolean(placeholder) &&
    !value.providerConfigId &&
    !value.provider &&
    !value.model

  const activeEntry = React.useMemo(() => {
    if (isUnset) return undefined
    return (
      visibleProviders.find(
        ({ provider: p }) =>
          (value.providerConfigId && p.providerConfigId === value.providerConfigId) ||
          (!value.providerConfigId && p.provider === value.provider)
      ) ?? visibleProviders[0]
    )
  }, [isUnset, visibleProviders, value.provider, value.providerConfigId])

  const activeProvider = activeEntry?.provider

  const filteredProviders = React.useMemo<KeyedProvider[]>(() => {
    const q = query.trim().toLowerCase()
    return visibleProviders
      .map((entry) => {
        const models = entry.models.filter(
          (m) =>
            !q ||
            m.id.toLowerCase().includes(q) ||
            (m.label || "").toLowerCase().includes(q) ||
            entry.provider.label.toLowerCase().includes(q)
        )
        return { ...entry, models }
      })
      .filter((entry) => entry.models.length > 0)
  }, [visibleProviders, query])

  // 打开面板时重置搜索词、默认展开当前选中 Provider，并按 SWR 策略静默刷新过期/标脏目录
  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen)
      if (nextOpen) {
        setQuery("")
        setExpandedProviders(activeEntry ? [activeEntry.key] : [])
        void refreshModelCatalogIfStale()
      }
    },
    [activeEntry]
  )

  // 仅在搜索词或命中列表变化时自动定位首个命中分组，不拦截用户在搜索态下手动收起手风琴
  React.useEffect(() => {
    if (!open || query.trim().length === 0 || filteredProviders.length === 0) return
    setExpandedProviders((prev) => {
      const currentKey = prev[0]
      if (currentKey && filteredProviders.some((item) => item.key === currentKey)) {
        return prev
      }
      return [filteredProviders[0].key]
    })
  }, [open, query, filteredProviders])

  const activeModelObj = React.useMemo(() => {
    const targetId = value.model || activeProvider?.defaultModel || ""
    return activeProvider?.models?.find((m) => m.id === targetId)
  }, [activeProvider, value.model])

  const effortOptions = React.useMemo(
    () => getReasoningOptionsForModel(activeModelObj),
    [activeModelObj]
  )

  const fastSupported = React.useMemo(
    () => showServiceTier && modelSupportsFast(activeModelObj, activeProvider),
    [showServiceTier, activeModelObj, activeProvider]
  )

  const fastEnabled = showServiceTier && value.serviceTier === "fast"

  const currentEffortValue =
    value.reasoningEffort || activeModelObj?.reasoning?.defaultEffort || ""
  const currentEffortIdx = Math.max(
    0,
    effortOptions.findIndex((o) => o.value === currentEffortValue)
  )
  const activeEffortOption = effortOptions[currentEffortIdx] ?? effortOptions[0]

  function commitEffortAt(idx: number) {
    const opt = effortOptions[idx]
    if (disabled || !opt || opt.value === currentEffortValue) return
    onChange({
      provider: activeProvider?.provider || value.provider,
      providerConfigId: activeProvider?.providerConfigId || value.providerConfigId,
      model: value.model || activeProvider?.defaultModel || "",
      reasoningEffort: opt.value,
      serviceTier: value.serviceTier,
    })
  }

  function handleToggleFast() {
    if (disabled) return
    onChange({
      provider: activeProvider?.provider || value.provider,
      providerConfigId: activeProvider?.providerConfigId || value.providerConfigId,
      model: value.model || activeProvider?.defaultModel || "",
      reasoningEffort: value.reasoningEffort,
      serviceTier: fastEnabled ? "" : "fast",
    })
  }

  function handleSelectModel(prov: ModelCatalogProvider, m: ModelCatalogModel) {
    const itemSupportsFast = showServiceTier && modelSupportsFast(m, prov)
    const nextEfforts = getReasoningOptionsForModel(m)
    const defaultEffort =
      m.reasoning?.defaultEffort &&
      nextEfforts.some((e) => e.value === m.reasoning?.defaultEffort)
        ? m.reasoning.defaultEffort
        : ""
    const keepEffort =
      value.reasoningEffort && nextEfforts.some((e) => e.value === value.reasoningEffort)
        ? value.reasoningEffort
        : defaultEffort || nextEfforts[0]?.value || ""
    const keepFast = itemSupportsFast ? value.serviceTier : ""
    onChange({
      provider: prov.provider,
      providerConfigId: prov.providerConfigId,
      model: m.id,
      reasoningEffort: showRuntimeControls ? keepEffort : "",
      serviceTier: showRuntimeControls ? keepFast : "",
    })
    if (
      inlineRuntimeControls ||
      !showRuntimeControls ||
      (nextEfforts.length === 0 && !itemSupportsFast)
    ) {
      setOpen(false)
    }
  }

  const displayModel = isUnset
    ? placeholder || "选择模型"
    : activeModelObj?.label ||
      value.model ||
      activeProvider?.defaultModel ||
      activeProvider?.label ||
      "选择模型"

  const effortTag =
    showRuntimeControls && currentEffortValue
      ? EFFORT_LABELS[currentEffortValue] || currentEffortValue
      : ""

  const isMultiGroup = filteredProviders.length > 1

  const renderModelRows = (entry: KeyedProvider, indented: boolean) => {
    const prov = entry.provider
    return (
      <div className={cn("flex flex-col gap-0.5", indented && "pl-2")}>
        {entry.models.map((m) => {
          const selected =
            !isUnset &&
            m.id === (value.model || activeProvider?.defaultModel) &&
            (!value.providerConfigId ||
              !prov.providerConfigId ||
              value.providerConfigId === prov.providerConfigId)
          const itemSupportsFast = modelSupportsFast(m, prov)
          return (
            <button
              key={`${entry.key}:${m.id}`}
              type="button"
              disabled={disabled}
              onClick={() => handleSelectModel(prov, m)}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                selected
                  ? "bg-accent font-medium text-accent-foreground"
                  : "text-popover-foreground hover:bg-accent/60"
              )}
            >
              <ModelBrandIcon
                modelId={m.label || m.id}
                provider={prov.provider || prov.providerType}
                providerLabel={prov.label}
                size={15}
                className={selected ? "opacity-100" : "opacity-85"}
              />
              <span className="min-w-0 flex-1 truncate">{m.label || m.id}</span>
              {selected && effortTag && (
                <Badge variant="secondary" className="h-4 shrink-0 px-1.5 text-[10px]">
                  {effortTag}
                </Badge>
              )}
              {showServiceTier && itemSupportsFast && (
                <Badge
                  variant={selected && fastEnabled ? "default" : "secondary"}
                  className={cn(
                    "h-4 shrink-0 gap-0.5 px-1.5 text-[10px]",
                    !(selected && fastEnabled) && "bg-transparent text-muted-foreground"
                  )}
                >
                  <ZapIcon className="size-2.5 fill-current" />
                  {selected && fastEnabled ? "Fast" : null}
                </Badge>
              )}
              {selected && <CheckIcon className="size-3.5 shrink-0 text-primary" />}
            </button>
          )
        })}
      </div>
    )
  }

  const hasRuntimeControls = showRuntimeControls && (effortOptions.length > 0 || fastSupported)
  const modelUnavailable =
    !isUnset && Boolean(value.model) && visibleProviders.length > 0 && !activeModelObj
  const resolvedModelSlug = value.model || activeProvider?.defaultModel || ""

  const renderFieldTrigger = () => (
    <PopoverTrigger
      render={
        <button
          data-slot="model-field"
          type="button"
          disabled={disabled}
          className={cn(
            "flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
            inlineRuntimeControls
              ? "bg-card hover:bg-accent/45"
              : "min-h-11 rounded-xl border border-input bg-background hover:bg-card focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
          )}
        />
      }
    >
      <span className="flex min-w-0 flex-1 items-center gap-3">
        <span className="grid size-8.5 shrink-0 place-items-center rounded-lg bg-card">
          <ModelBrandIcon
            modelId={resolvedModelSlug || activeModelObj?.label}
            provider={activeProvider?.provider || value.provider}
            providerLabel={activeProvider?.label}
            size={17}
          />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                "truncate text-sm",
                isUnset ? "font-normal text-muted-foreground" : "font-semibold text-foreground"
              )}
            >
              {displayModel}
            </span>
            {!isUnset && activeProvider?.label && (
              <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] font-normal">
                {activeProvider.label}
              </Badge>
            )}
            {modelUnavailable && (
              <Badge variant="destructive" className="h-4.5 px-1.5 text-[10px] font-normal">
                模型不可用
              </Badge>
            )}
            {fastEnabled && (
              <Badge variant="default" className="h-4.5 gap-0.5 px-1.5 text-[10px]">
                <ZapIcon className="size-2.5 fill-current" />
                Fast
              </Badge>
            )}
          </span>
          {!isUnset && (
            <span className="truncate font-mono text-[11px] text-muted-foreground">
              {resolvedModelSlug || activeProvider?.provider || "默认模型"}
            </span>
          )}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        {!inlineRuntimeControls && effortTag && (
          <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-medium">
            {effortTag}
          </Badge>
        )}
        <span className="hidden sm:inline">{isUnset ? "选择" : "切换模型"}</span>
        <ChevronDownIcon className="size-4 opacity-65" />
      </span>
    </PopoverTrigger>
  )

  const popoverNode = (
    <Popover open={open} onOpenChange={handleOpenChange} modal>
      {triggerVariant === "field" ? (
        renderFieldTrigger()
      ) : (
        <PopoverTrigger
          render={
            <Button
              type="button"
              size={triggerVariant === "outline" ? "sm" : "xs"}
              variant={triggerVariant}
              disabled={disabled}
              className={cn(
                "max-w-full min-w-0 overflow-hidden gap-1.5 font-normal",
                triggerVariant === "outline"
                  ? "h-9 justify-between px-3 text-foreground"
                  : "max-w-72 text-muted-foreground hover:text-foreground",
                triggerClassName
              )}
            />
          }
        >
          <span
            className={cn(
              "flex min-w-0 items-center gap-1.5",
              triggerVariant === "outline" && "flex-1"
            )}
          >
            {!isUnset && (
              <ModelBrandIcon
                modelId={value.model || activeModelObj?.label || activeProvider?.defaultModel}
                provider={activeProvider?.provider || value.provider}
                providerLabel={activeProvider?.label}
                size={15}
                className="shrink-0"
              />
            )}
            <span
              className={cn(
                "min-w-0 truncate",
                isUnset ? "text-muted-foreground" : "font-medium text-foreground"
              )}
            >
              {displayModel}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {!isUnset && triggerVariant === "outline" && activeProvider?.label && (
              <Badge
                variant="secondary"
                className="h-4 max-w-24 shrink-0 truncate px-1.5 text-[10px] font-normal"
              >
                {activeProvider.label}
              </Badge>
            )}
            {effortTag && (
              <Badge variant="secondary" className="h-4 shrink-0 px-1.5 text-[10px] font-medium">
                {effortTag}
              </Badge>
            )}
            {fastEnabled && (
              <ZapIcon className="shrink-0 fill-current text-primary" />
            )}
            <ChevronDownIcon data-icon="inline-end" className="shrink-0 opacity-60" />
          </span>
        </PopoverTrigger>
      )}

      <PopoverContent
        align={align}
        showBackdrop
        onClick={(e) => e.stopPropagation()}
        className="w-84 gap-2 overflow-hidden rounded-2xl p-2 shadow-lg"
      >
        <PopoverClose className="sr-only">关闭模型选择器</PopoverClose>

        <InputGroup className="h-8 shrink-0 rounded-lg bg-muted/60">
          <InputGroupAddon align="inline-start">
            <SearchIcon className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索模型或模型源…"
            className="text-xs"
          />
        </InputGroup>

        <ScrollArea className="max-h-72 pr-1">
          {filteredProviders.length === 0 ? (
            <Empty className="border-0 py-6">
              <EmptyHeader>
                <EmptyTitle className="text-xs font-normal text-muted-foreground">
                  无匹配模型
                </EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : isMultiGroup ? (
            <Accordion
              value={expandedProviders}
              onValueChange={(vals) => {
                // 排他模式：始终只保留最新展开的单个 Provider
                const next = Array.isArray(vals) ? vals.map(String) : []
                setExpandedProviders(next.length > 0 ? [next[next.length - 1]] : [])
              }}
              className="gap-1"
            >
              {filteredProviders.map((entry) => {
                const prov = entry.provider
                return (
                  <AccordionItem key={entry.key} value={entry.key} className="border-0">
                    <AccordionTrigger className="px-2 py-1.5 text-muted-foreground hover:text-foreground">
                      <span className="flex min-w-0 flex-1 items-center gap-1.5">
                        <ModelBrandIcon
                          modelId={prov.defaultModel}
                          provider={prov.provider || prov.providerType}
                          providerLabel={prov.label}
                          size={14}
                        />
                        <span className="min-w-0 flex-1 truncate">{prov.label}</span>
                        <Badge variant="secondary" className="h-4 px-1.5 text-[10px] tabular-nums">
                          {entry.models.length}
                        </Badge>
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="pb-1">
                      {renderModelRows(entry, true)}
                    </AccordionContent>
                  </AccordionItem>
                )
              })}
            </Accordion>
          ) : (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2 px-2 py-1 text-[11px] font-medium text-muted-foreground">
                <span className="flex min-w-0 items-center gap-1.5">
                  <ModelBrandIcon
                    modelId={filteredProviders[0].provider.defaultModel}
                    provider={
                      filteredProviders[0].provider.provider ||
                      filteredProviders[0].provider.providerType
                    }
                    providerLabel={filteredProviders[0].provider.label}
                    size={13}
                  />
                  <span className="truncate">{filteredProviders[0].provider.label}</span>
                </span>
                <Badge variant="secondary" className="h-4 px-1.5 text-[10px] tabular-nums">
                  {filteredProviders[0].models.length}
                </Badge>
              </div>
              {renderModelRows(filteredProviders[0], false)}
            </div>
          )}
        </ScrollArea>

        {/* 底部一体化推理强度星光粒子滑轨 + Fast 加速开关（内联模式已就地展示时保持紧凑，仅在非内联模式下渲染） */}
        {!inlineRuntimeControls && hasRuntimeControls && (
          <div className="flex shrink-0 flex-col gap-2">
            <Separator />
            <div className="flex flex-col gap-2.5 px-1 pb-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {effortOptions.length > 0 ? "推理强度" : "响应速度"}
                </span>
                <div className="flex items-center gap-1.5">
                  {effortOptions.length > 0 && activeEffortOption && (
                    <Badge variant="secondary" className="h-5 px-2 text-xs font-semibold tabular-nums">
                      {activeEffortOption.label}
                    </Badge>
                  )}
                  {fastSupported && (
                    <Label
                      title="快速响应模式（用量略高）"
                      className="cursor-pointer gap-1.5 text-xs font-medium text-muted-foreground"
                    >
                      <ZapIcon
                        className={cn(
                          "size-3.5 transition-colors",
                          fastEnabled ? "fill-warning text-warning" : "text-muted-foreground"
                        )}
                      />
                      <span className={cn(fastEnabled && "text-foreground")}>Fast</span>
                      <Switch
                        size="sm"
                        checked={fastEnabled}
                        disabled={disabled}
                        onCheckedChange={() => handleToggleFast()}
                      />
                    </Label>
                  )}
                </div>
              </div>

              <ReasoningEffortSlider
                effortOptions={effortOptions}
                currentEffortIdx={currentEffortIdx}
                currentEffortValue={currentEffortValue}
                fastEnabled={fastEnabled}
                disabled={disabled}
                onCommitIndex={commitEffortAt}
                onToggleFast={handleToggleFast}
              />
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )

  if (triggerVariant === "field" && inlineRuntimeControls) {
    return (
      <div data-slot="model-field" className="overflow-hidden rounded-xl border border-input bg-card transition-colors focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/15">
        {popoverNode}
        {hasRuntimeControls && (
          <div className="flex flex-col gap-2.5 border-t border-border bg-muted/35 px-3.5 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {effortOptions.length > 0 ? "推理强度" : "响应速度"}
                </span>
                {effortOptions.length > 0 && activeEffortOption && (
                  <Badge variant="secondary" className="h-5 px-2 text-xs font-semibold tabular-nums">
                    {activeEffortOption.label}
                  </Badge>
                )}
              </div>
              {fastSupported && (
                <Label
                  title="快速响应模式（用量略高）"
                  className="cursor-pointer gap-1.5 text-xs font-medium text-muted-foreground"
                >
                  <ZapIcon
                    className={cn(
                      "size-3.5 transition-colors",
                      fastEnabled ? "fill-warning text-warning" : "text-muted-foreground"
                    )}
                  />
                  <span className={cn(fastEnabled && "text-foreground")}>Fast 加速</span>
                  <Switch
                    size="sm"
                    checked={fastEnabled}
                    disabled={disabled}
                    onCheckedChange={() => handleToggleFast()}
                  />
                </Label>
              )}
            </div>

            {effortOptions.length > 0 && (
              <>
                <ReasoningEffortSlider
                  effortOptions={effortOptions}
                  currentEffortIdx={currentEffortIdx}
                  currentEffortValue={currentEffortValue}
                  fastEnabled={fastEnabled}
                  disabled={disabled}
                  onCommitIndex={commitEffortAt}
                  onToggleFast={handleToggleFast}
                />
                <div className="flex flex-wrap items-center justify-between gap-1 px-0.5">
                  {effortOptions.map((opt, idx) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={disabled}
                      onClick={() => commitEffortAt(idx)}
                      className={cn(
                        "rounded-md px-1.5 py-0.5 text-[11px] transition-colors",
                        idx === currentEffortIdx
                          ? "font-semibold text-foreground"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground"
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    )
  }

  return popoverNode
}
