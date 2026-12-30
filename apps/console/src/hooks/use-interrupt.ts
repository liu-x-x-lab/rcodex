import * as React from "react"
import { GatewayApiError, INTERRUPT_REQUEST_TIMEOUT_MS } from "../lib/gateway-api.ts"

type Notice = { title: string; type: "info" | "error" | "success"; description?: string }
type InterruptScope = {
  /** 仅在新快照明确证明目标已结束时返回 true。 */
  reconcile: (botId?: string) => Promise<boolean | undefined>
  markDirty?: () => void
  notify: (notice: Notice) => void
}

type InterruptAction = {
  botId?: string
  timeoutMs?: number
  /** 单纯停止可视自然结束为成功，复合操作仍需报告发送或重置失败。 */
  stopOnly?: boolean
  success?: Notice
  failureTitle?: string
  onFailure?: (error: unknown) => void
}

type Scope = {
  target: string
  locks: Map<string | undefined, AbortController>
  markDirty?: () => void
}

// 除 HTTP 请求自己的超时外，限制上传、等待空闲和发送串联的总耗时。
// 即使底层暂时不响应 abort，也必须归还锁并发起对账。
async function execute(
  request: (signal: AbortSignal) => Promise<unknown>,
  controller: AbortController,
  timeoutMs: number
) {
  const { signal } = controller
  const timer = setTimeout(() => {
    controller.abort(new GatewayApiError("请求超时，请检查连接后重试", 408, "timeout"))
  }, timeoutMs)
  let onAbort: () => void
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason)
    signal.addEventListener("abort", onAbort, { once: true })
  })
  try {
    const result = await Promise.race([aborted, request(signal)])
    if (result && typeof result === "object" && "ok" in result && result.ok === false) {
      throw new Error("请稍后重试")
    }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener("abort", onAbort!)
  }
}

/** 视图实例内按目标隔离。整群与所有成员互斥，不同成员可分别停止。 */
export function useInterrupt(target: string | undefined, { reconcile, markDirty, notify }: InterruptScope) {
  const current = React.useRef<Scope | null>(null)
  const [pending, setPending] = React.useState<(string | undefined)[]>([])

  React.useLayoutEffect(() => {
    setPending([])
    if (!target) return
    const scope: Scope = { target, locks: new Map() }
    current.current = scope
    return () => {
      current.current = null
      if (scope.locks.size) scope.markDirty?.()
      for (const controller of scope.locks.values()) controller.abort()
      scope.locks.clear()
    }
  }, [target])

  // 在 React 提交 disabled 之前，同一事件循环内也不能重复提交或清空草稿。
  function isLocked(botId?: string) {
    const scope = current.current
    if (!scope || scope.target !== target) return true
    return botId === undefined
      ? scope.locks.size > 0
      : scope.locks.has(undefined) || scope.locks.has(botId)
  }

  async function runInterrupt(
    request: (signal: AbortSignal) => Promise<unknown>,
    action: InterruptAction = {}
  ): Promise<boolean> {
    const scope = current.current
    const { botId, timeoutMs = INTERRUPT_REQUEST_TIMEOUT_MS } = action
    if (!scope || isLocked(botId)) return false
    const controller = new AbortController()
    scope.markDirty = markDirty
    scope.locks.set(botId, controller)
    setPending([...scope.locks.keys()])
    try {
      let failure: { error: unknown } | undefined
      try {
        await execute(request, controller, timeoutMs)
      } catch (error) {
        failure = { error }
      }
      if (scope !== current.current) return false
      let ended: boolean | undefined
      try {
        ended = await reconcile(botId)
      } catch {
        if (scope === current.current) markDirty?.()
      }
      if (scope !== current.current) return false
      if (!failure) {
        if (action.success) notify(action.success)
        return true
      }

      const { error } = failure
      const status = error instanceof GatewayApiError ? error.status : undefined
      if (action.stopOnly && ended && (status === 409 || status === 408)) {
        notify({ title: "当前任务已结束", type: "info" })
        return true
      }
      action.onFailure?.(error)
      if (action.failureTitle) {
        notify({
          title: action.failureTitle,
          description: error instanceof Error ? error.message : "请稍后重试",
          type: "error",
        })
      }
      return false
    } finally {
      if (scope === current.current) {
        scope.locks.delete(botId)
        setPending([...scope.locks.keys()])
      }
    }
  }

  return {
    interrupting: pending.length > 0,
    interruptingBotIds: new Set(pending.filter((id): id is string => id !== undefined)),
    isLocked,
    runInterrupt,
  }
}
