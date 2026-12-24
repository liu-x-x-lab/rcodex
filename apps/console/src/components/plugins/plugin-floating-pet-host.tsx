import * as React from "react"
import { MoreHorizontalIcon, PawPrintIcon } from "lucide-react"
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu"
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { toast } from "@/components/ui/toast"
import {
  PluginPetContextMenuContent,
  PluginPetDropdownMenuContent,
} from "@/components/plugins/plugin-pet-menu"
import { usePluginPetAsset } from "@/components/plugins/use-plugin-pet-asset"
import { useWindowActive } from "@/lib/window-activity"
import {
  anchorToPetPosition,
  isPluginWidgetAnchor,
  isPluginWidgetSize,
  PET_SIZE_DIMENSIONS,
  readPetPreferences,
  readPetSessionHidden,
  resolveRenderedPetSize,
  writePetPreferences,
  writePetSessionHidden,
  type PetPreferences,
} from "@/lib/plugin-pet-preferences"
import {
  isPluginPetActiveState,
  PET_IDLE_FREEZE_MS,
  pluginPetAriaLabel,
  pluginPetStatusSummary,
  pluginPetTransitionDelayMs,
  resolvePluginPetState,
  shouldFreezePetAnimation,
  type PluginPetSignals,
  type PluginPetState,
} from "@/lib/plugin-pet-state"
import {
  pluginsApi,
  type PluginView,
  type PluginWidgetDef,
  type PluginWidgetSize,
} from "@/lib/plugins-api"
import { cn } from "@/lib/utils"

interface PluginFloatingPetHostProps {
  plugins: PluginView[]
  signals: PluginPetSignals
  activeView: string
  drawerOpen: boolean
  drawerWidth: number
  onNavigateView: (view: string) => void
}

interface ViewportSize {
  width: number
  height: number
}

interface WorkspaceBounds {
  left: number
  right: number
  top: number
  bottom: number
}

interface DragSession {
  pointerId: number
  startX: number
  startY: number
  originLeft: number
  originTop: number
  moved: boolean
}

const COMPOSER_SAFE_BOTTOM = 148
const COMPACT_SAFE_BOTTOM = 72
const TOP_SAFE_AREA = 56
const EDGE_INSET = 16
const INTERACTION_THROTTLE_MS = 1_800
const GLOBAL_BUBBLE_GAP_MS = 8_000
const SAME_BUBBLE_COOLDOWN_MS = 45_000
const FAILURE_DURATION_MS = 6_000
const COMPLETION_DURATION_MS = 3_500

function useViewportSize(): ViewportSize {
  const [size, setSize] = React.useState<ViewportSize>(() => ({
    width: typeof window === "undefined" ? 1_440 : window.innerWidth,
    height: typeof window === "undefined" ? 900 : window.innerHeight,
  }))

  React.useEffect(() => {
    let frame = 0
    const update = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        setSize((prev) => {
          const next = { width: window.innerWidth, height: window.innerHeight }
          return prev.width === next.width && prev.height === next.height ? prev : next
        })
      })
    }
    update()
    window.addEventListener("resize", update)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener("resize", update)
    }
  }, [])

  return size
}

function useWorkspaceBounds(viewport: ViewportSize): WorkspaceBounds {
  const [bounds, setBounds] = React.useState<WorkspaceBounds>(() => ({
    left: 0,
    right: viewport.width,
    top: 0,
    bottom: viewport.height,
  }))

  React.useEffect(() => {
    const element = document.querySelector<HTMLElement>('[data-slot="sidebar-inset"]')
    let frame = 0
    const update = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        const rect = element?.getBoundingClientRect()
        const next = rect
          ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
          : { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight }
        setBounds((prev) =>
          prev.left === next.left &&
          prev.right === next.right &&
          prev.top === next.top &&
          prev.bottom === next.bottom
            ? prev
            : next
        )
      })
    }
    update()
    window.addEventListener("resize", update)
    const observer = element ? new ResizeObserver(update) : null
    if (element) observer?.observe(element)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener("resize", update)
      observer?.disconnect()
    }
  }, [viewport.height, viewport.width])

  return bounds
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = React.useState(() =>
    typeof window === "undefined" ? false : window.matchMedia(query).matches
  )

  React.useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [query])

  return matches
}

