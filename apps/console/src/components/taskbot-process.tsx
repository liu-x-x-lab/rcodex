import * as React from "react"
import { AlertCircleIcon, CheckCircle2Icon, CheckIcon, CopyIcon } from "lucide-react"
import {
  TraceStepClockText,
  TraceStepStatusIcon,
  formatTraceStepClock,
  normalizeTraceStepStatus,
} from "@/components/trace-step-utils"
import { Button } from "@/components/ui/button"
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
} from "@/components/ui/code-block"
import { Spinner } from "@/components/ui/spinner"
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace"
import { getConsoleDateLocale, useI18n } from "@/lib/i18n"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import { formatTraceElapsed } from "@/lib/sessions-api"
import { cn } from "@/lib/utils"
import {
  hasProcessRowIntrinsicOverflow,
  publicRows,
  splitProcessStepTitle,
  type ProcessItem,
  type TaskBotProcess,
  type TaskBotProcessBook,
} from "@/lib/taskbot-process"

// 执行步骤行共享单例 ResizeObserver，消除百条步骤行 O(N) 观察器与挂载期同步强制回流。
const processRowResizeCallbacks = new WeakMap<Element, () => void>()
const pendingProcessRowElements = new Set<Element>()
let sharedProcessRowObserver: ResizeObserver | null = null
let sharedProcessRowRafId: number | null = null

function flushProcessRowMeasurements() {
  sharedProcessRowRafId = null
  const targets = Array.from(pendingProcessRowElements)
  pendingProcessRowElements.clear()
  for (const el of targets) {
    processRowResizeCallbacks.get(el)?.()
  }
}

function scheduleProcessRowMeasure(el: Element) {
  pendingProcessRowElements.add(el)
  if (sharedProcessRowRafId !== null) return
  sharedProcessRowRafId = window.requestAnimationFrame(flushProcessRowMeasurements)
}

function getSharedProcessRowObserver(): ResizeObserver | null {
  if (typeof ResizeObserver !== "function") return null
  if (!sharedProcessRowObserver) {
    sharedProcessRowObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        scheduleProcessRowMeasure(entry.target)
      }
    })
  }
  return sharedProcessRowObserver
}

function observeProcessRowElement(el: Element, callback: () => void) {
  processRowResizeCallbacks.set(el, callback)
  getSharedProcessRowObserver()?.observe(el)
  scheduleProcessRowMeasure(el)
  return () => {
    processRowResizeCallbacks.delete(el)
    pendingProcessRowElements.delete(el)
    sharedProcessRowObserver?.unobserve(el)
  }
}

