import assert from "node:assert/strict"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"
import {
  createComputerUseApi,
  parseComputerUseTakeoverResponse,
} from "../src/lib/computer-use-api.ts"
import { ComputerUseStream } from "../src/lib/computer-use-stream.ts"
import {
  GatewayApiError,
  type RequestJsonOptions,
} from "../src/lib/gateway-api.ts"
import type { RelayE2eeWebSocketLike } from "../src/lib/relay-e2ee.ts"
import type { VmStreamService } from "../../../services/gateway/src/vm/vm-stream-service.ts"
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
test(
  "Console与Task6真实路由/流样例：创建、接管、延迟确认、续租、换流、交还、停止",
  { timeout: 30_000 },
  async (context) => {
    const server = await createServer({
      root: fileURLToPath(new URL("../../../", import.meta.url)),
      configFile: false,
      cacheDir: fileURLToPath(
        new URL("../../../.local/console-task6-test", import.meta.url)
      ),
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    })
    context.after(() => server.close())
    const { computerFixture } = await server.ssrLoadModule(
      "/services/gateway/src/computer-use-test-fixture.test.ts"
    )
    let gate: ReturnType<typeof deferred> | null = null,
      executed = 0
    const fixture = computerFixture({
      execute: async () => {
        executed++
        if (gate) await gate.promise
      },
    })
    context.after(async () => {
      gate?.resolve()
      await fixture.streams.shutdown()
      await fixture.service.shutdown()
    })
    const api = createComputerUseApi(
      async <T>(path: string, options?: RequestJsonOptions): Promise<T> => {
        const response = await fixture.request(
          path,
          options?.method ?? "GET",
          options?.body ? JSON.parse(String(options.body)) : undefined
        )
        assert.equal(response.headers["cache-control"], "no-store")
        if (response.status >= 400)
          throw new GatewayApiError("", response.status, response.body.error)
        return response.body as T
      }
    )
    assert.equal((await api.capabilities()).available, true)
    const task = await api.create({
      gatewaySessionId: "gateway-one",
      prompt: "测试",
      providerId: "test-provider",
      model: "test-model",
      networkPolicy: { allowedHosts: [] },
    })
    assert.equal(task.gatewaySessionId, "gateway-one")
    assert.equal(
      fixture.store.getSessionById("gateway-one").computerUseSessionId,
      task.sessionId
    )
    await api.start(task.sessionId)
    class SampleSocket implements RelayE2eeWebSocketLike {
      readyState = 0
      url = "wss://sample.invalid/stream"
      onopen: RelayE2eeWebSocketLike["onopen"] = null
      onmessage: RelayE2eeWebSocketLike["onmessage"] = null
      onclose: RelayE2eeWebSocketLike["onclose"] = null
      onerror: RelayE2eeWebSocketLike["onerror"] = null
      connection: ReturnType<VmStreamService["open"]> | null = null
      work: Promise<void> = Promise.resolve()
      closeWork: Promise<void> = Promise.resolve()
      open() {
        this.connection = fixture.streams.open("user-one", task.sessionId, {
          send: (raw: string) =>
            this.onmessage?.({ data: raw } as MessageEvent),
          close: (code: number) => this.onclose?.({ code } as CloseEvent),
          bufferedBytes: () => 0,
        })
        this.readyState = 1
        this.onopen?.({} as Event)
      }
      send(data: string | BufferSource) {
        this.work = this.connection!.receive(String(data))
      }
      close(code = 1000) {
        this.readyState = 3
        this.closeWork = this.connection?.close(code) ?? Promise.resolve()
      }
    }
    const connect = () => {
      const socket = new SampleSocket()
      const client = new ComputerUseStream({
        sessionId: task.sessionId,
        createSocket: () => socket,
        onConnection() {},
        onState() {},
        onFrame() {},
        onLeaseLost() {},
        onInputPending() {},
      })
      socket.open()
      context.after(() => client.close())
      return { client, socket }
    }
    const first = connect()
    const take = await api.takeover(task.sessionId)
    assert.equal(take.status, "user_control")
    first.client.setLease(take.lease)
    await fixture.streams.pump()
    assert.equal(first.client.getCachedFrames().length, 0)
    gate = deferred()
    assert.equal(
      first.client.sendInput({ type: "type", text: "test-only-code" }),
      true
    )
    assert.equal(
      first.client.sendInput({ type: "keypress", keys: ["Enter"] }),
      false
    )
    assert.equal(first.client.isInputPending(), true)
    assert.equal((await api.getSession(task.sessionId)).status, "user_control")
    assert.equal(
      Object.hasOwn(await api.getSession(task.sessionId), "lease"),
      false
    )
    gate.resolve()
    await first.socket.work
    gate = null
    assert.equal(first.client.isInputPending(), false)
    assert.equal(executed, 1)
    const renewed = await api.renew(task.sessionId, take.lease.leaseId)
    assert.equal(renewed.leaseId, take.lease.leaseId)
    first.client.setLease(renewed)
    assert.equal(
      first.client.sendInput({ type: "keypress", keys: ["Enter"] }),
      true
    )
    await first.socket.work
    assert.equal(first.client.isInputPending(), false)
    assert.equal(executed, 2)
    assert.equal(
      (await api.release(task.sessionId, renewed.leaseId)).status,
      "agent_running"
    )
    const oldReceive = first.socket.onmessage!
    first.client.close()
    await first.socket.closeWork
    const second = connect(),
      next = await api.takeover(task.sessionId)
    assert.notEqual(next.lease.leaseId, take.lease.leaseId)
    second.client.setLease(next.lease)
    await fixture.streams.pump()
    gate = deferred()
    assert.equal(
      second.client.sendInput({ type: "type", text: "test-only-next" }),
      true
    )
    oldReceive({
      data: JSON.stringify({
        type: "control-event",
        sessionId: task.sessionId,
        seq: 99,
        event: "input-ack",
        inputSeq: 1,
      }),
    } as MessageEvent)
    assert.equal(second.client.isInputPending(), true)
    gate.resolve()
    await second.socket.work
    gate = null
    assert.equal(second.client.isInputPending(), false)
    assert.equal(executed, 3)
    assert.equal(
      (await api.release(task.sessionId, next.lease.leaseId)).status,
      "agent_running"
    )
    assert.equal((await api.stop(task.sessionId)).status, "stopped")
    assert.equal(
      fixture.store.getSessionById("gateway-one").computerUseSessionId,
      undefined
    )
    assert.equal((await api.stop(task.sessionId)).status, "stopped")

    const humanTask = await api.create({
      gatewaySessionId: "gateway-one",
      prompt: "需要人工登录",
      providerId: "test-provider",
      model: "test-model",
      networkPolicy: { allowedHosts: [] },
    })
    await api.start(humanTask.sessionId)
    await fixture.service.get("user-one", humanTask.sessionId).session.requestHumanInput("login")
    const approval = fixture.approvals.getPendingApprovalBySession("gateway-one")
    assert.equal(approval.requestMethod, "computer-use-human-input")
    const stream = new ComputerUseStream({
      sessionId: humanTask.sessionId,
      createSocket: () => {
        const s = new SampleSocket()
        queueMicrotask(() => {
          s.connection = fixture.streams.open("user-one", humanTask.sessionId, {
            send: (raw: string) =>
              s.onmessage?.({ data: raw } as MessageEvent),
            close: (code: number) => s.onclose?.({ code } as CloseEvent),
            bufferedBytes: () => 0,
          })
          s.readyState = 1
          s.onopen?.({} as Event)
        })
        return s
      },
      onConnection() {},
      onState() {},
      onFrame() {},
      onLeaseLost() {},
      onInputPending() {},
    })
    context.after(() => stream.close())
    await new Promise((resolve) => setTimeout(resolve, 10))
    const resolved = await fixture.request(
      `/sessions/gateway-one/approvals/${approval.id}/resolve`,
      "POST",
      { decision: "approved" }
    )
    assert.equal(resolved.status, 200)
    const takeover = parseComputerUseTakeoverResponse(
      resolved.body,
      humanTask.sessionId,
      "gateway-one"
    )
    stream.setLease(takeover.lease)
    assert.equal(
      stream.sendInput({ type: "type", text: "test-only-otp" }),
      true
    )
    await api.stop(humanTask.sessionId)
  }
)
