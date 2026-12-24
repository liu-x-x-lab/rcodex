import { CopyMessageAction, EditMessageAction } from "@/components/message-reedit"
import { QuickMentionAvatar } from "@/components/quick-mention-avatar"
import { CallbackActions } from "@/components/botgroup-callback-dialog"
import type { BotGroupBoardTask } from "@/lib/gateway-api"
import * as React from "react"
import { ArrowUpRightIcon, BookmarkPlusIcon, MessageSquareTextIcon } from "lucide-react"
import { AccountUserAvatar } from "@/components/account-user-avatar"
import { BotAvatar } from "@/components/bot-avatar"
import { BotGroupAskUserCard } from "@/components/botgroup-ask-user-card"
import { BotGroupGitChangesCapsule } from "@/components/botgroup-git-changes-capsule"
import {
  BotGroupDelegationCards,
  BotGroupUserMessageContent,
  resolveGroupMemberByToken,
} from "@/components/botgroup-mention-ui"
import { BotGroupMessageDeliveryBadges } from "@/components/botgroup-steer-ui"
import {
  BotMessageAttachments,
  isBotImageAttachment,
  triggerBotAttachmentDownload,
} from "@/components/bot-message-attachments"
import { FileArtifactCard } from "@/components/file-viewer/file-artifact-card"
import type { FileOpenActionRequest } from "@/components/file-viewer/file-context-menu"
import {
  BotGroupHtmlArtifactCards,
  extractHtmlArtifactLinks,
  isHtmlFileName,
} from "@/components/html-preview-canvas"
import { DispatchBody } from "@/components/dispatch-body"
import { MarkdownContent } from "@/components/markdown-content"
import {
  ChatMemoryCaptureCapsule,
  MemoryRecallTraceBar,
} from "@/components/memory-governance/chat-memory-widgets"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { formatReasoningEffortLabel } from "@/components/model-picker-popover"
import { MessagePlanArchiveBar } from "@/components/plan-display"
import { MessagePluginActions } from "@/components/plugins/message-plugin-actions"
import { Badge } from "@/components/ui/badge"
import { Bubble, BubbleContent } from "@/components/ui/bubble"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { Button } from "@/components/ui/button"
import { Marker, MarkerContent } from "@/components/ui/marker"
import { Message, MessageAvatar, MessageContent, MessageHeader } from "@/components/ui/message"
import { MessageScrollerItem } from "@/components/ui/message-scroller"
import type { BotGroupAskCardState } from "@/lib/botgroup-ask-user-decision"
import type { BotGroupFileLink } from "@/lib/botgroup-file-source"
import type { BotGroupGitInitialSelection } from "@/lib/botgroup-git-changes"
import type { BotGroupMentionMatcher } from "@/lib/botgroup-mention-matcher"
import type { FileViewerSource } from "@/lib/file-content-source"
import { extractPluginFileLinks } from "@/lib/file-viewer-registry"
import {
  gatewayApi,
  GatewayApiError,
  type BotGroupSynthesisRecovery,
  getCachedBotGroupAttachmentBlobUrl,
  loadBotGroupAttachmentBlobUrl,
  type BotGroupClaimRecord,
  type BotGroupLiveActivity,
  type BotGroupMember,
  type BotGroupMessage,
  type BotGroupAttachment,
} from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { getConsoleDateLocale } from "@/lib/i18n"
import type { MemoryRecallTrace, MemoryTurnCapturedEvent } from "@/lib/memory-api"
import { buildMessageUsageTitle, formatCompactTokenCount, readBotGroupMessageUsage } from "@/lib/message-usage"
import type { PluginView } from "@/lib/plugins-api"
import { cn } from "@/lib/utils"

type RetryState = "pending" | "requested" | "settled" | "failed"

const RecoveryContext = React.createContext<{
  states: ReadonlyMap<string, RetryState>
  retry: (key: string, recovery: BotGroupSynthesisRecovery) => void
} | null>(null)

