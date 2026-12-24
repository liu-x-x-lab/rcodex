import * as React from "react"
import {
  ChevronRightIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
} from "lucide-react"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { fetchModelCatalog } from "@/components/model-picker-popover"
import { PI_APIS, NativeSelect } from "@/components/provider-model-editor"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { GatewayApiError } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { platformApi, type ProviderConfigItem } from "@/lib/platform-api"
import {
  findProvidersForPreset,
  getPresetRuntimeEndpoint,
  getPresetRuntimeMeta,
  nextPresetDisplayName,
  PRESET_RUNTIME_META,
  type PresetPiModelApi,
  type PresetRuntimeKind,
  type ProviderPreset,
} from "@/lib/provider-presets"
import { cn } from "@/lib/utils"

export interface QuickConnectCreatedItem {
  provider: ProviderConfigItem
  syncedModelCount?: number
  refreshError?: string
}

export interface QuickConnectFailedItem {
  runtime: PresetRuntimeKind
  label: string
  error: string
}

export interface QuickConnectResult {
  created: QuickConnectCreatedItem[]
  failed: QuickConnectFailedItem[]
}

/**
 * 「填 Key 启用」弹窗（480px）：
 * - 单次填入 API Key，按需多选接入运行时（Codex / Claude Code / PI Agent）；
 * - 按各运行时预置不同兼容接口地址，多选自动追加运行时后缀防重名；
 * - 批量创建时若部分失败绝不回滚已成功项；自动拉取模型失败亦保留创建。
 */
