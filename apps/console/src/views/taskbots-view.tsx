import { ConsoleErrorBoundary } from "@/components/console-error-boundary"
import { hasRunningAutomation, taskBotSubtitle } from "@/lib/taskbot-subtitle"
import { DispatchPolicyEditor, policyDraft } from "@/components/taskbot-dispatch-policy"
import {
  CopyMessageAction,
  EditMessageContext,
  useMessageReedit,
  EditMessageAction,
} from "@/components/message-reedit"
import { MetaText, StatusDot } from "@/components/ui/tag-meta"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import {
  isBotPinned,
  resolveTaskBotPrivateChatAt,
  sortPinnedBots,
  splitSidebarBots,
  type BotPin,
} from "@/lib/taskbot-pin"
import { GroupCallbackReceipt } from "@/components/group-callback-receipt"
import * as React from "react"
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  BookmarkPlusIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  DownloadIcon,
  EyeIcon,
  FolderGit2Icon,
  FolderOpenIcon,
  LayersIcon,
  ListIcon,
  PaperclipIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  EllipsisIcon,
  PlusIcon,
  RotateCcwIcon,
  RefreshCwIcon,
  SaveIcon,
  SearchIcon,
  SendIcon,
  SquareIcon,
  StoreIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { BotMessageAttachments } from "@/components/bot-message-attachments"
import { ComposerUrlStrip } from "@/components/composer-url-strip"
import {
  extractClipboardFiles,
  PendingAttachmentsStrip,
  shouldPreventDefaultOnFilePaste,
} from "@/components/pending-attachments-strip"
import { TraceLiveStepRow } from "@/components/trace-step-utils"
import { TaskBotProcessView } from "@/components/taskbot-process"
import { ChatApprovalBar, type ChatApprovalItem } from "@/components/chat-approval-bar"
import { MessagePlanArchiveBar, TaskBotLivePlanDock } from "@/components/plan-display"
import { useTaskBotChatWindow } from "@/hooks/use-taskbot-chat-window"
import {
  applyFolderPathsToTextarea,
  resolveDropPayload,
} from "@/lib/desktop-folder-drop"
import {
  FileContextMenu,
  type FileOpenActionRequest,
} from "@/components/file-viewer/file-context-menu"
import { PluginFileViewerDialog } from "@/components/file-viewer/plugin-file-viewer-dialog"
import type { ViewerSurfaceMode } from "@/components/file-viewer/plugin-file-viewer-surface"
import {
  TaskBotFilesSheet,
  triggerTaskBotFileDownload,
  type TaskBotSelectedFileTarget,
} from "@/components/botgroup-files-sheet"
import { type FileViewerSource } from "@/lib/file-content-source"
import {
  matchFileViewers,
  resolvePreferredViewer,
  usePluginFileViewers,
} from "@/lib/file-viewer-registry"
import {
  TargetSchedulesListSection,
  TargetScheduleStatusStrip,
} from "@/components/target-schedules-panel"
import { TaskBotAvatarStatesEditor } from "@/components/taskbot-avatar-states-editor"
import { TaskBotPresetAvatarPicker } from "@/components/taskbot-preset-avatar-picker"
import {
  defaultModelGroupStore,
} from "@/lib/taskbot-model-group-store"
import {
  TaskBotModelGroupsPanel,
  type TaskBotModelGroupPanelActions,
} from "@/components/taskbot-model-groups-panel"
import {
  AVATAR_STATE_META,
  AVATAR_STATE_ORDER,
  TaskBotCompanionCard,
} from "@/components/taskbot-companion-card"
import { SessionInputRequestCard, WorkspacePathField } from "@/components/session-extras"
import { TaskBotHeartbeatPanel } from "@/components/taskbot-heartbeat-panel"
import { TaskBotSkillPills, TaskBotSkillsPanel } from "@/components/taskbot-skills-panel"
import { TaskBotWebhookPanel } from "@/components/taskbot-webhook-panel"
import { canReplayTaskWebhook } from "@/lib/taskbot-webhook-helpers"
import {
  formatDurationShortMinutes,
  formatRelativeActiveTime,
  getLoadLevelMeta,
  TaskBotWorklogPanel,
} from "@/components/taskbot-worklog-panel"
import { MarkdownContent } from "@/components/markdown-content"
import {
  ChatForgetCandidatesCapsule,
  ChatMemoryCaptureCapsule,
  ChatRememberDialog,
  MemoryRecallTraceBar,
} from "@/components/memory-governance/chat-memory-widgets"
import { TaskBotGroupDispatchCards } from "@/components/taskbot-group-dispatch-card"
import {
  createDispatchGroupsLoader,
  TaskBotGroupDispatchPopover,
  type TaskBotGroupDispatchDialogTarget,
  type TaskBotGroupDispatchDraft,
} from "@/components/taskbot-group-dispatch-dialog"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { ComputerUseInlineCard } from "@/components/computer-use-inline-card"
import {
  ComputerUseSidePanel,
  ComputerUseTriggerButton,
} from "@/components/computer-use-session-entry"
import { useComputerUseWorkspace } from "@/hooks/use-computer-use-workspace"
import {
  formatReasoningEffortLabel,
  ModelPickerPopover,
  useModelCatalogState,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import { taskBotModelConfigEqual } from "@/lib/taskbot-model-config"

function toTaskBotModelPickerValue(bot: {
  provider: string
  providerConfigId?: string | null
  model?: string | null
  reasoningEffort?: string | null
}): ModelPickerValue {
  return {
    provider: bot.provider,
    providerConfigId: bot.providerConfigId || undefined,
    model: bot.model || "",
    reasoningEffort: bot.reasoningEffort || "",
  }
}
import { TaskBotProjectPickerPopover } from "@/components/taskbot-project-picker-popover"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  ConfirmAlertDialog,
} from "@/components/ui/alert-dialog"
import {
  TaskBotCreateDrawer,
  type TaskBotCreateDiscardAction,
  type TaskBotCreateMode,
} from "@/components/taskbot-create-drawer"
import { BlueprintApplyDialog } from "@/components/templates/blueprint-apply-dialog"
import {
  SaveTemplateDialog,
  type SaveTemplateTarget,
} from "@/components/templates/save-template-dialog"
import {
  MissingSkillsNoticeBanner,
  TaskBotEmptyTemplateGuide,
} from "@/components/templates/template-empty-guides"
import {
  notifyTemplatesChanged,
  type BlueprintMissingSkillNotice,
  type TemplatesViewFocusRequest,
} from "@/lib/templates-api"
import type { BotGroup } from "@/lib/gateway-api"
import type { SessionInputRequest } from "@/lib/sessions-api"
import { Badge } from "@/components/ui/badge"
import { Bubble, BubbleContent } from "@/components/ui/bubble"
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem } from "@/components/ui/context-menu"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  TaskBotTagChipsEditor,
  TaskBotTagPopover,
} from "@/components/taskbot-tag-popover"
import {
  TASKBOT_UNGROUPED_KEY,
  collectTaskBotTagPool,
  formatTaskBotTagError,
  groupTaskBotsByPrimaryTag,
  hasAnyTaskBotTags,
  matchesTaskBotSearchQuery,
  matchesTaskBotTagFilter,
  normalizeTaskBotTagsLenient,
  readTaskBotCollapsedGroups,
  readTaskBotSidebarViewMode,
  writeTaskBotCollapsedGroups,
  writeTaskBotSidebarViewMode,
  type TaskBotSidebarViewMode,
} from "@/lib/taskbot-tags"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupTextarea,
} from "@/components/ui/input-group"
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker"
import {
  Message,
  MessageAvatar,
  MessageContent,
  MessageHeader,
} from "@/components/ui/message"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller"
import { ScrollArea } from "@/components/ui/scroll-area"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import { getConsoleDateLocale, useI18n } from "@/lib/i18n"
import {
  buildMessageUsageTitle,
  formatCompactTokenCount,
  normalizeMessageUsage,
} from "@/lib/message-usage"
import {
  buildTaskBotLiveStatsPatch,
  type TaskBotLiveStatsPatch,
} from "@/lib/plugin-pet-state"
import {
  isTaskBotInterruptible,
  isTaskBotQueueFullError,
  resolveTaskBotDeliveryReceipt,
  resolveTaskBotInterruptNotice,
  resolveTaskBotSendRuntime,
  type TaskBotDeliveryReceipt,
} from "@/lib/taskbot-chat-control"
import { cn } from "@/lib/utils"
import {
  GatewayApiError,
  gatewayApi,
  getCachedTaskBotAttachmentBlobUrl,
  isAbortError,
  loadTaskBotAttachmentBlobUrl,
  seedAvatarBlobUrl,
  type BotGroupDispatchTargetSummary,
  type TaskBot,
  type TaskBotAttachment,
  type TaskBotChatProjectOption,
  type TaskBotEffectiveMemoryProject,
  type TaskBotGroupDispatchProposal,
  type TaskBotPresetAvatar,
} from "@/lib/gateway-api"
import { appendSessionPendingFiles } from "@/lib/session-attachment-input"

type TaskBotPermissionMode = "ask" | "auto" | "full"

const TASKBOT_PERMISSION_OPTIONS: Array<{
  value: TaskBotPermissionMode
  label: string
  desc: string
}> = [
  {
    value: "ask",
    label: "每次询问",
    desc: "操作前弹窗向你确认，经同意后再执行。",
  },
  {
    value: "auto",
    label: "自动托管",
    desc: "常规读写与排查自动放行；命中敏感凭据或高危操作会自动暂停等你审批。",
  },
  {
    value: "full",
    label: "完全放行",
    desc: "最大程度自动执行工具与命令，减少中途打断。",
  },
]

function normalizeTaskBotPermissionMode(raw?: string): TaskBotPermissionMode {
  if (raw === "ask" || raw === "full") return raw
  return "auto"
}

type SubTab = "chat" | "worklog" | "automation" | "brain" | "settings"
type BrainFileKey = "identity" | "soul" | "memory" | "heartbeat"
type BrainTabKey = BrainFileKey | "skills"

function formatTime(iso?: string): string {
  if (!iso) return ""
  try {
    return new Date(iso).toLocaleTimeString(getConsoleDateLocale(), { hour: "2-digit", minute: "2-digit" })
  } catch {
    return ""
  }
}

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ""))
    reader.onerror = () => reject(new Error("读取本地文件失败"))
    reader.readAsDataURL(file)
  })
}