// 状态跟随群视图而非虚拟消息行，滚出屏幕后仍能接收请求结果。
export function SynthesisRecoveryProvider({ groupId, active, children }: {
  groupId: string
  active: boolean
  children: React.ReactNode
}) {
  const { t } = useI18n()
  const current = React.useRef("")
  React.useLayoutEffect(() => {
    current.current = active ? groupId : ""
    return () => { current.current = "" }
  }, [active, groupId])
  const attempts = React.useRef(new Map<string, RetryState>())
  const [states, setStates] = React.useState<ReadonlyMap<string, RetryState>>(new Map())
  const retry = React.useCallback(async (key: string, recovery: BotGroupSynthesisRecovery) => {
    const cache = attempts.current
    if (groupId !== current.current || (cache.has(key) && cache.get(key) !== "failed")) return
    const update = (state: RetryState) => {
      cache.set(key, state)
      setStates(new Map(cache))
    }
    update("pending")
    let result: RetryState
    try {
      const response = await gatewayApi.retryBotGroupSynthesis(groupId, recovery.taskId, recovery.waveKey)
      result = response.ok && response.taskId === recovery.taskId && response.waveKey === recovery.waveKey
        ? "requested" : "failed"
    } catch (error) {
      result = error instanceof GatewayApiError && error.status === 409 &&
        (error.code === "synthesis_superseded" || error.code === "synthesis_already_settled")
        ? "settled" : "failed"
    }
    update(result)
    if (current.current !== groupId) return
    if (result === "requested") toast.add({ type: "success", title: t("已重新发起汇总") })
    if (result === "settled") toast.add({ type: "info", title: t("已有后续进展接管") })
  }, [groupId, t])
  const value = React.useMemo(() => ({ states, retry }), [states, retry])
  return <RecoveryContext.Provider value={value}>{children}</RecoveryContext.Provider>
}

function RecoveryActions({ groupId, seq, content, recovery, onJump }: {
  content: string
  groupId: string
  seq: number
  recovery: BotGroupSynthesisRecovery
  onJump: (seq: number) => void
}) {
  const context = React.useContext(RecoveryContext)
  const { t } = useI18n()
  // 同一轮再次失败会发出新提示，旧提示的成功状态不能锁死新的操作。
  const key = JSON.stringify([groupId, recovery.taskId, recovery.waveKey, seq])
  const state = context?.states.get(key)
  const pending = state === "pending"
  const first = recovery.branchSeqs[0]
  // 完成数包含没有可跳转消息的成员，优先采用服务端提供的人数。
  const count = /^(\d+) 位专家已完成任务/.exec(content)?.[1] ?? recovery.branchSeqs.length
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-center gap-1 rounded-xl bg-muted/60 px-3 py-2 text-xs">
      <span className="min-w-0 wrap-anywhere">
        {count ? t(`${count} 位专家已完成任务，汇总暂未完成，执行结果已保留。`)
          : t("汇总暂未完成，执行结果已保留。")}
      </span>
      <Button size="xs" variant="secondary" aria-busy={pending}
        disabled={!context || pending || state === "requested" || state === "settled"}
        onClick={() => context?.retry(key, recovery)}>
        {pending && <Spinner data-icon="inline-start" />}
        {t(pending ? "正在发起汇总" : state === "requested" ? "已重新发起汇总"
          : state === "settled" ? "已有后续进展接管" : "继续汇总")}
      </Button>
      {first > 0 && <Button size="xs" variant="ghost" onClick={() => onJump(first)}>
        {t("查看执行结果")}
      </Button>}
      {state === "failed" && <span role="alert" className="text-destructive">
        {t("未能发起汇总，请重试")}
      </span>}
    </div>
  )
}

