import { ConsoleViewBoundary } from "@/components/console-error-boundary"
import { lazyWithRecovery } from "@/lib/console-recovery"
import * as React from "react"
import {
  AlertTriangleIcon,
  ArrowRightToLineIcon,
  ChevronDownIcon,
  CornerDownLeftIcon,
  EyeIcon,
  EyeOffIcon,
  GlobeIcon,
  KeyboardIcon,
  Minimize2Icon,
  SendHorizontalIcon,
  WifiOffIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  ComputerUseActionButtons,
  ComputerUseConnectionIndicator,
  ComputerUseControlBar,
  ComputerUseStatusPill,
} from "@/components/computer-use-control-bar"
import {
  ComputerUseScreen,
  type ComputerUseScreenHandle,
} from "@/components/computer-use-screen"
import {
  useComputerUseSession,
  type ComputerUseStreamFactory,
} from "@/hooks/use-computer-use-session"
import type {
  PendingDirectTakeover,
  PendingHumanApprovalTakeover,
} from "@/hooks/use-computer-use-workspace"
import type { ComputerUseApi } from "@/lib/computer-use-api"
import {
  isComputerUseAvailable,
  isTerminalComputerUseStatus,
  type ComputerUseCapabilities,
  type ComputerUseInput,
  type ComputerUseScreenFrame,
  type ComputerUseSession,
} from "@/lib/computer-use-protocol"
import type { ComputerUseConnection } from "@/lib/computer-use-stream"
import { cn } from "@/lib/utils"

const ComputerUseVncScreen = lazyWithRecovery(() =>
  import("@/components/computer-use-vnc-screen").then((module) => ({
    default: module.ComputerUseVncScreen,
  }))
)

export type { PendingHumanApprovalTakeover }

export interface ComputerUseSessionPanelProps {
  sessionId: string
  capabilities: ComputerUseCapabilities
  visible?: boolean
  fullscreen?: boolean
  isTaskBot?: boolean
  startError?: string
  pendingApproval?: PendingHumanApprovalTakeover | null
  pendingDirectTakeover?: PendingDirectTakeover | null
  onNewTask?(): void
  onExitFullscreen?(): void
  onClearBrowserState?(): Promise<void>
  onSessionChange?(session: ComputerUseSession | null): void
  api?: ComputerUseApi
  streamFactory?: ComputerUseStreamFactory
}

function SafeInputBar({
  inputRef,
  fullscreen = false,
  inputPending,
  onSendInput,
  onCollapse,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>
  fullscreen?: boolean
  inputPending: boolean
  onSendInput(event: ComputerUseInput): boolean
  onCollapse?: () => void
}) {
  const [masked, setMasked] = React.useState(false)

  return (
    <form
      className={cn(
        fullscreen
          ? "flex items-center gap-1 rounded-2xl border border-border/80 bg-background/96 p-1.5 shadow-lg dark:border-border dark:bg-card/96"
          : "shrink-0 border-t border-border/60 bg-background/95 px-3 py-2"
      )}
      onSubmit={(event) => {
        event.preventDefault()
        if (inputPending) return
        const value = inputRef.current?.value ?? ""
        // 受控的一次性输入：不进入 React 状态、历史、日志或剪贴板；发送前清空 DOM。
        if (inputRef.current) inputRef.current.value = ""
        if (value) onSendInput({ type: "type", text: value })
      }}
    >
      <div
        className={cn(
          "flex h-9 w-full items-center gap-1 rounded-lg border border-input bg-card pr-1 pl-1.5 transition-shadow focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20 dark:bg-card/85",
          fullscreen && "rounded-xl border-border/60"
        )}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant={masked ? "secondary" : "ghost"}
                aria-label={masked ? "显示内容" : "隐藏内容"}
                aria-pressed={masked}
                disabled={inputPending}
                onClick={() => setMasked((prev) => !prev)}
                className="size-6.5 shrink-0 rounded-md"
              />
            }
          >
            {masked ? (
              <EyeOffIcon className="size-3.5" />
            ) : (
              <EyeIcon className="size-3.5" />
            )}
          </TooltipTrigger>
          <TooltipContent side="top">
            {masked ? "显示内容（支持中文输入）" : "隐藏内容（密码模式）"}
          </TooltipContent>
        </Tooltip>

        <input
          ref={inputRef}
          disabled={inputPending}
          type={masked ? "password" : "text"}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={4096}
          aria-label="一次性输入"
          placeholder={
            masked
              ? "隐私模式：输入密码或验证码"
              : "输入中文、验证码或密码，回车发送"
          }
          className="min-w-0 flex-1 bg-transparent px-1.5 text-xs text-foreground outline-none placeholder:text-muted-foreground/65 disabled:opacity-50"
        />

        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="下一输入框"
                  disabled={inputPending}
                  onClick={() => onSendInput({ type: "keypress", keys: ["Tab"] })}
                  className="size-6.5 rounded-md"
                />
              }
            >
              <ArrowRightToLineIcon className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent side="top">下一输入框 (Tab)</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="发送回车"
                  disabled={inputPending}
                  onClick={() =>
                    onSendInput({ type: "keypress", keys: ["Enter"] })
                  }
                  className="size-6.5 rounded-md"
                />
              }
            >
              <CornerDownLeftIcon className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent side="top">发送回车 (Enter)</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="submit"
                  size="icon-xs"
                  aria-label="发送到页面"
                  disabled={inputPending}
                  className="h-6.5 w-7 rounded-md bg-primary text-primary-foreground hover:bg-primary/85"
                />
              }
            >
              <SendHorizontalIcon className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent side="top">发送到页面</TooltipContent>
          </Tooltip>

          {fullscreen && onCollapse && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label="收起输入条"
                    onClick={onCollapse}
                    className="size-6.5 rounded-md"
                  />
                }
              >
                <ChevronDownIcon className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent side="top">收起输入条</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>
    </form>
  )
}

