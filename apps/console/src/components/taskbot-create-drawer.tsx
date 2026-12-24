import {marketApi,type MarketRef} from "@/lib/market-api"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import * as React from "react"
import {
  AlertTriangleIcon,
  CheckIcon,

  RotateCcwIcon,
  SearchIcon,
  SparklesIcon,
  StoreIcon,
  XIcon,
} from "lucide-react"
import { AiDraftGeneratorCard } from "@/components/ai-draft-generator-card"
import { BotAvatar } from "@/components/bot-avatar"
import {
  ModelPickerPopover,
  type ModelCatalogProvider,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import {
  RightSideDrawerDiscardBanner,
  RightSideDrawerShell,
} from "@/components/right-side-drawer-shell"
import { WorkspacePathField } from "@/components/session-extras"
import { TaskBotTagChipsEditor } from "@/components/taskbot-tag-popover"
import { RoleTemplateCard } from "@/components/templates/template-cards"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { toast } from "@/components/ui/toast"
import { skillCenterApi } from "@/lib/skill-center-api"
import { enqueueSkillInstallBatch } from "@/lib/skill-install-queue"
import {
  classifyRecommendedSkillsState,
  computeUninstalledRecommendedSkills,
  skillMarketplaceApi,
  type SkillMarketplaceResolveItem,
} from "@/lib/skill-marketplace-api"
import {
  filterRoleTemplatesClientSide,
  normalizeInstalledSkillNames,
  templatesApi,
  type RoleTemplate,
  type RoleTemplateSummary,
  type TemplateSourceFilter,
} from "@/lib/templates-api"
import {
  buildAiDraftModelPayload,
  formatAiDraftErrorMessage,
  gatewayApi,
  isAbortError,
  pickDefaultAiModelValue,
  type TaskBot,
  type TaskBotAiDraft,
  type TaskBotAvatar,
} from "@/lib/gateway-api"
import { cn } from "@/lib/utils"

export type TaskBotCreateDiscardAction =
  | { type: "close" }
  | { type: "switchBot"; botId: string }
  | { type: "openBrowser" }

type TaskBotAiPhase = "idle" | "generating" | "creating" | "commit_failed"

export type TaskBotCreateMode = "template" | "ai" | "manual"

export interface TaskBotCreateDrawerProps {
  open: boolean
  catalog: ModelCatalogProvider[]
  existingBots?: readonly TaskBot[]
  recentWorkspaces?: string[]
  initialMode?: TaskBotCreateMode
  market?: {role:RoleTemplate;ref:MarketRef}
  initialRoleTemplateId?: string
  pendingDiscardAction: TaskBotCreateDiscardAction | null
  onDirtyChange?: (dirty: boolean) => void
  onRequestClose: () => void
  onCancelDiscardPrompt: () => void
  onConfirmDiscardPrompt: () => void
  onCreated: (bot: TaskBot, meta?: { missingSkills?: string[] }) => void | Promise<void>
}

interface TaskBotCreateFormState {
  name: string
  description: string
  workspacePath: string
  identity: string
  soul: string
  template?: string
  roleTemplateId?: string
  executionMode?: string
  permissionMode?: string
  worktreeMode?: string
  avatar?: Partial<TaskBotAvatar>
  tags: string[]
}

const EMPTY_FORM: TaskBotCreateFormState = {
  name: "",
  description: "",
  workspacePath: "",
  identity: "",
  soul: "",
  tags: [],
}

/**
 * 右侧推入式新建智能体侧栏（同源对齐 BotGroupSettingsDrawer）：
 * - 「AI 创建」采用零空表一键直出落库状态机（生成配置 -> 创建落库 -> 进入对话）；
 * - 完整承接分阶段中止、落库失败草稿保底与分层 Esc / 未保存拦截保护。
 */
export function TaskBotCreateDrawer({
  open,
  catalog,
  existingBots = [],
  recentWorkspaces = [],
  initialMode,
  market,
  initialRoleTemplateId,
  pendingDiscardAction,
  onDirtyChange,
  onRequestClose,
  onCancelDiscardPrompt,
  onConfirmDiscardPrompt,
  onCreated,
}: TaskBotCreateDrawerProps) {
  const [createMode, setCreateMode] = React.useState<TaskBotCreateMode>("ai")
  const [aiPrompt, setAiPrompt] = React.useState("")
  const [selectedModel, setSelectedModel] = React.useState<ModelPickerValue>({
    provider: "",
    model: "",
    reasoningEffort: "",
  })
  const [form, setForm] = React.useState<TaskBotCreateFormState>(EMPTY_FORM)
  const [personaOpen, setPersonaOpen] = React.useState(false)
  const [aiPhase, setAiPhase] = React.useState<TaskBotAiPhase>("idle")
  const [pendingAiDraft, setPendingAiDraft] = React.useState<TaskBotAiDraft | null>(null)
  const [aiError, setAiError] = React.useState("")
  const [commitError, setCommitError] = React.useState("")
  const [aiWarnings, setAiWarnings] = React.useState<string[]>([])
  const [manualCreating, setManualCreating] = React.useState(false)

  // 从模板创建相关状态
  const [roleTemplates, setRoleTemplates] = React.useState<RoleTemplateSummary[]>([])
  const [loadingRoleTemplates, setLoadingRoleTemplates] = React.useState(false)
  const [roleTemplateError, setRoleTemplateError] = React.useState("")
  const [roleSourceFilter, setRoleSourceFilter] = React.useState<TemplateSourceFilter>("all")
  const [roleSearchQuery, setRoleSearchQuery] = React.useState("")
  const [selectedRoleTemplateId, setSelectedRoleTemplateId] = React.useState("")
  const [selectedRoleTemplate, setSelectedRoleTemplate] = React.useState<RoleTemplate | null>(null)
  const [loadingRoleDetail, setLoadingRoleDetail] = React.useState(false)
  const [installedSkills, setInstalledSkills] = React.useState<Set<string>>(() => new Set())
  const [installedSkillsLoaded, setInstalledSkillsLoaded] = React.useState(false)
  const [resolvedSkillsById, setResolvedSkillsById] = React.useState<
    Map<string, SkillMarketplaceResolveItem>
  >(() => new Map())
  const [autoInstallMissingSkills, setAutoInstallMissingSkills] = React.useState(true)
  const [pendingOverwriteRole, setPendingOverwriteRole] = React.useState<RoleTemplate | null>(null)

  const abortRef = React.useRef<AbortController | null>(null)
  const roleDetailSeqRef = React.useRef(0)
  const manualTouchedRef = React.useRef(false)
  const continueEditBtnRef = React.useRef<HTMLButtonElement | null>(null)

  const abortGeneration = React.useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
    }
  }, [])

  const applyRoleTemplateToForm = React.useCallback((role: RoleTemplate) => {
    setSelectedRoleTemplateId(role.id)
    setSelectedRoleTemplate(role)
    setPendingOverwriteRole(null)
    manualTouchedRef.current = false
    const identity = role.identity ?? ""
    const soul = role.soul ?? ""
    setForm((prev) => ({
      ...prev,
      name: role.name,
      description: role.description ?? "",
      identity,
      soul,
      executionMode: role.executionMode,
      permissionMode: role.permissionMode,
      worktreeMode: role.worktreeMode,
      roleTemplateId: role.id,
      avatar: role.avatar,
    }))
    if (identity.trim() || soul.trim()) {
      setPersonaOpen(true)
    }
  }, [])

  const selectAndLoadRoleTemplate = React.useCallback(
    async (roleId: string, opts?: { skipOverwriteCheck?: boolean }) => {
      if (!roleId) return
      setSelectedRoleTemplateId(roleId)
      const seq = ++roleDetailSeqRef.current
      setLoadingRoleDetail(true)
      try {
        const res = await templatesApi.getRole(roleId)
        if (seq !== roleDetailSeqRef.current) return
        const role = res.role
        if (!opts?.skipOverwriteCheck && manualTouchedRef.current) {
          setPendingOverwriteRole(role)
          return
        }
        applyRoleTemplateToForm(role)
      } catch (err) {
        if (seq !== roleDetailSeqRef.current) return
        toast.add({
          title: "加载专家角色失败",
          description: err instanceof Error ? err.message : "请稍后重试",
          type: "error",
        })
      } finally {
        if (seq === roleDetailSeqRef.current) {
          setLoadingRoleDetail(false)
        }
      }
    },
    [applyRoleTemplateToForm]
  )

  // 只在打开时读取最新目录，后台刷新不能重置已编辑的表单。
  const readDefaultModel = React.useEffectEvent(() => pickDefaultAiModelValue(catalog))

  // 打开侧栏时重置表单并初始化统一默认模型与入口模式
  React.useEffect(() => {
    if (!open) {
      abortGeneration()
      setAiPhase("idle")
      return
    }
    const resolvedMode: TaskBotCreateMode =
      initialMode ?? (initialRoleTemplateId ? "template" : "ai")
    const defaultModel = readDefaultModel()
    setCreateMode(resolvedMode)
    setAiPrompt("")
    setForm(EMPTY_FORM)
    setSelectedModel(defaultModel)
    setPersonaOpen(false)
    setAiPhase("idle")
    setPendingAiDraft(null)
    setAiError("")
    setCommitError("")
    setAiWarnings([])
    setManualCreating(false)
    setRoleSourceFilter("all")
    setRoleSearchQuery("")
    setSelectedRoleTemplateId(initialRoleTemplateId ?? "")
    setSelectedRoleTemplate(null)
    setPendingOverwriteRole(null)
    manualTouchedRef.current = false

    // 旧的本地模板详情可能在重新打开社区聘用抽屉后才返回。
    roleDetailSeqRef.current += 1
    setLoadingRoleDetail(false)
    if (market) applyRoleTemplateToForm(market.role)
    else if (initialRoleTemplateId) {
      void selectAndLoadRoleTemplate(initialRoleTemplateId, { skipOverwriteCheck: true })
    }
  }, [open, market, applyRoleTemplateToForm, initialMode, initialRoleTemplateId, abortGeneration, selectAndLoadRoleTemplate])

  React.useEffect(() => {
    if (!open || createMode !== "template") return
    const controller = new AbortController()
    setLoadingRoleTemplates(true)
    setRoleTemplateError("")
    setInstalledSkillsLoaded(false)

    void Promise.all([
      templatesApi.listRoles(undefined, controller.signal),
      skillCenterApi.listSkills().catch(() => null),
    ])
      .then(([rolesResp, skillsResp]) => {
        if (controller.signal.aborted) return
        setRoleTemplates(Array.isArray(rolesResp?.roles) ? rolesResp.roles : [])
        if (skillsResp?.items) {
          setInstalledSkills(normalizeInstalledSkillNames(skillsResp.items))
        } else {
          setInstalledSkills(new Set())
        }
        setInstalledSkillsLoaded(true)
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setRoleTemplateError(err instanceof Error ? err.message : "专家角色列表加载失败")
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingRoleTemplates(false)
        }
      })

    return () => controller.abort()
  }, [open, createMode])

  React.useEffect(() => {
    const recSkills = selectedRoleTemplate?.recommendedSkills ?? []
    if (!open || createMode !== "template" || recSkills.length === 0) {
      setResolvedSkillsById(new Map())
      return
    }
    const controller = new AbortController()
    void skillMarketplaceApi
      .resolveIds(recSkills, controller.signal)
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
  }, [open, createMode, selectedRoleTemplate])

  // 当模型目录延迟加载完成且尚未选定模型时自动填充默认模型
  React.useEffect(() => {
    if (!open || catalog.length === 0) return
    const defaultModel = pickDefaultAiModelValue(catalog)
    if (!defaultModel.provider && !defaultModel.model) return
    setSelectedModel((prev) => (prev.provider || prev.model ? prev : defaultModel))
  }, [open, catalog])

  React.useEffect(() => () => abortGeneration(), [abortGeneration])

  const noEnabledProvider = React.useMemo(
    () => catalog.length > 0 && !catalog.some((p) => p.enabled),
    [catalog]
  )
  const isGenerating = aiPhase === "generating"
  const isCreatingLock = aiPhase === "creating" || manualCreating
  const isAiBusy = aiPhase === "generating" || aiPhase === "creating"

  const isDirty = React.useMemo(
    () =>
      open &&
      (Boolean(aiPrompt.trim()) ||
        Boolean(form.name.trim()) ||
        Boolean(form.description.trim()) ||
        Boolean(form.workspacePath.trim()) ||
        Boolean(form.identity.trim()) ||
        Boolean(form.soul.trim()) ||
        form.tags.length > 0 ||
        Boolean(pendingAiDraft)),
    [open, aiPrompt, form, pendingAiDraft]
  )

  React.useEffect(() => {
    onDirtyChange?.(isDirty)
  }, [isDirty, onDirtyChange])

  React.useEffect(() => {
    if (pendingDiscardAction) {
      window.requestAnimationFrame(() => continueEditBtnRef.current?.focus())
    }
  }, [pendingDiscardAction])

  const handleCancelAiGeneration = React.useCallback(() => {
    abortGeneration()
    setAiPhase((prev) => (prev === "generating" ? "idle" : prev))
  }, [abortGeneration])

  const handleShellRequestClose = React.useCallback(() => {
    if (isCreatingLock) return
    onRequestClose()
  }, [isCreatingLock, onRequestClose])

  // 分层 Esc 优先级：外部弹层 > 落库提交强制锁 > 生成中优先中止 > 内联未保存确认条 > 关闭侧栏
  React.useEffect(() => {
    if (!open) return undefined
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return
      if (
        document.querySelector(
          '[data-slot="dialog-content"], [data-slot="alert-dialog-content"], [data-slot="popover-content"][data-open], [data-slot="popover-content"]'
        )
      ) {
        return
      }
      if (isCreatingLock) {
        e.preventDefault()
        return
      }
      if (isGenerating) {
        e.preventDefault()
        handleCancelAiGeneration()
        return
      }
      if (pendingDiscardAction) {
        e.preventDefault()
        onCancelDiscardPrompt()
        return
      }
      e.preventDefault()
      onRequestClose()
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [
    open,
    isCreatingLock,
    isGenerating,
    handleCancelAiGeneration,
    pendingDiscardAction,
    onCancelDiscardPrompt,
    onRequestClose,
  ])

  function applyDraftToManualForm(draft: TaskBotAiDraft) {
    setForm((prev) => ({
      ...prev,
      name: draft.name?.trim() || prev.name,
      description: draft.description?.trim() ?? prev.description,
      identity: draft.identity?.trim() ?? prev.identity,
      soul: draft.soul?.trim() ?? prev.soul,
      template: draft.template?.trim() || prev.template,
      executionMode: draft.executionMode?.trim() || prev.executionMode,
      avatar: draft.avatar ?? prev.avatar,
    }))
    if (draft.identity?.trim() || draft.soul?.trim()) {
      setPersonaOpen(true)
    }
  }

  function handleSwitchCreateMode(nextMode: TaskBotCreateMode) {
    if (isAiBusy || manualCreating || nextMode === createMode) return
    if ((nextMode === "manual" || nextMode === "template") && pendingAiDraft) {
      applyDraftToManualForm(pendingAiDraft)
      setPendingAiDraft(null)
      setCommitError("")
      setAiPhase("idle")
    }
    setCreateMode(nextMode)
  }

  async function commitTaskBotDraft(draftToCommit: TaskBotAiDraft) {
    const trimmedName = (draftToCommit.name || "").trim()
    if (!trimmedName) {
      setCommitError("请填写智能体名称")
      setAiPhase("commit_failed")
      return
    }
    setAiPhase("creating")
    setCommitError("")
    try {
      const resp = await gatewayApi.createTaskBot({
        name: trimmedName,
        description: draftToCommit.description?.trim() || undefined,
        workspacePath: form.workspacePath.trim() || undefined,
        provider: selectedModel.provider || undefined,
        providerConfigId: selectedModel.providerConfigId,
        model: selectedModel.model || undefined,
        reasoningEffort: selectedModel.reasoningEffort || undefined,
        identity: draftToCommit.identity?.trim() || undefined,
        soul: draftToCommit.soul?.trim() || undefined,
        template: draftToCommit.template?.trim() || undefined,
        executionMode: draftToCommit.executionMode?.trim() || undefined,
        avatar: draftToCommit.avatar,
        tags: form.tags.length > 0 ? form.tags : undefined,
      })
      toast.add({ title: "智能体已创建", type: "success" })
      setPendingAiDraft(null)
      setCommitError("")
      setAiPhase("idle")
      if (resp.bot) {
        await onCreated(resp.bot)
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : "创建智能体失败，请检查填写内容"
      setPendingAiDraft(draftToCommit)
      setCommitError(msg)
      setAiPhase("commit_failed")
    }
  }

  async function handleAiCreate() {
    const trimmedPrompt = aiPrompt.trim()
    if (!trimmedPrompt || noEnabledProvider || isAiBusy || manualCreating) return
    abortGeneration()
    const controller = new AbortController()
    abortRef.current = controller
    setAiPhase("generating")
    setAiError("")
    setCommitError("")
    setAiWarnings([])

    let generatedDraft: TaskBotAiDraft
    try {
      const resp = await gatewayApi.generateTaskBotAiDraft(
        {
          prompt: trimmedPrompt,
          ...(form.workspacePath.trim() ? { workspacePath: form.workspacePath.trim() } : {}),
          ...buildAiDraftModelPayload(selectedModel),
        },
        controller.signal
      )
      if (controller.signal.aborted) return
      generatedDraft = {
        ...resp.draft,
        name: (resp.draft.name || "").trim(),
      }
      setPendingAiDraft(generatedDraft)
      if (Array.isArray(resp.warnings) && resp.warnings.length > 0) {
        setAiWarnings(resp.warnings)
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        setAiPhase("idle")
        return
      }
      setAiError(formatAiDraftErrorMessage(err))
      setAiPhase("idle")
      return
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
      }
    }

    if (controller.signal.aborted || !generatedDraft) return
    await commitTaskBotDraft(generatedDraft)
  }

  async function handleManualSubmit() {
    if (!form.name.trim() || manualCreating || isAiBusy) return
    setManualCreating(true)
    try {
      const resp = market ? await marketApi.role(market.ref,{
        name: form.name.trim(),
        workspacePath:form.workspacePath.trim() || undefined,
        defaultModelSelection:selectedModel.provider ? selectedModel : undefined
      }) : await gatewayApi.createTaskBot({
        name: form.name.trim(),
        description: form.description.trim() || undefined,
        workspacePath: form.workspacePath.trim() || undefined,
        provider: selectedModel.provider || undefined,
        providerConfigId: selectedModel.providerConfigId,
        model: selectedModel.model || undefined,
        reasoningEffort: selectedModel.reasoningEffort || undefined,
        identity: form.identity.trim() || undefined,
        soul: form.soul.trim() || undefined,
        template: form.template || undefined,
        roleTemplateId: form.roleTemplateId || undefined,
        executionMode: form.executionMode || undefined,
        permissionMode: form.permissionMode || undefined,
        worktreeMode: form.worktreeMode || undefined,
        avatar: form.avatar,
        tags: form.tags.length > 0 ? form.tags : undefined,
      })
      const rawMissing =
        resp.missingSkills && resp.missingSkills.length > 0
          ? resp.missingSkills
          : selectedRoleTemplate
            ? computeUninstalledRecommendedSkills(
                selectedRoleTemplate.recommendedSkills,
                installedSkills,
                installedSkillsLoaded
              )
            : []

      const isOffline = typeof navigator !== "undefined" && navigator.onLine === false
      const shouldAutoInstall = !market && autoInstallMissingSkills && !isOffline && rawMissing.length > 0
      const autoInstallIds: string[] = []
      const remainingMissing: string[] = []
      for (const skillId of rawMissing) {
        const resolved = resolvedSkillsById.get(skillId.toLowerCase())
        if (shouldAutoInstall && resolved?.found && resolved.installable) {
          autoInstallIds.push(skillId)
        } else {
          remainingMissing.push(skillId)
        }
      }

      toast.add({ title: "智能体已创建", type: "success" })
      if (resp.bot && autoInstallIds.length > 0) {
        enqueueSkillInstallBatch(
          autoInstallIds.map((skillId) => ({
            marketId: skillId,
            name: resolvedSkillsById.get(skillId.toLowerCase())?.name || skillId,
            bindBotIds: [resp.bot.id],
            openPill: true,
          }))
        )
      }
      if (resp.bot) {
        await onCreated(
          resp.bot,
          remainingMissing.length > 0 ? { missingSkills: remainingMissing } : undefined
        )
      }
    } catch (err) {
      toast.add({
        title: "创建智能体失败",
        description: err instanceof Error ? err.message : "请检查填写内容",
        type: "error",
      })
    } finally {
      setManualCreating(false)
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (createMode === "ai") {
      if (aiPhase === "idle") {
        void handleAiCreate()
      } else if (aiPhase === "commit_failed" && pendingAiDraft) {
        void commitTaskBotDraft(pendingAiDraft)
      }
      return
    }
    void handleManualSubmit()
  }

  const discardPrompt = pendingDiscardAction
    ? pendingDiscardAction.type === "switchBot"
      ? { title: "当前新建内容尚未创建，切换将丢失已编辑内容", confirmLabel: "放弃并切换" }
      : pendingDiscardAction.type === "openBrowser"
        ? { title: "当前新建内容尚未创建，打开浏览器将丢失已编辑内容", confirmLabel: "放弃并打开" }
        : { title: "当前新建内容尚未创建，是否放弃？", confirmLabel: "放弃改动" }
    : null

  const canStartAiCreate =
    !isAiBusy && !manualCreating && !noEnabledProvider && aiPrompt.trim().length > 0
  const canRetryCommit = Boolean(pendingAiDraft?.name.trim()) && !isCreatingLock
  const canSubmitManual = Boolean(form.name.trim()) && !manualCreating && !isAiBusy
  const filteredRoleTemplates = React.useMemo(
    () =>
      filterRoleTemplatesClientSide(roleTemplates, {
        source: roleSourceFilter,
        q: roleSearchQuery,
      }),
    [roleTemplates, roleSourceFilter, roleSearchQuery]
  )
  const selectedRoleMissingSkills = React.useMemo(() => {
    if (!selectedRoleTemplate) return []
    return computeUninstalledRecommendedSkills(
      selectedRoleTemplate.recommendedSkills,
      installedSkills,
      installedSkillsLoaded
    )
  }, [selectedRoleTemplate, installedSkills, installedSkillsLoaded])

  const selectedRoleResolvedSkills = React.useMemo(() => {
    if (!selectedRoleTemplate) return []
    return classifyRecommendedSkillsState(
      selectedRoleTemplate.recommendedSkills,
      installedSkills,
      resolvedSkillsById,
      installedSkillsLoaded
    )
  }, [selectedRoleTemplate, installedSkills, resolvedSkillsById, installedSkillsLoaded])

  const installableRoleMissingSkills = React.useMemo(
    () => selectedRoleResolvedSkills.filter((item) => item.status === "installable"),
    [selectedRoleResolvedSkills]
  )
  const isBrowserOffline = typeof navigator !== "undefined" && navigator.onLine === false

  return (
    <RightSideDrawerShell
      open={open}
      ariaLabel="新建智能体"
      backAriaLabel="返回智能体列表"
      closeAriaLabel="关闭新建智能体"
      closeTitle="收起 (Esc)"
      title="新建智能体"
      onRequestClose={handleShellRequestClose}
    >
      <form onSubmit={handleFormSubmit} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 tonal-form overflow-y-auto bg-background px-4 py-4">
          <div className="flex flex-col gap-4">
            {!market && <ToggleGroup
              variant="default"
              size="sm"
              spacing={0}
              aria-label="创建方式"
              className="grid w-full grid-cols-3"
              value={[createMode]}
              onValueChange={(nextValues) => {
                const next = nextValues[0]
                if (next === "template" || next === "ai" || next === "manual") {
                  handleSwitchCreateMode(next)
                }
              }}
            >
              <ToggleGroupItem
                value="template"
                disabled={isAiBusy || manualCreating}
                className="h-8 gap-1 text-xs text-muted-foreground aria-pressed:text-foreground"
              >
                <StoreIcon className="size-3.5" />
                选专家角色
              </ToggleGroupItem>
              <ToggleGroupItem
                value="ai"
                disabled={isAiBusy || manualCreating}
                className="h-8 text-xs text-muted-foreground aria-pressed:text-foreground"
              >
                AI 创建
              </ToggleGroupItem>
              <ToggleGroupItem
                value="manual"
                disabled={isAiBusy || manualCreating}
                className="h-8 text-xs text-muted-foreground aria-pressed:text-foreground"
              >
                手动创建
              </ToggleGroupItem>
            </ToggleGroup>}

            {createMode === "ai" ? (
              <div className="flex flex-col gap-3">
                {aiPhase !== "commit_failed" && (
                  <AiDraftGeneratorCard
                    inputId="tb-create-ai-prompt"
                    prompt={aiPrompt}
                    placeholder="例如：帮我建一个资深 Python 数据分析助手，擅长用 pandas 清洗报表、输出可视化图表和异常排查结论"
                    catalog={catalog}
                    modelValue={selectedModel}
                    generating={isGenerating}
                    hasGenerated={false}
                    errorMessage={aiError}
                    warnings={aiWarnings}
                    disabled={isCreatingLock}
                    hideActionButton={true}
                    textareaRows={5}
                    modelLabel="模型与推理强度"
                    extraFields={
                      <Field className="gap-1.5">
                        <FieldLabel
                          htmlFor="new-tb-ai-ws"
                          className="text-xs font-medium text-muted-foreground"
                        >
                          项目目录（可选）
                        </FieldLabel>
                        <WorkspacePathField
                          inputId="new-tb-ai-ws"
                          value={form.workspacePath}
                          onChange={(next) =>
                            setForm((prev) => ({ ...prev, workspacePath: next }))
                          }
                          recentWorkspaces={recentWorkspaces}
                          placeholder="留空为通用对话；可选授权项目目录"
                        />
                      </Field>
                    }
                    onPromptChange={(next) => {
                      setAiError("")
                      setAiPrompt(next)
                    }}
                    onModelChange={setSelectedModel}
                    onGenerate={() => void handleAiCreate()}
                    onCancelGenerate={handleCancelAiGeneration}
                    onSwitchToManual={() => handleSwitchCreateMode("manual")}
                  />
                )}

                {(aiPhase === "generating" || aiPhase === "creating") && (
                  <div className="flex items-center gap-2 rounded-xl bg-card px-3 py-2.5 text-xs">
                    <div
                      className={cn(
                        "flex items-center gap-1.5 font-medium",
                        aiPhase === "generating"
                          ? "text-foreground"
                          : "text-emerald-600 dark:text-emerald-400"
                      )}
                    >
                      {aiPhase === "generating" ? (
                        <Spinner className="size-3.5 text-primary" />
                      ) : (
                        <CheckIcon className="size-3.5" />
                      )}
                      <span>生成配置</span>
                    </div>
                    <div className="h-px flex-1 bg-border" />
                    <div
                      className={cn(
                        "flex items-center gap-1.5 font-medium",
                        aiPhase === "creating" ? "text-foreground" : "text-muted-foreground"
                      )}
                    >
                      {aiPhase === "creating" ? (
                        <Spinner className="size-3.5 text-primary" />
                      ) : (
                        <span className="size-1.5 rounded-full bg-muted-foreground/50" />
                      )}
                      <span>创建并进入对话</span>
                    </div>
                  </div>
                )}

                {aiPhase === "commit_failed" && pendingAiDraft && (
                  <div className="flex flex-col gap-3 rounded-xl bg-card p-3">
                    {commitError && (
                      <div className="flex items-start gap-1.5 rounded-lg bg-[var(--destructive-soft)] px-2.5 py-2 text-[11.5px] text-[var(--destructive-foreground)]">
                        <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                        <span className="leading-snug">{commitError}</span>
                      </div>
                    )}

                    <div className="flex items-center gap-2.5">
                      <BotAvatar
                        avatar={pendingAiDraft.avatar as TaskBotAvatar | undefined}
                        seed={pendingAiDraft.name || "draft-bot"}
                        size="sm"
                        preferStatic
                      />
                      <Field className="min-w-0 flex-1 gap-1">
                        <FieldLabel
                          htmlFor="new-tb-commit-failed-name"
                          className="text-[11px] text-muted-foreground"
                        >
                          名称
                        </FieldLabel>
                        <Input
                          id="new-tb-commit-failed-name"
                          value={pendingAiDraft.name}
                          onChange={(e) => {
                            const nextName = e.target.value
                            setPendingAiDraft((prev) =>
                              prev ? { ...prev, name: nextName } : prev
                            )
                          }}
                          placeholder="输入智能体名称"
                          required
                          className="h-8 bg-background text-xs"
                        />
                      </Field>
                    </div>

                    {pendingAiDraft.description?.trim() && (
                      <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {pendingAiDraft.description.trim()}
                      </p>
                    )}

                    {aiWarnings.length > 0 && (
                      <ul className="flex flex-col gap-1 rounded-lg bg-[var(--warning-soft)] px-2.5 py-2 text-[11px] text-[var(--warning-foreground)]">
                        {aiWarnings.map((w, idx) => (
                          <li key={idx} className="flex items-start gap-1.5 leading-snug">
                            <AlertTriangleIcon className="mt-0.5 size-3 shrink-0" />
                            <span>{w}</span>
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className="flex items-center justify-end border-t border-border/60 pt-2">
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          setPendingAiDraft(null)
                          setCommitError("")
                          setAiPhase("idle")
                        }}
                        className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        修改需求重新生成
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                {createMode === "template" && (
                  <div className="flex flex-col gap-3 rounded-xl tonal-surface p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <ToggleGroup
                        size="sm"
                        variant="default"
                        value={[roleSourceFilter]}
                        onValueChange={(values) => {
                          const next = values[0] as TemplateSourceFilter | undefined
                          if (next) setRoleSourceFilter(next)
                        }}
                      >
                        <ToggleGroupItem value="all" className="h-7 px-2 text-[11px]">
                          全部
                        </ToggleGroupItem>
                        <ToggleGroupItem value="builtin" className="h-7 px-2 text-[11px]">
                          官方内置
                        </ToggleGroupItem>
                        <ToggleGroupItem value="custom" className="h-7 px-2 text-[11px]">
                          我的自定义
                        </ToggleGroupItem>
                      </ToggleGroup>

                      <InputGroup className="h-7 min-w-[140px] flex-1 bg-card sm:max-w-[180px]">
                        <InputGroupAddon align="inline-start">
                          <SearchIcon className="size-3.5" />
                        </InputGroupAddon>
                        <InputGroupInput
                          value={roleSearchQuery}
                          onChange={(e) => setRoleSearchQuery(e.target.value)}
                          placeholder="筛选专家..."
                          className="text-xs"
                        />
                        {roleSearchQuery && (
                          <InputGroupAddon align="inline-end">
                            <InputGroupButton
                              size="icon-xs"
                              aria-label="清空搜索"
                              onClick={() => setRoleSearchQuery("")}
                            >
                              <XIcon />
                            </InputGroupButton>
                          </InputGroupAddon>
                        )}
                      </InputGroup>
                    </div>

                    {loadingRoleTemplates ? (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <Skeleton className="h-14 w-full rounded-lg" />
                        <Skeleton className="h-14 w-full rounded-lg" />
                      </div>
                    ) : roleTemplateError ? (
                      <div className="rounded-lg bg-destructive-soft/50 px-3 py-2 text-xs text-destructive-foreground">
                        {roleTemplateError}
                      </div>
                    ) : filteredRoleTemplates.length === 0 ? (
                      <div className="py-4 text-center text-xs text-muted-foreground">
                        未找到匹配的专家角色
                      </div>
                    ) : (
                      <div className="grid max-h-56 grid-cols-1 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-2">
                        {filteredRoleTemplates.map((role) => (
                          <RoleTemplateCard
                            key={role.id}
                            role={role}
                            variant="compact"
                            selected={selectedRoleTemplateId === role.id}
                            onSelect={() => void selectAndLoadRoleTemplate(role.id)}
                          />
                        ))}
                      </div>
                    )}

                    {loadingRoleDetail && (
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <Spinner className="size-3" />
                        <span>正在载入角色设定…</span>
                      </div>
                    )}

                    {pendingOverwriteRole && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning-foreground">
                        <span>已修改内容将被「{pendingOverwriteRole.name}」覆盖</span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => setPendingOverwriteRole(null)}
                          >
                            保留当前内容
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            className="border-warning-border bg-card text-foreground"
                            onClick={() => applyRoleTemplateToForm(pendingOverwriteRole)}
                          >
                            确认覆盖
                          </Button>
                        </div>
                      </div>
                    )}

                    {selectedRoleMissingSkills.length > 0 && (
                      <div className="flex flex-col gap-2 rounded-lg bg-card px-2.5 py-2 text-[11px] text-muted-foreground">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>未安装推荐技能：</span>
                          {selectedRoleResolvedSkills
                            .filter((item) => item.status !== "ready")
                            .map((item) => (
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
                        {installableRoleMissingSkills.length > 0 && (
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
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
                                : `创建后自动安装并绑定 ${installableRoleMissingSkills.length} 项缺失技能`}
                            </span>
                          </label>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <FieldGroup className="tonal-surface gap-3.5 rounded-xl p-4">
                  {form.avatar && (
                    <div className="flex items-center justify-between gap-2.5 rounded-xl bg-muted px-3 py-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <BotAvatar
                          avatar={form.avatar as TaskBotAvatar}
                          seed={form.name || "draft-bot"}
                          size="sm"
                          preferStatic
                        />
                        <span className="truncate text-xs font-medium text-foreground">
                          {form.name.trim() || "拟创建智能体"}
                        </span>
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        className="h-6 px-2 text-[11px] text-muted-foreground"
                        disabled={!!market}
                        onClick={() => setForm((prev) => ({ ...prev, avatar: undefined }))}
                      >
                        恢复默认
                      </Button>
                    </div>
                  )}

                  <Field className="gap-1.5">
                    <FieldLabel htmlFor="new-tb-name" className="text-xs text-muted-foreground">
                      名称
                    </FieldLabel>
                    <Input
                      id="new-tb-name"
                      value={form.name}
                      onChange={(e) => {
                        manualTouchedRef.current = true
                        setForm((prev) => ({ ...prev, name: e.target.value }))
                      }}
                      placeholder="例如：前端体验架构师"
                      required
                      className="h-8.5 bg-card text-xs"
                    />
                  </Field>

                  <Field className="gap-1.5">
                    <FieldLabel className="text-xs text-muted-foreground">模型与推理强度</FieldLabel>
                    <ModelPickerPopover
                      catalog={catalog}
                      value={selectedModel}
                      onChange={setSelectedModel}
                      triggerVariant="field"
                      showRuntimeControls={true}
                      showServiceTier={false}
                      placeholder="选择模型与推理强度"
                    />
                  </Field>

                  <Field className="gap-1.5">
                    <FieldLabel htmlFor="new-tb-ws" className="text-xs text-muted-foreground">
                      项目目录（可选）
                    </FieldLabel>
                    <WorkspacePathField
                      inputId="new-tb-ws"
                      value={form.workspacePath}
                      onChange={(next) => setForm((prev) => ({ ...prev, workspacePath: next }))}
                      recentWorkspaces={recentWorkspaces}
                      placeholder="留空为通用对话；可选授权项目目录"
                    />
                  </Field>

                  <Field className="gap-1.5">
                    <FieldLabel htmlFor="new-tb-desc" className="text-xs text-muted-foreground">
                      职责说明
                    </FieldLabel>
                    <Textarea
                      id="new-tb-desc" readOnly={!!market}
                      rows={3}
                      value={form.description}
                      onChange={(e) => {
                        manualTouchedRef.current = true
                        setForm((prev) => ({ ...prev, description: e.target.value }))
                      }}
                      placeholder="描述该智能体的擅长领域与协作规范"
                      className="bg-card text-xs leading-relaxed"
                    />
                  </Field>

                  {!market && <Field className="gap-1.5">
                    <FieldLabel className="text-xs text-muted-foreground">
                      标签（可选）
                    </FieldLabel>
                    <TaskBotTagChipsEditor
                      tags={form.tags}
                      allBots={existingBots}
                      disabled={isCreatingLock}
                      onChangeTags={(nextTags) => {
                        manualTouchedRef.current = true
                        setForm((prev) => ({ ...prev, tags: nextTags }))
                      }}
                    />
                  </Field>}
                </FieldGroup>

                {/* 身份与行为设定（可折叠） */}
                <Accordion className="tonal-surface rounded-xl px-4" value={personaOpen ? ["persona"] : []} onValueChange={(value) => setPersonaOpen(value.length > 0)}>
                  <AccordionItem value="persona">
                    <AccordionTrigger className="py-3">身份与行为设定</AccordionTrigger>
                    <AccordionContent className="flex flex-col gap-3 pb-4">

                      <Field className="gap-1.5">
                        <FieldLabel
                          htmlFor="new-tb-identity"
                          className="text-xs text-muted-foreground"
                        >
                          身份设定（IDENTITY）
                        </FieldLabel>
                        <Textarea
                          id="new-tb-identity" readOnly={!!market}
                          rows={4}
                          value={form.identity}
                          onChange={(e) => {
                            manualTouchedRef.current = true
                            setForm((prev) => ({ ...prev, identity: e.target.value }))
                          }}
                          placeholder="定位、能力专长与回复边界"
                          className="bg-card text-xs leading-relaxed"
                        />
                      </Field>
                      <Field className="gap-1.5">
                        <FieldLabel htmlFor="new-tb-soul" className="text-xs text-muted-foreground">
                          行为准则（SOUL）
                        </FieldLabel>
                        <Textarea
                          id="new-tb-soul" readOnly={!!market}
                          rows={4}
                          value={form.soul}
                          onChange={(e) => {
                            manualTouchedRef.current = true
                            setForm((prev) => ({ ...prev, soul: e.target.value }))
                          }}
                          placeholder="协作习惯、安全红线与执行风格"
                          className="bg-card text-xs leading-relaxed"
                        />
                      </Field>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>

              </>
            )}
          </div>
        </div>

        {discardPrompt && (
          <RightSideDrawerDiscardBanner
            title={discardPrompt.title}
            confirmLabel={discardPrompt.confirmLabel}
            continueBtnRef={continueEditBtnRef}
            onCancel={onCancelDiscardPrompt}
            onConfirm={onConfirmDiscardPrompt}
          />
        )}

        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 bg-background/95 px-4 py-3">
          {createMode === "ai" ? (
            <>
              <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-[11.5px] text-muted-foreground">
                {aiPhase === "generating" ? (
                  <>
                    <Spinner className="size-3 shrink-0" />
                    <span className="truncate">生成配置中…</span>
                  </>
                ) : aiPhase === "creating" ? (
                  <>
                    <Spinner className="size-3 shrink-0" />
                    <span className="truncate">正在创建…</span>
                  </>
                ) : aiPhase === "commit_failed" ? (
                  <span className="truncate">创建失败，草稿已保留</span>
                ) : noEnabledProvider ? (
                  <span className="truncate">无可用模型</span>
                ) : !aiPrompt.trim() ? (
                  <span className="truncate">描述需求即可创建</span>
                ) : (
                  <span className="truncate">⌘↵ 创建</span>
                )}
              </span>
              <div className="flex shrink-0 items-center gap-2">
                {aiPhase === "generating" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={handleCancelAiGeneration}
                  >
                    取消生成
                  </Button>
                ) : aiPhase === "creating" ? (
                  <Button type="button" size="sm" disabled>
                    <Spinner data-icon="inline-start" />
                    创建中…
                  </Button>
                ) : aiPhase === "commit_failed" ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => handleSwitchCreateMode("manual")}
                    >
                      转手动编辑
                    </Button>
                    <Button type="submit" size="sm" disabled={!canRetryCommit}>
                      <RotateCcwIcon data-icon="inline-start" />
                      重试创建
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={handleShellRequestClose}
                    >
                      取消
                    </Button>
                    <Button type="submit" size="sm" disabled={!canStartAiCreate}>
                      <SparklesIcon data-icon="inline-start" />
                      AI 创建
                    </Button>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <span className="truncate text-[11.5px] text-muted-foreground">
                {manualCreating
                  ? "正在创建…"
                  : form.name.trim()
                    ? "可微调后创建"
                    : "请填写名称"}
              </span>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={manualCreating}
                  onClick={handleShellRequestClose}
                >
                  取消
                </Button>
                <Button type="submit" size="sm" disabled={!canSubmitManual}>
                  {manualCreating && <Spinner data-icon="inline-start" />}
                  创建智能体
                </Button>
              </div>
            </>
          )}
        </footer>
      </form>
    </RightSideDrawerShell>
  )
}