function formatTime(iso?: string): string {
  if (!iso) return ""
  try {
    return new Date(iso).toLocaleTimeString(getConsoleDateLocale(), {
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return ""
  }
}

export interface BotGroupMessageRowProps {
  msg: BotGroupMessage
  groupId: string
  members: BotGroupMember[]
  workspaceBound: boolean
  accountDisplayName: string
  processExpanded: boolean
  shouldAnimateEnter: boolean
  highlighted: boolean
  userPlugins: PluginView[]
  mentionMatcher?: BotGroupMentionMatcher
  askCardState: BotGroupAskCardState | null
  sendingThisAsk: boolean
  dismissingThisAsk: boolean
  delegationMessages?: BotGroupMessage[]
  delegationLiveActivities?: BotGroupLiveActivity[]
  capturedMemoryEvent?: MemoryTurnCapturedEvent
  callbackTask?: BotGroupBoardTask
  onOpenTaskBot?: (botId: string) => void
  onOpenSessionsSheet: (sessionId?: string) => void
  onOpenGroupFileLink: (href: string, label: string) => void
  renderGroupFileLink: (params: {
    href: string
    label: string
    button: React.ReactElement
  }) => React.ReactNode
  renderGroupMentionToken: (token: string, key: string) => React.ReactNode
  onQuickReplyAskUser: (replyText: string, target: { seq: number; id?: string }) => void
  onPrefillAskUserReply: (
    text: string,
    target: { seq: number; id?: string; senderName?: string; question?: string }
  ) => void
  onDismissAskUser: (target: { seq: number; id?: string }) => void
  onPreviewImage: (url: string, name: string) => void
  onOpenAttachmentViewer: (source: FileViewerSource, action: FileOpenActionRequest) => void
  onLocateAttachment: (att: BotGroupAttachment) => void
  createGroupHrefSource: (groupId: string, href: string, label: string) => BotGroupFileLink
  onOpenGroupFile: (source: BotGroupFileLink, action?: FileOpenActionRequest) => void
  onPreviewHtmlAttachment: (groupId: string, att: BotGroupAttachment) => void
  onDownloadHtmlLink: (href: string, label: string) => void
  onSelectLiveBot: (botId: string) => void
  onJumpToMessage: (seq: number) => void
  onOpenGitSheet: (selection: BotGroupGitInitialSelection) => void
  onRememberConclusion: (rawText: string, messageId?: string, botId?: string) => void
}

function areAskCardStatesEqual(
  prev: BotGroupAskCardState | null,
  next: BotGroupAskCardState | null
): boolean {
  if (prev === next) return true
  if (!prev || !next) return false
  return prev.status === next.status && prev.matchedReply === next.matchedReply
}

function areBotGroupMessageRowPropsEqual(
  prev: BotGroupMessageRowProps,
  next: BotGroupMessageRowProps
): boolean {
  return (
    prev.msg === next.msg &&
    prev.groupId === next.groupId &&
    prev.members === next.members &&
    prev.workspaceBound === next.workspaceBound &&
    prev.accountDisplayName === next.accountDisplayName &&
    prev.processExpanded === next.processExpanded &&
    prev.shouldAnimateEnter === next.shouldAnimateEnter &&
    prev.highlighted === next.highlighted &&
    prev.userPlugins === next.userPlugins &&
    prev.mentionMatcher === next.mentionMatcher &&
    areAskCardStatesEqual(prev.askCardState, next.askCardState) &&
    prev.sendingThisAsk === next.sendingThisAsk &&
    prev.dismissingThisAsk === next.dismissingThisAsk &&
    prev.delegationMessages === next.delegationMessages &&
    prev.delegationLiveActivities === next.delegationLiveActivities &&
    prev.capturedMemoryEvent === next.capturedMemoryEvent &&
    prev.callbackTask === next.callbackTask &&
    prev.onOpenTaskBot === next.onOpenTaskBot &&
    prev.onOpenSessionsSheet === next.onOpenSessionsSheet &&
    prev.onOpenGroupFileLink === next.onOpenGroupFileLink &&
    prev.renderGroupFileLink === next.renderGroupFileLink &&
    prev.renderGroupMentionToken === next.renderGroupMentionToken &&
    prev.onQuickReplyAskUser === next.onQuickReplyAskUser &&
    prev.onPrefillAskUserReply === next.onPrefillAskUserReply &&
    prev.onDismissAskUser === next.onDismissAskUser &&
    prev.onPreviewImage === next.onPreviewImage &&
    prev.onOpenAttachmentViewer === next.onOpenAttachmentViewer &&
    prev.onLocateAttachment === next.onLocateAttachment &&
    prev.createGroupHrefSource === next.createGroupHrefSource &&
    prev.onOpenGroupFile === next.onOpenGroupFile &&
    prev.onPreviewHtmlAttachment === next.onPreviewHtmlAttachment &&
    prev.onDownloadHtmlLink === next.onDownloadHtmlLink &&
    prev.onSelectLiveBot === next.onSelectLiveBot &&
    prev.onJumpToMessage === next.onJumpToMessage &&
    prev.onOpenGitSheet === next.onOpenGitSheet &&
    prev.onRememberConclusion === next.onRememberConclusion
  )
}

/**
 * 隔离的协作群单条消息行（React.memo）：
 * 仅对实际含委派/拍板的卡片传入动态依赖，其余静态历史消息在成员运行期间零重渲染。
 */
export const BotGroupMessageRow = React.memo(function BotGroupMessageRow({
  msg,
  groupId,
  members,
  workspaceBound,
  accountDisplayName,
  processExpanded,
  shouldAnimateEnter,
  highlighted,
  userPlugins,
  mentionMatcher,
  askCardState,
  sendingThisAsk,
  dismissingThisAsk,
  delegationMessages,
  delegationLiveActivities,
  capturedMemoryEvent,
  callbackTask,
  onOpenTaskBot,
  onOpenSessionsSheet,
  onOpenGroupFileLink,
  renderGroupFileLink,
  renderGroupMentionToken,
  onQuickReplyAskUser,
  onPrefillAskUserReply,
  onDismissAskUser,
  onPreviewImage,
  onOpenAttachmentViewer,
  onLocateAttachment,
  createGroupHrefSource,
  onOpenGroupFile,
  onPreviewHtmlAttachment,
  onDownloadHtmlLink,
  onSelectLiveBot,
  onJumpToMessage,
  onOpenGitSheet,
  onRememberConclusion,
}: BotGroupMessageRowProps) {
  const { t } = useI18n()

  if (msg.kind === "stage_event") {
    const recovery = msg.meta?.synthesisRecovery
    if (recovery && typeof recovery.taskId === "string" && recovery.taskId.trim() &&
        typeof recovery.waveKey === "string" && recovery.waveKey.trim() &&
        Array.isArray(recovery.branchSeqs) &&
        recovery.branchSeqs.every((seq) => Number.isSafeInteger(seq) && seq > 0)) {
      return (
        <MessageScrollerItem messageId={String(msg.seq)} className="min-w-0 max-w-full">
          <div data-bg-msg-seq={msg.seq} className={cn("rounded-xl", highlighted && "rc-bg-spotlight")}>
            <RecoveryActions groupId={groupId} seq={msg.seq} content={msg.content} recovery={recovery} onJump={onJumpToMessage} />
          </div>
        </MessageScrollerItem>
      )
    }
    return (
      <MessageScrollerItem messageId={String(msg.seq)} className="min-w-0 max-w-full">
        <Marker
          variant="separator"
          data-bg-msg-seq={msg.seq}
          className={cn(
            "min-w-0 max-w-full rounded-xl py-0.5 transition-opacity duration-200",
            shouldAnimateEnter && "rc-bg-msg-enter",
            !processExpanded && "opacity-75 hover:opacity-100",
            highlighted && "rc-bg-spotlight"
          )}
        >
          <MarkerContent className="flex min-w-0 max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-center text-[11px]">
            {msg.senderType === "bot" && (
              <BotAvatar
                avatar={msg.senderAvatar}
                seed={msg.senderBotId || msg.senderName}
                size="xs"
                preferStatic
              />
            )}
            <span className="shrink-0 font-medium text-foreground/80">{msg.senderName}</span>
            <span className="min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-muted-foreground">
              {msg.content.split("\n")[0]}
            </span>
          </MarkerContent>
        </Marker>
      </MessageScrollerItem>
    )
  }

  const isUser = msg.senderType === "user"
  const dispatched = isUser && Boolean(msg.meta?.dispatchedFrom)
  const Body = dispatched ? DispatchBody : React.Fragment
  const isProgress = !isUser && (msg.kind === "bot_progress" || msg.meta?.progress === true)
  const progressSessionId =
    isProgress && typeof msg.meta?.sessionId === "string" ? msg.meta.sessionId : ""
  const senderMember = !isUser
    ? members.find((m) => m.botId === msg.senderBotId || m.name === msg.senderName)
    : undefined

  const rawHandoffs = msg.meta?.handoffs
  const handoffs = Array.isArray(rawHandoffs)
    ? rawHandoffs
        .filter(
          (handoff): handoff is Record<string, unknown> =>
            typeof handoff === "object" && handoff !== null
        )
        .slice(0, 3)
    : []

  const rawClaims = msg.meta?.claims
  const claims: BotGroupClaimRecord[] = Array.isArray(rawClaims)
    ? rawClaims
        .filter(
          (c): c is Record<string, unknown> =>
            typeof c === "object" && c !== null && typeof (c as Record<string, unknown>).botId === "string"
        )
        .map((c) => ({
          botId: String(c.botId),
          handle: String(c.handle ?? ""),
          name: String(c.name ?? ""),
          note: String(c.note ?? ""),
        }))
        .slice(0, 3)
    : []

  const handledByStatusBadgeIds = new Set<string>([
    ...(Array.isArray(msg.meta?.steeredBotIds) ? msg.meta.steeredBotIds.map(String) : []),
    ...(Array.isArray(msg.meta?.busyDeferredBotIds) ? msg.meta.busyDeferredBotIds.map(String) : []),
  ])

  const userDispatchHandoffs: Array<Record<string, unknown>> = isUser
    ? claims.length > 0
      ? claims
          .filter((claim) => !handledByStatusBadgeIds.has(claim.botId))
          .map((claim) => ({
            botId: claim.botId,
            handle: claim.handle,
            name: claim.name,
            task: claim.note,
          }))
      : Array.isArray(msg.mentions) && msg.mentions.length > 0
        ? (() => {
            const seen = new Set<string>()
            const list: Array<Record<string, unknown>> = []
            for (const token of msg.mentions) {
              const member = resolveGroupMemberByToken(String(token ?? ""), members)
              if (!member || seen.has(member.botId) || handledByStatusBadgeIds.has(member.botId)) {
                continue
              }
              seen.add(member.botId)
              list.push({
                botId: member.botId,
                handle: member.handle,
                name: member.name,
                task: "",
              })
            }
            return list
          })()
        : []
    : []

  const waitingForUser = msg.meta?.askUser === true
  const askUserQuestion =
    typeof msg.meta?.askUserQuestion === "string" ? msg.meta.askUserQuestion.trim() : ""
  const askUserOptions = Array.isArray(msg.meta?.askUserOptions)
    ? msg.meta.askUserOptions
    : undefined
  const hasAskUserCard =
    waitingForUser && !isUser && (askUserQuestion.length > 0 || (askUserOptions?.length ?? 0) > 0)
  const askUserPendingFallback = askCardState?.status === "pending"

  const resolvedModel = msg.senderModel || senderMember?.model
  const resolvedProvider = senderMember?.provider
  const resolvedEffortLabel = formatReasoningEffortLabel(msg.senderReasoningEffort)
  const msgUsage = readBotGroupMessageUsage(msg.meta)
  const compactTok = formatCompactTokenCount(msgUsage?.totalTokens)
  const hasSpeed =
    typeof msgUsage?.tokensPerSecond === "number" &&
    Number.isFinite(msgUsage.tokensPerSecond) &&
    msgUsage.tokensPerSecond > 0

  const pluginLinks = extractPluginFileLinks(msg.content, userPlugins)
  const htmlLinks = extractHtmlArtifactLinks(msg.content)
  const htmlAttachments = Array.isArray(msg.attachments)
    ? msg.attachments.filter((att) => !isBotImageAttachment(att) && isHtmlFileName(att.originalName))
    : []

  const metaCapture = msg.meta?.memoryCapture as MemoryTurnCapturedEvent | undefined
  const captured = capturedMemoryEvent || msg.memoryCapture || metaCapture
  const recallTrace = msg.memoryTrace || (msg.meta?.memoryTrace as MemoryRecallTrace | undefined)
  const displayTime = formatTime(msg.createdAt)

  return (
    <>
      <MessageScrollerItem messageId={String(msg.seq)}>
        <div
          data-bg-msg-seq={msg.seq}
          className={cn(
            "rounded-2xl transition-colors duration-300",
            shouldAnimateEnter && "rc-bg-msg-enter",
            highlighted && "rc-bg-spotlight"
          )}
        >
          <Message align={isUser ? "end" : "start"}>
            <MessageAvatar className="self-start rounded-lg bg-transparent">
              {isUser ? (
                <AccountUserAvatar size="md" title={accountDisplayName} />
              ) : msg.senderType !== "bot" ? (
                <BotAvatar avatar={msg.senderAvatar} seed={msg.senderName} size="md" preferStatic />
              ) : (
                <QuickMentionAvatar id={msg.senderBotId} name={msg.senderName}>
                <BotAvatar
                  avatar={msg.senderAvatar ?? senderMember?.avatar}
                  seed={msg.senderBotId || msg.senderName}
                  size="md"
                  preferStatic
                />
                </QuickMentionAvatar>
              )}
            </MessageAvatar>
            <MessageContent className="gap-1.5">
              <MessageHeader className="flex-wrap gap-x-2 gap-y-0.5 px-0">
                <span className="font-medium text-foreground">
                  {isUser ? accountDisplayName : msg.senderName}
                </span>
                {msg.senderRole === "lead" && !isUser && (
                  <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] font-medium">
                    负责人
                  </Badge>
                )}
                {isProgress && (
                  <Badge
                    variant="outline"
                    className="h-4.5 border-primary/30 bg-primary/8 px-1.5 text-[10px] font-medium text-primary"
                  >
                    过程进展
                  </Badge>
                )}
                {msg.meta?.dispatchedFrom &&
                  typeof msg.meta.dispatchedFrom.sourceBotId === "string" &&
                  typeof msg.meta.dispatchedFrom.sourceBotName === "string" &&
                  msg.meta.dispatchedFrom.sourceBotName.trim().length > 0 &&
                  (onOpenTaskBot ? (
                    <button
                      type="button"
                      onClick={() => onOpenTaskBot(msg.meta!.dispatchedFrom!.sourceBotId)}
                      className="inline-flex h-5 items-center gap-1 rounded-full bg-muted/70 px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <span>{t("来自单聊")}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        data-i18n-ignore="true"
                        className="max-w-[140px] truncate text-foreground"
                      >
                        {msg.meta.dispatchedFrom.sourceBotName}
                      </span>
                      <ArrowUpRightIcon className="size-3 shrink-0" />
                    </button>
                  ) : (
                    <Badge variant="secondary" className="h-5 gap-1 px-2 text-[11px] font-normal">
                      <span>{t("来自单聊")}</span>
                      <span aria-hidden="true">·</span>
                      <span data-i18n-ignore="true" className="max-w-[140px] truncate">
                        {msg.meta.dispatchedFrom.sourceBotName}
                      </span>
                    </Badge>
                  ))}
                {dispatched && callbackTask && (
                  <CallbackActions task={callbackTask} root />
                )}
                {!isUser && (resolvedModel || resolvedProvider) && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 text-muted-foreground/85 transition-opacity duration-200",
                      !processExpanded && "opacity-75 group-hover/message:opacity-100"
                    )}
                  >
                    <ModelBrandIcon provider={resolvedProvider} modelId={resolvedModel} size={12} />
                    <span data-i18n-ignore="true" className="font-mono text-[11px]">
                      {resolvedModel || resolvedProvider}
                      {resolvedEffortLabel ? ` · ${resolvedEffortLabel}` : ""}
                    </span>
                  </span>
                )}
                {!isUser && msgUsage && compactTok && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground/80 transition-opacity duration-200 tabular-nums",
                      !processExpanded && "opacity-75 group-hover/message:opacity-100"
                    )}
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
                <span className="text-muted-foreground/70 tabular-nums">{displayTime}</span>
                {progressSessionId && (
                  <button
                    type="button"
                    onClick={() => onOpenSessionsSheet(progressSessionId)}
                    className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                  >
                    <MessageSquareTextIcon className="size-3" />
                    查看会话
                  </button>
                )}
              </MessageHeader>

              {askUserPendingFallback && !hasAskUserCard && (
                <div>
                  <Badge variant="warning">等待你的决策与回复</Badge>
                </div>
              )}

              {!isUser &&
                msg.kind === "chat" &&
                !isProgress &&
                msg.meta?.plan &&
                msg.meta.plan.steps.length > 0 && <MessagePlanArchiveBar plan={msg.meta.plan} />}

              {msg.content.trim().length > 0 && (
                <Bubble
                  variant={isUser ? "secondary" : "ghost"}
                  align={isUser ? "end" : "start"}
                  className={cn(
                    !isUser && "max-w-full",
                    dispatched && "min-w-0 max-w-[min(100%,46rem)] rounded-xl border-l-2 border-primary/40 bg-card px-4 py-3 shadow-[var(--surface-shadow)]",
                    isProgress &&
                      "rounded-2xl border border-border/55 bg-muted/30 px-3 py-2 text-[13px] text-foreground/90",
                    askUserPendingFallback &&
                      !isUser &&
                      !hasAskUserCard &&
                      "rounded-l-none border-l-[3px] border-l-warning bg-warning-soft/50 px-3.5 py-2.5"
                  )}
                >
                  <BubbleContent className={cn((!isUser || dispatched) && "w-full min-w-0")}>
                    {isUser && !dispatched ? (
                      <BotGroupUserMessageContent content={msg.content} members={members} />
                    ) : (
                      <Body><MarkdownContent
                        content={msg.content}
                        imageGroupId={groupId}
                        imageSessionId={
                          msg.senderType === "bot" && typeof msg.meta?.sessionId === "string"
                            ? msg.meta.sessionId
                            : ""
                        }
                        onOpenFileLink={onOpenGroupFileLink}
                        renderFileLink={renderGroupFileLink}
                        renderMentionToken={renderGroupMentionToken}
                        mentionMatcher={mentionMatcher}
                      /></Body>
                    )}
                  </BubbleContent>
                </Bubble>
              )}

              {hasAskUserCard && askCardState && (
                <BotGroupAskUserCard
                  question={askUserQuestion}
                  options={askUserOptions}
                  senderName={msg.senderName}
                  status={askCardState.status}
                  resolved={askCardState.status === "resolved"}
                  matchedReply={askCardState.matchedReply}
                  sending={sendingThisAsk}
                  dismissing={dismissingThisAsk}
                  onQuickReply={(replyText) =>
                    onQuickReplyAskUser(replyText, { seq: msg.seq, id: msg.id })
                  }
                  onPrefillReply={(draftText) =>
                    onPrefillAskUserReply(draftText, {
                      seq: msg.seq,
                      id: msg.id,
                      senderName: msg.senderName,
                      question: askUserQuestion,
                    })
                  }
                  onDismiss={() => onDismissAskUser({ seq: msg.seq, id: msg.id })}
                />
              )}

              {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                <BotMessageAttachments
                  scopeId={groupId}
                  sourcePrefix="bg-att"
                  attachments={msg.attachments}
                  align={isUser ? "end" : "start"}
                  excludeHtmlFiles
                  getCachedImageUrl={getCachedBotGroupAttachmentBlobUrl}
                  loadImageUrl={loadBotGroupAttachmentBlobUrl}
                  downloadAttachment={gatewayApi.downloadBotGroupAttachment}
                  onPreviewImage={onPreviewImage}
                  onOpenFile={onOpenAttachmentViewer}
                  onLocateAttachment={onLocateAttachment}
                />
              )}

              {isUser && <BotGroupMessageDeliveryBadges meta={msg.meta} members={members} />}

              {pluginLinks.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {pluginLinks.map((lnk) => (
                    <FileArtifactCard
                      key={lnk.href}
                      source={createGroupHrefSource(groupId, lnk.href, lnk.label)}
                      onOpen={onOpenGroupFile}
                    />
                  ))}
                </div>
              )}

              {(htmlLinks.length > 0 || htmlAttachments.length > 0) && (
                <BotGroupHtmlArtifactCards
                  links={htmlLinks}
                  htmlAttachments={htmlAttachments}
                  onPreviewLink={onOpenGroupFileLink}
                  onDownloadLink={onDownloadHtmlLink}
                  onPreviewAttachment={(att) => onPreviewHtmlAttachment(groupId, att)}
                  onDownloadAttachment={(att) =>
                    void triggerBotAttachmentDownload(
                      groupId,
                      att,
                      gatewayApi.downloadBotGroupAttachment
                    )
                  }
                />
              )}

              {!isUser && !isProgress && handoffs.length > 0 && (
                <BotGroupDelegationCards
                  senderName={msg.senderName}
                  senderBotId={msg.senderBotId}
                  senderAvatar={msg.senderAvatar ?? senderMember?.avatar}
                  dispatchedTime={displayTime}
                  dispatchSeq={msg.seq}
                  handoffs={handoffs}
                  members={members}
                  messages={delegationMessages}
                  liveActivities={delegationLiveActivities ?? []}
                  defaultExpanded={processExpanded}
                  animateEnter={shouldAnimateEnter}
                  onSelectLiveDetail={onSelectLiveBot}
                  onJumpToReply={onJumpToMessage}
                />
              )}

              {!isUser && !isProgress && msg.meta?.gitChanges && (
                <BotGroupGitChangesCapsule
                  gitChanges={msg.meta.gitChanges}
                  workspaceBound={workspaceBound}
                  onInspectDiff={onOpenGitSheet}
                />
              )}

              {!isUser && recallTrace && <MemoryRecallTraceBar trace={recallTrace} />}
              {!isUser && captured && <ChatMemoryCaptureCapsule event={captured} />}

              {callbackTask && !isProgress && msg.senderType === "bot" && (
                <CallbackActions task={callbackTask} messageSeq={msg.seq} content={msg.content} />
              )}
              {!isProgress && msg.content.trim().length > 0 && (
                <div
                  data-slot="message-actions"
                  className="flex items-center gap-1 pt-0.5 opacity-80 transition-opacity focus-within:opacity-100 sm:opacity-50 sm:group-hover/message:opacity-100 sm:hover:opacity-100"
                >
                  <CopyMessageAction text={msg.content} />
                  {isUser && <EditMessageAction text={msg.content} />}
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                    onClick={() => onRememberConclusion(msg.content, msg.id, msg.senderBotId)}
                  >
                    <BookmarkPlusIcon className="size-3" />
                    记住此结论
                  </Button>
                  <MessagePluginActions
                    scope="botgroup"
                    targetId={groupId}
                    messageId={msg.id}
                    role={isUser ? "user" : "assistant"}
                    text={msg.content}
                    senderName={msg.senderName}
                  />
                </div>
              )}
            </MessageContent>
          </Message>
        </div>
      </MessageScrollerItem>

      {isUser && userDispatchHandoffs.length > 0 && (
        <MessageScrollerItem messageId={`dispatch-${msg.seq}`}>
          <div className="w-full pl-1">
            <BotGroupDelegationCards
              senderName={accountDisplayName}
              senderIsUser
              dispatchedTime={displayTime}
              dispatchSeq={msg.seq}
              handoffs={userDispatchHandoffs}
              members={members}
              messages={delegationMessages}
              liveActivities={delegationLiveActivities ?? []}
              defaultExpanded={processExpanded}
              animateEnter={shouldAnimateEnter}
              onSelectLiveDetail={onSelectLiveBot}
              onJumpToReply={onJumpToMessage}
            />
          </div>
        </MessageScrollerItem>
      )}
    </>
  )
}, areBotGroupMessageRowPropsEqual)
