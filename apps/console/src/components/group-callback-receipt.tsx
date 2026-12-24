import { ChevronRightIcon, FileTextIcon, ExternalLinkIcon } from "lucide-react"
import { MarkdownContent } from "@/components/markdown-content"
import { DispatchBody } from "@/components/dispatch-body"
import { Button } from "@/components/ui/button"
import {
  useBotGroupFileAccess,
  type OpenResolvedGroupFile,
} from "@/components/botgroup-file-access"
import { createBotGroupFileLink } from "@/lib/botgroup-file-source"
import type {
  TaskBotGroupCallbackMeta,
  TaskBotGroupCallbackStatus,
} from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { formatCallbackError } from "@/lib/taskbot-group-dispatch"

export function CallbackBadge({
  status,
  at,
  error,
  name,
  mode,
}: {
  status?: TaskBotGroupCallbackStatus
  at?: string
  error?: string
  name?: string
  mode?: "manual" | "auto"
}) {
  const { t, dateLocale } = useI18n()
  if (!status) return null
  const label =
    status === "failed"
      ? t("回传失败")
      : status === "pending"
        ? t("等待回传")
        : mode
          ? t(mode === "manual" ? "已手动回传" : "已自动回传")
          : name
            ? t("已回传给") + " " + name
            : t("已回传结果")
  return (
    <span
      className="inline-flex max-w-full items-center gap-1 text-xs text-muted-foreground tabular-nums"
      title={status === "failed" ? t(formatCallbackError(error)) : undefined}
    >
      <span
        className={`size-1.5 shrink-0 rounded-full ${status === "failed" ? "bg-destructive" : status === "pending" ? "bg-muted-foreground" : "bg-success"}`}
      />
      <span className="truncate">{label}</span>
      {status === "delivered" && at && Number.isFinite(Date.parse(at)) && (
        <time dateTime={at}>
          {new Date(at).toLocaleTimeString(dateLocale, {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      )}
    </span>
  )
}

function externalUrl(value?: string) {
  if (!value || !/^https?:\/\//i.test(value) || !URL.canParse(value)) return
  const url = new URL(value)
  if (!url.username && !url.password) return url.href
}

export function GroupCallbackReceipt({
  meta,
  content,
  onJump,
  onOpenArtifact,
}: {
  meta: TaskBotGroupCallbackMeta
  content: string
  onJump: (groupId: string, seq: number) => void
  onOpenArtifact: OpenResolvedGroupFile
}) {
  const { t } = useI18n()
  const failed = meta.status === "failed"
  const jump = () => onJump(meta.groupId, meta.finalMessageSeq)
  const { openGroupFile, accessDialog } = useBotGroupFileAccess(
    meta.groupId,
    onOpenArtifact
  )
  const open = (href: string, label: string) =>
    openGroupFile(createBotGroupFileLink(meta.groupId, href, label))
  const chip =
    "inline-flex h-7 max-w-full items-center gap-1.5 rounded-lg bg-muted/70 px-2.5 text-xs hover:bg-muted sm:max-w-[220px]"
  return (
    <article
      className={`my-2 flex min-w-0 flex-col gap-2 rounded-xl border-l-[2.5px] bg-card p-3 text-sm shadow-[var(--surface-shadow)] ${failed ? "border-destructive" : "border-success"}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <strong className="truncate" data-i18n-ignore="true">
          {meta.groupName}
        </strong>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs">
          <span
            className={`size-1.5 rounded-full ${failed ? "bg-destructive" : "bg-success"}`}
          />
          {t(failed ? "异常中断" : "已完成")}
        </span>
        {meta.finalSenderName && (
          <span
            className="truncate text-xs text-muted-foreground"
            data-i18n-ignore="true"
          >
            {meta.finalSenderName}
          </span>
        )}
        <Button
          variant="ghost"
          size="xs"
          className="ml-auto shrink-0"
          onClick={jump}
        >
          {t("查看群回复")}
          <ChevronRightIcon data-icon="inline-end" />
        </Button>
      </div>
      {content.trim() ? (
        <DispatchBody>
          <MarkdownContent
            content={content}
            imageGroupId={meta.groupId}
            onOpenFileLink={open}
          />
        </DispatchBody>
      ) : (
        failed &&
        !meta.artifacts?.length &&
        t("协作群执行异常中断，请前往群聊查看详情")
      )}
      {meta.threadFallbackToPrimary && (
        <span className="text-xs text-muted-foreground">
          {t("原会话不可用，结果已回传至主会话")}
        </span>
      )}
      {meta.truncated && (
        <button className="text-left text-xs underline" onClick={jump}>
          {t("部分内容已省略，查看群内完整回复")}
        </button>
      )}
      {!!meta.artifacts?.length && (
        <div
          className="flex min-w-0 flex-wrap gap-1.5 pt-1"
          data-i18n-ignore="true"
        >
          {meta.artifacts.slice(0, 10).map((item, i) => {
            const href = externalUrl(item.url)
            const label = <span className="truncate">{item.label}</span>
            if (href)
              return (
                <a
                  key={i}
                  className={chip}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLinkIcon size={13} />
                  {label}
                </a>
              )
            // 仅有名称的附件无法唯一定位，返回原消息，避免误开同名文件。
            const path =
              item.path || (item.url?.startsWith("file://") ? item.url : "")
            return (
              <button
                key={i}
                type="button"
                className={chip}
                title={path ? item.label : t("查看群回复")}
                onClick={() =>
                  path
                    ? open(
                        item.kind === "attachment"
                          ? "attachments/" + path
                          : path,
                        item.label
                      )
                    : jump()
                }
              >
                <FileTextIcon size={13} />
                {label}
              </button>
            )
          })}
        </div>
      )}
      {accessDialog}
    </article>
  )
}
