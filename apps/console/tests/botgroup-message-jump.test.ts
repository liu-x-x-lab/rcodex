import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import { act, createElement } from "react"
import { createServer } from "vite"
import {
  computeCenteredScrollTop, isJumpAligned, resolveHasMoreAfterAroundSeq,
} from "../src/lib/botgroup-message-jump.ts"

test("正常消息居中，超长消息顶部留白，首尾受滚动边界约束", () => {
  const box = {
    viewportScrollTop: 400, viewportTop: 100, viewportHeight: 600,
    viewportScrollHeight: 1800, targetTop: 450, targetHeight: 100,
  }
  assert.equal(computeCenteredScrollTop(box), 500)
  assert.equal(computeCenteredScrollTop({ ...box, targetHeight: 510 }), 726)
  assert.equal(computeCenteredScrollTop({ ...box, targetTop: -500 }), 0)
  assert.equal(computeCenteredScrollTop({ ...box, targetTop: 1900 }), 1200)
  assert.equal(computeCenteredScrollTop({ ...box, viewportScrollHeight: 200 }), 0)
  assert.equal(isJumpAligned(500, 502), true)
  assert.equal(isJumpAligned(500, 502.1), false)
})

test("仅覆盖最早消息的历史页能够更新翻页边界", () => {
  const resolve = resolveHasMoreAfterAroundSeq
  assert.equal(resolve(10, [{ seq: 11 }], false, true), true)
  assert.equal(resolve(10, [{ seq: 10 }], false, true), false)
  assert.equal(resolve(10, [{ seq: 12 }, { seq: 2 }], true, false), true)
  assert.equal(resolve(undefined, [{ seq: 1 }], false, true), false)
  assert.equal(resolve(10, [], false, true), true)
  assert.equal(resolve(10, [{ seq: 2 }], undefined, true), true)
})

test("虚拟跳转丢弃旧锚点，首屏两帧滚底均受贴底状态约束", () => {
  const read = (file: string) => readFileSync(new URL("../src/hooks/" + file, import.meta.url), "utf8")
  const virtual = read("use-virtual-message-window.ts")
  assert.match(virtual, /const scrollToItemKey[\s\S]*?anchorSnapshotRef.current = null\s+setPinnedKey\(key\)/)
  assert.match(virtual, /const alignViewportScrollTop[\s\S]*?anchorSnapshotRef.current = captureFirstVisibleVirtualAnchor/)
  const tail = read("use-tail-message-scroller.ts")
  const initial = tail.slice(tail.indexOf("const raf1"), tail.indexOf("window.cancelAnimationFrame(raf1)"))
  assert.equal(initial.match(/viewportRef.current && nearBottomRef.current/g)?.length, 2)
})

