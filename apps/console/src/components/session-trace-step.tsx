import * as React from "react"
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
} from "@/components/ui/code-block"
import {
  TraceStepClockText,
  TraceStepStatusIcon,
  formatTraceStepClock,
  normalizeTraceStepStatus,
} from "@/components/trace-step-utils"
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace"
import type { TimelineTraceStep } from "@/lib/sessions-api"
import { cn } from "@/lib/utils"

/**
 * 单条执行流水步骤：
 * - 前置状态完成标记与时间（HH:mm:ss），对齐移动端交互；
 * - 无详情/输出时仅渲染 TraceLine，有详情时切换为 TraceCollapsible + CodeBlock；
 * - 所有步骤默认单行折叠，不随运行态或错误态自动弹开/收起。
 */
export const SessionTraceStepItem = React.memo(function SessionTraceStepItem({
  step,
  compact = false,
}: {
  step: TimelineTraceStep
  compact?: boolean
  autoExpand?: boolean
}) {
  const isReasoning = step.kind === "reasoning"
  const isError = step.status === "error" || step.kind === "error"
  const detailText = step.detail?.trim() ? step.detail : ""
  const hasDetail = detailText.length > 0
  const [expanded, setExpanded] = React.useState(false)

  const normalizedStatus = normalizeTraceStepStatus(isError && step.status !== "running" ? "error" : step.status)
  const lineStatus =
    normalizedStatus === "running"
      ? "running"
      : normalizedStatus === "error"
        ? "error"
        : undefined
  const stepTime = formatTraceStepClock(step.timestamp)

  const line = (
    <TraceLine status={lineStatus} className="text-xs">
      <TraceStepStatusIcon status={normalizedStatus} />
      <TraceStepClockText time={stepTime} />
      <TraceTitle
        className={cn(
          "font-medium",
          isReasoning ? "text-foreground/90" : "text-foreground/80"
        )}
      >
        {step.title}
      </TraceTitle>
    </TraceLine>
  )

  if (!hasDetail) {
    return line
  }

  return (
    <TraceCollapsible
      open={expanded}
      onOpenChange={setExpanded}
    >
      <TraceCollapsibleTrigger className="py-0.5">{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="text-xs">
        {isReasoning ? (
          <div
            data-i18n-ignore="true"
            className={cn(
              "overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap break-words text-muted-foreground",
              compact ? "max-h-40" : "max-h-56"
            )}
          >
            {detailText}
          </div>
        ) : (
          <CodeBlock size="sm" variant={isError ? "destructive" : "default"}>
            <CodeBlockActions>
              <CodeBlockCopyButton value={detailText} />
            </CodeBlockActions>
            <CodeBlockContent wrap className={compact ? "max-h-40" : "max-h-64"}>
              {detailText}
            </CodeBlockContent>
          </CodeBlock>
        )}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
})