async function captureVideoPoster(file: File): Promise<string | undefined> {
  const objectUrl = URL.createObjectURL(file)
  try {
    return await new Promise((resolve) => {
      const video = document.createElement("video")
      let settled = false
      const done = (val?: string) => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        video.pause()
        video.removeAttribute("src")
        video.load()
        resolve(val)
      }
      const timer = window.setTimeout(() => done(undefined), 4000)
      video.muted = true
      video.playsInline = true
      video.preload = "auto"
      video.onerror = () => done(undefined)
      video.onloadeddata = () => {
        try {
          const vw = video.videoWidth
          const vh = video.videoHeight
          if (!vw || !vh) return done(undefined)
          const canvas = document.createElement("canvas")
          canvas.width = 256
          canvas.height = 256
          const ctx = canvas.getContext("2d")
          if (!ctx) return done(undefined)
          const side = Math.min(vw, vh)
          ctx.drawImage(video, (vw - side) / 2, (vh - side) / 2, side, side, 0, 0, 256, 256)
          const webp = canvas.toDataURL("image/webp", 0.82)
          done(webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.84))
        } catch {
          done(undefined)
        }
      }
      video.src = objectUrl
    })
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export function TaskBotsView({
  active = true,
  bots,
  groups = [],
  loadingBots,
  onRefreshBots,
  onRefreshGroups,
  onPatchBotStats,
  onPatchBotTags,
  optimisticPins,
  onTogglePin,
  dirtyRevision = 0,
  dirtyBotRevisions,
  onConsumeDirtyBot,
  onOpenProviders,
  onOpenSkills,
  onOpenTemplatesView,
  onJumpToGroupMessage,
  onOpenNewBotGroup,
  pendingSelectBot,
  onConsumePendingSelectBot,
  workspaceModeRequest,
  onConsumeWorkspaceModeRequest,
}: {
  active?: boolean
  bots: TaskBot[]
  groups?: BotGroup[]
  loadingBots: boolean
  onRefreshBots: (options?: { silent?: boolean }) => Promise<void>
  onRefreshGroups?: (options?: { silent?: boolean }) => Promise<void>
  onPatchBotStats?: (botId: string, patch: TaskBotLiveStatsPatch) => void
  optimisticPins: ReadonlyMap<string, BotPin>
  onTogglePin: (bot: TaskBot) => void
  onPatchBotTags?: (botId: string, tags: string[] | undefined) => void
  dirtyRevision?: number
  dirtyBotRevisions?: Readonly<Record<string, number>>
  onConsumeDirtyBot?: (botId: string) => void
  onOpenProviders?: () => void
  onOpenSkills?: () => void
  onOpenTemplatesView?: (focus?: Omit<TemplatesViewFocusRequest, "nonce">) => void
  onJumpToGroupMessage?: (groupId: string, seq: number) => void
  onOpenNewBotGroup?: (groupId: string, missingSkills: BlueprintMissingSkillNotice[]) => void
  pendingSelectBot?: {
    botId: string
    missingSkills?: string[]
  } | null
  onConsumePendingSelectBot?: () => void
  workspaceModeRequest?: { mode: "bots" | "model-groups"; nonce: number } | null
  onConsumeWorkspaceModeRequest?: () => void
}) {
  const { t, isEnglish } = useI18n()
  const { catalog, loaded: catalogLoaded } = useModelCatalogState()
  const hasEnabledProvider = React.useMemo(
    () => catalog.some((p) => p.enabled),
    [catalog]
  )
  const [mobileShowDetail, setMobileShowDetail] = React.useState(false)
  const [selectedBotId, setSelectedBotId] = React.useState("")
  const [sidebarNowMs, setSidebarNowMs] = React.useState(() => Date.now())
  const [workspaceMode, setWorkspaceMode] = React.useState<"bots" | "model-groups">(() =>
    typeof window !== "undefined" && window.location.hash === "#taskbots/model-groups"
      ? "model-groups"
      : "bots"
  )
  const [applyingGroupFromBot, setApplyingGroupFromBot] = React.useState(false)
  const [modelGroupActions, setModelGroupActions] =
    React.useState<TaskBotModelGroupPanelActions | null>(null)

  React.useEffect(() => {
    if (!workspaceModeRequest) return
    setWorkspaceMode(workspaceModeRequest.mode)
    onConsumeWorkspaceModeRequest?.()
  }, [workspaceModeRequest, onConsumeWorkspaceModeRequest])
  const [subTab, setSubTab] = React.useState<SubTab>("chat")
  const [draft, setDraft] = React.useState("")
  const draftRef = React.useRef(draft)
  React.useLayoutEffect(() => {
    draftRef.current = draft
  }, [draft])
  const getDraftText = React.useCallback(() => draftRef.current, [])
  const [pendingFiles, setPendingFiles] = React.useState<File[]>([])
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const [previewImage, setPreviewImage] = React.useState<{
    url: string
    name: string
    pendingFile?: File
  } | null>(null)
  const [composerDragActive, setComposerDragActive] = React.useState(false)
  const composerTextareaRef = React.useRef<HTMLTextAreaElement | null>(null)
  const [sending, setSending] = React.useState(false)
  const [sendingBotId, setSendingBotId] = React.useState("")
  const [interrupting, setInterrupting] = React.useState(false)
  const [replayingTaskId, setReplayingTaskId] = React.useState<string | null>(null)
  const [deliveryReceipt, setDeliveryReceipt] = React.useState<TaskBotDeliveryReceipt | null>(null)
  const [rememberTarget, setRememberTarget] = React.useState<{
    rawText: string
    messageId?: string
  } | null>(null)
  const [forgetQuery, setForgetQuery] = React.useState<string | null>(null)
  const [justSentAt, setJustSentAt] = React.useState<number | undefined>(undefined)
  const [lastCompletedAt, setLastCompletedAt] = React.useState<number | undefined>(undefined)
  const [planExpanded, setPlanExpanded] = React.useState(false)
  const prevRunningRef = React.useRef(false)
  const prevWaitingApprovalRef = React.useRef(false)

  // 记忆与人格
  const [brainFiles, setBrainFiles] = React.useState<{
    identity: string
    soul: string
    memory: string
    heartbeat: string
  }>({ identity: "", soul: "", memory: "", heartbeat: "" })
  const [activeBrainTab, setActiveBrainTab] = React.useState<BrainTabKey>("skills")
  const activeBrainFile: BrainFileKey =
    activeBrainTab === "skills" ? "identity" : activeBrainTab
  const [brainViewMode, setBrainViewMode] = React.useState<"preview" | "edit">("preview")
  const [savingBrain, setSavingBrain] = React.useState(false)
  const [runningHeartbeatQuick, setRunningHeartbeatQuick] = React.useState(false)

  // 配置页状态
  const [policy, setPolicy] = React.useState(policyDraft())
  const [editName, setEditName] = React.useState("")
  const [editDesc, setEditDesc] = React.useState("")
  const [editWorkspace, setEditWorkspace] = React.useState("")
  const [editEnabled, setEditEnabled] = React.useState(true)
  const [editTags, setEditTags] = React.useState<string[]>([])
  const [editPermissionMode, setEditPermissionMode] =
    React.useState<TaskBotPermissionMode>("auto")
  const [sidebarViewMode, setSidebarViewMode] = React.useState<TaskBotSidebarViewMode>(() =>
    readTaskBotSidebarViewMode()
  )
  const [collapsedGroups, setCollapsedGroups] = React.useState<Set<string>>(() =>
    readTaskBotCollapsedGroups()
  )
  const [sidebarSearchQuery, setSidebarSearchQuery] = React.useState("")
  const [activeTagFilter, setActiveTagFilter] = React.useState("")
  const [optimisticTagsByBotId, setOptimisticTagsByBotId] = React.useState<
    Record<string, string[]>
  >({})
  const [tagPopoverError, setTagPopoverError] = React.useState<string | null>(null)
  const tagMutationSeqRef = React.useRef<Map<string, number>>(new Map())
  const confirmedTagsByBotRef = React.useRef<Map<string, string[]>>(new Map())
  const inFlightTagCountRef = React.useRef<Map<string, number>>(new Map())
  const [pendingModel, setPendingModel] = React.useState<{
    botId: string
    value: ModelPickerValue
  } | null>(null)
  const [modelDraft, setEditModelVal] = React.useState<ModelPickerValue>({
    provider: "codex",
    model: "",
    reasoningEffort: "",
  })
  const pendingModelRef = React.useRef<{
    botId: string
    value: ModelPickerValue
  } | null>(null)
  const effectiveModelRef = React.useRef<{
    botId: string
    value: ModelPickerValue
  } | null>(null)
  const savingModel = pendingModel !== null && pendingModel.botId === selectedBotId
  const editModelVal = savingModel ? pendingModel.value : modelDraft
  const [savingConfig, setSavingConfig] = React.useState(false)
  const [detachModelConfirmOpen, setDetachModelConfirmOpen] = React.useState(false)
  const pendingDetachModelRef = React.useRef<{
    kind: "quick" | "settings"
    value: ModelPickerValue
  } | null>(null)
  const [uploadingAvatar, setUploadingAvatar] = React.useState(false)
  const [presetAvatars, setPresetAvatars] = React.useState<TaskBotPresetAvatar[]>([])
  const [applyingPresetId, setApplyingPresetId] = React.useState("")
  const [appearanceOpen, setAppearanceOpen] = React.useState(false)
  const avatarFileInputRef = React.useRef<HTMLInputElement | null>(null)
  const appearanceSectionRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    let alive = true
    gatewayApi
      .listTaskBotPresetAvatars()
      .then((res) => {
        if (alive && Array.isArray(res.avatars)) {
          setPresetAvatars(res.avatars)
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  // 右侧推入式新建智能体侧栏
  const [createOpen, setCreateOpen] = React.useState(false)
  const [createInitialMode, setCreateInitialMode] = React.useState<TaskBotCreateMode>("ai")
  const [createInitialRoleId, setCreateInitialRoleId] = React.useState<string | undefined>(undefined)
  const [createDirty, setCreateDirty] = React.useState(false)
  const [createDiscardAction, setCreateDiscardAction] =
    React.useState<TaskBotCreateDiscardAction | null>(null)
  const [applyBlueprintId, setApplyBlueprintId] = React.useState<string | null>(null)
  const [saveRoleTarget, setSaveRoleTarget] = React.useState<SaveTemplateTarget | null>(null)
  const [missingSkillsByBot, setMissingSkillsByBot] = React.useState<Record<string, string[]>>({})
  const [filesSheetOpen, setFilesSheetOpen] = React.useState(false)
  const [browserOpen, setBrowserOpen] = React.useState(false)

  React.useEffect(() => {
    if (!pendingSelectBot) return
    setSelectedBotId(pendingSelectBot.botId)
    setMobileShowDetail(true)
    if (pendingSelectBot.missingSkills && pendingSelectBot.missingSkills.length > 0) {
      const missing = pendingSelectBot.missingSkills
      setMissingSkillsByBot((prev) => ({
        ...prev,
        [pendingSelectBot.botId]: missing,
      }))
    }
    onConsumePendingSelectBot?.()
  }, [pendingSelectBot, onConsumePendingSelectBot])
  const [filesInitialTarget, setFilesInitialTarget] =
    React.useState<TaskBotSelectedFileTarget | null>(null)
  const inflightFileLinkRef = React.useRef<Set<string>>(new Set())

  React.useEffect(() => {
    setFilesSheetOpen(false)
    setFilesInitialTarget(null)
    setJustSentAt(undefined)
    setLastCompletedAt(undefined)
    setAppearanceOpen(false)
    prevRunningRef.current = false
  }, [selectedBotId])

  // 仅在智能体页可见时刷新相对时间，避免隐藏页面持续定时唤醒。
  React.useEffect(() => {
    if (!active) return
    let timer: number | undefined
    const updateNow = () => {
      if (document.visibilityState === "visible") {
        setSidebarNowMs(Date.now())
      }
    }
    const startTimer = () => {
      if (timer === undefined && document.visibilityState === "visible") {
        updateNow()
        timer = window.setInterval(updateNow, 60_000)
      }
    }
    const stopTimer = () => {
      if (timer !== undefined) {
        window.clearInterval(timer)
        timer = undefined
      }
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") startTimer()
      else stopTimer()
    }
    updateNow()
    startTimer()
    document.addEventListener("visibilitychange", handleVisibilityChange)
    return () => {
      stopTimer()
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    }
  }, [active])

  const sortedBots = React.useMemo(
    () => sortPinnedBots(bots, optimisticPins),
    [bots, optimisticPins]
  )

  React.useEffect(() => {
    setOptimisticTagsByBotId((prev) => {
      const keys = Object.keys(prev)
      if (keys.length === 0) return prev
      let changed = false
      const next = { ...prev }
      for (const id of keys) {
        if ((inFlightTagCountRef.current.get(id) ?? 0) === 0) {
          delete next[id]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [bots])

  const sidebarBots = React.useMemo(
    () =>
      sortedBots.map((bot) =>
        bot.id in optimisticTagsByBotId
          ? { ...bot, tags: optimisticTagsByBotId[bot.id] }
          : bot
      ),
    [sortedBots, optimisticTagsByBotId]
  )

  const hasSidebarTags = React.useMemo(() => hasAnyTaskBotTags(sidebarBots), [sidebarBots])
  const existingSidebarTagPool = React.useMemo(
    () => collectTaskBotTagPool(sidebarBots, []),
    [sidebarBots]
  )
  const hasUngroupedBots = React.useMemo(
    () =>
      hasSidebarTags &&
      sidebarBots.some((bot) => normalizeTaskBotTagsLenient(bot.tags).length === 0),
    [hasSidebarTags, sidebarBots]
  )
  const effectiveTagFilter = React.useMemo(() => {
    if (!hasSidebarTags || !activeTagFilter) return ""
    if (activeTagFilter === TASKBOT_UNGROUPED_KEY) {
      return hasUngroupedBots ? TASKBOT_UNGROUPED_KEY : ""
    }
    const lower = activeTagFilter.toLowerCase()
    return existingSidebarTagPool.some((item) => item.tag.toLowerCase() === lower)
      ? activeTagFilter
      : ""
  }, [hasSidebarTags, activeTagFilter, hasUngroupedBots, existingSidebarTagPool])

  const filteredSidebarBots = React.useMemo(
    () =>
      sidebarBots.filter(
        (bot) =>
          matchesTaskBotTagFilter(bot, effectiveTagFilter) &&
          matchesTaskBotSearchQuery(bot, sidebarSearchQuery)
      ),
    [sidebarBots, effectiveTagFilter, sidebarSearchQuery]
  )

  const { pinnedBots, regularBots } = React.useMemo(
    () => splitSidebarBots(filteredSidebarBots),
    [filteredSidebarBots]
  )
  const sidebarTagGroups = React.useMemo(
    () => groupTaskBotsByPrimaryTag(regularBots, existingSidebarTagPool),
    [regularBots, existingSidebarTagPool]
  )

  React.useEffect(() => {
    if (!selectedBotId && sortedBots.length > 0) {
      setSelectedBotId(sortedBots[0].id)
    } else if (selectedBotId && sortedBots.length > 0 && !sortedBots.some((b) => b.id === selectedBotId)) {
      setSelectedBotId(sortedBots[0].id)
    }
  }, [sortedBots, selectedBotId])

  const activeBot = React.useMemo(
    () => sidebarBots.find((b) => b.id === selectedBotId) ?? null,
    [sidebarBots, selectedBotId]
  )

  const openBrowserPanel = React.useCallback(() => {
    setFilesSheetOpen(false)
    if (createOpen) {
      if (createDirty) {
        setCreateDiscardAction({ type: "openBrowser" })
        return
      }
      setCreateDiscardAction(null)
      setCreateOpen(false)
    }
    setBrowserOpen(true)
  }, [createOpen, createDirty])

  React.useEffect(() => {
    if (filesSheetOpen || createOpen) {
      setBrowserOpen(false)
    }
  }, [filesSheetOpen, createOpen])
  const recentBotWorkspaces = React.useMemo(() => {
    const seen = new Set<string>()
    const items: string[] = []
    for (const bot of sortedBots) {
      const trimmed = bot.workspacePath?.trim()
      if (!trimmed) continue
      const key = trimmed.replace(/\/+$/, "") || trimmed
      if (seen.has(key)) continue
      seen.add(key)
      items.push(trimmed)
      if (items.length >= 6) break
    }
    return items
  }, [sortedBots])
  const settingsDirtyCount = React.useMemo(() => {
    if (!activeBot) return 0
    let count = 0
    if (JSON.stringify(policy) !== JSON.stringify(policyDraft(activeBot.groupDispatchPolicy))) count += 1
    if (editName.trim() !== activeBot.name.trim()) count += 1
    if (editDesc.trim() !== (activeBot.description || "").trim()) count += 1
    if (editWorkspace.trim() !== (activeBot.workspacePath || "").trim()) count += 1
    if (editEnabled !== activeBot.enabled) count += 1
    if (
      JSON.stringify(normalizeTaskBotTagsLenient(editTags)) !==
      JSON.stringify(normalizeTaskBotTagsLenient(activeBot.tags))
    ) {
      count += 1
    }
    if (editPermissionMode !== normalizeTaskBotPermissionMode(activeBot.permissionMode)) {
      count += 1
    }
    if (
      editModelVal.provider !== activeBot.provider ||
      (editModelVal.providerConfigId || "") !== (activeBot.providerConfigId || "") ||
      (editModelVal.model || "") !== (activeBot.model || "") ||
      (editModelVal.reasoningEffort || "") !== (activeBot.reasoningEffort || "")
    ) {
      count += 1
    }
    return count
  }, [activeBot, policy, editName, editDesc, editWorkspace, editEnabled, editTags, editPermissionMode, editModelVal])
  const isSettingsDirty = settingsDirtyCount > 0

  function handleResetConfig() {
    if (!activeBot) return
    setPolicy(policyDraft(activeBot.groupDispatchPolicy))
    setEditName(activeBot.name)
    setEditDesc(activeBot.description || "")
    setEditWorkspace(activeBot.workspacePath || "")
    setEditEnabled(activeBot.enabled)
    setEditTags(normalizeTaskBotTagsLenient(activeBot.tags))
    setEditPermissionMode(normalizeTaskBotPermissionMode(activeBot.permissionMode))
    setEditModelVal({
      provider: activeBot.provider,
      providerConfigId: activeBot.providerConfigId,
      model: activeBot.model || "",
      reasoningEffort: activeBot.reasoningEffort || "",
    })
  }

  function handleJumpToAppearance() {
    setAppearanceOpen(true)
    window.requestAnimationFrame(() => {
      appearanceSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })
    })
  }
  const { plugins: userPlugins } = usePluginFileViewers()
  const userPluginsRef = React.useRef(userPlugins)
  React.useEffect(() => {
    userPluginsRef.current = userPlugins
  }, [userPlugins])
  const [pluginViewerModal, setPluginViewerModal] = React.useState<{
    source: FileViewerSource
    viewerKey?: string
    mode: ViewerSurfaceMode
  } | null>(null)
  const activeBotIdRef = React.useRef("")
  React.useLayoutEffect(() => {
    activeBotIdRef.current = activeBot?.id ?? ""
    return () => {
      activeBotIdRef.current = ""
    }
  }, [activeBot?.id])

  const openPluginViewerModal = React.useCallback(
    (source: FileViewerSource, req: FileOpenActionRequest) => {
      setPluginViewerModal({
        source,
        viewerKey: req.kind === "viewer" ? req.match.key : undefined,
        mode: req.kind === "viewer" ? "canvas" : "source",
      })
    },
    []
  )

  const createBotHrefSource = React.useCallback(
    (botId: string, href: string, label: string): FileViewerSource => {
      const cleanPath = href
        .replace(/^file:\/\//i, "")
        .replace(/#L\d+(?:C\d+)?$/i, "")
        .replace(/:\d+(?::\d+)?$/, "")
      const fileName = cleanPath.split(/[/\\]/).pop() || label || href
      let resolvedPromise: ReturnType<typeof gatewayApi.resolveTaskBotFileLink> | null = null
      const ensureResolved = () => {
        if (!resolvedPromise) {
          resolvedPromise = gatewayApi.resolveTaskBotFileLink(botId, href)
        }
        return resolvedPromise
      }
      return {
        sourceKey: `bot-href:${botId}:${href}`,
        fileName,
        displayPath: cleanPath || label,
        sizeBytes: null,
        onLocateInSheet: () => {
          void ensureResolved()
            .then((resp) => {
              const file = resp.file
              if (!file) throw new Error("未定位到智能体目录内的对应文件")
              setFilesInitialTarget({
                scope: file.scope,
                path: file.relativePath,
                displayName: file.displayName,
                previewKind: file.previewKind,
                size: file.size,
                modifiedAt: file.modifiedAt,
              })
              setFilesSheetOpen(true)
            })
            .catch((err) => {
              toast.add({
                title: `无法定位「${fileName}」`,
                description: err instanceof Error ? err.message : "请确认该文件仍位于智能体目录内",
                type: "error",
              })
            })
        },
        readContent: async (format, signal) => {
          const resp = await ensureResolved()
          const file = resp.file
          if (!file) throw new Error("未定位到智能体目录内的对应文件")
          if (format === "text") {
            return gatewayApi.readTaskBotFileContent(botId, file.scope, file.relativePath, signal)
          }
          const blob = await gatewayApi.downloadTaskBotFile(botId, file.scope, file.relativePath, {
            signal,
          })
          const buf = await blob.arrayBuffer()
          const bytes = new Uint8Array(buf)
          let binary = ""
          for (let i = 0; i < bytes.length; i += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
          }
          return btoa(binary)
        },
        downloadOriginal: async () => {
          const resp = await ensureResolved()
          const file = resp.file
          if (!file) throw new Error("未定位到智能体目录内的对应文件")
          await triggerTaskBotFileDownload(
            botId,
            file.scope,
            file.relativePath,
            file.displayName || fileName
          )
        },
      }
    },
    []
  )

  const renderBotFileLink = React.useCallback(
    ({ href, label, button }: { href: string; label: string; button: React.ReactElement }) => {
      const botId = activeBotIdRef.current
      if (!botId) return button
      const src = createBotHrefSource(botId, href, label)
      return (
        <FileContextMenu inline source={src} onOpen={(req) => openPluginViewerModal(src, req)}>
          {button}
        </FileContextMenu>
      )
    },
    [createBotHrefSource, openPluginViewerModal]
  )

  /** 拦截单个小助手对话与档案 Markdown 中的本地/file:// 文件链接：引用恒定，避免破坏 MarkdownContent 的 memo 缓存。 */
  const handleOpenBotFileLink = React.useCallback((href: string, label: string) => {
    const botId = activeBotIdRef.current
    if (!botId) return
    const dedupKey = `${botId}:${href}`
    if (inflightFileLinkRef.current.has(dedupKey)) return
    inflightFileLinkRef.current.add(dedupKey)
    void (async () => {
      try {
        const resp = await gatewayApi.resolveTaskBotFileLink(botId, href)
        const file = resp.file
        if (!file) {
          throw new Error("未定位到智能体目录内的对应文件")
        }
        const resolvedName = file.displayName || file.relativePath || href
        const matched = matchFileViewers(resolvedName, userPluginsRef.current)
        const preferred = resolvePreferredViewer(resolvedName, matched.enabledMatches)
        if (preferred) {
          const src = createBotHrefSource(botId, href, label)
          setPluginViewerModal({
            source: src,
            viewerKey: preferred.key,
            mode: "canvas",
          })
          return
        }
        if (file.previewKind === "binary") {
          await triggerTaskBotFileDownload(
            botId,
            file.scope,
            file.relativePath,
            file.displayName || label
          )
          toast.add({
            title: `已开始下载「${file.displayName || label}」`,
            type: "success",
          })
          return
        }
        setFilesInitialTarget({
          scope: file.scope,
          path: file.relativePath,
          displayName: file.displayName,
          previewKind: file.previewKind,
          size: file.size,
          modifiedAt: file.modifiedAt,
        })
        setFilesSheetOpen(true)
      } catch (err) {
        toast.add({
          title: `无法打开「${label || "文件"}」`,
          description: err instanceof Error ? err.message : "请确认该文件仍位于智能体目录内",
          type: "error",
        })
      } finally {
        inflightFileLinkRef.current.delete(dedupKey)
      }
    })()
  }, [createBotHrefSource])

  // 置顶和消息刷新都会替换对象，仅配置值变动才重填编辑草稿。
  const policyKey = JSON.stringify(policyDraft(activeBot?.groupDispatchPolicy))
  const settingsTagsKey = JSON.stringify(activeBot?.tags ?? [])
  const syncSettings = React.useEffectEvent(() => {
    if (!activeBot) return
    setPolicy(policyDraft(activeBot.groupDispatchPolicy))
    setEditName(activeBot.name)
    setEditDesc(activeBot.description || "")
    setEditWorkspace(activeBot.workspacePath || "")
    setEditEnabled(activeBot.enabled)
    setEditTags(normalizeTaskBotTagsLenient(activeBot.tags))
    setEditPermissionMode(normalizeTaskBotPermissionMode(activeBot.permissionMode))
  })
  React.useEffect(() => {
    syncSettings()
  }, [activeBot?.id, activeBot?.name, activeBot?.description, activeBot?.workspacePath,
    activeBot?.enabled, policyKey, settingsTagsKey, activeBot?.permissionMode])

  // 列表刷新会替换整个对象，只有模型字段或智能体变化时才同步配置草稿与同步生效引用。
  const { id: botId, provider, providerConfigId, model, reasoningEffort } = activeBot ?? {}
  React.useLayoutEffect(() => {
    if (!botId || !provider) {
      effectiveModelRef.current = null
      return
    }
    const nextValue = toTaskBotModelPickerValue({
      provider,
      providerConfigId,
      model,
      reasoningEffort,
    })
    setEditModelVal(nextValue)
    if (!pendingModelRef.current || pendingModelRef.current.botId !== botId) {
      effectiveModelRef.current = { botId, value: nextValue }
    }
  }, [botId, provider, providerConfigId, model, reasoningEffort])

  const filesEpoch = useRequestEpoch()
  const projectSwitchEpoch = useRequestEpoch()
  const [deleteBotConfirmOpen, setDeleteBotConfirmOpen] = React.useState(false)
  const [deletingBot, setDeletingBot] = React.useState(false)
  const [projectPickerOpen, setProjectPickerOpen] = React.useState(false)
  const [projectCacheVersion, setProjectCacheVersion] = React.useState(0)
  const [knownProjectsCount, setKnownProjectsCount] = React.useState<number | null>(null)
  const [switchingProject, setSwitchingProject] = React.useState(false)
  const [projectSwitchError, setProjectSwitchError] = React.useState<string | null>(null)
  const [pendingProjectSwitch, setPendingProjectSwitch] = React.useState<
    | { kind: "bind"; project: TaskBotChatProjectOption; forceInterrupt?: boolean }
    | { kind: "clear"; forceInterrupt?: boolean }
    | null
  >(null)
  const invalidProjectAlertRef = React.useRef<HTMLDivElement | null>(null)
  const {
    chatData, chatLoadedBotId, messages, loadingChat, loadChat, patchChatThread, patchGroupDispatchProposal, hasMoreMessages,
    loadingOlderMessages, loadedOlderMessages, olderLoadError, handleLoadOlderMessages,
    processes, chatViewportRef, chatOlderSentinelRef, requestScrollToBottom,
  } = useTaskBotChatWindow(selectedBotId, active, subTab === "chat")
  const [dispatchTarget, setDispatchTarget] =
    React.useState<(TaskBotGroupDispatchDialogTarget & { savedDraft?: TaskBotGroupDispatchDraft }) | null>(null)
  const [dispatchGroups, handleGroupsLoaded] = React.useState<BotGroupDispatchTargetSummary[]>()
  const [loadDispatchGroups] = React.useState(createDispatchGroupsLoader)
  React.useEffect(() => {
    if (!active || subTab !== "chat" || !activeBot?.id || dispatchGroups) return
    let disposed = false
    void loadDispatchGroups(activeBot.id).then((items) => {
      if (!disposed) handleGroupsLoaded(items)
    }, () => {
      // 预热失败由用户打开浮窗时重新请求。
    })
    return () => { disposed = true }
  }, [active, subTab, activeBot?.id, dispatchGroups, loadDispatchGroups])
  const seenDispatchProposalIdsRef = React.useRef<Set<string>>(new Set())
  const autoPopupBaselineBotRef = React.useRef<string>("")
  const composerAnchorRef = React.useRef<HTMLDivElement | null>(null)
  const dispatchDraftsRef = React.useRef<Map<string, TaskBotGroupDispatchDraft>>(new Map())
  const saveDispatchDraft = React.useCallback((key: string, draft: TaskBotGroupDispatchDraft) => {
    dispatchDraftsRef.current.set(key, draft)
  }, [])
  const clearDispatchDraft = React.useCallback((key: string) => {
    dispatchDraftsRef.current.delete(key)
  }, [])
  const handleDispatchOpenChange = React.useCallback((open: boolean) => {
    if (!open) setDispatchTarget(null)
  }, [])
  const openDispatchPickerForProposal = React.useCallback(
    (
      anchorEl: HTMLElement | null,
      messageId: string,
      proposal: TaskBotGroupDispatchProposal,
      messageAttachments?: readonly TaskBotAttachment[],
      triggerSource: "auto" | "manual" = "manual"
    ) => {
      setDispatchTarget({
        draftKey: proposal.id,
        savedDraft: dispatchDraftsRef.current.get(proposal.id),
        triggerSource,
        anchorEl,
        proposalId: proposal.id,
        proposal,
        recommendedGroupId: proposal.groupId,
        candidateGroupIds: proposal.candidateGroupIds,
        initialMentions: proposal.mentions,
        messageId,
        content: proposal.content,
        attachments: messageAttachments ? [...messageAttachments] : undefined,
        proposalAttachments: proposal.attachments,
      })
    },
    []
  )
  React.useEffect(() => {
    setDispatchTarget(null)
    autoPopupBaselineBotRef.current = ""
    dispatchDraftsRef.current.clear()
  }, [activeBot?.id])
  React.useEffect(() => {
    const botId = activeBot?.id
    if (!active || subTab !== "chat" || !botId || chatLoadedBotId !== botId) return
    if (autoPopupBaselineBotRef.current !== botId) {
      for (const msg of messages) {
        if (!Array.isArray(msg.groupDispatches)) continue
        for (const item of msg.groupDispatches) {
          seenDispatchProposalIdsRef.current.add(item.id)
        }
      }
      autoPopupBaselineBotRef.current = botId
      return
    }
    let newestPending: {
      messageId: string
      proposal: TaskBotGroupDispatchProposal
      attachments?: TaskBotAttachment[]
    } | null = null
    for (const msg of messages) {
      if (msg.role !== "assistant" || !Array.isArray(msg.groupDispatches)) continue
      for (const item of msg.groupDispatches) {
        if (seenDispatchProposalIdsRef.current.has(item.id)) continue
        seenDispatchProposalIdsRef.current.add(item.id)
        if (item.status === "pending") {
          newestPending = {
            messageId: msg.id,
            proposal: item,
            attachments: msg.attachments,
          }
        }
      }
    }
    if (newestPending && !dispatchTarget) {
      openDispatchPickerForProposal(
        composerAnchorRef.current,
        newestPending.messageId,
        newestPending.proposal,
        newestPending.attachments,
        "auto"
      )
    }
  }, [
    active,
    subTab,
    activeBot?.id,
    chatLoadedBotId,
    messages,
    dispatchTarget,
    openDispatchPickerForProposal,
  ])
  const handleProposalUpdated = React.useCallback(
    (messageId: string, updated: TaskBotGroupDispatchProposal) => {
      const botId = activeBotIdRef.current
      if (!botId) return
      if (updated.status !== "pending") {
        dispatchDraftsRef.current.delete(updated.id)
      }
      patchGroupDispatchProposal(botId, messageId, updated)
    },
    [patchGroupDispatchProposal]
  )
  const handleJumpToDispatchGroup = React.useCallback(
    (groupId: string) => {
      if (!groupId) return
      void onRefreshGroups?.({ silent: true })
      onOpenNewBotGroup?.(groupId, [])
    },
    [onOpenNewBotGroup, onRefreshGroups]
  )
  const activeBotChatThread = chatData?.thread
  const effectiveMemoryProject: TaskBotEffectiveMemoryProject | undefined = React.useMemo(() => {
    const thread = activeBotChatThread
    if (!thread) return undefined
    if (thread.effectiveMemoryProject) return thread.effectiveMemoryProject
    if (thread.boundProjectId === null) {
      return { projectId: null, name: null, source: "none", status: "none" }
    }
    if (typeof thread.boundProjectId === "string" && thread.boundProjectId.trim()) {
      return {
        projectId: thread.boundProjectId,
        name: thread.boundProjectId,
        source: "thread_binding",
        status: "active",
      }
    }
    return { projectId: null, name: null, source: "none", status: "none" }
  }, [activeBotChatThread])
  const effectiveProjectId =
    effectiveMemoryProject?.status === "active"
      ? (effectiveMemoryProject.projectId ?? undefined)
      : undefined
  const isProjectBindingInvalid = effectiveMemoryProject?.status === "invalid"

  const computerUse = useComputerUseWorkspace({
    active: active && Boolean(activeBot),
    open: browserOpen,
    canAutoExpand: !createOpen && !filesSheetOpen,
    onRequestOpen: openBrowserPanel,
    taskBotId: activeBot?.id,
    threadId: activeBotChatThread?.id,
    initialSessionId: activeBotChatThread?.computerUseSessionId,
    initialSnapshot: activeBotChatThread?.computerUse ?? null,
  })

  // 切换左侧智能体时等待目标会话加载完成；若无活跃浏览器任务则自动收起侧栏，切页内子 Tab 保持展开。
  const prevBrowserBotIdRef = React.useRef<string>("")
  const pendingBotSwitchCheckRef = React.useRef<string>("")
  React.useEffect(() => {
    const prevId = prevBrowserBotIdRef.current
    prevBrowserBotIdRef.current = selectedBotId
    if (prevId && prevId !== selectedBotId) {
      pendingBotSwitchCheckRef.current = selectedBotId
    }
  }, [selectedBotId])
  React.useEffect(() => {
    if (
      !pendingBotSwitchCheckRef.current ||
      chatLoadedBotId !== pendingBotSwitchCheckRef.current
    ) {
      return
    }
    pendingBotSwitchCheckRef.current = ""
    if (browserOpen && !computerUse.hasActiveTask) {
      setBrowserOpen(false)
    }
  }, [chatLoadedBotId, browserOpen, computerUse.hasActiveTask])

  const loadFiles = React.useCallback(
    async (botId: string) => {
      const req = filesEpoch.begin()
      try {
        const resp = await gatewayApi.getTaskBotFiles(botId, req.signal)
        if (!req.isCurrent()) return
        if (resp.files) {
          setBrainFiles({
            identity: resp.files.identity || "",
            soul: resp.files.soul || "",
            memory: resp.files.memory || "",
            heartbeat: resp.files.heartbeat || "",
          })
        }
      } catch (err) {
        if (isAbortError(err)) return
        // 忽略单次文件拉取失败
      }
    },
    [filesEpoch]
  )

  React.useEffect(() => {
    projectSwitchEpoch.cancel()
    setDeliveryReceipt(null)
    setInterrupting(false)
    setPlanExpanded(false)
    setProjectPickerOpen(false)
    setKnownProjectsCount(null)
    setPendingProjectSwitch(null)
    setProjectSwitchError(null)
    setSwitchingProject(false)
    prevWaitingApprovalRef.current = false
    setPendingFiles([])
    setPreviewImage(null)
    if (!selectedBotId) {
      filesEpoch.cancel()
      return
    }
    loadFiles(selectedBotId)
  }, [selectedBotId, loadFiles, filesEpoch, projectSwitchEpoch])

  function appendFiles(fileList: FileList | File[]) {
    const result = appendSessionPendingFiles(pendingFiles, fileList)
    if (result.oversizedCount > 0) {
      toast.add({ title: "部分附件超过 20 MB，已跳过", type: "error" })
    }
    if (result.capacityFull) {
      toast.add({ title: "每条消息最多添加 5 个附件", type: "info" })
      return
    }
    if (result.truncatedCount > 0) {
      toast.add({ title: "每条消息最多添加 5 个附件，超出部分已忽略", type: "info" })
    }
    if (result.addedCount > 0) {
      setPendingFiles(result.nextFiles)
    }
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = extractClipboardFiles(e.clipboardData)
    if (files.length === 0) return
    if (shouldPreventDefaultOnFilePaste(e.clipboardData, files)) {
      e.preventDefault()
    }
    appendFiles(files)
  }

  async function handleSend(options?: { interrupt?: boolean }) {
    if (!activeBot || (!draft.trim() && pendingFiles.length === 0) || sending || interrupting) return
    const text = draft.trim()
    const rememberMatch = text.match(/^\/remember(?:\s+([\s\S]+))?$/i)
    if (rememberMatch && pendingFiles.length === 0) {
      setDraft("")
      setRememberTarget({ rawText: (rememberMatch[1] || "").trim() })
      return
    }
    const forgetMatch = text.match(/^\/forget\s+([\s\S]+)$/i)
    if (forgetMatch && pendingFiles.length === 0) {
      const q = forgetMatch[1]!.trim()
      if (q) {
        setDraft("")
        setForgetQuery(q)
        return
      }
    }
    if (isProjectBindingInvalid) {
      invalidProjectAlertRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })
      toast.add({
        title: "请先重新选择项目或切回无项目模式",
        type: "warning",
      })
      return
    }
    const filesToSend = pendingFiles.slice()
    const forceInterrupt = options?.interrupt === true
    setDraft("")
    setPendingFiles([])
    setPreviewImage((prev) => (prev?.pendingFile ? null : prev))
    setSending(true)
    if (forceInterrupt) setInterrupting(true)
    setSendingBotId(activeBot.id)
    setJustSentAt(Date.now())
    requestScrollToBottom()
    try {
      const uploaded =
        filesToSend.length > 0
          ? await gatewayApi.uploadTaskBotAttachments(activeBot.id, filesToSend)
          : []
      if (forceInterrupt) {
        await gatewayApi.interruptTaskBotChat(activeBot.id)
      }
      const syncedSelection =
        effectiveModelRef.current?.botId === activeBot.id
          ? effectiveModelRef.current.value
          : null
      const sendRuntime = resolveTaskBotSendRuntime(syncedSelection, activeBot)
      const resp = await gatewayApi.sendTaskBotChat(activeBot.id, text, sendRuntime, uploaded)
      if (activeBotIdRef.current !== activeBot.id) return
      const hasPendingApproval =
        chatData?.thread?.status === "waiting_approval" ||
        Boolean(chatData?.thread?.pendingApproval) ||
        (chatData?.activeTasks ?? []).some((t) => t.status === "waiting_approval")
      const receipt = resolveTaskBotDeliveryReceipt(resp, {
        threadStatus: forceInterrupt ? "idle" : chatData?.thread?.status,
        hasPendingApproval: forceInterrupt ? false : hasPendingApproval,
      })
      setDeliveryReceipt(receipt)
      await loadChat(activeBot.id, true)
    } catch (err) {
      if (activeBotIdRef.current !== activeBot.id) return
      // 发送失败或触发队列上限时完整保留用户输入草稿与待发附件，不清空输入框。
      setDraft(text)
      setPendingFiles(filesToSend)
      if (isTaskBotQueueFullError(err)) {
        toast.add({
          title: "排队已满，请稍候再试",
          description: err instanceof Error && err.message.trim() ? err.message : undefined,
          type: "error",
        })
      } else {
        toast.add({
          title: "发送失败",
          description: err instanceof Error ? err.message : "请稍后重试",
          type: "error",
        })
      }
    } finally {
      setSending(false)
      if (forceInterrupt) setInterrupting(false)
      setSendingBotId("")
    }
  }

  async function handleInterrupt() {
    if (!activeBot || interrupting) return
    const hadAutomationOrTask =
      automationRunning ||
      (chatData?.activeTasks ?? []).some(
        (task) => task.status === "running" || task.status === "waiting_approval"
      )
    setInterrupting(true)
    try {
      const resp = await gatewayApi.interruptTaskBotChat(activeBot.id)
      setDeliveryReceipt(null)
      toast.add({
        title: resolveTaskBotInterruptNotice(resp, hadAutomationOrTask),
        type: "success",
      })
      await Promise.all([loadChat(activeBot.id, true), onRefreshBots()])
    } catch (err) {
      toast.add({
        title: "停止失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setInterrupting(false)
    }
  }

  async function handleTaskAction(taskId: string, action: "confirm" | "revise") {
    if (!activeBot) return
    try {
      await gatewayApi.confirmTaskBotTask(activeBot.id, taskId, action)
      toast.add({
        title: action === "confirm" ? "已确认执行方案" : "已退回修改方案",
        type: "success",
      })
      await Promise.all([loadChat(activeBot.id, true), onRefreshBots()])
    } catch (err) {
      toast.add({
        title: "操作失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    }
  }

  async function handleReplayPendingTaskWebhook(taskId: string) {
    if (!activeBot || replayingTaskId) return
    setReplayingTaskId(taskId)
    try {
      const resp = await gatewayApi.replayTaskBotWebhook(activeBot.id, taskId)
      toast.add({
        title: resp.ok ? "Webhook 已重放" : "Webhook 重放失败",
        description:
          resp.delivery.errorMessage ||
          `${resp.delivery.statusCode ? `HTTP ${resp.delivery.statusCode} · ` : ""}${resp.delivery.durationMs} ms`,
        type: resp.ok ? "success" : "error",
      })
    } catch (err) {
      toast.add({
        title: "重放 Webhook 失败",
        description: err instanceof Error ? err.message : "请确认已配置回调地址",
        type: "error",
      })
    } finally {
      setReplayingTaskId(null)
    }
  }

  const handleResolveBotApproval = React.useCallback(
    async (
      botId: string,
      target:
        | { kind: "chat"; approvalId: string }
        | { kind: "task"; taskId: string; approvalId: string },
      decision: "approved" | "rejected"
    ) => {
      try {
        if (target.kind === "chat") {
          await gatewayApi.resolveTaskBotChatApproval(botId, target.approvalId, decision)
        } else {
          await gatewayApi.resolveTaskBotTaskApproval(
            botId,
            target.taskId,
            target.approvalId,
            decision
          )
        }
        toast.add({
          title: decision === "rejected" ? "已拒绝该操作" : "已允许，智能体继续执行中",
          type: "success",
        })
        await Promise.all([loadChat(botId, true), onRefreshBots()])
      } catch (err) {
        toast.add({
          title: "审批提交失败",
          description: err instanceof Error ? err.message : "请稍后重试",
          type: "error",
        })
      }
    },
    [loadChat, onRefreshBots]
  )

  async function handleSaveBrain() {
    if (!activeBot || savingBrain) return
    setSavingBrain(true)
    try {
      await gatewayApi.saveTaskBotFiles(activeBot.id, {
        [activeBrainFile]: brainFiles[activeBrainFile],
      })
      toast.add({ title: "档案已保存", type: "success" })
    } catch (err) {
      toast.add({
        title: "保存失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSavingBrain(false)
    }
  }

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file || !activeBot) return
    setUploadingAvatar(true)
    try {
      const isVideo =
        file.type === "video/mp4" ||
        file.type === "video/webm" ||
        /\.(mp4|webm)$/i.test(file.name)
      const [dataBase64, posterBase64] = await Promise.all([
        fileToDataUrl(file),
        isVideo ? captureVideoPoster(file) : Promise.resolve(undefined),
      ])
      const uploaded = await gatewayApi.uploadAvatarMedia({
        dataBase64,
        ...(posterBase64 ? { posterBase64 } : {}),
      })
      seedAvatarBlobUrl(uploaded.mediaUrl, file)
      await gatewayApi.updateTaskBot(activeBot.id, {
        avatar: {
          ...activeBot.avatar,
          mediaUrl: uploaded.mediaUrl,
          mediaKind: uploaded.mediaKind,
          posterUrl: uploaded.posterUrl ?? null,
        },
      })
      await onRefreshBots()
      toast.add({
        title: uploaded.mediaKind === "video" ? "动态视频头像已上传并生效" : "自定义头像已上传并生效",
        type: "success",
      })
    } catch (err) {
      toast.add({
        title: "上传头像失败",
        description: err instanceof Error ? err.message : "请检查文件格式与大小",
        type: "error",
      })
    } finally {
      setUploadingAvatar(false)
    }
  }

  async function handleSelectPresetAvatar(preset: TaskBotPresetAvatar) {
    if (!activeBot || applyingPresetId) return
    if (activeBot.avatar?.mediaUrl === preset.mediaUrl) return
    setApplyingPresetId(preset.id)
    try {
      await gatewayApi.updateTaskBot(activeBot.id, {
        avatar: {
          ...activeBot.avatar,
          mascot: preset.mascot,
          accessory: preset.accessory,
          palette: preset.palette,
          mediaUrl: preset.mediaUrl,
          mediaKind: "image",
          posterUrl: null,
        },
      })
      await onRefreshBots()
      toast.add({ title: `已切换为「${preset.name}」拟人头像`, type: "success" })
    } catch (err) {
      toast.add({
        title: "应用内置头像失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setApplyingPresetId("")
    }
  }

  async function handleClearCustomAvatar() {
    if (!activeBot) return
    try {
      await gatewayApi.updateTaskBot(activeBot.id, {
        avatar: {
          ...activeBot.avatar,
          mediaUrl: null,
          mediaKind: null,
          posterUrl: null,
        },
      })
      await onRefreshBots()
      toast.add({ title: "已恢复默认头像", type: "success" })
    } catch (err) {
      toast.add({
        title: "恢复默认头像失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    }
  }

  async function applyQuickModelChange(next: ModelPickerValue, detachFromModelGroup = false) {
    if (!activeBot || pendingModel || pendingModelRef.current || savingConfig) return
    const targetBotId = activeBot.id
    const prevEffective =
      effectiveModelRef.current?.botId === targetBotId
        ? effectiveModelRef.current
        : { botId: targetBotId, value: toTaskBotModelPickerValue(activeBot) }
    const nextPending = { botId: targetBotId, value: next }
    pendingModelRef.current = nextPending
    effectiveModelRef.current = nextPending
    setPendingModel(nextPending)
    try {
      const { bot } = await gatewayApi.updateTaskBot(targetBotId, {
        provider: next.provider,
        providerConfigId: next.providerConfigId || null,
        model: next.model || null,
        reasoningEffort: next.reasoningEffort || null,
        ...(detachFromModelGroup
          ? {
              detachFromModelGroup: true,
              expectedModelGroupId: activeBot.modelGroupId,
              expectedModelGroupRevision: activeBot.modelGroupRevision,
            }
          : {}),
      })
      const confirmedValue = toTaskBotModelPickerValue(bot)
      if (effectiveModelRef.current?.botId === bot.id) effectiveModelRef.current = { botId: bot.id, value: confirmedValue }
      if (activeBotIdRef.current === bot.id) setEditModelVal(confirmedValue)
      await onRefreshBots()
      toast.add({ title: "智能体模型已切换", type: "success" })
    } catch (err) {
      if (effectiveModelRef.current?.botId === targetBotId) effectiveModelRef.current = prevEffective
      if (err instanceof GatewayApiError && err.status === 409) {
        void defaultModelGroupStore.fetchGroups(true)
        await onRefreshBots()
        toast.add({
          title: t("分组配置已被其他操作更新"),
          description: t("已为你刷新最新配置，请重新确认后再操作"),
          type: "error",
        })
      } else {
        toast.add({ title: "切换模型失败", description: err instanceof Error ? err.message : "请稍后重试", type: "error" })
      }
    } finally {
      pendingModelRef.current = null
      setPendingModel(null)
    }
  }

  function handleQuickModelChange(next: ModelPickerValue) {
    if (!activeBot) return
    const current = toTaskBotModelPickerValue(activeBot)
    if (!taskBotModelConfigEqual(current, next) && activeBot.modelConfigSource === "group") {
      pendingDetachModelRef.current = { kind: "quick", value: next }
      setDetachModelConfirmOpen(true)
      return
    }
    void applyQuickModelChange(next)
  }

  function requestCloseCreateDrawer() {
    if (!createOpen) return
    if (createDirty) {
      setCreateDiscardAction({ type: "close" })
      return
    }
    setCreateDiscardAction(null)
    setCreateOpen(false)
  }

  function handleSelectBotWithGuard(botId: string) {
    if (botId === selectedBotId) {
      setMobileShowDetail(true)
      return
    }
    if (createOpen && createDirty) {
      setCreateDiscardAction({ type: "switchBot", botId })
      return
    }
    setCreateDiscardAction(null)
    setSelectedBotId(botId)
    setMobileShowDetail(true)
  }

  function handleConfirmCreateDiscard() {
    const action = createDiscardAction
    if (!action) return
    setCreateDiscardAction(null)
    setCreateDirty(false)
    setCreateOpen(false)
    if (action.type === "switchBot") {
      setSelectedBotId(action.botId)
      setMobileShowDetail(true)
    } else if (action.type === "openBrowser") {
      setFilesSheetOpen(false)
      setBrowserOpen(true)
    }
  }

  function handleDeleteBot() {
    if (!activeBot || deletingBot) return
    setDeleteBotConfirmOpen(true)
  }

  async function confirmDeleteBot() {
    if (!activeBot || deletingBot) return
    setDeletingBot(true)
    try {
      await gatewayApi.deleteTaskBot(activeBot.id)
      setDeleteBotConfirmOpen(false)
      setMobileShowDetail(false)
      toast.add({ title: "已删除智能体", type: "info" })
      await onRefreshBots()
    } catch (err) {
      toast.add({
        title: "删除失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setDeletingBot(false)
    }
  }

  async function saveTaskBotConfig(detachFromModelGroup = false, skipModelFields = false) {
    if (!activeBot || savingConfig || savingModel) return
    const currentModel = toTaskBotModelPickerValue(activeBot)
    const modelChanged = !taskBotModelConfigEqual(currentModel, editModelVal)
    const includeModel =
      !skipModelFields && (activeBot.modelConfigSource !== "group" || modelChanged || detachFromModelGroup)
    setSavingConfig(true)
    try {
      const { bot } = await gatewayApi.updateTaskBot(activeBot.id, {
        name: editName.trim(),
        ...(JSON.stringify(policy) !== JSON.stringify(policyDraft(activeBot.groupDispatchPolicy)) && { groupDispatchPolicy: policy }),
        description: editDesc.trim(),
        workspacePath: editWorkspace.trim() || null,
        enabled: editEnabled,
        tags: editTags.length > 0 ? editTags : null,
        permissionMode: editPermissionMode,
        ...(includeModel && {
          provider: editModelVal.provider || activeBot.provider,
          providerConfigId: editModelVal.providerConfigId || null,
          model: editModelVal.model || null,
          reasoningEffort: editModelVal.reasoningEffort || null,
        }),
        ...(detachFromModelGroup
          ? {
              detachFromModelGroup: true,
              expectedModelGroupId: activeBot.modelGroupId,
              expectedModelGroupRevision: activeBot.modelGroupRevision,
            }
          : {}),
      })
      const confirmedTags = normalizeTaskBotTagsLenient(bot.tags)
      confirmedTagsByBotRef.current.set(bot.id, confirmedTags)
      onPatchBotTags?.(bot.id, confirmedTags.length > 0 ? confirmedTags : undefined)
      if (activeBotIdRef.current === bot.id) {
        setEditTags(confirmedTags)
      }
      const confirmedValue = toTaskBotModelPickerValue(bot)
      effectiveModelRef.current = { botId: bot.id, value: confirmedValue }
      if (activeBotIdRef.current === bot.id) {
        setEditModelVal(confirmedValue)
      }
      await onRefreshBots()
      setProjectCacheVersion((v) => v + 1)
      toast.add({ title: "配置已保存", type: "success" })
    } catch (err) {
      if (err instanceof GatewayApiError && err.status === 409) {
        void defaultModelGroupStore.fetchGroups(true)
        await onRefreshBots()
        toast.add({
          title: t("分组配置已被其他操作更新"),
          description: t("已为你刷新最新配置，请重新确认后再操作"),
          type: "error",
        })
      } else {
        toast.add({
          title: "保存配置失败",
          description: err instanceof Error ? err.message : "请稍后重试",
          type: "error",
        })
      }
    } finally {
      setSavingConfig(false)
    }
  }

  function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault()
    if (!activeBot || savingConfig || savingModel) return
    const currentModel = toTaskBotModelPickerValue(activeBot)
    if (activeBot.modelConfigSource === "group" && !taskBotModelConfigEqual(currentModel, editModelVal)) {
      pendingDetachModelRef.current = { kind: "settings", value: editModelVal }
      setDetachModelConfirmOpen(true)
      return
    }
    void saveTaskBotConfig()
  }

  async function confirmDetachModel() {
    const pending = pendingDetachModelRef.current
    pendingDetachModelRef.current = null
    setDetachModelConfirmOpen(false)
    if (!pending) return
    if (pending.kind === "quick") {
      await applyQuickModelChange(pending.value, true)
    } else {
      await saveTaskBotConfig(true)
    }
  }

  /**
   * 单智能体改已分组模型的「应用到整组」出路：
   * 严格先执行分组 PATCH（带 expectedRevision），成功后才提交非模型字段更新；
   * 若遇 409 版本冲突则直接阻断并提示刷新，不执行第二步。
   */
  async function confirmApplyToWholeGroup() {
    const pending = pendingDetachModelRef.current
    if (!pending || !activeBot?.modelGroupId || applyingGroupFromBot) return
    setApplyingGroupFromBot(true)
    try {
      const next = pending.value
      const resp = await gatewayApi.updateTaskBotModelGroup(activeBot.modelGroupId, {
        expectedRevision: activeBot.modelGroupRevision,
        provider: next.provider || activeBot.provider,
        providerConfigId: next.providerConfigId || activeBot.providerConfigId,
        model: next.model ? next.model : null,
        reasoningEffort: next.reasoningEffort ? next.reasoningEffort : null,
      })
      defaultModelGroupStore.upsertSingleGroup(resp.group)
      pendingDetachModelRef.current = null
      setDetachModelConfirmOpen(false)
      const failedCount = resp.materializedFailedBotIds?.length ?? 0
      if (pending.kind === "settings") {
        // 组 PATCH 成功后仅保存非模型字段，防止覆盖组强跟随配置
        await saveTaskBotConfig(false, true)
        if (failedCount > 0) {
          toast.add({
            title: t("分组已切换，部分成员同步失败"),
            description: t(`${failedCount} 个成员同步失败，请稍后刷新核对`),
            type: "warning",
          })
        }
      } else {
        await onRefreshBots()
        toast.add({
          title: t(`已将「${resp.group.name}」整组切换`),
          description:
            failedCount > 0
              ? t(`${failedCount} 个成员同步失败，请稍后刷新核对`)
              : resp.deferredRunningBotIds.length > 0
                ? t(`${resp.deferredRunningBotIds.length} 个运行中，将在下一轮生效`)
                : undefined,
          type: failedCount > 0 ? "warning" : "success",
        })
      }
    } catch (err) {
      if (err instanceof GatewayApiError && err.status === 409) {
        void defaultModelGroupStore.fetchGroups(true)
        await onRefreshBots()
        toast.add({
          title: t("分组配置已被其他操作更新"),
          description: t("已为你刷新最新配置，请重新确认后再操作"),
          type: "error",
        })
      } else {
        toast.add({
          title: t("切换模型失败"),
          description: err instanceof Error ? err.message : t("请稍后重试"),
          type: "error",
        })
      }
    } finally {
      setApplyingGroupFromBot(false)
    }
  }

  async function handleQuickRunHeartbeat() {
    if (!activeBot || runningHeartbeatQuick) return
    setRunningHeartbeatQuick(true)
    try {
      const resp = await gatewayApi.runTaskBotHeartbeatNow(activeBot.id)
      toast.add({
        title: resp.run.status === "ok_silent" ? "巡检正常（已静默）" : "主动巡检已完成",
        description: resp.run.summary || resp.run.errorMessage,
        type: resp.run.status === "failed" ? "error" : "success",
      })
      await Promise.all([loadChat(activeBot.id, true), onRefreshBots()])
    } catch (err) {
      toast.add({
        title: "触发巡检失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setRunningHeartbeatQuick(false)
    }
  }

  const pendingTasks = (chatData?.activeTasks ?? []).filter(
    (t) => t.status === "awaiting_confirmation"
  )
  const waitingApprovals = React.useMemo((): ChatApprovalItem[] => {
    if (!activeBot || !chatData) return []
    const items: ChatApprovalItem[] = []
    const seenApprovalIds = new Set<string>()
    const thread = chatData.thread
    if (thread?.status === "waiting_approval") {
      const pending = thread.pendingApproval
      const isHumanBrowser = Boolean(
        pending &&
          (pending.requestMethod === "computer-use-human-input" ||
            pending.summary === "浏览器任务需要人工接管")
      )
      if (pending?.approvalId) seenApprovalIds.add(pending.approvalId)
      items.push({
        id: pending?.approvalId || `thread-${thread.id}`,
        actorName: activeBot.name,
        actorAvatar: activeBot.avatar,
        actorSeed: activeBot.id,
        reason:
          pending?.reason ||
          (isHumanBrowser
            ? "需要你接管浏览器完成当前操作"
            : "请求执行敏感操作，确认后继续"),
        summary: pending?.summary || "待审批操作",
        command: pending?.command,
        approveLabel: isHumanBrowser ? "同意并接管" : undefined,
        allowAlways: false,
        canResolve: Boolean(pending?.approvalId),
        onResolve: async (decision) => {
          if (!pending?.approvalId || decision === "always") return
          if (decision === "approved" && isHumanBrowser) {
            try {
              await computerUse.approveHumanInput(
                pending.approvalId,
                computerUse.snapshot?.sessionId,
                pending.sessionId
              )
              toast.add({
                title: "已同意并进入浏览器接管",
                type: "success",
              })
              await Promise.all([loadChat(activeBot.id, true), onRefreshBots()])
            } catch (err) {
              toast.add({
                title: "审批提交失败",
                description: err instanceof Error ? err.message : "请稍后重试",
                type: "error",
              })
            }
            return
          }
          await handleResolveBotApproval(
            activeBot.id,
            { kind: "chat", approvalId: pending.approvalId },
            decision
          )
        },
      })
    }
    for (const task of chatData.activeTasks ?? []) {
      if (task.status !== "waiting_approval") continue
      const pending = task.pendingApproval
      if (pending?.approvalId && seenApprovalIds.has(pending.approvalId)) continue
      if (pending?.approvalId) seenApprovalIds.add(pending.approvalId)
      items.push({
        id: pending?.approvalId || `task-${task.id}`,
        actorName: activeBot.name,
        actorAvatar: activeBot.avatar,
        actorSeed: activeBot.id,
        reason: task.title ? `任务「${task.title}」待你审批` : "请求执行敏感操作，确认后继续",
        summary: pending?.summary || "待审批操作",
        command: pending?.command,
        allowAlways: false,
        canResolve: Boolean(pending?.approvalId),
        onResolve: async (decision) => {
          if (!pending?.approvalId || decision === "always") return
          await handleResolveBotApproval(
            activeBot.id,
            { kind: "task", taskId: task.id, approvalId: pending.approvalId },
            decision
          )
        },
      })
    }
    return items
  }, [activeBot, chatData, computerUse, handleResolveBotApproval, loadChat, onRefreshBots])
  const waitingInputs = React.useMemo(() => {
    if (!activeBot || !chatData) return []
    const items: Array<{
      key: string
      kind: "chat" | "task"
      taskId?: string
      taskTitle?: string
      request: SessionInputRequest
    }> = []
    const seenIds = new Set<string>()
    const threadPending = chatData.thread?.pendingInput
    if (threadPending && (!threadPending.status || threadPending.status === "pending")) {
      seenIds.add(threadPending.id)
      items.push({
        key: `thread-${threadPending.id}`,
        kind: "chat",
        request: threadPending,
      })
    }
    for (const task of chatData.activeTasks ?? []) {
      const pending = task.pendingInput
      if (!pending || (pending.status && pending.status !== "pending")) continue
      if (seenIds.has(pending.id)) continue
      seenIds.add(pending.id)
      items.push({
        key: `task-${task.id}-${pending.id}`,
        kind: "task",
        taskId: task.id,
        taskTitle: task.title,
        request: pending,
      })
    }
    return items
  }, [activeBot, chatData])
  const live = chatData?.liveActivity
  const answeredTurns = React.useMemo(
    () => new Set(messages.filter(m => m.role === "assistant").map(m => m.processTurnId)),
    [messages]
  )
  const currentScheduleSummary = chatData?.scheduleSummary ?? activeBot?.scheduleSummary
  const currentHeartbeatState = chatData?.heartbeatState ?? activeBot?.heartbeatState
  const isWaitingApproval =
    chatData?.thread?.status === "waiting_approval" || waitingApprovals.length > 0
  const isWaitingInput =
    chatData?.thread?.status === "waiting_input" || waitingInputs.length > 0
  const hasLivePlan = Boolean(live?.plan && live.plan.steps.length > 0)

  // 待审批或待回答卡片出现时自动折叠计划面板让位
  React.useEffect(() => {
    const hasBlocking = waitingApprovals.length > 0 || waitingInputs.length > 0
    if (hasBlocking && !prevWaitingApprovalRef.current) {
      setPlanExpanded(false)
    }
    prevWaitingApprovalRef.current = hasBlocking
  }, [waitingApprovals.length, waitingInputs.length])

  React.useEffect(() => {
    if (!hasLivePlan) {
      setPlanExpanded(false)
    }
  }, [hasLivePlan])
  const isCurrentlyBusy =
    isTaskBotInterruptible(chatData, runningHeartbeatQuick) ||
    Boolean(currentHeartbeatState?.running) ||
    (currentScheduleSummary?.runningCount ?? 0) > 0
  const reedit = useMessageReedit({
    draft, setDraft, input: composerTextareaRef, blocked: sending || interrupting,
    target: activeBot ? `${activeBot.id}:${activeBotChatThread?.id ?? ""}` : undefined, running: isCurrentlyBusy,
    stop: async () => {
      if (!activeBot) return false
      const id = activeBot.id
      setInterrupting(true)
      try {
        const result = await gatewayApi.interruptTaskBotChat(id)
        if (!result.ok || activeBotIdRef.current !== id) return false
        setDeliveryReceipt(null)
        void Promise.all([loadChat(id, true), onRefreshBots()]).catch(() => {})
        return result.stoppedChat !== false || Boolean(result.stoppedTasks || result.stoppedHeartbeat || result.stoppedSchedules)
      } finally {
        if (activeBotIdRef.current === id) setInterrupting(false)
      }
    },
  })
  const isBusyForProjectSwitch =
    isCurrentlyBusy || (chatData?.thread?.queuedCount ?? 0) > 0

  const executeProjectSwitch = React.useCallback(
    async (
      action:
        | { kind: "bind"; project: TaskBotChatProjectOption }
        | { kind: "clear" },
      interruptRunning: boolean,
      openedFromModal: boolean,
    ) => {
      if (!activeBot) return
      const botIdSnapshot = activeBot.id
      const req = projectSwitchEpoch.begin()
      setSwitchingProject(true)
      setProjectSwitchError(null)
      try {
        const res = await gatewayApi.updateTaskBotChatProjectBinding(
          botIdSnapshot,
          action.kind === "bind"
            ? {
                mode: "bind",
                projectId: action.project.projectId,
                interruptRunning,
              }
            : {
                mode: "clear",
                interruptRunning,
              },
        )
        if (!req.isCurrent()) return
        setPendingProjectSwitch(null)
        setDeliveryReceipt(null)
        setPlanExpanded(false)
        patchChatThread(botIdSnapshot, res.thread)
        const nextProjectName =
          res.thread.effectiveMemoryProject?.status === "active"
            ? res.thread.effectiveMemoryProject.name ||
              (action.kind === "bind" ? action.project.name : undefined)
            : undefined
        toast.add({
          title: nextProjectName ? `已切换至「${nextProjectName}」` : "已切回无项目模式",
          type: "success",
          timeout: 3000,
        })
        await Promise.all([loadChat(botIdSnapshot, true), onRefreshBots()])
      } catch (err) {
        if (!req.isCurrent()) return
        if (err instanceof GatewayApiError && err.status === 409) {
          void loadChat(botIdSnapshot, true)
          setPendingProjectSwitch({ ...action, forceInterrupt: true })
          setProjectSwitchError(null)
          return
        }
        if (err instanceof GatewayApiError && (err.status === 403 || err.status === 404)) {
          setPendingProjectSwitch(null)
          setProjectCacheVersion((v) => v + 1)
          void loadChat(botIdSnapshot, true)
          toast.add({
            title: "所选项目已不可用",
            description: "请重新选择有权限的项目或切回无项目模式。",
            type: "warning",
          })
          return
        }
        const msg = err instanceof Error ? err.message : "切换项目失败，请稍后重试"
        if (openedFromModal) {
          setProjectSwitchError(msg)
        } else {
          toast.add({
            title: "切换项目失败",
            description: msg,
            type: "error",
          })
        }
      } finally {
        if (req.isCurrent()) setSwitchingProject(false)
      }
    },
    [activeBot, loadChat, onRefreshBots, patchChatThread, projectSwitchEpoch],
  )

  const handleRequestProjectSwitch = React.useCallback(
    (action: { kind: "bind"; project: TaskBotChatProjectOption } | { kind: "clear" }) => {
      if (!activeBot || switchingProject) return
      if (messages.length === 0 && !isBusyForProjectSwitch) {
        void executeProjectSwitch(action, false, false)
        return
      }
      setProjectSwitchError(null)
      setPendingProjectSwitch({ ...action, forceInterrupt: isBusyForProjectSwitch })
    },
    [activeBot, executeProjectSwitch, isBusyForProjectSwitch, messages.length, switchingProject],
  )

  const contextBoundaryLabel =
    effectiveMemoryProject?.status === "active" && effectiveMemoryProject.name
      ? `已切换至「${effectiveMemoryProject.name}」· 新上下文`
      : "已切回无项目模式 · 新上下文"

  React.useEffect(() => {
    if (prevRunningRef.current && !isCurrentlyBusy && chatData?.thread?.status !== "error") {
      setLastCompletedAt(Date.now())
      setDeliveryReceipt(null)
    }
    prevRunningRef.current = isCurrentlyBusy
  }, [isCurrentlyBusy, chatData?.thread?.status])

  const seenDirtyRevisionRef = React.useRef(dirtyRevision)
  const seenDirtyBotRevisionsRef = React.useRef<Record<string, number>>({})
  React.useEffect(() => {
    const globalDirty = dirtyRevision !== seenDirtyRevisionRef.current
    if (globalDirty) {
      seenDirtyRevisionRef.current = dirtyRevision
    }
    const botRev = selectedBotId ? dirtyBotRevisions?.[selectedBotId] ?? 0 : 0
    const botDirty =
      Boolean(selectedBotId) && botRev > (seenDirtyBotRevisionsRef.current[selectedBotId] ?? 0)
    if (botDirty && selectedBotId) {
      seenDirtyBotRevisionsRef.current[selectedBotId] = botRev
      onConsumeDirtyBot?.(selectedBotId)
    }
    if ((globalDirty || botDirty) && active && selectedBotId) {
      void loadChat(selectedBotId, true)
    }
  }, [active, dirtyRevision, dirtyBotRevisions, loadChat, onConsumeDirtyBot, selectedBotId])

  // 将当前选中智能体的对话/审批/巡检运行态即时回写至全局列表，让桌宠在发送瞬间无需等轮询即可切态。
  const activeBotStatsRef = React.useRef(activeBot?.stats)
  React.useLayoutEffect(() => {
    activeBotStatsRef.current = activeBot?.stats
  }, [activeBot?.stats])
  React.useEffect(() => {
    if (!onPatchBotStats || !selectedBotId) return
    const sendingForSelected = sending && sendingBotId === selectedBotId
    if (chatLoadedBotId === selectedBotId && chatData) {
      onPatchBotStats(
        selectedBotId,
        buildTaskBotLiveStatsPatch({
          chatData,
          sending: sendingForSelected,
          runningHeartbeatQuick,
          waitingApprovalsCount: waitingApprovals.length,
          waitingInputsCount: waitingInputs.length,
        })
      )
      return
    }
    if (sendingForSelected) {
      const prevStats = activeBotStatsRef.current
      onPatchBotStats(selectedBotId, {
        activeSummary: "正在思考与回复…",
        stats: {
          activeTasks: prevStats?.activeTasks ?? 0,
          awaitingConfirmation: prevStats?.awaitingConfirmation ?? 0,
          runningChatCount: 1,
          runningScheduleCount: prevStats?.runningScheduleCount ?? 0,
          pendingApprovalCount: prevStats?.pendingApprovalCount ?? 0,
          pendingInputCount: prevStats?.pendingInputCount ?? 0,
        },
      })
    }
  }, [
    onPatchBotStats,
    selectedBotId,
    chatLoadedBotId,
    chatData,
    sending,
    sendingBotId,
    runningHeartbeatQuick,
    waitingApprovals.length,
    waitingInputs.length,
  ])

  const lastMsgTime = messages[messages.length - 1]?.createdAt
  const lastInteractionAt = React.useMemo(() => {
    const parsed = lastMsgTime ? Date.parse(lastMsgTime) : NaN
    const candidates = [
      Number.isFinite(parsed) ? parsed : 0,
      justSentAt ?? 0,
      lastCompletedAt ?? 0,
    ]
    const maxTs = Math.max(...candidates)
    return maxTs > 0 ? maxTs : undefined
  }, [lastMsgTime, justSentAt, lastCompletedAt])
  const automationBadgeCount =
    (currentScheduleSummary?.activeCount ?? 0) + (activeBot?.heartbeat?.enabled ? 1 : 0)
  const automationRunning =
    (currentScheduleSummary?.runningCount ?? 0) > 0 || Boolean(currentHeartbeatState?.running)
  const activeSummary = activeBot?.activitySummary
  const activeLoadMeta = getLoadLevelMeta(activeSummary?.loadLevel ?? "idle")
  const activeTodayTotal = activeSummary?.todayTotal ?? 0
  const activeTodayDuration = activeSummary?.todayDurationMs ?? 0

  const handleToggleSidebarViewMode = React.useCallback(() => {
    setSidebarViewMode((prev) => {
      const next: TaskBotSidebarViewMode = prev === "grouped" ? "flat" : "grouped"
      writeTaskBotSidebarViewMode(next)
      return next
    })
  }, [])

  const handleToggleCollapsedGroup = React.useCallback((groupKey: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(groupKey)) next.delete(groupKey)
      else next.add(groupKey)
      writeTaskBotCollapsedGroups(next)
      return next
    })
  }, [])

  // 就地快打标：乐观刷新侧栏与标签池，按 botId 递增 mutationSeq 防止乱序回包覆盖，失败自动回滚。
  const handleQuickUpdateTags = React.useCallback(
    async (targetBotId: string, nextTagsRaw: string[]) => {
      const nextTags = normalizeTaskBotTagsLenient(nextTagsRaw)
      const inFlight = inFlightTagCountRef.current.get(targetBotId) ?? 0
      if (inFlight === 0) {
        const currentServerBot = sortedBots.find((b) => b.id === targetBotId)
        confirmedTagsByBotRef.current.set(
          targetBotId,
          normalizeTaskBotTagsLenient(currentServerBot?.tags)
        )
      }
      const seq = (tagMutationSeqRef.current.get(targetBotId) ?? 0) + 1
      tagMutationSeqRef.current.set(targetBotId, seq)
      inFlightTagCountRef.current.set(targetBotId, inFlight + 1)
      setTagPopoverError(null)
      setOptimisticTagsByBotId((prev) => ({ ...prev, [targetBotId]: nextTags }))
      onPatchBotTags?.(targetBotId, nextTags.length > 0 ? nextTags : undefined)
      if (activeBotIdRef.current === targetBotId) {
        setEditTags(nextTags)
      }
      try {
        const { bot } = await gatewayApi.updateTaskBot(targetBotId, {
          tags: nextTags.length > 0 ? nextTags : null,
        })
        if (tagMutationSeqRef.current.get(targetBotId) !== seq) return
        const confirmedTags = normalizeTaskBotTagsLenient(bot.tags)
        confirmedTagsByBotRef.current.set(targetBotId, confirmedTags)
        setOptimisticTagsByBotId((prev) => ({ ...prev, [targetBotId]: confirmedTags }))
        onPatchBotTags?.(
          targetBotId,
          confirmedTags.length > 0 ? confirmedTags : undefined
        )
        if (activeBotIdRef.current === targetBotId) {
          setEditTags(confirmedTags)
        }
      } catch (err) {
        if (tagMutationSeqRef.current.get(targetBotId) !== seq) return
        const rollbackTags = confirmedTagsByBotRef.current.get(targetBotId) ?? []
        const errMsg = formatTaskBotTagError(err)
        setOptimisticTagsByBotId((prev) => ({ ...prev, [targetBotId]: rollbackTags }))
        onPatchBotTags?.(
          targetBotId,
          rollbackTags.length > 0 ? rollbackTags : undefined
        )
        if (activeBotIdRef.current === targetBotId) {
          setEditTags(rollbackTags)
          setTagPopoverError(errMsg)
        }
        toast.add({
          title: "更新标签失败",
          description: errMsg,
          type: "error",
        })
      } finally {
        const cur = inFlightTagCountRef.current.get(targetBotId) ?? 1
        inFlightTagCountRef.current.set(targetBotId, Math.max(0, cur - 1))
      }
    },
    [onPatchBotTags, sortedBots]
  )

  if (workspaceMode === "model-groups") {
    return (
      <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
        <div className="flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-border/60 px-3">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger className="-ml-1 md:hidden" />
            <div role="tablist" aria-label="智能体管理视图" className="inline-flex items-center gap-1 rounded-lg bg-muted/55 p-1">
              <button
                type="button"
                role="tab"
                aria-selected="false"
                onClick={() => {
                  setWorkspaceMode("bots")
                  if (typeof window !== "undefined" && window.location.hash === "#taskbots/model-groups") {
                    window.history.replaceState(null, "", "#taskbots")
                  }
                }}
                className="rounded-md px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                智能体
              </button>
              <button type="button" role="tab" aria-selected="true" className="rounded-md bg-background px-3 py-1.5 text-xs font-medium text-foreground shadow-xs">模型分组</button>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => modelGroupActions?.refresh()}
              aria-label="刷新模型分组"
              title="刷新"
              disabled={!modelGroupActions}
            >
              <RefreshCwIcon />
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => modelGroupActions?.openBatchSwitch()}
              disabled={!modelGroupActions}
              className="hidden sm:inline-flex"
            >
              {t("按 Provider 换源")}
            </Button>
            <Button
              size="sm"
              onClick={() => modelGroupActions?.openCreate()}
              disabled={!modelGroupActions}
            >
              <PlusIcon data-icon="inline-start" /> 新建分组
            </Button>
          </div>
        </div>
        <TaskBotModelGroupsPanel
          active={active}
          bots={bots}
          catalog={catalog}
          loadingBots={loadingBots}
          onRefreshBots={onRefreshBots}
          onActionsReady={setModelGroupActions}
        />
      </div>
    )
  }

  return (
    <div className="relative flex h-full min-h-0 min-w-0 overflow-hidden">
      {/* 左侧小助手列表（窄屏进入详情后收起，避免横向溢出） */}
      <aside
        className={cn(
          "flex w-full shrink-0 flex-col border-r border-border/60 bg-sidebar/40 md:w-64",
          mobileShowDetail && activeBot ? "hidden md:flex" : "flex"
        )}
      >
        <div className="flex h-[52px] border-b border-border/60 shrink-0 items-center justify-between px-3">
          <div className="flex items-center gap-1.5">
            <SidebarTrigger className="-ml-1 md:hidden" />
            <h1 className="sr-only">智能体</h1>
            <div role="tablist" aria-label="智能体管理视图" className="inline-flex items-center gap-0.5 rounded-lg bg-muted/55 p-0.5">
              <button type="button" role="tab" aria-selected="true" className="rounded-md bg-background px-2.5 py-1 text-xs font-medium text-foreground shadow-xs">智能体</button>
              <button type="button" role="tab" aria-selected="false" onClick={() => setWorkspaceMode("model-groups")} className="rounded-md px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground">模型分组</button>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {hasSidebarTags && (
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={handleToggleSidebarViewMode}
                aria-label={sidebarViewMode === "grouped" ? "按活跃排序" : "按分组显示"}
                title={sidebarViewMode === "grouped" ? "切换为按活跃" : "切换为按分组"}
              >
                {sidebarViewMode === "grouped" ? <ListIcon /> : <LayersIcon />}
              </Button>
            )}
            {onOpenTemplatesView && (
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={() => onOpenTemplatesView({ tab: "roles" })}
                aria-label="人才市场"
                title="逛人才市场"
              >
                <StoreIcon />
              </Button>
            )}
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => {
                if (createOpen) {
                  requestCloseCreateDrawer()
                } else {
                  setCreateInitialMode("ai")
                  setCreateInitialRoleId(undefined)
                  setCreateDiscardAction(null)
                  setCreateOpen(true)
                }
              }}
              aria-label="新建智能体"
            >
              <PlusIcon />
            </Button>
          </div>
        </div>

        {(sidebarBots.length > 5 || hasSidebarTags) && (
          <div className="flex shrink-0 flex-col gap-1.5 px-2 pb-2">
            {sidebarBots.length > 5 && (
              <InputGroup className="h-8 bg-background">
                <InputGroupAddon align="inline-start">
                  <SearchIcon className="size-3.5 text-muted-foreground" />
                </InputGroupAddon>
                <InputGroupInput
                  value={sidebarSearchQuery}
                  onChange={(e) => setSidebarSearchQuery(e.target.value)}
                  placeholder="搜索名称、简介或标签"
                  aria-label="搜索智能体"
                  className="text-xs"
                />
                {sidebarSearchQuery && (
                  <InputGroupAddon align="inline-end">
                    <button
                      type="button"
                      onClick={() => setSidebarSearchQuery("")}
                      aria-label="清空搜索"
                      className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <XIcon className="size-3" />
                    </button>
                  </InputGroupAddon>
                )}
              </InputGroup>
            )}
            {hasSidebarTags && (
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setActiveTagFilter("")}
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-[11px] transition-colors",
                    !effectiveTagFilter
                      ? "bg-primary text-primary-foreground font-medium"
                      : "bg-muted/55 text-muted-foreground hover:text-foreground"
                  )}
                >
                  全部
                </button>
                {existingSidebarTagPool.map((item) => {
                  const selected =
                    effectiveTagFilter.toLowerCase() === item.tag.toLowerCase()
                  return (
                    <button
                      key={item.tag.toLowerCase()}
                      type="button"
                      onClick={() =>
                        setActiveTagFilter((prev) =>
                          prev.toLowerCase() === item.tag.toLowerCase() ? "" : item.tag
                        )
                      }
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] transition-colors",
                        selected
                          ? "bg-primary text-primary-foreground font-medium"
                          : "bg-muted/55 text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <span data-i18n-ignore="true">{item.tag}</span>
                    </button>
                  )
                })}
                {hasUngroupedBots && (
                  <button
                    type="button"
                    onClick={() =>
                      setActiveTagFilter((prev) =>
                        prev === TASKBOT_UNGROUPED_KEY ? "" : TASKBOT_UNGROUPED_KEY
                      )
                    }
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-[11px] transition-colors",
                      effectiveTagFilter === TASKBOT_UNGROUPED_KEY
                        ? "bg-primary text-primary-foreground font-medium"
                        : "bg-muted/55 text-muted-foreground hover:text-foreground"
                    )}
                  >
                    未分类
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <ScrollArea className="min-h-0 flex-1 px-2 pb-3">
          {loadingBots && sidebarBots.length === 0 ? (
            <div className="flex flex-col gap-2 p-2">
              <Skeleton className="h-12 w-full rounded-lg" />
              <Skeleton className="h-12 w-full rounded-lg" />
              <Skeleton className="h-12 w-full rounded-lg" />
            </div>
          ) : sidebarBots.length === 0 ? (
            <Empty className="border-0 py-10">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <BotIcon />
                </EmptyMedia>
                <EmptyTitle className="text-sm">暂无智能体</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : filteredSidebarBots.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-3 py-8 text-center">
              <p className="text-xs text-muted-foreground">没有匹配的智能体</p>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  setSidebarSearchQuery("")
                  setActiveTagFilter("")
                }}
              >
                重置筛选
              </Button>
            </div>
          ) : (() => {
            const renderBotSidebarRow = (bot: TaskBot) => {
              const active = bot.id === selectedBotId
              const chatAt = resolveTaskBotPrivateChatAt(bot)
              const subtitle = taskBotSubtitle(bot, isEnglish)
              const hasPendingConfirm = bot.enabled && (bot.stats?.awaitingConfirmation ?? 0) > 0
              const hasPendingInput = bot.enabled && (bot.stats?.pendingInputCount ?? 0) > 0
              const pinned = isBotPinned(bot)
              const pinLabel = pinned ? t("取消置顶") : t("置顶智能体")
              const PinAction = pinned ? PinOffIcon : PinIcon
              const pending = optimisticPins.has(bot.id)
              const togglePin = () => onTogglePin(bot)
              return (
                <ContextMenu key={bot.id}>
                  <ContextMenuTrigger render={<div className="group/pin relative" />}>
                    <button
                      type="button"
                      onClick={() => handleSelectBotWithGuard(bot.id)}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                        !bot.enabled && "opacity-60",
                        !active && pinned && "bg-muted/35",
                        active
                          ? "bg-accent text-accent-foreground"
                          : "text-foreground/80 hover:bg-accent/55"
                      )}
                    >
                      <div className="relative shrink-0">
                        <BotAvatar avatar={bot.avatar} seed={bot.id} size="md" />
                        {pinned && (
                          <span className="pointer-events-none absolute -right-0.5 -bottom-0.5 flex size-[15px] items-center justify-center rounded-full border border-border/80 bg-background text-primary shadow-xs">
                            <PinIcon aria-hidden="true" className="size-2.5 fill-current" />
                          </span>
                        )}
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <div className="flex items-center justify-between gap-1.5 pointer-fine:group-hover/pin:pr-6 pointer-fine:group-focus-within/pin:pr-6">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-sm font-medium">{bot.name}</span>
                            {hasRunningAutomation(bot) && (
                              <span
                                className="size-2 shrink-0 animate-pulse rounded-full bg-success"
                                title={isEnglish ? "Scheduled task or patrol running" : "定时任务或主动巡检运行中"}
                              />
                            )}
                            {hasPendingInput ? (
                              <Badge
                                variant="warning"
                                data-testid={`sidebar-taskbot-pending-input-${bot.id}`}
                                className="h-4 shrink-0 px-1.5 text-[10px] font-semibold"
                              >
                                待回答
                              </Badge>
                            ) : (
                              hasPendingConfirm && (
                                <span
                                  className="size-2 shrink-0 rounded-full bg-warning"
                                  title="有待确认方案"
                                />
                              )
                            )}
                          </div>
                          {chatAt && (
                            <span
                              className="shrink-0 text-[11px] text-muted-foreground tabular-nums"
                              title={(isEnglish ? "Last chat: " : "上次私聊：") + new Date(chatAt).toLocaleString(getConsoleDateLocale())}
                            >
                              {formatRelativeActiveTime(chatAt, sidebarNowMs)}
                            </span>
                          )}
                        </div>
                        {subtitle.text ? (
                          <div className="flex min-w-0">
                            <span
                              className={cn("min-w-0 flex-1 truncate text-xs leading-4", subtitle.tone)}
                              title={subtitle.text.length > 120 ? subtitle.text.slice(0, 120) + "…" : subtitle.text}
                            >
                              {subtitle.text}
                            </span>
                          </div>
                        ) : (
                          <span className="flex min-w-0 items-center gap-1 text-xs leading-4 text-muted-foreground">
                            <ModelBrandIcon modelId={bot.model} provider={bot.provider} size={12} />
                            <span className="truncate">{[bot.provider, bot.model].filter(Boolean).join(" · ")}</span>
                          </span>
                        )}
                      </div>
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={pending}
                      aria-label={pinLabel}
                      title={pinLabel}
                      className={cn(
                        "pointer-events-none absolute top-1.5 right-1.5 opacity-0 transition-opacity duration-150 pointer-coarse:hidden",
                        "pointer-fine:group-hover/pin:pointer-events-auto pointer-fine:group-hover/pin:opacity-100",
                        "pointer-fine:group-focus-within/pin:pointer-events-auto pointer-fine:group-focus-within/pin:opacity-100",
                        "focus-visible:pointer-events-auto focus-visible:opacity-100",
                        pinned ? "text-primary" : "text-muted-foreground hover:text-foreground"
                      )}
                      onClick={togglePin}
                    >
                      <PinAction className="size-3.5" />
                    </Button>
                  </ContextMenuTrigger>
                  <ContextMenuContent className="min-w-36">
                    <ContextMenuItem disabled={pending} onClick={togglePin}>
                      <PinAction />
                      {pinLabel}
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              )
            }

            const searching = sidebarSearchQuery.trim().length > 0
            const flat = !hasSidebarTags || sidebarViewMode === "flat"
            const showDivider = pinnedBots.length > 0 &&
              (flat ? regularBots.length > 0 : sidebarTagGroups.length > 0)
            return (
              <div className={cn("flex flex-col", flat ? "gap-1" : "gap-2")}>
                {pinnedBots.map(renderBotSidebarRow)}
                {showDivider && <div className="mx-2 my-1 h-px bg-border/60" aria-hidden="true" />}
                {flat ? regularBots.map(renderBotSidebarRow) : sidebarTagGroups.map((group) => {
                  const isCollapsed = !searching && collapsedGroups.has(group.key)
                  return (
                    <div key={group.key} className="flex flex-col gap-0.5">
                      <button
                        type="button"
                        aria-expanded={!isCollapsed}
                        onClick={() => handleToggleCollapsedGroup(group.key)}
                        className="flex items-center justify-between gap-1.5 rounded-md px-2 py-1 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
                      >
                        <span className="flex min-w-0 items-center gap-1">
                          {isCollapsed ? (
                            <ChevronRightIcon className="size-3.5 shrink-0" />
                          ) : (
                            <ChevronDownIcon className="size-3.5 shrink-0" />
                          )}
                          <span
                            data-i18n-ignore={group.isUngrouped ? undefined : "true"}
                            className="truncate"
                          >
                            {group.label}
                          </span>
                          <span className="shrink-0 opacity-70 tabular-nums">
                            {group.bots.length}
                          </span>
                        </span>
                        {isCollapsed && (group.waitingCount > 0 || group.runningCount > 0) && (
                          <span className="flex shrink-0 items-center gap-1">
                            {group.waitingCount > 0 && (
                              <Badge
                                variant="warning"
                                className="h-4 px-1.5 text-[10px] font-semibold tabular-nums"
                              >
                                {group.waitingCount}
                              </Badge>
                            )}
                            {group.runningCount > 0 && (
                              <span
                                className="size-2 shrink-0 animate-pulse rounded-full bg-success"
                                title="组内有智能体运行中"
                              />
                            )}
                          </span>
                        )}
                      </button>
                      {!isCollapsed && (
                        <div className="flex flex-col gap-1">
                          {group.bots.map(renderBotSidebarRow)}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          })()}
        </ScrollArea>
      </aside>

      {/* 右侧主区 */}
      <section
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col bg-background",
          mobileShowDetail && activeBot ? "flex" : "hidden md:flex"
        )}
      >
        {!activeBot ? (
          sortedBots.length === 0 && !loadingBots ? (
            <div className="flex min-h-0 flex-1 overflow-y-auto">
              <TaskBotEmptyTemplateGuide
                hasEnabledProvider={hasEnabledProvider}
                onOpenProviders={onOpenProviders}
                onSelectBlueprintId={(bpId) => setApplyBlueprintId(bpId)}
                onSelectRoleId={(roleId) => {
                  setCreateInitialMode("template")
                  setCreateInitialRoleId(roleId)
                  setCreateDiscardAction(null)
                  setCreateOpen(true)
                }}
                onOpenTemplateLibrary={() =>
                  onOpenTemplatesView?.({ tab: "roles" })
                }
                onOpenManualCreate={() => {
                  setCreateInitialMode("ai")
                  setCreateInitialRoleId(undefined)
                  setCreateDiscardAction(null)
                  setCreateOpen(true)
                }}
              />
            </div>
          ) : (
            <Empty className="m-auto border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <BotIcon />
                </EmptyMedia>
                <EmptyTitle>选择一个智能体</EmptyTitle>
              </EmptyHeader>
            </Empty>
          )
        ) : (
          <>
            <header className="flex min-h-[52px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-2 md:px-6 xl:flex-nowrap xl:gap-4">
              <div className="flex min-w-0 items-center gap-2 md:gap-3">
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className="-ml-1 shrink-0 md:hidden"
                  aria-label="返回智能体列表"
                  onClick={() => setMobileShowDetail(false)}
                >
                  <ArrowLeftIcon />
                </Button>
                <BotAvatar avatar={activeBot.avatar} seed={activeBot.id} size="md" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="truncate text-base font-semibold leading-[1.35] tracking-[-0.01em]">{activeBot.name}</h2>
                    <button
                      type="button"
                      onClick={() => setSubTab("worklog")}
                      title="点击查看今日工作负荷与工作流水"
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1.5 rounded-full bg-muted/55 px-2 py-0.5 text-[11px] font-medium transition-colors hover:bg-muted tabular-nums",
                        activeTodayTotal > 0 && activeLoadMeta.textClass !== "text-foreground"
                          ? activeLoadMeta.textClass
                          : "text-muted-foreground"
                      )}
                    >
                      <span className={cn("size-1.5 rounded-full", activeLoadMeta.dotClass)} />
                      {activeTodayTotal > 0 ? (
                        isEnglish ? (
                          <span data-i18n-ignore="true">
                            {t(activeLoadMeta.label)} · {activeTodayTotal}{" "}
                            <span className="hidden sm:inline">
                              {activeTodayTotal === 1 ? "run" : "runs"} ·{" "}
                              {formatDurationShortMinutes(activeTodayDuration)}
                            </span>
                          </span>
                        ) : (
                          <>
                            <span>
                              {activeLoadMeta.label} · {activeTodayTotal}
                            </span>
                            <span className="hidden sm:inline">
                              次 · {formatDurationShortMinutes(activeTodayDuration)}
                            </span>
                          </>
                        )
                      ) : (
                        <span>今日空闲</span>
                      )}
                    </button>
                    <TaskBotTagPopover
                      botId={activeBot.id}
                      tags={activeBot.tags}
                      allBots={sidebarBots}
                      errorText={tagPopoverError}
                      onClearError={() => setTagPopoverError(null)}
                      onUpdateTags={(id, nextTags) => void handleQuickUpdateTags(id, nextTags)}
                    />
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {activeBot.workspacePath || activeBot.id}
                  </p>
                </div>
              </div>

              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                <ComputerUseTriggerButton
                  capabilityStatus={computerUse.capabilityStatus}
                  open={browserOpen}
                  status={computerUse.snapshot?.status}
                  unreadFailed={computerUse.unreadFailed}
                  onToggle={() => {
                    if (browserOpen) {
                      computerUse.notifyUserCollapsed()
                      setBrowserOpen(false)
                    } else {
                      openBrowserPanel()
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="shrink-0"
                  onClick={() => {
                    setFilesInitialTarget(null)
                    setFilesSheetOpen(true)
                  }}
                  title="查看和下载该智能体的工作区或专属目录文件"
                >
                  <FolderOpenIcon data-icon="inline-start" />
                  文件
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="shrink-0"
                  onClick={() =>
                    setSaveRoleTarget({
                      kind: "role",
                      botId: activeBot.id,
                      botName: activeBot.name,
                    })
                  }
                  title="存为可复用的专家角色"
                >
                  <BookmarkPlusIcon data-icon="inline-start" />
                  存为专家角色
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t("智能体操作")} />}>
                    <EllipsisIcon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuGroup>
                      <DropdownMenuItem disabled={optimisticPins.has(activeBot.id)} onClick={() => onTogglePin(activeBot)}>
                        {isBotPinned(activeBot) ? <PinOffIcon /> : <PinIcon />}
                        {isBotPinned(activeBot) ? t("取消置顶") : t("置顶智能体")}
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
                <Tabs
                  value={subTab}
                  onValueChange={(v) => setSubTab(v as SubTab)}
                  className="min-w-0 max-w-full"
                >
                  <TabsList className="max-w-full justify-start overflow-x-auto overflow-y-hidden no-scrollbar">
                    <TabsTrigger value="chat" className="shrink-0">
                      对话
                      {(pendingTasks.length > 0 ||
                        waitingApprovals.length > 0 ||
                        waitingInputs.length > 0) && (
                        waitingApprovals.length > 0 || waitingInputs.length > 0 ? (
                          <Badge variant="warning">{pendingTasks.length + waitingApprovals.length + waitingInputs.length}</Badge>
                        ) : (
                          <MetaText>{pendingTasks.length}</MetaText>
                        )
                      )}
                    </TabsTrigger>
                    <TabsTrigger value="worklog" className="shrink-0 gap-1">
                      工作流水
                      {(activeSummary?.todayFailed ?? 0) > 0 && (
                        <span className="size-1.5 rounded-full bg-destructive" title="今日存在失败记录" />
                      )}
                    </TabsTrigger>
                    <TabsTrigger value="automation" className="shrink-0 gap-1">
                      巡检与定时
                      {automationRunning ? (
                        <span className="size-1.5 animate-pulse rounded-full bg-success" />
                      ) : automationBadgeCount > 0 ? (
                        <MetaText>{automationBadgeCount}</MetaText>
                      ) : null}
                    </TabsTrigger>
                    <TabsTrigger value="brain" className="shrink-0">记忆与人格</TabsTrigger>
                    <TabsTrigger value="settings" className="shrink-0">配置</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
            </header>

            <MissingSkillsNoticeBanner
              items={missingSkillsByBot[activeBot.id] ?? []}
              targetScope="bot"
              targetId={activeBot.id}
              botId={activeBot.id}
              onOpenSkills={onOpenSkills}
              onInstalled={() => void onRefreshBots()}
              onDismiss={() =>
                setMissingSkillsByBot((prev) => {
                  const next = { ...prev }
                  delete next[activeBot.id]
                  return next
                })
              }
            />

            {subTab === "chat" && (
              <>
                <TargetScheduleStatusStrip
                  summary={currentScheduleSummary}
                  heartbeatConfig={activeBot.heartbeat}
                  heartbeatState={currentHeartbeatState}
                  onOpenManage={() => setSubTab("automation")}
                  onRunHeartbeatNow={() => void handleQuickRunHeartbeat()}
                  runningHeartbeatNow={runningHeartbeatQuick}
                />
                <div className="relative min-h-0 flex-1">
                  <TaskBotCompanionCard
                    bot={activeBot}
                    active={active && subTab === "chat"}
                    threadStatus={chatData?.thread?.status}
                    liveActivity={live}
                    pendingCount={pendingTasks.length}
                    heartbeatState={currentHeartbeatState}
                    scheduleSummary={currentScheduleSummary}
                    justSentAt={justSentAt}
                    lastCompletedAt={lastCompletedAt}
                    lastInteractionAt={lastInteractionAt}
                  />
                  {/* 滚动位置完全交由 useTailMessageScroller 统一管理，关闭原语锚点吸顶避免新消息把页面弹回开头 */}
                  <EditMessageContext.Provider value={reedit.action}>
              <MessageScrollerProvider key={activeBot.id} autoScroll={false}>
                    <MessageScroller>
                      <MessageScrollerViewport
                        ref={chatViewportRef}
                        preserveScrollOnPrepend={false}
                        className="px-5 py-4 [overflow-anchor:none]"
                      >
                        <MessageScrollerContent className="mx-auto w-full max-w-3xl gap-5">
                          {messages.length > 0 && (
                            <div
                              ref={chatOlderSentinelRef}
                              aria-hidden="true"
                              className="h-px w-full shrink-0"
                            />
                          )}
                          {loadingOlderMessages ? (
                            <Marker variant="separator" className="py-1 text-xs">
                              <MarkerIcon>
                                <Spinner />
                              </MarkerIcon>
                              <MarkerContent>正在加载更早消息…</MarkerContent>
                            </Marker>
                          ) : hasMoreMessages ? (
                            <Marker variant="separator" className="py-1 text-xs">
                              <MarkerContent>
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => void handleLoadOlderMessages()}
                                >
                                  {olderLoadError ? "加载失败，点击重试" : "加载更早消息"}
                                </Button>
                              </MarkerContent>
                            </Marker>
                          ) : loadedOlderMessages && messages.length > 0 ? (
                            <Marker variant="separator" className="py-1 text-xs">
                              <MarkerContent>已加载全部历史</MarkerContent>
                            </Marker>
                          ) : null}
                          {loadingChat && messages.length === 0 ? (
                            <div className="flex flex-col gap-4 py-4">
                              <Skeleton className="h-14 w-2/3 rounded-xl" />
                              <Skeleton className="ml-auto h-12 w-1/2 rounded-xl" />
                            </div>
                          ) : messages.length === 0 ? (
                            <Empty className="my-auto border-0 py-14">
                              <EmptyHeader>
                                <BotAvatar avatar={activeBot.avatar} seed={activeBot.id} size="xl" />
                                <EmptyTitle>{activeBot.name}</EmptyTitle>
                                <EmptyDescription>
                                  {activeBot.description || "直接输入问题或研发指令，开始对话。"}
                                </EmptyDescription>
                                {effectiveMemoryProject?.status === "none" &&
                                  knownProjectsCount !== 0 && (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="mt-2"
                                      onClick={() => setProjectPickerOpen(true)}
                                    >
                                      <FolderGit2Icon data-icon="inline-start" />
                                      选择关联项目
                                    </Button>
                                  )}
                              </EmptyHeader>
                            </Empty>
                          ) : (
                            messages.map((msg) => {
                              if (msg.groupCallback) {
                                return (
                                  <MessageScrollerItem key={msg.id} messageId={msg.id}>
                                    <GroupCallbackReceipt meta={msg.groupCallback} content={msg.content}
                                      onOpenArtifact={async (_, { source, file }) => {
                                        const matched = matchFileViewers(source.fileName, userPluginsRef.current)
                                        const preferred = resolvePreferredViewer(source.fileName, matched.enabledMatches)
                                        if (!preferred && file.previewKind === "binary") {
                                          await source.downloadOriginal()
                                          return
                                        }
                                        setPluginViewerModal({ source, viewerKey: preferred?.key, mode: preferred ? "canvas" : "source" })
                                      }}
                                      onJump={onJumpToGroupMessage ?? handleJumpToDispatchGroup} />
                                  </MessageScrollerItem>
                                )
                              }
                              const isUser = msg.role === "user"
                              const isResetBoundary =
                                activeBotChatThread?.contextResetBeforeMessageId === msg.id
                              return (
                                <React.Fragment key={msg.id}>
                                  <MessageScrollerItem messageId={msg.id}>
                                  <Message align={isUser ? "end" : "start"}>
                                    {!isUser && (
                                      <MessageAvatar className="self-start rounded-lg bg-transparent">
                                        <BotAvatar
                                          avatar={activeBot.avatar}
                                          seed={activeBot.id}
                                          size="sm"
                                          preferStatic
                                        />
                                      </MessageAvatar>
                                    )}
                                    <MessageContent className="gap-1">
                                      {(() => {
                                        const resolvedModel = !isUser ? msg.model : undefined
                                        const resolvedProvider = !isUser ? msg.provider : undefined
                                        const resolvedEffortLabel = !isUser
                                          ? formatReasoningEffortLabel(msg.reasoningEffort)
                                          : ""
                                        const msgUsage = !isUser ? normalizeMessageUsage(msg.usage) : null
                                        const compactTok = formatCompactTokenCount(msgUsage?.totalTokens)
                                        const hasSpeed =
                                          typeof msgUsage?.tokensPerSecond === "number" &&
                                          Number.isFinite(msgUsage.tokensPerSecond) &&
                                          msgUsage.tokensPerSecond > 0
                                        return (
                                          <MessageHeader className="flex-wrap gap-x-2 gap-y-0.5 px-0">
                                            <span>{isUser ? "我" : activeBot.name}</span>
                                            {msg.sourceLabel && (
                                              <MetaText>{msg.sourceLabel}</MetaText>
                                            )}
                                            {!isUser && (resolvedModel || resolvedProvider) && (
                                              <span className="inline-flex items-center gap-1 text-muted-foreground/85">
                                                <ModelBrandIcon
                                                  provider={resolvedProvider}
                                                  modelId={resolvedModel}
                                                  size={12}
                                                />
                                                <span data-i18n-ignore="true" className="font-mono text-[11px]">
                                                  {resolvedModel || resolvedProvider}
                                                  {resolvedEffortLabel ? ` · ${resolvedEffortLabel}` : ""}
                                                </span>
                                              </span>
                                            )}
                                            {!isUser && msgUsage && compactTok && (
                                              <span
                                                className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-muted-foreground/80"
                                                title={buildMessageUsageTitle(msgUsage, t)}
                                              >
                                                <span>{compactTok} tok</span>
                                                {hasSpeed && (
                                                  <span className="text-muted-foreground/70">
                                                    · {msgUsage.tokensPerSecond!.toFixed(1)} tok/s
                                                  </span>
                                                )}
                                              </span>
                                            )}
                                            <span className="text-muted-foreground/70 tabular-nums">
                                              {formatTime(msg.createdAt)}
                                            </span>
                                          </MessageHeader>
                                        )
                                      })()}
                                      {msg.role === "assistant" && msg.processTurnId && msg.processTurnId !== live?.processTurnId && (
                                        <TaskBotProcessView book={processes} turnId={msg.processTurnId} answer={msg.content} />
                                      )}
                                      {!isUser && msg.plan && msg.plan.steps.length > 0 && (
                                        <MessagePlanArchiveBar plan={msg.plan} />
                                      )}
                                      {msg.content.trim().length > 0 && (
                                        <Bubble
                                          variant={isUser ? "secondary" : "ghost"}
                                          align={isUser ? "end" : "start"}
                                          className={cn(!isUser && "max-w-full")}
                                        >
                                          <BubbleContent className={cn(!isUser && "w-full")}>
                                            <MarkdownContent
                                              imageBotId={activeBot?.id}
                                              content={msg.content}
                                              onOpenFileLink={handleOpenBotFileLink}
                                              renderFileLink={renderBotFileLink}
                                            />
                                          </BubbleContent>
                                        </Bubble>
                                      )}
                                      {Array.isArray(msg.attachments) &&
                                        msg.attachments.length > 0 && (
                                          <BotMessageAttachments
                                            scopeId={activeBot.id}
                                            sourcePrefix="tb-att"
                                            attachments={msg.attachments}
                                            align={isUser ? "end" : "start"}
                                            getCachedImageUrl={getCachedTaskBotAttachmentBlobUrl}
                                            loadImageUrl={loadTaskBotAttachmentBlobUrl}
                                            downloadAttachment={gatewayApi.downloadTaskBotAttachment}
                                            onPreviewImage={(url, name) =>
                                              setPreviewImage({ url, name })
                                            }
                                            onOpenFile={openPluginViewerModal}
                                          />
                                        )}
                                      {!isUser && Array.isArray(msg.groupDispatches) && msg.groupDispatches.length > 0 && (
                                        <TaskBotGroupDispatchCards
                                          botId={activeBot.id}
                                          messageId={msg.id}
                                          proposals={msg.groupDispatches}
                                          messageAttachments={msg.attachments}
                                          groups={dispatchGroups ?? []}
                                          onProposalUpdated={handleProposalUpdated}
                                          onOpenDispatchPicker={openDispatchPickerForProposal}
                                          onOpenGroup={handleJumpToDispatchGroup}
                                        />
                                      )}
                                      {!isUser && msg.memoryTrace && (
                                        <MemoryRecallTraceBar trace={msg.memoryTrace} />
                                      )}
                                      {!isUser && msg.memoryCapture && (
                                        <ChatMemoryCaptureCapsule event={msg.memoryCapture} />
                                      )}
                                      {(msg.content.trim().length > 0 ||
                                        (Array.isArray(msg.attachments) && msg.attachments.length > 0)) && (
                                        <div
                                          data-slot="message-actions"
                                          className="flex flex-wrap items-center gap-1 pt-0.5 opacity-80 transition-opacity focus-within:opacity-100 sm:opacity-50 sm:group-hover/message:opacity-100 sm:hover:opacity-100"
                                        >
                                          <CopyMessageAction text={msg.content} />
                                          {isUser && <EditMessageAction text={msg.content} />}
                                          {msg.content.trim().length > 0 && (
                                            <Button
                                              type="button"
                                              size="xs"
                                              variant="ghost"
                                              className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                                              onClick={() =>
                                                setRememberTarget({
                                                  rawText: msg.content,
                                                  messageId: msg.id,
                                                })
                                              }
                                            >
                                              <BookmarkPlusIcon className="size-3" />
                                              记住此结论
                                            </Button>
                                          )}
                                          <Button
                                            type="button"
                                            size="xs"
                                            variant="ghost"
                                            className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                                            onClick={(e) =>
                                              setDispatchTarget({
                                                draftKey: `msg:${msg.id}`,
                                                savedDraft: dispatchDraftsRef.current.get(`msg:${msg.id}`),
                                                triggerSource: "manual",
                                                anchorEl: e.currentTarget,
                                                messageId: msg.id,
                                                content: msg.content,
                                                attachments: msg.attachments,
                                              })
                                            }
                                          >
                                            <SendIcon className="size-3" />
                                            转发到协作群
                                          </Button>
                                        </div>
                                      )}
                                    </MessageContent>
                                  </Message>
                                  {isUser && msg.processTurnId && msg.processTurnId !== live?.processTurnId && !answeredTurns.has(msg.processTurnId) && (
                                    <TaskBotProcessView book={processes} turnId={msg.processTurnId} />
                                  )}
                                </MessageScrollerItem>
                                {isResetBoundary && (
                                  <MessageScrollerItem messageId={`ctx-reset-${msg.id}`}>
                                    <Marker
                                      variant="separator"
                                      className="my-3 px-2 text-xs text-muted-foreground"
                                    >
                                      <MarkerContent>{contextBoundaryLabel}</MarkerContent>
                                    </Marker>
                                  </MessageScrollerItem>
                                )}
                                </React.Fragment>
                              )
                            })
                          )}

                          {/* 待确认任务条 */}
                          {pendingTasks.map((task) => (
                            <MessageScrollerItem key={task.id} messageId={`pending-${task.id}`}>
                              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/60 px-4 py-3">
                                <div className="flex min-w-0 flex-col gap-0.5">
                                  <span className="text-xs text-muted-foreground">待确认方案</span>
                                  <span className="truncate text-sm font-medium">{task.title}</span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <Button
                                    size="xs"
                                    onClick={() => handleTaskAction(task.id, "confirm")}
                                  >
                                    <CheckIcon data-icon="inline-start" />
                                    确认执行
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="secondary"
                                    onClick={() => handleTaskAction(task.id, "revise")}
                                  >
                                    <RotateCcwIcon data-icon="inline-start" />
                                    退回修改
                                  </Button>
                                  {canReplayTaskWebhook(activeBot, task) && (
                                    <Button
                                      size="xs"
                                      variant="outline"
                                      disabled={replayingTaskId === task.id}
                                      onClick={() => void handleReplayPendingTaskWebhook(task.id)}
                                    >
                                      {replayingTaskId === task.id ? (
                                        <Spinner data-icon="inline-start" />
                                      ) : (
                                        <RotateCcwIcon data-icon="inline-start" />
                                      )}
                                      重放 Webhook
                                    </Button>
                                  )}
                                </div>
                              </div>
                            </MessageScrollerItem>
                          ))}

                          {/* 实时执行 Trace */}
                          {live && (
                            <MessageScrollerItem messageId="taskbot-live">
                              <div className="flex flex-col gap-2 rounded-xl bg-muted/50 px-4 py-3">
                                <div className="flex items-start gap-2 text-sm font-medium text-foreground">
                                  <Spinner className="mt-0.5 size-3.5 shrink-0" />
                                  <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                                    {live.processTurnId || live.steps?.length ? activeBot.name : live.label || (isEnglish ? "Working…" : "正在处理中…")}
                                  </span>
                                </div>
                                {live.processTurnId ? (
                                  <TaskBotProcessView book={processes} live turnId={live.processTurnId} />
                                ) : (
                                  <>
                                    {live.steps?.map((step, i) => (
                                      <TraceLiveStepRow
                                        wrap
                                        key={step.id || i}
                                        cacheKey={`tb:${activeBot.id}:${live.taskId || live.kind}:${step.id || i}`}
                                        title={step.title}
                                        status={step.status}
                                        explicitTime={step.at || step.time || step.timestamp}
                                        fallbackIso={live.updatedAt}
                                      />
                                    ))}
                                    {live.reasoning && live.reasoning !== live.preview && (
                                      <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{live.reasoning}</p>
                                    )}
                                    {live.preview && <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{live.preview}</p>}
                                  </>
                                )}
                              </div>
                            </MessageScrollerItem>
                          )}
                        </MessageScrollerContent>
                      </MessageScrollerViewport>
                      <MessageScrollerButton />
                    </MessageScroller>
                  </MessageScrollerProvider>
              </EditMessageContext.Provider>
                </div>

                <div className="mx-auto w-full max-w-3xl shrink-0 px-5 pt-1 pb-4 space-y-2">
                  {forgetQuery && activeBot && (
                    <ChatForgetCandidatesCapsule
                      query={forgetQuery}
                      channel="session"
                      botId={activeBot.id}
                      projectId={effectiveProjectId}
                      onDismiss={() => setForgetQuery(null)}
                    />
                  )}
                  <ChatRememberDialog
                    open={Boolean(rememberTarget)}
                    initialRawText={rememberTarget?.rawText ?? ""}
                    channel="session"
                    botId={activeBot?.id}
                    projectId={effectiveProjectId}
                    messageId={rememberTarget?.messageId}
                    onOpenChange={(open) => {
                      if (!open) setRememberTarget(null)
                    }}
                  />
                  <TaskBotGroupDispatchPopover
                    open={Boolean(dispatchTarget)}
                    botId={activeBot?.id}
                    threadId={activeBotChatThread?.id}
                    target={dispatchTarget}
                    cachedGroups={dispatchGroups}
                    loadGroups={loadDispatchGroups}
                    savedDraft={dispatchTarget?.savedDraft ?? null}
                    scrollContainerRef={chatViewportRef}
                    onSaveDraft={saveDispatchDraft}
                    onClearDraft={clearDispatchDraft}
                    onGroupsLoaded={handleGroupsLoaded}
                    onProposalUpdated={handleProposalUpdated}
                    onOpenGroup={handleJumpToDispatchGroup}
                    onOpenChange={handleDispatchOpenChange}
                  />
                  <ComputerUseInlineCard
                    capabilityStatus={computerUse.capabilityStatus}
                    open={browserOpen}
                    snapshot={computerUse.snapshot}
                    onViewScreen={openBrowserPanel}
                    onTakeoverAndOpen={computerUse.openAndTakeover}
                  />
                  {waitingInputs.length > 0 && (
                    <div className="flex flex-col gap-2">
                      {waitingInputs.map((item) => (
                        <SessionInputRequestCard
                          key={item.request.id}
                          request={item.request}
                          actorName={activeBot.name}
                          badgeLabel="待你回答"
                          contextLabel={item.kind === "task" ? item.taskTitle : undefined}
                          onSubmitResolve={async (requestId, answers, opts) => {
                            if (item.kind === "task" && item.taskId) {
                              await gatewayApi.resolveTaskBotTaskInput(
                                activeBot.id,
                                item.taskId,
                                requestId,
                                answers,
                                opts
                              )
                            } else {
                              await gatewayApi.resolveTaskBotChatInput(
                                activeBot.id,
                                requestId,
                                answers,
                                opts
                              )
                            }
                          }}
                          onResolved={async () => {
                            await Promise.all([loadChat(activeBot.id, true), onRefreshBots()])
                          }}
                        />
                      ))}
                    </div>
                  )}
                  <ChatApprovalBar items={waitingApprovals} />
                  {deliveryReceipt && (
                    <div
                      role="status"
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs",
                        deliveryReceipt.tone === "info"
                          ? "bg-primary/10 text-primary"
                          : "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium">{t(deliveryReceipt.text)}</span>
                        {typeof deliveryReceipt.queuedCount === "number" &&
                          deliveryReceipt.queuedCount > 0 && (
                            <span className="shrink-0 opacity-80">
                              {t(`等待排队：${deliveryReceipt.queuedCount} 条`)}
                            </span>
                          )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setDeliveryReceipt(null)}
                        aria-label={t("关闭提示")}
                        className="shrink-0 rounded-md p-0.5 opacity-70 transition-opacity hover:opacity-100"
                      >
                        <XIcon className="size-3.5" />
                      </button>
                    </div>
                  )}
                  <TaskBotLivePlanDock
                    plan={live?.plan}
                    open={planExpanded}
                    onOpenChange={setPlanExpanded}
                  />
                  {isProjectBindingInvalid && (
                    <Alert
                      ref={invalidProjectAlertRef}
                      variant="warning"
                      aria-live="polite"
                      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 [&>svg]:text-warning-foreground"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2">
                        <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
                        <AlertDescription className="min-w-0 text-xs text-warning-foreground">
                          {effectiveMemoryProject?.invalidReason === "project_forbidden"
                            ? effectiveMemoryProject.name
                              ? `无权访问原关联项目「${effectiveMemoryProject.name}」，已暂停加载该项目记忆。`
                              : "无权访问原关联项目，已暂停加载该项目记忆。"
                            : "原关联项目已不可用，已暂停加载该项目记忆。"}
                        </AlertDescription>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={switchingProject}
                          className="border-warning-border bg-card text-foreground"
                          onClick={() => {
                            setProjectCacheVersion((v) => v + 1)
                            setProjectPickerOpen(true)
                          }}
                        >
                          重新选择
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={switchingProject}
                          className="text-warning-foreground hover:bg-warning-border/25"
                          onClick={() => handleRequestProjectSwitch({ kind: "clear" })}
                        >
                          切回无项目
                        </Button>
                      </div>
                    </Alert>
                  )}
                  <PendingAttachmentsStrip
                    files={pendingFiles}
                    onRemove={(idx, removedFile) => {
                      setPreviewImage((prev) =>
                        prev?.pendingFile === removedFile ? null : prev
                      )
                      setPendingFiles((prev) => prev.filter((_, i) => i !== idx))
                    }}
                    onPreviewImage={(payload) =>
                      setPreviewImage({
                        url: payload.url,
                        name: payload.name,
                        pendingFile: payload.file,
                      })
                    }
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="sr-only"
                    tabIndex={-1}
                    onChange={(e) => {
                      if (e.target.files) appendFiles(e.target.files)
                      e.target.value = ""
                    }}
                  />
                  <ConsoleErrorBoundary
                    scope="composer"
                    variant="inline"
                    resetKeys={[activeBot.id]}
                    getDraftText={getDraftText}
                  >
                  <InputGroup
                    ref={composerAnchorRef}
                    onDragOver={(e) => {
                      if (!Array.from(e.dataTransfer?.types || []).includes("Files")) return
                      e.preventDefault()
                      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"
                      if (!composerDragActive) setComposerDragActive(true)
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setComposerDragActive(false)
                      }
                    }}
                    onDrop={(e) => {
                      setComposerDragActive(false)
                      if (!Array.from(e.dataTransfer?.types || []).includes("Files")) return
                      e.preventDefault()
                      const { folderPaths, attachmentFiles } = resolveDropPayload(e.dataTransfer)
                      if (folderPaths.length > 0) {
                        applyFolderPathsToTextarea({
                          textarea: composerTextareaRef.current,
                          currentDraft: draft,
                          folderPaths,
                          setDraft,
                        })
                      }
                      if (attachmentFiles.length > 0) appendFiles(attachmentFiles)
                    }}
                    className={cn(
                      "h-auto flex-col items-stretch rounded-2xl bg-card shadow-xs transition-colors focus-within:border-foreground/30",
                      composerDragActive && "border-primary/60 bg-primary/[0.03] ring-2 ring-primary/20"
                    )}
                  >
                    {reedit.bar}
                    <InputGroupTextarea
                      ref={composerTextareaRef}
                      rows={1}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onPaste={handlePaste}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault()
                          void handleSend()
                        }
                      }}
                      placeholder={
                        isWaitingApproval
                          ? `${activeBot.name} 正在等待审批，此时发送的消息将排队执行，支持粘贴图片或附件`
                          : isWaitingInput
                            ? `${activeBot.name} 正在等待你回答上方问题，此时发送的消息将排队执行`
                            : isCurrentlyBusy
                              ? `${activeBot.name} 正在执行中，可随时插话或排队，支持粘贴图片或附件`
                              : `给 ${activeBot.name} 发送消息，支持粘贴图片或附件，Enter 发送`
                      }
                      className="max-h-36 min-h-11 resize-none px-4 pt-3 pb-1 text-sm"
                    />
                    <ComposerUrlStrip text={draft} />
                    <InputGroupAddon align="block-end" className="justify-between gap-1.5 px-3 pb-2.5">
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                disabled={sending}
                                onClick={() => fileInputRef.current?.click()}
                                aria-label="添加附件"
                              />
                            }
                          >
                            <PaperclipIcon />
                          </TooltipTrigger>
                          <TooltipContent side="top">添加附件（最多 5 个）</TooltipContent>
                        </Tooltip>
                        <ModelPickerPopover
                          catalog={catalog}
                          value={editModelVal}
                          disabled={Boolean(pendingModel) || savingConfig}
                          triggerClassName="max-w-[132px] sm:max-w-72"
                          onChange={handleQuickModelChange}
                        />
                        <TaskBotProjectPickerPopover
                          botId={activeBot.id}
                          effectiveProject={effectiveMemoryProject}
                          submitting={switchingProject}
                          disabled={sending || interrupting}
                          open={projectPickerOpen}
                          onOpenChange={setProjectPickerOpen}
                          cacheVersion={projectCacheVersion}
                          onProjectsLoaded={(items) => setKnownProjectsCount(items.length)}
                          onSelectProject={(project) =>
                            handleRequestProjectSwitch({ kind: "bind", project })
                          }
                          onClearProject={() => handleRequestProjectSwitch({ kind: "clear" })}
                        />
                      </div>
                      {isCurrentlyBusy && !draft.trim() && pendingFiles.length === 0 ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                type="button"
                                size="icon-sm"
                                variant="destructive"
                                disabled={interrupting}
                                onClick={handleInterrupt}
                                aria-label={t("停止当前执行")}
                              />
                            }
                          >
                            {interrupting ? <Spinner /> : <SquareIcon />}
                          </TooltipTrigger>
                          <TooltipContent side="top">停止当前执行</TooltipContent>
                        </Tooltip>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          {isCurrentlyBusy && (
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="outline"
                                    disabled={
                                      (!draft.trim() && pendingFiles.length === 0) ||
                                      sending ||
                                      interrupting
                                    }
                                    onClick={() => void handleSend({ interrupt: true })}
                                    className="h-7 border-destructive/35 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                                  />
                                }
                              >
                                <SquareIcon className="mr-1 size-3 fill-current" />
                                打断并发送
                              </TooltipTrigger>
                              <TooltipContent side="top">
                                强制中断当前执行，并立即发送本条消息
                              </TooltipContent>
                            </Tooltip>
                          )}
                          <Button
                            size="icon-sm"
                            disabled={
                              (!draft.trim() && pendingFiles.length === 0) ||
                              sending ||
                              interrupting
                            }
                            onClick={() => void handleSend()}
                            aria-label={isCurrentlyBusy ? t("插话发送") : t("发送")}
                            title={isCurrentlyBusy ? t("插话发送") : t("发送")}
                          >
                            {sending ? <Spinner /> : <ArrowUpIcon />}
                          </Button>
                        </div>
                      )}
                    </InputGroupAddon>
                  </InputGroup>
                  </ConsoleErrorBoundary>
                </div>
              </>
            )}

            {subTab === "worklog" && (
              <TaskBotWorklogPanel bot={activeBot} isBusy={isCurrentlyBusy} />
            )}

            {subTab === "automation" && (
              <ScrollArea className="min-h-0 flex-1 px-5 py-5">
                <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 pb-8">
                  <TaskBotHeartbeatPanel
                    bot={activeBot}
                    onUpdated={async () => {
                      await Promise.all([onRefreshBots(), loadChat(activeBot.id, true), loadFiles(activeBot.id)])
                    }}
                  />
                  <div className="border-t border-border/60 pt-5">
                    <TargetSchedulesListSection
                      targetKind="taskbot"
                      targetId={activeBot.id}
                      targetName={activeBot.name}
                      onChanged={() => {
                        void onRefreshBots()
                        void loadChat(activeBot.id, true)
                      }}
                    />
                  </div>
                </div>
              </ScrollArea>
            )}

            {subTab === "brain" && (
              <div className="flex min-h-0 flex-1 flex-col gap-3 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Tabs
                    value={activeBrainTab}
                    onValueChange={(v) => setActiveBrainTab(v as BrainTabKey)}
                  >
                    <TabsList>
                      <TabsTrigger value="skills">
                        技能卡片{(activeBot.skills?.length ?? 0) > 0 ? ` (${activeBot.skills!.length})` : ""}
                      </TabsTrigger>
                      <TabsTrigger value="identity">IDENTITY.md</TabsTrigger>
                      <TabsTrigger value="soul">SOUL.md</TabsTrigger>
                      <TabsTrigger value="memory">MEMORY.md</TabsTrigger>
                      <TabsTrigger value="heartbeat">HEARTBEAT.md</TabsTrigger>
                    </TabsList>
                  </Tabs>

                  {activeBrainTab !== "skills" && (
                    <div className="flex items-center gap-2">
                      <ToggleGroup
                        value={[brainViewMode]}
                        onValueChange={(vals) => {
                          const next = vals[0]
                          if (next === "preview" || next === "edit") setBrainViewMode(next)
                        }}
                      >
                        <ToggleGroupItem value="preview" aria-label="阅读预览">
                          <EyeIcon />
                          预览
                        </ToggleGroupItem>
                        <ToggleGroupItem value="edit" aria-label="源码编辑">
                          <PencilIcon />
                          编辑
                        </ToggleGroupItem>
                      </ToggleGroup>
                      <Button size="sm" onClick={handleSaveBrain} disabled={savingBrain}>
                        {savingBrain ? <Spinner data-icon="inline-start" /> : <SaveIcon data-icon="inline-start" />}
                        保存
                      </Button>
                    </div>
                  )}
                </div>

                {activeBrainTab === "skills" ? (
                  <ScrollArea className="min-h-0 flex-1 rounded-xl bg-muted/30 p-5">
                    <div className="mx-auto max-w-3xl">
                      <TaskBotSkillsPanel
                        botId={activeBot.id}
                        botName={activeBot.name}
                        skills={activeBot.skills ?? []}
                        onUpdated={() => void onRefreshBots()}
                      />
                    </div>
                  </ScrollArea>
                ) : brainViewMode === "preview" ? (
                  <ScrollArea className="min-h-0 flex-1 rounded-xl bg-muted/35 p-5">
                    <div className="mx-auto flex max-w-3xl flex-col gap-4">
                      {activeBrainFile === "identity" && (activeBot.skills?.length ?? 0) > 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-card/75 px-3.5 py-2.5">
                          <TaskBotSkillPills
                            skills={activeBot.skills}
                            maxVisible={8}
                            onClick={() => setActiveBrainTab("skills")}
                          />
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => setActiveBrainTab("skills")}
                          >
                            管理技能
                          </Button>
                        </div>
                      )}
                      <MarkdownContent
                        content={brainFiles[activeBrainFile] || "_当前档案为空_"}
                        onOpenFileLink={handleOpenBotFileLink}
                      />
                    </div>
                  </ScrollArea>
                ) : (
                  <Textarea
                    value={brainFiles[activeBrainFile]}
                    onChange={(e) =>
                      setBrainFiles((prev) => ({
                        ...prev,
                        [activeBrainFile]: e.target.value,
                      }))
                    }
                    className="min-h-0 flex-1 resize-none rounded-xl bg-card p-4 font-mono text-sm leading-relaxed"
                  />
                )}
              </div>
            )}

            {subTab === "settings" && (() => {
              const configuredStatesCount = AVATAR_STATE_ORDER.filter((key) =>
                Boolean(activeBot.avatar?.states?.[key]?.mediaUrl)
              ).length
              const activePresetMatch = presetAvatars.find(
                (p) => p.mediaUrl && p.mediaUrl === activeBot.avatar?.mediaUrl
              )
              const avatarSummaryLabel = activePresetMatch
                ? `内置形象「${activePresetMatch.name}」`
                : activeBot.avatar?.mediaUrl
                  ? "已上传自定义主头像"
                  : "默认矢量形象"
              const identityEffortLabel = formatReasoningEffortLabel(editModelVal.reasoningEffort)
              const identityModelLabel = editModelVal.model || activeBot.provider
              return (
                <div className="flex min-h-0 flex-1 flex-col">
                  <ScrollArea className="min-h-0 flex-1 px-5 py-6">
                    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4.5 pb-6">
                      <form
                        id="taskbot-settings-form"
                        onSubmit={handleSaveConfig}
                        className="flex flex-col gap-4.5"
                      >
                      {/* 1. 首屏紧凑身份概览条：头像 + 运行态 + 启用开关 */}
                      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card px-5 py-4 shadow-2xs">
                        <div className="flex min-w-0 items-center gap-3.5">
                          <BotAvatar
                            avatar={activeBot.avatar}
                            seed={activeBot.id}
                            size="lg"
                            className="rounded-xl"
                          />
                          <div className="flex min-w-0 flex-col gap-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-base font-semibold tracking-tight text-foreground">
                                {editName.trim() || activeBot.name}
                              </span>
                              <StatusDot tone={editEnabled ? "success" : "warning"}>{editEnabled ? "运行中" : "已暂停"}</StatusDot>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                              <span className="font-mono">{identityModelLabel}</span>
                              {identityEffortLabel && <span>· 推理 {identityEffortLabel}</span>}
                              {activeBot.modelGroupName && <span>{t(`· 跟随分组「${activeBot.modelGroupName}」`)}</span>}
                              <span>·</span>
                              <button
                                type="button"
                                onClick={handleJumpToAppearance}
                                className="text-foreground underline underline-offset-2 hover:text-primary"
                              >
                                更换形象
                              </button>
                            </div>
                          </div>
                        </div>

                        <label
                          htmlFor="tb-enabled"
                          className="flex cursor-pointer items-center gap-2.5 rounded-full bg-muted/75 px-3 py-1.5 text-xs font-medium text-foreground select-none"
                        >
                          <span>启用智能体</span>
                          <Switch
                            id="tb-enabled"
                            checked={editEnabled}
                            onCheckedChange={setEditEnabled}
                          />
                        </label>
                      </section>

                      <DispatchPolicyEditor key={activeBot.id} groups={groups} value={policy} onChange={setPolicy} />
                      {/* 2. 首屏核心配置区：模型与推理强度 + 名称/工作区/职责 */}
                      <section className="overflow-hidden rounded-xl border border-border bg-card shadow-2xs">
                        <div className="border-b border-border px-5 py-3.5">
                          <h2 className="text-sm font-semibold text-foreground">核心配置</h2>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            配置智能体的驱动模型、授权工作目录与职责定位。
                          </p>
                        </div>
                        <div className="flex flex-col gap-4 p-5">
                          <Field className="gap-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <FieldLabel>模型与推理强度</FieldLabel>
                              <span className="text-[11px] text-muted-foreground">
                                点击上方切换模型，下方可直接调节推理强度
                              </span>
                            </div>
                            <ModelPickerPopover
                              catalog={catalog}
                              value={editModelVal}
                              onChange={setEditModelVal}
                              triggerVariant="field"
                              inlineRuntimeControls
                              showServiceTier={false}
                              disabled={savingModel || (catalog.length === 0 && !editModelVal.model)}
                            />
                          </Field>

                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Field className="gap-1.5">
                              <FieldLabel htmlFor="tb-name">名称</FieldLabel>
                              <Input
                                id="tb-name"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                placeholder="输入智能体名称"
                                required
                                className="h-9 bg-background"
                              />
                            </Field>
                            <Field className="gap-1.5">
                              <FieldLabel htmlFor="tb-workspace">绑定项目目录（可选）</FieldLabel>
                              <WorkspacePathField
                                key={activeBot.id}
                                inputId="tb-workspace"
                                value={editWorkspace}
                                onChange={setEditWorkspace}
                                recentWorkspaces={recentBotWorkspaces}
                                placeholder="留空为通用对话；可选授权项目目录"
                              />
                            </Field>
                          </div>

                          <Field className="gap-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <FieldLabel htmlFor="tb-desc">职责说明</FieldLabel>
                              <span className="text-[11px] tabular-nums text-muted-foreground">
                                {editDesc.length} 字
                              </span>
                            </div>
                            <Textarea
                              id="tb-desc"
                              rows={3}
                              value={editDesc}
                              onChange={(e) => setEditDesc(e.target.value)}
                              placeholder="描述该智能体的专长领域与协作边界…"
                              className="bg-background leading-relaxed"
                            />
                          </Field>

                          <Field className="gap-1.5">
                            <FieldLabel>标签</FieldLabel>
                            <TaskBotTagChipsEditor
                              tags={editTags}
                              allBots={sidebarBots}
                              disabled={savingConfig}
                              onChangeTags={setEditTags}
                            />
                          </Field>

                          <Field className="gap-2">
                            <FieldLabel>操作审批策略</FieldLabel>
                            <div
                              role="radiogroup"
                              aria-label="操作审批策略"
                              className="grid grid-cols-1 gap-2 sm:grid-cols-3"
                            >
                              {TASKBOT_PERMISSION_OPTIONS.map((opt) => {
                                const selected = editPermissionMode === opt.value
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    role="radio"
                                    aria-checked={selected}
                                    onClick={() => setEditPermissionMode(opt.value)}
                                    className={cn(
                                      "flex cursor-pointer flex-col gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors",
                                      selected
                                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                                        : "border-border bg-background hover:bg-muted/50"
                                    )}
                                  >
                                    <div className="flex items-center justify-between gap-1.5">
                                      <span className="text-xs font-semibold text-foreground">
                                        {opt.label}
                                      </span>
                                      <MetaText className="font-mono">{opt.value}</MetaText>
                                    </div>
                                    <span className="text-[11px] leading-relaxed text-muted-foreground">
                                      {opt.desc}
                                    </span>
                                  </button>
                                )
                              })}
                            </div>
                            <p className="text-xs text-muted-foreground">
                              单聊对话与加入协作群均默认沿用此权限设置；需要人工确认时会在对话底部直接弹出审批条。
                            </p>
                          </Field>
                        </div>
                      </section>
                      </form>

                      {/* 3. 可折叠「形象与动作头像」区（默认收起，不挤占首屏） */}
                      <section
                        ref={appearanceSectionRef}
                        className="overflow-hidden rounded-xl border border-border bg-card shadow-2xs"
                      >
                        <button
                          type="button"
                          aria-expanded={appearanceOpen}
                          onClick={() => setAppearanceOpen((prev) => !prev)}
                          className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-muted/40"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <BotAvatar
                              avatar={activeBot.avatar}
                              seed={activeBot.id}
                              size="md"
                              preferStatic
                            />
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-foreground">
                                形象与动作头像
                              </div>
                              <div className="truncate text-xs text-muted-foreground">
                                {isEnglish
                                  ? `${t(avatarSummaryLabel)} · ${configuredStatesCount}/${AVATAR_STATE_ORDER.length} states configured`
                                  : `${avatarSummaryLabel} · 已配置 ${configuredStatesCount}/${AVATAR_STATE_ORDER.length} 个动作态`}
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2.5 text-xs text-muted-foreground">
                            <div className="hidden items-center gap-1 sm:flex" aria-hidden="true">
                              {AVATAR_STATE_ORDER.map((stateKey) => {
                                const ready = Boolean(activeBot.avatar?.states?.[stateKey]?.mediaUrl)
                                return (
                                  <span
                                    key={stateKey}
                                    title={`${AVATAR_STATE_META[stateKey].shortLabel}${ready ? "（已配置）" : "（未配置）"}`}
                                    className={cn(
                                      "grid size-4.5 place-items-center rounded text-[11px] leading-none border",
                                      ready
                                        ? "border-success-border bg-success-soft text-success-foreground"
                                        : "border-border bg-muted/60 text-muted-foreground/75"
                                    )}
                                  >
                                    {AVATAR_STATE_META[stateKey].shortLabel[0]}
                                  </span>
                                )
                              })}
                            </div>
                            <span>{appearanceOpen ? "收起" : "展开配置"}</span>
                            <ChevronDownIcon
                              className={cn(
                                "size-4 transition-transform duration-200",
                                appearanceOpen && "rotate-180"
                              )}
                            />
                          </div>
                        </button>

                        {appearanceOpen && (
                          <div className="flex flex-col gap-5 border-t border-border p-5">
                            <div className="flex items-center justify-between rounded-lg bg-muted/45 px-3 py-2 text-xs text-muted-foreground">
                              <span>头像与多状态动作修改即时生效，无需点击底部保存。</span>
                            </div>

                            <div className="flex flex-col gap-4 rounded-xl bg-muted/35 p-4">
                              <div className="flex flex-wrap items-center gap-5">
                                <BotAvatar avatar={activeBot.avatar} seed={activeBot.id} size="xl" />
                                <div className="flex min-w-0 flex-1 flex-col gap-2">
                                  <div className="text-sm font-medium">角色主头像</div>
                                  <p className="text-xs text-muted-foreground">
                                    可直接选用内置拟人职能头像，或上传自定义 PNG / JPG / WebP（≤2MB）、GIF（≤5MB）、MP4 / WebM 小视频（≤8MB）。
                                  </p>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <input
                                      ref={avatarFileInputRef}
                                      type="file"
                                      accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm"
                                      hidden
                                      onChange={handleAvatarUpload}
                                    />
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="secondary"
                                      disabled={uploadingAvatar}
                                      onClick={() => avatarFileInputRef.current?.click()}
                                    >
                                      {uploadingAvatar ? (
                                        <Spinner data-icon="inline-start" />
                                      ) : (
                                        <UploadIcon data-icon="inline-start" />
                                      )}
                                      上传头像
                                    </Button>
                                    {activeBot.avatar?.mediaUrl && (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        onClick={handleClearCustomAvatar}
                                      >
                                        恢复默认
                                      </Button>
                                    )}
                                  </div>
                                </div>
                              </div>
                              <TaskBotPresetAvatarPicker
                                presets={presetAvatars}
                                currentAvatar={activeBot.avatar}
                                busy={Boolean(applyingPresetId) || uploadingAvatar}
                                onSelect={(preset) => void handleSelectPresetAvatar(preset)}
                              />
                            </div>

                            <TaskBotAvatarStatesEditor bot={activeBot} onUpdated={onRefreshBots} />
                          </div>
                        )}
                      </section>

                      {/* 4. 开放 Hook 与 Webhook */}
                      <TaskBotWebhookPanel
                        bot={activeBot}
                        onBotUpdated={() => onRefreshBots()}
                      />

                      {/* 5. 独立危险操作区：与保存按钮彻底分离防误触 */}
                      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-5 py-3.5 shadow-2xs">
                        <div className="flex flex-col gap-0.5">
                          <span className="text-sm font-medium text-foreground">删除智能体</span>
                          <span className="text-xs text-muted-foreground">
                            移除该智能体的配置与任务绑定，此操作不可撤销。
                          </span>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={handleDeleteBot}
                        >
                          <Trash2Icon data-icon="inline-start" />
                          删除智能体
                        </Button>
                      </section>
                    </div>
                  </ScrollArea>

                  {/* 吸底保存栏：实时感知脏状态与一键还原 */}
                  <div className="shrink-0 border-t border-border bg-background/95 px-5 py-3">
                    <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        {isSettingsDirty ? (
                          <>
                            <span
                              aria-hidden="true"
                              className="size-2 rounded-full bg-warning ring-3 ring-warning/20"
                            />
                            <span className="font-medium text-foreground">
                              有 {settingsDirtyCount} 项未保存更改
                            </span>
                          </>
                        ) : (
                          <span>所有配置已同步</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {isSettingsDirty && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={savingConfig || savingModel}
                            onClick={handleResetConfig}
                          >
                            <RotateCcwIcon data-icon="inline-start" />
                            还原更改
                          </Button>
                        )}
                        <Button
                          type="submit"
                          form="taskbot-settings-form"
                          size="sm"
                          disabled={savingConfig || savingModel || !isSettingsDirty || !editName.trim()}
                        >
                          {savingConfig ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <SaveIcon data-icon="inline-start" />
                          )}
                          保存配置
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })()}
          </>
        )}
      </section>

      {/* 右侧推入式新建智能体侧栏（从模板 / AI 创建 / 手动创建） */}
      <TaskBotCreateDrawer
        open={createOpen}
        catalog={catalog}
        existingBots={sidebarBots}
        recentWorkspaces={recentBotWorkspaces}
        initialMode={createInitialMode}
        initialRoleTemplateId={createInitialRoleId}
        pendingDiscardAction={createDiscardAction}
        onDirtyChange={setCreateDirty}
        onRequestClose={requestCloseCreateDrawer}
        onCancelDiscardPrompt={() => setCreateDiscardAction(null)}
        onConfirmDiscardPrompt={handleConfirmCreateDiscard}
        onCreated={async (bot, meta) => {
          setCreateDiscardAction(null)
          setCreateDirty(false)
          setCreateOpen(false)
          await onRefreshBots()
          setSelectedBotId(bot.id)
          setMobileShowDetail(true)
          if (meta?.missingSkills && meta.missingSkills.length > 0) {
            const missing = meta.missingSkills
            setMissingSkillsByBot((prev) => ({
              ...prev,
              [bot.id]: missing,
            }))
          }
        }}
      />

      {activeBot && (
        <ComputerUseSidePanel
          open={browserOpen}
          onOpenChange={(nextOpen) => {
            if (nextOpen) {
              openBrowserPanel()
            } else {
              computerUse.notifyUserCollapsed()
              setBrowserOpen(false)
            }
          }}
          capabilityStatus={computerUse.capabilityStatus}
          capabilities={computerUse.capabilities}
          snapshot={computerUse.snapshot}
          launch={computerUse.launch}
          pendingApproval={computerUse.pendingApproval}
          pendingDirectTakeover={computerUse.pendingDirectTakeover}
          targetKey={`bot:${activeBot.id}`}
          taskBotId={activeBot.id}
          providerId={activeBot.providerConfigId}
          model={activeBot.model}
          catalog={catalog}
          catalogLoaded={catalogLoaded}
          onSessionChange={computerUse.handlePanelSessionChange}
          onNewTask={computerUse.handleNewTask}
        />
      )}

      <BlueprintApplyDialog
        open={Boolean(applyBlueprintId)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setApplyBlueprintId(null)
        }}
        blueprintId={applyBlueprintId ?? undefined}
        existingGroups={groups}
        allBotsCount={bots.length}
        recentWorkspaces={recentBotWorkspaces}
        onOpenProviders={onOpenProviders}
        onApplied={(result) => {
          void Promise.all([onRefreshBots(), onRefreshGroups?.()]).then(() => {
            onOpenNewBotGroup?.(result.group.id, result.missingSkills ?? [])
          })
        }}
      />

      <SaveTemplateDialog
        open={Boolean(saveRoleTarget)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setSaveRoleTarget(null)
        }}
        target={saveRoleTarget}
        onSaved={(saved) => {
          notifyTemplatesChanged()
          onOpenTemplatesView?.({
            tab: saved.kind,
            source: "custom",
            selectedId: saved.id,
          })
        }}
      />
      {activeBot && (
        <TaskBotFilesSheet
          open={filesSheetOpen}
          onOpenChange={setFilesSheetOpen}
          botId={activeBot.id}
          botName={activeBot.name}
          workspacePath={activeBot.workspacePath}
          initialFile={filesInitialTarget}
          onOpenFileLink={handleOpenBotFileLink}
        />
      )}
      <AlertDialog
        open={Boolean(pendingProjectSwitch)}
        onOpenChange={(next) => {
          if (switchingProject) return
          if (!next) {
            setPendingProjectSwitch(null)
            setProjectSwitchError(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingProjectSwitch?.forceInterrupt
                ? pendingProjectSwitch.kind === "bind"
                  ? "当前有进行中任务，仍要切换？"
                  : "当前有进行中任务，仍要清除？"
                : pendingProjectSwitch?.kind === "bind"
                  ? "切换项目并开启新上下文？"
                  : "清除项目并开启新上下文？"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingProjectSwitch?.forceInterrupt
                ? pendingProjectSwitch.kind === "bind"
                  ? `切换至「${pendingProjectSwitch.project.name}」将开启新上下文，当前任务结果不会带入新项目。`
                  : "清除项目将开启无项目新上下文，当前任务结果不会带入新对话。"
                : pendingProjectSwitch?.kind === "bind"
                  ? `将关联至「${pendingProjectSwitch.project.name}」并开启新上下文，不带入当前对话记录。仅切换记忆范围，不改变当前工作区目录。`
                  : effectiveMemoryProject?.name
                    ? `清除后将开启无项目新上下文，不再加载「${effectiveMemoryProject.name}」的记忆与结构地图，也不带入当前对话记录。`
                    : "清除后将开启无项目新上下文，不再加载当前项目的记忆与结构地图，也不带入当前对话记录。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {projectSwitchError && (
            <div className="rounded-lg border border-destructive-border bg-destructive-soft px-3 py-2 text-xs text-destructive-foreground">
              {projectSwitchError}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={switchingProject}>
              {pendingProjectSwitch?.forceInterrupt ? "继续等待" : "取消"}
            </AlertDialogCancel>
            <AlertDialogAction
              type="button"
              variant={pendingProjectSwitch?.forceInterrupt ? "destructive" : "default"}
              disabled={switchingProject}
              onClick={() => {
                if (!pendingProjectSwitch) return
                void executeProjectSwitch(
                  pendingProjectSwitch,
                  Boolean(pendingProjectSwitch.forceInterrupt),
                  true,
                )
              }}
            >
              {switchingProject && <Spinner data-icon="inline-start" />}
              {pendingProjectSwitch?.forceInterrupt
                ? pendingProjectSwitch.kind === "bind"
                  ? "仍要切换"
                  : "仍要清除"
                : pendingProjectSwitch?.kind === "bind"
                  ? "确认切换"
                  : "确认清除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={detachModelConfirmOpen}
        onOpenChange={(open) => {
          if (applyingGroupFromBot) return
          setDetachModelConfirmOpen(open)
          if (!open) pendingDetachModelRef.current = null
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("调整已分组智能体的模型")}</DialogTitle>
          </DialogHeader>
          <p className="m-0 text-sm text-muted-foreground">
            {activeBot
              ? t(`「${activeBot.name}」当前跟随模型分组「${activeBot.modelGroupName || t("模型分组")}」。你可以应用到整组，或仅移出该智能体后单独修改。`)
              : ""}
          </p>
          <DialogFooter className="flex-wrap gap-2 sm:justify-end">
            <Button
              variant="ghost"
              disabled={applyingGroupFromBot}
              onClick={() => {
                setDetachModelConfirmOpen(false)
                pendingDetachModelRef.current = null
              }}
            >
              {t("取消")}
            </Button>
            <Button
              variant="secondary"
              disabled={applyingGroupFromBot}
              onClick={() => void confirmDetachModel()}
            >
              {t("仅移出并修改")}
            </Button>
            {activeBot?.modelGroupId && (
              <Button
                disabled={applyingGroupFromBot}
                onClick={() => void confirmApplyToWholeGroup()}
              >
                {applyingGroupFromBot && <Spinner data-icon="inline-start" />}
                {t("应用到整组")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmAlertDialog
        open={deleteBotConfirmOpen}
        onOpenChange={setDeleteBotConfirmOpen}
        title="删除智能体"
        description={
          activeBot
            ? `确定删除智能体「${activeBot.name}」吗？删除后该智能体配置将被移除，此操作不可撤销。`
            : ""
        }
        confirmLabel="确认删除"
        pending={deletingBot}
        onConfirm={confirmDeleteBot}
      />

      <Dialog open={Boolean(previewImage)} onOpenChange={(open) => !open && setPreviewImage(null)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="truncate">{previewImage?.name || "图片预览"}</DialogTitle>
          </DialogHeader>
          {previewImage && (
            <div className="flex flex-col items-center gap-3">
              <img
                src={previewImage.url}
                alt={previewImage.name}
                className="max-h-[70vh] w-auto max-w-full rounded-xl object-contain"
              />
              <div className="flex w-full justify-end">
                <a
                  href={previewImage.url}
                  download={previewImage.name || "image"}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium transition-colors hover:bg-accent"
                >
                  <DownloadIcon className="size-3.5" />
                  下载原图
                </a>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <PluginFileViewerDialog
        open={Boolean(pluginViewerModal)}
        onOpenChange={(next) => {
          if (!next) setPluginViewerModal(null)
        }}
        source={pluginViewerModal?.source ?? null}
        initialViewerKey={pluginViewerModal?.viewerKey}
        initialMode={pluginViewerModal?.mode ?? "canvas"}
      />
    </div>
  )
}
