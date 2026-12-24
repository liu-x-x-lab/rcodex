import * as React from "react"
import {
  computerUseApi,
  computerUseErrorMessage,
  type ComputerUseApi,
} from "../lib/computer-use-api.ts"
import {
  createComputerUseStream,
  type ComputerUseConnection,
  type ComputerUseStreamHandle,
  type ComputerUseStreamOptions,
} from "../lib/computer-use-stream.ts"
import {
  computerUseExpiry,
  isTerminalComputerUseStatus,
  type ComputerUseInput,
  type ComputerUseLease,
  type ComputerUseScreenFrame,
  type ComputerUseSession,
  type ComputerUseTakeoverSession,
} from "../lib/computer-use-protocol.ts"
export type ComputerUseCommand =
  "start" | "takeover" | "release" | "stop" | "renew"
export type ComputerUseStreamFactory = (
  options: ComputerUseStreamOptions
) => ComputerUseStreamHandle
export function useComputerUseSession({
  sessionId,
  active = true,
  onFrame,
  onSessionChange,
  api = computerUseApi,
  streamFactory = createComputerUseStream,
}: {
  sessionId: string
  active?: boolean
  onFrame(frame: ComputerUseScreenFrame | null): void
  onSessionChange?(session: ComputerUseSession | null): void
  api?: ComputerUseApi
  streamFactory?: ComputerUseStreamFactory
}) {
  const [session, setSession] = React.useState<ComputerUseSession | null>(null)
  const [connection, setConnection] =
    React.useState<ComputerUseConnection>("connecting")
  const [pending, setPending] = React.useState<ComputerUseCommand | null>(null)
  const [inputPending, setInputPending] = React.useState(false)
  const [error, setError] = React.useState("")
  const [attempt, setAttempt] = React.useState(0)
  const streamRef = React.useRef<ComputerUseStreamHandle | null>(null)
  const leaseRef = React.useRef<ComputerUseLease | null>(null)
  const sessionRef = React.useRef<ComputerUseSession | null>(null)
  const connectionRef = React.useRef<ComputerUseConnection>("connecting")
  const openRef = React.useRef<(() => Promise<void>) | null>(null)
  const initPromiseRef = React.useRef<Promise<void>>(Promise.resolve())
  const errorRef = React.useRef("")
  const lifecycle = React.useRef<AbortController | null>(null)
  const activeRef = React.useRef(active)
  const onSessionChangeRef = React.useRef(onSessionChange)
  React.useLayoutEffect(() => {
    activeRef.current = active
    onSessionChangeRef.current = onSessionChange
  })
  const streamEpoch = React.useRef(0)
  const busy = React.useRef(false)
  const version = React.useRef(0)
  const revokedVersion = React.useRef(0)
  const [hasLease, setHasLease] = React.useState(false)
  const vncConnectionIdRef = React.useRef<string | null>(null)
  const boundVncKeyRef = React.useRef<string | null>(null)
  const syncVncLeaseBinding = React.useCallback(() => {
    const controller = lifecycle.current
    const lease = leaseRef.current
    const current = sessionRef.current
    const vncConnectionId = vncConnectionIdRef.current
    if (
      !controller ||
      controller.signal.aborted ||
      !lease ||
      !vncConnectionId ||
      current?.status !== "user_control" ||
      !api.bindVncLease
    ) {
      return
    }
    const key = `${vncConnectionId}:${lease.leaseId}`
    if (boundVncKeyRef.current === key) return
    boundVncKeyRef.current = key
    void api
      .bindVncLease(
        sessionId,
        { leaseId: lease.leaseId, vncConnectionId },
        controller.signal
      )
      .catch(() => {
        if (boundVncKeyRef.current === key) boundVncKeyRef.current = null
      })
  }, [api, sessionId])
  const forgetLease = React.useCallback(() => {
    leaseRef.current = null
    boundVncKeyRef.current = null
    streamRef.current?.setLease(null)
    setHasLease(false)
    setInputPending(false)
  }, [])
  const setVncConnectionId = React.useCallback(
    (nextId: string | null) => {
      if (vncConnectionIdRef.current === nextId) return
      vncConnectionIdRef.current = nextId
      boundVncKeyRef.current = null
      if (nextId) syncVncLeaseBinding()
    },
    [syncVncLeaseBinding]
  )
  React.useEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    let cancelConnect = () => {}
    busy.current = false
    setPending(null)
    errorRef.current = ""
    setError("")
    connectionRef.current = "connecting"
    setConnection("connecting")
    setSession(null)
    sessionRef.current = null
    forgetLease()
    onFrame(null)
    const update = (value: ComputerUseSession) => {
      if (controller.signal.aborted || value.sessionId !== sessionId) return
      sessionRef.current = value
      setSession(value)
      onSessionChangeRef.current?.(value)
    }
    const open = () => {
      cancelConnect()
      const epoch = ++streamEpoch.current
      const previous = streamRef.current
      streamRef.current = null
      previous?.close()
      forgetLease()
      onFrame(null)
      const active = () =>
        !controller.signal.aborted && streamEpoch.current === epoch
      return new Promise<void>((resolve, reject) => {
        let settled = false
        const finish = (ok: boolean) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          controller.signal.removeEventListener("abort", onAbort)
          if (ok) resolve()
          else reject(new Error("Computer use connection closed"))
        }
        const onAbort = () => finish(false)
        const timer = setTimeout(() => {
          if (active()) {
            streamRef.current?.close()
            connectionRef.current = "disconnected"
            setConnection("disconnected")
          }
          finish(false)
        }, 20_000)
        cancelConnect = () => finish(false)
        controller.signal.addEventListener("abort", onAbort, { once: true })
        try {
          const stream = streamFactory({
            sessionId,
            onFrame: (frame) => {
              if (active()) onFrame(frame)
            },
            onInputPending: (value) => {
              if (active()) setInputPending(value)
            },
            onConnection: (state) => {
              if (!active()) return
              connectionRef.current = state
              setConnection(state)
              if (state === "connected") finish(true)
              if (state === "disconnected") {
                version.current += 1
                revokedVersion.current += 1
                forgetLease()
                onFrame(null)
                errorRef.current = "连接已断开，请重新连接后接管"
                setError("连接已断开，请重新连接后接管")
                finish(false)
              }
            },
            onLeaseLost: () => {
              if (!active()) return
              version.current += 1
              revokedVersion.current += 1
              forgetLease()
              // 断线不调用交还接口，避免自动恢复 Agent。
              const current = sessionRef.current
              if (current && !isTerminalComputerUseStatus(current.status))
                update({ ...current, status: "waiting_user", control: "none" })
              errorRef.current = "接管已失效，请重新接管"
              setError("接管已失效，请重新接管")
            },
            onState: (frame) => {
              if (!active()) return
              version.current += 1
              const current = sessionRef.current
              if (!current) return
              if (frame.state !== "user_control" || frame.control !== "user") {
                if (current.status === "user_control")
                  revokedVersion.current += 1
                forgetLease()
              }
              update({
                ...current,
                status: frame.state,
                control: frame.control,
                sensitiveInput:
                  frame.sensitiveInput ?? frame.state === "user_control",
                reason:
                  frame.reason ??
                  (frame.state === "agent_running"
                    ? undefined
                    : current.reason),
              })
              if (isTerminalComputerUseStatus(frame.state))
                streamRef.current?.close()
            },
          })
          streamRef.current = stream
          const current = sessionRef.current
          stream.setSensitive(
            current?.status === "user_control" ||
              current?.status === "handoff_back" ||
              current?.sensitiveInput === true
          )
        } catch {
          finish(false)
        }
      })
    }
    openRef.current = open
    initPromiseRef.current = api
      .getSession(sessionId, controller.signal)
      .then(async (value) => {
        if (controller.signal.aborted) return
        update(value)
        if (isTerminalComputerUseStatus(value.status)) {
          connectionRef.current = "disconnected"
          setConnection("disconnected")
          return
        }
        if (activeRef.current || leaseRef.current) {
          await open()
        } else {
          connectionRef.current = "disconnected"
          setConnection("disconnected")
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          const message = computerUseErrorMessage(cause)
          errorRef.current = message
          setError(message)
          setConnection("disconnected")
          connectionRef.current = "disconnected"
        }
      })
    return () => {
      controller.abort()
      streamEpoch.current += 1
      openRef.current = null
      initPromiseRef.current = Promise.resolve()
      streamRef.current?.close()
      streamRef.current = null
      leaseRef.current = null
      vncConnectionIdRef.current = null
      boundVncKeyRef.current = null
      busy.current = false
    }
  }, [sessionId, api, streamFactory, attempt, onFrame, forgetLease])

  // 侧栏收起且未持有人工接管租约时暂停实时画面流；持有租约时保持控制连接不释放租约。
  React.useEffect(() => {
    const controller = lifecycle.current
    if (!controller || controller.signal.aborted) return
    if (!active) {
      if (!leaseRef.current && streamRef.current) {
        streamEpoch.current += 1
        streamRef.current.close()
        streamRef.current = null
        connectionRef.current = "disconnected"
        setConnection("disconnected")
        onFrame(null)
      }
      return
    }
    const current = sessionRef.current
    if (
      current &&
      !isTerminalComputerUseStatus(current.status) &&
      !streamRef.current
    ) {
      void api
        .getSession(sessionId, controller.signal)
        .then(async (value) => {
          if (controller.signal.aborted || value.sessionId !== sessionId) return
          sessionRef.current = value
          setSession(value)
          onSessionChangeRef.current?.(value)
          if (
            !isTerminalComputerUseStatus(value.status) &&
            activeRef.current &&
            !streamRef.current
          ) {
            await openRef.current?.()
          }
        })
        .catch(() => {})
    }
  }, [active, api, sessionId, onFrame])
  const runTakeover = React.useCallback(
    async (
      current: ComputerUseSession,
      request: (signal: AbortSignal) => Promise<ComputerUseTakeoverSession>,
      rethrow: boolean
    ) => {
      const controller = lifecycle.current
      if (!controller || controller.signal.aborted) return
      busy.current = true
      setPending("takeover")
      errorRef.current = ""
      setError("")
      try {
        // 每次接管前更换连接并等待连接成功，隔离旧租约 seq 从 1 开始的迟到 ACK。
        await openRef.current?.()
        if (controller.signal.aborted) {
          if (rethrow) throw new Error("Computer use connection closed")
          return
        }
        const epoch = streamEpoch.current,
          revision = version.current,
          revoked = revokedVersion.current
        const { lease, ...next } = await request(controller.signal)
        if (
          controller.signal.aborted ||
          epoch !== streamEpoch.current ||
          next.sessionId !== sessionId ||
          next.gatewaySessionId !== current.gatewaySessionId
        )
          return
        const latest = sessionRef.current
        const takeoverConfirmed =
          latest?.status === "user_control" &&
          latest.control === "user" &&
          revokedVersion.current === revoked
        if (version.current !== revision && !takeoverConfirmed) return
        sessionRef.current = next
        setSession(next)
        onSessionChangeRef.current?.(next)
        streamRef.current?.setSensitive(
          next.status === "user_control" ||
            next.status === "handoff_back" ||
            next.sensitiveInput
        )
        if (
          lease &&
          next.status === "user_control" &&
          computerUseExpiry(lease.expiresAt) > Date.now() &&
          computerUseExpiry(lease.expiresAt) <=
            computerUseExpiry(next.expiresAt)
        ) {
          leaseRef.current = lease
          streamRef.current?.setLease(lease)
          setHasLease(true)
          syncVncLeaseBinding()
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          forgetLease()
          const message = computerUseErrorMessage(cause)
          errorRef.current = message
          setError(message)
        }
        if (rethrow) throw cause
      } finally {
        if (!controller.signal.aborted) {
          busy.current = false
          setPending(null)
        }
      }
    },
    [sessionId, forgetLease, syncVncLeaseBinding]
  )
  const command = React.useCallback(
    async (action: ComputerUseCommand) => {
      const controller = lifecycle.current,
        current = sessionRef.current
      if (
        !controller ||
        controller.signal.aborted ||
        busy.current ||
        !current ||
        (connectionRef.current !== "connected" && action !== "stop")
      )
        return
      const lease = leaseRef.current
      if ((action === "release" || action === "renew") && !lease) return
      if (action === "release" && streamRef.current?.isInputPending()) {
        errorRef.current = "请等待当前操作完成"
        setError("请等待当前操作完成")
        return
      }
      if (action === "takeover") {
        if (!["waiting_user", "agent_running"].includes(current.status)) return
        await runTakeover(current, (signal) => api.takeover(sessionId, signal), false)
        return
      }
      if (
        (action === "start" && current.status !== "created") ||
        isTerminalComputerUseStatus(current.status)
      )
        return
      busy.current = true
      setPending(action)
      errorRef.current = ""
      setError("")
      if (action === "release" || action === "stop") {
        forgetLease()
        streamRef.current?.setSensitive(true)
        onFrame(null)
      }
      try {
        const epoch = streamEpoch.current,
          revision = version.current
        if (action === "renew") {
          const nextLease = await api.renew(
            sessionId,
            lease!.leaseId,
            controller.signal
          )
          if (
            !controller.signal.aborted &&
            epoch === streamEpoch.current &&
            leaseRef.current?.leaseId === nextLease.leaseId &&
            computerUseExpiry(nextLease.expiresAt) <=
              computerUseExpiry(current.expiresAt)
          ) {
            leaseRef.current = nextLease
            streamRef.current?.setLease(nextLease)
            syncVncLeaseBinding()
          }
          return
        }
        const next =
          action === "release"
            ? await api.release(sessionId, lease!.leaseId, controller.signal)
            : await api[action](sessionId, controller.signal)
        if (
          controller.signal.aborted ||
          epoch !== streamEpoch.current ||
          next.sessionId !== sessionId ||
          next.gatewaySessionId !== current.gatewaySessionId
        )
          return
        if (version.current !== revision) return
        sessionRef.current = next
        setSession(next)
        onSessionChangeRef.current?.(next)
        streamRef.current?.setSensitive(
          next.status === "user_control" ||
            next.status === "handoff_back" ||
            next.sensitiveInput
        )
        if (isTerminalComputerUseStatus(next.status)) streamRef.current?.close()
      } catch (cause) {
        if (!controller.signal.aborted) {
          forgetLease()
          const message = computerUseErrorMessage(cause)
          errorRef.current = message
          setError(message)
        }
      } finally {
        if (!controller.signal.aborted) {
          busy.current = false
          setPending(null)
        }
      }
    },
    [api, sessionId, forgetLease, onFrame, runTakeover, syncVncLeaseBinding]
  )
  const takeoverFromApproval = React.useCallback(
    async (
      approve: (signal: AbortSignal) => Promise<ComputerUseTakeoverSession>
    ) => {
      await initPromiseRef.current
      const controller = lifecycle.current,
        current = sessionRef.current
      if (!controller || controller.signal.aborted) {
        throw new Error("Computer use connection closed")
      }
      if (!current) {
        throw new Error(errorRef.current || "浏览器操作失败，请重新连接后重试")
      }
      if (isTerminalComputerUseStatus(current.status)) {
        throw new Error("浏览器任务已结束，无法接管")
      }
      if (busy.current) {
        throw new Error("请等待当前浏览器任务操作完成")
      }
      await runTakeover(current, approve, true)
    },
    [runTakeover]
  )
  const requestDirectTakeover = React.useCallback(async () => {
    await initPromiseRef.current
    const controller = lifecycle.current,
      current = sessionRef.current
    if (!controller || controller.signal.aborted || busy.current || !current) {
      return
    }
    if (!["waiting_user", "agent_running"].includes(current.status)) return
    await runTakeover(
      current,
      (signal) => api.takeover(sessionId, signal),
      false
    )
  }, [api, runTakeover, sessionId])
  const sendInput = React.useCallback((event: ComputerUseInput) => {
    if (streamRef.current?.isInputPending()) {
      errorRef.current = "请等待当前操作完成"
      setError("请等待当前操作完成")
      return false
    }
    if (
      busy.current ||
      !leaseRef.current ||
      connectionRef.current !== "connected" ||
      sessionRef.current?.status !== "user_control"
    )
      return false
    errorRef.current = ""
    setError("")
    return streamRef.current?.sendInput(event) ?? false
  }, [])
  return {
    session,
    connection,
    pending,
    inputPending,
    error,
    hasLease,
    command,
    takeoverFromApproval,
    requestDirectTakeover,
    sendInput,
    setVncConnectionId,
    reconnect: () => {
      forgetLease()
      streamRef.current?.close()
      setAttempt((value) => value + 1)
    },
  }
}
