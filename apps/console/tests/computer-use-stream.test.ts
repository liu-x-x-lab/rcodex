import assert from "node:assert/strict"
import test from "node:test"
import { ComputerUseStream } from "../src/lib/computer-use-stream.ts"
import {
  computerUseCoordinate,
  isComputerUseAvailable,
  isValidComputerUseInput,
  MAX_SCREEN_BYTES,
  parseComputerUseFrame,
  type ComputerUseScreenFrame,
} from "../src/lib/computer-use-protocol.ts"
import { selectRemoteNode } from "../src/lib/remote-node-selection.ts"
import type { RelayE2eeWebSocketLike } from "../src/lib/relay-e2ee.ts"
class Socket implements RelayE2eeWebSocketLike {
  readyState = 0
  url = "wss://test.invalid/stream"
  onopen: RelayE2eeWebSocketLike["onopen"] = null
  onmessage: RelayE2eeWebSocketLike["onmessage"] = null
  onerror: RelayE2eeWebSocketLike["onerror"] = null
  onclose: RelayE2eeWebSocketLike["onclose"] = null
  sent: string[] = []
  closed = false
  closeCode?: number
  closeReason?: string
  throwOnClose = false
  send(data: string | BufferSource) {
    this.sent.push(String(data))
  }
  close(code = 1000, reason = "") {
    this.closeCode = code
    this.closeReason = reason
    if (code !== 1000 && (code < 3000 || code > 4999))
      throw new Error("InvalidAccessError")
    if (this.throwOnClose) throw new Error("close failed")
    this.closed = true
  }
  open() {
    this.readyState = 1
    this.onopen?.({} as Event)
  }
  receive(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent)
  }
}
const screen = (seq: number, extra = {}) => ({
  type: "screen-frame",
  sessionId: "session-1",
  seq,
  format: "jpeg",
  width: 1024,
  height: 768,
  dataBase64: "/9j/",
  ...extra,
})
function setup(context: { after(fn: () => void): void }, time = Date.now()) {
  const socket = new Socket(),
    connections: string[] = [],
    frames: Array<ComputerUseScreenFrame | null> = []
  let lost = 0,
    now = time
  const stream = new ComputerUseStream({
    sessionId: "session-1",
    createSocket: () => socket,
    now: () => now,
    onConnection: (state) => connections.push(state),
    onFrame: (frame) => frames.push(frame),
    onState: () => {},
    onInputPending: () => {},
    onLeaseLost: () => {
      lost++
    },
  })
  context.after(() => stream.close())
  const lease = {
    leaseId: "lease-1",
    expiresAt: new Date(time + 600_000).toISOString(),
  }
  return {
    stream,
    socket,
    connections,
    frames,
    lease,
    lost: () => lost,
    setTime: (value: number) => {
      now = value
    },
  }
}
test("能力未显式可用时隐藏，显式关闭优先", () => {
  assert.equal(isComputerUseAvailable(null), false)
  assert.equal(isComputerUseAvailable({ available: false }), false)
  assert.equal(
    isComputerUseAvailable({ available: true, enabled: false }),
    false
  )
  assert.equal(isComputerUseAvailable({ available: true }), true)
})
test("解析拒绝跨会话、非法序号、尺寸、格式和超大帧", () => {
  for (const patch of [
    { sessionId: "other" },
    { seq: 0 },
    { seq: NaN },
    { width: 1921 },
    { height: 0 },
    { format: "svg" },
    { dataBase64: "?!?=" },
    { dataBase64: "a".repeat(Math.ceil(MAX_SCREEN_BYTES / 3) * 4 + 4) },
  ]) {
    assert.equal(
      parseComputerUseFrame(JSON.stringify(screen(1, patch)), "session-1"),
      null
    )
  }
  assert.equal(parseComputerUseFrame("null", "session-1"), null)
  assert.equal(parseComputerUseFrame("{", "session-1"), null)
  assert.equal(
    parseComputerUseFrame(JSON.stringify(screen(1)), "session-1")?.type,
    "screen-frame"
  )
})
test("状态控制权不能自相矛盾", () => {
  assert.equal(
    parseComputerUseFrame(
      JSON.stringify({
        type: "screen-state",
        sessionId: "session-1",
        seq: 1,
        state: "waiting_user",
        control: "agent",
      }),
      "session-1"
    ),
    null
  )
})
test("丢弃乱序/重复帧，普通画面最多保留两帧", (t) => {
  const { stream, socket, frames } = setup(t)
  socket.open()
  for (const seq of [1, 3, 2, 3, 4]) socket.receive(screen(seq))
  assert.deepEqual(
    frames.filter(Boolean).map((f) => f!.seq),
    [1, 3, 4]
  )
  assert.deepEqual(
    stream.getCachedFrames().map((f) => f.seq),
    [3, 4]
  )
})
test("敏感模式和凭据开始事件清缓存，结束事件不能绕过人工模式", (t) => {
  const { stream, socket, frames } = setup(t)
  socket.open()
  socket.receive(screen(1))
  socket.receive({
    type: "control-event",
    sessionId: "session-1",
    seq: 2,
    event: "credential_input_started",
  })
  socket.receive(screen(3))
  assert.equal(stream.getCachedFrames().length, 0)
  socket.receive({
    type: "screen-state",
    sessionId: "session-1",
    seq: 4,
    state: "user_control",
    control: "user",
  })
  socket.receive({
    type: "control-event",
    sessionId: "session-1",
    seq: 5,
    event: "credential_input_finished",
  })
  socket.receive(screen(6))
  assert.equal(stream.getCachedFrames().length, 0)
  socket.receive({
    type: "screen-state",
    sessionId: "session-1",
    seq: 7,
    state: "agent_running",
    control: "agent",
  })
  socket.receive(screen(8))
  assert.deepEqual(
    stream.getCachedFrames().map((f) => f.seq),
    [8]
  )
  assert.ok(frames.includes(null))
})
test("输入仅在已连接且持有租约时发送，带会话/leaseId/连续 seq，续期不重置", (t) => {
  const { stream, socket, lease } = setup(t)
  assert.equal(stream.sendInput({ type: "type", text: "a" }), false)
  socket.open()
  socket.receive(screen(1))
  stream.setLease(lease)
  assert.equal(stream.sendInput({ type: "type", text: "a" }), true)
  socket.receive({
    type: "control-event",
    sessionId: "session-1",
    seq: 18,
    event: "input-ack",
    inputSeq: 1,
  })
  stream.setLease({
    ...lease,
    expiresAt: new Date(Date.parse(lease.expiresAt) + 1).toISOString(),
  })
  assert.equal(stream.sendInput({ type: "keypress", keys: ["Enter"] }), true)
  assert.deepEqual(
    socket.sent.map((raw) => JSON.parse(raw).seq),
    [1, 2]
  )
  assert.equal(JSON.parse(socket.sent[0]).leaseId, lease.leaseId)
  stream.setLease(null)
  assert.equal(stream.sendInput({ type: "type", text: "c" }), false)
})
test("过期、撤销和断线立即冻结输入并释放画面，绝不重发", (t) => {
  const s = setup(t, 1000)
  s.socket.open()
  s.socket.receive(screen(1))
  s.stream.setLease(s.lease)
  s.stream.sendInput({ type: "type", text: "test-only-secret" })
  s.socket.onclose?.({} as CloseEvent)
  assert.equal(s.stream.sendInput({ type: "type", text: "b" }), false)
  assert.equal(s.stream.getCachedFrames().length, 0)
  assert.equal(s.socket.sent.length, 1)
  assert.equal(s.lost(), 1)
  assert.equal(s.socket.onmessage, null)
  assert.ok(s.socket.closed)
  assert.equal(s.connections.at(-1), "disconnected")
})
test("租约到期拒绝输入，控制事件撤销可在 HTTP 接管响应之前生效", (t) => {
  const s = setup(t, 1000)
  s.socket.open()
  s.socket.receive(screen(1))
  s.stream.setLease(s.lease)
  s.setTime(Date.parse(s.lease.expiresAt))
  assert.equal(s.stream.sendInput({ type: "type", text: "x" }), false)
  assert.equal(s.lost(), 1)
  s.socket.receive({
    type: "control-event",
    sessionId: "session-1",
    seq: 2,
    event: "lease-revoked",
  })
  assert.equal(s.lost(), 2)
})
test("单条输入在途，重复提交不消耗序号、不排队、不误断线", (t) => {
  const s = setup(t)
  s.socket.open()
  s.socket.receive(screen(1))
  s.stream.setLease(s.lease)
  assert.equal(s.stream.sendInput({ type: "type", text: "x" }), true)
  assert.equal(s.stream.isInputPending(), true)
  assert.equal(s.stream.sendInput({ type: "type", text: "y" }), false)
  assert.equal(s.socket.sent.length, 1)
  assert.equal(s.socket.closed, false)
  s.socket.receive({
    type: "control-event",
    sessionId: "session-1",
    seq: 18,
    event: "input-ack",
    inputSeq: 2,
  })
  assert.equal(s.stream.isInputPending(), true)
  s.socket.receive({
    type: "control-event",
    sessionId: "session-1",
    seq: 19,
    event: "input-ack",
    inputSeq: 1,
  })
  assert.equal(s.stream.isInputPending(), false)
  assert.equal(s.stream.sendInput({ type: "keypress", keys: ["Enter"] }), true)
  assert.deepEqual(
    s.socket.sent.map((raw) => JSON.parse(raw).seq),
    [1, 2]
  )
})
test("确认按 inputSeq 回收，不保存或重放输入载荷", (t) => {
  const s = setup(t)
  s.socket.open()
  s.socket.receive(screen(1))
  s.stream.setLease(s.lease)
  for (let i = 0; i < 50; i++) {
    assert.equal(s.stream.sendInput({ type: "type", text: "x" }), true)
    s.socket.receive({
      type: "control-event",
      sessionId: "session-1",
      seq: i + 2,
      event: "input-ack",
      inputSeq: i + 1,
    })
  }
  assert.equal(s.socket.sent.length, 50)
  assert.equal(s.socket.closed, false)
})
test("输入上行带宽有界且不截断用户输入", (t) => {
  const s = setup(t)
  s.socket.open()
  s.socket.receive(screen(1))
  s.stream.setLease(s.lease)
  let count = 0
  while (
    count < 100 &&
    s.stream.sendInput({ type: "type", text: "中".repeat(4096) })
  ) {
    s.socket.receive({
      type: "control-event",
      sessionId: "session-1",
      seq: count + 2,
      event: "input-ack",
      inputSeq: count + 1,
    })
    count++
  }
  assert.ok(count > 1 && count < 100)
  assert.ok(s.socket.closed)
  assert.equal(s.socket.closeCode, 4001)
})
test("未知键、过长输入和越界坐标拒绝发送", () => {
  assert.equal(
    isValidComputerUseInput(
      { type: "type", text: "a".repeat(4097) },
      1024,
      768
    ),
    false
  )
  assert.equal(
    isValidComputerUseInput({ type: "keypress", keys: ["exec"] }, 1024, 768),
    false
  )
  assert.equal(
    isValidComputerUseInput({ type: "keypress", keys: ["Shift"] }, 1024, 768),
    false
  )
  assert.equal(
    isValidComputerUseInput(
      { type: "keypress", keys: ["Enter", "Enter"] },
      1024,
      768
    ),
    false
  )
  assert.equal(
    isValidComputerUseInput(
      { type: "left_click", coordinate: [1024, 0] },
      1024,
      768
    ),
    false
  )
  assert.equal(
    isValidComputerUseInput(
      { type: "scroll", direction: "down", amount: 21 },
      1024,
      768
    ),
    false
  )
})
test("等比例坐标映射，画外和无效尺寸不发送", () => {
  const rect = { left: 10, top: 20, width: 512, height: 384 }
  assert.deepEqual(computerUseCoordinate(266, 212, rect, 1024, 768), [512, 384])
  assert.equal(computerUseCoordinate(522, 212, rect, 1024, 768), null)
  assert.equal(computerUseCoordinate(9, 212, rect, 1024, 768), null)
  assert.equal(
    computerUseCoordinate(100, 100, { ...rect, width: 0 }, 1024, 768),
    null
  )
})
test("远程主机切换同步关闭旧通道且移除监听", (t) => {
  const s = setup(t)
  s.socket.open()
  s.socket.receive(screen(1))
  s.stream.setLease(s.lease)
  selectRemoteNode("test-node")
  assert.ok(s.socket.closed)
  assert.equal(s.stream.getCachedFrames().length, 0)
  assert.equal(s.stream.sendInput({ type: "type", text: "x" }), false)
  selectRemoteNode("local")
})

