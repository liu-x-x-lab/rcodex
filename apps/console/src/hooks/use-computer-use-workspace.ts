import * as React from "react"
import {
  computerUseApi,
  parseComputerUseTakeoverResponse,
  type ComputerUseApi,
} from "../lib/computer-use-api.ts"
import {
  isComputerUseAvailable,
  isTerminalComputerUseStatus,
  type ComputerUseSession,
  type ComputerUseTakeoverSession,
} from "../lib/computer-use-protocol.ts"
import {
  consoleRealtime,
  type ConsoleRealtimeMessage,
} from "../lib/console-realtime.ts"
import { sessionsApi } from "../lib/sessions-api.ts"
import { useComputerUseCapabilities } from "./use-computer-use-capabilities.ts"
import { useComputerUseLaunch } from "./use-computer-use-launch.ts"

export interface PendingHumanApprovalTakeover {
  approvalId: string
  approve(
    sessionId: string,
    signal: AbortSignal
  ): Promise<ComputerUseTakeoverSession>
  onSuccess(): void
  onError(error: unknown): void
}

export interface PendingDirectTakeover {
  requestId: number
  onSettled(): void
}

export interface UseComputerUseWorkspaceOptions {
  active: boolean
  open: boolean
  canAutoExpand?: boolean
  onRequestOpen: () => void
  gatewaySessionId?: string
  taskBotId?: string
  threadId?: string
  initialSessionId?: string
  initialSnapshot?: ComputerUseSession | null
  api?: ComputerUseApi
  isWideViewport?: () => boolean
  subscribeMessages?: (
    listener: (msg: ConsoleRealtimeMessage) => void
  ) => () => void
  resolveHumanApproval?: (
    gatewaySessionId: string,
    approvalId: string,
    computerSessionId: string,
    signal: AbortSignal
  ) => Promise<ComputerUseTakeoverSession>
}

const MAX_TRACKED_COLLAPSED_SESSIONS = 64

function recordBoundedSessionId(set: Set<string>, sessionId: string): void {
  if (set.has(sessionId)) return
  if (set.size >= MAX_TRACKED_COLLAPSED_SESSIONS) {
    const oldest = set.values().next().value
    if (oldest) set.delete(oldest)
  }
  set.add(sessionId)
}

function defaultIsWideViewport(): boolean {
  if (typeof window === "undefined") return false
  if (typeof window.matchMedia === "function") {
    return window.matchMedia("(min-width: 1280px)").matches
  }
  return window.innerWidth >= 1280
}

function defaultResolveHumanApproval(
  gatewaySessionId: string,
  approvalId: string,
  computerSessionId: string,
  signal: AbortSignal
): Promise<ComputerUseTakeoverSession> {
  return sessionsApi
    .resolveApproval(gatewaySessionId, approvalId, "approved", signal)
    .then((raw) =>
      parseComputerUseTakeoverResponse(raw, computerSessionId, gatewaySessionId)
    )
}

