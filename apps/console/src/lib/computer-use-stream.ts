import { getStoredToken, resolveGatewayUrl } from "./gateway-api.ts"
import {
  createRelayAwareWebSocket,
  type RelayE2eeWebSocketLike,
} from "./relay-e2ee.ts"
import { getActiveRemoteNode } from "./remote-node-selection.ts"
import { computerUseSessionPath } from "./computer-use-api.ts"
import {
  computerUseExpiry,
  MAX_INPUT_BYTES_PER_SECOND,
  isValidComputerUseInput,
  parseComputerUseFrame,
  type ComputerUseInput,
  type ComputerUseLease,
  type ComputerUseScreenFrame,
  type ComputerUseStateFrame,
} from "./computer-use-protocol.ts"
export const INPUT_CONGESTION_CLOSE_CODE = 4001
export const INPUT_TIMEOUT_CLOSE_CODE = 4002
export type ComputerUseConnection = "connecting" | "connected" | "disconnected"
export interface ComputerUseStreamCallbacks {
  onConnection(state: ComputerUseConnection): void
  onFrame(frame: ComputerUseScreenFrame | null): void
  onState(frame: ComputerUseStateFrame): void
  onLeaseLost(): void
  onInputPending(pending: boolean): void
}
export interface ComputerUseStreamHandle {
  setLease(lease: ComputerUseLease | null): void
  setSensitive(sensitive: boolean): void
  isInputPending(): boolean
  sendInput(event: ComputerUseInput): boolean
  close(): void
}
export interface ComputerUseStreamOptions extends ComputerUseStreamCallbacks {
  sessionId: string
  createSocket?: () => RelayE2eeWebSocketLike
  now?: () => number
}
function createSocket(sessionId: string): RelayE2eeWebSocketLike {
  const url = new URL(
    resolveGatewayUrl(`${computerUseSessionPath(sessionId)}/stream`),
    window.location.origin
  )
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  url.searchParams.set("token", getStoredToken())
  return createRelayAwareWebSocket(url.toString())
}
export class ComputerUseStream implements ComputerUseStreamHandle {
  private socket: RelayE2eeWebSocketLike | null = null
  private closed = false
  private connected = false
  private lease: ComputerUseLease | null = null
  private boundLeaseId: string | null = null
  private lastFrameSeq = 0
  private inputSeq = 0
  private sensitive = false
  private userControl = false
  private frames: ComputerUseScreenFrame[] = []
  private width = 0
  private height = 0
  private windowStart = 0
  private windowBytes = 0
  private screenWindow = 0
  private screenBytes = 0
  private screenCount = 0
  // 仅一条输入在途，只保存序号、租约 ID 与时间；不保存输入值或重发队列。
  private pending: { seq: number; leaseId: string; sentAt: number } | null =
    null
  private timer: ReturnType<typeof setInterval> | null = null
  private scope: AbortSignal
  private readonly options: ComputerUseStreamOptions
  private readonly now: () => number
  constructor(options: ComputerUseStreamOptions) {
    this.options = options
    this.now = options.now ?? Date.now
    this.scope = getActiveRemoteNode().signal
    this.scope.addEventListener("abort", this.onScopeAbort, { once: true })
    this.options.onConnection("connecting")
    try {
      this.socket = (
        options.createSocket ?? (() => createSocket(options.sessionId))
      )()
      this.socket.onopen = () => {
        if (this.closed) return
        this.connected = true
        this.options.onConnection("connected")
      }
      this.socket.onmessage = (event) => this.receive(event.data)
      this.socket.onclose = () => this.disconnect()
      this.socket.onerror = () => this.disconnect()
      this.timer = setInterval(() => this.checkExpiry(), 1000)
    } catch {
      this.disconnect()
    }
  }
  private onScopeAbort = () => this.close()
  isInputPending(): boolean {
    return this.pending !== null
  }
  private clearPending(): void {
    if (!this.pending) return
    this.pending = null
    this.options.onInputPending(false)
  }
  setLease(lease: ComputerUseLease | null): void {
    if (this.closed && lease) return
    if (
      lease &&
      this.boundLeaseId &&
      (!this.lease || lease.leaseId !== this.boundLeaseId)
    ) {
      // ACK 不带 leaseId。换租必须先换连接，不能让旧 ACK 的 inputSeq=1 解锁新租约。
      this.disconnect(INPUT_CONGESTION_CLOSE_CODE, "lease_stream_mismatch")
      return
    }
    this.lease =
      lease && computerUseExpiry(lease.expiresAt) > this.now() ? lease : null
    if (this.lease) this.boundLeaseId = this.lease.leaseId
    else this.clearPending()
  }
  setSensitive(sensitive: boolean): void {
    if (this.sensitive === sensitive) return
    this.sensitive = sensitive
    this.clearFrames()
  }
  getCachedFrames(): readonly ComputerUseScreenFrame[] {
    return this.frames.slice()
  }
  private clearFrames(): void {
    this.frames = []
    this.width = this.height = 0
    this.options.onFrame(null)
  }
  private loseLease(force = false): void {
    const hadLease = this.lease !== null
    this.setLease(null)
    this.clearFrames()
    if (hadLease || force) this.options.onLeaseLost()
  }
  private receive(raw: unknown): void {
    if (this.closed) return
    const frame = parseComputerUseFrame(raw, this.options.sessionId)
    if (!frame || frame.seq <= this.lastFrameSeq) return
    this.lastFrameSeq = frame.seq
    if (frame.type === "screen-frame") {
      if (this.now() - this.screenWindow >= 1000) {
        this.screenWindow = this.now()
        this.screenBytes = 0
        this.screenCount = 0
      }
      const bytes = (frame.dataBase64.length / 4) * 3
      if (this.screenCount >= 10 || this.screenBytes + bytes > 8 * 1024 * 1024)
        return
      this.screenCount += 1
      this.screenBytes += bytes
      this.width = frame.width
      this.height = frame.height
      if (!this.sensitive) this.frames = [...this.frames.slice(-1), frame]
      this.options.onFrame(frame)
    } else if (frame.type === "screen-state") {
      this.userControl =
        frame.state === "user_control" || frame.state === "handoff_back"
      this.setSensitive(frame.sensitiveInput === true || this.userControl)
      if (frame.state !== "user_control" || frame.control !== "user")
        this.setLease(null)
      this.options.onState(frame)
    } else if (frame.event === "lease-revoked") this.loseLease(true)
    else if (frame.event === "credential_input_started") this.setSensitive(true)
    else if (frame.event === "credential_input_finished")
      this.setSensitive(this.userControl)
    else if (
      frame.event === "input-ack" &&
      this.pending &&
      this.lease?.leaseId === this.pending.leaseId &&
      frame.inputSeq === this.pending.seq
    ) {
      // 定时器可能被事件循环延迟；超过期限的 ACK 也不能重新解锁输入。
      if (this.now() - this.pending.sentAt >= 5000)
        this.disconnect(INPUT_TIMEOUT_CLOSE_CODE, "input_ack_timeout")
      else this.clearPending()
    }
  }
  sendInput(event: ComputerUseInput): boolean {
    const lease = this.lease
    if (this.closed || !this.connected || !lease || this.pending) return false
    if (computerUseExpiry(lease.expiresAt) <= this.now()) {
      this.loseLease()
      return false
    }
    if (!isValidComputerUseInput(event, this.width, this.height)) return false
    const seq = this.inputSeq + 1
    const data = JSON.stringify({
      type: "user-input",
      sessionId: this.options.sessionId,
      leaseId: lease.leaseId,
      seq,
      event,
    })
    const bytes = new TextEncoder().encode(data).length
    if (this.now() - this.windowStart >= 1000) {
      this.windowStart = this.now()
      this.windowBytes = 0
    }
    if (this.windowBytes + bytes > MAX_INPUT_BYTES_PER_SECOND) {
      this.disconnect(INPUT_CONGESTION_CLOSE_CODE, "input_backpressure")
      return false
    }
    this.inputSeq = seq
    this.windowBytes += bytes
    this.pending = { seq, leaseId: lease.leaseId, sentAt: this.now() }
    this.options.onInputPending(true)
    try {
      this.socket!.send(data)
      return true
    } catch {
      this.disconnect(INPUT_CONGESTION_CLOSE_CODE, "input_backpressure")
      return false
    }
  }
  private checkExpiry(): void {
    if (this.pending && this.now() - this.pending.sentAt >= 5000) {
      this.disconnect(INPUT_TIMEOUT_CLOSE_CODE, "input_ack_timeout")
      return
    }
    if (this.lease && computerUseExpiry(this.lease.expiresAt) <= this.now())
      this.loseLease()
  }
  private disconnect(code = 1000, reason = "connection_lost"): void {
    if (this.closed) return
    this.loseLease()
    this.close(code, reason)
    this.options.onConnection("disconnected")
  }
  close(code = 1000, reason = "client_closed"): void {
    if (this.closed) return
    this.closed = true
    this.connected = false
    this.setLease(null)
    this.clearFrames()
    this.scope.removeEventListener("abort", this.onScopeAbort)
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    const socket = this.socket
    this.socket = null
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null
      // 浏览器只允许客户端关闭码 1000 或 3000～4999；关闭失败也不能残留输入权限或监听器。
      try {
        socket.close(code, reason)
      } catch {
        /* 本地资源已全部清理，服务端按断线规则收敛。 */
      }
    }
  }
}
export function createComputerUseStream(
  options: ComputerUseStreamOptions
): ComputerUseStreamHandle {
  return new ComputerUseStream(options)
}
