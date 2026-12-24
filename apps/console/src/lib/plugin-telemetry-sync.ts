import type { ConsoleRealtimeMessage } from "./console-realtime"
import { TELEMETRY_POLL_ACTIVE_MS, TELEMETRY_POLL_IDLE_MS } from "./plugin-slot-helpers.ts"

type PluginFrame = Extract<ConsoleRealtimeMessage, { type: "session.usage.updated" | "plugins.changed" }>

export function decodePluginFrame(type: string, timestamp: string, payload: Record<string, unknown>): PluginFrame | undefined {
  if (type === "plugins.changed") {
    const { reason, pluginId, updatedAt } = payload
    return { type, timestamp, payload: {
      reason: typeof reason === "string" ? reason : undefined,
      pluginId: typeof pluginId === "string" ? pluginId : undefined,
      updatedAt: typeof updatedAt === "string" ? updatedAt : undefined,
    } }
  }
  if (type !== "session.usage.updated" || typeof payload.sessionId !== "string" || !payload.sessionId.trim()) return
  // 原样传递扩展字段，避免新版本插件的归因与速率信息被旧宿主裁掉。
  return { type, timestamp, payload: { ...payload, sessionId: payload.sessionId } }
}

export function isTerminalUsageStatus(status?: string) {
  return Boolean(status && status !== "running" && status !== "starting")
}

export interface LiveSnapshot {
  sessions?: Array<{ status?: string }>
  liveTps?: number
}

export function snapshotRunning(live: LiveSnapshot) {
  return (live?.liveTps ?? 0) > 0 || (Array.isArray(live?.sessions) &&
    live.sessions.some(s => s?.status === "running" || s?.status === "starting"))
}

export const LIVE_OPTIONS = { limit: 50 } as const

// 首轮、状态变更和兜底轮询共享一个定时器。慢请求期间只记一次待刷新。
export function startTelemetrySync(options: {
  visible: boolean
  active: boolean
  running: boolean
  pull: (signal: AbortSignal) => Promise<boolean>
  forward: (payload: Extract<PluginFrame, { type: "session.usage.updated" }>["payload"]) => void
  refreshPlugins: () => void
}) {
  if (!options.visible || !options.active) return
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let due = Infinity
  let lastStart = -Infinity
  let busy = false
  let pending = false
  let hint = false
  let pushedRunning = false
  let running = options.running

  function schedule(at: number) {
    if (controller.signal.aborted || busy || at >= due) return
    clearTimeout(timer)
    due = at
    timer = setTimeout(() => void run(), Math.max(0, at - Date.now()))
  }

  function poll() {
    schedule(Date.now() + (running || hint ? TELEMETRY_POLL_ACTIVE_MS : TELEMETRY_POLL_IDLE_MS))
  }

  async function run() {
    if (controller.signal.aborted || busy) return
    due = Infinity
    lastStart = Date.now()
    busy = true
    pending = pushedRunning = false
    try {
      const sawRunning = await options.pull(controller.signal)
      // 在途快照可能早于刚到的正速率帧，不能用旧快照覆盖提频信号。
      hint = sawRunning || pushedRunning
    } catch {
      // 网络失败保留上次频率，下一轮继续兜底。
    } finally {
      busy = false
      if (pending) schedule(lastStart + 500)
      else poll()
    }
  }

  void run()
  return {
    setRunning(value: boolean) {
      running = value
      if (value) poll()
    },
    receive(msg: ConsoleRealtimeMessage) {
      if (controller.signal.aborted) return
      switch (msg.type) {
        case "plugins.changed":
          options.refreshPlugins()
          return
        case "session.usage.updated":
          options.forward(msg.payload)
          if (!isTerminalUsageStatus(msg.payload.status)) {
            if ((msg.payload.currentTps ?? 0) > 0) {
              hint = pushedRunning = true
              poll()
            }
            return
          }
          break
        case "console-sessions-update":
        case "taskbot-update":
        case "botgroup-update":
          break
        default:
          return
      }
      pending = true
      schedule(lastStart + 500)
    },
    stop() {
      clearTimeout(timer)
      controller.abort()
    },
  }
}