export function ComputerUseSessionPanel(props: ComputerUseSessionPanelProps) {
  return isComputerUseAvailable(props.capabilities) ? (
    <SessionPanel key={props.sessionId} {...props} />
  ) : null
}

function SessionPanel({
  sessionId,
  capabilities,
  api,
  streamFactory,
  visible = true,
  fullscreen = false,
  isTaskBot = false,
  pendingApproval,
  pendingDirectTakeover,
  onNewTask,
  onExitFullscreen,
  onClearBrowserState,
  onSessionChange,
  startError,
}: ComputerUseSessionPanelProps) {
  const screen = React.useRef<ComputerUseScreenHandle>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const handledApprovalRef = React.useRef<string | null>(null)
  const handledDirectTakeoverRef = React.useRef<number | null>(null)
  const hintTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const [vncFallback, setVncFallback] = React.useState(false)
  const [vncConnection, setVncConnection] =
    React.useState<ComputerUseConnection>("connecting")
  const [vncRetry, setVncRetry] = React.useState(0)
  const [readOnlyHint, setReadOnlyHint] = React.useState(false)
  const [floatingInputCollapsed, setFloatingInputCollapsed] =
    React.useState(false)

  const onFrame = React.useCallback(
    (frame: ComputerUseScreenFrame | null) => screen.current?.showFrame(frame),
    []
  )
  const state = useComputerUseSession({
    sessionId,
    active: visible,
    api,
    streamFactory,
    onFrame,
    onSessionChange,
  })
  const { takeoverFromApproval, requestDirectTakeover, setVncConnectionId } =
    state

  const wantsVnc = capabilities.vncAvailable === true && !vncFallback
  const { session } = state
  const terminal = Boolean(session && isTerminalComputerUseStatus(session.status))
  const enabled =
    state.hasLease &&
    state.pending === null &&
    state.connection === "connected" &&
    session?.status === "user_control"

  const displayConnection: ComputerUseConnection = wantsVnc
    ? state.connection === "disconnected" || vncConnection === "disconnected"
      ? "disconnected"
      : state.connection === "connected" && vncConnection === "connected"
        ? "connected"
        : "connecting"
    : state.connection

  const showReadOnlyHint = React.useCallback(() => {
    if (enabled || session?.status !== "agent_running") return
    setReadOnlyHint(true)
    if (hintTimerRef.current !== null) clearTimeout(hintTimerRef.current)
    hintTimerRef.current = setTimeout(() => {
      hintTimerRef.current = null
      setReadOnlyHint(false)
    }, 2_000)
  }, [enabled, session?.status])

  React.useEffect(() => {
    return () => {
      if (hintTimerRef.current !== null) clearTimeout(hintTimerRef.current)
    }
  }, [])

  React.useEffect(() => {
    if (enabled || !visible) setReadOnlyHint(false)
    if (!enabled && inputRef.current) inputRef.current.value = ""
  }, [enabled, visible])

  React.useEffect(() => {
    if (!fullscreen) {
      setFloatingInputCollapsed(false)
    }
  }, [fullscreen])

  // 全屏非操控态支持 Esc 退出全屏；全屏操控态下 Esc 透传给远端网页，绝不误退全屏。
  React.useEffect(() => {
    if (!fullscreen || !onExitFullscreen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      if (enabled) return
      event.preventDefault()
      onExitFullscreen()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [fullscreen, enabled, onExitFullscreen])

  React.useEffect(() => {
    if (!pendingApproval) {
      handledApprovalRef.current = null
      return
    }
    if (handledApprovalRef.current === pendingApproval.approvalId) return
    handledApprovalRef.current = pendingApproval.approvalId
    let active = true
    void takeoverFromApproval((signal) =>
      pendingApproval.approve(sessionId, signal)
    ).then(
      () => {
        if (active) pendingApproval.onSuccess()
      },
      (cause) => {
        if (active) pendingApproval.onError(cause)
      }
    )
    return () => {
      active = false
    }
  }, [pendingApproval, sessionId, takeoverFromApproval])

  React.useEffect(() => {
    if (!pendingDirectTakeover) {
      handledDirectTakeoverRef.current = null
      return
    }
    if (handledDirectTakeoverRef.current === pendingDirectTakeover.requestId) {
      return
    }
    handledDirectTakeoverRef.current = pendingDirectTakeover.requestId
    let active = true
    void requestDirectTakeover().finally(() => {
      if (active) pendingDirectTakeover.onSettled()
    })
    return () => {
      active = false
    }
  }, [pendingDirectTakeover, requestDirectTakeover])

  const handleReconnect = React.useCallback(() => {
    if (state.connection === "disconnected") {
      state.reconnect()
    }
    if (wantsVnc) {
      setVncRetry((prev) => prev + 1)
    }
  }, [state, wantsVnc])

  const alertMessage =
    state.error ||
    (session?.status === "created" ? startError : "") ||
    (session?.status === "failed" ? session.reason : "")

  return (
    <section
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      aria-label="浏览器任务"
    >
      {fullscreen && (
        <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-background/96 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <GlobeIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate text-sm font-semibold tracking-tight">
              浏览器
            </span>
            <ComputerUseStatusPill status={session?.status} />
            {session?.incognito && (
              <span className="inline-flex h-5 shrink-0 items-center rounded-full border border-border/70 bg-muted/60 px-1.5 text-[10px] text-muted-foreground">
                无痕
              </span>
            )}
            <ComputerUseConnectionIndicator connection={displayConnection} />
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <ComputerUseActionButtons
              session={session}
              connection={state.connection}
              hasLease={state.hasLease}
              pending={state.pending}
              inputPending={state.inputPending}
              isTaskBot={isTaskBot}
              onCommand={(action) => void state.command(action)}
              onNewTask={onNewTask}
              onClearBrowserState={onClearBrowserState}
            />
            <span
              aria-hidden="true"
              className="mx-1 h-4 w-px bg-border/80"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1.5"
              onClick={onExitFullscreen}
            >
              <Minimize2Icon className="size-3.5" />
              <span>退出全屏</span>
            </Button>
          </div>
        </header>
      )}

      {session?.status === "waiting_user" && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-2.5 border-b border-warning-border bg-warning-soft px-3.5 py-2"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangleIcon className="size-3.5 shrink-0 text-warning-foreground" />
            <span
              title={session.reason || "需要人工处理"}
              className="truncate text-xs font-medium text-warning-foreground"
              data-i18n-ignore={session.reason ? "true" : undefined}
            >
              {session.reason || "需要人工处理"}
            </span>
          </div>
          <Button
            type="button"
            size="xs"
            disabled={state.pending !== null || state.connection !== "connected"}
            onClick={() => void state.command("takeover")}
          >
            开始接管
          </Button>
        </div>
      )}

      {session?.status === "user_control" &&
        !state.hasLease &&
        state.connection === "connected" && (
          <p
            role="status"
            className="shrink-0 border-b border-border/60 bg-muted/50 px-3.5 py-2 text-xs text-muted-foreground"
          >
            其他窗口正在操作，稍后可接管
          </p>
        )}

      {alertMessage && (
        <p
          role="alert"
          className="shrink-0 border-b border-destructive-border bg-destructive-soft px-3.5 py-2 text-xs text-destructive-foreground"
          data-i18n-ignore={session?.status === "failed" ? "true" : undefined}
        >
          {alertMessage}
        </p>
      )}

      <div
        className={cn(
          "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/55 dark:bg-[oklch(0.115_0.005_256)]",
          fullscreen ? "p-3" : "p-1.5"
        )}
      >
        {wantsVnc ? (
          <ConsoleViewBoundary
            fallback={
              <div className="flex h-full w-full items-center justify-center rounded-[10px] border border-border/70 bg-background">
                <p role="status" className="text-sm text-muted-foreground">
                  等待浏览器画面
                </p>
              </div>
            }
          >
            <ComputerUseVncScreen
              sessionId={sessionId}
              enabled={enabled}
              visible={visible}
              terminal={terminal}
              agentRunning={session?.status === "agent_running"}
              retryNonce={vncRetry}
              onReadOnlyClick={showReadOnlyHint}
              onConnectionChange={setVncConnection}
              onVncConnectionId={setVncConnectionId}
              onFallbackToJpeg={() => {
                setVncConnectionId(null)
                setVncFallback(true)
              }}
            />
          </ConsoleViewBoundary>
        ) : (
          <ComputerUseScreen
            ref={screen}
            enabled={enabled && !state.inputPending}
            visible={visible}
            agentRunning={session?.status === "agent_running"}
            onReadOnlyClick={showReadOnlyHint}
            onInput={state.sendInput}
          />
        )}

        {state.inputPending && (
          <span
            role="status"
            className="pointer-events-none absolute top-3 right-3 z-10 rounded-full border border-border/70 bg-background/95 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground shadow-xs"
          >
            正在执行操作，请稍候
          </span>
        )}

        {readOnlyHint && !enabled && (
          <span
            role="status"
            className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full border border-border/80 bg-popover/96 px-3 py-1 text-xs text-popover-foreground shadow-md"
          >
            点击「暂停并接管」即可操作页面
          </span>
        )}

        {!terminal && displayConnection === "disconnected" && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5 bg-background/72 backdrop-blur-xs">
            <WifiOffIcon className="size-5 text-muted-foreground" />
            <p className="text-xs font-medium text-foreground">
              画面连接已断开
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleReconnect}
            >
              重新连接
            </Button>
          </div>
        )}

        {fullscreen && enabled && (
          floatingInputCollapsed ? (
            <button
              type="button"
              onClick={() => {
                setFloatingInputCollapsed(false)
                requestAnimationFrame(() => inputRef.current?.focus())
              }}
              className="absolute right-4 bottom-4 z-30 inline-flex h-9 items-center gap-1.5 rounded-full border border-border/80 bg-background/96 px-3.5 text-xs font-medium text-foreground shadow-md transition-colors hover:bg-card"
            >
              <KeyboardIcon className="size-3.5" />
              <span>安全输入</span>
            </button>
          ) : (
            <div className="absolute bottom-4 left-1/2 z-30 w-[min(540px,calc(100%-32px))] -translate-x-1/2">
              <SafeInputBar
                fullscreen
                inputRef={inputRef}
                inputPending={state.inputPending}
                onSendInput={state.sendInput}
                onCollapse={() => setFloatingInputCollapsed(true)}
              />
            </div>
          )
        )}
      </div>

      {!fullscreen && (
        <>
          {enabled && (
            <SafeInputBar
              inputRef={inputRef}
              inputPending={state.inputPending}
              onSendInput={state.sendInput}
            />
          )}
          <ComputerUseControlBar
            session={session}
            connection={state.connection}
            hasLease={state.hasLease}
            pending={state.pending}
            inputPending={state.inputPending}
            isTaskBot={isTaskBot}
            onCommand={(action) => void state.command(action)}
            onNewTask={onNewTask}
            onClearBrowserState={onClearBrowserState}
          />
        </>
      )}
    </section>
  )
}
