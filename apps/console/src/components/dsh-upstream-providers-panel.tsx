import { ItemGroup, Item, ItemSeparator } from "@/components/ui/item"
import { Empty } from "@/components/ui/empty"
import { Card } from "@/components/ui/card"
import * as React from "react"
import {
  AlertTriangleIcon,
  EyeIcon,
  EyeOffIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCwIcon,
  Trash2Icon,
} from "lucide-react"
import { fetchModelCatalog } from "@/components/model-picker-popover"
import { NativeSelect } from "@/components/provider-model-editor"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { isAbortError } from "@/lib/gateway-api"
import {
  buildDshCreatePayload,
  buildDshUpdatePayload,
  classifyDshPanelError,
  DSH_API_PROTOCOL_OPTIONS,
  DSH_MAX_MODELS,
  filterSyncableDshSources,
  formatDshApiBadge,
  hasDshSyncTargetConflict,
  normalizeDshRouteIdSuggestion,
  parseDshModelsText,
  resolveDshPanelVisibility,
  type DshPanelErrorKind,
  type DshProviderFormDraft,
} from "@/lib/dsh-upstream-providers"
import {
  platformApi,
  type DshUpstreamApiProtocol,
  type DshUpstreamProviderItem,
  type ProviderConfigItem,
} from "@/lib/platform-api"
import { cn } from "@/lib/utils"

function createEmptyFormDraft(defaultApi: string): DshProviderFormDraft {
  return {
    id: "",
    displayName: "",
    api: defaultApi || "openai-completions",
    baseUrl: "",
    apiKey: "",
    clearApiKey: false,
    modelsText: "",
  }
}

function createEditFormDraft(item: DshUpstreamProviderItem): DshProviderFormDraft {
  return {
    id: item.id,
    displayName: item.displayName || item.id,
    api: item.api || "openai-completions",
    baseUrl: item.baseUrl || "",
    apiKey: "",
    clearApiKey: false,
    modelsText: (item.models ?? []).join("\n"),
  }
}

/**
 * DSH 上游提供商管理面板：
 * - 独立维护与 DSH 的即时读写与同步，不计入外层 ProviderEditSheet 的 dirtyCount；
 * - 新增/编辑/一键同步通过 Portal Dialog 承载，避免嵌套表单误触外层保存。
 */
