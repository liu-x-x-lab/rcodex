import { Checkbox } from "@/components/ui/checkbox"
import { useI18n } from "@/lib/i18n"
import * as React from "react"
import {
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  PaperclipIcon,
  SearchIcon,
  SendIcon,
  XIcon,
} from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Popover, PopoverContent } from "@/components/ui/popover"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  gatewayApi,
  type BotGroupDispatchTargetSummary,
  type TaskBotAttachment,
  type TaskBotGroupDispatchAttachmentSource,
  type TaskBotGroupDispatchProposal,
} from "@/lib/gateway-api"
import {
  buildChatAttachmentDispatchRefs,
  buildDispatchToGroupInput,
  buildDisplayDispatchAttachments,
  createDispatchIdempotencyKey,
  formatTaskBotGroupDispatchError,
  rankDispatchTargetGroups,
  resolveDispatchTargetMembers,
  toggleDispatchMention,
  type RankedBotGroupDispatchTarget,
} from "@/lib/taskbot-group-dispatch"
import { cn } from "@/lib/utils"

export interface TaskBotGroupDispatchDraft {
  content: string
  mentions: string[]
  attachments: TaskBotGroupDispatchAttachmentSource[]
  selectedGroupId: string
  idempotencyKey: string
  autoCallback?: boolean
  wakeSourceBot?: boolean
  dirty: boolean
}

export interface TaskBotGroupDispatchDialogTarget {
  draftKey?: string
  triggerSource?: "auto" | "manual"
  anchorEl?: HTMLElement | null
  proposalId?: string
  proposal?: TaskBotGroupDispatchProposal
  recommendedGroupId?: string
  candidateGroupIds?: string[]
  initialMentions?: string[]
  messageId?: string
  content: string
  attachments?: TaskBotAttachment[]
  proposalAttachments?: TaskBotGroupDispatchAttachmentSource[]
}

// 列表是群级数据，预热和浮窗共用同一个请求，生命周期限定在当前单聊视图。
export function createDispatchGroupsLoader() {
  let pending: Promise<BotGroupDispatchTargetSummary[]> | undefined
  return (botId: string) => {
    if (pending) return pending
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error("加载超时"))
        controller.abort()
      }, 8000)
    })
    pending = Promise.race([
      gatewayApi.listTaskBotDispatchGroups(botId, controller.signal),
      timeout,
    ]).then(({ items }) => {
      if (!Array.isArray(items)) throw new Error("加载失败")
      return items
    }).finally(() => {
      clearTimeout(timer)
      pending = undefined
    })
    return pending
  }
}

