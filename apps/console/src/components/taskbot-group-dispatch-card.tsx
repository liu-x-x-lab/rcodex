import { useI18n } from "@/lib/i18n"
import { CallbackBadge } from "./group-callback-receipt"
import * as React from "react"
import {
  ArrowUpRightIcon,
  CheckCircle2Icon,
  PaperclipIcon,
  SendIcon,
  XIcon,
} from "lucide-react"

import { Spinner } from "@/components/ui/spinner"
import {
  gatewayApi,
  type BotGroupDispatchTargetSummary,
  type TaskBotAttachment,
  type TaskBotGroupDispatchProposal,
} from "@/lib/gateway-api"
import { formatTaskBotGroupDispatchError } from "@/lib/taskbot-group-dispatch"

function SingleGroupDispatchProposalPill({
  botId,
  messageId,
  proposal,
  messageAttachments,
  groups,
  onProposalUpdated,
  onOpenDispatchPicker,
  onOpenGroup,
}: {
  botId: string
  messageId: string
  proposal: TaskBotGroupDispatchProposal
  messageAttachments?: readonly TaskBotAttachment[]
  groups: readonly BotGroupDispatchTargetSummary[]
  onProposalUpdated: (messageId: string, updated: TaskBotGroupDispatchProposal) => void
  onOpenDispatchPicker: (
    anchorEl: HTMLElement | null,
    messageId: string,
    proposal: TaskBotGroupDispatchProposal,
    messageAttachments?: readonly TaskBotAttachment[]
  ) => void
  onOpenGroup?: (groupId: string) => void
}) {
  const { t } = useI18n()
  const [cancelling, setCancelling] = React.useState(false)
  const [errorText, setErrorText] = React.useState<string | null>(null)
  const busyRef = React.useRef(false)

  const matchedGroup = React.useMemo(
    () => groups.find((item) => item.groupId === proposal.groupId),
    [groups, proposal.groupId]
  )

  const handleCancel = async () => {
    if (busyRef.current || cancelling) return
    busyRef.current = true
    setCancelling(true)
    setErrorText(null)
    try {
      const resp = await gatewayApi.cancelTaskBotGroupDispatch(botId, proposal.id)
      onProposalUpdated(messageId, resp.proposal)
    } catch (err) {
      setErrorText(formatTaskBotGroupDispatchError(err))
    } finally {
      busyRef.current = false
      setCancelling(false)
    }
  }

  if (proposal.status === "dispatched") {
    const targetGroupId = proposal.dispatchedGroupId || proposal.groupId
    const targetGroupName =
      proposal.dispatchedGroupName || proposal.groupName || matchedGroup?.name || "协作群"
    const count = proposal.attachmentCount ?? proposal.attachments.length

    return (
      <div className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-full bg-success-soft/45 px-2.5 py-1 text-xs text-foreground">
        <CheckCircle2Icon className="size-3.5 shrink-0 text-success-foreground" />
        <span className="truncate">
          <span>{proposal.autoDispatched ? t("已自动投放至") : t("已转发至")}</span>
          <span className="ml-1 font-medium" data-i18n-ignore="true">
            {targetGroupName}
          </span>
        </span>
        <CallbackBadge status={proposal.callbackStatus} at={proposal.callbackAt} error={proposal.callbackError} />
        {count > 0 && (
          <span className="inline-flex items-center gap-0.5 text-[11px] tabular-nums text-muted-foreground">
            <PaperclipIcon className="size-3" />
            <span>{count}</span>
          </span>
        )}
        {onOpenGroup && targetGroupId && (
          <button
            type="button"
            onClick={() => onOpenGroup(targetGroupId)}
            className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10"
          >
            <span>前往</span>
            <ArrowUpRightIcon className="size-3 shrink-0" />
          </button>
        )}
      </div>
    )
  }

  if (proposal.status === "cancelled") {
    return (
      <span className="inline-flex items-center text-xs text-muted-foreground/80">
        已取消转发
      </span>
    )
  }

  const targetName = proposal.groupName || matchedGroup?.name
  const attachmentCount = proposal.attachments?.length ?? 0

  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      {proposal.autoDispatchFallbackReason && <span role="status" className="rounded-lg bg-amber-500/10 px-2 py-1 text-xs text-amber-800 dark:text-amber-200">{t(proposal.autoDispatchFallbackReason)}</span>}
      <div className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted/55 py-0.5 pr-1 pl-2.5 text-xs">
        <button
          type="button"
          disabled={cancelling}
          onClick={(e) =>
            onOpenDispatchPicker(e.currentTarget, messageId, proposal, messageAttachments)
          }
          className="inline-flex min-w-0 items-center gap-1.5 py-0.5 text-left text-foreground transition-colors hover:text-primary disabled:pointer-events-none"
        >
          <SendIcon className="size-3 shrink-0 text-primary" />
          {targetName ? (
            <span className="truncate">
              <span>待转发：</span>
              <span data-i18n-ignore="true" className="font-medium">
                {targetName}
              </span>
              <span className="ml-1 text-muted-foreground">（点击选群）</span>
            </span>
          ) : (
            <span className="truncate">待转发（点击选群）</span>
          )}
          {attachmentCount > 0 && (
            <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] tabular-nums text-muted-foreground">
              <PaperclipIcon className="size-3" />
              <span>{attachmentCount}</span>
            </span>
          )}
        </button>
        <button
          type="button"
          disabled={cancelling}
          aria-label="取消转发"
          onClick={() => void handleCancel()}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none"
        >
          {cancelling ? <Spinner className="size-3" /> : <XIcon className="size-3" />}
        </button>
      </div>
      {errorText && (
        <span role="alert" className="px-1 text-[11px] text-destructive-foreground">
          {errorText}
        </span>
      )}
    </div>
  )
}

/** 入口 A：单聊消息下方无框单行轻胶囊（待选态点击就地再锚定弹出浮窗）。 */
export function TaskBotGroupDispatchCards({
  botId,
  messageId,
  proposals,
  messageAttachments,
  groups,
  onProposalUpdated,
  onOpenDispatchPicker,
  onOpenGroup,
}: {
  botId: string
  messageId: string
  proposals: readonly TaskBotGroupDispatchProposal[]
  messageAttachments?: readonly TaskBotAttachment[]
  groups: readonly BotGroupDispatchTargetSummary[]
  onProposalUpdated: (messageId: string, updated: TaskBotGroupDispatchProposal) => void
  onOpenDispatchPicker: (
    anchorEl: HTMLElement | null,
    messageId: string,
    proposal: TaskBotGroupDispatchProposal,
    messageAttachments?: readonly TaskBotAttachment[]
  ) => void
  onOpenGroup?: (groupId: string) => void
}) {
  if (!Array.isArray(proposals) || proposals.length === 0) return null

  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-1.5 pt-1">
      {proposals.map((proposal) => (
        <SingleGroupDispatchProposalPill
          key={proposal.id}
          botId={botId}
          messageId={messageId}
          proposal={proposal}
          messageAttachments={messageAttachments}
          groups={groups}
          onProposalUpdated={onProposalUpdated}
          onOpenDispatchPicker={onOpenDispatchPicker}
          onOpenGroup={onOpenGroup}
        />
      ))}
    </div>
  )
}
