import { useModelSpeed } from "@/hooks/use-model-speed"
import type { SpeedResult } from "@/lib/model-speed"
import { DefaultSpeed, SpeedProgress } from "@/components/model-speed"
import * as React from "react"
import {
  BlocksIcon,
  CheckCircle2Icon,
  EyeIcon,
  EyeOffIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { DshUpstreamProvidersPanel } from "@/components/dsh-upstream-providers-panel"
import { fetchModelCatalog } from "@/components/model-picker-popover"
import { ClaudeAccountPanel } from "@/components/claude-account-panel"
import { DevecoAccountPanel } from "@/components/deveco-account-panel"
import {
  AntigravityAccountPanel,
  OfficialCodexAccountPanel,
  ProviderRuntimeBanner,
} from "@/components/provider-account-panels"
import {
  NativeSelect,
  PI_APIS,
  PiCompatEditor,
  ProviderModelEditor,
} from "@/components/provider-model-editor"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { useI18n } from "@/lib/i18n"
import {
  platformApi,
  type ExtensionItem,
  type ExtensionSource,
  type ProviderConfigItem,
  type RuntimeStatusInfo,
  type UsageAnalytics,
} from "@/lib/platform-api"
import {
  allowEmptyDefaultModel,
  buildSavePayload,
  countDirtyChanges,
  createDraftFromProvider,
  formatTokens,
  parseHarnessLaunchUrl,
  providerRequiresApiKey,
  providerTypeLabel,
  resolveProviderCatalogEntry,
  resolveProviderScopedUsage,
  supportsProviderModels,
  usesCliDefaults,
  type ProviderDetailTab,
  type ProviderFormDraft,
  type SummaryCatalogProvider,
} from "@/lib/provider-form-utils"
import {
  matchPresetForProvider,
} from "@/lib/provider-presets"
import { cn } from "@/lib/utils"

export interface ActionBannerState {
  tone: "ok" | "error" | "info"
  text: string
  discoveredModels?: string[]
}

/**
 * 720px 右侧宽编辑抽屉（ProviderEditSheet）：
 * - 吸顶 Header + Line Tabs（连接配置 / 模型 / 扩展 / 高级与用量）；
 * - 仅匹配到扩展源时呈现「扩展」Tab（收编原扩展中心），普通中转站自动隐藏；
 * - 未保存更改时底部吸附 dirty bar，关闭或跳转前拦截确认防丢。
 */
export function ProviderEditSheet({
  open,
  provider,
  onSpeedResult,
  initialTab = "connection",
  initialBanner = null,
  matchedSources,
  linkedRuntime,
  runtimesLoading,
  usage,
  usageAll = null,
  summaryCatalogs,
  allProviders = [],
  togglingEnabled,
  onClose,
  onOpenRuntimes,
  onProviderUpdated,
  onToggleEnabled,
  onRequestDelete,
}: {
  open: boolean
  provider: ProviderConfigItem | null
  onSpeedResult: (r: SpeedResult) => void
  initialTab?: ProviderDetailTab
  initialBanner?: ActionBannerState | null
  matchedSources: ExtensionSource[]
  linkedRuntime: RuntimeStatusInfo | null
  runtimesLoading: boolean
  usage: UsageAnalytics | null
  usageAll?: UsageAnalytics | null
  summaryCatalogs: SummaryCatalogProvider[]
  allProviders?: ProviderConfigItem[]
  togglingEnabled: boolean
  onClose: () => void
  onOpenRuntimes: () => void
  onProviderUpdated: (updated: ProviderConfigItem) => void
  onToggleEnabled: (provider: ProviderConfigItem, checked: boolean) => Promise<void>
  onRequestDelete: (provider: ProviderConfigItem) => void
}) {
  const { isEnglish, t } = useI18n()
  const [detailTab, setDetailTab] = React.useState<ProviderDetailTab>(initialTab)
  const [draft, setDraft] = React.useState<ProviderFormDraft | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [testing, setTesting] = React.useState(false)
  const [refreshingModels, setRefreshingModels] = React.useState(false)
  const [showApiKey, setShowApiKey] = React.useState(false)
  const [showAuthToken, setShowAuthToken] = React.useState(false)
  const [actionBanner, setActionBanner] = React.useState<ActionBannerState | null>(null)
  const [pendingActionAfterDiscard, setPendingActionAfterDiscard] = React.useState<
    "close" | "runtimes" | null
  >(null)

  // 扩展 Tab 独立状态（不计入表单 dirtyCount）
  const [activeExtSourceId, setActiveExtSourceId] = React.useState("")
  const [activeExtCategory, setActiveExtCategory] = React.useState("")
  const [extItems, setExtItems] = React.useState<ExtensionItem[]>([])
  const [extLoading, setExtLoading] = React.useState(false)
  const [extQuery, setExtQuery] = React.useState("")
  const [extWarning, setExtWarning] = React.useState("")
  const [extRefreshTick, setExtRefreshTick] = React.useState(0)

  const hydratedKeyRef = React.useRef("")

  React.useEffect(() => {
    if (!open || !provider) {
      hydratedKeyRef.current = ""
      setDraft(null)
      setActionBanner(null)
      setPendingActionAfterDiscard(null)
      return
    }
    const nextKey = `${provider.id}:${initialTab}`
    if (hydratedKeyRef.current === nextKey) return
    hydratedKeyRef.current = nextKey
    setDetailTab(initialTab)
    setDraft(createDraftFromProvider(provider))
    setShowApiKey(false)
    setShowAuthToken(false)
    setActionBanner(initialBanner)
    setPendingActionAfterDiscard(null)
    setExtQuery("")
  }, [open, provider, initialTab, initialBanner])

  // 当匹配的扩展源变化时，保持或初始化选中的 sourceId 与 category
  React.useEffect(() => {
    if (matchedSources.length === 0) {
      setActiveExtSourceId("")
      setActiveExtCategory("")
      setExtItems([])
      setExtWarning("")
      return
    }
    const nextSource =
      matchedSources.find((s) => s.sourceId === activeExtSourceId) ?? matchedSources[0]!
    if (nextSource.sourceId !== activeExtSourceId) {
      setActiveExtSourceId(nextSource.sourceId)
    }
    const cats = nextSource.categories || []
    if (cats.length > 0 && !cats.some((c) => c.id === activeExtCategory)) {
      setActiveExtCategory(cats[0]!.id)
    } else if (cats.length === 0) {
      setActiveExtCategory("")
    }
  }, [matchedSources, activeExtSourceId, activeExtCategory])

  const selectedExtSource =
    matchedSources.find((s) => s.sourceId === activeExtSourceId) ?? matchedSources[0] ?? null

  // 打开扩展 Tab 时按需加载扩展条目
  React.useEffect(() => {
    if (!open || detailTab !== "extensions" || !selectedExtSource || !activeExtCategory) return
    let alive = true
    setExtLoading(true)
    setExtWarning("")
    platformApi
      .listExtensionItems(selectedExtSource.sourceId, activeExtCategory)
      .then((resp) => {
        if (!alive) return
        setExtItems(Array.isArray(resp.items) ? resp.items : [])
        setExtWarning(resp.warning || "")
      })
      .catch((err) => {
        if (!alive) return
        setExtItems([])
        setExtWarning(err instanceof Error ? err.message : "无法读取该分类扩展")
      })
      .finally(() => {
        if (alive) setExtLoading(false)
      })
    return () => {
      alive = false
    }
  }, [open, detailTab, selectedExtSource, activeExtCategory, extRefreshTick])

  const filteredExtItems = React.useMemo(() => {
    const q = extQuery.trim().toLowerCase()
    if (!q) return extItems
    return extItems.filter(
      (item) =>
        item.name?.toLowerCase().includes(q) ||
        item.description?.toLowerCase().includes(q) ||
        item.id?.toLowerCase().includes(q)
    )
  }, [extItems, extQuery])

  const selectedProviderCatalog = React.useMemo(
    () => resolveProviderCatalogEntry(provider, summaryCatalogs),
    [provider, summaryCatalogs]
  )

  const scopedUsage30d = React.useMemo(
    () => (provider ? resolveProviderScopedUsage(provider, usage) : null),
    [provider, usage]
  )
  const scopedUsageAll = React.useMemo(
    () => (provider ? resolveProviderScopedUsage(provider, usageAll) : null),
    [provider, usageAll]
  )

  const speed = useModelSpeed(provider, draft, linkedRuntime, onSpeedResult, () =>
    setDetailTab("connection")
  )
  const [stopTarget, setStopTarget] = React.useState<"close" | "runtimes" | null>(null)
  if (!provider || !draft) {
    return (
      <Sheet open={false} onOpenChange={() => {}}>
        <SheetContent side="right" showCloseButton={false} />
      </Sheet>
    )
  }

  const isCliDefault = usesCliDefaults(provider.type)
  const supportsModels = supportsProviderModels(provider.type)
  const allowsEmptyDefault = allowEmptyDefaultModel(provider.type)
  const hasExtensions = matchedSources.length > 0
  const extCategoryCount = matchedSources.reduce(
    (sum, src) => sum + (src.categories?.length || 0),
    0
  )
  // DevEco 的模型目录由 CLI 提供，Antigravity 与其他支持模型的 Provider 同样展示「模型」页签
  const showsModelTab = supportsModels || provider.type === "deveco-code"
  const activeTab: ProviderDetailTab =
    (!showsModelTab && detailTab === "models") || (!hasExtensions && detailTab === "extensions")
      ? "connection"
      : detailTab
  const dirtyCount = countDirtyChanges(provider, draft)
  const busy = saving || testing || refreshingModels || togglingEnabled
  const matchedPreset = matchPresetForProvider(provider)
  const brandHint = matchedPreset?.brandKey || provider.providerName || provider.type
  const showFooterBar = activeTab !== "extensions" || dirtyCount > 0

  function patchDraft(updater: (prev: ProviderFormDraft) => ProviderFormDraft) {
    setDraft((prev) => (prev ? updater(prev) : prev))
  }

  function validateDraft(): string {
    if (!provider || !draft) return ""
    if (provider.type === "openai-compatible" && !draft.baseUrl.trim()) {
      return "请先填写 Base URL"
    }
    if (provider.type === "pi-agent") {
      for (const def of draft.modelDefinitions) {
        if (
          def.contextWindow !== undefined &&
          def.maxTokens !== undefined &&
          def.maxTokens > def.contextWindow
        ) {
          return `模型 ${def.id} 的最大输出不能超过上下文窗口`
        }
      }
    }
    return ""
  }

  function attemptLeave(target: "close" | "runtimes") {
    if (speed.running) {
      setStopTarget(target)
      return
    }
    leaveAfterStop(target)
  }

  function leaveAfterStop(target: "close" | "runtimes") {
    if (dirtyCount > 0) {
      setPendingActionAfterDiscard(target)
      return
    }
    if (target === "runtimes") {
      onOpenRuntimes()
    } else {
      onClose()
    }
  }

  async function handleSave(e?: React.FormEvent) {
    e?.preventDefault()
    if (!provider || !draft || saving || speed.active) return
    const errText = validateDraft()
    if (errText) {
      setActionBanner({ tone: "error", text: errText })
      return
    }
    setSaving(true)
    setActionBanner(null)
    try {
      const payload = buildSavePayload(provider, draft)
      const resp = await platformApi.updateProvider(provider.id, payload)
      const updated = resp.config || resp.provider
      if (updated) {
        onProviderUpdated(updated)
        setDraft(createDraftFromProvider(updated))
      }
      await fetchModelCatalog(true)
      setActionBanner({ tone: "ok", text: "配置已保存并同步生效。" })
      toast.add({ title: "模型源配置已保存", type: "success" })
    } catch (err) {
      const msg = err instanceof Error ? err.message : "保存失败，请检查表单"
      setActionBanner({ tone: "error", text: msg })
      toast.add({ title: "保存配置失败", description: msg, type: "error" })
    } finally {
      setSaving(false)
    }
  }

  async function handleTestConnection() {
    if (!provider || !draft || testing) return
    const errText = validateDraft()
    if (errText) {
      setActionBanner({ tone: "error", text: errText })
      return
    }
    setTesting(true)
    setActionBanner({ tone: "info", text: "正在测试连接…" })
    try {
      const payload = buildSavePayload(provider, draft)
      const res = await platformApi.testProvider(provider.id, payload)
      const discovered =
        provider.type !== "pi-agent" && Array.isArray(res.models) && res.models.length > 0
          ? res.models
          : undefined
      if (res.ok) {
        setActionBanner({
          tone: "ok",
          text:
            res.message ||
            (discovered ? `连接可用，发现 ${discovered.length} 个模型。` : "连接测试通过。"),
          discoveredModels: discovered,
        })
      } else {
        setActionBanner({
          tone: "error",
          text: `连接未通过：${res.message || "请检查地址与凭据"}`,
        })
      }
    } catch (err) {
      setActionBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "连接测试失败",
      })
    } finally {
      setTesting(false)
    }
  }

  async function handleRefreshModels() {
    if (!provider || !draft || refreshingModels) return
    setRefreshingModels(true)
    setActionBanner({ tone: "info", text: "正在从服务端刷新模型列表…" })
    try {
      if (
        provider.type === "deepseek-harness" &&
        (draft.authToken.trim() ||
          draft.clearAuthToken ||
          draft.baseUrl.trim() !== (provider.baseUrl || ""))
      ) {
        const res = await platformApi.testProvider(provider.id, buildSavePayload(provider, draft))
        if (!res.ok) throw new Error(res.message || "读取模型列表失败")
        const models = Array.isArray(res.models) ? res.models : []
        patchDraft((prev) => ({
          ...prev,
          models,
          defaultModel: prev.defaultModel || models[0] || "",
        }))
        setActionBanner({ tone: "ok", text: `已读取 ${models.length} 个模型，保存配置后生效。` })
        return
      }

      const resp = await platformApi.refreshProviderModels(provider.id)
      const updated = resp.config
      if (updated) {
        onProviderUpdated(updated)
        setDraft((prev) =>
          prev
            ? {
                ...prev,
                models: Array.isArray(updated.models) ? [...updated.models] : [],
                defaultModel:
                  prev.defaultModel ||
                  updated.defaultModel ||
                  (allowsEmptyDefault ? "" : updated.models?.[0] || ""),
                modelsSource: updated.modelsSource === "remote" ? "remote" : prev.modelsSource,
              }
            : createDraftFromProvider(updated)
        )
      }
      await fetchModelCatalog(true)
      setActionBanner({ tone: "ok", text: "模型列表已刷新。" })
      toast.add({ title: "模型列表已刷新", type: "success" })
    } catch (err) {
      const msg = err instanceof Error ? err.message : "刷新模型列表失败"
      setActionBanner({ tone: "error", text: msg })
      toast.add({ title: "刷新模型失败", description: msg, type: "error" })
    } finally {
      setRefreshingModels(false)
    }
  }

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) attemptLeave("close")
        }}
      >
        <SheetContent
          side="right"
          showCloseButton={false}
          className="flex w-[min(720px,94vw)] flex-col gap-0 tonal-form border-0 bg-background p-0 sm:max-w-[720px]"
        >
          {/* 吸顶顶栏 + 线条 Tabs */}
          <div className="shrink-0 bg-card">
            <header className="flex flex-wrap items-center justify-between gap-3 px-5 pt-3.5 pb-1">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="flex size-[34px] shrink-0 items-center justify-center rounded-[9px] bg-muted/60">
                  <ModelBrandIcon
                    provider={brandHint}
                    providerLabel={provider.displayName}
                    size={19}
                  />
                </span>
                <div className="min-w-0">
                  <SheetTitle className="truncate text-[15px] font-semibold text-foreground">
                    {provider.displayName}
                  </SheetTitle>
                  <div className="mt-0.5 truncate font-mono text-[11.5px] text-muted-foreground">
                    {providerTypeLabel(provider.type)}
                    {provider.baseUrl ? ` · ${provider.baseUrl}` : ""}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2.5">
                <Label className="cursor-pointer gap-2 text-xs font-normal text-muted-foreground">
                  <span className="hidden sm:inline">
                    {provider.enabled ? "已启用" : "已停用"}
                  </span>
                  <Switch
                    aria-busy={togglingEnabled || undefined}
                    checked={provider.enabled}
                    onCheckedChange={(checked) => void onToggleEnabled(provider, checked)}
                    aria-label="启用该模型源"
                  />
                </Label>
                <span className="h-4 w-px bg-border" aria-hidden="true" />
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="关闭"
                  onClick={() => attemptLeave("close")}
                >
                  <XIcon className="size-4" />
                </Button>
              </div>
            </header>

            <div className="overflow-x-auto border-b border-border/70 px-5 no-scrollbar">
              <Tabs
                value={activeTab}
                onValueChange={(v) => setDetailTab(v as ProviderDetailTab)}
              >
                <TabsList variant="line" className="h-9 gap-4.5">
                  <TabsTrigger value="connection" className="px-0.5 text-[13px]">
                    连接配置
                  </TabsTrigger>
                  {showsModelTab && (
                    <TabsTrigger value="models" className="px-0.5 text-[13px]">
                      <span>模型</span>
                      {!isCliDefault && (
                        <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
                          {draft.models.length}
                        </span>
                      )}
                    </TabsTrigger>
                  )}
                  {hasExtensions && (
                    <TabsTrigger value="extensions" className="px-0.5 text-[13px]">
                      <span>扩展</span>
                      <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
                        {extCategoryCount}
                      </span>
                    </TabsTrigger>
                  )}
                  <TabsTrigger value="advanced" className="px-0.5 text-[13px]">
                    高级与用量
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          </div>

          {/* 主体滚动区 + 底部吸附保存栏 */}
          <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-5">
              <div className={cn("flex flex-col pb-4", activeTab === "models" ? "gap-2" : "gap-5")}>
                <SpeedProgress speed={speed} showSort={activeTab === "models"} />
                {actionBanner && (
                  <div
                    className={cn(
                      "flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-xs",
                      actionBanner.tone === "ok" && "bg-muted/55 text-foreground",
                      actionBanner.tone === "error" && "bg-destructive-soft text-destructive",
                      actionBanner.tone === "info" && "bg-muted/45 text-muted-foreground"
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-1.5 break-words">
                      {actionBanner.tone === "ok" && (
                        <CheckCircle2Icon className="size-3.5 shrink-0 text-success" />
                      )}
                      {actionBanner.text}
                    </span>
                    {actionBanner.discoveredModels && actionBanner.discoveredModels.length > 0 && (
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          const list = actionBanner.discoveredModels!
                          patchDraft((prev) => ({
                            ...prev,
                            models: list,
                            modelsSource: "remote",
                            defaultModel:
                              prev.defaultModel || (allowsEmptyDefault ? "" : list[0] || ""),
                          }))
                          setActionBanner({
                            tone: "ok",
                            text: `已同步 ${list.length} 个模型到列表，点击底部「保存配置」生效。`,
                          })
                        }}
                      >
                        同步到模型列表（{actionBanner.discoveredModels.length}）
                      </Button>
                    )}
                  </div>
                )}

                {/* TAB 1: 连接配置 */}
                {activeTab === "connection" && (
                  <div className="flex flex-col gap-4">
                    {!supportsModels && <DefaultSpeed speed={speed} model={draft.defaultModel} />}
                    <ProviderRuntimeBanner
                      providerType={provider.type}
                      runtime={runtimesLoading ? undefined : linkedRuntime}
                      onReady={() => void fetchModelCatalog(true)}
                      onManageCenter={() => attemptLeave("runtimes")}
                    />

                    <div className="space-y-4 rounded-xl tonal-surface p-4">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                          className={
                            provider.type === "openai-compatible" ? "" : "sm:col-span-2"
                          }
                        >
                          <FieldLabel>显示名称</FieldLabel>
                          <Input
                            value={draft.displayName}
                            disabled={busy}
                            onChange={(e) =>
                              patchDraft((d) => ({ ...d, displayName: e.target.value }))
                            }
                            placeholder="在列表与选择器中展示的名称"
                            className="bg-background"
                          />
                        </Field>

                        {provider.type === "openai-compatible" && (
                          <Field>
                            <FieldLabel>Provider 标识</FieldLabel>
                            <Input
                              value={draft.providerName}
                              disabled={busy}
                              onChange={(e) =>
                                patchDraft((d) => ({ ...d, providerName: e.target.value }))
                              }
                              placeholder="例如 openrouter / deepseek"
                              className="bg-background font-mono text-xs"
                            />
                            <FieldDescription>
                              用于模型配置路由的唯一标识；显示名称仅用于界面识别。
                            </FieldDescription>
                          </Field>
                        )}

                        {!isCliDefault && provider.type !== "codex" && (
                          <Field className="sm:col-span-2">
                            <div className="flex items-center justify-between gap-2">
                              <FieldLabel>
                                Base URL
                                {provider.type === "openai-compatible" ? " *" : ""}
                              </FieldLabel>
                              <span className="text-[11px] text-muted-foreground">
                                {provider.type === "openai-compatible"
                                  ? "兼容 OpenAI /v1 接口"
                                  : "留空使用默认接口地址"}
                              </span>
                            </div>
                            <Input
                              type="url"
                              value={draft.baseUrl}
                              disabled={busy || speed.active}
                              onChange={(e) => {
                                const raw = e.target.value
                                if (provider.type === "deepseek-harness") {
                                  const parsed = parseHarnessLaunchUrl(raw)
                                  if (parsed) {
                                    patchDraft((d) => ({
                                      ...d,
                                      baseUrl: parsed.baseUrl,
                                      authToken: d.authToken.trim()
                                        ? d.authToken
                                        : parsed.token || "",
                                    }))
                                    toast.add({
                                      title: "已自动从启动链接提取 Token",
                                      type: "info",
                                    })
                                    return
                                  }
                                }
                                patchDraft((d) => ({ ...d, baseUrl: raw }))
                              }}
                              placeholder={
                                provider.type === "openai-compatible"
                                  ? "https://api.example.com/v1"
                                  : "留空使用默认接口地址"
                              }
                              className="bg-background font-mono text-xs"
                            />
                          </Field>
                        )}

                        {provider.type === "pi-agent" && (
                          <>
                            <Field>
                              <FieldLabel>模型 Provider</FieldLabel>
                              <Input
                                value={draft.modelProvider}
                                maxLength={48}
                                disabled={busy}
                                onChange={(e) =>
                                  patchDraft((d) => ({ ...d, modelProvider: e.target.value }))
                                }
                                placeholder="openai / anthropic / google"
                                className="bg-background"
                              />
                            </Field>
                            <Field>
                              <FieldLabel>API 协议</FieldLabel>
                              <NativeSelect
                                disabled={busy || speed.active}
                                value={draft.modelApi}
                                onChange={(v) => patchDraft((d) => ({ ...d, modelApi: v }))}
                                options={PI_APIS}
                              />
                            </Field>
                          </>
                        )}
                      </div>

                      {providerRequiresApiKey(provider) && (
                        <>
                          <Separator className="bg-border/60" />
                          <Field>
                            <div className="flex items-center justify-between gap-2">
                              <FieldLabel>API Key</FieldLabel>
                              <span className="text-[11px] text-muted-foreground">
                                {provider.hasApiKey
                                  ? "已加密保存"
                                  : provider.type === "claude-code"
                                    ? "可选"
                                    : "尚未保存"}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <Input
                                type={showApiKey ? "text" : "password"}
                                autoComplete="new-password"
                                value={draft.apiKey}
                                disabled={busy || speed.active || draft.clearApiKey}
                                onChange={(e) => patchDraft((d) => ({ ...d, apiKey: e.target.value }))}
                                placeholder={
                                  provider.hasApiKey
                                    ? "留空保持不变，输入新值可覆盖"
                                    : provider.type === "claude-code"
                                      ? "留空则使用 Claude 账号"
                                      : "输入 API Key 后保存"
                                }
                                className="bg-background font-mono text-xs"
                              />
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={busy || draft.clearApiKey}
                                onClick={() => setShowApiKey((v) => !v)}
                                aria-label={showApiKey ? "隐藏 API Key" : "显示 API Key"}
                              >
                                {showApiKey ? (
                                  <EyeOffIcon className="size-3.5" />
                                ) : (
                                  <EyeIcon className="size-3.5" />
                                )}
                                {showApiKey ? "隐藏" : "显示"}
                              </Button>
                            </div>
                            {provider.hasApiKey && (
                              <Label className="mt-1.5 inline-flex cursor-pointer items-center gap-2 text-xs font-normal text-muted-foreground">
                                <Checkbox
                                  checked={draft.clearApiKey}
                                  disabled={busy || speed.active}
                                  onCheckedChange={(checked) =>
                                    patchDraft((d) => ({
                                      ...d,
                                      clearApiKey: checked,
                                      apiKey: checked ? "" : d.apiKey,
                                    }))
                                  }
                                />
                                <span>保存时清除已保存密钥</span>
                              </Label>
                            )}
                          </Field>
                        </>
                      )}

                      {provider.type === "deepseek-harness" && (
                        <>
                          <Separator className="bg-border/60" />
                          <Field>
                            <div className="flex items-center justify-between gap-2">
                              <FieldLabel>Auth Token</FieldLabel>
                              <span className="text-[11px] text-muted-foreground">
                                {provider.hasAuthToken ? "已加密保存" : "尚未保存"}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <Input
                                type={showAuthToken ? "text" : "password"}
                                autoComplete="new-password"
                                value={draft.authToken}
                                disabled={busy || draft.clearAuthToken}
                                onChange={(e) =>
                                  patchDraft((d) => ({ ...d, authToken: e.target.value }))
                                }
                                placeholder={
                                  provider.hasAuthToken
                                    ? "留空保持不变，输入新值可覆盖"
                                    : "填写 DeepSeek Harness 启动链接中的 token"
                                }
                                className="bg-background font-mono text-xs"
                              />
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={busy || draft.clearAuthToken}
                                onClick={() => setShowAuthToken((v) => !v)}
                                aria-label={showAuthToken ? "隐藏 Auth Token" : "显示 Auth Token"}
                              >
                                {showAuthToken ? (
                                  <EyeOffIcon className="size-3.5" />
                                ) : (
                                  <EyeIcon className="size-3.5" />
                                )}
                                {showAuthToken ? "隐藏" : "显示"}
                              </Button>
                            </div>
                            {provider.hasAuthToken && (
                              <Label className="mt-1.5 inline-flex cursor-pointer items-center gap-2 text-xs font-normal text-muted-foreground">
                                <Checkbox
                                  checked={draft.clearAuthToken}
                                  disabled={busy}
                                  onCheckedChange={(checked) =>
                                    patchDraft((d) => ({
                                      ...d,
                                      clearAuthToken: checked,
                                      authToken: checked ? "" : d.authToken,
                                    }))
                                  }
                                />
                                <span>保存时清除已保存 Token</span>
                              </Label>
                            )}
                          </Field>
                        </>
                      )}
                    </div>

                    {provider.type === "codex" && <OfficialCodexAccountPanel provider={provider} />}
                    {provider.type === "antigravity" && (
                      <AntigravityAccountPanel provider={provider} />
                    )}
                    {open && provider.type === "claude-code" && (
                      <ClaudeAccountPanel
                        key={JSON.stringify([provider.id, provider.updatedAt, provider.enabled])}
                        provider={provider}
                      />
                    )}
                    {provider.type === "deveco-code" && <DevecoAccountPanel provider={provider} />}
                    {provider.type === "deepseek-harness" && (
                      <DshUpstreamProvidersPanel
                        provider={provider}
                        draftBaseUrl={draft.baseUrl}
                        hasUnsavedConnectionDraft={
                          draft.baseUrl.trim() !== (provider.baseUrl || "").trim() ||
                          Boolean(draft.authToken.trim()) ||
                          draft.clearAuthToken
                        }
                        allProviders={allProviders}
                        onProviderConfigUpdated={(updatedConfig) => {
                          onProviderUpdated(updatedConfig)
                          setDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  models: updatedConfig.models ?? prev.models,
                                  defaultModel: updatedConfig.defaultModel ?? prev.defaultModel,
                                }
                              : prev
                          )
                        }}
                      />
                    )}
                  </div>
                )}

                {/* TAB 2: 模型管理（DevEco 为 CLI 提供，只读展示） */}
                {activeTab === "models" && showsModelTab && (
                  <>
                    {speed.blocked && speed.blocked !== "暂不支持测速" && (
                      <button
                        type="button"
                        className="self-start text-xs text-warning-foreground underline"
                        onClick={() => setDetailTab("connection")}
                      >
                        {t(speed.blocked)} · {t("连接配置")}
                      </button>
                    )}
                    <ProviderModelEditor
                      providerType={provider.type}
                      providerLabel={provider.displayName}
                      models={draft.models}
                      defaultModel={draft.defaultModel}
                      modelDefinitions={draft.modelDefinitions}
                      piConnection={{
                        modelProvider: draft.modelProvider,
                        baseUrl: draft.baseUrl,
                      }}
                      readOnly={provider.type === "deveco-code"}
                      allowEmptyDefault={allowsEmptyDefault}
                      refreshDisabled={
                        provider.type !== "codex" &&
                        provider.type !== "antigravity" &&
                        provider.type !== "deveco-code" &&
                        !draft.baseUrl.trim()
                      }
                      refreshing={refreshingModels}
                      disabled={busy || refreshingModels}
                      onChangeModels={(next) =>
                        patchDraft((d) => ({ ...d, models: next, modelsSource: "manual" }))
                      }
                      onChangeDefaultModel={(next) => patchDraft((d) => ({ ...d, defaultModel: next }))}
                      onChangeDefinitions={(next) =>
                        patchDraft((d) => ({ ...d, modelDefinitions: next }))
                      }
                      onRefreshModels={handleRefreshModels}
                      speed={speed}
                    />
                  </>
                )}

                {/* TAB 3: 扩展（仅归属于本 Provider 的扩展源） */}
                {activeTab === "extensions" && hasExtensions && selectedExtSource && (
                  <div className="flex flex-col gap-3.5">
                    {matchedSources.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {matchedSources.map((src) => (
                          <Button
                            key={src.sourceId}
                            type="button"
                            size="xs"
                            variant={
                              src.sourceId === selectedExtSource.sourceId
                                ? "secondary"
                                : "outline"
                            }
                            onClick={() => setActiveExtSourceId(src.sourceId)}
                          >
                            {src.displayName}
                          </Button>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      {selectedExtSource.categories?.length > 0 && (
                        <Tabs
                          value={activeExtCategory}
                          onValueChange={setActiveExtCategory}
                        >
                          <TabsList className="h-8">
                            {selectedExtSource.categories.map((cat) => (
                              <TabsTrigger key={cat.id} value={cat.id} className="text-xs">
                                {cat.label}
                              </TabsTrigger>
                            ))}
                          </TabsList>
                        </Tabs>
                      )}

                      <div className="flex items-center gap-1.5">
                        <div className="relative w-48 sm:w-56">
                          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                          <Input
                            value={extQuery}
                            onChange={(e) => setExtQuery(e.target.value)}
                            placeholder="搜索名称或描述…"
                            className="h-8 pl-8 text-xs"
                          />
                        </div>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="secondary"
                          disabled={extLoading}
                          onClick={() => setExtRefreshTick((t) => t + 1)}
                          aria-label="刷新"
                          title="刷新"
                        >
                          <RefreshCwIcon className={cn("size-3.5", extLoading && "animate-spin")} />
                        </Button>
                      </div>
                    </div>

                    {extLoading ? (
                      <div className="flex flex-col gap-2">
                        <Skeleton className="h-14 w-full rounded-xl" />
                        <Skeleton className="h-14 w-full rounded-xl" />
                        <Skeleton className="h-14 w-full rounded-xl" />
                      </div>
                    ) : extWarning || selectedExtSource.statusMessage ? (
                      <div className="rounded-xl tonal-surface px-4 py-6 text-center text-xs text-muted-foreground">
                        {extWarning || selectedExtSource.statusMessage}
                      </div>
                    ) : filteredExtItems.length === 0 ? (
                      <div className="flex flex-col items-center justify-center gap-2 rounded-xl tonal-surface py-10 text-center">
                        <BlocksIcon className="size-6 text-muted-foreground/60" />
                        <p className="text-xs text-muted-foreground">暂无扩展条目</p>
                      </div>
                    ) : (
                      <div className="divide-y divide-border/60 overflow-hidden rounded-xl tonal-surface">
                        {filteredExtItems.map((item) => (
                          <div
                            key={item.id || item.name}
                            className="flex items-start justify-between gap-3 px-4 py-2.5"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[13px] font-medium text-foreground">
                                  {item.name || item.id}
                                </span>
                                {item.version && (
                                  <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                                    {item.version}
                                  </Badge>
                                )}
                                {item.scope && (
                                  <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                                    {item.scope}
                                  </Badge>
                                )}
                              </div>
                              {item.description && (
                                <p className="line-clamp-2 text-xs text-muted-foreground">
                                  {item.description}
                                </p>
                              )}
                            </div>
                            {item.status && (
                              <Badge variant="outline" className="shrink-0 text-[10px]">
                                {item.status}
                              </Badge>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 4: 高级与用量 */}
                {activeTab === "advanced" && (
                  <div className="flex flex-col gap-5">
                    {provider.type === "claude-code" && (
                      <div className="space-y-3.5 rounded-xl tonal-surface p-4">
                        <h3 className="text-xs font-semibold text-muted-foreground">运行参数</h3>
                        <div className="grid gap-4 sm:grid-cols-3">
                          <Field>
                            <FieldLabel>启动命令</FieldLabel>
                            <Input
                              value={draft.command}
                              disabled={busy}
                              onChange={(e) =>
                                patchDraft((d) => ({ ...d, command: e.target.value }))
                              }
                              placeholder="claude"
                              className="bg-background font-mono text-xs"
                            />
                          </Field>
                          <Field>
                            <FieldLabel>Home Path</FieldLabel>
                            <Input
                              value={draft.homePath}
                              disabled={busy}
                              onChange={(e) =>
                                patchDraft((d) => ({ ...d, homePath: e.target.value }))
                              }
                              placeholder="~/.claude"
                              className="bg-background font-mono text-xs"
                            />
                          </Field>
                          <Field>
                            <FieldLabel>权限模式</FieldLabel>
                            <NativeSelect
                              disabled={busy}
                              value={draft.permissionMode}
                              onChange={(v) => patchDraft((d) => ({ ...d, permissionMode: v }))}
                              options={[
                                { value: "default", label: "默认" },
                                { value: "acceptEdits", label: "接受编辑" },
                                { value: "bypassPermissions", label: "跳过确认" },
                                { value: "plan", label: "计划" },
                                { value: "dontAsk", label: "不询问" },
                                { value: "auto", label: "自动" },
                              ]}
                            />
                          </Field>
                        </div>
                      </div>
                    )}

                    {provider.type === "deepseek-harness" && (
                      <div className="space-y-3.5 rounded-xl tonal-surface p-4">
                        <h3 className="text-xs font-semibold text-muted-foreground">运行参数</h3>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <Field>
                            <FieldLabel>启动命令</FieldLabel>
                            <Input
                              value={draft.command}
                              disabled={busy}
                              onChange={(e) =>
                                patchDraft((d) => ({ ...d, command: e.target.value }))
                              }
                              placeholder="dsh"
                              className="bg-background font-mono text-xs"
                            />
                          </Field>
                          <Field>
                            <FieldLabel>Home Path</FieldLabel>
                            <Input
                              value={draft.homePath}
                              disabled={busy}
                              onChange={(e) =>
                                patchDraft((d) => ({ ...d, homePath: e.target.value }))
                              }
                              placeholder="留空使用默认目录"
                              className="bg-background font-mono text-xs"
                            />
                          </Field>
                          <Field className="sm:col-span-2">
                            <FieldLabel>插件列表</FieldLabel>
                            <Textarea
                              rows={3}
                              value={draft.pluginsText}
                              disabled={busy}
                              onChange={(e) =>
                                patchDraft((d) => ({ ...d, pluginsText: e.target.value }))
                              }
                              placeholder="每行一个插件名称"
                              className="bg-background font-mono text-xs"
                            />
                          </Field>
                        </div>
                      </div>
                    )}

                    {provider.type === "pi-agent" && (
                      <div className="space-y-4 rounded-xl tonal-surface p-4">
                        <h3 className="text-xs font-semibold text-muted-foreground">运行参数</h3>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <Field>
                            <FieldLabel>思考级别</FieldLabel>
                            <NativeSelect
                              disabled={busy}
                              value={draft.thinkingLevel}
                              onChange={(v) => patchDraft((d) => ({ ...d, thinkingLevel: v }))}
                              options={["off", "minimal", "low", "medium", "high", "xhigh", "max"].map(
                                (lv) => ({ value: lv, label: lv })
                              )}
                            />
                          </Field>
                          <Field>
                            <FieldLabel>信任模式</FieldLabel>
                            <NativeSelect
                              disabled={busy}
                              value={draft.trustMode}
                              onChange={(v) => patchDraft((d) => ({ ...d, trustMode: v }))}
                              options={[
                                { value: "ask", label: "询问" },
                                { value: "always", label: "始终信任" },
                                { value: "never", label: "从不信任" },
                              ]}
                            />
                          </Field>
                          <Field className="sm:col-span-2">
                            <FieldLabel>会话目录</FieldLabel>
                            <Input
                              value={draft.sessionDir}
                              disabled={busy}
                              onChange={(e) =>
                                patchDraft((d) => ({ ...d, sessionDir: e.target.value }))
                              }
                              placeholder="留空使用默认目录"
                              className="bg-background font-mono text-xs"
                            />
                          </Field>
                          <Field className="sm:col-span-2">
                            <FieldLabel>允许工具</FieldLabel>
                            <Textarea
                              rows={3}
                              value={draft.approvedToolsText}
                              disabled={busy}
                              onChange={(e) =>
                                patchDraft((d) => ({ ...d, approvedToolsText: e.target.value }))
                              }
                              placeholder="每行一个工具名称"
                              className="bg-background font-mono text-xs"
                            />
                          </Field>
                        </div>
                        <PiCompatEditor
                          disabled={busy}
                          value={draft.modelCompat}
                          onChange={(next) => patchDraft((d) => ({ ...d, modelCompat: next }))}
                        />
                      </div>
                    )}

                    {scopedUsage30d && (
                      <div className="flex flex-col gap-3">
                        <h3 className="text-xs font-semibold text-muted-foreground">
                          该模型源 Token 用量（近 30 日）
                        </h3>
                        <div className="grid gap-3 sm:grid-cols-3">
                          <div className="flex flex-col gap-0.5 rounded-xl tonal-surface px-4 py-3">
                            <span className="text-xs text-muted-foreground">近 30 天总 Token</span>
                            <span className="text-base font-semibold tabular-nums">
                              {formatTokens(scopedUsage30d.rawTokens)}
                            </span>
                          </div>
                          <div className="flex flex-col gap-0.5 rounded-xl tonal-surface px-4 py-3">
                            <span className="text-xs text-muted-foreground">有效计费 Token</span>
                            <span className="text-base font-semibold tabular-nums">
                              {formatTokens(scopedUsage30d.effectiveTokens)}
                            </span>
                          </div>
                          <div className="flex flex-col gap-0.5 rounded-xl tonal-surface px-4 py-3">
                            <span className="text-xs text-muted-foreground">累计历史 Token</span>
                            <span className="text-base font-semibold tabular-nums">
                              {formatTokens(
                                scopedUsageAll ? scopedUsageAll.rawTokens : scopedUsage30d.rawTokens
                              )}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {!isCliDefault && (
                      <div className="flex flex-col gap-2.5">
                        <div className="flex items-center justify-between">
                          <h3 className="text-xs font-semibold text-muted-foreground">
                            该模型源模型使用分布
                          </h3>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {selectedProviderCatalog?.usedCount || 0} /{" "}
                            {selectedProviderCatalog?.configuredCount || draft.models.length} 使用中
                          </span>
                        </div>
                        {selectedProviderCatalog?.models &&
                        selectedProviderCatalog.models.length > 0 ? (
                          <div className="flex flex-col gap-1.5">
                            {selectedProviderCatalog.models.map((m, idx) => {
                              const mid = m.id || m.label || `model-${idx}`
                              return (
                                <div
                                  key={mid}
                                  className="flex items-center justify-between gap-3 rounded-lg bg-muted/35 px-3 py-2 text-xs"
                                >
                                  <div className="flex min-w-0 items-center gap-2">
                                    <ModelBrandIcon
                                      modelId={mid}
                                      provider={provider.type}
                                      size={14}
                                    />
                                    <span className="truncate font-mono font-medium">
                                      {m.label || m.id}
                                    </span>
                                    <span className="shrink-0 text-[11px] text-muted-foreground">
                                      {m.sessionCount || 0} 项任务
                                    </span>
                                  </div>
                                  <span className="shrink-0 font-medium tabular-nums">
                                    {formatTokens(m.tokenTotal)} tokens
                                  </span>
                                </div>
                              )
                            })}
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">暂无该模型源的任务用量记录</p>
                        )}
                      </div>
                    )}

                    {/* 独立危险区 */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-destructive-soft/50 p-4">
                      <div>
                        <div className="text-[13px] font-medium text-foreground">删除此模型源</div>
                        <div className="text-xs text-muted-foreground">
                          移除配置与本地保存的凭据，不可撤销。
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy || speed.active}
                        onClick={() => onRequestDelete(provider)}
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        删除模型源
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 底部吸附保存栏 */}
            {showFooterBar && (
              <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-card px-5 py-2.5 shadow-(shadow:--surface-shadow)">
                <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                  {dirtyCount > 0 ? (
                    <>
                      <span className="size-1.5 rounded-full bg-(--brand-dot)" />
                      <span className="text-foreground">
                        {isEnglish ? (
                          <span data-i18n-ignore="true">
                            <strong className="font-semibold tabular-nums">{dirtyCount}</strong>{" "}
                            unsaved {dirtyCount === 1 ? "change" : "changes"}
                          </span>
                        ) : (
                          <>
                            有 <strong className="font-semibold tabular-nums">{dirtyCount}</strong> 项未保存更改
                          </>
                        )}
                      </span>
                    </>
                  ) : (
                    "已同步"
                  )}
                </span>

                <div className="flex items-center gap-2">
                  {dirtyCount > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy || speed.active}
                      onClick={() => {
                        setDraft(createDraftFromProvider(provider))
                        setActionBanner(null)
                        toast.add({ title: "已还原未保存更改", type: "info" })
                      }}
                    >
                      还原
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => handleTestConnection()}
                  >
                    {testing && <Spinner className="size-3.5" />}
                    {testing ? "测试中" : "测试连接"}
                  </Button>
                  <Button type="submit" size="sm" disabled={busy || speed.active || dirtyCount === 0}>
                    {saving && <Spinner className="size-3.5" />}
                    {saving ? "保存中" : "保存配置"}
                  </Button>
                </div>
              </footer>
            )}
          </form>
        </SheetContent>
      </Sheet>

      <ConfirmAlertDialog
        open={!!stopTarget}
        onOpenChange={(v) => {
          if (!v) setStopTarget(null)
        }}
        title="停止正在进行的测速？"
        description={
          isEnglish
            ? `Batch test in progress (${speed.batch?.completed}/${speed.batch?.models.length} complete). Closing will stop the remaining tests.`
            : `批量测速正在进行（已完成 ${speed.batch?.completed}/${speed.batch?.models.length}），关闭将停止剩余测速。`
        }
        confirmClassName="bg-destructive text-white hover:bg-destructive/90 dark:text-background"
        cancelLabel="继续测速"
        confirmLabel="停止并关闭"
        onConfirm={() => {
          speed.stop()
          setStopTarget(null)
          if (stopTarget) leaveAfterStop(stopTarget)
        }}
      />
      {/* 未保存更改拦截确认 */}
      <ConfirmAlertDialog
        open={Boolean(pendingActionAfterDiscard)}
        onOpenChange={(v) => {
          if (!v) setPendingActionAfterDiscard(null)
        }}
        title="放弃未保存的更改？"
        description={
          isEnglish
            ? `You have ${dirtyCount} unsaved ${dirtyCount === 1 ? "change" : "changes"} that will be lost if you leave.`
            : `当前有 ${dirtyCount} 项配置修改尚未保存，离开后将丢失这些改动。`
        }
        cancelLabel="继续编辑"
        confirmLabel="放弃更改"
        destructive
        onConfirm={() => {
          const action = pendingActionAfterDiscard
          setPendingActionAfterDiscard(null)
          if (action === "runtimes") {
            onOpenRuntimes()
          } else {
            onClose()
          }
        }}
      />
    </>
  )
}