function useDocumentVisible(): boolean {
  const [visible, setVisible] = React.useState(() =>
    typeof document === "undefined" ? true : document.visibilityState === "visible"
  )
  React.useEffect(() => {
    const update = () => setVisible(document.visibilityState === "visible")
    document.addEventListener("visibilitychange", update)
    return () => document.removeEventListener("visibilitychange", update)
  }, [])
  return visible
}

function readSleepAfterMinutes(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value)
  return parsed === 0 || parsed === 3 || parsed === 5 || parsed === 10 ? parsed : 5
}

function resolveInitialState(
  signals: PluginPetSignals,
  widget: PluginWidgetDef
): PluginPetState {
  const resolved = resolvePluginPetState({
    disconnected: signals.disconnected,
    pendingApprovalCount: signals.pendingApprovalCount,
    runningCount: signals.runningCount,
    queuedCount: signals.queuedCount,
    failureActive: false,
    completionActive: false,
    sleepReady: false,
  })
  if (widget.states[resolved]) return resolved
  if (widget.states[widget.defaultState]) return widget.defaultState as PluginPetState
  return (Object.keys(widget.states)[0] as PluginPetState | undefined) ?? "idle"
}

function PetFallbackBadge({ state }: { state: PluginPetState }) {
  const tone =
    state === "failed"
      ? "bg-destructive"
      : state === "approval"
        ? "bg-warning"
        : state === "completed"
          ? "bg-success"
          : isPluginPetActiveState(state)
            ? "bg-info"
            : "bg-muted-foreground"
  return (
    <div className="relative flex size-11 items-center justify-center rounded-full bg-popover text-popover-foreground shadow-md ring-1 ring-border/80">
      <svg viewBox="0 0 44 44" aria-hidden="true" className="size-8">
        <path
          d="M10 15c-4-4-6-8-5-10 4 0 8 2 11 6M34 15c4-4 6-8 5-10-4 0-8 2-11 6"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="2.5"
        />
        <path
          d="M11 22c0-6 5-10 11-10s11 4 11 10v4c0 6-5 10-11 10s-11-4-11-10v-4Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
        />
        <circle cx="18" cy="23" r="1.5" fill="currentColor" />
        <circle cx="26" cy="23" r="1.5" fill="currentColor" />
      </svg>
      <span className={cn("absolute -right-0.5 -top-0.5 size-2.5 rounded-full ring-2 ring-popover", tone)} />
    </div>
  )
}

