import { useI18n } from "@/lib/i18n"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Checkbox } from "@/components/ui/checkbox"
import type { ModelSpeed } from "@/hooks/use-model-speed"
import { rankModels, type SortKey } from "@/lib/model-speed"
import { SpeedValue, SpeedAction, useBatchSelection } from "@/components/model-speed"
import * as React from "react"
import {
  CheckIcon,
  EllipsisVerticalIcon,
  ChevronDownIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"
import { platformApi, type PiModelDefinition } from "@/lib/platform-api"

export const MAX_PROVIDER_MODELS = 256

export const PI_APIS = [
  { value: "auto", label: "自动" },
  { value: "openai-completions", label: "openai-completions" },
  { value: "openai-responses", label: "openai-responses" },
  { value: "anthropic-messages", label: "anthropic-messages" },
  { value: "google-generative-ai", label: "google-generative-ai" },
]

export const PI_COMPAT_FIELDS: Array<[string, string]> = [
  ["supportsStrictMode", "严格工具校验（OpenAI）"],
  ["supportsStrictTools", "严格工具校验（Anthropic）"],
  ["supportsDeveloperRole", "Developer 角色"],
  ["supportsReasoningEffort", "推理强度参数"],
  ["supportsUsageInStreaming", "流式用量统计"],
  ["supportsFinishReason", "流式结束标记"],
  ["supportsMaxOutputTokens", "最大输出参数（Responses）"],
]

const PI_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const

const EMPTY_SELECT_SENTINEL = "__empty__"

/** 高密度配置下拉框（基于 shadcn Select 原语，兼容空字符串选项并保持外部 props 不变） */
export function NativeSelect({
  value,
  onChange,
  options,
  disabled,
  className,
  ariaLabel,
}: {
  value: string
  onChange: (value: string) => void
  options: Array<{ value: string; label: string }>
  disabled?: boolean
  className?: string
  ariaLabel?: string
}) {
  const normalized = React.useMemo(
    () =>
      options.map((opt) => ({
        ...opt,
        itemValue: opt.value === "" ? EMPTY_SELECT_SENTINEL : opt.value,
      })),
    [options]
  )
  const items = React.useMemo(
    () => normalized.map((opt) => ({ value: opt.itemValue, label: opt.label })),
    [normalized]
  )
  const hasEmptyOption = React.useMemo(
    () => options.some((opt) => opt.value === ""),
    [options]
  )
  const selectValue =
    value === "" && hasEmptyOption ? EMPTY_SELECT_SENTINEL : value || null

  return (
    <Select
      value={selectValue}
      items={items}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) {
          onChange(next === EMPTY_SELECT_SENTINEL ? "" : next)
        }
      }}
    >
      <SelectTrigger aria-label={ariaLabel} className={cn("h-8 w-full text-xs", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {normalized.map((opt) => (
          <SelectItem key={opt.itemValue} value={opt.itemValue} className="text-xs">
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** 协议兼容选项折叠组（供 PI Agent Provider 高级设置与单模型规格共用） */
export function PiCompatEditor({
  value,
  onChange,
  disabled,
}: {
  value: Record<string, unknown>
  onChange: (next: Record<string, unknown>) => void
  disabled?: boolean
}) {
  function setField(key: string, raw: string) {
    const next = { ...value }
    if (!raw) {
      delete next[key]
    } else if (key === "maxTokensField") {
      next[key] = raw
    } else {
      next[key] = raw === "true"
    }
    onChange(next)
  }

  return (
    <Collapsible className="rounded-xl bg-muted/35 p-3">
      <CollapsibleTrigger className="group/collapsible-trigger flex w-full cursor-pointer items-center justify-between text-left text-xs font-medium select-none">
        <span>协议兼容选项</span>
        <ChevronDownIcon className="size-3.5 text-muted-foreground transition-transform duration-150 group-aria-expanded/collapsible-trigger:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-1.5">
        <p className="text-[11px] text-muted-foreground">
          自动继承协议默认值；自定义接口默认关闭严格工具校验。
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {PI_COMPAT_FIELDS.map(([key, label]) => (
            <Field key={key}>
              <FieldLabel className="text-[11px]">{label}</FieldLabel>
              <NativeSelect
                disabled={disabled}
                value={value[key] === undefined ? "" : String(value[key])}
                onChange={(v) => setField(key, v)}
                options={[
                  { value: "", label: "自动" },
                  { value: "true", label: "支持" },
                  { value: "false", label: "不支持" },
                ]}
              />
            </Field>
          ))}
          <Field>
            <FieldLabel className="text-[11px]">输出 Token 字段</FieldLabel>
            <NativeSelect
              disabled={disabled}
              value={typeof value.maxTokensField === "string" ? value.maxTokensField : ""}
              onChange={(v) => setField("maxTokensField", v)}
              options={[
                { value: "", label: "自动" },
                { value: "max_tokens", label: "max_tokens" },
                { value: "max_completion_tokens", label: "max_completion_tokens" },
              ]}
            />
          </Field>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

/**
 * Provider 模型列表编辑器：支持搜索、添加、设为默认（星标）、删除、远端刷新，
 * 当类型为 PI Agent 时额外提供单模型规格/价格/推理档位/元数据查询面板。
 */
export function ProviderModelEditor({
  providerType,
  providerLabel,
  models,
  defaultModel,
  modelDefinitions,
  piConnection,
  refreshDisabled,
  refreshing,
  disabled,
  readOnly,
  allowEmptyDefault = false,
  onChangeModels,
  onChangeDefaultModel,
  onChangeDefinitions,
  onRefreshModels,
  speed,
}: {
  providerType: string
  providerLabel: string
  models: string[]
  defaultModel: string
  modelDefinitions: PiModelDefinition[]
  piConnection?: { modelProvider: string; baseUrl: string }
  refreshDisabled?: boolean
  refreshing?: boolean
  disabled?: boolean
  /** 模型由外部（CLI 目录）提供时只读：隐藏添加/移除，仅允许设默认与刷新。 */
  readOnly?: boolean
  allowEmptyDefault?: boolean
  onChangeModels: (next: string[]) => void
  onChangeDefaultModel: (next: string) => void
  onChangeDefinitions?: (next: PiModelDefinition[]) => void
  onRefreshModels: () => void
  speed: ModelSpeed
}) {
  const { t } = useI18n()
  const [menu, setMenu] = React.useState("")
  const defaultRow = React.useRef<HTMLDivElement>(null)
  const addButton = React.useRef<HTMLButtonElement>(null)
  const isPi = providerType === "pi-agent"
  const [query, setQuery] = React.useState("")
  const [adding, setAdding] = React.useState(false)
  const [newModelInput, setNewModelInput] = React.useState("")
  const [addError, setAddError] = React.useState("")
  const [selectedPiModel, setSelectedPiModel] = React.useState<string>(
    defaultModel || models[0] || ""
  )
  const [lookingUpMeta, setLookingUpMeta] = React.useState(false)

  React.useEffect(() => {
    if (!isPi) return
    if (selectedPiModel && models.includes(selectedPiModel)) return
    setSelectedPiModel(defaultModel || models[0] || "")
  }, [isPi, models, defaultModel, selectedPiModel])

  const aliases = React.useMemo(
    () => new Map(modelDefinitions.map((def) => [def.id, def.name])),
    [modelDefinitions]
  )
  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return models
    return models.filter((id) => {
      const defName = aliases.get(id) || ""
      return `${id} ${defName}`.toLowerCase().includes(q)
    })
  }, [models, aliases, query])

  // 不做分页或截断，直接展示全部匹配模型，方便一次浏览与管理
  const ranked = rankModels(models, speed.sort, speed.current)
  const visible = new Set(filtered)
  const visibleList = ranked.list.filter((id) => visible.has(id))
  const selection = useBatchSelection(speed, visibleList, defaultModel)

  function handleAddModel() {
    if (disabled || readOnly || speed.active) return
    const value = newModelInput.trim()
    if (!value) {
      setAddError("请输入模型 ID")
      return
    }
    if (value.length > 256 || /[\r\n,]/.test(value)) {
      setAddError("请一次添加一个模型 ID，最多 256 个字符")
      return
    }
    if (models.includes(value)) {
      setAddError("该模型已在列表中")
      return
    }
    if (models.length >= MAX_PROVIDER_MODELS) {
      setAddError(`最多支持 ${MAX_PROVIDER_MODELS} 个模型`)
      return
    }
    const next = [...models, value]
    setQuery("")
    onChangeModels(next)
    if (!defaultModel && !allowEmptyDefault) onChangeDefaultModel(value)
    if (isPi) setSelectedPiModel(value)
    setNewModelInput("")
    setAddError("")
    setAdding(false)
    addButton.current?.focus()
  }

  function handleRemoveModel(modelId: string) {
    if (modelId === defaultModel) {
      toast.add({ title: "无法删除默认模型", description: "请先将其他模型设为默认", type: "info" })
      return
    }
    onChangeModels(models.filter((m) => m !== modelId))
  }

  // PI Agent 单模型定义读写
  const activeDef: PiModelDefinition | null = React.useMemo(() => {
    if (!isPi || !selectedPiModel) return null
    return modelDefinitions.find((d) => d.id === selectedPiModel) ?? { id: selectedPiModel }
  }, [isPi, selectedPiModel, modelDefinitions])

  function updateActiveDef(updater: (prev: PiModelDefinition) => PiModelDefinition) {
    if (!activeDef || !onChangeDefinitions) return
    const nextDef = updater(structuredClone(activeDef))
    const exists = modelDefinitions.some((d) => d.id === activeDef.id)
    const nextList = exists
      ? modelDefinitions.map((d) => (d.id === activeDef.id ? nextDef : d))
      : [...modelDefinitions, nextDef]
    onChangeDefinitions(nextList)
  }

  function resetActiveDef() {
    if (!activeDef || !onChangeDefinitions) return
    onChangeDefinitions(modelDefinitions.filter((d) => d.id !== activeDef.id))
    toast.add({ title: "已重置为自动规格", type: "info" })
  }

  async function handleLookupMetadata() {
    if (!activeDef || lookingUpMeta) return
    setLookingUpMeta(true)
    try {
      const resp = await platformApi.lookupPiModelMetadata({
        modelId: activeDef.id,
        modelProvider: piConnection?.modelProvider || "",
        baseUrl: piConnection?.baseUrl || "",
      })
      if (!resp.found || !resp.model) {
        toast.add({
          title: "未在内置目录匹配到该模型",
          description: resp.message || "可手动填写上下文窗口与能力参数",
          type: "info",
        })
        return
      }
      const m = resp.model
      updateActiveDef((prev) => ({
        ...prev,
        name: m.name ?? prev.name,
        reasoning: m.reasoning ?? prev.reasoning,
        input: m.input ?? prev.input,
        contextWindow: m.contextWindow ?? prev.contextWindow,
        maxTokens: m.maxTokens ?? prev.maxTokens,
        cost: m.cost ?? prev.cost,
      }))
      toast.add({
        title: "已填充模型参考规格",
        description: resp.source ? `来源：${resp.source}` : undefined,
        type: "success",
      })
    } catch (err) {
      toast.add({
        title: "查询模型规格失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setLookingUpMeta(false)
    }
  }

  const addingLocked = disabled || speed.active || selection.pick
  const closeAdd = () => {
    setAdding(false)
    setAddError("")
    setNewModelInput("")
    addButton.current?.focus()
  }
  const add = !readOnly && (
    <Button type="button" ref={addButton} size="sm" className="h-8"
      aria-expanded={adding} disabled={addingLocked || models.length >= MAX_PROVIDER_MODELS}
      onClick={() => adding ? closeAdd() : setAdding(true)}>
      <PlusIcon data-icon="inline-start" />{t("添加模型")}
    </Button>
  )
  const refresh = (
    <Button type="button" size="icon-sm" variant="ghost" className="size-8"
      title={t("刷新远端模型")} aria-label={t("刷新远端模型")}
      disabled={disabled || speed.active || refreshDisabled || refreshing || selection.pick || adding}
      onClick={onRefreshModels}>
      {refreshing ? <Spinner /> : <RefreshCwIcon />}
    </Button>
  )
  const brand = (id: string) => (
    <span className="grid size-[22px] shrink-0 place-items-center rounded-[6px] bg-muted">
      <ModelBrandIcon modelId={id} provider={providerType} providerLabel={providerLabel} size={14} />
    </span>
  )
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {models.length > 0 && (defaultModel || allowEmptyDefault) && (
        <div className="relative flex min-h-[42px] items-center gap-2 overflow-hidden rounded-[10px] bg-card px-2.5 shadow-(shadow:--surface-shadow)">
          <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-(--brand-dot)" />
          <button type="button" title={defaultModel || t("跟随 CLI 默认")}
            className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-default"
            disabled={!models.includes(defaultModel)}
            onClick={() => {
              setQuery("")
              requestAnimationFrame(() => {
                defaultRow.current?.focus({ preventScroll: true })
                defaultRow.current?.scrollIntoView({ block: "nearest" })
              })
            }}>
            <span className="shrink-0 text-xs font-medium text-muted-foreground">{t("默认")}</span>
            {brand(defaultModel)}
            <span className="truncate font-mono text-model-id font-semibold">{defaultModel || t("跟随 CLI 默认")}</span>
          </button>
          <SpeedValue speed={speed} model={defaultModel} compact />
          <SpeedAction speed={speed} model={defaultModel} disabled={disabled || selection.pick || adding} />
        </div>
      )}
      {models.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative min-w-32 flex-1 max-sm:basis-full">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault() }}
              aria-label={t("筛选模型…")} placeholder={t("筛选模型…")}
              className="h-8 bg-card! pr-16 pl-8 text-xs" />
            <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center font-mono text-[11.5px] text-muted-foreground tabular-nums">
              {query.trim() && filtered.length + "/"}{models.length}
            </span>
          </div>
          {models.some(id => speed.samples.has(id)) && (
            <NativeSelect className="w-auto" value={speed.sort} ariaLabel={t("排序")}
              onChange={(v) => speed.setSort(v as SortKey)}
              options={[
                { value: "default", label: t("默认顺序") },
                { value: "ttft", label: t("首字最快") },
                { value: "tps", label: t("速率最快") },
                { value: "total", label: t("总耗时最短") },
              ]} />
          )}
          {!adding && !disabled && selection.button}
          {add}{refresh}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-[10px] bg-card px-4 py-6 text-center text-xs text-muted-foreground">
          {readOnly ? t("DevEco Code CLI 暂未返回模型目录，可点「刷新远端模型」重试。") : t("暂无模型，可点击「添加模型」手动录入或「刷新远端模型」拉取。")}
          <div className="flex items-center gap-2">{add}{refresh}</div>
        </div>
      )}
      {adding && !readOnly && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-[10px] bg-card p-2 motion-safe:animate-in motion-safe:slide-in-from-top-1">
          <Input autoFocus value={newModelInput} disabled={addingLocked}
            onChange={(e) => {setNewModelInput(e.target.value); setAddError("")}}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === "Enter") {e.preventDefault(); handleAddModel()}
              if (e.key === "Escape") {e.preventDefault(); e.stopPropagation(); closeAdd()}
            }}
            aria-invalid={!!addError} aria-label={t("输入模型 ID")} placeholder={t("输入模型 ID")}
            className="h-8 min-w-0 flex-1 font-mono text-xs" />
          <Button type="button" size="icon-sm" disabled={addingLocked} onClick={handleAddModel} aria-label={t("确认添加")}><CheckIcon /></Button>
          <Button type="button" size="icon-sm" variant="ghost" onClick={closeAdd} aria-label={t("取消")}><XIcon /></Button>
          {addError && <p role="alert" className="w-full text-xs text-destructive-foreground">{t(addError)}</p>}
        </div>
      )}

      {speed.cli && <span className="text-[11px] text-muted-foreground">耗时含本机运行时启动</span>}
      {speed.cacheFailed && (
        <span role="status" className="text-xs text-muted-foreground">
          未能载入近期测速结果
        </span>
      )}
      {speed.dirty && !speed.blocked && (
        <span className="text-xs text-warning-foreground">基于未保存草稿</span>
      )}
      {selection.controls}
      {models.length > 0 && filtered.length === 0 && (
        <p className="py-4 text-center text-xs text-muted-foreground">{t("没有匹配的模型条目")}</p>
      )}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 [@media(hover:none)]:grid-cols-1">
        {visibleList.map((id) => {
          const current = id === defaultModel
          const pending = speed.pending.includes(id)
          const alias = isPi && aliases.get(id)
          const checked = selection.chosen.includes(id)
          const locked = !!disabled || (!checked && selection.chosen.length >= speed.limit)
          const actions = (mobile: boolean) => (
            <>
              {(!current || allowEmptyDefault) && (
                <Button type="button" variant="ghost" size="xs" disabled={disabled || speed.active}
                  onClick={() => onChangeDefaultModel(current ? "" : id)}>
                  {current ? t("清除默认") : t("设为默认")}
                </Button>
              )}
              {(!pending || mobile) && <SpeedAction speed={speed} model={id} disabled={disabled || adding} />}
              {!readOnly && (
                <span title={current ? t("请先将其他模型设为默认") : t("移除模型")}>
                  <Button type="button" variant="ghost" size={mobile ? "xs" : "icon-xs"}
                    disabled={current || disabled || speed.active}
                    aria-label={t("移除模型") + " " + id}
                    onClick={() => handleRemoveModel(id)}
                    className="text-muted-foreground hover:text-destructive-foreground">
                    <XIcon />{mobile && t("移除模型")}
                  </Button>
                </span>
              )}
            </>
          )
          const name = (
            <>
              {alias && <span className="block truncate text-xs font-medium">{alias}</span>}
              <span className={cn("block truncate font-mono text-model-id font-medium", alias && "text-[11px] text-muted-foreground")}>{id}</span>
            </>
          )
          return (
            <div key={id} ref={current ? defaultRow : undefined} tabIndex={-1} title={id}
              className={cn(
                "group relative flex min-h-10 min-w-0 items-center gap-1.5 rounded-[10px] bg-card px-2.5 py-1.5 shadow-(shadow:--surface-shadow) transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                isPi && "min-h-[46px]",
                isPi && selectedPiModel === id && "bg-muted",
                selection.pick && checked && "ring-1 ring-primary",
                selection.pick && !checked && locked && "opacity-50"
              )}>
              {current && <span className="absolute inset-y-2 left-0 w-[2.5px] rounded-r-full bg-(--brand-dot)" />}
              {selection.pick && (
                <Checkbox checked={checked} disabled={locked} aria-label={id}
                  className="static size-[15px] after:inset-0 after:z-10 after:cursor-pointer"
                  onCheckedChange={() => selection.toggle(id)} />
              )}
              {brand(id)}
              {isPi && !selection.pick ? (
                <button type="button" title={id} className="min-w-0 truncate text-left"
                  aria-pressed={selectedPiModel === id} onClick={() => setSelectedPiModel(id)}>{name}</button>
              ) : <span className="min-w-0 truncate" title={id}>{name}</span>}
              {current && <CheckIcon aria-label={t("当前默认模型")} className="size-3.5 shrink-0 text-(--brand-dot)" />}
              <span className="ml-auto" />
              <SpeedValue speed={speed} model={id} ratio={ranked.ratio(id)} compact />
              {!selection.pick && (
                <>
                  {pending && !speed.running && (
                    <span className="hidden sm:inline-flex [@media(hover:none)]:hidden">
                      <SpeedAction speed={speed} model={id} />
                    </span>
                  )}
                  {!pending && <div className="pointer-events-none absolute inset-y-1 right-1 hidden items-center gap-0.5 rounded-r-lg bg-linear-to-r from-transparent to-muted to-5 pl-5 opacity-0 transition-opacity focus-within:pointer-events-auto focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 group-has-[.speed-recovery]:right-24 sm:flex [@media(hover:none)]:hidden">
                    {actions(false)}
                  </div>}
                  <Popover open={menu === id} onOpenChange={(open) => setMenu(open ? id : "")}>
                    <PopoverTrigger render={<Button type="button" variant="ghost" size="icon-xs" />}
                      aria-label={t("更多操作") + " " + id} className="shrink-0 sm:hidden [@media(hover:none)]:inline-flex">
                      <EllipsisVerticalIcon />
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-auto max-w-[85vw] gap-1 p-1.5 [&_button]:h-10 [&_button]:w-full"
                      onClick={(e) => { if ((e.target as Element).closest("button")) setMenu("") }}>
                      <span className="truncate px-2 py-1 font-mono text-xs text-muted-foreground">{id}</span>
                      {actions(true)}
                    </PopoverContent>
                  </Popover>
                </>
              )}
            </div>
          )
        })}
      </div>

      {/* PI Agent 单模型规格详情编辑器 */}
      {isPi && activeDef && (
        <div className="flex flex-col gap-3 rounded-[10px] bg-card p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <ModelBrandIcon modelId={activeDef.id} provider={providerType} size={16} />
              <span className="min-w-0 truncate text-xs font-semibold">模型规格 · {activeDef.id}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={disabled || lookingUpMeta}
                onClick={handleLookupMetadata}
              >
                {lookingUpMeta ? (
                  <Spinner className="size-3" />
                ) : (
                  <SparklesIcon className="size-3" />
                )}
                查询参考规格
              </Button>
              <SpeedAction speed={speed} model={activeDef.id} disabled={disabled} />
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={disabled}
                onClick={resetActiveDef}
              >
                <RotateCcwIcon className="size-3" />
                重置为自动
              </Button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field>
              <FieldLabel className="text-xs">显示名称</FieldLabel>
              <Input
                value={activeDef.name ?? ""}
                disabled={disabled}
                maxLength={160}
                placeholder={activeDef.id}
                onChange={(e) =>
                  updateActiveDef((d) => {
                    const v = e.target.value.trim()
                    if (v) d.name = v
                    else delete d.name
                    return d
                  })
                }
                className="h-8 text-xs"
              />
            </Field>
            <Field>
              <FieldLabel className="text-xs">API 协议覆盖</FieldLabel>
              <NativeSelect
                disabled={disabled}
                value={activeDef.api ?? ""}
                onChange={(v) =>
                  updateActiveDef((d) => {
                    if (v) d.api = v
                    else delete d.api
                    return d
                  })
                }
                options={PI_APIS.map((a) => ({
                  value: a.value === "auto" ? "" : a.value,
                  label: a.value === "auto" ? "继承 Provider" : a.label,
                }))}
              />
            </Field>
            <Field>
              <FieldLabel className="text-xs">推理能力</FieldLabel>
              <NativeSelect
                disabled={disabled}
                value={activeDef.reasoning === undefined ? "" : String(activeDef.reasoning)}
                onChange={(v) =>
                  updateActiveDef((d) => {
                    if (!v) delete d.reasoning
                    else d.reasoning = v === "true"
                    return d
                  })
                }
                options={[
                  { value: "", label: "自动" },
                  { value: "true", label: "支持" },
                  { value: "false", label: "不支持" },
                ]}
              />
            </Field>
            <Field>
              <FieldLabel className="text-xs">图片输入</FieldLabel>
              <NativeSelect
                disabled={disabled}
                value={
                  activeDef.input === undefined
                    ? ""
                    : String(activeDef.input.includes("image"))
                }
                onChange={(v) =>
                  updateActiveDef((d) => {
                    if (!v) delete d.input
                    else d.input = v === "true" ? ["text", "image"] : ["text"]
                    return d
                  })
                }
                options={[
                  { value: "", label: "自动" },
                  { value: "true", label: "支持" },
                  { value: "false", label: "不支持" },
                ]}
              />
            </Field>
            <Field>
              <FieldLabel className="text-xs">上下文窗口（Token）</FieldLabel>
              <Input
                type="number"
                min={1}
                max={10_000_000}
                disabled={disabled}
                value={activeDef.contextWindow ?? ""}
                placeholder="自动"
                onChange={(e) =>
                  updateActiveDef((d) => {
                    if (e.target.value === "") delete d.contextWindow
                    else d.contextWindow = Number(e.target.value)
                    return d
                  })
                }
                className="h-8 text-xs"
              />
            </Field>
            <Field>
              <FieldLabel className="text-xs">最大输出（Token）</FieldLabel>
              <Input
                type="number"
                min={1}
                max={1_000_000}
                disabled={disabled}
                value={activeDef.maxTokens ?? ""}
                placeholder="自动"
                onChange={(e) =>
                  updateActiveDef((d) => {
                    if (e.target.value === "") delete d.maxTokens
                    else d.maxTokens = Number(e.target.value)
                    return d
                  })
                }
                className="h-8 text-xs"
              />
            </Field>
          </div>

          <Collapsible className="rounded-xl bg-background/60 p-3">
            <CollapsibleTrigger className="group/collapsible-trigger flex w-full cursor-pointer items-center justify-between text-left text-xs font-medium select-none">
              <span>价格（美元 / 百万 Token）</span>
              <ChevronDownIcon className="size-3.5 text-muted-foreground transition-transform duration-150 group-aria-expanded/collapsible-trigger:rotate-180" />
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-2.5">
              <div className="grid gap-3 sm:grid-cols-4">
                {(
                  [
                    ["input", "输入"],
                    ["output", "输出"],
                    ["cacheRead", "缓存读取"],
                    ["cacheWrite", "缓存写入"],
                  ] as const
                ).map(([key, label]) => (
                  <Field key={key}>
                    <FieldLabel className="text-[11px]">{label}</FieldLabel>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      disabled={disabled}
                      value={activeDef.cost?.[key] ?? ""}
                      placeholder="自动"
                      onChange={(e) =>
                        updateActiveDef((d) => {
                          const cost = { ...(d.cost || {}) }
                          if (e.target.value === "") delete cost[key]
                          else cost[key] = Number(e.target.value)
                          if (Object.keys(cost).length > 0) d.cost = cost
                          else delete d.cost
                          return d
                        })
                      }
                      className="h-8 text-xs"
                    />
                  </Field>
                ))}
              </div>
            </CollapsibleContent>
          </Collapsible>

          <Collapsible className="rounded-xl bg-background/60 p-3">
            <CollapsibleTrigger className="group/collapsible-trigger flex w-full cursor-pointer items-center justify-between text-left text-xs font-medium select-none">
              <span>推理档位映射</span>
              <ChevronDownIcon className="size-3.5 text-muted-foreground transition-transform duration-150 group-aria-expanded/collapsible-trigger:rotate-180" />
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-1">
              <p className="text-[11px] text-muted-foreground">
                填 - 表示不支持；留空继承默认。xhigh / max 需填写明确的上游映射值。
              </p>
              <div className="mt-2.5 grid gap-2.5 sm:grid-cols-4">
                {PI_THINKING_LEVELS.map((level) => {
                  const rawVal = activeDef.thinkingLevelMap?.[level]
                  const displayVal = rawVal === null ? "-" : rawVal ?? ""
                  return (
                    <Field key={level}>
                      <FieldLabel className="font-mono text-[11px]">{level}</FieldLabel>
                      <Input
                        value={displayVal}
                        disabled={disabled}
                        maxLength={64}
                        placeholder="自动"
                        onChange={(e) =>
                          updateActiveDef((d) => {
                            const map = { ...(d.thinkingLevelMap || {}) }
                            const v = e.target.value.trim()
                            if (!v) delete map[level]
                            else map[level] = v === "-" ? null : v
                            if (Object.keys(map).length > 0) d.thinkingLevelMap = map
                            else delete d.thinkingLevelMap
                            return d
                          })
                        }
                        className="h-8 font-mono text-xs"
                      />
                    </Field>
                  )
                })}
              </div>
            </CollapsibleContent>
          </Collapsible>

          <PiCompatEditor
            disabled={disabled}
            value={activeDef.compat || {}}
            onChange={(next) =>
              updateActiveDef((d) => {
                if (Object.keys(next).length > 0) d.compat = next
                else delete d.compat
                return d
              })
            }
          />
        </div>
      )}
    </div>
  )
}
