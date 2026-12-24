import { ConsoleViewBoundary } from "@/components/console-error-boundary"
import { lazyWithRecovery } from "@/lib/console-recovery"
import * as React from "react"
import {
  FoldHorizontalIcon,
  Maximize2Icon,
  MonitorIcon,
  UnfoldHorizontalIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  ComputerUseStatusPill,
} from "@/components/computer-use-control-bar"
import {
  RightSideDrawerShell,
} from "@/components/right-side-drawer-shell"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { ModelCatalogProvider } from "@/components/model-picker-popover"
import type {
  ComputerUseSessionPanelProps,
} from "@/components/computer-use-session-panel"
import type {
  PendingDirectTakeover,
  PendingHumanApprovalTakeover,
} from "@/hooks/use-computer-use-workspace"
import {
  computerUseApi,
  type ComputerUseApi,
} from "@/lib/computer-use-api"
import type { ComputerUseStreamFactory } from "@/hooks/use-computer-use-session"
import type { ComputerUseCapabilityStatus } from "@/hooks/use-computer-use-capabilities"
import type { useComputerUseLaunch } from "@/hooks/use-computer-use-launch"
import type {
  ComputerUseCapabilities,
  ComputerUseSession,
  ComputerUseStatus,
} from "@/lib/computer-use-protocol"
import { cn } from "@/lib/utils"

const ComputerUseSessionPanel = lazyWithRecovery(() =>
  import("@/components/computer-use-session-panel").then((module) => ({
    default: module.ComputerUseSessionPanel,
  }))
)
const ComputerUseCreateForm = lazyWithRecovery(() =>
  import("@/components/computer-use-create-form").then((module) => ({
    default: module.ComputerUseCreateForm,
  }))
)

const SIDEBAR_WIDTH_STORAGE_KEY = "rcodex:computer-use-sidebar-width"
const DEFAULT_SIDEBAR_WIDTH = 520
const WIDENED_SIDEBAR_WIDTH = 700
const MIN_SIDEBAR_WIDTH = 420
const MAX_SIDEBAR_WIDTH = 760

function readStoredSidebarWidth(): number {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY)
    const parsed = raw ? Number(raw) : NaN
    if (
      Number.isFinite(parsed) &&
      parsed >= MIN_SIDEBAR_WIDTH &&
      parsed <= MAX_SIDEBAR_WIDTH
    ) {
      return Math.round(parsed)
    }
  } catch {
    // 忽略受限环境下的 storage 访问失败
  }
  return DEFAULT_SIDEBAR_WIDTH
}

function writeStoredSidebarWidth(width: number): void {
  try {
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(width))
  } catch {
    // 忽略 storage 写入失败
  }
}

export interface ComputerUseTriggerButtonProps {
  capabilityStatus: ComputerUseCapabilityStatus
  open: boolean
  status?: ComputerUseStatus | null
  unreadFailed?: boolean
  onToggle: () => void
}

function resolveTriggerMeta(
  open: boolean,
  status?: ComputerUseStatus | null,
  unreadFailed = false
): {
  badgeLabel?: string
  dotClass?: string
  badgeVariant?: "warning" | "secondary" | "destructive"
  highlightClass?: string
  tooltip: string
} {
  switch (status) {
    case "waiting_user":
      return {
        badgeLabel: "待接管",
        dotClass: "bg-warning motion-safe:animate-pulse",
        badgeVariant: "warning",
        highlightClass: "border border-warning-border bg-warning-soft/65",
        tooltip: "需要人工处理，点击立即接管",
      }
    case "user_control":
      return {
        badgeLabel: "接管中",
        dotClass: "bg-primary",
        badgeVariant: "secondary",
        tooltip: "正在人工接管，点击返回操作",
      }
    case "agent_running":
    case "handoff_back":
      return {
        badgeLabel: "运行中",
        dotClass: "bg-primary motion-safe:animate-pulse",
        badgeVariant: "secondary",
        tooltip: "浏览器运行中，点击查看",
      }
    case "created":
    case "starting":
      return {
        dotClass: "bg-primary motion-safe:animate-pulse",
        tooltip: "正在准备浏览器",
      }
    case "failed":
      return {
        ...(unreadFailed ? { badgeLabel: "失败", badgeVariant: "destructive" as const } : {}),
        dotClass: "bg-destructive",
        tooltip: "浏览器任务失败，点击查看原因",
      }
    default:
      return {
        tooltip: open ? "收起浏览器" : "打开浏览器",
      }
  }
}

