import {marketApi,type MarketRef} from "@/lib/market-api"
import * as React from "react"
import {
  AlertTriangleIcon,
  CheckIcon,
  InfoIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
  UsersIcon,
} from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import {
  ModelPickerPopover,
  useModelCatalog,
  type ModelCatalogProvider,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import { WorkspacePathField } from "@/components/session-extras"
import { BotGroupRoleBadge } from "@/components/templates/template-cards"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { toast } from "@/components/ui/toast"
import type { BotGroup } from "@/lib/gateway-api"
import { skillCenterApi } from "@/lib/skill-center-api"
import { enqueueSkillInstallBatch } from "@/lib/skill-install-queue"
import {
  classifyRecommendedSkillsState,
  computeBlueprintMissingSkills,
  skillMarketplaceApi,
  type SkillMarketplaceResolveItem,
} from "@/lib/skill-marketplace-api"
import {
  buildBlueprintMemberOverrides,
  buildDuplicateSafeDisplayMessage,
  createClientRequestId,
  normalizeInstalledSkillNames,
  summarizeBlueprintMemberSelection,
  templatesApi,
  toBlueprintModelSelection,
  type ApplyOrgBlueprintMemberOverride,
  type ApplyOrgBlueprintResult,
  type OrgBlueprint,
  type ReusableBotCandidate,
} from "@/lib/templates-api"
import { cn } from "@/lib/utils"

function pickDefaultModelValue(catalog: ModelCatalogProvider[]): ModelPickerValue {
  const enabled = catalog.filter((p) => p.enabled)
  const first = enabled[0]
  if (!first) return { provider: "", model: "", reasoningEffort: "" }
  return {
    provider: first.provider,
    providerConfigId: first.providerConfigId,
    model: first.defaultModel || first.models?.[0]?.id || "",
    reasoningEffort: "",
  }
}

export function BlueprintApplyDialog({
  open,
  onOpenChange,
  market,
  blueprint: initialBlueprint,
  blueprintId,
  reusableBots: initialReusableBots,
  existingGroups,
  allBotsCount,
  maxBots,
  maxGroups,
  recentWorkspaces = [],
  onOpenProviders,
  onApplied,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  market?:MarketRef
  blueprint?: OrgBlueprint | null
  blueprintId?: string
  reusableBots?: Record<string, ReusableBotCandidate>
  existingGroups: BotGroup[]
  allBotsCount: number
  maxBots?: number
  maxGroups?: number
  recentWorkspaces?: string[]
  onOpenProviders?: () => void
  onApplied: (result: ApplyOrgBlueprintResult) => void
}) {
  const catalog = useModelCatalog()
  const enabledProviders = React.useMemo(
    () => catalog.filter((p) => p.enabled),
    [catalog]
  )

  const [loadedBlueprint, setLoadedBlueprint] = React.useState<OrgBlueprint | null>(
    initialBlueprint ?? null
  )
  const [reusableBots, setReusableBots] = React.useState<Record<string, ReusableBotCandidate>>(
    initialReusableBots ?? {}
  )
  const [loadingBlueprint, setLoadingBlueprint] = React.useState(false)
  const [loadError, setLoadError] = React.useState("")
  const [reloadNonce, setReloadNonce] = React.useState(0)

  const [groupName, setGroupName] = React.useState("")
  const [workspacePath, setWorkspacePath] = React.useState("")
  const [worktreeMode, setWorktreeMode] = React.useState<"isolated" | "direct">("isolated")
  const [guidelines, setGuidelines] = React.useState("")
  const [defaultModel, setDefaultModel] = React.useState<ModelPickerValue>({
    provider: "",
    model: "",
    reasoningEffort: "",
  })
  const [reuseExistingBots, setReuseExistingBots] = React.useState(true)
  const [memberOverrides, setMemberOverrides] = React.useState<ApplyOrgBlueprintMemberOverride[]>(
    []
  )
  const [advancedOpen, setAdvancedOpen] = React.useState(false)
  const [installedSkills, setInstalledSkills] = React.useState<Set<string>>(() => new Set())
  const [installedSkillsLoaded, setInstalledSkillsLoaded] = React.useState(false)
  const [resolvedSkillsById, setResolvedSkillsById] = React.useState<
    Map<string, SkillMarketplaceResolveItem>
  >(() => new Map())
  const [autoInstallMissingSkills, setAutoInstallMissingSkills] = React.useState(true)

  const [submitting, setSubmitting] = React.useState(false)
  const [submitError, setSubmitError] = React.useState("")
  const clientRequestIdRef = React.useRef<string>("")

  const initializeFromBlueprint = React.useCallback(
    (bp: OrgBlueprint, reusable: Record<string, ReusableBotCandidate>) => {
      setLoadedBlueprint(bp)
      setReusableBots(reusable)
      setGroupName(bp.name)
      setWorkspacePath("")
      setWorktreeMode(bp.defaultWorktreeMode || "isolated")
      setGuidelines(bp.orchestration?.guidelines || "")
      setReuseExistingBots(true)
      setMemberOverrides(buildBlueprintMemberOverrides(bp.members ?? [], reusable, true))
      setAdvancedOpen(false)
      setSubmitError("")
      clientRequestIdRef.current = createClientRequestId("bp-apply")
    },
    []
  )

  React.useEffect(() => {
    if (!open) return
    setDefaultModel((prev) =>
      prev.provider || prev.model ? prev : pickDefaultModelValue(catalog)
    )
  }, [open, catalog])

  React.useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setInstalledSkillsLoaded(false)
    void skillCenterApi
      .listSkills()
      .then((res) => {
        if (!controller.signal.aborted) {
          setInstalledSkills(normalizeInstalledSkillNames(res?.items))
          setInstalledSkillsLoaded(true)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setInstalledSkills(new Set())
          setInstalledSkillsLoaded(true)
        }
      })
    return () => controller.abort()
  }, [open])

  React.useEffect(() => {
    if (!open) return

    if (initialBlueprint && (!blueprintId || initialBlueprint.id === blueprintId)) {
      setAutoInstallMissingSkills(!market)
      initializeFromBlueprint(initialBlueprint, initialReusableBots ?? {})
      setLoadingBlueprint(false)
      setLoadError("")
      return
    }

    if (!blueprintId) {
      setLoadedBlueprint(null)
      return
    }

    const controller = new AbortController()
    setLoadingBlueprint(true)
    setLoadError("")

    void templatesApi
      .getBlueprint(blueprintId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return
        initializeFromBlueprint(res.blueprint, res.reusableBots ?? {})
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setLoadError(err instanceof Error ? err.message : "加载专家团队失败")
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingBlueprint(false)
        }
      })

    return () => controller.abort()
  }, [open, market, initialBlueprint, initialReusableBots, blueprintId, reloadNonce, initializeFromBlueprint])

  const overrideMap = React.useMemo(
    () => new Map(memberOverrides.map((item) => [item.memberKey, item])),
    [memberOverrides]
  )

  const selectionSummary = React.useMemo(() => {
    if (!loadedBlueprint) {
      return {
        includedCount: 0,
        createCount: 0,
        reuseCount: 0,
        hasReusableCandidates: false,
      }
    }
    return summarizeBlueprintMemberSelection(
      loadedBlueprint.members ?? [],
      memberOverrides,
      reusableBots
    )
  }, [loadedBlueprint, memberOverrides, reusableBots])

  const missingSkillNames = React.useMemo(() => {
    if (!loadedBlueprint) return []
    const includedKeys = new Set<string>()
    for (const member of loadedBlueprint.members ?? []) {
      const ov = overrideMap.get(member.memberKey)
      if (!ov || ov.included) {
        includedKeys.add(member.memberKey)
      }
    }
    return computeBlueprintMissingSkills(
      loadedBlueprint.members,
      includedKeys,
      installedSkills,
      installedSkillsLoaded
    )
  }, [loadedBlueprint, installedSkills, installedSkillsLoaded, overrideMap])

  React.useEffect(() => {
    if (!open || missingSkillNames.length === 0) {
      setResolvedSkillsById(new Map())
      return
    }
    const controller = new AbortController()
    void skillMarketplaceApi
      .resolveIds(missingSkillNames, controller.signal)
      .then((resp) => {
        if (controller.signal.aborted) return
        const next = new Map<string, SkillMarketplaceResolveItem>()
        for (const item of resp.items ?? []) {
          next.set(item.id.toLowerCase(), item)
        }
        setResolvedSkillsById(next)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [open, missingSkillNames])

  const resolvedMissingSkills = React.useMemo(
    () =>
      classifyRecommendedSkillsState(
        missingSkillNames,
        installedSkills,
        resolvedSkillsById,
        installedSkillsLoaded
      ),
    [missingSkillNames, installedSkills, resolvedSkillsById, installedSkillsLoaded]
  )

  const installableMissingSkills = React.useMemo(
    () => resolvedMissingSkills.filter((item) => item.status === "installable"),
    [resolvedMissingSkills]
  )
  const isBrowserOffline = typeof navigator !== "undefined" && navigator.onLine === false

  const existingGroupNames = React.useMemo(
    () => existingGroups.map((group) => group.name),
    [existingGroups]
  )
  const hasDuplicateGroupName = React.useMemo(
    () => buildDuplicateSafeDisplayMessage(groupName, existingGroupNames),
    [groupName, existingGroupNames]
  )

  const exceedsBotQuota =
    typeof maxBots === "number" &&
    maxBots > 0 &&
    allBotsCount + selectionSummary.createCount > maxBots
  const exceedsGroupQuota =
    typeof maxGroups === "number" &&
    maxGroups > 0 &&
    existingGroups.length >= maxGroups

  const handleGlobalReuseModeChange = (nextReuse: boolean) => {
    setReuseExistingBots(nextReuse)
    setMemberOverrides((prev) =>
      prev.map((item) => {
        const candidate = reusableBots[item.memberKey]
        if (!candidate) return item
        return {
          ...item,
          mode: nextReuse ? "reuse" : "create",
          reuseBotId: nextReuse ? candidate.botId : undefined,
        }
      })
    )
  }

  const handleToggleMemberIncluded = (memberKey: string) => {
    setMemberOverrides((prev) => {
      const current = prev.find((item) => item.memberKey === memberKey)
      if (current?.included && selectionSummary.includedCount <= 1) {
        return prev
      }
      return prev.map((item) =>
        item.memberKey === memberKey ? { ...item, included: !item.included } : item
      )
    })
  }

  const handleToggleMemberReuse = (memberKey: string) => {
    const candidate = reusableBots[memberKey]
    if (!candidate) return
    setMemberOverrides((prev) =>
      prev.map((item) => {
        if (item.memberKey !== memberKey) return item
        const nextMode = item.mode === "reuse" ? "create" : "reuse"
        return {
          ...item,
          mode: nextMode,
          reuseBotId: nextMode === "reuse" ? candidate.botId : undefined,
        }
      })
    )
  }

  const handleChangeMemberModel = (memberKey: string, modelValue: ModelPickerValue) => {
    setMemberOverrides((prev) =>
      prev.map((item) =>
        item.memberKey === memberKey
          ? {
              ...item,
              provider: modelValue.provider,
              providerConfigId: modelValue.providerConfigId,
              model: modelValue.model,
              reasoningEffort: modelValue.reasoningEffort,
            }
          : item
      )
    )
  }

  const canSubmit =
    !loadingBlueprint &&
    !loadError &&
    Boolean(loadedBlueprint) &&
    enabledProviders.length > 0 &&
    Boolean(defaultModel.provider || defaultModel.providerConfigId || defaultModel.model) &&
    groupName.trim().length > 0 &&
    selectionSummary.includedCount >= 1 &&
    !exceedsBotQuota &&
    !exceedsGroupQuota &&
    !submitting

  const handleSubmit = async (event?: React.FormEvent) => {
    event?.preventDefault()
    if (!loadedBlueprint || !canSubmit) return
    setSubmitting(true)
    setSubmitError("")

    if (!clientRequestIdRef.current) {
      clientRequestIdRef.current = createClientRequestId("bp-apply")
    }

    try {
      const trimmedWs = workspacePath.trim()
      const defaultModelSelection = toBlueprintModelSelection(defaultModel)
      const selectedMembers = (loadedBlueprint.members ?? []).map((member) => {
        const ov = overrideMap.get(member.memberKey)
        const enabled = ov ? ov.included : true
        const isReuse = Boolean(ov?.mode === "reuse" && ov.reuseBotId)
        const memberModel = toBlueprintModelSelection(ov)
        return {
          memberKey: member.memberKey,
          enabled,
          ...(isReuse && ov?.reuseBotId ? { reuseBotId: ov.reuseBotId } : {}),
          ...(!isReuse && memberModel ? { modelSelection: memberModel } : {}),
        }
      })

      const input: import("@/lib/templates-api").ApplyOrgBlueprintInput = {
        clientRequestId: clientRequestIdRef.current,
        groupName: groupName.trim(),
        description: loadedBlueprint.description,
        workspacePath: trimmedWs || undefined,
        worktreeMode: trimmedWs ? worktreeMode : undefined,
        reuseExistingStrategy: reuseExistingBots ? "reuse" : "create_new",
        ...(defaultModelSelection ? { defaultModelSelection } : {}),
        selectedMembers,
      }
      const result = market ? await marketApi.team(market,input) : await templatesApi.applyBlueprint(loadedBlueprint.id,input)

      const isOffline = typeof navigator !== "undefined" && navigator.onLine === false
      const shouldAutoInstall =
        autoInstallMissingSkills && !isOffline && installableMissingSkills.length > 0

      if (shouldAutoInstall) {
        const botIdsBySkill = new Map<string, Set<string>>()
        const botIdByHandle = new Map<string, string>()
        for (const gm of result.group.members ?? []) {
          if (gm.handle && gm.botId) {
            botIdByHandle.set(gm.handle.trim().toLowerCase(), gm.botId)
          }
        }
        for (const member of loadedBlueprint.members ?? []) {
          const ov = overrideMap.get(member.memberKey)
          if (ov && !ov.included) continue
          const targetBotId =
            ov?.reuseBotId ||
            botIdByHandle.get((member.handle || "").trim().toLowerCase())
          if (!targetBotId) continue
          for (const skillId of member.recommendedSkills ?? []) {
            const key = skillId.trim().toLowerCase()
            let set = botIdsBySkill.get(key)
            if (!set) {
              set = new Set()
              botIdsBySkill.set(key, set)
            }
            set.add(targetBotId)
          }
        }
        enqueueSkillInstallBatch(
          installableMissingSkills.map((item) => ({
            marketId: item.id,
            name: item.label,
            bindBotIds: Array.from(botIdsBySkill.get(item.id.toLowerCase()) ?? []),
            openPill: true,
          }))
        )
      }

      const installableSet = new Set(
        shouldAutoInstall ? installableMissingSkills.map((i) => i.id.toLowerCase()) : []
      )
      const nextMissing = result.missingSkills.filter(
        (m) => !installableSet.has(m.skillName.trim().toLowerCase())
      )

      toast.add({
        title: `协作群「${result.group.name}」已组建`,
        description: `共 ${result.group.members.length} 位成员（新建 ${result.createdBots.length} · 复用 ${result.reusedBotIds.length}）`,
        type: "success",
      })
      onOpenChange(false)
      onApplied({ ...result, missingSkills: nextMissing })
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "创建协作群失败，请重试")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && submitting) return
        onOpenChange(nextOpen)
      }}
    >
      <DialogContent
        showCloseButton={!submitting}
        className="tonal-form bg-background flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        <DialogHeader className="shrink-0 border-b border-border/60 px-5 pt-4 pb-3">
          <div className="flex items-center gap-2.5 pr-8">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <UsersIcon className="size-4" />
            </span>
            <DialogTitle className="text-base font-semibold">
              {loadedBlueprint ? `组建团队：${loadedBlueprint.name}` : "从专家团队组建协作群"}
            </DialogTitle>
          </div>
        </DialogHeader>

        <ScrollArea className="min-h-0 flex-1">
          {loadingBlueprint ? (
            <div className="flex flex-col gap-3 p-5">
              <Skeleton className="h-9 w-full rounded-lg" />
              <Skeleton className="h-9 w-full rounded-lg" />
              <Skeleton className="h-28 w-full rounded-xl" />
            </div>
          ) : loadError ? (
            <div className="flex flex-col items-center gap-3 p-6 text-center text-xs text-destructive-foreground">
              <span>{loadError}</span>
              <Button size="xs" variant="secondary" onClick={() => setReloadNonce((n) => n + 1)}>
                <RefreshCwIcon data-icon="inline-start" />
                重新加载
              </Button>
            </div>
          ) : loadedBlueprint ? (
            <form id="blueprint-apply-form" onSubmit={handleSubmit} className="flex flex-col gap-4 p-5">
              {enabledProviders.length === 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-warning-soft px-3.5 py-2.5 text-xs text-warning-foreground">
                  <div className="flex items-center gap-2">
                    <AlertTriangleIcon className="size-4 shrink-0" />
                    <span>还没有可用的模型源，请先完成模型配置后再组建协作群</span>
                  </div>
                  {onOpenProviders && (
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      className="border-warning-border bg-card text-foreground"
                      onClick={() => {
                        onOpenChange(false)
                        onOpenProviders()
                      }}
                    >
                      <SlidersHorizontalIcon data-icon="inline-start" />
                      前往配置模型
                    </Button>
                  )}
                </div>
              )}

              <FieldGroup className="tonal-surface rounded-xl p-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="bp-group-name">群名称</FieldLabel>
                  <Input
                    id="bp-group-name"
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    placeholder="输入协作群名称"
                  />
                  {hasDuplicateGroupName && (
                    <p className="text-[11px] text-warning-foreground">
                      同名群已存在，创建时将自动区分名称
                    </p>
                  )}
                </Field>

                <Field>
                  <FieldLabel>默认模型</FieldLabel>
                  <ModelPickerPopover
                    catalog={catalog}
                    value={defaultModel}
                    triggerVariant="field"
                    onChange={setDefaultModel}
                  />
                </Field>
              </FieldGroup>

              <Field>
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel htmlFor="bp-workspace-path">工作目录</FieldLabel>
                  <Badge variant="outline" className="h-4.5 px-1.5 text-[10px] font-normal">
                    {loadedBlueprint.requiresWorkspace ? "推荐绑定" : "可选"}
                  </Badge>
                </div>
                <WorkspacePathField
                  inputId="bp-workspace-path"
                  value={workspacePath}
                  onChange={setWorkspacePath}
                  recentWorkspaces={recentWorkspaces}
                  placeholder={
                    loadedBlueprint.requiresWorkspace
                      ? "选择关联的代码或项目目录（留空也可创建后补充）"
                      : "留空为无目录协作；如需读写项目文件可选择目录"
                  }
                />
                {loadedBlueprint.requiresWorkspace && !workspacePath.trim() && (
                  <p className="text-[11px] text-muted-foreground">
                    该专家团队适合在项目目录内协同作业，暂不选择也可创建后再设置
                  </p>
                )}
              </Field>

              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">
                    参与成员（已选 {selectionSummary.includedCount}/{loadedBlueprint.members.length}）
                  </span>

                  {selectionSummary.hasReusableCandidates && (
                    <ToggleGroup
                      value={[reuseExistingBots ? "reuse" : "create"]}
                      onValueChange={(values) => {
                        const next = values[0]
                        if (next === "reuse" || next === "create") {
                          handleGlobalReuseModeChange(next === "reuse")
                        }
                      }}
                      size="sm"
                      variant="default"
                    >
                      <ToggleGroupItem value="reuse" className="px-2 text-[11px]">
                        复用已有成员（推荐）
                      </ToggleGroupItem>
                      <ToggleGroupItem value="create" className="px-2 text-[11px]">
                        全部新建副本
                      </ToggleGroupItem>
                    </ToggleGroup>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  {(loadedBlueprint.members ?? []).map((member) => {
                    const ov = overrideMap.get(member.memberKey)
                    const included = ov ? ov.included : true
                    const candidate = reusableBots[member.memberKey]
                    const isReuse = Boolean(ov?.mode === "reuse" && candidate)
                    const onlyOneLeft = included && selectionSummary.includedCount <= 1

                    return (
                      <div
                        key={member.memberKey}
                        className={cn(
                          "flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 transition-colors",
                          included
                            ? "bg-card"
                            : "border-border/40 bg-muted/30 opacity-60"
                        )}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <Checkbox
                            checked={included}
                            disabled={onlyOneLeft}
                            aria-label={`选择成员 ${member.name}`}
                            onCheckedChange={() => handleToggleMemberIncluded(member.memberKey)}
                          />
                          <BotAvatar
                            avatar={isReuse && candidate ? candidate.avatar : member.avatar}
                            seed={isReuse && candidate ? candidate.botId : `${loadedBlueprint.id}:${member.memberKey}`}
                            size="sm"
                            preferStatic
                            className="size-7 shrink-0 rounded-lg"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-xs font-medium text-foreground">
                                {isReuse && candidate ? candidate.name : member.name}
                              </span>
                              <span className="font-mono text-[11px] text-muted-foreground">
                                @{member.handle}
                              </span>
                              <BotGroupRoleBadge roleKind={member.role} />
                            </div>
                            <p className="line-clamp-1 text-[11px] text-muted-foreground">
                              {member.focus}
                            </p>
                          </div>
                        </div>

                        {included && candidate && (
                          <button
                            type="button"
                            onClick={() => handleToggleMemberReuse(member.memberKey)}
                            className={cn(
                              "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] transition-colors",
                              isReuse
                                ? "border-success-border bg-success-soft/60 text-success-foreground hover:bg-success-soft"
                                : "bg-muted text-muted-foreground hover:text-foreground"
                            )}
                            title="点击切换复用已有智能体或新建独立副本"
                          >
                            {isReuse ? (
                              <>
                                <CheckIcon className="size-3" />
                                复用已有
                              </>
                            ) : (
                              "新建副本"
                            )}
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>

              {(exceedsBotQuota || exceedsGroupQuota) && (
                <div className="flex items-start gap-2 rounded-xl bg-warning-soft px-3 py-2.5 text-xs text-warning-foreground">
                  <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
                  <span>
                    {exceedsGroupQuota
                      ? "当前协作群数量已达上限，请先归档或清理闲置群后再创建"
                      : "当前可用智能体名额不足，可勾选复用已有成员或取消部分角色后重试"}
                  </span>
                </div>
              )}

              {missingSkillNames.length > 0 && (
                <div className="flex flex-col gap-2 rounded-xl bg-muted/35 px-3 py-2.5 text-xs text-muted-foreground">
                  <div className="flex items-start gap-2">
                    <InfoIcon className="mt-0.5 size-3.5 shrink-0 text-info-foreground" />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>
                        {`有 ${missingSkillNames.length} 个推荐技能当前未安装，不影响先组建协作群：`}
                      </span>
                      {resolvedMissingSkills.slice(0, 6).map((item) => (
                        <Badge
                          key={item.id}
                          variant="outline"
                          className={
                            item.status === "installable"
                              ? "h-4 border-dashed border-primary/45 px-1.5 font-mono text-[10px] text-primary"
                              : "h-4 border-dashed px-1.5 font-mono text-[10px]"
                          }
                        >
                          {item.label}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  {installableMissingSkills.length > 0 && (
                    <label className="flex cursor-pointer items-center gap-2 pl-5 text-xs text-foreground">
                      <Checkbox
                        checked={autoInstallMissingSkills && !isBrowserOffline}
                        disabled={isBrowserOffline}
                        onCheckedChange={(checked) =>
                          setAutoInstallMissingSkills(Boolean(checked))
                        }
                      />
                      <span>
                        {isBrowserOffline
                          ? "当前离线，创建后可稍后补装"
                          : `组建后自动安装并绑定 ${installableMissingSkills.length} 项缺失技能`}
                      </span>
                    </label>
                  )}
                </div>
              )}

              <Accordion value={advancedOpen ? ["details"] : []} onValueChange={(value) => setAdvancedOpen(value.length > 0)}>
                <AccordionItem value="details" className="tonal-surface rounded-xl px-3">
                  <AccordionTrigger>
                    <span>协作规约与高级设置</span>
                  </AccordionTrigger>
                  <AccordionContent className="mt-2.5 flex flex-col gap-3 pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-foreground">工作区隔离方式</span>
                      <ToggleGroup
                        value={[worktreeMode]}
                        onValueChange={(values) => {
                          const mode = values[0]
                          if (mode === "isolated" || mode === "direct") {
                            setWorktreeMode(mode)
                          }
                        }}
                        size="sm"
                        variant="default"
                      >
                        <ToggleGroupItem value="isolated" className="px-2.5 text-[11px]">
                          独立工作副本
                        </ToggleGroupItem>
                        <ToggleGroupItem value="direct" className="px-2.5 text-[11px]">
                          共享当前目录
                        </ToggleGroupItem>
                      </ToggleGroup>
                    </div>

                    {guidelines.trim() && (
                      <Field>
                        <FieldLabel htmlFor="bp-guidelines" className="text-xs">
                          群协作规约（建群后可在群设置微调）
                        </FieldLabel>
                        <Textarea
                          id="bp-guidelines"
                          rows={3}
                          readOnly
                          value={guidelines}
                          className="bg-muted/30 text-xs leading-relaxed text-muted-foreground"
                        />
                      </Field>
                    )}

                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-medium text-foreground">
                        按成员覆盖模型（可选）
                      </span>
                      <div className="flex flex-col gap-1.5">
                        {(loadedBlueprint.members ?? []).map((member) => {
                          const ov = overrideMap.get(member.memberKey)
                          if (!ov?.included || ov.mode === "reuse") return null
                          return (
                            <div
                              key={`model-${member.memberKey}`}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-1.5"
                            >
                              <span className="text-xs text-foreground">
                                {member.name}
                                <span className="ml-1 font-mono text-[11px] text-muted-foreground">
                                  @{member.handle}
                                </span>
                              </span>
                              <ModelPickerPopover
                                catalog={catalog}
                                value={{
                                  provider: ov.provider ?? "",
                                  providerConfigId: ov.providerConfigId,
                                  model: ov.model ?? "",
                                  reasoningEffort: ov.reasoningEffort,
                                }}
                                placeholder="跟随群默认模型"
                                triggerVariant="outline"
                                align="end"
                                onChange={(next) => handleChangeMemberModel(member.memberKey, next)}
                              />
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>

              {submitError && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-destructive-soft px-3 py-2 text-xs text-destructive-foreground">
                  <span>{submitError}</span>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() => void handleSubmit()}
                  >
                    重试
                  </Button>
                </div>
              )}
            </form>
          ) : null}
        </ScrollArea>

        <DialogFooter className="shrink-0 flex-row items-center justify-between gap-3 border-t border-border/60 bg-card px-5 py-3">
          <span className="text-xs text-muted-foreground tabular-nums">
            {loadedBlueprint
              ? `新建 ${selectionSummary.createCount} 位 · 复用 ${selectionSummary.reuseCount} 位`
              : ""}
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type="submit"
              form="blueprint-apply-form"
              size="sm"
              disabled={!canSubmit}
            >
              {submitting ? <Spinner /> : null}
              一键组建
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