test("画面最多 10 FPS，过载旧帧丢弃但控制状态继续接收", (t) => {
  const s = setup(t, 1000)
  s.socket.open()
  for (let i = 1; i <= 25; i++) s.socket.receive(screen(i))
  assert.equal(s.frames.filter(Boolean).length, 10)
  assert.equal(s.stream.getCachedFrames().length, 2)
  s.socket.receive({
    type: "control-event",
    sessionId: "session-1",
    seq: 26,
    event: "credential_input_started",
  })
  assert.equal(s.stream.getCachedFrames().length, 0)
  s.setTime(2000)
  s.socket.receive(screen(27))
  assert.equal(s.frames.filter(Boolean).length, 11)
})
test("输入确认超时立即关闭流，不保留待重发载荷", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] })
  const s = setup(t, 1000)
  s.socket.open()
  s.socket.receive(screen(1))
  s.stream.setLease(s.lease)
  s.stream.sendInput({ type: "type", text: "x" })
  s.setTime(6000)
  t.mock.timers.tick(1000)
  assert.equal(s.lost(), 1)
  assert.ok(s.socket.closed)
  assert.equal(s.socket.sent.length, 1)
  assert.equal(s.socket.closeCode, 4002)
})

test("超时后的迟到 ACK 不解冻，关闭码符合浏览器约束", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] })
  const s = setup(t, 1000)
  s.socket.open()
  s.socket.receive(screen(1))
  s.stream.setLease(s.lease)
  s.stream.sendInput({ type: "type", text: "x" })
  const receive = s.socket.onmessage!
  s.setTime(6000)
  t.mock.timers.tick(1000)
  receive({
    data: JSON.stringify({
      type: "control-event",
      sessionId: "session-1",
      seq: 18,
      event: "input-ack",
      inputSeq: 1,
    }),
  } as MessageEvent)
  assert.equal(s.socket.closeCode, 4002)
  assert.equal(s.stream.sendInput({ type: "type", text: "y" }), false)
  assert.equal(s.stream.isInputPending(), false)
})
test("换租拒绝复用旧流；新流从1开始，旧回调不能解锁新在途输入", (t) => {
  const old = setup(t),
    current = setup(t)
  old.socket.open()
  old.socket.receive(screen(1))
  old.stream.setLease(old.lease)
  old.stream.sendInput({ type: "type", text: "x" })
  const receive = old.socket.onmessage!
  old.stream.setLease({ ...old.lease, leaseId: "lease-2" })
  assert.equal(old.socket.closeCode, 4001)
  current.socket.open()
  current.socket.receive(screen(1))
  current.stream.setLease({ ...current.lease, leaseId: "lease-2" })
  current.stream.sendInput({ type: "type", text: "y" })
  receive({
    data: JSON.stringify({
      type: "control-event",
      sessionId: "session-1",
      seq: 18,
      event: "input-ack",
      inputSeq: 1,
    }),
  } as MessageEvent)
  assert.equal(current.stream.isInputPending(), true)
  assert.equal(JSON.parse(current.socket.sent[0]).seq, 1)
  current.socket.receive({
    type: "control-event",
    sessionId: "session-1",
    seq: 18,
    event: "input-ack",
    inputSeq: 1,
  })
  assert.equal(current.stream.isInputPending(), false)
})
test("关闭抛错仍移除监听器、定时器、租约与画面", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] })
  const s = setup(t, 1000)
  s.socket.open()
  s.socket.receive(screen(1))
  s.stream.setLease(s.lease)
  s.stream.sendInput({ type: "type", text: "x" })
  s.socket.throwOnClose = true
  s.setTime(6000)
  assert.doesNotThrow(() => t.mock.timers.tick(1000))
  assert.equal(s.socket.onmessage, null)
  assert.equal(s.socket.onclose, null)
  assert.equal(s.stream.getCachedFrames().length, 0)
  assert.equal(s.stream.isInputPending(), false)
  assert.equal(s.connections.at(-1), "disconnected")
  assert.doesNotThrow(() => s.stream.close())
})

test("确认已超过5秒但定时器尚未调度时，迟到ACK仍不能解锁", (t) => {
  const s = setup(t, 1000)
  s.socket.open()
  s.socket.receive(screen(1))
  s.stream.setLease(s.lease)
  s.stream.sendInput({ type: "type", text: "x" })
  s.setTime(6000)
  s.socket.receive({
    type: "control-event",
    sessionId: "session-1",
    seq: 18,
    event: "input-ack",
    inputSeq: 1,
  })
  assert.equal(s.socket.closeCode, 4002)
  assert.equal(s.stream.sendInput({ type: "type", text: "y" }), false)
})