/** 顶栏「浏览器」统一入口按钮，按能力可用态显隐并实时呈现任务徽标。 */
export function ComputerUseTriggerButton({
  capabilityStatus,
  open,
  status,
  unreadFailed = false,
  onToggle,
}: ComputerUseTriggerButtonProps) {
  if (capabilityStatus !== "available") return null
  const meta = resolveTriggerMeta(open, status, unreadFailed)
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="sm"
            variant={open ? "secondary" : "ghost"}
            aria-pressed={open}
            onClick={onToggle}
            className={cn("shrink-0 gap-1.5", meta.highlightClass)}
          />
        }
      >
        <MonitorIcon data-icon="inline-start" />
        <span>浏览器</span>
        {meta.dotClass && (
          <span
            aria-hidden="true"
            className={cn("size-1.5 shrink-0 rounded-full", meta.dotClass)}
          />
        )}
        {meta.badgeLabel && (
          <Badge
            variant={meta.badgeVariant ?? "secondary"}
            className="h-4 px-1.5 py-0 text-[10px] leading-none"
          >
            {meta.badgeLabel}
          </Badge>
        )}
      </TooltipTrigger>
      <TooltipContent side="bottom">{meta.tooltip}</TooltipContent>
    </Tooltip>
  )
}

export interface ComputerUseSidePanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  capabilityStatus: ComputerUseCapabilityStatus
  capabilities: ComputerUseCapabilities | null
  snapshot: ComputerUseSession | null
  launch: ReturnType<typeof useComputerUseLaunch>
  pendingApproval?: PendingHumanApprovalTakeover | null
  pendingDirectTakeover?: PendingDirectTakeover | null
  targetKey?: string
  taskBotId?: string
  providerId?: string
  model?: string
  catalog?: ModelCatalogProvider[]
  catalogLoaded?: boolean
  api?: ComputerUseApi
  streamFactory?: ComputerUseStreamFactory
  onSessionChange?: ComputerUseSessionPanelProps["onSessionChange"]
  onNewTask?: () => void
}

/**
 * 右侧非阻塞浏览器工作区：
 * - 宽屏并排推入无遮罩，中屏右贴边浮层，窄屏全屏滑入；
 * - 收起不中断后端任务，且人工接管期间保留控制租约，仅暂停画布离屏解码与绘制。
 */