function ProcessTextCopyButton({ value }: { value: string }) {
  const { isEnglish } = useI18n()
  const [copied, setCopied] = React.useState(false)

  React.useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label={isEnglish ? (copied ? "Copied" : "Copy") : copied ? "已复制" : "复制"}
      className="absolute top-0 right-0 opacity-70 transition-opacity hover:opacity-100 pointer-coarse:opacity-100"
      onClick={() => {
        copyTextToClipboard(value)
          .then(() => setCopied(true))
          .catch(() => {})
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  )
}

const ProcessRow = React.memo(function ProcessRow({
  row,
  expanded,
  onToggle,
}: {
  row: ProcessItem
  expanded: boolean
  onToggle: (itemId: string) => void
}) {
  const summaryRef = React.useRef<HTMLSpanElement | null>(null)
  const toolRef = React.useRef<HTMLSpanElement | null>(null)
  const [isTruncated, setIsTruncated] = React.useState(false)

  const clockTime = formatTraceStepClock(row.at)
  const intrinsicOverflow = hasProcessRowIntrinsicOverflow(row)

  const isTextRow = row.kind === "text"
  const parsed = React.useMemo(
    () =>
      isTextRow
        ? {
            toolName: "",
            summary: row.text.split(/\r?\n/)[0]?.trim() ?? "",
            firstLine: row.text.split(/\r?\n/)[0]?.trim() ?? "",
          }
        : splitProcessStepTitle(row.title),
    [isTextRow, row]
  )

  React.useLayoutEffect(() => {
    const measure = () => {
      const summaryEl = summaryRef.current
      const toolEl = toolRef.current
      const next =
        (summaryEl ? summaryEl.scrollWidth > summaryEl.clientWidth + 1 : false) ||
        (toolEl ? toolEl.scrollWidth > toolEl.clientWidth + 1 : false)
      setIsTruncated((prev) => (prev === next ? prev : next))
    }
    const cleanups: Array<() => void> = []
    if (summaryRef.current) cleanups.push(observeProcessRowElement(summaryRef.current, measure))
    if (toolRef.current) cleanups.push(observeProcessRowElement(toolRef.current, measure))
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [parsed.summary, parsed.toolName, clockTime])

  const canExpand = intrinsicOverflow || isTruncated || expanded

  if (isTextRow) {
    const lineContent = (
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <TraceStepClockText time={clockTime} />
        <span
          ref={summaryRef}
          className={cn(
            "min-w-0 flex-1 truncate text-sm leading-relaxed",
            row.phase === "final_answer"
              ? "font-semibold text-foreground"
              : "font-medium text-foreground"
          )}
        >
          {parsed.firstLine}
        </span>
      </span>
    )

    if (!canExpand) {
      return (
        <div className="flex min-h-7 w-full min-w-0 items-center gap-2 py-1 pointer-coarse:min-h-11">
          {lineContent}
        </div>
      )
    }

    return (
      <TraceCollapsible
        open={expanded}
        onOpenChange={() => onToggle(row.itemId)}
      >
        <TraceCollapsibleTrigger className="min-h-7 w-full min-w-0 justify-between gap-2 py-1 pointer-coarse:min-h-11">
          {lineContent}
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="min-w-0">
          <div className="relative min-w-0 pr-8">
            <div
              className={cn(
                "max-h-56 overflow-y-auto text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]",
                row.phase === "final_answer"
                  ? "font-semibold text-foreground"
                  : "text-foreground/90"
              )}
            >
              {row.text}
            </div>
            <ProcessTextCopyButton value={row.text} />
          </div>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    )
  }

  const normalizedStatus = normalizeTraceStepStatus(row.status)
  const isError = normalizedStatus === "error"
  const detailText = row.detail?.trim() ? row.detail : ""
  const expandedBody = detailText ? `${row.title}\n${detailText}` : row.title

  const stepLineContent = (
    <span
      data-slot="trace-line"
      data-status={isError ? "error" : normalizedStatus === "running" ? "running" : undefined}
      className={cn(
        "flex min-w-0 flex-1 items-center gap-2 text-xs",
        normalizedStatus === "done"
          ? "text-muted-foreground"
          : isError
            ? "font-semibold text-destructive"
            : "font-medium text-foreground"
      )}
    >
      <TraceStepStatusIcon status={row.status} className="size-3.5 shrink-0" />
      <TraceStepClockText time={clockTime} />
      {parsed.toolName && (
        <span
          ref={toolRef}
          className={cn(
            "max-w-[45%] shrink-0 truncate font-mono text-xs font-semibold",
            isError ? "text-destructive" : "text-foreground/90"
          )}
        >
          {parsed.toolName}
        </span>
      )}
      {parsed.summary && (
        <span
          ref={summaryRef}
          className={cn(
            "min-w-0 flex-1 truncate text-xs",
            (row.kind === "command" || parsed.toolName) && "font-mono"
          )}
        >
          {parsed.summary}
        </span>
      )}
    </span>
  )

  if (!canExpand) {
    return (
      <div className="flex min-h-7 w-full min-w-0 items-center gap-2 py-1 pointer-coarse:min-h-11">
        {stepLineContent}
      </div>
    )
  }

  return (
    <TraceCollapsible
      open={expanded}
      onOpenChange={() => onToggle(row.itemId)}
    >
      <TraceCollapsibleTrigger className="min-h-7 w-full min-w-0 justify-between gap-2 py-1 text-xs pointer-coarse:min-h-11">
        {stepLineContent}
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="min-w-0 text-xs">
        <CodeBlock size="sm" variant={isError ? "destructive" : "default"}>
          <CodeBlockActions>
            <CodeBlockCopyButton value={expandedBody} />
          </CodeBlockActions>
          <CodeBlockContent wrap className="max-h-48 sm:max-h-64">
            {expandedBody}
          </CodeBlockContent>
        </CodeBlock>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
})

// 首次按真实换行高度布局。远离视口的分段卸载正文，保留实测高度以免滚动跳动。
function ProcessBlock({
  rows,
  expandedIds,
  onToggle,
}: {
  rows: ProcessItem[]
  expandedIds: Set<string>
  onToggle: (itemId: string) => void
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  const [height, setHeight] = React.useState<number>()
  React.useEffect(() => {
    const el = ref.current
    if (!el || !window.IntersectionObserver) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        setHeight(
          entry.isIntersecting || !entry.boundingClientRect.height
            ? undefined
            : entry.boundingClientRect.height
        )
      },
      {
        root: el.closest('[data-slot="message-scroller-viewport"]'),
        rootMargin: "800px",
      }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={ref} style={{ height }} className="min-w-0">
      {height == null &&
        rows.map((row) => (
          <ProcessRow
            key={row.itemId}
            row={row}
            expanded={expandedIds.has(row.itemId)}
            onToggle={onToggle}
          />
        ))}
    </div>
  )
}

function ProcessList({
  rows,
  expandedIds,
  onToggle,
  children,
}: {
  rows: ProcessItem[]
  expandedIds: Set<string>
  onToggle: (itemId: string) => void
  children?: React.ReactNode
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  const previous = React.useRef(0)
  React.useLayoutEffect(() => {
    const el = ref.current
    const viewport = el?.closest<HTMLElement>(
      '[data-slot="message-scroller-viewport"]'
    )
    if (!el || !viewport) return
    const adjust = () => {
      const rect = el.getBoundingClientRect()
      const delta = rect.height - previous.current
      const top = viewport.getBoundingClientRect().top
      if (delta && rect.top + previous.current <= top)
        viewport.scrollTop += delta
      else if (
        delta &&
        viewport.scrollHeight -
          delta -
          viewport.scrollTop -
          viewport.clientHeight <=
          40
      )
        viewport.scrollTop = viewport.scrollHeight
      previous.current = rect.height
    }
    // 实时区移到终答上方时已有相同正文，不能把整段高度当作新增量。
    previous.current = el.getBoundingClientRect().height
    if (typeof ResizeObserver !== "function") return
    const observer = new ResizeObserver(adjust)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return (
    <div
      ref={ref}
      className="w-full min-w-0 [overflow-anchor:none]"
      data-i18n-ignore="true"
    >
      {Array.from({ length: Math.ceil(rows.length / 24) }, (_, i) => (
        <ProcessBlock
          key={i}
          rows={rows.slice(i * 24, i * 24 + 24)}
          expandedIds={expandedIds}
          onToggle={onToggle}
        />
      ))}
      {children}
    </div>
  )
}

function formatTraceHeaderClock(iso?: string): string {
  if (!iso) return ""
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  try {
    return new Date(ms).toLocaleTimeString(getConsoleDateLocale(), {
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return ""
  }
}

function getProcessRowHeaderTitle(row: ProcessItem | undefined): string {
  if (!row) return ""
  const raw = row.kind === "text" ? row.text : row.title
  return raw.split(/\r?\n/)[0]?.trim() ?? ""
}

function TurnProcess({
  book,
  turnId,
  turn,
  answer,
  live,
}: {
  book: TaskBotProcessBook
  turnId: string
  turn: TaskBotProcess
  answer?: string
  live: boolean
}) {
  const snapshot = React.useSyncExternalStore(turn.subscribe, turn.getSnapshot)
  const { isEnglish } = useI18n()
  const [open, setOpen] = React.useState(() => book.isTurnOpen(turnId))
  // 将行级展开状态提升到 TurnProcess 层，避免离屏 ProcessBlock 卸载重建时丢失展开态；切轮或重置时清零。
  const [expandedIds, setExpandedIds] = React.useState<Set<string>>(() => new Set())

  React.useEffect(() => {
    setOpen(book.isTurnOpen(turnId))
    setExpandedIds(new Set())
  }, [book, turnId, turn])

  const handleOuterOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      book.setTurnOpen(turnId, nextOpen)
      setOpen(nextOpen)
    },
    [book, turnId]
  )

  const handleToggle = React.useCallback((itemId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(itemId)) next.delete(itemId)
      else next.add(itemId)
      return next
    })
  }, [])

  React.useEffect(() => {
    if (!live) void turn.refresh()
    const resume = () => {
      if (live || turn.getSnapshot().failed) void turn.refresh()
    }
    window.addEventListener("online", resume)
    return () => window.removeEventListener("online", resume)
  }, [turn, live])

  const visibleRows = React.useMemo(
    () => publicRows(snapshot.rows, answer),
    [snapshot.rows, answer]
  )

  const hasRunning = React.useMemo(
    () =>
      visibleRows.some(
        (row) => row.kind !== "text" && normalizeTraceStepStatus(row.status) === "running"
      ),
    [visibleRows]
  )

  const [nowMs, setNowMs] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!hasRunning) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => window.clearInterval(timer)
  }, [hasRunning])

  if (visibleRows.length === 0 && !snapshot.failed) {
    return null
  }

  const lastRow = visibleRows[visibleRows.length - 1]
  // 外层仅在拉取失败或非运行态且末步本身为错误时标红。
  const hasError = Boolean(
    snapshot.failed ||
      (!hasRunning &&
        lastRow &&
        lastRow.kind !== "text" &&
        normalizeTraceStepStatus(lastRow.status) === "error")
  )

  const startedAt = visibleRows.find((row) => Boolean(row.at))?.at
  const endedAt = hasRunning
    ? undefined
    : visibleRows.findLast((row) => Boolean(row.at))?.at
  const timeLabel = formatTraceHeaderClock(startedAt || endedAt)
  const elapsedLabel = formatTraceElapsed(startedAt, endedAt, hasRunning, nowMs)
  const lastTitle = getProcessRowHeaderTitle(lastRow).slice(0, 48)
  const summaryPrefix = hasRunning
    ? `执行中（${visibleRows.length} 步）`
    : `已处理 ${visibleRows.length} 步`

  return (
    <Trace className="gap-1.5">
      <TraceCollapsible open={open} onOpenChange={handleOuterOpenChange}>
        <TraceCollapsibleTrigger className="w-full justify-between rounded-full bg-muted/35 px-3 py-1.5 text-xs transition-colors hover:bg-muted/55">
          <TraceLine
            status={hasRunning ? "running" : hasError ? "error" : undefined}
            className="min-w-0 flex-1 text-xs"
          >
            <TraceIcon className="size-3.5 [&_svg:not([class*='size-'])]:size-3.5">
              {hasRunning ? (
                <Spinner />
              ) : hasError ? (
                <AlertCircleIcon className="text-destructive" />
              ) : (
                <CheckCircle2Icon className="text-success" />
              )}
            </TraceIcon>
            {timeLabel && (
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground/75 tabular-nums">
                {timeLabel}
              </span>
            )}
            {!hasRunning && (
              <span
                className={cn(
                  "shrink-0 font-medium",
                  hasError ? "text-destructive" : "text-success"
                )}
              >
                {hasError ? "失败" : "已完成"}
              </span>
            )}
            <TraceTitle className="font-medium text-foreground/85">
              {summaryPrefix}
              {lastTitle ? ` · ${lastTitle}` : ""}
            </TraceTitle>
            {elapsedLabel && (
              <TraceDescription className="ml-auto pl-2 text-[11px] tabular-nums">
                {elapsedLabel}
              </TraceDescription>
            )}
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="flex flex-col gap-1.5 text-xs">
          <ProcessList
            rows={visibleRows}
            expandedIds={expandedIds}
            onToggle={handleToggle}
          >
            {snapshot.failed && (
              <Button
                variant="ghost"
                className="min-h-11"
                onClick={() => void turn.refresh()}
              >
                {isEnglish ? "Retry" : "加载失败，点击重试"}
              </Button>
            )}
          </ProcessList>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

export const TaskBotProcessView = React.memo(function TaskBotProcessView({
  book,
  turnId,
  answer,
  live,
}: {
  book: TaskBotProcessBook
  turnId: string
  answer?: string
  live?: boolean
}) {
  return (
    <TurnProcess
      key={turnId}
      book={book}
      turnId={turnId}
      turn={book.turn(turnId)}
      answer={answer}
      live={Boolean(live)}
    />
  )
})