export function QuickConnectPresetDialog({
  preset,
  providers,
  open,
  onOpenChange,
  onConnected,
  onSavedWithRuntimeWarning,
}: {
  preset: ProviderPreset | null
  providers: ProviderConfigItem[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onConnected: (result: QuickConnectResult) => void
  onSavedWithRuntimeWarning: () => Promise<void>
}) {
  const { isEnglish } = useI18n()
  const [apiKey, setApiKey] = React.useState("")
  const [showKey, setShowKey] = React.useState(false)
  const [autoFetch, setAutoFetch] = React.useState(true)
  const [selectedRuntimes, setSelectedRuntimes] = React.useState<PresetRuntimeKind[]>([
    "openai-compatible",
  ])
  const [runtimeBaseUrls, setRuntimeBaseUrls] = React.useState<
    Partial<Record<PresetRuntimeKind, string>>
  >({})
  const [runtimeUrlErrors, setRuntimeUrlErrors] = React.useState<
    Partial<Record<PresetRuntimeKind, string>>
  >({})
  const [piModelProvider, setPiModelProvider] = React.useState("openai")
  const [piModelApi, setPiModelApi] = React.useState<PresetPiModelApi>("openai-completions")

  const [advancedOpen, setAdvancedOpen] = React.useState(false)
  const [displayName, setDisplayName] = React.useState("")
  const [providerName, setProviderName] = React.useState("")
  const [phase, setPhase] = React.useState<"idle" | "creating" | "fetching">("idle")
  const [errorText, setErrorText] = React.useState("")
  const [keyError, setKeyError] = React.useState("")
  // 所有 Hook 必须在 early return 之前无条件声明，避免 preset 从 null 切换为非空时触发 React Hook 数量不一致崩溃。
  const [confirmDiscardOpen, setConfirmDiscardOpen] = React.useState(false)
  const formId = React.useId()

  const keyInputRef = React.useRef<HTMLInputElement | null>(null)
  const submitting = phase !== "idle"

  React.useEffect(() => {
    if (!open || !preset) return
    const defaultRuntime = preset.supportedRuntimes[0] ?? "openai-compatible"
    const initialUrls: Partial<Record<PresetRuntimeKind, string>> = {}
    for (const rt of preset.supportedRuntimes) {
      initialUrls[rt] = getPresetRuntimeEndpoint(preset, rt).baseUrl
    }
    const piEndpoint = preset.runtimeEndpoints["pi-agent"]

    setApiKey("")
    setShowKey(false)
    setAutoFetch(true)
    setSelectedRuntimes([defaultRuntime])
    setRuntimeBaseUrls(initialUrls)
    setRuntimeUrlErrors({})
    setPiModelProvider(piEndpoint?.modelProvider || "openai")
    setPiModelApi(piEndpoint?.modelApi || "openai-completions")
    setAdvancedOpen(false)
    setDisplayName(
      nextPresetDisplayName(preset, providers, {
        runtime: defaultRuntime,
        withRuntimeSuffix: false,
      })
    )
    setProviderName(preset.id)
    setPhase("idle")
    setErrorText("")
    setKeyError("")
    setConfirmDiscardOpen(false)
    const timer = window.setTimeout(() => {
      keyInputRef.current?.focus()
    }, 60)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, preset?.id])

  const connectedProviders = React.useMemo(() => {
    if (!preset) return []
    return findProvidersForPreset(preset, providers)
  }, [preset, providers])

  const connectedRuntimeSet = React.useMemo(
    () => new Set(connectedProviders.map((p) => p.type)),
    [connectedProviders]
  )

  const orderedSelectedRuntimes = React.useMemo(() => {
    if (!preset) return []
    return preset.supportedRuntimes.filter((rt) => selectedRuntimes.includes(rt))
  }, [preset, selectedRuntimes])

  const plannedMultiNames = React.useMemo(() => {
    if (!preset || orderedSelectedRuntimes.length <= 1) return []
    const reserved = new Set<string>()
    return orderedSelectedRuntimes.map((rt) => {
      const name = nextPresetDisplayName(preset, providers, {
        runtime: rt,
        withRuntimeSuffix: true,
        reservedNames: reserved,
      })
      reserved.add(name)
      return { runtime: rt, name }
    })
  }, [orderedSelectedRuntimes, preset, providers])

  if (!preset) return null

  const runtimeOptions = PRESET_RUNTIME_META.filter((item) =>
    preset.supportedRuntimes.includes(item.id)
  )

  const toggleRuntime = (rt: PresetRuntimeKind) => {
    setErrorText("")
    setSelectedRuntimes((prev) => {
      const exists = prev.includes(rt)
      const next = exists ? prev.filter((item) => item !== rt) : [...prev, rt]
      // 当从多选退回单选且用户未手动改名时，刷新单选默认名
      if (next.length === 1) {
        setDisplayName(
          nextPresetDisplayName(preset, providers, {
            runtime: next[0],
            withRuntimeSuffix: false,
          })
        )
      }
      return next
    })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setErrorText("")
    setKeyError("")
    setRuntimeUrlErrors({})

    const trimmedKey = apiKey.trim()
    if (!trimmedKey) {
      setKeyError("请输入 API Key")
      keyInputRef.current?.focus()
      return
    }
    if (orderedSelectedRuntimes.length === 0) {
      setErrorText("请至少选择 1 个接入运行时")
      return
    }

    const urlErrors: Partial<Record<PresetRuntimeKind, string>> = {}
    for (const rt of orderedSelectedRuntimes) {
      const rawUrl = (runtimeBaseUrls[rt] ?? getPresetRuntimeEndpoint(preset, rt).baseUrl).trim()
      if (!/^https?:\/\/\S+/i.test(rawUrl)) {
        urlErrors[rt] = "请输入有效的 http:// 或 https:// 接口地址"
      }
    }
    if (Object.keys(urlErrors).length > 0) {
      setAdvancedOpen(true)
      setRuntimeUrlErrors(urlErrors)
      return
    }

    const isMulti = orderedSelectedRuntimes.length > 1
    const reservedNames = new Set<string>()
    const createdItems: QuickConnectCreatedItem[] = []
    const failedItems: QuickConnectFailedItem[] = []
    let hadRuntimeWarning = false

    setPhase("creating")
    for (const rt of orderedSelectedRuntimes) {
      const meta = getPresetRuntimeMeta(rt)
      const targetBaseUrl = (
        runtimeBaseUrls[rt] ?? getPresetRuntimeEndpoint(preset, rt).baseUrl
      ).trim()

      const targetDisplayName = isMulti
        ? nextPresetDisplayName(preset, providers, {
            runtime: rt,
            withRuntimeSuffix: true,
            reservedNames,
          })
        : displayName.trim() ||
          nextPresetDisplayName(preset, providers, {
            runtime: rt,
            withRuntimeSuffix: false,
          })
      reservedNames.add(targetDisplayName)

      const payload: Record<string, unknown> =
        rt === "openai-compatible"
          ? {
              type: "openai-compatible",
              displayName: targetDisplayName,
              providerName: providerName.trim() || preset.id,
              baseUrl: targetBaseUrl,
              apiKey: trimmedKey,
              enabled: true,
            }
          : rt === "claude-code"
            ? {
                type: "claude-code",
                displayName: targetDisplayName,
                baseUrl: targetBaseUrl,
                apiKey: trimmedKey,
                enabled: true,
              }
            : {
                type: "pi-agent",
                displayName: targetDisplayName,
                baseUrl: targetBaseUrl,
                apiKey: trimmedKey,
                modelProvider:
                  piModelProvider.trim() ||
                  preset.runtimeEndpoints["pi-agent"]?.modelProvider ||
                  "openai",
                modelApi:
                  piModelApi ||
                  preset.runtimeEndpoints["pi-agent"]?.modelApi ||
                  "openai-completions",
                enabled: true,
              }

      let created: ProviderConfigItem
      try {
        const resp = await platformApi.createProvider(payload)
        created = resp.config
      } catch (err) {
        if (err instanceof GatewayApiError && err.status === 503 && err.details?.saved === true) {
          hadRuntimeWarning = true
          failedItems.push({
            runtime: rt,
            label: meta.shortLabel,
            error: "配置已保存，但运行环境应用失败",
          })
          continue
        }
        failedItems.push({
          runtime: rt,
          label: meta.shortLabel,
          error: err instanceof Error ? err.message : "创建模型源失败",
        })
        continue
      }

      if (autoFetch && rt !== "claude-code") {
        setPhase("fetching")
        try {
          const refreshResp = await platformApi.refreshProviderModels(created.id)
          const updated = refreshResp.config || created
          const count = Array.isArray(updated.models) ? updated.models.length : 0
          createdItems.push({ provider: updated, syncedModelCount: count })
        } catch (err) {
          const refreshError = err instanceof Error ? err.message : "拉取模型列表失败"
          createdItems.push({ provider: created, refreshError })
        } finally {
          setPhase("creating")
        }
      } else {
        createdItems.push({ provider: created })
      }
    }

    setPhase("idle")

    if (createdItems.length > 0 || hadRuntimeWarning) {
      await fetchModelCatalog(true)
    }

    if (createdItems.length === 0) {
      if (hadRuntimeWarning) {
        await onSavedWithRuntimeWarning()
        onOpenChange(false)
        toast.add({
          title: "模型源已保存，但运行环境应用失败，请检查配置",
          type: "warning",
        })
        return
      }
      setErrorText(
        failedItems.map((item) => `${item.label}: ${item.error}`).join("；") ||
          "创建模型源失败，请稍后重试"
      )
      return
    }

    onOpenChange(false)
    onConnected({ created: createdItems, failed: failedItems })
  }

  const singleSelected = orderedSelectedRuntimes.length === 1
  const includesOpenAiCompat = orderedSelectedRuntimes.includes("openai-compatible")
  const includesPiAgent = orderedSelectedRuntimes.includes("pi-agent")

  const requestClose = () => {
    if (submitting) return
    if (apiKey.trim()) {
      setConfirmDiscardOpen(true)
      return
    }
    onOpenChange(false)
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (submitting) return
          if (!next) {
            requestClose()
          } else {
            onOpenChange(true)
          }
        }}
      >
        <DialogContent
          showCloseButton={!submitting}
          className="flex max-h-[88vh] flex-col gap-0 p-0 sm:max-w-[480px]"
        >
          <DialogHeader className="shrink-0 gap-1.5 border-b border-border/70 px-5 pt-5 pb-3.5 pr-12">
            <div className="flex items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-muted/60">
                <ModelBrandIcon
                  provider={preset.brandKey}
                  providerLabel={preset.name}
                  size={20}
                />
              </span>
              <div className="min-w-0">
                <DialogTitle className="truncate text-base">启用 {preset.name}</DialogTitle>
                <DialogDescription className="truncate text-xs">{preset.desc}</DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <form id={formId} onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <div className="flex flex-col gap-3.5">
          {errorText && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{errorText}</AlertDescription>
            </Alert>
          )}

          {/* 1. API Key */}
          <Field>
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor="preset-quick-apikey" className="text-xs font-medium">
                API Key
              </FieldLabel>
              <a
                href={preset.keyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 text-xs font-medium text-info-foreground hover:underline"
              >
                <span>前往获取 Key</span>
                <ExternalLinkIcon className="size-3" />
              </a>
            </div>
            <div className="relative">
              <Input
                ref={keyInputRef}
                id="preset-quick-apikey"
                type={showKey ? "text" : "password"}
                autoComplete="new-password"
                value={apiKey}
                disabled={submitting}
                aria-invalid={Boolean(keyError)}
                onChange={(e) => {
                  setApiKey(e.target.value)
                  if (keyError) setKeyError("")
                }}
                placeholder="sk-..."
                className="h-9 pr-9 font-mono text-xs"
              />
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={submitting}
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
                className="absolute top-1.5 right-1.5 text-muted-foreground"
              >
                {showKey ? <EyeOffIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />}
              </Button>
            </div>
            {keyError ? (
              <p className="text-xs text-destructive">{keyError}</p>
            ) : (
              <FieldDescription className="text-[11px]">
                凭据仅保存在本地 Gateway
              </FieldDescription>
            )}
          </Field>

          {/* 2. 接入运行时（可多选，至少 1 项） */}
          <Field>
            <div className="flex items-center justify-between gap-2">
              <FieldLabel className="text-xs font-medium">接入运行时（至少选 1 项）</FieldLabel>
              <span className="text-[11px] text-muted-foreground">
                {orderedSelectedRuntimes.length === 0 ? (
                  <span className="text-destructive">请至少选择 1 项</span>
                ) : (
                  `已选 ${orderedSelectedRuntimes.length} 项`
                )}
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              {runtimeOptions.map((rt) => {
                const checked = selectedRuntimes.includes(rt.id)
                const alreadyConnected = connectedRuntimeSet.has(rt.id)
                return (
                  <label
                    key={rt.id}
                    className={cn(
                      "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors select-none",
                      checked
                        ? "border-primary/45 bg-primary/[0.04]"
                        : "border-border/70 bg-muted/20 hover:bg-muted/40",
                      submitting && "cursor-not-allowed opacity-60"
                    )}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={submitting}
                      onCheckedChange={() => toggleRuntime(rt.id)}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium text-foreground">{rt.label}</span>
                        {alreadyConnected && (
                          <Badge variant="success" className="h-4 px-1.5 text-[10px]">
                            已接入
                          </Badge>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                        {rt.summary}
                      </p>
                    </div>
                  </label>
                )
              })}
            </div>
            {plannedMultiNames.length > 0 && (
              <p className="text-[11px] text-muted-foreground">
                将自动创建：{plannedMultiNames.map((item) => item.name).join("、")}
              </p>
            )}
          </Field>

          <Label className="inline-flex cursor-pointer items-center gap-2 text-xs font-normal text-foreground">
            <Switch
              size="sm"
              checked={autoFetch}
              disabled={submitting}
              onCheckedChange={setAutoFetch}
            />
            <span>启用后自动拉取可用模型列表</span>
          </Label>

          {/* 3. 高级选项：各运行时 Base URL 与名称/协议 */}
          <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
            <CollapsibleTrigger
              render={
                <button
                  type="button"
                  disabled={submitting}
                  className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                />
              }
            >
              <ChevronRightIcon
                className={cn(
                  "size-3.5 transition-transform duration-150",
                  advancedOpen && "rotate-90"
                )}
              />
              <span>高级选项 · 查看或微调各运行时接口地址</span>
            </CollapsibleTrigger>
            <CollapsibleContent className="mt-2.5 flex flex-col gap-3 rounded-xl bg-muted/45 p-3">
              {orderedSelectedRuntimes.map((rt) => {
                const meta = getPresetRuntimeMeta(rt)
                const defaultUrl = getPresetRuntimeEndpoint(preset, rt).baseUrl
                const value = runtimeBaseUrls[rt] ?? defaultUrl
                const err = runtimeUrlErrors[rt]
                return (
                  <Field key={rt}>
                    <div className="flex items-center justify-between gap-2">
                      <FieldLabel htmlFor={`preset-quick-baseurl-${rt}`} className="text-[11px]">
                        {meta.urlLabel}
                      </FieldLabel>
                      {value.trim() !== defaultUrl && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => {
                            setRuntimeBaseUrls((prev) => ({ ...prev, [rt]: defaultUrl }))
                            setRuntimeUrlErrors((prev) => ({ ...prev, [rt]: undefined }))
                          }}
                          className="cursor-pointer text-[11px] text-info-foreground hover:underline"
                        >
                          恢复默认
                        </button>
                      )}
                    </div>
                    <Input
                      id={`preset-quick-baseurl-${rt}`}
                      type="url"
                      value={value}
                      disabled={submitting}
                      aria-invalid={Boolean(err)}
                      onChange={(e) => {
                        const nextVal = e.target.value
                        setRuntimeBaseUrls((prev) => ({ ...prev, [rt]: nextVal }))
                        if (err) {
                          setRuntimeUrlErrors((prev) => ({ ...prev, [rt]: undefined }))
                        }
                      }}
                      className="h-8 bg-background font-mono text-xs"
                    />
                    {err && <p className="text-[11px] text-destructive">{err}</p>}
                  </Field>
                )
              })}

              {includesPiAgent && (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="preset-quick-pi-provider" className="text-[11px]">
                      PI 模型 Provider
                    </FieldLabel>
                    <Input
                      id="preset-quick-pi-provider"
                      value={piModelProvider}
                      disabled={submitting}
                      maxLength={48}
                      onChange={(e) => setPiModelProvider(e.target.value)}
                      className="h-8 bg-background font-mono text-xs"
                    />
                  </Field>
                  <Field>
                    <FieldLabel className="text-[11px]">PI 默认协议</FieldLabel>
                    <NativeSelect
                      disabled={submitting}
                      value={piModelApi}
                      onChange={(v) => setPiModelApi(v as PresetPiModelApi)}
                      options={PI_APIS}
                    />
                  </Field>
                </div>
              )}

              {(singleSelected || includesOpenAiCompat) && (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {singleSelected && (
                    <Field>
                      <FieldLabel htmlFor="preset-quick-name" className="text-[11px]">
                        显示名称
                      </FieldLabel>
                      <Input
                        id="preset-quick-name"
                        value={displayName}
                        disabled={submitting}
                        onChange={(e) => setDisplayName(e.target.value)}
                        className="h-8 bg-background text-xs"
                      />
                    </Field>
                  )}
                  {includesOpenAiCompat && (
                    <Field>
                      <FieldLabel htmlFor="preset-quick-id" className="text-[11px]">
                        Provider 标识
                      </FieldLabel>
                      <Input
                        id="preset-quick-id"
                        value={providerName}
                        disabled={submitting}
                        onChange={(e) => setProviderName(e.target.value)}
                        className="h-8 bg-background font-mono text-xs"
                      />
                    </Field>
                  )}
                </div>
              )}
            </CollapsibleContent>
          </Collapsible>
              </div>
            </div>

          <DialogFooter className="shrink-0 border-t border-border/70 bg-background/95 px-5 py-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={requestClose}
            >
              取消
            </Button>
            <Button
              type="submit"
              form={formId}
              size="sm"
              disabled={submitting || !apiKey.trim() || orderedSelectedRuntimes.length === 0}
            >
              {submitting && <Spinner className="size-3.5" />}
              {phase === "creating" ? (
                "正在创建…"
              ) : phase === "fetching" ? (
                "正在拉取模型…"
              ) : isEnglish ? (
                <span data-i18n-ignore="true">Connect &amp; Enable</span>
              ) : (
                "启用并接入"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <ConfirmAlertDialog
      open={confirmDiscardOpen}
      onOpenChange={setConfirmDiscardOpen}
      title="放弃未保存的更改？"
      description="你已填写 API Key 尚未保存接入，关闭后输入内容将丢失。"
      cancelLabel="继续编辑"
      confirmLabel="放弃更改"
      destructive
      onConfirm={() => {
        setConfirmDiscardOpen(false)
        onOpenChange(false)
      }}
    />
    </>
  )
}