test("连续跳转取消旧请求，本地命中不发请求，测高后重对齐，用户滚动立即让位", async (t) => {
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const server = await createServer({
    configFile: false,
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  const { createRoot } = await import("react-dom/client")
  const root = createRoot(document.createElement("div"))
  t.after(async () => {
    await act(() => root.unmount())
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })
  const { useBotGroupMessageJump } = await server.ssrLoadModule("/src/hooks/use-botgroup-message-jump.ts")
  const viewport = document.createElement("div")
  Object.defineProperties(viewport, { clientHeight: { value: 600 }, scrollHeight: { value: 2000 } })
  const row = document.createElement("div")
  row.dataset.bgMsgSeq = "2"
  let offset = 800
  row.getBoundingClientRect = () => new DOMRect(0, offset - viewport.scrollTop, 100, 100)
  let frame: FrameRequestCallback | undefined
  window.requestAnimationFrame = (cb) => { frame = cb; return 1 }
  window.cancelAnimationFrame = () => { frame = undefined }
  const tick = () => act(async () => {
    const run = frame
    frame = undefined
    run?.(performance.now())
  })
  let resolve!: (value: unknown) => void
  const signals: AbortSignal[] = []
  const finished: number[] = []
  let merged = 0
  let highlighted: number | null = null
  let cleared = 0
  function Harness({ target }: { target: { id: number; seq: number; groupId: string } | null }) {
    highlighted = useBotGroupMessageJump({
      active: true, selectedGroupId: "g", loadedGroupId: "g", loadingFeed: false, target,
      messagesRef: { current: [{ seq: 2 }] }, viewportRef: { current: viewport },
      loadAround: (_group: string, _seq: number, signal: AbortSignal) => {
        signals.push(signal)
        return new Promise((done) => { resolve = done })
      },
      mount: () => viewport.appendChild(row),
      mergePage: () => merged++,
      suspendAutoScrollForJump: () => {},
      clearPinnedKey: () => cleared++,
      alignViewportScrollTop: (top: number) => { viewport.scrollTop = top },
      finish: (id: number) => finished.push(id),
    })
    return null
  }
  const render = (id: number) => act(async () => {
    root.render(createElement(Harness, { target: id ? { id, seq: id, groupId: "g" } : null }))
  })
  await render(1)
  await render(2)
  assert.equal(signals.length, 1)
  assert.equal(signals[0].aborted, true)
  await act(async () => resolve({ messages: [{ seq: 1 }] }))
  assert.equal(merged, 0)
  await tick()
  await tick()
  assert.equal(highlighted, 2)
  assert.equal(viewport.scrollTop, 550)
  offset += 80
  await tick()
  assert.equal(viewport.scrollTop, 630)
  viewport.dispatchEvent(new Event("wheel"))
  offset += 100
  await tick()
  assert.equal(viewport.scrollTop, 630)
  assert.deepEqual(finished, [2])
  await render(0)
  assert.equal(cleared, 2)
  assert.equal(highlighted, 2)
})

test("群汇总恢复只提交指定任务和轮次，可省略轮次", async (t) => {
  const { gatewayApi } = await import("../src/lib/gateway-api.ts")
  const calls: unknown[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push([String(url).split("/botgroups/").pop(), init.method, JSON.parse(String(init.body))])
    return Response.json({ ok: true, taskId: "task/1", waveKey: "w", synthesizerBotId: "bot" })
  })
  await gatewayApi.retryBotGroupSynthesis("group 1", "task/1", "w")
  await gatewayApi.retryBotGroupSynthesis("group 1", "task/1")
  assert.deepEqual(calls, [
    ["group%201/tasks/task%2F1/retry-synthesis", "POST", { waveKey: "w" }],
    ["group%201/tasks/task%2F1/retry-synthesis", "POST", {}],
  ])
})

test("汇总提示可定位首条结果，防重入，切群隔离，冲突停用，网络失败可重试", async (t) => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const { default: react } = await import("@vitejs/plugin-react")
  const server = await createServer({
    configFile: false,
    plugins: [react()],
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  GlobalRegistrator.register()
  const host = document.body.appendChild(document.createElement("div"))
  const { createRoot } = await import("react-dom/client")
  const root = createRoot(host)
  t.after(async () => {
    await act(() => root.unmount())
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })
  const { BotGroupMessageRow, SynthesisRecoveryProvider } =
    await server.ssrLoadModule("/src/components/botgroup-message-row.tsx")
  const { MessageScrollerProvider } = await server.ssrLoadModule("/src/components/ui/message-scroller.tsx")
  const { gatewayApi, GatewayApiError } = await server.ssrLoadModule("/src/lib/gateway-api.ts")
  const { toast } = await server.ssrLoadModule("/src/components/ui/toast.tsx")
  const notices: string[] = []
  toast.add = ({ title }: { title: string }) => notices.push(title)
  const jumps: number[] = []
  const recovery = { taskId: "t", waveKey: "w", branchSeqs: [12, 8] }
  const render = (groupId: string, seq: number, meta: unknown = { synthesisRecovery: recovery }) =>
    act(async () => root.render(createElement(SynthesisRecoveryProvider, { groupId, active: true },
      createElement(MessageScrollerProvider, { key: groupId, autoScroll: false },
        createElement(BotGroupMessageRow, {
          key: seq, groupId, msg: { seq, kind: "stage_event", senderType: "system", content: "3 位专家已完成任务，汇总暂未完成，执行结果已保留。", meta },
          onJumpToMessage: (value: number) => jumps.push(value),
        })))))
  const button = (label: string) => {
    const result = [...host.querySelectorAll("button")].find(b => b.textContent === label)
    assert.ok(result, host.textContent ?? "")
    return result
  }
  await render("g", 10, {})
  assert.equal(host.querySelectorAll("button").length, 0)
  await render("g", 11, { synthesisRecovery: { ...recovery, taskId: "" } })
  assert.equal(host.querySelectorAll("button").length, 0)
  await render("g", 13)
  assert.match(host.textContent!, /3 位专家已完成任务/)
  await act(async () => button("查看执行结果").click())
  assert.deepEqual(jumps, [12])
  const calls: unknown[] = []
  let finish!: (value: unknown) => void
  gatewayApi.retryBotGroupSynthesis = (...args: unknown[]) => {
    calls.push(args)
    return new Promise(resolve => { finish = resolve })
  }
  const retry = () => act(async () => button("继续汇总").click())
  const success = { ok: true, taskId: "t", waveKey: "w", synthesizerBotId: "bot" }
  await act(async () => {
    const start = button("继续汇总")
    start.click()
    start.click()
  })
  assert.deepEqual(calls, [["g", "t", "w"]])
  assert.ok(button("正在发起汇总").disabled)
  await render("other", 13)
  await act(async () => finish(success))
  assert.deepEqual(notices, [])
  assert.ok(!button("继续汇总").disabled)
  await render("g", 13)
  assert.ok(button("已重新发起汇总").disabled)
  for (const [i, code] of ["synthesis_already_settled", "synthesis_superseded"].entries()) {
    await render("g", 14+i)
    gatewayApi.retryBotGroupSynthesis = async () => { throw new GatewayApiError("internal", 409, code) }
    await retry()
    assert.ok(button("已有后续进展接管").disabled)
    assert.equal(notices.at(-1), "已有后续进展接管")
  }
  await render("g", 16)
  gatewayApi.retryBotGroupSynthesis = async () => { throw new Error("internal") }
  await retry()
  assert.match(host.textContent!, /未能发起汇总，请重试/)
  assert.doesNotMatch(host.textContent!, /internal/)
  gatewayApi.retryBotGroupSynthesis = async () => success
  await retry()
  assert.equal(notices.at(-1), "已重新发起汇总")
  assert.ok(button("已重新发起汇总").disabled)
})
