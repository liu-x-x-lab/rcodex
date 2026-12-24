import { ConsoleErrorBoundary } from "@/components/console-error-boundary"
import * as React from "react"
import { ArrowRightIcon, TriangleAlertIcon } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { toast } from "@/components/ui/toast"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { useI18n } from "@/lib/i18n"
import { GatewayApiError, type BatchSwitchModelGroupsResult } from "@/lib/gateway-api"
import { defaultModelGroupStore } from "@/lib/taskbot-model-group-store"
import type { ModelCatalogProvider } from "@/components/model-picker-popover"
import {
  generateBatchClientRequestId,
  healthLabel,
  resolveSameModelOrDefaultForProvider,
  type ModelGroupView,
} from "@/components/taskbot-model-group-types"

type MatchStrategy = "same_or_default" | "uniform"

/**
 * 按 Provider 批量原子换源弹窗：
 * - 对接 POST /taskbots/model-groups/batch-switch（禁止前端 Promise.all 循环 PATCH）
 * - 明确区分三类结果：
 *   1. 配置校验失败 / 409：整批未提交，保留选择可直接修改重试
 *   2. 成员写穿失败（committed=true 且 materializedFailedBotIds 非空）：仅补偿同步失败成员，不重复换源
 *   3. 超时 / 500：自动拉取最新快照核对是否已提交，禁止盲目反向覆盖
 */