function FloatingPetWidget({
  plugin,
  widget,
  signals,
  viewport,
  workspace,
  activeView,
  drawerOpen,
  drawerWidth,
  onNavigateView,
}: {
  plugin: PluginView
  widget: PluginWidgetDef
  signals: PluginPetSignals
  viewport: ViewportSize
  workspace: WorkspaceBounds
  activeView: string
  drawerOpen: boolean
  drawerWidth: number
  onNavigateView: (view: string) => void
}) {
  const defaultAnchor = isPluginWidgetAnchor(plugin.settings.defaultAnchor)
    ? plugin.settings.defaultAnchor
    : isPluginWidgetAnchor(widget.defaultAnchor)
      ? widget.defaultAnchor
      : "bottom-right"
  const settingSize = isPluginWidgetSize(plugin.settings.size)
    ? plugin.settings.size
    : isPluginWidgetSize(widget.defaultSize)
      ? widget.defaultSize
      : "md"
  const showBubbleSetting = plugin.settings.showBubble !== false
  const sleepAfterMinutes = readSleepAfterMinutes(plugin.settings.sleepAfterMinutes)

  const [prefs, setPrefs] = React.useState<PetPreferences>(() =>
    readPetPreferences(plugin.id, defaultAnchor)
  )
  const [sessionHidden, setSessionHidden] = React.useState(() => readPetSessionHidden(plugin.id))
  const [now, setNow] = React.useState(Date.now)
  const pageVisible = useDocumentVisible()
  const windowActive = useWindowActive()
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
  const [ghostMode, setGhostMode] = React.useState(false)
  const [dragging, setDragging] = React.useState(false)
  const [dragPosition, setDragPosition] = React.useState<{ left: number; top: number } | null>(null)
  const dragPositionRef = React.useRef<{ left: number; top: number } | null>(null)
  const dragRef = React.useRef<DragSession | null>(null)
  const suppressClickUntilRef = React.useRef(0)
  const viewportRef = React.useRef(viewport)
  React.useLayoutEffect(() => {
    viewportRef.current = viewport
  })

  const preferredSize = prefs.size ?? settingSize
  const renderedSize = resolveRenderedPetSize(preferredSize, viewport.width)
  const dimensions = PET_SIZE_DIMENSIONS[renderedSize]
  const hitboxWidth = Math.min(1, Math.max(0.2, widget.hitbox?.widthRatio ?? 0.52))
  const hitboxHeight = Math.min(1, Math.max(0.2, widget.hitbox?.heightRatio ?? 0.86))

  const initialPetState = React.useMemo(() => resolveInitialState(signals, widget), [signals, widget])
  const [displayState, setDisplayState] = React.useState<PluginPetState>(initialPetState)
  const displayStateRef = React.useRef(displayState)
  React.useLayoutEffect(() => {
    displayStateRef.current = displayState
  })
  const stateEnteredAtRef = React.useRef(now)

  const [failureActive, setFailureActive] = React.useState(false)
  const [completionActive, setCompletionActive] = React.useState(false)
  const [sleepReady, setSleepReady] = React.useState(false)
  const [idleFreezeReady, setIdleFreezeReady] = React.useState(false)
  const [interactionNonce, setInteractionNonce] = React.useState(0)
  const failureTimerRef = React.useRef<number | null>(null)
  const completionTimerRef = React.useRef<number | null>(null)
  const lastFailurePulseRef = React.useRef(signals.failurePulse)
  const lastCompletionFailurePulseRef = React.useRef(signals.failurePulse)
  const previousRunningRef = React.useRef(signals.runningCount)

  const [bubble, setBubble] = React.useState<string | null>(null)
  const bubbleTimerRef = React.useRef<number | null>(null)
  const lastGlobalBubbleAtRef = React.useRef(0)
  const bubbleCooldownByStateRef = React.useRef(new Map<string, number>())
  const lastInteractionAtRef = React.useRef(0)
  const bubbleSequenceRef = React.useRef(0)

  const states = widget.states
  const effectiveState = states[displayState] ? displayState : widget.defaultState

  React.useEffect(() => {
    setIdleFreezeReady(false)
    if (reducedMotion || !windowActive || effectiveState !== "idle") return
    const timer = window.setTimeout(() => setIdleFreezeReady(true), PET_IDLE_FREEZE_MS)
    return () => window.clearTimeout(timer)
  }, [effectiveState, interactionNonce, reducedMotion, windowActive])

  const freezeStatic = shouldFreezePetAnimation({
    windowActive,
    displayState: effectiveState,
    idleFreezeReady,
    reducedMotion,
  })
  const asset = usePluginPetAsset({
    pluginId: plugin.id,
    states,
    state: effectiveState,
    enabled: plugin.enabled && !plugin.circuitOpen,
    reducedMotion,
    freezeStatic,
  })

  const visibleSrc = asset.src

  const commitPrefs = React.useCallback(
    (updater: (current: PetPreferences) => PetPreferences) => {
      setPrefs((current) => {
        const next = updater(current)
        writePetPreferences(plugin.id, next)
        return next
      })
    },
    [plugin.id]
  )

  React.useEffect(() => {
    if (prefs.snoozeUntil === null) return
    const remaining = prefs.snoozeUntil - Date.now()
    if (remaining <= 0) {
      commitPrefs((current) => ({ ...current, snoozeUntil: null }))
      return
    }
    const timer = window.setTimeout(() => {
      setNow(Date.now())
      commitPrefs((current) => ({ ...current, snoozeUntil: null }))
    }, remaining)
    return () => window.clearTimeout(timer)
  }, [commitPrefs, prefs.snoozeUntil])

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Alt") setGhostMode(true)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Alt") setGhostMode(false)
    }
    const clear = () => setGhostMode(false)
    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("keyup", onKeyUp)
    window.addEventListener("blur", clear)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("keyup", onKeyUp)
      window.removeEventListener("blur", clear)
    }
  }, [])

  React.useEffect(() => {
    if (signals.failurePulse <= lastFailurePulseRef.current) return
    lastFailurePulseRef.current = signals.failurePulse
    setFailureActive(true)
    setCompletionActive(false)
    if (failureTimerRef.current !== null) window.clearTimeout(failureTimerRef.current)
    failureTimerRef.current = window.setTimeout(() => {
      failureTimerRef.current = null
      setFailureActive(false)
    }, FAILURE_DURATION_MS)
  }, [signals.failurePulse])

  React.useEffect(() => {
    const previousRunning = previousRunningRef.current
    previousRunningRef.current = signals.runningCount
    const failureJustArrived = signals.failurePulse > lastCompletionFailurePulseRef.current
    lastCompletionFailurePulseRef.current = signals.failurePulse
    if (
      previousRunning > 0 &&
      signals.runningCount === 0 &&
      !signals.disconnected &&
      !failureJustArrived
    ) {
      setCompletionActive(true)
      if (completionTimerRef.current !== null) window.clearTimeout(completionTimerRef.current)
      completionTimerRef.current = window.setTimeout(() => {
        completionTimerRef.current = null
        setCompletionActive(false)
      }, COMPLETION_DURATION_MS)
    }
  }, [signals.disconnected, signals.failurePulse, signals.runningCount])

  const activityKey = `${signals.pendingApprovalCount}:${signals.runningCount}:${signals.queuedCount}:${signals.disconnected}`
  React.useEffect(() => {
    setSleepReady(false)
    if (
      sleepAfterMinutes <= 0 ||
      signals.disconnected ||
      signals.pendingApprovalCount > 0 ||
      signals.runningCount > 0 ||
      signals.queuedCount > 0
    ) {
      return
    }
    if (!pageVisible) return
    // 每次交互后都重新挂起休眠定时器，避免节流窗口内早退导致后续永不进入休眠。
    const sleepDelayMs = Math.max(INTERACTION_THROTTLE_MS, sleepAfterMinutes * 60_000)
    const timer = window.setTimeout(() => setSleepReady(true), sleepDelayMs)
    return () => window.clearTimeout(timer)
  }, [
    activityKey,
    interactionNonce,
    pageVisible,
    signals.disconnected,
    signals.pendingApprovalCount,
    signals.queuedCount,
    signals.runningCount,
    sleepAfterMinutes,
  ])

  const candidateState = resolvePluginPetState({
    disconnected: signals.disconnected,
    pendingApprovalCount: signals.pendingApprovalCount,
    runningCount: signals.runningCount,
    queuedCount: signals.queuedCount,
    failureActive,
    completionActive,
    sleepReady,
  })

  React.useEffect(() => {
    const delay = pluginPetTransitionDelayMs(
      displayStateRef.current,
      candidateState,
      stateEnteredAtRef.current
    )
    if (!Number.isFinite(delay)) return
    const timer = window.setTimeout(() => {
      if (displayStateRef.current === candidateState) return
      displayStateRef.current = candidateState
      stateEnteredAtRef.current = Date.now()
      setDisplayState(candidateState)
    }, delay)
    return () => window.clearTimeout(timer)
  }, [candidateState, displayState])

  const hideBubble = React.useCallback(() => {
    if (bubbleTimerRef.current !== null) {
      window.clearTimeout(bubbleTimerRef.current)
      bubbleTimerRef.current = null
    }
    setBubble(null)
  }, [])

  const showBubble = React.useCallback(
    (text: string, durationMs: number, bypassGlobalGap = false) => {
      if (!showBubbleSetting || prefs.mutedBubbles || !pageVisible) return
      const timestamp = Date.now()
      if (!bypassGlobalGap && timestamp - lastGlobalBubbleAtRef.current < GLOBAL_BUBBLE_GAP_MS) {
        return
      }
      lastGlobalBubbleAtRef.current = timestamp
      setBubble(text.slice(0, 12))
      if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current)
      bubbleTimerRef.current = window.setTimeout(() => {
        bubbleTimerRef.current = null
        setBubble(null)
      }, durationMs)
    },
    [pageVisible, prefs.mutedBubbles, showBubbleSetting]
  )

  React.useEffect(() => {
    if (displayState === "idle" || displayState === "sleep") {
      hideBubble()
      return
    }
    const bubbles = states[displayState]?.bubbles ?? []
    if (!showBubbleSetting || prefs.mutedBubbles || bubbles.length === 0) return
    const timestamp = Date.now()
    const lastSameState = bubbleCooldownByStateRef.current.get(displayState) ?? 0
    if (timestamp - lastSameState < SAME_BUBBLE_COOLDOWN_MS) return
    const urgent = displayState === "failed" || displayState === "approval"
    if (!urgent && timestamp - lastGlobalBubbleAtRef.current < GLOBAL_BUBBLE_GAP_MS) return
    const index = bubbleSequenceRef.current++ % bubbles.length
    bubbleCooldownByStateRef.current.set(displayState, timestamp)
    showBubble(bubbles[index]!, urgent ? 6_000 : 3_200, urgent)
  }, [displayState, hideBubble, prefs.mutedBubbles, showBubble, showBubbleSetting, states])

  React.useEffect(
    () => () => {
      if (failureTimerRef.current !== null) window.clearTimeout(failureTimerRef.current)
      if (completionTimerRef.current !== null) window.clearTimeout(completionTimerRef.current)
      if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current)
    },
    []
  )

  const safeBottom = ["sessions", "botgroups", "taskbots"].includes(activeView)
    ? COMPOSER_SAFE_BOTTOM
    : COMPACT_SAFE_BOTTOM
  const minTop = Math.max(TOP_SAFE_AREA, workspace.top + TOP_SAFE_AREA)
  const maxTop = Math.max(minTop, workspace.bottom - safeBottom - dimensions.height)
  const baseLeft =
    prefs.dockSide === "right"
      ? workspace.right - dimensions.width - EDGE_INSET - (drawerOpen ? drawerWidth : 0)
      : workspace.left + EDGE_INSET
  const minLeft = workspace.left + EDGE_INSET
  const maxLeft = Math.max(minLeft, workspace.right - dimensions.width - EDGE_INSET)
  const baseTop = minTop + prefs.verticalRatio * (maxTop - minTop)
  const position = React.useMemo(() => dragPosition ?? {
    left: Math.min(maxLeft, Math.max(minLeft, baseLeft)),
    top: baseTop,
  }, [dragPosition, maxLeft, minLeft, baseLeft, baseTop])

  const registerInteraction = React.useCallback(
    (withBubble: boolean) => {
      const timestamp = Date.now()
      if (timestamp - lastInteractionAtRef.current < INTERACTION_THROTTLE_MS) return
      lastInteractionAtRef.current = timestamp
      setInteractionNonce((value) => value + 1)
      setSleepReady(false)
      if (displayStateRef.current === "sleep") {
        displayStateRef.current = "idle"
        stateEnteredAtRef.current = timestamp
        setDisplayState("idle")
      }
      if (withBubble) {
        const phrases = ["在呢，随时待命", "摸头加 Buff！"]
        showBubble(phrases[bubbleSequenceRef.current++ % phrases.length]!, 3_200, true)
      }
    },
    [showBubble]
  )

  const navigateForTarget = React.useCallback(
    (target?: string) => {
      const view = target || (displayState === "failed" ? signals.failureTargetView : signals.approvalTargetView)
      if (view) onNavigateView(view)
    },
    [displayState, onNavigateView, signals.approvalTargetView, signals.failureTargetView]
  )

  const handlePrimaryAction = React.useCallback(() => {
    if (performance.now() < suppressClickUntilRef.current) return
    registerInteraction(displayState !== "approval" && displayState !== "failed")
    if (displayState === "approval" || displayState === "failed") navigateForTarget()
  }, [displayState, navigateForTarget, registerInteraction])

  const applySize = React.useCallback(
    (size: PluginWidgetSize) => {
      commitPrefs((current) => ({ ...current, size }))
      registerInteraction(false)
      void pluginsApi.updateSettings(plugin.id, { size }).catch((error) => {
        toast.add({
          title: "尺寸保存失败",
          description: error instanceof Error ? error.message : "请稍后重试",
          type: "error",
        })
      })
    },
    [commitPrefs, plugin.id, registerInteraction]
  )

  const setBubbleMuted = React.useCallback(
    (muted: boolean) => {
      commitPrefs((current) => ({ ...current, mutedBubbles: muted }))
      registerInteraction(false)
      if (!muted && !showBubbleSetting) {
        void pluginsApi.updateSettings(plugin.id, { showBubble: true }).catch(() => undefined)
      }
    },
    [commitPrefs, plugin.id, registerInteraction, showBubbleSetting]
  )

  const handleSnooze = React.useCallback(() => {
    hideBubble()
    commitPrefs((current) => ({ ...current, snoozeUntil: Date.now() + 30 * 60_000 }))
  }, [commitPrefs, hideBubble])

  const handleHideSession = React.useCallback(() => {
    hideBubble()
    setSessionHidden(true)
    writePetSessionHidden(plugin.id, true)
  }, [hideBubble, plugin.id])

  const handleResetPosition = React.useCallback(() => {
    const nextPosition = anchorToPetPosition(defaultAnchor)
    commitPrefs((current) => ({ ...current, ...nextPosition }))
    registerInteraction(false)
  }, [commitPrefs, defaultAnchor, registerInteraction])

  const handleOpenSettings = React.useCallback(() => {
    registerInteraction(false)
    onNavigateView("plugins")
  }, [onNavigateView, registerInteraction])

  const handleRestore = React.useCallback(() => {
    setSessionHidden(false)
    writePetSessionHidden(plugin.id, false)
    commitPrefs((current) => ({ ...current, snoozeUntil: null }))
    setNow(Date.now())
    registerInteraction(true)
  }, [commitPrefs, plugin.id, registerInteraction])

  const handlePointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || ghostMode) return
      event.currentTarget.setPointerCapture(event.pointerId)
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originLeft: position.left,
        originTop: position.top,
        moved: false,
      }
    },
    [ghostMode, position.left, position.top]
  )

  const handlePointerMove = React.useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const session = dragRef.current
      if (!session || session.pointerId !== event.pointerId) return
      const dx = event.clientX - session.startX
      const dy = event.clientY - session.startY
      if (!session.moved && Math.hypot(dx, dy) < 6) return
      session.moved = true
      setDragging(true)
      hideBubble()
      const next = {
        left: Math.min(maxLeft, Math.max(minLeft, session.originLeft + dx)),
        top: Math.min(maxTop, Math.max(minTop, session.originTop + dy)),
      }
      dragPositionRef.current = next
      setDragPosition(next)
    },
    [hideBubble, maxLeft, maxTop, minLeft, minTop]
  )

  const finishPointer = React.useCallback(
    (event: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
      const session = dragRef.current
      if (!session || session.pointerId !== event.pointerId) return
      try {
        event.currentTarget.releasePointerCapture(event.pointerId)
      } catch {
        // 指针已释放时忽略。
      }
      dragRef.current = null
      if (session.moved && !cancelled) {
        const latest = dragPositionRef.current ?? position
        const workspaceCenter = (workspace.left + workspace.right) / 2
        const nextDockSide = latest.left + dimensions.width / 2 < workspaceCenter ? "left" : "right"
        const verticalRatio = maxTop === minTop ? 1 : (latest.top - minTop) / (maxTop - minTop)
        commitPrefs((current) => ({
          ...current,
          dockSide: nextDockSide,
          verticalRatio: Math.min(1, Math.max(0, verticalRatio)),
        }))
        suppressClickUntilRef.current = performance.now() + 160
        registerInteraction(false)
      }
      suppressClickUntilRef.current = cancelled
        ? performance.now() + 160
        : suppressClickUntilRef.current
      dragPositionRef.current = null
      setDragPosition(null)
      setDragging(false)
    },
    [commitPrefs, dimensions.width, maxTop, minTop, position, registerInteraction, workspace.left, workspace.right]
  )

  const snoozed = prefs.snoozeUntil !== null && prefs.snoozeUntil > now
  if (sessionHidden || snoozed) {
    const restoreRight = prefs.dockSide === "right" ? viewport.width - EDGE_INSET : EDGE_INSET
    return (
      <div className="pointer-events-none fixed inset-0 z-40">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="secondary"
                className="pointer-events-auto absolute rounded-full shadow-md"
                style={{
                  right: prefs.dockSide === "right" ? Math.max(EDGE_INSET, restoreRight - 32) : undefined,
                  left: prefs.dockSide === "left" ? EDGE_INSET : undefined,
                  bottom: COMPACT_SAFE_BOTTOM,
                }}
                aria-label="唤回小牛娘"
                onClick={handleRestore}
              />
            }
          >
            <PawPrintIcon data-icon="inline-start" />
          </TooltipTrigger>
          <TooltipContent side={prefs.dockSide === "right" ? "left" : "right"}>唤回小牛娘</TooltipContent>
        </Tooltip>
      </div>
    )
  }

  if (!pageVisible || viewport.width < 1024 || viewport.height < 560) return null
  if (!plugin.enabled || plugin.needsPermissionConfirm || plugin.circuitOpen) return null

  const visualReady = Boolean(visibleSrc || asset.failed)
  const urgentBubble = displayState === "failed" || displayState === "approval"
  const menuProps = {
    title: widget.title || plugin.name || "小牛娘",
    summary: pluginPetStatusSummary(signals),
    size: preferredSize,
    bubbleMuted: prefs.mutedBubbles || !showBubbleSetting,
    onSizeChange: applySize,
    onBubbleMutedChange: setBubbleMuted,
    onSnooze: handleSnooze,
    onHideSession: handleHideSession,
    onResetPosition: handleResetPosition,
    onOpenSettings: handleOpenSettings,
  }
  const bubblePosition =
    prefs.dockSide === "right"
      ? position.top < 150
        ? "right-0 top-full mt-2"
        : "right-full top-3 mr-2"
      : position.top < 150
        ? "left-0 top-full mt-2"
        : "left-full top-3 ml-2"

  return (
    <div
      className="pointer-events-none fixed inset-0 z-40"
      data-testid="plugin-floating-pet-host"
      data-pet-state={displayState}
    >
      <div
        className={cn(
          "absolute origin-bottom transition-[left,top,opacity,transform,filter] duration-200 ease-out",
          ghostMode ? "pointer-events-none opacity-20" : "opacity-100",
          dragging && "scale-[1.04] drop-shadow-xl"
        )}
        style={{ left: position.left, top: position.top, width: dimensions.width, height: dimensions.height }}
      >
        <ContextMenu>
          <ContextMenuTrigger
            render={
              // 外层画布保持完全穿透，只有角色中心紧凑热区承接交互，避免 16:9 透明留白挡住底层消息与按钮。
              <div className="group relative size-full touch-none outline-none" />
            }
          >
            {visibleSrc && (
              <img
                key={visibleSrc}
                src={visibleSrc}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="pointer-events-none absolute inset-0 size-full select-none object-contain"
              />
            )}
            {asset.failed && (
              <div className="absolute inset-0 flex items-center justify-center">
                <PetFallbackBadge state={displayState} />
              </div>
            )}

            <button
              type="button"
              tabIndex={visualReady ? 0 : -1}
              aria-label={pluginPetAriaLabel(displayState, signals)}
              aria-hidden={!visualReady}
              disabled={!visualReady}
              className={cn(
                "absolute bottom-[4%] left-1/2 -translate-x-1/2 rounded-[32%] outline-none",
                "cursor-grab focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                "disabled:cursor-default",
                visualReady ? "pointer-events-auto" : "pointer-events-none",
                dragging && "cursor-grabbing"
              )}
              style={{ width: `${hitboxWidth * 100}%`, height: `${hitboxHeight * 100}%` }}
              onClick={handlePrimaryAction}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={(event) => finishPointer(event, false)}
              onPointerCancel={(event) => finishPointer(event, true)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault()
                  handlePrimaryAction()
                }
              }}
            />

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    aria-label="小牛娘快捷菜单"
                    className="absolute right-1 top-1 flex size-[22px] cursor-pointer items-center justify-center rounded-full bg-popover/90 text-popover-foreground opacity-0 shadow-sm ring-1 ring-border/70 transition-opacity hover:bg-accent focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100"
                    data-testid="pet-menu-trigger"
                  />
                }
              >
                <MoreHorizontalIcon />
              </DropdownMenuTrigger>
              <PluginPetDropdownMenuContent
                {...menuProps}
                side={prefs.dockSide === "right" ? "left" : "right"}
              />
            </DropdownMenu>
          </ContextMenuTrigger>
          <PluginPetContextMenuContent
            {...menuProps}
            side={prefs.dockSide === "right" ? "left" : "right"}
          />
        </ContextMenu>

        {bubble && (
          <button
            type="button"
            aria-live="polite"
            className={cn(
              "absolute z-10 max-w-[168px] cursor-pointer truncate rounded-full border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md animate-in fade-in slide-in-from-bottom-1",
              bubblePosition,
              urgentBubble ? "border-warning-border" : "border-border/80"
            )}
            onClick={() => {
              hideBubble()
              if (urgentBubble) navigateForTarget()
            }}
          >
            {bubble}
          </button>
        )}
      </div>
    </div>
  )
}

export function PluginFloatingPetHost({
  plugins,
  signals,
  activeView,
  drawerOpen,
  drawerWidth,
  onNavigateView,
}: PluginFloatingPetHostProps) {
  const viewport = useViewportSize()
  const workspace = useWorkspaceBounds(viewport)
  const widgets = React.useMemo(
    () =>
      plugins.flatMap((plugin) =>
        (plugin.contributes?.widgets ?? [])
          .filter((widget) => widget.kind === "pet" && Object.keys(widget.states).length > 0)
          .map((widget) => ({ plugin, widget }))
      ),
    [plugins]
  )

  return widgets.map(({ plugin, widget }) => (
    <FloatingPetWidget
      key={`${plugin.id}:${widget.id}`}
      plugin={plugin}
      widget={widget}
      signals={signals}
      viewport={viewport}
      workspace={workspace}
      activeView={activeView}
      drawerOpen={drawerOpen}
      drawerWidth={drawerWidth}
      onNavigateView={onNavigateView}
    />
  ))
}