export function ComputerUseSidePanel({
  open,
  onOpenChange,
  capabilityStatus,
  capabilities,
  snapshot,
  launch,
  pendingApproval,
  pendingDirectTakeover,
  targetKey,
  taskBotId,
  api,
  streamFactory,
  onSessionChange,
  onNewTask,
}: ComputerUseSidePanelProps) {
  const [width, setWidth] = React.useState<number>(() => readStoredSidebarWidth())
  const [fullscreen, setFullscreen] = React.useState(false)
  const isWidened = width >= 620
  const activeSessionId = launch.sessionId
  const showSessionPanel = Boolean(activeSessionId && !launch.pending)

  React.useEffect(() => {
    if (!open || !showSessionPanel) {
      setFullscreen(false)
    }
  }, [open, showSessionPanel])

  const updateWidth = React.useCallback((next: number) => {
    const clamped = Math.round(
      Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, next))
    )
    setWidth(clamped)
    writeStoredSidebarWidth(clamped)
  }, [])

  if (capabilityStatus !== "available" || !capabilities) return null

  const effectiveApi = api ?? computerUseApi
  const clearBrowserState =
    taskBotId && effectiveApi.clearTaskBotBrowserState
      ? async () => {
          await effectiveApi.clearTaskBotBrowserState!(taskBotId)
        }
      : undefined

  return (
    <RightSideDrawerShell
      open={open}
      fullscreen={fullscreen && showSessionPanel}
      hideHeader={fullscreen && showSessionPanel}
      ariaLabel="浏览器"
      backAriaLabel="返回"
      closeAriaLabel="收起浏览器"
      closeTitle="收起（后台继续运行）"
      title="浏览器"
      headerExtra={
        snapshot ? (
          <div className="flex items-center gap-1.5">
            <ComputerUseStatusPill status={snapshot.status} />
            {snapshot.incognito && (
              <span className="inline-flex h-5 items-center rounded-full border border-border/70 bg-muted/60 px-1.5 text-[10px] text-muted-foreground">
                无痕
              </span>
            )}
          </div>
        ) : null
      }
      headerActions={
        <div className="flex items-center gap-0.5">
          {showSessionPanel && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="全屏操作"
                    onClick={() => setFullscreen(true)}
                  />
                }
              >
                <Maximize2Icon />
              </TooltipTrigger>
              <TooltipContent side="bottom">全屏操作</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className="hidden shrink-0 xl:inline-flex"
                  aria-label={isWidened ? "标准视图" : "加宽视图"}
                  onClick={() =>
                    updateWidth(
                      isWidened ? DEFAULT_SIDEBAR_WIDTH : WIDENED_SIDEBAR_WIDTH
                    )
                  }
                />
              }
            >
              {isWidened ? <FoldHorizontalIcon /> : <UnfoldHorizontalIcon />}
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {isWidened ? "标准视图" : "加宽视图"}
            </TooltipContent>
          </Tooltip>
        </div>
      }
      widthClassName={
        open
          ? "md:w-[min(560px,calc(100%-48px))] xl:w-[min(var(--cu-drawer-w),calc(100%-360px))]"
          : "md:w-[min(560px,calc(100%-48px))]"
      }
      innerWidthClassName="xl:w-full"
      drawerStyle={
        { "--cu-drawer-w": `${width}px` } as React.CSSProperties
      }
      resizable={{
        width,
        minWidth: MIN_SIDEBAR_WIDTH,
        maxWidth: MAX_SIDEBAR_WIDTH,
        onWidthChange: updateWidth,
        onResetWidth: () => updateWidth(DEFAULT_SIDEBAR_WIDTH),
      }}
      closeOnEscape={!fullscreen}
      onRequestClose={() => onOpenChange(false)}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {launch.error && !activeSessionId && (
          <p
            role="alert"
            className="shrink-0 border-b border-destructive-border bg-destructive-soft px-3.5 py-2 text-xs text-destructive-foreground"
          >
            {launch.error}
          </p>
        )}
        {(open || Boolean(activeSessionId)) && (
          <ConsoleViewBoundary
            fallback={
              <div className="flex flex-1 items-center justify-center">
                <p role="status" className="text-sm text-muted-foreground">
                  正在准备工作空间
                </p>
              </div>
            }
          >
            {showSessionPanel ? (
              <ComputerUseSessionPanel
                sessionId={activeSessionId!}
                capabilities={capabilities}
                visible={open}
                fullscreen={fullscreen}
                isTaskBot={Boolean(taskBotId)}
                api={api}
                streamFactory={streamFactory}
                pendingApproval={pendingApproval}
                pendingDirectTakeover={pendingDirectTakeover}
                onSessionChange={onSessionChange}
                onExitFullscreen={() => setFullscreen(false)}
                onClearBrowserState={clearBrowserState}
                onNewTask={() => {
                  setFullscreen(false)
                  onNewTask?.()
                  launch.reset()
                }}
                startError={launch.error}
              />
            ) : (
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                <ComputerUseCreateForm
                  targetKey={targetKey}
                  pending={launch.pending}
                  isTaskBot={Boolean(taskBotId)}
                  persistentProfileSupported={
                    capabilities.persistentProfile !== false
                  }
                  onSubmit={(input) => void launch.launch(input)}
                  onClearBrowserState={clearBrowserState}
                />
              </div>
            )}
          </ConsoleViewBoundary>
        )}
      </div>
    </RightSideDrawerShell>
  )
}