/** 微信式非模态锚定选群浮窗：对齐 ModelPickerPopover 表面层级，零暗幕、默认 1 步点选即发。 */
export function TaskBotGroupDispatchPopover({
  open,
  botId,
  threadId,
  target,
  loadGroups,
  cachedGroups,
  savedDraft,
  scrollContainerRef,
  onSaveDraft,
  onClearDraft,
  onGroupsLoaded,
  onProposalUpdated,
  onOpenGroup,
  onOpenChange,
}: {
  open: boolean
  botId?: string
  threadId?: string
  target: TaskBotGroupDispatchDialogTarget | null
  loadGroups?: ReturnType<typeof createDispatchGroupsLoader>
  cachedGroups?: readonly BotGroupDispatchTargetSummary[]
  savedDraft?: TaskBotGroupDispatchDraft | null
  scrollContainerRef?: React.RefObject<HTMLElement | null>
  onSaveDraft?: (draftKey: string, draft: TaskBotGroupDispatchDraft) => void
  onClearDraft?: (draftKey: string) => void
  onGroupsLoaded?: (items: BotGroupDispatchTargetSummary[]) => void
  onProposalUpdated?: (messageId: string, updated: TaskBotGroupDispatchProposal) => void
  onOpenGroup?: (groupId: string) => void
  onOpenChange: (open: boolean) => void
}) {
  const [groups, setGroups] = React.useState<BotGroupDispatchTargetSummary[]>(() => [
    ...(cachedGroups ?? []),
  ])
  const [loadingGroups, setLoadingGroups] = React.useState(false)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [searchQuery, setSearchQuery] = React.useState("")
  const [selectedGroupId, setSelectedGroupId] = React.useState("")
  const [mentions, setMentions] = React.useState<string[]>([])
  const { t } = useI18n()
  const [autoCallback, setAutoCallback] = React.useState(true)
  const [wakeSourceBot, setWakeSourceBot] = React.useState(true)
  const [content, setContent] = React.useState("")
  const [attachments, setAttachments] = React.useState<TaskBotGroupDispatchAttachmentSource[]>([])
  const [advancedExpanded, setAdvancedExpanded] = React.useState(false)
  const [submittingGroupId, setSubmittingGroupId] = React.useState<string | null>(null)
  const [errorText, setErrorText] = React.useState<string | null>(null)
  const idempotencyKeyRef = React.useRef<string>(createDispatchIdempotencyKey())
  const draftDirtyRef = React.useRef(false)
  const submitGuardRef = React.useRef(false)
  const mountedRef = React.useRef(true)
  const listContainerRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const pickDefaultGroupId = React.useCallback(
    (items: readonly BotGroupDispatchTargetSummary[], tgt: TaskBotGroupDispatchDialogTarget | null) => {
      if (items.length === 0) return ""
      const ranked = rankDispatchTargetGroups(items, {
        recommendedGroupId: tgt?.recommendedGroupId,
        candidateGroupIds: tgt?.candidateGroupIds,
      })
      return ranked[0]?.group.groupId ?? items[0]!.groupId
    },
    []
  )

  const [localLoader] = React.useState(createDispatchGroupsLoader)
  const [retry, setRetry] = React.useState(0)
  const requestId = React.useRef(0)
  const latest = React.useRef({ target, savedDraft, cachedGroups, onGroupsLoaded, pickDefaultGroupId, loadGroups })
  React.useLayoutEffect(() => {
    latest.current = { target, savedDraft, cachedGroups, onGroupsLoaded, pickDefaultGroupId, loadGroups }
  })

  // 只在打开或换消息时恢复草稿，避免刷新及草稿回写覆盖编辑。
  React.useLayoutEffect(() => {
    const { target, savedDraft, cachedGroups, pickDefaultGroupId } = latest.current
    if (!open || !target) return
    const initialRefs =
      Array.isArray(target.proposalAttachments)
        ? [...target.proposalAttachments]
        : buildChatAttachmentDispatchRefs(target.attachments)
    const restored = savedDraft?.dirty ? savedDraft : null
    setAutoCallback(restored?.autoCallback ?? true)
    setWakeSourceBot(restored?.wakeSourceBot ?? true)
    setContent(restored ? restored.content : target.content)
    setAttachments(restored ? [...restored.attachments] : initialRefs)
    setMentions(restored ? [...restored.mentions] : [...(target.initialMentions ?? [])])
    setSearchQuery("")
    setAdvancedExpanded(Boolean(restored))
    setSubmittingGroupId(null)
    setErrorText(null)
    draftDirtyRef.current = Boolean(restored)
    idempotencyKeyRef.current =
      restored?.idempotencyKey ||
      target.proposal?.idempotencyKey?.trim() ||
      createDispatchIdempotencyKey()

    if (restored?.selectedGroupId) {
      setSelectedGroupId(restored.selectedGroupId)
    } else if (cachedGroups && cachedGroups.length > 0) {
      setSelectedGroupId(pickDefaultGroupId(cachedGroups, target))
    } else {
      setSelectedGroupId(target.recommendedGroupId?.trim() || "")
    }

  }, [open, target?.draftKey])

  React.useLayoutEffect(() => {
    const generation = requestId
    const id = ++generation.current
    setLoadError(null)
    setLoadingGroups(Boolean(open && botId))
    if (!open || !botId) return
    const { cachedGroups, loadGroups } = latest.current
    if (cachedGroups) setGroups([...cachedGroups])
    void (loadGroups ?? localLoader)(botId).then((items) => {
      if (requestId.current !== id) return
      const { target, onGroupsLoaded, pickDefaultGroupId } = latest.current
      setGroups(items)
      onGroupsLoaded?.(items)
      setSelectedGroupId((prev) =>
        prev && items.some((g) => g.groupId === prev) ? prev : pickDefaultGroupId(items, target)
      )
    }).catch((err) => {
      if (requestId.current !== id) return
      setLoadError(err instanceof Error && err.message === "加载超时" ? "加载超时" : "加载失败")
    }).finally(() => {
      if (requestId.current === id) setLoadingGroups(false)
    })
    // 仅取消本次订阅，预热或重新打开的浮窗仍可复用请求。
    return () => { generation.current++ }
  }, [open, botId, retry, localLoader])

  const persistDraftSnapshot = React.useCallback(
    (next: {
      autoCallback?: boolean
      wakeSourceBot?: boolean
      content: string
      mentions: string[]
      attachments: TaskBotGroupDispatchAttachmentSource[]
      selectedGroupId: string
      dirty: boolean
    }) => {
      const key = target?.draftKey
      if (!key || !onSaveDraft) return
      draftDirtyRef.current = next.dirty
      onSaveDraft(key, {
        autoCallback,
        wakeSourceBot,
        ...next,
        idempotencyKey: idempotencyKeyRef.current,
      })
    },
    [target?.draftKey, onSaveDraft, autoCallback, wakeSourceBot]
  )

  function changeCallback(auto: boolean, wake: boolean) {
    idempotencyKeyRef.current = createDispatchIdempotencyKey()
    setAutoCallback(auto)
    setWakeSourceBot(wake)
    persistDraftSnapshot({ content, mentions, attachments, selectedGroupId, dirty: true,
      autoCallback: auto, wakeSourceBot: wake })
  }

  const busy = submittingGroupId !== null

  // 默认态下滚动聊天区立即无打断收起，保留已有微调草稿。
  React.useEffect(() => {
    const el = scrollContainerRef?.current
    if (!open || !el || advancedExpanded || busy) return
    const handleScroll = () => {
      onOpenChange(false)
    }
    el.addEventListener("scroll", handleScroll, { passive: true })
    return () => el.removeEventListener("scroll", handleScroll)
  }, [open, scrollContainerRef, advancedExpanded, busy, onOpenChange])

  // 自动无聚焦浮出时仍支持直接按 Esc 收起。
  React.useEffect(() => {
    if (!open || busy) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onOpenChange(false)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [open, busy, onOpenChange])

  const rankedGroups = React.useMemo(
    () =>
      rankDispatchTargetGroups(groups, {
        recommendedGroupId: target?.recommendedGroupId,
        candidateGroupIds: target?.candidateGroupIds,
        query: searchQuery,
      }),
    [groups, target?.recommendedGroupId, target?.candidateGroupIds, searchQuery]
  )

  const recommendedItems = React.useMemo(
    () => rankedGroups.filter((item) => item.isRecommended),
    [rankedGroups]
  )
  const otherItems = React.useMemo(
    () => rankedGroups.filter((item) => !item.isRecommended),
    [rankedGroups]
  )
  const showMatchSectionHeader = recommendedItems.length > 0 && otherItems.length > 0

  const displayAttachments = React.useMemo(
    () => buildDisplayDispatchAttachments(attachments, target?.attachments),
    [attachments, target?.attachments]
  )

  const effectiveGroupId = React.useMemo(() => {
    if (selectedGroupId && groups.some((g) => g.groupId === selectedGroupId)) {
      return selectedGroupId
    }
    return rankedGroups[0]?.group.groupId ?? groups[0]?.groupId ?? ""
  }, [selectedGroupId, groups, rankedGroups])

  const selectedGroup = React.useMemo(
    () => groups.find((item) => item.groupId === effectiveGroupId),
    [groups, effectiveGroupId]
  )
  const targetMembers = React.useMemo(
    () => resolveDispatchTargetMembers(selectedGroup),
    [selectedGroup]
  )

  const submitDispatch = async (targetGroupId: string) => {
    if (!botId || submitGuardRef.current || submittingGroupId !== null) return
    const cleanGroupId = targetGroupId.trim()
    if (!cleanGroupId || (!content.trim() && attachments.length === 0)) {
      setErrorText("请填写转发内容或保留至少一个附件")
      return
    }

    const targetGroup = groups.find((item) => item.groupId === cleanGroupId)
    const validMentions = targetGroup
      ? mentions.filter((handle) => targetGroup.memberHandles.includes(handle))
      : mentions

    submitGuardRef.current = true
    setSubmittingGroupId(cleanGroupId)
    setErrorText(null)
    try {
      const body = buildDispatchToGroupInput({
        proposalId: target?.proposalId,
        groupId: cleanGroupId,
        content,
        mentions: validMentions,
        attachments,
        autoCallback,
        wakeSourceBot,
        deliveryMode: "auto",
        sourceMessageId: target?.messageId,
        idempotencyKey: idempotencyKeyRef.current,
      })
      const resp = await gatewayApi.dispatchTaskBotChatToGroup(botId, body, threadId)
      if (target?.draftKey) {
        onClearDraft?.(target.draftKey)
      }
      if (target?.messageId && target?.proposalId && onProposalUpdated) {
        if (resp.proposal) {
          onProposalUpdated(target.messageId, resp.proposal)
        } else if (target.proposal) {
          onProposalUpdated(target.messageId, {
            ...target.proposal,
            status: "dispatched",
            groupId: resp.dispatch.groupId,
            groupName: resp.dispatch.groupName,
            mentions: validMentions,
            content: content.trim(),
            attachments,
            autoCallback,
            wakeSourceBot: autoCallback && wakeSourceBot,
            deliveryMode: "auto",
            dispatchedGroupId: resp.dispatch.groupId,
            dispatchedGroupName: resp.dispatch.groupName,
            dispatchedMessageId: resp.dispatch.groupMessageId,
            dispatchedMessageSeq: resp.dispatch.groupMessageSeq,
            dispatchedAt: resp.dispatch.createdAt,
            routedBotIds: resp.dispatch.routedBotIds,
            steeredBotIds: resp.dispatch.steeredBotIds,
            attachmentCount: resp.dispatch.attachmentCount,
          })
        }
      }
      onOpenChange(false)
      toast.add({
        title: "已转发至协作群",
        description: resp.dispatch.groupName,
        type: "success",
        ...(onOpenGroup
          ? {
              actionProps: {
                children: "前往",
                onClick: () => onOpenGroup(resp.dispatch.groupId),
              },
            }
          : {}),
      })
    } catch (err) {
      setErrorText(formatTaskBotGroupDispatchError(err))
    } finally {
      submitGuardRef.current = false
      setSubmittingGroupId(null)
    }
  }

  const handleGroupRowClick = (groupId: string) => {
    if (submittingGroupId !== null) return
    setErrorText(null)
    if (!advancedExpanded) {
      void submitDispatch(groupId)
      return
    }
    if (groupId !== selectedGroupId) {
      setSelectedGroupId(groupId)
      const nextGroup = groups.find((item) => item.groupId === groupId)
      const nextMentions = nextGroup
        ? mentions.filter((handle) => nextGroup.memberHandles.includes(handle))
        : mentions
      setMentions(nextMentions)
      idempotencyKeyRef.current = createDispatchIdempotencyKey()
      persistDraftSnapshot({
        content,
        mentions: nextMentions,
        attachments,
        selectedGroupId: groupId,
        dirty: draftDirtyRef.current,
      })
    }
  }

  const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
    const container = listContainerRef.current
    if (!container) return
    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button[data-dispatch-group-option='true']")
    )
    if (buttons.length === 0) return
    e.preventDefault()
    const currentIdx = buttons.findIndex((btn) => btn === document.activeElement)
    const nextIdx =
      e.key === "ArrowDown"
        ? currentIdx < 0
          ? 0
          : (currentIdx + 1) % buttons.length
        : currentIdx <= 0
          ? buttons.length - 1
          : currentIdx - 1
    buttons[nextIdx]?.focus()
  }

  const renderGroupRow = ({ group, isRecommended }: RankedBotGroupDispatchTarget) => {
    const isRowSubmitting = submittingGroupId === group.groupId
    const isRowSelected = advancedExpanded && effectiveGroupId === group.groupId
    const desc = group.description?.trim()
    return (
      <button
        key={group.groupId}
        type="button"
        data-dispatch-group-option="true"
        disabled={busy}
        aria-pressed={advancedExpanded ? isRowSelected : undefined}
        onClick={() => handleGroupRowClick(group.groupId)}
        className={cn(
          "group/row flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          isRowSelected
            ? "bg-primary/12 text-foreground"
            : isRecommended
              ? "bg-primary/6 hover:bg-primary/12"
              : "hover:bg-muted/70",
          busy && !isRowSubmitting && "opacity-60"
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <span
            aria-hidden="true"
            className={cn(
              "mt-1.5 size-1.5 shrink-0 rounded-full",
              isRecommended ? "bg-primary" : "bg-muted-foreground/45"
            )}
          />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                data-i18n-ignore="true"
                className="truncate text-[13px] font-medium text-foreground"
              >
                {group.name}
              </span>
              {isRecommended && (
                <span className="shrink-0 rounded bg-primary/12 px-1 py-0 text-[10px] font-medium text-primary">
                  推荐
                </span>
              )}
            </div>
            {desc && (
              <span
                data-i18n-ignore="true"
                className="line-clamp-1 text-[11px] text-muted-foreground"
              >
                {desc}
              </span>
            )}
          </div>
        </div>
        <span className="shrink-0 text-muted-foreground">
          {isRowSubmitting ? (
            <Spinner className="size-3.5 text-primary" />
          ) : isRowSelected ? (
            <CheckIcon className="size-3.5 text-primary" />
          ) : (
            <ArrowRightIcon className="size-3.5 opacity-55 transition-transform duration-150 group-hover/row:translate-x-0.5 group-hover/row:opacity-100 motion-reduce:transform-none" />
          )}
        </span>
      </button>
    )
  }

  const previewText = content.trim()
  const showSearch = groups.length > 5
  const canConfirmExpanded =
    !busy &&
    groups.length > 0 &&
    effectiveGroupId.length > 0 &&
    (previewText.length > 0 || attachments.length > 0)

  if (!target) return null

  return (
    <Popover
      open={open}
      modal={false}
      onOpenChange={(nextOpen) => {
        if (!busy) onOpenChange(nextOpen)
      }}
    >
      <PopoverContent
        anchor={target.anchorEl ?? undefined}
        side="top"
        align="start"
        sideOffset={8}
        showBackdrop={false}
        initialFocus={target.triggerSource === "auto" ? false : undefined}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleListKeyDown}
        className="w-[min(304px,calc(100vw-24px))] max-h-[380px] gap-1.5 overflow-hidden rounded-xl bg-popover p-2 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-150 motion-reduce:duration-0"
      >
        {/* 1. 顶部 1 行极轻摘要（无大标题栏、无关闭大叉） */}
        <div className="flex min-w-0 items-center justify-between gap-2 px-1.5 py-1 text-xs text-muted-foreground">
          <div
            title={previewText || undefined}
            className="flex min-w-0 flex-1 items-center gap-1"
          >
            <span className="shrink-0">转发：</span>
            <span
              data-i18n-ignore={previewText.length > 0 ? "true" : undefined}
              className="min-w-0 flex-1 truncate text-foreground/85"
            >
              {previewText.length > 0 ? previewText : "仅附带文件"}
            </span>
          </div>
          {displayAttachments.length > 0 && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted/75 px-1.5 py-0.5 text-[11px] tabular-nums text-foreground/80">
              <PaperclipIcon className="size-3" />
              <span>{displayAttachments.length}</span>
            </span>
          )}
        </div>

        <Separator />

        {errorText && (
          <Alert variant="destructive" role="alert" className="px-2.5 py-1.5 text-xs">
            <AlertDescription className="text-xs">{errorText}</AlertDescription>
          </Alert>
        )}

        {loadingGroups && groups.length === 0 ? (
          <div className="flex flex-col gap-1.5 px-1 py-1.5">
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
          </div>
        ) : loadError && groups.length === 0 ? (
          <div className="flex items-center justify-between gap-2 px-2 py-3 text-xs text-muted-foreground">
            <span role="alert">{loadError}</span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setRetry((value) => value + 1)}
            >
              重试
            </Button>
          </div>
        ) : groups.length === 0 ? (
          <div className="px-2 py-4 text-center text-xs text-muted-foreground">
            暂无可转发的协作群
          </div>
        ) : (
          <>
            {showSearch && (
              <InputGroup className="h-7.5 shrink-0 bg-muted/45">
                <InputGroupAddon align="inline-start">
                  <SearchIcon className="size-3.5 text-muted-foreground" />
                </InputGroupAddon>
                <InputGroupInput
                  value={searchQuery}
                  disabled={busy}
                  placeholder="筛选协作群"
                  aria-label="筛选协作群"
                  className="text-xs"
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </InputGroup>
            )}

            <div className="flex flex-wrap gap-x-3 gap-y-1 px-2 py-1 text-xs">
              <label className="flex items-center gap-1.5">
                <Checkbox checked={autoCallback} disabled={busy}
                  onCheckedChange={(v) => changeCallback(v, wakeSourceBot)} />
                {t("完成后自动回传")}
              </label>
              <label className="flex items-center gap-1.5 has-disabled:text-muted-foreground">
                <Checkbox checked={autoCallback && wakeSourceBot} disabled={busy || !autoCallback}
                  onCheckedChange={(v) => changeCallback(autoCallback, v)} />
                {t("回传后自动唤醒继续")}
              </label>
            </div>
            <div
              ref={listContainerRef}
              className="flex max-h-[212px] min-h-0 flex-col gap-0.5 overflow-y-auto pr-0.5"
            >
              {rankedGroups.length === 0 ? (
                <div className="py-4 text-center text-xs text-muted-foreground">
                  没有匹配的协作群
                </div>
              ) : showMatchSectionHeader ? (
                <>
                  <div className="px-2 pt-0.5 pb-0.5 text-[11px] font-medium text-muted-foreground">
                    匹配
                  </div>
                  {recommendedItems.map(renderGroupRow)}
                  <Separator className="my-1" />
                  {otherItems.map(renderGroupRow)}
                </>
              ) : (
                rankedGroups.map(renderGroupRow)
              )}
            </div>

            <Collapsible
              open={advancedExpanded}
              onOpenChange={(nextOpen) => {
                if (!busy) setAdvancedExpanded(nextOpen)
              }}
              className="border-t border-border/60 pt-1.5"
            >
              <CollapsibleTrigger
                render={
                  <button
                    type="button"
                    disabled={busy}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none"
                  />
                }
              >
                <span>微调内容 / @成员</span>
                <ChevronDownIcon
                  className={cn(
                    "size-3.5 transition-transform duration-150 motion-reduce:transition-none",
                    advancedExpanded && "rotate-180"
                  )}
                />
              </CollapsibleTrigger>

              <CollapsibleContent className="flex flex-col gap-2 pt-1.5">
                <Textarea
                  value={content}
                  disabled={busy}
                  rows={2}
                  aria-label="转发内容"
                  placeholder="输入要发送到协作群的内容"
                  className="min-h-[60px] max-h-[100px] resize-y bg-background text-xs leading-relaxed"
                  onChange={(e) => {
                    const nextVal = e.target.value
                    setContent(nextVal)
                    setErrorText(null)
                    idempotencyKeyRef.current = createDispatchIdempotencyKey()
                    persistDraftSnapshot({
                      content: nextVal,
                      mentions,
                      attachments,
                      selectedGroupId: effectiveGroupId,
                      dirty: true,
                    })
                  }}
                />

                {targetMembers.length > 0 && (
                  <div className="flex max-h-16 flex-wrap gap-1 overflow-y-auto">
                    {targetMembers.map((member) => {
                      const activeMention = mentions.includes(member.handle)
                      return (
                        <button
                          key={member.handle}
                          type="button"
                          disabled={busy}
                          aria-pressed={activeMention}
                          onClick={() => {
                            const nextMentions = toggleDispatchMention(mentions, member.handle)
                            setMentions(nextMentions)
                            setErrorText(null)
                            idempotencyKeyRef.current = createDispatchIdempotencyKey()
                            persistDraftSnapshot({
                              content,
                              mentions: nextMentions,
                              attachments,
                              selectedGroupId: effectiveGroupId,
                              dirty: true,
                            })
                          }}
                          className={cn(
                            "inline-flex min-h-6 items-center rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                            activeMention
                              ? "border-primary/45 bg-primary/10 font-medium text-foreground"
                              : "border-border/70 bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                          )}
                        >
                          <span data-i18n-ignore="true">{member.name}</span>
                        </button>
                      )
                    })}
                  </div>
                )}

                {displayAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {displayAttachments.map((item, idx) => (
                      <span
                        key={item.key}
                        className="inline-flex max-w-full items-center gap-1 rounded bg-muted/65 px-1.5 py-0.5 text-[11px] text-foreground"
                      >
                        <PaperclipIcon className="size-3 shrink-0 text-muted-foreground" />
                        <span className="max-w-[140px] truncate" data-i18n-ignore="true">
                          {item.label}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`移除附件 ${item.label}`}
                          onClick={() => {
                            const nextAtts = attachments.filter((_, i) => i !== idx)
                            setAttachments(nextAtts)
                            setErrorText(null)
                            idempotencyKeyRef.current = createDispatchIdempotencyKey()
                            persistDraftSnapshot({
                              content,
                              mentions,
                              attachments: nextAtts,
                              selectedGroupId: effectiveGroupId,
                              dirty: true,
                            })
                          }}
                          className="rounded-sm p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <XIcon className="size-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-end">
                  <Button
                    type="button"
                    size="xs"
                    disabled={!canConfirmExpanded}
                    onClick={() => void submitDispatch(effectiveGroupId)}
                  >
                    {busy ? (
                      <Spinner className="size-3" />
                    ) : (
                      <SendIcon data-icon="inline-start" className="size-3" />
                    )}
                    发送
                  </Button>
                </div>
              </CollapsibleContent>
            </Collapsible>
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}

export const TaskBotGroupDispatchDialog = TaskBotGroupDispatchPopover