export function ModelGroupBatchSwitchDialog({
  open,
  onOpenChange,
  groups,
  catalog,
  initialSourceProviderConfigId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  groups: ModelGroupView[]
  catalog: ModelCatalogProvider[]
  initialSourceProviderConfigId?: string
}) {
  const { t } = useI18n()
  const [sourceId, setSourceId] = React.useState("")
  const [targetId, setTargetId] = React.useState("")
  const [strategy, setStrategy] = React.useState<MatchStrategy>("same_or_default")
  const [uniformModelId, setUniformModelId] = React.useState("")
  const [submitting, setSubmitting] = React.useState(false)
  const [submitError, setSubmitError] = React.useState<string | null>(null)
  const [partialResult, setPartialResult] =
    React.useState<BatchSwitchModelGroupsResult | null>(null)
  const [reconciling, setReconciling] = React.useState(false)
  const [conflictItems, setConflictItems] = React.useState<
    Array<{ groupId: string; name: string; reason: string }>
  >([])
  const clientRequestIdRef = React.useRef<string>("")
  const wasOpenRef = React.useRef(false)

  // 汇总所有被分组引用的来源 Provider（包含已异常停用/缺失凭据源）
  const sourceOptions = React.useMemo(() => {
    const map = new Map<
      string,
      {
        id: string
        label: string
        provider: string
        health: ModelGroupView["providerHealth"]
        groupCount: number
        agentCount: number
      }
    >()
    for (const g of groups) {
      const id = g.providerConfigId || g.provider
      const existing = map.get(id)
      if (existing) {
        existing.groupCount += 1
        existing.agentCount += g.memberCount
        if (g.providerHealth !== "ready") existing.health = g.providerHealth
      } else {
        map.set(id, {
          id,
          label: g.providerDisplayName || g.provider,
          provider: g.provider,
          health: g.providerHealth,
          groupCount: 1,
          agentCount: g.memberCount,
        })
      }
    }
    return [...map.values()].sort((a, b) => {
      const ah = a.health !== "ready" ? 0 : 1
      const bh = b.health !== "ready" ? 0 : 1
      return ah - bh
    })
  }, [groups])

  const targetProviders = React.useMemo(
    () =>
      catalog.filter(
        (p) => p.enabled && (p.providerConfigId || p.provider) !== sourceId
      ),
    [catalog, sourceId]
  )

  // 仅在 open 从 false -> true 打开瞬间初始化，避免 409 / 部分失败后背景刷新清空报错或失败态
  React.useEffect(() => {
    const justOpened = open && !wasOpenRef.current
    wasOpenRef.current = open
    if (!justOpened) return
    const nextSource =
      initialSourceProviderConfigId &&
      sourceOptions.some((o) => o.id === initialSourceProviderConfigId)
        ? initialSourceProviderConfigId
        : (sourceOptions[0]?.id ?? "")
    setSourceId(nextSource)
    setTargetId("")
    setStrategy("same_or_default")
    setUniformModelId("")
    setSubmitError(null)
    setConflictItems([])
    setPartialResult(null)
    clientRequestIdRef.current = generateBatchClientRequestId()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅在打开瞬间采样初始 sourceOptions
  }, [open, initialSourceProviderConfigId])

  React.useEffect(() => {
    if (!open) return
    if (
      !targetId ||
      !targetProviders.some((p) => (p.providerConfigId || p.provider) === targetId)
    ) {
      setTargetId(targetProviders[0]?.providerConfigId || targetProviders[0]?.provider || "")
    }
  }, [open, targetId, targetProviders])

  const targetProvider = React.useMemo(
    () => targetProviders.find((p) => (p.providerConfigId || p.provider) === targetId),
    [targetProviders, targetId]
  )

  const affectedGroups = React.useMemo(
    () => groups.filter((g) => (g.providerConfigId || g.provider) === sourceId),
    [groups, sourceId]
  )

  const previewItems = React.useMemo(() => {
    if (!targetProvider) return []
    return affectedGroups.map((group) => {
      if (strategy === "uniform") {
        const chosen = uniformModelId || ""
        const matchedModel = targetProvider.models?.find((m) => m.id === chosen)
        return {
          group,
          model: chosen || null,
          reasoningEffort: null as string | null,
          displayModel:
            matchedModel?.label ||
            chosen ||
            targetProvider.defaultModel ||
            t("默认模型"),
          matchedSameModel: false,
        }
      }
      const resolved = resolveSameModelOrDefaultForProvider(
        targetProvider,
        group.model || group.effectiveModel,
        group.reasoningEffort
      )
      const label = resolved.matchedSameModel
        ? targetProvider.models?.find((m) => m.id === resolved.model)?.label ||
          resolved.model ||
          t("默认模型")
        : targetProvider.defaultModel || t("默认模型")
      return {
        group,
        model: resolved.model,
        reasoningEffort: resolved.reasoningEffort,
        displayModel: label,
        matchedSameModel: resolved.matchedSameModel,
      }
    })
  }, [affectedGroups, targetProvider, strategy, uniformModelId, t])

  const sourceSelectItems = React.useMemo(() => {
    const out: Record<string, string> = {}
    for (const opt of sourceOptions) {
      out[opt.id] =
        opt.health !== "ready"
          ? `${opt.label} (${t(healthLabel(opt.health))})`
          : opt.label
    }
    return out
  }, [sourceOptions, t])

  const targetSelectItems = React.useMemo(() => {
    const out: Record<string, string> = {}
    for (const p of targetProviders) {
      out[p.providerConfigId || p.provider] = p.label
    }
    return out
  }, [targetProviders])

  const uniformModelItems = React.useMemo(() => {
    const out: Record<string, string> = { "": t("默认模型") }
    for (const m of targetProvider?.models ?? []) {
      out[m.id] = m.label || m.id
    }
    return out
  }, [targetProvider, t])

  const failedWriteThroughGroups = React.useMemo(() => {
    if (!partialResult) return []
    return partialResult.results.filter((r) => r.materializedFailedBotIds.length > 0)
  }, [partialResult])

  async function handleSubmit() {
    if (!sourceId || !targetProvider || affectedGroups.length === 0 || submitting) return
    setSubmitting(true)
    setSubmitError(null)
    setConflictItems([])
    try {
      const payload = {
        clientRequestId: clientRequestIdRef.current || generateBatchClientRequestId(),
        sourceProviderConfigId: sourceId,
        targetProviderConfigId: targetProvider.providerConfigId || targetProvider.provider,
        items: previewItems.map((item) => ({
          groupId: item.group.id,
          expectedRevision: item.group.revision,
          model: item.model,
          reasoningEffort: item.reasoningEffort,
        })),
      }
      clientRequestIdRef.current = payload.clientRequestId
      const result = await defaultModelGroupStore.batchSwitch(payload)
      const failedBotsCount = result.results.reduce(
        (sum, r) => sum + r.materializedFailedBotIds.length,
        0
      )
      if (failedBotsCount > 0) {
        setPartialResult(result)
        toast.add({
          title: t("分组已切换，部分成员同步失败"),
          description: t(`${failedBotsCount} 个成员待补偿同步`),
          type: "warning",
        })
      } else {
        toast.add({
          title: t(`已批量切换 ${result.results.length} 个分组`),
          description: t(`已迁移至「${targetProvider.label}」`),
          type: "success",
        })
        onOpenChange(false)
      }
    } catch (err) {
      if (err instanceof GatewayApiError && (err.status === 400 || err.status === 404 || err.status === 409 || err.status === 413)) {
        // 原子预检失败：整批未提交，保留选择允许直接修改重提，重置幂等键供下次修改
        clientRequestIdRef.current = generateBatchClientRequestId()
        if (err.status === 409) {
          const rawConflicts = err.details?.conflicts
          if (Array.isArray(rawConflicts)) {
            const parsed = rawConflicts
              .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
              .map((c) => {
                const gid = typeof c.groupId === "string" ? c.groupId : ""
                const gName =
                  (typeof c.name === "string" && c.name) ||
                  groups.find((g) => g.id === gid)?.name ||
                  gid
                const rawReason =
                  typeof c.reason === "string"
                    ? c.reason
                    : typeof c.message === "string"
                      ? c.message
                      : ""
                const reason =
                  rawReason === "revision_conflict"
                    ? "版本已变更"
                    : rawReason === "source_provider_mismatch"
                      ? "来源 Provider 已变更"
                      : rawReason || "版本已变化"
                return { groupId: gid, name: gName, reason }
              })
            setConflictItems(parsed)
          }
          void defaultModelGroupStore.fetchGroups(true)
        }
        setSubmitError(
          err.status === 409
            ? t("部分分组版本已变化，整批未提交，已为你刷新最新配置")
            : err.message
        )
      } else {
        // 超时 / 500：自动拉取快照核对是否已提交，禁止盲目覆盖重试
        setReconciling(true)
        await defaultModelGroupStore.fetchGroups(true)
        setReconciling(false)
        setSubmitError(
          t("请求响应异常，已拉取最新分组快照核对，请确认当前配置后再操作")
        )
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function handleCompensateSync() {
    setReconciling(true)
    await defaultModelGroupStore.fetchGroups(true)
    setReconciling(false)
    setPartialResult(null)
    toast.add({
      title: t("已重新拉取最新状态"),
      type: "info",
    })
    onOpenChange(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) onOpenChange(next)
      }}
    >
      <DialogContent
        showCloseButton={!submitting}
        className="flex max-h-[88dvh] max-w-[min(34rem,calc(100%-1.5rem))] flex-col gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="shrink-0 border-b border-border/50 px-5 py-4">
          <DialogTitle>{t("按 Provider 批量换源")}</DialogTitle>
        </DialogHeader>

        <ConsoleErrorBoundary
          scope="panel"
          variant="panel"
          resetKeys={[open, groups.length]}
          fallbackActionLabel="关闭"
          onFallbackAction={() => onOpenChange(false)}
        >
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-5">
          {submitError && (
            <Alert variant="destructive" role="alert" className="shrink-0">
              <TriangleAlertIcon />
              <AlertDescription className="flex flex-col gap-1.5">
                <span>{submitError}</span>
                {conflictItems.length > 0 && (
                  <ul className="m-0 flex flex-col gap-0.5 pl-4 text-[11.5px]">
                    {conflictItems.map((item, idx) => (
                      <li key={`${item.groupId}-${idx}`}>
                        <span data-i18n-ignore="true" className="font-medium">
                          {item.name}
                        </span>
                        ：{t(item.reason)}
                      </li>
                    ))}
                  </ul>
                )}
              </AlertDescription>
            </Alert>
          )}

          {failedWriteThroughGroups.length > 0 ? (
            <div className="flex flex-col gap-3 rounded-xl bg-warning-soft p-4 text-xs text-warning-foreground">
              <p className="m-0 font-semibold">
                {t("分组配置已原子提交，以下分组存在成员同步失败（不会重复切换）")}
              </p>
              <ul className="m-0 flex flex-col gap-1.5 pl-4">
                {failedWriteThroughGroups.map((r) => {
                  const groupName = groups.find((g) => g.id === r.groupId)?.name || r.groupId
                  return (
                    <li key={r.groupId} className="tabular-nums">
                      <span data-i18n-ignore="true">{groupName}</span> ·{" "}
                      {t(`${r.materializedFailedBotIds.length} 个成员待同步`)}
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel>{t("来源 Provider")}</FieldLabel>
                  <Select
                    items={sourceSelectItems}
                    value={sourceId}
                    onValueChange={(v) => {
                      setSourceId(v ?? "")
                      setSubmitError(null)
                      clientRequestIdRef.current = generateBatchClientRequestId()
                    }}
                  >
                    <SelectTrigger className="w-full border-0 bg-muted/65">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {sourceOptions.map((opt) => (
                          <SelectItem key={opt.id} value={opt.id}>
                            <span className="flex items-center gap-2">
                              <span data-i18n-ignore="true">{opt.label}</span>
                              <span className="text-[11px] text-muted-foreground tabular-nums">
                                {opt.groupCount} / {opt.agentCount}
                              </span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>

                <Field>
                  <FieldLabel>{t("目标 Provider")}</FieldLabel>
                  <Select
                    items={targetSelectItems}
                    value={targetId}
                    onValueChange={(v) => {
                      setTargetId(v ?? "")
                      setUniformModelId("")
                      setSubmitError(null)
                      clientRequestIdRef.current = generateBatchClientRequestId()
                    }}
                  >
                    <SelectTrigger className="w-full border-0 bg-muted/65">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {targetProviders.map((p) => {
                          const id = p.providerConfigId || p.provider
                          return (
                            <SelectItem key={id} value={id}>
                              <span data-i18n-ignore="true">{p.label}</span>
                            </SelectItem>
                          )
                        })}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ToggleGroup
                  value={[strategy]}
                  onValueChange={(vals) => {
                    const next = vals[0] as MatchStrategy | undefined
                    if (next) {
                      setStrategy(next)
                      clientRequestIdRef.current = generateBatchClientRequestId()
                    }
                  }}
                  className="rounded-lg bg-muted/65 p-0.5"
                >
                  <ToggleGroupItem value="same_or_default" className="h-7 px-2.5 text-xs aria-pressed:bg-card aria-pressed:shadow-2xs">
                    {t("优先同名模型")}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="uniform" className="h-7 px-2.5 text-xs aria-pressed:bg-card aria-pressed:shadow-2xs">
                    {t("统一指定模型")}
                  </ToggleGroupItem>
                </ToggleGroup>

                {strategy === "uniform" && targetProvider && (
                  <Select
                    items={uniformModelItems}
                    value={uniformModelId}
                    onValueChange={(v) => {
                      setUniformModelId(v ?? "")
                      clientRequestIdRef.current = generateBatchClientRequestId()
                    }}
                  >
                    <SelectTrigger size="sm" className="max-w-52 border-0 bg-muted/65">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {Object.entries(uniformModelItems).map(([id, label]) => (
                          <SelectItem key={id} value={id}>
                            <span data-i18n-ignore={id ? "true" : undefined}>{label}</span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                )}
              </div>

              <ScrollArea className="max-h-56 rounded-xl bg-muted/40 p-2">
                <div className="flex flex-col gap-1">
                  {previewItems.map((item) => (
                    <div
                      key={item.group.id}
                      className="flex items-center gap-2 rounded-lg bg-card px-3 py-2 text-xs shadow-2xs"
                    >
                      <span
                        data-i18n-ignore="true"
                        className="min-w-0 flex-1 truncate font-medium text-foreground"
                      >
                        {item.group.name}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                        {item.group.memberCount}
                        {item.group.runningMemberCount > 0
                          ? ` (${item.group.runningMemberCount})`
                          : ""}
                      </span>
                      <ArrowRightIcon className="size-3 shrink-0 text-muted-foreground" />
                      <span className="flex shrink-0 items-center gap-1.5">
                        {targetProvider && (
                          <ModelBrandIcon
                            modelId={item.model || undefined}
                            provider={targetProvider.provider}
                            providerLabel={targetProvider.label}
                            size={13}
                          />
                        )}
                        <span
                          data-i18n-ignore="true"
                          className="max-w-32 truncate font-medium text-foreground"
                        >
                          {item.displayModel}
                        </span>
                      </span>
                    </div>
                  ))}
                  {previewItems.length === 0 && (
                    <p className="py-6 text-center text-xs text-muted-foreground">
                      {t("当前来源无受影响分组")}
                    </p>
                  )}
                </div>
              </ScrollArea>
            </>
          )}
        </div>

        <DialogFooter className="mx-0 mb-0 shrink-0 border-t border-border/50 bg-muted/35 px-5 py-3">
          {failedWriteThroughGroups.length > 0 ? (
            <Button onClick={() => void handleCompensateSync()} disabled={reconciling}>
              {reconciling && <Spinner data-icon="inline-start" />}
              {t("仅同步并刷新状态")}
            </Button>
          ) : (
            <>
              <Button variant="ghost" disabled={submitting} onClick={() => onOpenChange(false)}>
                {t("取消")}
              </Button>
              <Button
                disabled={
                  submitting ||
                  reconciling ||
                  !targetProvider ||
                  previewItems.length === 0
                }
                onClick={() => void handleSubmit()}
              >
                {submitting && <Spinner data-icon="inline-start" />}
                {t(`切换 ${previewItems.length} 个分组`)}
              </Button>
            </>
          )}
        </DialogFooter>
        </ConsoleErrorBoundary>
      </DialogContent>
    </Dialog>
  )
}
