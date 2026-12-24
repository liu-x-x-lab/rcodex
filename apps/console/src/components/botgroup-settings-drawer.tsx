import { ConsoleErrorBoundary } from "@/components/console-error-boundary"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { ItemGroup, ItemSeparator } from "@/components/ui/item"
import * as React from "react"
import {
  AlertTriangleIcon,
  BookmarkPlusIcon,
  ChevronDownIcon,
  FolderIcon,
  MessageSquarePlusIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { AiDraftGeneratorCard } from "@/components/ai-draft-generator-card"
import { BotAvatar } from "@/components/bot-avatar"
import { BotGroupAiNewBotsSection } from "@/components/botgroup-ai-new-bots-section"
import {
  RightSideDrawerDiscardBanner,
  RightSideDrawerShell,
} from "@/components/right-side-drawer-shell"
import { WorkspacePathField } from "@/components/session-extras"
import {
  ModelPickerPopover,
  formatReasoningEffortLabel,
  type ModelCatalogProvider,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import {
  collectTaskBotTagPool,
  hasAnyTaskBotTags,
  matchesTaskBotTagFilter,
} from "@/lib/taskbot-tags"
import {
  BOTGROUP_MAX_MEMBERS,
  buildAiDraftModelPayload,
  formatAiDraftErrorMessage,
  gatewayApi,
  hydrateBotGroupAiDraft,
  isAbortError,
  pickDefaultAiModelValue,
  type BotGroup,
  type BotGroupGlobalSettings,
  type BotGroupLiveActivity,
  type BotGroupPendingNewBotDraft,
  type TaskBot,
} from "@/lib/gateway-api"
import type { ProviderConfigItem } from "@/lib/platform-api"

export interface BotGroupDraftMember {
  botId: string
  role: string
  handle?: string
  focus: string
  /** 暂存旧数据的可写身份（dev / ops），开关切换时避免 ops 身份丢失。 */
  preservedWritableRole?: "dev" | "ops"
}

export interface BotGroupDraft {
  name: string
  description: string
  workspacePath: string
  worktreeMode: "isolated" | "direct"
  members: BotGroupDraftMember[]
  autonomousEnabled: boolean
  maxAutonomousHops: string
  maxPingPongRounds: string
  guidelines: string
  autoRoute: ModelPickerValue
  aiPrompt?: string
  defaultNewBotModel?: ModelPickerValue
  pendingNewBots?: BotGroupPendingNewBotDraft[]
}

export type BotGroupDiscardAction =
  | { type: "close" }
  | { type: "switchGroup"; groupId: string }
  | { type: "openCreate" }
  | { type: "openTodos" }
  | { type: "openFiles" }
  | { type: "openSchedules" }
  | { type: "openSessions" }
  | { type: "openGit" }

export function normalizeGroupMemberRole(role?: string): string {
  return role === "developer" ? "dev" : role || "specialist"
}

export function isWritableMemberRole(role?: string): boolean {
  return role === "dev" || role === "developer" || role === "ops"
}

export function createEmptyBotGroupDraft(): BotGroupDraft {
  return {
    name: "",
    description: "",
    workspacePath: "",
    worktreeMode: "isolated",
    members: [],
    autonomousEnabled: true,
    maxAutonomousHops: "12",
    maxPingPongRounds: "5",
    guidelines: "",
    autoRoute: { provider: "", providerConfigId: "", model: "" },
    aiPrompt: "",
    pendingNewBots: [],
  }
}

export function buildBotGroupDraftFromGroup(
  group: BotGroup,
  allBots: TaskBot[],
  modelCatalog: ModelCatalogProvider[]
): BotGroupDraft {
  const botsById = new Map(allBots.map((bot) => [bot.id, bot]))
  const savedRouteProviderId = group.orchestration?.autoRouteProviderConfigId || ""
  const matchedCatalog = modelCatalog.find((p) => p.providerConfigId === savedRouteProviderId)
  return {
    name: group.name,
    description: group.description || "",
    workspacePath: group.workspacePath || "",
    worktreeMode: group.worktreeMode === "direct" ? "direct" : "isolated",
    members: group.members.map((m) => {
      const normalizedRole = normalizeGroupMemberRole(m.role)
      return {
        botId: m.botId,
        role: normalizedRole,
        handle: m.handle || m.botId,
        focus: (m.focus ?? botsById.get(m.botId)?.description ?? "").slice(0, 300),
        preservedWritableRole:
          normalizedRole === "ops"
            ? "ops"
            : normalizedRole === "dev"
              ? "dev"
              : undefined,
      }
    }),
    autonomousEnabled: group.orchestration?.autonomousEnabled !== false,
    maxAutonomousHops: String(group.orchestration?.maxAutonomousHops ?? 12),
    maxPingPongRounds: String(group.orchestration?.maxPingPongRounds ?? 5),
    guidelines: group.orchestration?.guidelines || "",
    autoRoute: {
      provider: matchedCatalog?.provider || "",
      providerConfigId: savedRouteProviderId,
      model: group.orchestration?.autoRouteModel || "",
      reasoningEffort: group.orchestration?.autoRouteReasoningEffort || "",
    },
  }
}

export function isBotGroupDraftEqual(a: BotGroupDraft, b: BotGroupDraft): boolean {
  if (
    a.name !== b.name ||
    a.description !== b.description ||
    a.workspacePath !== b.workspacePath ||
    a.worktreeMode !== b.worktreeMode ||
    a.autonomousEnabled !== b.autonomousEnabled ||
    a.maxAutonomousHops !== b.maxAutonomousHops ||
    a.maxPingPongRounds !== b.maxPingPongRounds ||
    a.guidelines !== b.guidelines ||
    a.autoRoute.providerConfigId !== b.autoRoute.providerConfigId ||
    a.autoRoute.model !== b.autoRoute.model ||
    a.autoRoute.reasoningEffort !== b.autoRoute.reasoningEffort ||
    (a.aiPrompt || "") !== (b.aiPrompt || "") ||
    a.members.length !== b.members.length
  ) {
    return false
  }
  const newA = a.pendingNewBots ?? []
  const newB = b.pendingNewBots ?? []
  if (newA.length !== newB.length) return false
  for (let i = 0; i < newA.length; i += 1) {
    const na = newA[i]
    const nb = newB[i]
    if (
      na.tempId !== nb.tempId ||
      na.included !== nb.included ||
      na.role !== nb.role ||
      na.handle !== nb.handle ||
      na.focus !== nb.focus ||
      na.bot.name !== nb.bot.name ||
      (na.bot.identity || "") !== (nb.bot.identity || "") ||
      (na.bot.soul || "") !== (nb.bot.soul || "") ||
      (na.modelOverride?.providerConfigId || "") !== (nb.modelOverride?.providerConfigId || "") ||
      (na.modelOverride?.model || "") !== (nb.modelOverride?.model || "")
    ) {
      return false
    }
  }
  for (let i = 0; i < a.members.length; i += 1) {
    const ma = a.members[i]
    const mb = b.members[i]
    if (
      ma.botId !== mb.botId ||
      ma.role !== mb.role ||
      ma.focus !== mb.focus ||
      (ma.handle || ma.botId) !== (mb.handle || mb.botId)
    ) {
      return false
    }
  }
  return true
}

function getDiscardPromptText(action: BotGroupDiscardAction): {
  title: string
  confirmLabel: string
} {
  switch (action.type) {
    case "switchGroup":
      return { title: "当前修改尚未保存，切换群组将丢失未保存改动", confirmLabel: "放弃并切换" }
    case "openCreate":
      return { title: "当前修改尚未保存，新建群将丢失未保存改动", confirmLabel: "放弃并新建" }
    case "openFiles":
    case "openSchedules":
    case "openSessions":
    case "openGit":
      return { title: "当前修改尚未保存，打开其他面板将丢失未保存改动", confirmLabel: "放弃并继续" }
    case "close":
    default:
      return { title: "当前修改尚未保存，是否放弃？", confirmLabel: "放弃改动" }
  }
}

interface RemovedMemberUndoState {
  member: BotGroupDraftMember
  index: number
  botName: string
}

export interface BotGroupSettingsDrawerProps {
  open: boolean
  mode: "create" | "edit"
  activeGroup: BotGroup | null
  allBots: TaskBot[]
  draft: BotGroupDraft
  isDirty: boolean
  savingGroup: boolean
  resettingContext: boolean
  deletingGroup: boolean
  liveActivities: BotGroupLiveActivity[]
  modelCatalog: ModelCatalogProvider[]
  routeProviders: ProviderConfigItem[]
  globalGroupSettings: BotGroupGlobalSettings | null
  recentWorkspaces?: string[]
  pendingDiscardAction: BotGroupDiscardAction | null
  commitErrorMessage?: string
  onDraftChange: React.Dispatch<React.SetStateAction<BotGroupDraft>>
  onAiDraftHydrated?: () => void
  onSubmit: (e: React.FormEvent) => void
  onRequestClose: () => void
  onDiscardEdits: () => void
  onCancelDiscardPrompt: () => void
  onConfirmDiscardPrompt: () => void
  onResetContext: () => Promise<boolean>
  onDeleteGroup: () => Promise<void>
  onSaveAsBlueprint?: () => void
  onSaveAndExportBlueprint?: () => Promise<boolean>
}

/** 右侧推入式群资料与设置侧栏（兼容编辑与新建模式，支持逐个选人、内联二次确认与未保存保护）。 */
export function BotGroupSettingsDrawer({
  open,
  mode,
  activeGroup,
  allBots,
  draft,
  isDirty,
  savingGroup,
  resettingContext,
  deletingGroup,
  liveActivities,
  modelCatalog,
  routeProviders,
  globalGroupSettings,
  recentWorkspaces = [],
  pendingDiscardAction,
  commitErrorMessage,
  onDraftChange,
  onAiDraftHydrated,
  onSubmit,
  onRequestClose,
  onDiscardEdits,
  onCancelDiscardPrompt,
  onConfirmDiscardPrompt,
  onResetContext,
  onDeleteGroup,
  onSaveAsBlueprint,
  onSaveAndExportBlueprint,
}: BotGroupSettingsDrawerProps) {
  const [selectedBotId, setSelectedBotId] = React.useState<string | null>(null)
  const [recentlyAddedBotId, setRecentlyAddedBotId] = React.useState<string | null>(null)
  const [addPopoverOpen, setAddPopoverOpen] = React.useState(false)
  const [candidateQuery, setCandidateQuery] = React.useState("")
  const [candidateTagFilter, setCandidateTagFilter] = React.useState("")
  const [highlightedIdx, setHighlightedIdx] = React.useState(0)
  const [collabExpanded, setCollabExpanded] = React.useState(false)
  const [inlineConfirm, setInlineConfirm] = React.useState<"topic" | "delete" | null>(null)
  const [saveTemplateDirtyPrompt, setSaveTemplateDirtyPrompt] = React.useState(false)
  const [removedUndo, setRemovedUndo] = React.useState<RemovedMemberUndoState | null>(null)
  const [createMode, setCreateMode] = React.useState<"ai" | "manual">("ai")
  const [aiGenModel, setAiGenModel] = React.useState<ModelPickerValue>({
    provider: "",
    model: "",
    reasoningEffort: "",
  })
  const [defaultNewBotModelTouched, setDefaultNewBotModelTouched] = React.useState(false)
  const [aiPromptExpanded, setAiPromptExpanded] = React.useState(false)
  const [expandedReusedBotId, setExpandedReusedBotId] = React.useState<string | null>(null)
  const [expandedNewBotTempId, setExpandedNewBotTempId] = React.useState<string | null>(null)
  const [aiGenerating, setAiGenerating] = React.useState(false)
  const [aiHasGenerated, setAiHasGenerated] = React.useState(false)
  const [aiError, setAiError] = React.useState("")
  const [aiWarnings, setAiWarnings] = React.useState<string[]>([])

  const searchInputRef = React.useRef<HTMLInputElement | null>(null)
  const continueEditBtnRef = React.useRef<HTMLButtonElement | null>(null)
  const aiAbortRef = React.useRef<AbortController | null>(null)
  const undoTimerRef = React.useRef<number | null>(null)
  const highlightTimerRef = React.useRef<number | null>(null)
  const autoClosePopoverTimerRef = React.useRef<number | null>(null)
  const memberTileRefs = React.useRef<Map<string, HTMLButtonElement>>(new Map())

  const clearTimers = React.useCallback(() => {
    if (aiAbortRef.current) {
      aiAbortRef.current.abort()
      aiAbortRef.current = null
    }
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current)
      undoTimerRef.current = null
    }
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current)
      highlightTimerRef.current = null
    }
    if (autoClosePopoverTimerRef.current !== null) {
      window.clearTimeout(autoClosePopoverTimerRef.current)
      autoClosePopoverTimerRef.current = null
    }
  }, [])

  React.useEffect(() => () => clearTimers(), [clearTimers])

  // 切换群、切换模式或关闭侧栏时清理瞬态 UI 状态
  const activeGroupId = activeGroup?.id ?? ""
  React.useEffect(() => {
    setAddPopoverOpen(false)
    setCandidateQuery("")
    setHighlightedIdx(0)
    setInlineConfirm(null)
    setRemovedUndo(null)
    setRecentlyAddedBotId(null)
    if (!open) {
      if (aiAbortRef.current) {
        aiAbortRef.current.abort()
        aiAbortRef.current = null
      }
      setAiGenerating(false)
    } else if (mode === "create") {
      const defModel = pickDefaultAiModelValue(modelCatalog)
      setCreateMode("ai")
      setAiGenModel((prev) => (prev.provider || prev.model ? prev : defModel))
      setDefaultNewBotModelTouched(false)
      setAiPromptExpanded(false)
      setExpandedReusedBotId(null)
      setExpandedNewBotTempId(null)
      setAiGenerating(false)
      setAiHasGenerated(false)
      setAiError("")
      setAiWarnings([])
    }
    setSelectedBotId((prev) => {
      if (mode === "create") return null
      if (prev && draft.members.some((m) => m.botId === prev)) return prev
      return draft.members[0]?.botId ?? null
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, activeGroupId])

  // 模型目录就绪时补全 AI 生成模型与拟新建成员默认模型
  React.useEffect(() => {
    if (!open || mode !== "create" || modelCatalog.length === 0) return
    const defModel = pickDefaultAiModelValue(modelCatalog)
    if (!defModel.provider && !defModel.model) return
    setAiGenModel((prev) => (prev.provider || prev.model ? prev : defModel))
    if (!draft.defaultNewBotModel?.provider && !draft.defaultNewBotModel?.model) {
      onDraftChange((prev) =>
        prev.defaultNewBotModel?.provider || prev.defaultNewBotModel?.model
          ? prev
          : { ...prev, defaultNewBotModel: defModel }
      )
    }
  }, [open, mode, modelCatalog, draft.defaultNewBotModel, onDraftChange])

  // 若当前选中的成员已被移除，自动回退选中态
  React.useEffect(() => {
    if (selectedBotId && !draft.members.some((m) => m.botId === selectedBotId)) {
      setSelectedBotId(draft.members[0]?.botId ?? null)
    }
  }, [draft.members, selectedBotId])

  // 打开未保存拦截条时自动聚焦「继续编辑」
  React.useEffect(() => {
    if (pendingDiscardAction) {
      window.requestAnimationFrame(() => continueEditBtnRef.current?.focus())
    }
  }, [pendingDiscardAction])

  // 打开选人浮层时聚焦搜索输入框
  React.useEffect(() => {
    if (addPopoverOpen) {
      const timer = window.setTimeout(() => searchInputRef.current?.focus(), 30)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [addPopoverOpen])

  const handleCancelAiGeneration = React.useCallback(() => {
    if (aiAbortRef.current) {
      aiAbortRef.current.abort()
      aiAbortRef.current = null
    }
    setAiGenerating(false)
  }, [])

  const handleShellRequestClose = React.useCallback(() => {
    if (savingGroup) return
    onRequestClose()
  }, [savingGroup, onRequestClose])

  // 分层 Esc 优先级：全局模态弹窗 > 落库强制锁 > 生成中优先中止 > 选人浮层 > 内联确认条 > 未保存拦截条 > 关闭侧栏
  React.useEffect(() => {
    if (!open) return undefined
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      if (e.defaultPrevented) return
      // 若有 Dialog / AlertDialog / ModelPickerPopover 等外部弹层处于打开态，先交给外部弹层处理
      if (
        document.querySelector(
          '[data-slot="dialog-content"], [data-slot="alert-dialog-content"]'
        )
      ) {
        return
      }
      if (savingGroup) {
        e.preventDefault()
        return
      }
      if (aiGenerating) {
        e.preventDefault()
        handleCancelAiGeneration()
        return
      }
      if (addPopoverOpen) {
        e.preventDefault()
        setAddPopoverOpen(false)
        return
      }
      if (
        document.querySelector(
          '[data-slot="popover-content"][data-open], [data-slot="popover-content"]'
        )
      ) {
        return
      }
      if (inlineConfirm) {
        e.preventDefault()
        setInlineConfirm(null)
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
    savingGroup,
    aiGenerating,
    handleCancelAiGeneration,
    addPopoverOpen,
    inlineConfirm,
    pendingDiscardAction,
    onCancelDiscardPrompt,
    onRequestClose,
  ])

  const botsById = React.useMemo(() => new Map(allBots.map((b) => [b.id, b])), [allBots])

  const remainingBots = React.useMemo(() => {
    const existing = new Set(draft.members.map((m) => m.botId))
    return allBots.filter((b) => !existing.has(b.id))
  }, [allBots, draft.members])

  const candidateTagPool = React.useMemo(
    () => collectTaskBotTagPool(remainingBots, []),
    [remainingBots]
  )
  const showCandidateTagBar = React.useMemo(
    () => hasAnyTaskBotTags(remainingBots),
    [remainingBots]
  )

  const filteredCandidates = React.useMemo(() => {
    const q = candidateQuery.trim().toLowerCase()
    return remainingBots.filter((b) => {
      if (candidateTagFilter && !matchesTaskBotTagFilter(b, candidateTagFilter)) {
        return false
      }
      if (!q) return true
      return (
        b.name.toLowerCase().includes(q) ||
        b.id.toLowerCase().includes(q) ||
        (b.model || "").toLowerCase().includes(q) ||
        (b.provider || "").toLowerCase().includes(q) ||
        (b.description || "").toLowerCase().includes(q) ||
        (b.tags ?? []).some((tag) => tag.toLowerCase().includes(q))
      )
    })
  }, [remainingBots, candidateQuery, candidateTagFilter])

  React.useEffect(() => {
    setHighlightedIdx((prev) => {
      if (filteredCandidates.length === 0) return 0
      return Math.min(prev, filteredCandidates.length - 1)
    })
  }, [filteredCandidates.length])

  const selectedMember = React.useMemo(
    () => draft.members.find((m) => m.botId === selectedBotId) ?? null,
    [draft.members, selectedBotId]
  )
  const selectedBot = selectedMember ? botsById.get(selectedMember.botId) : undefined

  const handleAddMember = React.useCallback(
    (bot: TaskBot) => {
      if (draft.members.some((m) => m.botId === bot.id)) return
      const hasLead =
        draft.members.some((m) => m.role === "lead") ||
        (draft.pendingNewBots ?? []).some((b) => b.included && b.role === "lead")
      const nextRole = !hasLead && draft.members.length === 0 && (draft.pendingNewBots ?? []).every((b) => !b.included)
        ? "lead"
        : draft.workspacePath.trim()
          ? "dev"
          : "specialist"
      const nextMember: BotGroupDraftMember = {
        botId: bot.id,
        role: nextRole,
        handle: bot.id,
        focus: (bot.description || "").slice(0, 300),
        ...(nextRole === "dev" ? { preservedWritableRole: "dev" as const } : {}),
      }
      const nextRemainingCount = remainingBots.length - 1
      onDraftChange((prev) => ({
        ...prev,
        members: [...prev.members, nextMember],
      }))
      setSelectedBotId(bot.id)
      setRecentlyAddedBotId(bot.id)
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current)
      }
      highlightTimerRef.current = window.setTimeout(() => {
        setRecentlyAddedBotId(null)
        highlightTimerRef.current = null
      }, 650)

      window.requestAnimationFrame(() => {
        memberTileRefs.current.get(bot.id)?.scrollIntoView({ block: "nearest", behavior: "smooth" })
      })

      // 全部可用 Bot 已添加完毕时，短暂展示完成反馈后自动收起浮层
      if (nextRemainingCount <= 0) {
        if (autoClosePopoverTimerRef.current !== null) {
          window.clearTimeout(autoClosePopoverTimerRef.current)
        }
        autoClosePopoverTimerRef.current = window.setTimeout(() => {
          setAddPopoverOpen(false)
          autoClosePopoverTimerRef.current = null
        }, 420)
      } else {
        searchInputRef.current?.focus()
      }
    },
    [draft.members, draft.pendingNewBots, draft.workspacePath, remainingBots.length, onDraftChange]
  )

  const pendingNewBots = React.useMemo(() => draft.pendingNewBots ?? [], [draft.pendingNewBots])
  const includedNewBots = React.useMemo(
    () => pendingNewBots.filter((item) => item.included),
    [pendingNewBots]
  )
  const totalMemberCount = draft.members.length + includedNewBots.length

  const handleGenerateAiGroup = React.useCallback(async () => {
    const prompt = (draft.aiPrompt || "").trim()
    if (!prompt || aiGenerating || savingGroup) return
    if (aiAbortRef.current) aiAbortRef.current.abort()
    const controller = new AbortController()
    aiAbortRef.current = controller
    setAiGenerating(true)
    setAiError("")
    setAiWarnings([])
    try {
      const resp = await gatewayApi.generateBotGroupAiDraft(
        {
          prompt,
          ...(draft.workspacePath.trim() ? { workspacePath: draft.workspacePath.trim() } : {}),
          preferReuseExisting: true,
          maxNewBots: 4,
          ...buildAiDraftModelPayload(aiGenModel),
        },
        controller.signal
      )
      if (controller.signal.aborted) return
      const hydrated = hydrateBotGroupAiDraft(resp.draft, allBots, draft.workspacePath)
      const resolvedGenModel =
        aiGenModel.provider || aiGenModel.model
          ? aiGenModel
          : pickDefaultAiModelValue(modelCatalog)
      const nextDefaultNewBotModel = defaultNewBotModelTouched
        ? draft.defaultNewBotModel?.provider || draft.defaultNewBotModel?.model
          ? draft.defaultNewBotModel
          : resolvedGenModel
        : resolvedGenModel
      onDraftChange((prev) => ({
        ...prev,
        name: hydrated.name || prev.name,
        description: hydrated.description || prev.description,
        worktreeMode: prev.workspacePath.trim() ? hydrated.worktreeMode : prev.worktreeMode,
        guidelines: hydrated.guidelines || prev.guidelines,
        members: hydrated.reusedMembers,
        pendingNewBots: hydrated.pendingNewBots,
        defaultNewBotModel: nextDefaultNewBotModel,
      }))
      setSelectedBotId(hydrated.reusedMembers[0]?.botId ?? null)
      setExpandedReusedBotId(null)
      setExpandedNewBotTempId(null)
      setAiPromptExpanded(false)
      setAiHasGenerated(true)
      const mergedWarnings = [...(resp.warnings ?? []), ...hydrated.localWarnings]
      if (mergedWarnings.length > 0) setAiWarnings(mergedWarnings)
      onAiDraftHydrated?.()
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return
      setAiError(formatAiDraftErrorMessage(err))
    } finally {
      if (aiAbortRef.current === controller) aiAbortRef.current = null
      setAiGenerating(false)
    }
  }, [
    draft.aiPrompt,
    draft.workspacePath,
    draft.defaultNewBotModel,
    defaultNewBotModelTouched,
    aiGenerating,
    savingGroup,
    aiGenModel,
    allBots,
    modelCatalog,
    onDraftChange,
    onAiDraftHydrated,
  ])

  const promoteReusedMemberLead = React.useCallback(
    (targetBotId: string) => {
      onDraftChange((prev) => ({
        ...prev,
        members: prev.members.map((m) => {
          if (m.botId === targetBotId) {
            const writableKeep =
              m.role === "ops"
                ? "ops"
                : m.role === "dev"
                  ? "dev"
                  : m.preservedWritableRole
            return {
              ...m,
              role: "lead",
              ...(writableKeep ? { preservedWritableRole: writableKeep } : {}),
            }
          }
          if (m.role === "lead") {
            return { ...m, role: "specialist" }
          }
          return m
        }),
        pendingNewBots: prev.pendingNewBots?.map((b) =>
          b.role === "lead" ? { ...b, role: "specialist" } : b
        ),
      }))
    },
    [onDraftChange]
  )

  const toggleReusedMemberWritable = React.useCallback(
    (targetBotId: string, checked: boolean) => {
      onDraftChange((prev) => ({
        ...prev,
        members: prev.members.map((m) => {
          if (m.botId !== targetBotId || m.role === "lead") return m
          if (checked) {
            const restored =
              m.role === "ops" || m.preservedWritableRole === "ops" ? "ops" : "dev"
            return {
              ...m,
              role: restored,
              preservedWritableRole: restored,
            }
          }
          const prevWritable =
            m.role === "ops" ? "ops" : m.role === "dev" ? "dev" : m.preservedWritableRole
          return {
            ...m,
            role: "specialist",
            ...(prevWritable ? { preservedWritableRole: prevWritable } : {}),
          }
        }),
      }))
    },
    [onDraftChange]
  )

  const updateReusedMemberFocus = React.useCallback(
    (targetBotId: string, nextFocus: string) => {
      onDraftChange((prev) => ({
        ...prev,
        members: prev.members.map((m) =>
          m.botId === targetBotId ? { ...m, focus: nextFocus } : m
        ),
      }))
    },
    [onDraftChange]
  )

  const handleRemoveMember = React.useCallback(
    (botId: string) => {
      const includedNewCount = (draft.pendingNewBots ?? []).filter((b) => b.included).length
      if (draft.members.length + includedNewCount <= 1) return
      const idx = draft.members.findIndex((m) => m.botId === botId)
      if (idx < 0) return
      const target = draft.members[idx]
      const botName = botsById.get(botId)?.name || botId

      const nextMembers = draft.members.filter((m) => m.botId !== botId)
      const hasLeadInNew = (draft.pendingNewBots ?? []).some(
        (b) => b.included && b.role === "lead"
      )
      const needsLeadPromote =
        target.role === "lead" &&
        !hasLeadInNew &&
        nextMembers.length > 0 &&
        !nextMembers.some((m) => m.role === "lead")
      onDraftChange((prev) => {
        const remaining = prev.members.filter((m) => m.botId !== botId)
        let nextNewBots = prev.pendingNewBots
        const newHasLead = (nextNewBots ?? []).some((b) => b.included && b.role === "lead")
        if (target.role === "lead" && !newHasLead) {
          if (remaining.length > 0 && !remaining.some((m) => m.role === "lead")) {
            remaining[0] = { ...remaining[0], role: "lead" }
          } else if (remaining.length === 0 && nextNewBots && nextNewBots.length > 0) {
            const firstIdx = nextNewBots.findIndex((b) => b.included)
            if (firstIdx >= 0) {
              nextNewBots = nextNewBots.map((b, i) =>
                i === firstIdx ? { ...b, role: "lead" } : b
              )
            }
          }
        }
        return { ...prev, members: remaining, pendingNewBots: nextNewBots }
      })
      setSelectedBotId(
        needsLeadPromote
          ? nextMembers[0].botId
          : (nextMembers[Math.min(idx, nextMembers.length - 1)]?.botId ?? null)
      )

      setRemovedUndo({ member: target, index: idx, botName })
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current)
      }
      undoTimerRef.current = window.setTimeout(() => {
        setRemovedUndo(null)
        undoTimerRef.current = null
      }, 4000)
    },
    [draft.members, draft.pendingNewBots, botsById, onDraftChange]
  )

  const handleUndoRemove = React.useCallback(() => {
    if (!removedUndo) return
    const { member, index } = removedUndo
    onDraftChange((prev) => {
      if (prev.members.some((m) => m.botId === member.botId)) return prev
      const hasLeadAlready =
        prev.members.some((m) => m.role === "lead") ||
        (prev.pendingNewBots ?? []).some((b) => b.included && b.role === "lead")
      // 唯一负责人约束：若群内已有 lead（含待新建已勾选成员），撤销恢复时自动降级避免双 lead
      const fallbackRole = prev.workspacePath.trim()
        ? (member.preservedWritableRole ?? "specialist")
        : "specialist"
      const restoredMember =
        member.role === "lead" && hasLeadAlready
          ? { ...member, role: fallbackRole }
          : member
      const next = [...prev.members]
      next.splice(Math.min(index, next.length), 0, restoredMember)
      return { ...prev, members: next }
    })
    setSelectedBotId(member.botId)
    setRemovedUndo(null)
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current)
      undoTimerRef.current = null
    }
  }, [removedUndo, onDraftChange])

  const handleCandidateKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "ArrowDown") {
        e.preventDefault()
        if (filteredCandidates.length > 0) {
          setHighlightedIdx((prev) => (prev + 1) % filteredCandidates.length)
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault()
        if (filteredCandidates.length > 0) {
          setHighlightedIdx((prev) => (prev - 1 + filteredCandidates.length) % filteredCandidates.length)
        }
      } else if (e.key === "Enter") {
        e.preventDefault()
        const target = filteredCandidates[highlightedIdx]
        if (target) handleAddMember(target)
      } else if (e.key === "Escape") {
        e.preventDefault()
        e.stopPropagation()
        setAddPopoverOpen(false)
      }
    },
    [filteredCandidates, highlightedIdx, handleAddMember]
  )

  const effectiveDefaultNewModel = React.useMemo(
    () => draft.defaultNewBotModel ?? pickDefaultAiModelValue(modelCatalog),
    [draft.defaultNewBotModel, modelCatalog]
  )
  const newBotsValid = React.useMemo(() => {
    if (includedNewBots.length === 0) return true
    return includedNewBots.every((item) => {
      const m = item.modelOverride ?? effectiveDefaultNewModel
      return item.bot.name.trim().length > 0 && Boolean(m.provider || m.model)
    })
  }, [includedNewBots, effectiveDefaultNewModel])

  const noEnabledAiProvider = React.useMemo(
    () => modelCatalog.length > 0 && !modelCatalog.some((p) => p.enabled),
    [modelCatalog]
  )
  const canGenerateAiGroup =
    !aiGenerating &&
    !savingGroup &&
    !noEnabledAiProvider &&
    Boolean((draft.aiPrompt || "").trim())
  const isAiCreateFlow = mode === "create" && createMode === "ai"

  const aiModelSummaryText = React.useMemo(() => {
    const modelName = aiGenModel.model || aiGenModel.provider
    const effortLabel = formatReasoningEffortLabel(aiGenModel.reasoningEffort)
    return [modelName, effortLabel].filter(Boolean).join(" · ")
  }, [aiGenModel])

  const canSubmit =
    draft.name.trim().length > 0 &&
    totalMemberCount > 0 &&
    totalMemberCount <= BOTGROUP_MAX_MEMBERS &&
    newBotsValid &&
    (mode === "create" || isDirty) &&
    !savingGroup &&
    !aiGenerating

  const aiPreviewFooterStatusText = React.useMemo(() => {
    if (totalMemberCount === 0) return "请至少保留 1 位成员"
    if (totalMemberCount > BOTGROUP_MAX_MEMBERS) {
      return `成员不可超过 ${BOTGROUP_MAX_MEMBERS} 位`
    }
    if (!newBotsValid) return "请完善待新建成员配置"
    if (!draft.name.trim()) return "请填写群名称"
    if (draft.members.length > 0 && includedNewBots.length > 0) {
      return `复用 ${draft.members.length} · 新建 ${includedNewBots.length}`
    }
    if (draft.members.length === 0) {
      return `新建 ${includedNewBots.length} 位成员`
    }
    return `共 ${draft.members.length} 位成员`
  }, [
    totalMemberCount,
    newBotsValid,
    draft.name,
    draft.members.length,
    includedNewBots.length,
  ])

  const footerStatusText = React.useMemo(() => {
    if (mode === "create") {
      if (aiGenerating) return "正在生成协作方案…"
      if (totalMemberCount === 0) return "请先添加至少 1 位成员"
      if (totalMemberCount > BOTGROUP_MAX_MEMBERS) {
        return `成员总数不可超过 ${BOTGROUP_MAX_MEMBERS} 位`
      }
      if (!newBotsValid) return "请完善待新建成员名称与执行模型"
      if (!draft.name.trim()) return "请填写群名称"
      return includedNewBots.length > 0
        ? `已选 ${draft.members.length} 位 + 新建 ${includedNewBots.length} 位`
        : `已选 ${draft.members.length} 位成员`
    }
    return isDirty ? "有未保存的设置更改" : "所有更改已同步"
  }, [
    mode,
    aiGenerating,
    totalMemberCount,
    newBotsValid,
    draft.name,
    draft.members.length,
    includedNewBots.length,
    isDirty,
  ])

  function renderNewBotsSection(embedded: boolean) {
    if (mode !== "create" || pendingNewBots.length === 0) return null
    return (
      <BotGroupAiNewBotsSection
        pendingNewBots={pendingNewBots}
        defaultModel={effectiveDefaultNewModel}
        modelCatalog={modelCatalog}
        hasWorkspace={Boolean(draft.workspacePath.trim())}
        embedded={embedded}
        expandedId={embedded ? expandedNewBotTempId : undefined}
        onExpandedIdChange={
          embedded
            ? (nextId) => {
                setExpandedNewBotTempId(nextId)
                if (nextId) setExpandedReusedBotId(null)
              }
            : undefined
        }
        onChangeDefaultModel={(next) => {
          setDefaultNewBotModelTouched(true)
          onDraftChange((prev) => ({ ...prev, defaultNewBotModel: next }))
        }}
        onToggleIncluded={(tempId, included) =>
          onDraftChange((prev) => {
            const updated = (prev.pendingNewBots ?? []).map((b) =>
              b.tempId === tempId ? { ...b, included } : b
            )
            // 若取消勾选了唯一的负责人，自动将首位剩余成员提升为负责人
            const hasLead =
              prev.members.some((m) => m.role === "lead") ||
              updated.some((b) => b.included && b.role === "lead")
            if (!hasLead) {
              if (prev.members.length > 0) {
                return {
                  ...prev,
                  members: prev.members.map((m, i) =>
                    i === 0 ? { ...m, role: "lead" } : m
                  ),
                  pendingNewBots: updated,
                }
              }
              const firstIncludedIdx = updated.findIndex((b) => b.included)
              if (firstIncludedIdx >= 0) {
                updated[firstIncludedIdx] = {
                  ...updated[firstIncludedIdx],
                  role: "lead",
                }
              }
            }
            return { ...prev, pendingNewBots: updated }
          })
        }
        onPromoteLead={(tempId) =>
          onDraftChange((prev) => ({
            ...prev,
            members: prev.members.map((m) =>
              m.role === "lead" ? { ...m, role: "specialist" } : m
            ),
            pendingNewBots: (prev.pendingNewBots ?? []).map((b) => {
              if (b.tempId === tempId) {
                return { ...b, role: "lead" }
              }
              return b.role === "lead" ? { ...b, role: "specialist" } : b
            }),
          }))
        }
        onToggleWritable={(tempId, writable) =>
          onDraftChange((prev) => ({
            ...prev,
            pendingNewBots: (prev.pendingNewBots ?? []).map((b) => {
              if (b.tempId !== tempId || b.role === "lead") return b
              if (writable) {
                const restored =
                  b.role === "ops" || b.preservedWritableRole === "ops" ? "ops" : "dev"
                return { ...b, role: restored, preservedWritableRole: restored }
              }
              return { ...b, role: "specialist" }
            }),
          }))
        }
        onUpdateBotItem={(tempId, patch) =>
          onDraftChange((prev) => ({
            ...prev,
            pendingNewBots: (prev.pendingNewBots ?? []).map((b) => {
              if (b.tempId !== tempId) return b
              return {
                ...b,
                ...(patch.focus !== undefined ? { focus: patch.focus } : {}),
                ...(patch.modelOverride !== undefined
                  ? { modelOverride: patch.modelOverride ?? undefined }
                  : {}),
                bot: {
                  ...b.bot,
                  ...(patch.name !== undefined ? { name: patch.name } : {}),
                  ...(patch.identity !== undefined ? { identity: patch.identity } : {}),
                  ...(patch.soul !== undefined ? { soul: patch.soul } : {}),
                },
              }
            }),
          }))
        }
      />
    )
  }

  function handleFormSubmit(e: React.FormEvent) {
    if (isAiCreateFlow && !aiHasGenerated) {
      e.preventDefault()
      return
    }
    onSubmit(e)
  }

  const discardInfo = pendingDiscardAction ? getDiscardPromptText(pendingDiscardAction) : null

  return (
    <RightSideDrawerShell
      open={open}
      ariaLabel={mode === "create" ? "新建协作群" : "群设置侧栏"}
      backAriaLabel="返回群聊"
      closeAriaLabel="收起群设置"
      closeTitle="收起群设置 (Esc)"
      title={mode === "create" ? "新建协作群" : "群设置"}
      headerExtra={
        mode === "edit" ? (
          <div className="flex items-center gap-1.5">
            {isDirty && (
              <Badge variant="warning" className="h-5 gap-1 px-2 text-[11px]">
                <span className="size-1.5 rounded-full bg-warning" />
                未保存
              </Badge>
            )}
            {onSaveAsBlueprint && activeGroup && (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={savingGroup}
                className="h-6 gap-1 px-2 text-[11px]"
                onClick={() => {
                  if (isDirty) {
                    setSaveTemplateDirtyPrompt(true)
                  } else {
                    setSaveTemplateDirtyPrompt(false)
                    onSaveAsBlueprint()
                  }
                }}
              >
                <BookmarkPlusIcon className="size-3" />
                存为专家团队
              </Button>
            )}
          </div>
        ) : undefined
      }
      onRequestClose={handleShellRequestClose}
    >
      <ConsoleErrorBoundary
        scope="panel"
        variant="panel"
        resetKeys={[open, mode, activeGroup?.id ?? ""]}
        fallbackActionLabel="关闭"
        onFallbackAction={handleShellRequestClose}
      >
          {/* Form wrapping scrollable content + sticky footer */}
          <form onSubmit={handleFormSubmit} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 tonal-form overflow-y-auto bg-background px-4 py-4">
              <div className="flex flex-col gap-5">
                {mode === "create" && (
                  <div className="flex flex-col gap-3">
                    <ToggleGroup
                      variant="default"
                      size="sm"
                      spacing={0}
                      aria-label="建群方式"
                      className="grid w-full grid-cols-2"
                      value={[createMode]}
                      onValueChange={(nextValues) => {
                        if (aiGenerating || savingGroup) return
                        const next = nextValues[0]
                        if (next === "ai" || next === "manual") {
                          setCreateMode(next)
                        }
                      }}
                    >
                      <ToggleGroupItem
                        value="ai"
                        disabled={aiGenerating || savingGroup}
                        className="h-8 text-xs text-muted-foreground aria-pressed:text-foreground"
                      >
                        AI 创建
                      </ToggleGroupItem>
                      <ToggleGroupItem
                        value="manual"
                        disabled={aiGenerating || savingGroup}
                        className="h-8 text-xs text-muted-foreground aria-pressed:text-foreground"
                      >
                        手动创建
                      </ToggleGroupItem>
                    </ToggleGroup>

                    {createMode === "ai" && !aiHasGenerated && (
                      <AiDraftGeneratorCard
                        inputId="bg-create-ai-prompt"
                        prompt={draft.aiPrompt || ""}
                        placeholder="例如：组建一个 3 人全栈研发小组，包含产品经理、前端与后端工程师，负责接口设计与日常迭代"
                        catalog={modelCatalog}
                        modelValue={aiGenModel}
                        generating={aiGenerating}
                        hasGenerated={false}
                        errorMessage={aiError}
                        warnings={aiWarnings}
                        disabled={savingGroup}
                        hideActionButton={true}
                        textareaRows={5}
                        modelLabel="模型与推理强度"
                        extraFields={
                          <Field className="gap-1.5">
                            <FieldLabel
                              htmlFor="bg-create-ai-ws"
                              className="text-xs font-medium text-muted-foreground"
                            >
                              项目目录（可选）
                            </FieldLabel>
                            <WorkspacePathField
                              inputId="bg-create-ai-ws"
                              value={draft.workspacePath}
                              onChange={(next) =>
                                onDraftChange((prev) => ({ ...prev, workspacePath: next }))
                              }
                              recentWorkspaces={recentWorkspaces}
                              placeholder="留空为咨询/分析群；可选绑定项目目录"
                            />
                          </Field>
                        }
                        onPromptChange={(next) => {
                          setAiError("")
                          onDraftChange((prev) => ({ ...prev, aiPrompt: next }))
                        }}
                        onModelChange={setAiGenModel}
                        onGenerate={() => void handleGenerateAiGroup()}
                        onCancelGenerate={handleCancelAiGeneration}
                        onSwitchToManual={() => setCreateMode("manual")}
                      />
                    )}

                    {createMode === "ai" && aiHasGenerated && (
                      <div className="flex flex-col gap-3">
                        {/* 1) 顶部需求摘要条（默认折叠） */}
                        {!aiPromptExpanded ? (
                          <div className="flex flex-col gap-2 rounded-xl bg-card p-3">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span className="shrink-0 text-xs font-semibold text-foreground">
                                  AI 需求
                                </span>
                                {aiModelSummaryText && (
                                  <Badge
                                    variant="secondary"
                                    className="h-4.5 max-w-[140px] truncate px-1.5 font-mono text-[10px]"
                                    title={aiModelSummaryText}
                                  >
                                    {aiModelSummaryText}
                                  </Badge>
                                )}
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  disabled={aiGenerating || savingGroup}
                                  onClick={() => setAiPromptExpanded(true)}
                                  className="h-6 px-2 text-[11px]"
                                >
                                  修改需求
                                </Button>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  disabled={!canGenerateAiGroup}
                                  onClick={() => void handleGenerateAiGroup()}
                                  className="h-6 gap-1 px-2 text-[11px]"
                                >
                                  <RotateCcwIcon className="size-3" />
                                  重新生成
                                </Button>
                              </div>
                            </div>
                            {(draft.aiPrompt || "").trim() && (
                              <p className="line-clamp-2 text-xs leading-relaxed text-foreground/90">
                                {(draft.aiPrompt || "").trim()}
                              </p>
                            )}
                            {draft.workspacePath.trim() && (
                              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                <FolderIcon className="size-3 shrink-0" />
                                <span className="truncate font-mono">
                                  {draft.workspacePath.trim()}
                                </span>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-col gap-2">
                            <AiDraftGeneratorCard
                              inputId="bg-create-ai-prompt"
                              prompt={draft.aiPrompt || ""}
                              placeholder="例如：组建一个 3 人全栈研发小组，包含产品经理、前端与后端工程师，负责接口设计与日常迭代"
                              catalog={modelCatalog}
                              modelValue={aiGenModel}
                              generating={aiGenerating}
                              hasGenerated={true}
                              errorMessage={aiError}
                              warnings={[]}
                              disabled={savingGroup}
                              hideActionButton={true}
                              textareaRows={5}
                              modelLabel="模型与推理强度"
                              extraFields={
                                <>
                                  <Field className="gap-1.5">
                                    <FieldLabel
                                      htmlFor="bg-create-ai-ws"
                                      className="text-xs font-medium text-muted-foreground"
                                    >
                                      项目目录（可选）
                                    </FieldLabel>
                                    <WorkspacePathField
                                      inputId="bg-create-ai-ws"
                                      value={draft.workspacePath}
                                      onChange={(next) =>
                                        onDraftChange((prev) => ({ ...prev, workspacePath: next }))
                                      }
                                      recentWorkspaces={recentWorkspaces}
                                      placeholder="留空为咨询/分析群；可选绑定项目目录"
                                    />
                                  </Field>
                                  <div className="flex items-center justify-end gap-2 border-t border-border/60 pt-2">
                                    <Button
                                      type="button"
                                      size="xs"
                                      variant="ghost"
                                      disabled={aiGenerating}
                                      onClick={() => setAiPromptExpanded(false)}
                                      className="h-7 px-2 text-[11px]"
                                    >
                                      收起
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="secondary"
                                      disabled={!canGenerateAiGroup}
                                      onClick={() => void handleGenerateAiGroup()}
                                      className="h-7 gap-1 px-2.5 text-xs"
                                    >
                                      <RotateCcwIcon className="size-3" />
                                      重新生成
                                    </Button>
                                  </div>
                                </>
                              }
                              onPromptChange={(next) => {
                                setAiError("")
                                onDraftChange((prev) => ({ ...prev, aiPrompt: next }))
                              }}
                              onModelChange={setAiGenModel}
                              onGenerate={() => void handleGenerateAiGroup()}
                              onCancelGenerate={handleCancelAiGeneration}
                              onSwitchToManual={() => setCreateMode("manual")}
                            />
                          </div>
                        )}

                        {!aiPromptExpanded && aiError && (
                          <div className="flex flex-col gap-2 rounded-lg bg-[var(--destructive-soft)] px-2.5 py-2 text-[11.5px] text-[var(--destructive-foreground)]">
                            <div className="flex items-start gap-1.5">
                              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                              <span className="leading-snug">{aiError}</span>
                            </div>
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                disabled={aiGenerating || savingGroup}
                                onClick={() => setCreateMode("manual")}
                                className="h-6 px-2 text-[11px]"
                              >
                                手动创建
                              </Button>
                              <Button
                                type="button"
                                size="xs"
                                variant="secondary"
                                disabled={!canGenerateAiGroup}
                                onClick={() => void handleGenerateAiGroup()}
                                className="h-6 bg-card px-2 text-[11px]"
                              >
                                <RotateCcwIcon className="mr-1 size-3" />
                                重试
                              </Button>
                            </div>
                          </div>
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

                        {/* 2) 极简编队预览卡（核心确认面） */}
                        <div className="flex flex-col gap-3 rounded-xl bg-card p-3">
                          {/* Layer 1: 群信息摘要 */}
                          <div className="flex flex-col gap-2">
                            <Field className="gap-1">
                              <FieldLabel
                                htmlFor="bg-ai-preview-name"
                                className="text-xs font-medium text-muted-foreground"
                              >
                                群名称
                              </FieldLabel>
                              <Input
                                id="bg-ai-preview-name"
                                value={draft.name}
                                onChange={(e) =>
                                  onDraftChange((prev) => ({ ...prev, name: e.target.value }))
                                }
                                placeholder="例如：核心研发协作群"
                                required
                                className="h-8.5 bg-background text-xs"
                              />
                            </Field>
                            {draft.description.trim() && (
                              <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                                {draft.description.trim()}
                              </p>
                            )}
                            {draft.workspacePath.trim() && (
                              <div className="flex items-center gap-1.5">
                                <Badge variant="outline" className="h-5 px-2 text-[11px]">
                                  {draft.worktreeMode === "isolated"
                                    ? "隔离 Git worktree"
                                    : "直接修改主目录"}
                                </Badge>
                              </div>
                            )}
                          </div>

                          {removedUndo && (
                            <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/70 px-2.5 py-1.5 text-xs">
                              <span className="truncate text-muted-foreground">
                                已移出{" "}
                                <strong className="font-medium text-foreground">
                                  {removedUndo.botName}
                                </strong>
                              </span>
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                className="h-6 shrink-0 px-2 text-xs font-medium text-primary"
                                onClick={handleUndoRemove}
                              >
                                撤销
                              </Button>
                            </div>
                          )}

                          {/* Layer 2: 复用已有成员区 */}
                          {draft.members.length > 0 && (
                            <section className="flex flex-col gap-2 border-t border-border/60 pt-3">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-semibold text-foreground">
                                  复用已有成员
                                </span>
                                <Badge
                                  variant="secondary"
                                  className="h-4.5 px-1.5 text-[11px] tabular-nums"
                                >
                                  {draft.members.length}
                                </Badge>
                                <Badge
                                  variant="secondary"
                                  className="h-4.5 px-1.5 text-[10px] font-medium"
                                >
                                  复用
                                </Badge>
                              </div>

                              <div className="flex flex-col gap-2">
                                {draft.members.map((m) => {
                                  const bot = botsById.get(m.botId)
                                  const displayName = bot?.name || m.botId
                                  const isExpanded = expandedReusedBotId === m.botId
                                  const isLead = m.role === "lead"
                                  const isWritable =
                                    Boolean(draft.workspacePath.trim()) &&
                                    isWritableMemberRole(m.role)
                                  const toggleReused = () => {
                                    const next = isExpanded ? null : m.botId
                                    setExpandedReusedBotId(next)
                                    if (next) setExpandedNewBotTempId(null)
                                  }

                                  return (
                                    <div
                                      key={m.botId}
                                      className="rounded-lg bg-muted"
                                    >
                                      <div className="flex items-center gap-2 px-2.5 py-2">
                                        <BotAvatar
                                          avatar={bot?.avatar}
                                          seed={m.botId}
                                          size="xs"
                                          preferStatic
                                        />
                                        <button
                                          type="button"
                                          onClick={toggleReused}
                                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                        >
                                          <span className="truncate text-xs font-medium text-foreground">
                                            {displayName}
                                          </span>
                                          {isLead && (
                                            <Badge
                                              variant="default"
                                              className="h-4 shrink-0 px-1.5 text-[10px]"
                                            >
                                              负责人
                                            </Badge>
                                          )}
                                          {!isLead && isWritable && (
                                            <Badge
                                              variant="outline"
                                              className="h-4 shrink-0 px-1.5 text-[10px]"
                                            >
                                              可改文件
                                            </Badge>
                                          )}
                                        </button>
                                        <button
                                          type="button"
                                          aria-expanded={isExpanded}
                                          aria-label="展开成员详情"
                                          onClick={toggleReused}
                                          className="rounded-md p-1 text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                                        >
                                          <ChevronDownIcon
                                            className={cn(
                                              "size-3.5 transition-transform duration-150",
                                              isExpanded && "rotate-180"
                                            )}
                                          />
                                        </button>
                                        {totalMemberCount <= 1 ? (
                                          <Tooltip>
                                            <TooltipTrigger
                                              render={
                                                <span className="inline-flex">
                                                  <button
                                                    type="button"
                                                    disabled
                                                    aria-label={`移出 ${displayName}`}
                                                    className="rounded-md p-1 text-muted-foreground opacity-45"
                                                  >
                                                    <XIcon className="size-3.5" />
                                                  </button>
                                                </span>
                                              }
                                            />
                                            <TooltipContent side="top">
                                              至少保留 1 位成员
                                            </TooltipContent>
                                          </Tooltip>
                                        ) : (
                                          <button
                                            type="button"
                                            aria-label={`移出 ${displayName}`}
                                            onClick={() => handleRemoveMember(m.botId)}
                                            className="rounded-md p-1 text-muted-foreground hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive-foreground)]"
                                          >
                                            <XIcon className="size-3.5" />
                                          </button>
                                        )}
                                      </div>

                                      {!isExpanded && m.focus && (
                                        <p className="truncate px-2.5 pb-2 pl-8 text-[11px] text-muted-foreground">
                                          {m.focus}
                                        </p>
                                      )}

                                      {isExpanded && (
                                        <div className="flex flex-col gap-2.5 border-t border-border/60 px-2.5 py-2.5">
                                          <div className="flex flex-col gap-1.5 rounded-md bg-card px-2.5 py-2">
                                            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                                              <span>设为群负责人</span>
                                              <Switch
                                                checked={isLead}
                                                disabled={isLead}
                                                onCheckedChange={(checked) => {
                                                  if (checked) promoteReusedMemberLead(m.botId)
                                                }}
                                              />
                                            </label>
                                            {draft.workspacePath.trim() && (
                                              <label className="flex cursor-pointer items-center justify-between gap-2 border-t border-border/50 pt-1.5 text-xs">
                                                <span>允许修改工作区文件</span>
                                                <Switch
                                                  checked={isWritableMemberRole(m.role)}
                                                  disabled={isLead}
                                                  onCheckedChange={(checked) =>
                                                    toggleReusedMemberWritable(m.botId, checked)
                                                  }
                                                />
                                              </label>
                                            )}
                                          </div>
                                          <Field className="gap-1">
                                            <FieldLabel
                                              htmlFor={`bg-ai-reused-focus-${m.botId}`}
                                              className="text-[11px] text-muted-foreground"
                                            >
                                              职能 / 专长
                                            </FieldLabel>
                                            <Input
                                              id={`bg-ai-reused-focus-${m.botId}`}
                                              value={m.focus}
                                              maxLength={300}
                                              onChange={(e) =>
                                                updateReusedMemberFocus(m.botId, e.target.value)
                                              }
                                              placeholder="成员分工与专注方向"
                                              className="h-8 bg-card text-xs"
                                            />
                                          </Field>
                                        </div>
                                      )}
                                    </div>
                                  )
                                })}
                              </div>
                            </section>
                          )}

                          {/* Layer 3: 待新建成员区 */}
                          {renderNewBotsSection(true)}

                          {totalMemberCount === 0 && (
                            <div className="rounded-lg bg-muted/45 px-2.5 py-2 text-[11.5px] text-muted-foreground">
                              至少保留 1 位成员后才能创建群
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {!isAiCreateFlow && (
                  <>

                {/* Section 1: 群成员方阵 + '+' 逐个添加 + 单成员编辑卡 */}
                <section className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="px-1 text-xs font-medium text-muted-foreground">群成员</span>
                      <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground tabular-nums">
                        {totalMemberCount}
                      </span>
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      点击成员设置分工与权限
                    </span>
                  </div>

                  {removedUndo && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/70 px-2.5 py-1.5 text-xs">
                      <span className="truncate text-muted-foreground">
                        已移出 <strong className="font-medium text-foreground">{removedUndo.botName}</strong>
                      </span>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        className="h-6 shrink-0 px-2 text-xs font-medium text-primary"
                        onClick={handleUndoRemove}
                      >
                        撤销
                      </Button>
                    </div>
                  )}

                  <div className="flex flex-col gap-3 rounded-xl tonal-surface p-3">
                    <div className="grid grid-cols-4 gap-x-1.5 gap-y-2.5">
                      {draft.members.map((m) => {
                        const bot = botsById.get(m.botId)
                        const selected = selectedBotId === m.botId
                        const justAdded = recentlyAddedBotId === m.botId
                        const displayName = bot?.name || m.botId
                        return (
                          <button
                            key={m.botId}
                            ref={(el) => {
                              if (el) {
                                memberTileRefs.current.set(m.botId, el)
                              } else {
                                memberTileRefs.current.delete(m.botId)
                              }
                            }}
                            type="button"
                            onClick={() => {
                              setSelectedBotId((prev) => (prev === m.botId ? null : m.botId))
                              setAddPopoverOpen(false)
                            }}
                            className={cn(
                              "group flex flex-col items-center gap-1 rounded-lg px-1 py-1.5 transition-colors",
                              selected ? "bg-accent" : "hover:bg-accent/65"
                            )}
                            title={displayName}
                          >
                            <div className="relative">
                              <BotAvatar
                                avatar={bot?.avatar}
                                seed={m.botId}
                                size="lg"
                                preferStatic
                                className={cn(
                                  "size-[42px] rounded-xl transition-all duration-200",
                                  selected &&
                                    "ring-2 ring-foreground ring-offset-2 ring-offset-card",
                                  !selected &&
                                    justAdded &&
                                    "ring-2 ring-primary ring-offset-2 ring-offset-card"
                                )}
                              />
                              {m.role === "lead" && (
                                <span className="absolute -top-1 -right-1 inline-flex h-4.5 min-w-4 items-center justify-center rounded-[5px] border-[1.5px] border-card bg-foreground px-1 text-[11px] font-semibold leading-none text-background">
                                  负责人
                                </span>
                              )}
                            </div>
                            <span className="w-full truncate text-center text-[11.5px] font-medium leading-tight text-foreground">
                              {displayName}
                            </span>
                            {m.role === "lead" ? (
                              <span className="text-[10px] leading-none text-muted-foreground">
                                默认统筹
                              </span>
                            ) : draft.workspacePath.trim() && isWritableMemberRole(m.role) ? (
                              <span className="text-[10px] leading-none text-muted-foreground">
                                可改文件
                              </span>
                            ) : null}
                          </button>
                        )
                      })}

                      {/* 末尾 '+' 格 */}
                      {allBots.length === 0 || remainingBots.length === 0 ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <span className="flex flex-col items-center gap-1 rounded-lg px-1 py-1.5 opacity-55">
                                <span className="flex size-[42px] items-center justify-center rounded-xl bg-muted text-muted-foreground">
                                  <PlusIcon className="size-4" />
                                </span>
                                <span className="text-[11px] font-medium text-muted-foreground">
                                  {allBots.length === 0 ? "无可用" : "已满"}
                                </span>
                              </span>
                            }
                          />
                          <TooltipContent side="top">
                            {allBots.length === 0
                              ? "暂无可用智能体，请先创建智能体"
                              : "已添加全部可用智能体"}
                          </TooltipContent>
                        </Tooltip>
                      ) : (
                        <Popover
                          open={addPopoverOpen}
                          onOpenChange={(nextOpen) => {
                            setAddPopoverOpen(nextOpen)
                            if (nextOpen) {
                              setCandidateQuery("")
                              setCandidateTagFilter("")
                              setHighlightedIdx(0)
                            }
                          }}
                        >
                          <PopoverTrigger
                            render={
                              <button
                                type="button"
                                className={cn(
                                  "group flex flex-col items-center gap-1 rounded-lg px-1 py-1.5 transition-colors hover:bg-accent/70",
                                  addPopoverOpen && "bg-accent"
                                )}
                                title="添加群成员"
                              />
                            }
                          >
                            <span
                              className={cn(
                                "flex size-[42px] items-center justify-center rounded-xl bg-muted text-muted-foreground transition-colors group-hover:bg-secondary group-hover:text-foreground",
                                addPopoverOpen &&
                                  "bg-accent text-foreground"
                              )}
                            >
                              <PlusIcon className="size-4.5" />
                            </span>
                            <span
                              className={cn(
                                "text-[11px] font-medium text-muted-foreground group-hover:text-foreground",
                                addPopoverOpen && "text-foreground"
                              )}
                            >
                              添加
                            </span>
                          </PopoverTrigger>
                          <PopoverContent
                            side="bottom"
                            align="end"
                            sideOffset={8}
                            className="w-[300px] gap-0 overflow-hidden rounded-xl p-0 shadow-lg"
                          >
                            <div className="flex items-center gap-2 border-b border-border px-2.5 py-2">
                              <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                              <input
                                ref={searchInputRef}
                                type="text"
                                value={candidateQuery}
                                onChange={(e) => {
                                  setCandidateQuery(e.target.value)
                                  setHighlightedIdx(0)
                                }}
                                onKeyDown={handleCandidateKeyDown}
                                placeholder="搜索未入群智能体（名称、ID 或模型）…"
                                className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
                                autoComplete="off"
                              />
                              {candidateQuery && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCandidateQuery("")
                                    searchInputRef.current?.focus()
                                  }}
                                  className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                                  aria-label="清空搜索"
                                >
                                  <XIcon className="size-3" />
                                </button>
                              )}
                            </div>

                            {showCandidateTagBar && (
                              <div className="flex flex-wrap gap-1 border-b border-border/70 px-2.5 py-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCandidateTagFilter("")
                                    setHighlightedIdx(0)
                                  }}
                                  className={cn(
                                    "rounded-full px-2 py-0.5 text-[11px] transition-colors",
                                    !candidateTagFilter
                                      ? "bg-primary text-primary-foreground font-medium"
                                      : "bg-muted/60 text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  全部
                                </button>
                                {candidateTagPool.map((item) => {
                                  const activeTag =
                                    candidateTagFilter.toLowerCase() === item.tag.toLowerCase()
                                  return (
                                    <button
                                      key={item.tag.toLowerCase()}
                                      type="button"
                                      onClick={() => {
                                        setCandidateTagFilter((prev) =>
                                          prev.toLowerCase() === item.tag.toLowerCase()
                                            ? ""
                                            : item.tag
                                        )
                                        setHighlightedIdx(0)
                                      }}
                                      className={cn(
                                        "rounded-full px-2 py-0.5 text-[11px] transition-colors",
                                        activeTag
                                          ? "bg-primary text-primary-foreground font-medium"
                                          : "bg-muted/60 text-muted-foreground hover:text-foreground"
                                      )}
                                    >
                                      <span data-i18n-ignore="true">{item.tag}</span>
                                    </button>
                                  )
                                })}
                              </div>
                            )}

                            <div className="max-h-[240px] overflow-y-auto p-1.5">
                              {remainingBots.length === 0 ? (
                                <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                                  所有可用智能体均已加入本群
                                </div>
                              ) : filteredCandidates.length === 0 ? (
                                <div className="flex flex-col items-center gap-2 px-3 py-5 text-center">
                                  <p className="text-xs text-muted-foreground">
                                    未找到匹配“{candidateQuery}”的未入群智能体
                                  </p>
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="secondary"
                                    onClick={() => {
                                      setCandidateQuery("")
                                      searchInputRef.current?.focus()
                                    }}
                                  >
                                    清空关键词
                                  </Button>
                                </div>
                              ) : (
                                <div className="flex flex-col gap-0.5">
                                  {filteredCandidates.map((bot, idx) => {
                                    const highlighted = idx === highlightedIdx
                                    const subText = [bot.model || bot.provider, bot.description]
                                      .filter(Boolean)
                                      .join(" · ")
                                    return (
                                      <div
                                        key={bot.id}
                                        onMouseEnter={() => setHighlightedIdx(idx)}
                                        className={cn(
                                          "flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition-colors",
                                          highlighted ? "bg-accent" : "hover:bg-accent/70"
                                        )}
                                      >
                                        <button
                                          type="button"
                                          onClick={() => handleAddMember(bot)}
                                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                        >
                                          <BotAvatar
                                            avatar={bot.avatar}
                                            seed={bot.id}
                                            size="sm"
                                            preferStatic
                                            className="size-7.5 shrink-0 rounded-lg"
                                          />
                                          <div className="min-w-0 flex-1">
                                            <div className="truncate text-xs font-medium text-foreground">
                                              {bot.name}
                                            </div>
                                            {subText && (
                                              <div className="truncate text-[11px] text-muted-foreground">
                                                {subText}
                                              </div>
                                            )}
                                          </div>
                                        </button>
                                        <Button
                                          type="button"
                                          size="xs"
                                          variant="secondary"
                                          className="h-6 shrink-0 px-2 text-[11px]"
                                          onClick={() => handleAddMember(bot)}
                                        >
                                          + 加入
                                        </Button>
                                      </div>
                                    )
                                  })}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center justify-between border-t border-border bg-muted/45 px-3 py-1.5 text-[11px] text-muted-foreground">
                              <span>
                                {remainingBots.length > 0
                                  ? `剩余 ${remainingBots.length} 位可添加`
                                  : "已全部加入"}
                              </span>
                              <button
                                type="button"
                                onClick={() => setAddPopoverOpen(false)}
                                className="font-semibold text-foreground hover:underline"
                              >
                                完成
                              </button>
                            </div>
                          </PopoverContent>
                        </Popover>
                      )}
                    </div>

                    {draft.members.length === 0 && (
                      <p className="pt-0.5 text-center text-[11.5px] text-muted-foreground">
                        点击上方「+ 添加」逐个选入群成员（至少 1 位）
                      </p>
                    )}

                    {/* 单成员内联编辑卡 */}
                    {selectedMember && (
                      <div className="flex flex-col gap-2.5 rounded-lg bg-muted p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <BotAvatar
                              avatar={selectedBot?.avatar}
                              seed={selectedMember.botId}
                              size="sm"
                              preferStatic
                              className="size-7 shrink-0 rounded-lg"
                            />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-foreground">
                                {selectedBot?.name || selectedMember.botId}
                              </div>
                              {(selectedBot?.model || selectedBot?.provider) && (
                                <div className="truncate font-mono text-[11px] text-muted-foreground">
                                  {selectedBot?.model || selectedBot?.provider}
                                </div>
                              )}
                            </div>
                          </div>

                          {draft.members.length + includedNewBots.length <= 1 ? (
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <span className="inline-flex">
                                    <Button
                                      type="button"
                                      size="xs"
                                      variant="ghost"
                                      disabled
                                      className="h-6 gap-1 px-2 text-[11px] text-destructive"
                                    >
                                      <Trash2Icon className="size-3" />
                                      移出
                                    </Button>
                                  </span>
                                }
                              />
                              <TooltipContent side="top">群聊至少需保留 1 位成员</TooltipContent>
                            </Tooltip>
                          ) : (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              onClick={() => handleRemoveMember(selectedMember.botId)}
                              className="h-6 gap-1 px-2 text-[11px] text-destructive hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive-foreground)]"
                            >
                              <Trash2Icon className="size-3" />
                              移出
                            </Button>
                          )}
                        </div>

                        <div className="flex flex-col gap-2 rounded-lg bg-card px-3 py-2.5">
                          <label
                            htmlFor={`bg-ed-lead-${selectedMember.botId}`}
                            className={cn(
                              "flex items-center justify-between gap-3",
                              selectedMember.role === "lead" ? "cursor-default" : "cursor-pointer"
                            )}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium text-foreground">设为群负责人</div>
                              <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                                {selectedMember.role === "lead"
                                  ? draft.members.length > 1
                                    ? "当前唯一负责人（只读把关），可在其他成员中开启以移交"
                                    : "当前唯一负责人，未 @ 成员时由其默认统筹与汇总收口"
                                  : draft.workspacePath.trim()
                                    ? "开启后接管默认统筹与收口，并自动关闭直接改文件权限"
                                    : "开启后接管未 @ 消息的默认统筹与汇总收口"}
                              </p>
                            </div>
                            <Switch
                              id={`bg-ed-lead-${selectedMember.botId}`}
                              checked={selectedMember.role === "lead"}
                              disabled={selectedMember.role === "lead"}
                              onCheckedChange={(checked) => {
                                if (!checked) return
                                onDraftChange((prev) => ({
                                  ...prev,
                                  members: prev.members.map((m) => {
                                    if (m.botId === selectedMember.botId) {
                                      const writableKeep =
                                        m.role === "ops"
                                          ? "ops"
                                          : m.role === "dev"
                                            ? "dev"
                                            : m.preservedWritableRole
                                      return {
                                        ...m,
                                        role: "lead",
                                        ...(writableKeep
                                          ? { preservedWritableRole: writableKeep }
                                          : {}),
                                      }
                                    }
                                    if (m.role === "lead") {
                                      return { ...m, role: "specialist" }
                                    }
                                    return m
                                  }),
                                  pendingNewBots: prev.pendingNewBots?.map((b) =>
                                    b.role === "lead" ? { ...b, role: "specialist" } : b
                                  ),
                                }))
                              }}
                            />
                          </label>

                          {draft.workspacePath.trim() && (
                            <label
                              htmlFor={`bg-ed-write-${selectedMember.botId}`}
                              className={cn(
                                "flex items-center justify-between gap-3 border-t border-border/60 pt-2",
                                selectedMember.role === "lead"
                                  ? "cursor-not-allowed opacity-75"
                                  : "cursor-pointer"
                              )}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-medium text-foreground">
                                  允许修改工作区文件
                                </div>
                                <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                                  {selectedMember.role === "lead"
                                    ? "群负责人默认只读把关；如需改代码，请先将负责人移交他人"
                                    : isWritableMemberRole(selectedMember.role)
                                      ? "允许修改绑定项目目录或隔离 worktree 中的代码文件"
                                      : "仅参与讨论、评审与产出建议，禁止改动工作区代码"}
                                </p>
                              </div>
                              <Switch
                                id={`bg-ed-write-${selectedMember.botId}`}
                                checked={isWritableMemberRole(selectedMember.role)}
                                disabled={selectedMember.role === "lead"}
                                onCheckedChange={(checked) => {
                                  if (selectedMember.role === "lead") return
                                  onDraftChange((prev) => ({
                                    ...prev,
                                    members: prev.members.map((m) => {
                                      if (m.botId !== selectedMember.botId) return m
                                      if (checked) {
                                        const restored =
                                          m.role === "ops" || m.preservedWritableRole === "ops"
                                            ? "ops"
                                            : "dev"
                                        return {
                                          ...m,
                                          role: restored,
                                          preservedWritableRole: restored,
                                        }
                                      }
                                      const prevWritable =
                                        m.role === "ops"
                                          ? "ops"
                                          : m.role === "dev"
                                            ? "dev"
                                            : m.preservedWritableRole
                                      return {
                                        ...m,
                                        role: "specialist",
                                        ...(prevWritable
                                          ? { preservedWritableRole: prevWritable }
                                          : {}),
                                      }
                                    }),
                                  }))
                                }}
                              />
                            </label>
                          )}
                        </div>

                        <div className="flex flex-col gap-1">
                          <div className="flex items-center justify-between">
                            <label
                              htmlFor={`bg-ed-focus-${selectedMember.botId}`}
                              className="text-[11px] font-medium text-muted-foreground"
                            >
                              职能 / 专长
                            </label>
                            <span className="text-[10px] text-muted-foreground tabular-nums">
                              {selectedMember.focus.length}/300
                            </span>
                          </div>
                          <Input
                            id={`bg-ed-focus-${selectedMember.botId}`}
                            value={selectedMember.focus}
                            onChange={(e) => {
                              const nextFocus = e.target.value
                              onDraftChange((prev) => ({
                                ...prev,
                                members: prev.members.map((m) =>
                                  m.botId === selectedMember.botId ? { ...m, focus: nextFocus } : m
                                ),
                              }))
                            }}
                            maxLength={300}
                            placeholder="例如：前端交互、API 设计与质量审查"
                            className="h-8 bg-background text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {renderNewBotsSection(false)}
                </section>

                {/* Section 2: 基础信息 */}
                <section className="flex flex-col gap-3">
                  <div className="px-1 text-xs font-medium text-muted-foreground">基础信息</div>
                  <div className="tonal-surface flex flex-col gap-3 rounded-xl p-4">
                  <Field className="gap-1.5">
                    <FieldLabel htmlFor="bg-ed-name" className="text-xs text-muted-foreground">
                      群名称
                    </FieldLabel>
                    <Input
                      id="bg-ed-name"
                      value={draft.name}
                      onChange={(e) =>
                        onDraftChange((prev) => ({ ...prev, name: e.target.value }))
                      }
                      placeholder="例如：核心研发协作群"
                      required
                      className="h-8.5 bg-card text-xs"
                    />
                  </Field>
                  <Field className="gap-1.5">
                    <FieldLabel htmlFor="bg-ed-desc" className="text-xs text-muted-foreground">
                      群简介（可选）
                    </FieldLabel>
                    <Input
                      id="bg-ed-desc"
                      value={draft.description}
                      onChange={(e) =>
                        onDraftChange((prev) => ({ ...prev, description: e.target.value }))
                      }
                      placeholder="简要说明这个群负责的业务或协作目标"
                      className="h-8.5 bg-card text-xs"
                    />
                  </Field>
                  </div>
                </section>

                {/* Section 3: 工作区与代码隔离 */}
                <section className="flex flex-col gap-3">
                  <div className="px-1 text-xs font-medium text-muted-foreground">工作区与代码隔离</div>
                  <div className="tonal-surface flex flex-col gap-3 rounded-xl p-4">
                  <Field className="gap-1.5">
                    <FieldLabel htmlFor="bg-ed-ws" className="text-xs text-muted-foreground">
                      绑定项目目录（可选）
                    </FieldLabel>
                    <WorkspacePathField
                      key={`${mode}:${activeGroup?.id ?? "new"}`}
                      inputId="bg-ed-ws"
                      value={draft.workspacePath}
                      onChange={(next) =>
                        onDraftChange((prev) => ({ ...prev, workspacePath: next }))
                      }
                      recentWorkspaces={recentWorkspaces}
                      placeholder="留空为咨询/分析群（独立交付目录）"
                    />
                  </Field>
                  {draft.workspacePath.trim() && (
                    <Field className="gap-1.5">
                      <FieldLabel className="text-xs text-muted-foreground">代码隔离策略</FieldLabel>
                      <ToggleGroup
                        variant="default"
                        size="sm"
                        spacing={0}
                        aria-label="代码隔离策略"
                        className="grid w-full grid-cols-2"
                        value={[draft.worktreeMode]}
                        onValueChange={(nextValues) => {
                          const next = nextValues[0]
                          if (next === "isolated" || next === "direct") {
                            onDraftChange((prev) => ({ ...prev, worktreeMode: next }))
                          }
                        }}
                      >
                        <ToggleGroupItem
                          value="isolated"
                          className="h-8 whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
                        >
                          隔离 Git worktree
                        </ToggleGroupItem>
                        <ToggleGroupItem
                          value="direct"
                          className="h-8 whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
                        >
                          直接修改主目录
                        </ToggleGroupItem>
                      </ToggleGroup>
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        {draft.worktreeMode === "isolated"
                          ? "同群成员共享 1 个独立 Git worktree 分支，改动互通且绝不污染主工作区。"
                          : "群成员直接操作绑定的项目目录，适合临时快速排查但可能影响主工作区。"}
                      </p>
                    </Field>
                  )}
                  </div>
                </section>

                {/* Section 4: 协作与智能路由（可折叠） */}
                <Accordion className="tonal-surface rounded-xl px-4" value={collabExpanded ? ["rules"] : []} onValueChange={(value) => setCollabExpanded(value.length > 0)}>
                  <AccordionItem value="rules">
                    <AccordionTrigger className="py-3">协作与智能路由</AccordionTrigger>
                    <AccordionContent className="flex flex-col gap-3.5 pb-4">
                      <div className="flex flex-col gap-2.5">

                        <label
                          htmlFor="bg-ed-autonomous"
                          className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium"
                        >
                          <span>允许成员按职能自主找人协作</span>
                          <Switch
                            id="bg-ed-autonomous"
                            checked={draft.autonomousEnabled}
                            onCheckedChange={(checked) =>
                              onDraftChange((prev) => ({ ...prev, autonomousEnabled: checked }))
                            }
                          />
                        </label>
                        <div className="flex items-center justify-between border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
                          <label htmlFor="bg-ed-max-hops">单轮接力上限</label>
                          <Input
                            id="bg-ed-max-hops"
                            type="number"
                            min={1}
                            max={30}
                            value={draft.maxAutonomousHops}
                            onChange={(e) =>
                              onDraftChange((prev) => ({
                                ...prev,
                                maxAutonomousHops: e.target.value,
                              }))
                            }
                            className="h-7 w-16 px-2 text-center text-xs tabular-nums"
                          />
                        </div>
                        <div className="flex items-center justify-between border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
                          <label htmlFor="bg-ed-max-pingpong">同对成员往复上限（轮）</label>
                          <Input
                            id="bg-ed-max-pingpong"
                            type="number"
                            min={1}
                            max={20}
                            value={draft.maxPingPongRounds}
                            onChange={(e) =>
                              onDraftChange((prev) => ({
                                ...prev,
                                maxPingPongRounds: e.target.value,
                              }))
                            }
                            className="h-7 w-16 px-2 text-center text-xs tabular-nums"
                          />
                        </div>
                      </div>

                      <Field className="gap-1.5">
                        <FieldLabel className="text-xs text-muted-foreground">
                          智能认领轻量模型（可选覆盖）
                        </FieldLabel>
                        <div className="flex flex-wrap items-center gap-2">
                          <ModelPickerPopover
                            catalog={modelCatalog}
                            value={draft.autoRoute}
                            onChange={(next) =>
                              onDraftChange((prev) => ({ ...prev, autoRoute: next }))
                            }
                            placeholder="跟随系统设置（默认）"
                            showRuntimeControls
                            triggerVariant="outline"
                            triggerClassName="border-transparent bg-muted dark:border-transparent dark:bg-muted"
                          />
                          {Boolean(draft.autoRoute.providerConfigId || draft.autoRoute.model) && (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              onClick={() =>
                                onDraftChange((prev) => ({
                                  ...prev,
                                  autoRoute: { provider: "", providerConfigId: "", model: "" },
                                }))
                              }
                            >
                              恢复跟随系统
                            </Button>
                          )}
                        </div>
                        <p className="text-[11px] leading-relaxed text-muted-foreground">
                          {(() => {
                            const gid = globalGroupSettings?.autoRouteProviderConfigId
                            if (!gid) return "当前系统默认：未配置（未 @ 成员时默认由群负责人接手）"
                            const p =
                              modelCatalog.find((item) => item.providerConfigId === gid) ||
                              routeProviders.find((item) => item.id === gid)
                            const pName =
                              (p && "label" in p ? p.label : p?.displayName) || gid
                            const m = globalGroupSettings?.autoRouteModel || p?.defaultModel
                            return `当前系统默认：${[pName, m].filter(Boolean).join(" · ")}`
                          })()}
                        </p>
                      </Field>

                      <Field className="gap-1.5">
                        <FieldLabel
                          htmlFor="bg-ed-guidelines"
                          className="text-xs text-muted-foreground"
                        >
                          团队协作约定（可选）
                        </FieldLabel>
                        <Textarea
                          id="bg-ed-guidelines"
                          rows={3}
                          maxLength={6000}
                          value={draft.guidelines}
                          onChange={(e) =>
                            onDraftChange((prev) => ({ ...prev, guidelines: e.target.value }))
                          }
                          placeholder="可选：用自然语言说明协作偏好，例如「改完代码先跑单测再确认；涉及重要变更先询问我」"
                          className="min-h-16 bg-card text-xs"
                        />
                      </Field>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>

                {/* Section 5: 会话与风险操作（仅编辑模式显示；就地内联二次确认） */}
                {mode === "edit" && activeGroup && (
                  <>

                    <section className="flex flex-col gap-2.5">
                      <div className="px-1 text-xs font-medium text-muted-foreground">会话与风险操作</div>
                      <ItemGroup className="tonal-surface gap-0 rounded-xl px-3">
                        {/* 开启新话题 */}
                        <div role="listitem"
                          className={cn(
                            "overflow-hidden rounded-lg transition-colors",
                            inlineConfirm === "topic"
                              ? "bg-[var(--warning-soft)]"
                              : "bg-card"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2.5 px-3 py-2.5">
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--warning-foreground)]">
                                <MessageSquarePlusIcon className="size-3.5" />
                                开启新话题
                              </span>
                              <span className="text-[11px] text-muted-foreground">
                                重置成员上下文并切入全新任务
                              </span>
                            </div>
                            <Button
                              type="button"
                              size="xs"
                              variant="secondary"
                              disabled={resettingContext}
                              onClick={() =>
                                setInlineConfirm((prev) => (prev === "topic" ? null : "topic"))
                              }
                              className="h-7 shrink-0 bg-[var(--warning-soft)] px-2.5 text-[11px] font-medium text-[var(--warning-foreground)] hover:bg-[var(--warning-soft)]/80"
                            >
                              新话题
                            </Button>
                          </div>

                          {inlineConfirm === "topic" && (
                            <div className="flex flex-col gap-2.5 px-3 pb-3">
                              <ul className="flex flex-col gap-1 rounded-lg bg-card px-2.5 py-2 text-[11.5px] text-foreground">
                                <li className="flex items-start gap-2">
                                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[var(--warning)]" />
                                  <span>清空本群所有成员的当前会话上下文</span>
                                </li>
                                <li className="flex items-start gap-2">
                                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[var(--warning)]" />
                                  <span>完整保留群内历史聊天记录</span>
                                </li>
                                <li className="flex items-start gap-2">
                                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[var(--warning)]" />
                                  <span>若本群启用了隔离 Git worktree，将同步至主仓最新提交</span>
                                </li>
                              </ul>

                              {liveActivities.length > 0 && (
                                <div className="flex items-start gap-2 rounded-lg bg-card px-2.5 py-2 text-[11px] font-medium text-[var(--warning-foreground)]">
                                  <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                                  <span>
                                    当前有 {liveActivities.length}{" "}
                                    位成员正在处理任务，此时开启新话题可能打断正在进行的协作上下文
                                  </span>
                                </div>
                              )}

                              <div className="flex items-center justify-end gap-1.5">
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="secondary"
                                  disabled={resettingContext}
                                  onClick={() => setInlineConfirm(null)}
                                  className="h-7 bg-card px-2.5 text-[11px]"
                                >
                                  取消
                                </Button>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="default"
                                  disabled={resettingContext}
                                  onClick={async () => {
                                    const ok = await onResetContext()
                                    if (ok) setInlineConfirm(null)
                                  }}
                                  className="h-7 px-3 text-[11px] font-semibold"
                                >
                                  {resettingContext && <Spinner data-icon="inline-start" />}
                                  {liveActivities.length > 0 ? "仍要开启新话题" : "确认开启新话题"}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                        <ItemSeparator className="my-0 bg-border/45" />
                        {/* 删除群 */}
                        <div role="listitem"
                          className={cn(
                            "overflow-hidden rounded-lg transition-colors",
                            inlineConfirm === "delete"
                              ? "bg-[var(--destructive-soft)]"
                              : "bg-card"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2.5 px-3 py-2.5">
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--destructive-foreground)]">
                                <Trash2Icon className="size-3.5" />
                                删除该群
                              </span>
                              <span className="text-[11px] text-muted-foreground">
                                移除群配置与会话记录，不可恢复
                              </span>
                            </div>
                            <Button
                              type="button"
                              size="xs"
                              variant="secondary"
                              disabled={deletingGroup}
                              onClick={() =>
                                setInlineConfirm((prev) => (prev === "delete" ? null : "delete"))
                              }
                              className="h-7 shrink-0 bg-[var(--destructive-soft)] px-2.5 text-[11px] font-medium text-[var(--destructive-foreground)] hover:bg-[var(--destructive-soft)]/80"
                            >
                              删除群
                            </Button>
                          </div>

                          {inlineConfirm === "delete" && (
                            <div className="flex flex-col gap-2.5 px-3 pb-3">
                              <ul className="flex flex-col gap-1 rounded-lg bg-card px-2.5 py-2 text-[11.5px] text-foreground">
                                <li className="flex items-start gap-2">
                                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[var(--destructive)]" />
                                  <span>
                                    永久删除「{activeGroup.name}」及其聊天记录，此操作不可撤销
                                  </span>
                                </li>
                                <li className="flex items-start gap-2">
                                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[var(--destructive)]" />
                                  <span>不会删除已绑定的主仓库代码文件</span>
                                </li>
                              </ul>
                              <div className="flex items-center justify-end gap-1.5">
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="secondary"
                                  disabled={deletingGroup}
                                  onClick={() => setInlineConfirm(null)}
                                  className="h-7 bg-card px-2.5 text-[11px]"
                                >
                                  取消
                                </Button>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="destructive"
                                  disabled={deletingGroup}
                                  onClick={onDeleteGroup}
                                  className="h-7 px-3 text-[11px] font-semibold"
                                >
                                  {deletingGroup && <Spinner data-icon="inline-start" />}
                                  确认永久删除
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      </ItemGroup>
                    </section>
                  </>
                )}
                  </>
                )}
              </div>
            </div>

            {commitErrorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2 border-t bg-[var(--destructive-soft)] px-4 py-2.5 text-xs text-[var(--destructive-foreground)]"
              >
                <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                <span className="leading-snug">{commitErrorMessage}</span>
              </div>
            )}

            {saveTemplateDirtyPrompt && isDirty && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-[var(--warning-soft)] px-4 py-2.5 text-xs text-[var(--warning-foreground)]">
                <span>请先保存当前修改，再存为专家团队</span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={savingGroup}
                    onClick={() => setSaveTemplateDirtyPrompt(false)}
                  >
                    取消
                  </Button>
                  {onSaveAndExportBlueprint && (
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      disabled={savingGroup}
                      className="bg-card text-foreground"
                      onClick={() => {
                        void onSaveAndExportBlueprint().then((ok) => {
                          if (ok) setSaveTemplateDirtyPrompt(false)
                        })
                      }}
                    >
                      {savingGroup ? <Spinner /> : null}
                      保存并继续
                    </Button>
                  )}
                </div>
              </div>
            )}

            {/* 未保存改动拦截条（切群 / 关闭 / 互斥面板切换） */}
            {discardInfo && (
              <RightSideDrawerDiscardBanner
                title={discardInfo.title}
                confirmLabel={discardInfo.confirmLabel}
                continueBtnRef={continueEditBtnRef}
                onCancel={onCancelDiscardPrompt}
                onConfirm={onConfirmDiscardPrompt}
              />
            )}

            {/* Sticky Footer */}
            <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 bg-background/95 px-4 py-3">
              {isAiCreateFlow && !aiHasGenerated ? (
                <>
                  <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-[11.5px] text-muted-foreground">
                    {aiGenerating ? (
                      <>
                        <Spinner className="size-3 shrink-0" />
                        <span className="truncate">生成编队中…</span>
                      </>
                    ) : noEnabledAiProvider ? (
                      <span className="truncate">无可用模型</span>
                    ) : (draft.aiPrompt || "").trim() ? (
                      <span className="truncate">⌘↵ 生成编队</span>
                    ) : (
                      <span className="truncate">输入需求生成编队</span>
                    )}
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    {aiGenerating ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={handleCancelAiGeneration}
                      >
                        取消生成
                      </Button>
                    ) : (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={savingGroup}
                          onClick={handleShellRequestClose}
                        >
                          取消
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={!canGenerateAiGroup}
                          onClick={() => void handleGenerateAiGroup()}
                        >
                          <SparklesIcon data-icon="inline-start" />
                          生成编队方案
                        </Button>
                      </>
                    )}
                  </div>
                </>
              ) : isAiCreateFlow && aiHasGenerated ? (
                <>
                  <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-[11.5px] text-muted-foreground">
                    {aiGenerating ? (
                      <>
                        <Spinner className="size-3 shrink-0" />
                        <span className="truncate">重新生成中…</span>
                      </>
                    ) : savingGroup ? (
                      <>
                        <Spinner className="size-3 shrink-0" />
                        <span className="truncate">正在创建…</span>
                      </>
                    ) : (
                      <span className="truncate">{aiPreviewFooterStatusText}</span>
                    )}
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    {aiGenerating ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={handleCancelAiGeneration}
                      >
                        取消生成
                      </Button>
                    ) : savingGroup ? (
                      <Button type="button" size="sm" disabled>
                        <Spinner data-icon="inline-start" />
                        创建中…
                      </Button>
                    ) : (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setCreateMode("manual")}
                        >
                          转手动编辑
                        </Button>
                        <Button type="submit" size="sm" disabled={!canSubmit}>
                          创建群
                        </Button>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <span className="truncate text-[11.5px] text-muted-foreground">
                    {footerStatusText}
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    {mode === "edit" && isDirty ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={savingGroup}
                        onClick={onDiscardEdits}
                      >
                        放弃更改
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={savingGroup}
                        onClick={handleShellRequestClose}
                      >
                        {mode === "create" ? "取消" : "收起"}
                      </Button>
                    )}
                    <Button type="submit" size="sm" disabled={!canSubmit}>
                      {savingGroup && <Spinner data-icon="inline-start" />}
                      {mode === "create" ? "创建群" : "保存更改"}
                    </Button>
                  </div>
                </>
              )}
            </footer>
          </form>
      </ConsoleErrorBoundary>
    </RightSideDrawerShell>
  )
}
