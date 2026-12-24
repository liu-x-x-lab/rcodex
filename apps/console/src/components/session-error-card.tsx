import * as React from "react"
import {
  AlertCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CornerDownLeftIcon,
  RotateCcwIcon,
} from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
} from "@/components/ui/code-block"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

export interface SessionErrorCardProps {
  message: string
  code?: string
  detail?: string
  compact?: boolean
  className?: string
  promptText?: string
  retrying?: boolean
  onRetry?: (prompt: string) => void
  onPrefill?: (prompt: string) => void
}

/**
 * 会话错误提示卡：使用原生 Alert + CodeBlock 展示错误摘要与堆栈详情，
 * 支持「重试 / 回填指令 / 查看详情」，方便失败轮次 1 次点击恢复。
 */
export const SessionErrorCard = React.memo(function SessionErrorCard({
  message,
  code,
  detail,
  compact = false,
  className,
  promptText,
  retrying = false,
  onRetry,
  onPrefill,
}: SessionErrorCardProps) {
  const [detailOpen, setDetailOpen] = React.useState(false)
  const cleanMessage = message.trim()
  const cleanDetail = detail?.trim() || ""
  const summary = cleanMessage.split(/\r?\n/, 1)[0] || cleanMessage
  const expandableText =
    cleanDetail && cleanDetail !== summary
      ? cleanDetail
      : cleanMessage.includes("\n") || cleanMessage.length > 96
        ? cleanMessage
        : ""
  const cleanPrompt = promptText?.trim() || ""
  const hasActions = Boolean((cleanPrompt && (onRetry || onPrefill)) || expandableText)

  return (
    <Alert variant="destructive" className={cn("gap-2 px-3.5 py-2.5", className)}>
      <AlertCircleIcon />
      <div className="col-start-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <AlertTitle
            data-i18n-ignore="true"
            className={cn("min-w-0 break-words", compact ? "text-xs" : "text-sm")}
          >
            {summary}
          </AlertTitle>
          {code && (
            <Badge variant="danger" data-i18n-ignore="true">
              {code}
            </Badge>
          )}
        </div>

        {hasActions && (
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            {cleanPrompt && onRetry && (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={retrying}
                onClick={() => onRetry(cleanPrompt)}
              >
                {retrying ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <RotateCcwIcon data-icon="inline-start" />
                )}
                重试
              </Button>
            )}
            {cleanPrompt && onPrefill && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => onPrefill(cleanPrompt)}
              >
                <CornerDownLeftIcon data-icon="inline-start" />
                回填指令
              </Button>
            )}
            {expandableText && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                aria-expanded={detailOpen}
                onClick={() => setDetailOpen((v) => !v)}
              >
                {detailOpen ? (
                  <ChevronDownIcon data-icon="inline-start" />
                ) : (
                  <ChevronRightIcon data-icon="inline-start" />
                )}
                {detailOpen ? "收起详情" : "查看详情"}
              </Button>
            )}
          </div>
        )}
      </div>

      {expandableText && detailOpen && (
        <AlertDescription className="col-start-2 mt-1">
          <CodeBlock size="sm" variant="destructive">
            <CodeBlockActions>
              <CodeBlockCopyButton value={expandableText} />
            </CodeBlockActions>
            <CodeBlockContent
              wrap
              data-i18n-ignore="true"
              className={compact ? "max-h-36" : "max-h-56"}
            >
              {expandableText}
            </CodeBlockContent>
          </CodeBlock>
        </AlertDescription>
      )}
    </Alert>
  )
})