export function DshUpstreamProvidersPanel({
  provider,
  draftBaseUrl,
  hasUnsavedConnectionDraft,
  allProviders = [],
  onProviderConfigUpdated,
}: {
  provider: ProviderConfigItem
  draftBaseUrl: string
  hasUnsavedConnectionDraft: boolean
  allProviders?: ProviderConfigItem[]
  onProviderConfigUpdated: (updatedConfig: ProviderConfigItem) => void
}) {
  const visibility = resolveDshPanelVisibility({
    savedBaseUrl: provider.baseUrl,
    draftBaseUrl,
  })

  const [providers, setProviders] = React.useState<DshUpstreamProviderItem[]>([])
  const [writable, setWritable] = React.useState(true)
  const [revision, setRevision] = React.useState<number | undefined>(undefined)
  const [supportedApis, setSupportedApis] = React.useState<DshUpstreamApiProtocol[]>(
    DSH_API_PROTOCOL_OPTIONS.map((item) => item.value)
  )
  const [loading, setLoading] = React.useState(false)
  const [loadedOnce, setLoadedOnce] = React.useState(false)
  const [loadError, setLoadError] = React.useState<{
    kind: DshPanelErrorKind
    message: string
  } | null>(null)
  const [modelRefreshWarning, setModelRefreshWarning] = React.useState("")
  const [retryingModelRefresh, setRetryingModelRefresh] = React.useState(false)

  // 一键同步弹窗状态
  const [syncOpen, setSyncOpen] = React.useState(false)
  const [selectedSourceId, setSelectedSourceId] = React.useState("")
  const [syncing, setSyncing] = React.useState(false)
  const [syncServerConflict, setSyncServerConflict] = React.useState(false)
  const [syncError, setSyncError] = React.useState("")

  // 新增/编辑弹窗状态
  const [formOpen, setFormOpen] = React.useState(false)
  const [editingItem, setEditingItem] = React.useState<DshUpstreamProviderItem | null>(null)
  const [formDraft, setFormDraft] = React.useState<DshProviderFormDraft>(() =>
    createEmptyFormDraft("openai-completions")
  )
  const [routeIdManuallyEdited, setRouteIdManuallyEdited] = React.useState(false)
  const [showFormApiKey, setShowFormApiKey] = React.useState(false)
  const [submittingForm, setSubmittingForm] = React.useState(false)
  const [formError, setFormError] = React.useState("")

  // 删除确认弹窗状态
  const [deleteTarget, setDeleteTarget] = React.useState<DshUpstreamProviderItem | null>(null)
  const [deleting, setDeleting] = React.useState(false)

  const listAbortRef = React.useRef<AbortController | null>(null)
  const mutating = syncing || submittingForm || deleting

  const loadProviders = React.useCallback(async () => {
    if (!provider.baseUrl?.trim()) return
    listAbortRef.current?.abort()
    const controller = new AbortController()
    listAbortRef.current = controller
    setLoading(true)
    setLoadError(null)
    try {
      const resp = await platformApi.listDshUpstreamProviders(provider.id, {
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      setProviders(Array.isArray(resp.providers) ? resp.providers : [])
      setWritable(resp.writable !== false)
      setRevision(resp.revision)
      if (Array.isArray(resp.supportedApis) && resp.supportedApis.length > 0) {
        setSupportedApis(resp.supportedApis)
      }
      setLoadedOnce(true)
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return
      const classified = classifyDshPanelError(err)
      setLoadError({ kind: classified.kind, message: classified.message })
      setLoadedOnce(true)
    } finally {
      if (listAbortRef.current === controller) {
        setLoading(false)
      }
    }
  }, [provider.baseUrl, provider.id])

  React.useEffect(() => {
    setProviders([])
    setLoadedOnce(false)
    setLoadError(null)
    setModelRefreshWarning("")
    setRevision(undefined)
    if (visibility === "ready") {
      void loadProviders()
    }
    return () => {
      listAbortRef.current?.abort()
    }
  }, [loadProviders, visibility])

  const syncableSources = React.useMemo(
    () => filterSyncableDshSources(allProviders, provider.id),
    [allProviders, provider.id]
  )

  const selectedSource = React.useMemo(
    () => syncableSources.find((item) => item.id === selectedSourceId) ?? null,
    [selectedSourceId, syncableSources]
  )

  const syncConflict =
    syncServerConflict || hasDshSyncTargetConflict(selectedSource, providers)

  const apiSelectOptions = React.useMemo(() => {
    const known = new Map(DSH_API_PROTOCOL_OPTIONS.map((opt) => [opt.value, opt.label]))
    return supportedApis.map((value) => ({
      value,
      label: known.get(value) || value,
    }))
  }, [supportedApis])

  const parsedFormModels = React.useMemo(
    () => parseDshModelsText(formDraft.modelsText),
    [formDraft.modelsText]
  )

  const applyMutationEffects = React.useCallback(
    async (result: {
      config?: ProviderConfigItem
      modelRefreshWarning?: string
      revision?: number
    }) => {
      if (typeof result.revision === "number") {
        setRevision(result.revision)
      }
      if (result.modelRefreshWarning) {
        setModelRefreshWarning(result.modelRefreshWarning)
      } else {
        setModelRefreshWarning("")
      }
      if (result.config) {
        onProviderConfigUpdated(result.config)
      }
      await Promise.all([loadProviders(), fetchModelCatalog(true).catch(() => {})])
    },
    [loadProviders, onProviderConfigUpdated]
  )

  function openSyncDialog() {
    setSyncError("")
    setSyncServerConflict(false)
    if (syncableSources.length === 1) {
      setSelectedSourceId(syncableSources[0]!.id)
    } else if (
      syncableSources.length > 0 &&
      !syncableSources.some((item) => item.id === selectedSourceId)
    ) {
      setSelectedSourceId(syncableSources[0]!.id)
    } else if (syncableSources.length === 0) {
      setSelectedSourceId("")
    }
    setSyncOpen(true)
  }

  function openCreateDialog() {
    setEditingItem(null)
    setFormDraft(createEmptyFormDraft(supportedApis[0] || "openai-completions"))
    setRouteIdManuallyEdited(false)
    setShowFormApiKey(false)
    setFormError("")
    setFormOpen(true)
  }

  function openEditDialog(item: DshUpstreamProviderItem) {
    setEditingItem(item)
    setFormDraft(createEditFormDraft(item))
    setRouteIdManuallyEdited(true)
    setShowFormApiKey(false)
    setFormError("")
    setFormOpen(true)
  }

  async function handleConfirmSync() {
    if (!selectedSource || syncing) return
    setSyncing(true)
    setSyncError("")
    try {
      const resp = await platformApi.syncDshUpstreamProvider(provider.id, {
        sourceProviderId: selectedSource.id,
        ...(syncConflict ? { overwrite: true } : {}),
      })
      await applyMutationEffects(resp)
      setSyncOpen(false)
      const count = resp.provider?.models?.length ?? selectedSource.models?.length ?? 0
      const name = resp.provider?.displayName || selectedSource.displayName
      toast.add({
        title: count > 0 ? `已同步「${name}」，已更新 ${count} 个模型` : `已同步「${name}」`,
        type: "success",
      })
    } catch (err) {
      const classified = classifyDshPanelError(err)
      if (classified.code === "dsh_provider_exists") {
        setSyncServerConflict(true)
        setSyncError("")
      } else {
        setSyncError(classified.message)
      }
    } finally {
      setSyncing(false)
    }
  }

  async function handleSubmitForm() {
    if (submittingForm) return
    setFormError("")
    if (editingItem) {
      const built = buildDshUpdatePayload(formDraft, revision)
      if (!built.payload) {
        setFormError(built.error || "请检查表单输入")
        return
      }
      setSubmittingForm(true)
      try {
        const resp = await platformApi.updateDshUpstreamProvider(
          provider.id,
          editingItem.id,
          built.payload
        )
        await applyMutationEffects(resp)
        setFormOpen(false)
        const count = resp.provider?.models?.length ?? built.payload.models?.length ?? 0
        const name = resp.provider?.displayName || built.payload.displayName || editingItem.id
        toast.add({
          title: `已保存「${name}」，已更新 ${count} 个模型`,
          type: "success",
        })
      } catch (err) {
        const classified = classifyDshPanelError(err)
        setFormError(classified.message)
      } finally {
        setSubmittingForm(false)
      }
      return
    }

    const built = buildDshCreatePayload(formDraft, revision)
    if (!built.payload) {
      setFormError(built.error || "请检查表单输入")
      return
    }
    setSubmittingForm(true)
    try {
      const resp = await platformApi.createDshUpstreamProvider(provider.id, built.payload)
      await applyMutationEffects(resp)
      setFormOpen(false)
      const count = resp.provider?.models?.length ?? built.payload.models.length
      const name = resp.provider?.displayName || built.payload.displayName || built.payload.id
      toast.add({
        title: `已保存「${name}」，已更新 ${count} 个模型`,
        type: "success",
      })
    } catch (err) {
      const classified = classifyDshPanelError(err)
      setFormError(
        classified.code === "dsh_provider_exists"
          ? "该路由 ID 已存在，请更换路由 ID 或直接编辑"
          : classified.message
      )
    } finally {
      setSubmittingForm(false)
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      const resp = await platformApi.deleteDshUpstreamProvider(provider.id, deleteTarget.id)
      const name = deleteTarget.displayName || deleteTarget.id
      await applyMutationEffects(resp)
      setDeleteTarget(null)
      toast.add({
        title: `已删除「${name}」，已更新模型列表`,
        type: "success",
      })
    } catch (err) {
      const classified = classifyDshPanelError(err)
      toast.add({
        title: "删除失败",
        description: classified.message,
        type: "error",
      })
    } finally {
      setDeleting(false)
    }
  }

  async function handleRetryRefreshModels() {
    if (retryingModelRefresh) return
    setRetryingModelRefresh(true)
    try {
      const resp = await platformApi.refreshProviderModels(provider.id)
      if (resp.config) {
        onProviderConfigUpdated(resp.config)
      }
      await fetchModelCatalog(true).catch(() => {})
      setModelRefreshWarning("")
      toast.add({ title: "模型列表已更新", type: "success" })
    } catch (err) {
      const classified = classifyDshPanelError(err)
      toast.add({
        title: "刷新模型失败",
        description: classified.message,
        type: "error",
      })
    } finally {
      setRetryingModelRefresh(false)
    }
  }

  if (visibility === "hidden") {
    return null
  }

  if (visibility === "unsaved-address") {
    return (
      <section>
        <h3 className="mb-2 px-1 text-xs font-medium text-muted-foreground">上游提供商</h3>
        <Card variant="surface" className="px-4 text-xs text-muted-foreground">
          保存连接配置后可管理上游提供商
        </Card>
      </section>
    )
  }

  const actionsDisabled = !writable || mutating || (loading && !loadedOnce)

  return (
    <section className="space-y-2" data-testid="dsh-upstream-providers-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">上游提供商</h3>
          <Badge variant="secondary" className="h-5 px-1.5 text-[11px] tabular-nums">
            {providers.length}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={actionsDisabled}
            onClick={openSyncDialog}
          >
            <RotateCwIcon className="size-3" />
            从 rCodex 同步
          </Button>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={actionsDisabled}
            onClick={openCreateDialog}
          >
            <PlusIcon className="size-3" />
            新增
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={loading || mutating}
            onClick={() => void loadProviders()}
            aria-label="刷新列表"
            title="刷新列表"
          >
            <RefreshCwIcon className={cn("size-3.5", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      {hasUnsavedConnectionDraft && (
        <div className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          <AlertTriangleIcon className="size-3.5 shrink-0" />
          <span>连接配置尚未保存，当前仍连接已保存的 DSH 地址</span>
        </div>
      )}

      {modelRefreshWarning && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning-foreground">
          <span>提供商已保存，模型刷新失败</span>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={retryingModelRefresh}
            onClick={() => void handleRetryRefreshModels()}
          >
            {retryingModelRefresh && <Spinner data-icon="inline-start" />}
            重试刷新模型
          </Button>
        </div>
      )}

      {!writable && loadedOnce && !loadError && (
        <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          当前 DSH 配置为只读，无法修改上游提供商
        </div>
      )}

      {loading && !loadedOnce ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-14 w-full rounded-lg" />
          <Skeleton className="h-14 w-full rounded-lg" />
        </div>
      ) : loadError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning-soft px-3 py-2.5 text-xs text-warning-foreground">
          <span>{loadError.message}</span>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={loading}
            onClick={() => void loadProviders()}
          >
            重试
          </Button>
        </div>
      ) : providers.length === 0 ? (
        <Empty className="tonal-surface border-0 flex flex-col items-center justify-center gap-3 rounded-xl px-4 py-6 text-center">
          <span className="text-xs text-muted-foreground">暂无上游提供商</span>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={!writable || mutating}
              onClick={openSyncDialog}
            >
              从 rCodex 同步
            </Button>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={!writable || mutating}
              onClick={openCreateDialog}
            >
              手动新增
            </Button>
          </div>
        </Empty>
      ) : (
        <ItemGroup className="tonal-surface gap-0 rounded-xl px-4">
          {providers.map((item, index) => {
            const apiBadge = formatDshApiBadge(item.api)
            return (
              <div key={item.id} role="listitem">
                {index > 0 && <ItemSeparator className="my-0 bg-border/45" />}
                <Item className="justify-between gap-3 border-0 px-0">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium">
                        {item.displayName || item.id}
                      </span>
                      {apiBadge && (
                        <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                          {apiBadge}
                        </Badge>
                      )}
                      <span className="text-xs text-muted-foreground tabular-nums">
                        · {item.models.length} 个模型
                      </span>
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 text-xs",
                          item.hasApiKey ? "text-success" : "text-muted-foreground"
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "size-1.5 rounded-full",
                            item.hasApiKey ? "bg-success" : "bg-muted-foreground/60"
                          )}
                        />
                        {item.hasApiKey ? "已配密钥" : "未配密钥"}
                      </span>
                    </div>
                    <span
                      className="truncate font-mono text-xs text-muted-foreground"
                      title={item.baseUrl || ""}
                    >
                      {item.baseUrl || "—"}
                    </span>
                    {item.error && (
                      <span className="truncate rounded bg-warning-soft px-1.5 py-0.5 text-xs text-warning-foreground">{item.error}</span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      disabled={!writable || !item.editable || mutating}
                      onClick={() => openEditDialog(item)}
                      aria-label="编辑"
                      title={item.editable ? "编辑" : "该提供商暂不支持编辑"}
                    >
                      <PencilIcon className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      className="hover:text-destructive"
                      disabled={!writable || !item.removable || mutating}
                      onClick={() => setDeleteTarget(item)}
                      aria-label="删除"
                      title={item.removable ? "删除" : "内置提供商不可删除"}
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </div>
                </Item>
              </div>
            )
          })}
        </ItemGroup>
      )}

      {/* 路径 A：从 rCodex 一键同步 Dialog */}
      <Dialog
        open={syncOpen}
        onOpenChange={(next) => {
          if (syncing) return
          setSyncOpen(next)
        }}
      >
        <DialogContent className="tonal-form bg-background sm:max-w-md">
          <DialogHeader>
            <DialogTitle>从 rCodex 同步</DialogTitle>
          </DialogHeader>

          {syncableSources.length === 0 ? (
            <Empty className="tonal-surface border-0 flex flex-col items-center gap-3 rounded-xl px-4 py-6 text-center">
              <span className="text-xs text-muted-foreground">暂无可同步的模型源</span>
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => {
                  setSyncOpen(false)
                  openCreateDialog()
                }}
              >
                手动新增
              </Button>
            </Empty>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="dsh-sync-source">选择来源</Label>
                <NativeSelect
                  value={selectedSourceId}
                  disabled={syncing}
                  onChange={(value) => {
                    setSelectedSourceId(value)
                    setSyncServerConflict(false)
                    setSyncError("")
                  }}
                  options={syncableSources.map((src) => ({
                    value: src.id,
                    label: `${src.displayName}（${src.models?.length ?? 0} 个模型）`,
                  }))}
                />
              </div>

              {selectedSource && (
                <div className="flex flex-col gap-1.5 rounded-lg bg-muted/35 p-3 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-muted-foreground">地址</span>
                    <span
                      className="truncate font-mono text-foreground"
                      title={selectedSource.baseUrl || ""}
                    >
                      {selectedSource.baseUrl || "—"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-muted-foreground">密钥</span>
                    <span className="text-foreground">
                      {selectedSource.hasApiKey ? "已保存（同步时自动带上）" : "未配置"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-muted-foreground">模型</span>
                    <span className="tabular-nums text-foreground">
                      {selectedSource.models?.length ?? 0} 个
                    </span>
                  </div>
                </div>
              )}

              {syncConflict && (
                <div className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning-foreground">
                  DSH 中已存在同名提供商，确认后将覆盖原配置
                </div>
              )}

              {syncError && <p className="text-xs text-destructive">{syncError}</p>}
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              disabled={syncing}
              onClick={() => setSyncOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={syncing || !selectedSource}
              onClick={() => void handleConfirmSync()}
            >
              {syncing && <Spinner data-icon="inline-start" />}
              {syncing ? "同步中" : "确认同步"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 路径 B：新增 / 编辑上游提供商 Dialog */}
      <Dialog
        open={formOpen}
        onOpenChange={(next) => {
          if (submittingForm) return
          setFormOpen(next)
        }}
      >
        <DialogContent className="tonal-form bg-background sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingItem ? "编辑上游提供商" : "新增上游提供商"}</DialogTitle>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="dsh-provider-name">名称</Label>
                <Input
                  id="dsh-provider-name"
                  value={formDraft.displayName}
                  disabled={submittingForm}
                  placeholder="例如 OpenRouter"
                  onChange={(e) => {
                    const nextName = e.target.value
                    setFormDraft((prev) => ({
                      ...prev,
                      displayName: nextName,
                      ...(!editingItem && !routeIdManuallyEdited
                        ? { id: normalizeDshRouteIdSuggestion(nextName) }
                        : {}),
                    }))
                  }}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="dsh-provider-id">路由 ID</Label>
                <Input
                  id="dsh-provider-id"
                  value={formDraft.id}
                  disabled={submittingForm || Boolean(editingItem)}
                  placeholder="例如 openrouter"
                  className="font-mono text-xs"
                  onChange={(e) => {
                    setRouteIdManuallyEdited(true)
                    setFormDraft((prev) => ({ ...prev, id: e.target.value }))
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <Label>接口协议</Label>
                <NativeSelect
                  value={formDraft.api}
                  disabled={submittingForm}
                  onChange={(value) => setFormDraft((prev) => ({ ...prev, api: value }))}
                  options={apiSelectOptions}
                />
              </div>

              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <Label htmlFor="dsh-provider-baseurl">Base URL</Label>
                <Input
                  id="dsh-provider-baseurl"
                  type="url"
                  value={formDraft.baseUrl}
                  disabled={submittingForm}
                  placeholder="https://api.example.com/v1"
                  className="font-mono text-xs"
                  onChange={(e) =>
                    setFormDraft((prev) => ({ ...prev, baseUrl: e.target.value }))
                  }
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="dsh-provider-apikey">API Key</Label>
                {editingItem && (
                  <span className="text-[11px] text-muted-foreground">
                    {editingItem.hasApiKey
                      ? editingItem.apiKeyMasked
                        ? `已配置（${editingItem.apiKeyMasked}）`
                        : "已配置"
                      : "未配置"}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Input
                  id="dsh-provider-apikey"
                  type={showFormApiKey ? "text" : "password"}
                  autoComplete="new-password"
                  value={formDraft.apiKey}
                  disabled={submittingForm || formDraft.clearApiKey}
                  placeholder={
                    editingItem
                      ? "留空保留原密钥，输入新值可覆盖"
                      : "输入 API Key"
                  }
                  className="font-mono text-xs"
                  onChange={(e) =>
                    setFormDraft((prev) => ({ ...prev, apiKey: e.target.value }))
                  }
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={submittingForm || formDraft.clearApiKey}
                  onClick={() => setShowFormApiKey((v) => !v)}
                  aria-label={showFormApiKey ? "隐藏 API Key" : "显示 API Key"}
                >
                  {showFormApiKey ? (
                    <EyeOffIcon className="size-3.5" />
                  ) : (
                    <EyeIcon className="size-3.5" />
                  )}
                </Button>
              </div>
              {editingItem?.hasApiKey && (
                <Label className="mt-1 inline-flex cursor-pointer items-center gap-2 text-xs font-normal text-muted-foreground">
                  <Checkbox
                    checked={formDraft.clearApiKey}
                    disabled={submittingForm}
                    onCheckedChange={(checked) =>
                      setFormDraft((prev) => ({
                        ...prev,
                        clearApiKey: checked,
                        apiKey: checked ? "" : prev.apiKey,
                      }))
                    }
                  />
                  <span>保存时清除已保存密钥</span>
                </Label>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="dsh-provider-models">模型列表</Label>
                <span
                  className={cn(
                    "text-[11px] tabular-nums",
                    parsedFormModels.overLimit ? "text-destructive" : "text-muted-foreground"
                  )}
                >
                  {parsedFormModels.count} / {DSH_MAX_MODELS}
                </span>
              </div>
              <Textarea
                id="dsh-provider-models"
                rows={4}
                value={formDraft.modelsText}
                disabled={submittingForm}
                placeholder="每行一个模型 ID"
                className="font-mono text-xs"
                onChange={(e) =>
                  setFormDraft((prev) => ({ ...prev, modelsText: e.target.value }))
                }
              />
              {parsedFormModels.overLimit && (
                <span className="text-xs text-destructive">最多支持 256 个模型</span>
              )}
            </div>
          </div>

          <DialogFooter className="sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1 text-xs text-destructive">
              {formError || ""}
            </div>
            <div className="flex shrink-0 items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={submittingForm}
                onClick={() => setFormOpen(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                disabled={submittingForm || parsedFormModels.overLimit}
                onClick={() => void handleSubmitForm()}
              >
                {submittingForm && <Spinner data-icon="inline-start" />}
                {submittingForm ? "保存中" : editingItem ? "保存" : "添加"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 路径 C：删除防误触确认 */}
      <ConfirmAlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null)
        }}
        title={`删除上游提供商「${deleteTarget?.displayName || deleteTarget?.id || ""}」？`}
        description={
          (deleteTarget?.models.length ?? 0) > 0
            ? `删除后，其关联的 ${deleteTarget?.models.length ?? 0} 个模型将不再可用。`
            : "删除后不可恢复。"
        }
        cancelLabel="取消"
        confirmLabel={deleting ? "删除中" : "确认删除"}
        destructive
        pending={deleting}
        onConfirm={handleConfirmDelete}
      />
    </section>
  )
}