/** 统一管理会话与智能体维度的浏览器能力、活跃任务同步、防打扰自动展开与审批接管闭环。 */
export function useComputerUseWorkspace({
  active,
  open,
  canAutoExpand = true,
  onRequestOpen,
  gatewaySessionId,
  taskBotId,
  threadId,
  initialSessionId,
  initialSnapshot = null,
  api = computerUseApi,
  isWideViewport = defaultIsWideViewport,
  subscribeMessages,
  resolveHumanApproval = defaultResolveHumanApproval,
}: UseComputerUseWorkspaceOptions) {
  const capState = useComputerUseCapabilities({ active, api })
  const [liveSnapshot, setLiveSnapshot] =
    React.useState<ComputerUseSession | null>(initialSnapshot)
  const [unreadFailed, setUnreadFailed] = React.useState(false)
  const [pendingApproval, setPendingApproval] =
    React.useState<PendingHumanApprovalTakeover | null>(null)
  const [pendingDirectTakeover, setPendingDirectTakeover] =
    React.useState<PendingDirectTakeover | null>(null)

  const activeRef = React.useRef(active)
  const openRef = React.useRef(open)
  const canAutoExpandRef = React.useRef(canAutoExpand)
  const onRequestOpenRef = React.useRef(onRequestOpen)
  const isWideViewportRef = React.useRef(isWideViewport)
  const capStatusRef = React.useRef(capState.status)
  const subscribeMessagesRef = React.useRef(subscribeMessages)
  const resolveHumanApprovalRef = React.useRef(resolveHumanApproval)
  React.useLayoutEffect(() => {
    activeRef.current = active
    openRef.current = open
    canAutoExpandRef.current = canAutoExpand
    onRequestOpenRef.current = onRequestOpen
    isWideViewportRef.current = isWideViewport
    capStatusRef.current = capState.status
    subscribeMessagesRef.current = subscribeMessages
    resolveHumanApprovalRef.current = resolveHumanApproval
  })
  const pendingApprovalRejectRef = React.useRef<
    ((error: unknown) => void) | null
  >(null)
  const directTakeoverSeqRef = React.useRef(0)

  // 按 sessionId 记录用户手动收起静音与首次自动展开标记；全新 sessionId 自动重置。
  const userCollapsedIdsRef = React.useRef<Set<string>>(new Set())
  const autoExpandedIdsRef = React.useRef<Set<string>>(new Set())

  const maybeAutoExpand = React.useCallback((snap: ComputerUseSession) => {
    if (!activeRef.current || !canAutoExpandRef.current) return
    if (openRef.current) return
    if (isTerminalComputerUseStatus(snap.status) || snap.status === "created") {
      return
    }
    if (userCollapsedIdsRef.current.has(snap.sessionId)) return
    if (!isWideViewportRef.current()) return
    const firstActive = !autoExpandedIdsRef.current.has(snap.sessionId)
    const waitingWakeup = snap.status === "waiting_user"
    if (!firstActive && !waitingWakeup) return
    recordBoundedSessionId(autoExpandedIdsRef.current, snap.sessionId)
    onRequestOpenRef.current()
  }, [])

  const targetKey = gatewaySessionId
    ? `session:${gatewaySessionId}`
    : taskBotId
      ? `bot:${taskBotId}:${threadId ?? ""}`
      : "none"

  React.useEffect(() => {
    setLiveSnapshot(initialSnapshot ?? null)
    setUnreadFailed(initialSnapshot?.status === "failed" && !openRef.current)
    pendingApprovalRejectRef.current?.(new Error("当前会话未激活"))
    pendingApprovalRejectRef.current = null
    setPendingApproval(null)
    setPendingDirectTakeover(null)
    // 仅在切换会话/智能体/线程目标时重置当前视图快照与挂起状态。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey])

  React.useEffect(() => {
    if (!initialSnapshot) return
    setLiveSnapshot((prev) => {
      if (!prev || prev.sessionId === initialSnapshot.sessionId) {
        return initialSnapshot
      }
      return prev
    })
  }, [initialSnapshot])

  React.useEffect(() => {
    if (open && liveSnapshot?.status === "failed") {
      setUnreadFailed(false)
    }
  }, [open, liveSnapshot?.status])

  React.useEffect(() => {
    if (!active || !capState.available) return
    if (!gatewaySessionId && !taskBotId) return
    const controller = new AbortController()
    const query = gatewaySessionId
      ? { gatewaySessionId }
      : { taskBotId: taskBotId!, ...(threadId ? { threadId } : {}) }
    void api
      .getActive(query, controller.signal)
      .then((snap) => {
        if (controller.signal.aborted) return
        if (snap) {
          setLiveSnapshot(snap)
          if (snap.status === "failed" && !openRef.current) {
            setUnreadFailed(true)
          }
          maybeAutoExpand(snap)
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [
    active,
    capState.available,
    gatewaySessionId,
    taskBotId,
    threadId,
    api,
    maybeAutoExpand,
  ])

  React.useEffect(() => {
    if (!active || (!gatewaySessionId && !taskBotId)) return
    const subscribe =
      subscribeMessagesRef.current ??
      ((listener: (msg: ConsoleRealtimeMessage) => void) =>
        consoleRealtime.subscribe(listener))
    return subscribe((msg) => {
      if (msg.type !== "computer-use-updated") return
      const payload = msg.payload
      const matched = gatewaySessionId
        ? payload.gatewaySessionId === gatewaySessionId
        : payload.taskBotId === taskBotId &&
          (!threadId || !payload.threadId || payload.threadId === threadId)
      if (!matched) return
      setLiveSnapshot(payload.snapshot)
      if (payload.snapshot.status === "failed" && !openRef.current) {
        setUnreadFailed(true)
      } else if (payload.snapshot.status !== "failed") {
        setUnreadFailed(false)
      }
      maybeAutoExpand(payload.snapshot)
    })
  }, [active, gatewaySessionId, taskBotId, threadId, maybeAutoExpand])

  React.useEffect(() => {
    return () => {
      pendingApprovalRejectRef.current?.(new Error("当前会话未激活"))
      pendingApprovalRejectRef.current = null
    }
  }, [])

  const hydratedSessionId =
    liveSnapshot && !isTerminalComputerUseStatus(liveSnapshot.status)
      ? liveSnapshot.sessionId
      : liveSnapshot?.status === "failed"
        ? liveSnapshot.sessionId
        : initialSessionId

  const launch = useComputerUseLaunch({
    gatewaySessionId,
    taskBotId,
    threadId,
    existingSessionId: hydratedSessionId,
    api,
  })
  const launchRef = React.useRef(launch)
  React.useLayoutEffect(() => {
    launchRef.current = launch
  })

  const notifyUserCollapsed = React.useCallback(() => {
    const activeId = launchRef.current.sessionId
    if (activeId) {
      recordBoundedSessionId(userCollapsedIdsRef.current, activeId)
    }
  }, [])

  const openAndTakeover = React.useCallback(() => {
    const activeId = launchRef.current.sessionId
    if (activeId) {
      userCollapsedIdsRef.current.delete(activeId)
    }
    const requestId = ++directTakeoverSeqRef.current
    setPendingDirectTakeover({
      requestId,
      onSettled: () => {
        setPendingDirectTakeover((prev) =>
          prev?.requestId === requestId ? null : prev
        )
      },
    })
    onRequestOpenRef.current()
  }, [])

  const handlePanelSessionChange = React.useCallback(
    (next: ComputerUseSession | null) => {
      if (!next) return
      setLiveSnapshot(next)
      if (next.status !== "failed") {
        setUnreadFailed(false)
      }
    },
    []
  )

  const handleNewTask = React.useCallback(() => {
    setUnreadFailed(false)
    setLiveSnapshot(null)
    setPendingDirectTakeover(null)
    launch.reset()
  }, [launch])

  const approveHumanInput = React.useCallback(
    async (
      approvalId: string,
      computerSessionId?: string,
      approvalGatewaySessionId?: string
    ) => {
      if (!active) {
        throw new Error("当前会话未激活")
      }
      if (pendingApprovalRejectRef.current) {
        throw new Error("请等待当前浏览器任务操作完成")
      }
      if (capStatusRef.current !== "available") {
        const caps = await api.capabilities().catch(() => null)
        if (!isComputerUseAvailable(caps)) {
          throw new Error("浏览器工作空间暂不可用")
        }
      }
      const targetSessionId =
        launchRef.current.sessionId || computerSessionId || hydratedSessionId
      const targetGatewayId =
        gatewaySessionId ||
        approvalGatewaySessionId ||
        liveSnapshot?.gatewaySessionId
      if (!targetSessionId || !targetGatewayId) {
        throw new Error("未找到关联的浏览器任务")
      }
      userCollapsedIdsRef.current.delete(targetSessionId)
      if (
        !launchRef.current.sessionId ||
        launchRef.current.sessionId !== targetSessionId
      ) {
        launchRef.current.attachSession(targetSessionId)
      }
      await new Promise<void>((resolve, reject) => {
        const finish = (cb: () => void) => {
          if (pendingApprovalRejectRef.current === rejectPending) {
            pendingApprovalRejectRef.current = null
          }
          setPendingApproval((prev) =>
            prev?.approvalId === approvalId ? null : prev
          )
          cb()
        }
        const rejectPending = (cause: unknown) => {
          finish(() => reject(cause))
        }
        pendingApprovalRejectRef.current = rejectPending
        setPendingApproval({
          approvalId,
          approve: (resolvedSessionId, signal) =>
            resolveHumanApprovalRef.current(
              targetGatewayId,
              approvalId,
              resolvedSessionId,
              signal
            ),
          onSuccess: () => finish(resolve),
          onError: (cause) => finish(() => reject(cause)),
        })
        onRequestOpenRef.current()
      })
    },
    [
      active,
      api,
      gatewaySessionId,
      hydratedSessionId,
      liveSnapshot?.gatewaySessionId,
    ]
  )

  const displaySnapshot =
    liveSnapshot && (!launch.sessionId || liveSnapshot.sessionId === launch.sessionId)
      ? liveSnapshot
      : null

  return {
    capabilityStatus: capState.status,
    available: capState.available,
    capabilities: capState.capabilities,
    retryCapabilities: capState.retry,
    snapshot: displaySnapshot,
    unreadFailed,
    launch,
    pendingApproval,
    pendingDirectTakeover,
    hasActiveTask: Boolean(
      (displaySnapshot && !isTerminalComputerUseStatus(displaySnapshot.status)) ||
        initialSessionId
    ),
    notifyUserCollapsed,
    openAndTakeover,
    handlePanelSessionChange,
    handleNewTask,
    approveHumanInput,
  }
}
