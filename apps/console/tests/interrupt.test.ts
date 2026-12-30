import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test, { type TestContext } from "node:test"
import { fileURLToPath } from "node:url"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import react from "@vitejs/plugin-react"
import { act, createElement } from "react"
import { createServer } from "vite"
import { useInterrupt } from "../src/hooks/use-interrupt.ts"
import { gatewayApi, GatewayApiError } from "../src/lib/gateway-api.ts"
import { sessionsApi } from "../src/lib/sessions-api.ts"
import { EN_EXACT_MESSAGES } from "../src/lib/i18n-en.ts"

const warning = "动作已受理，但后台命令持续静默，疑似子进程未退出，建议点击强制打断"
const pending = () => new Promise<never>(() => {})
const failure = { stopOnly: true, failureTitle: "中断失败" }

test("中断 POST 的默认期限、外部取消和请求体兼容，普通发送不加超时", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const calls: RequestInit[] = []
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    calls.push(init)
    return new Promise<Response>((_, reject) =>
      init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true })
    )
  })
  const controller = new AbortController()
  const signal = controller.signal
  const requests = [
    gatewayApi.interruptBotGroup("g"),
    gatewayApi.interruptBotGroup("g", { botId: "a", resetSession: true, signal }),
    sessionsApi.interrupt("s"),
    gatewayApi.sendBotGroupMessage("g", "go", [], [], { interrupt: true, signal }),
    gatewayApi.resetBotGroupContext("g", { signal }),
    sessionsApi.interrupt("s", { timeoutMs: 100 }),
    gatewayApi.sendBotGroupMessage("g", "go", [], [], { signal }),
    sessionsApi.sendTurn("s", "go", true, [], { deliveryMode: "interrupt_and_send", signal }),
    sessionsApi.sendQueuedInputNow("s", "item", signal),
    sessionsApi.interrupt("s", { signal, timeoutMs: 40_000 }),
  ]
  const results = Promise.all(requests.map((promise) => promise.catch((e: Error) => e)))
  assert.equal(calls.length, requests.length)
  assert.ok(calls.every((c) => c.method === "POST"))
  assert.deepEqual(JSON.parse(String(calls[0].body)), {})
  assert.deepEqual(JSON.parse(String(calls[1].body)), { botId: "a", resetSession: true })
  assert.deepEqual(JSON.parse(String(calls[3].body)), { content: "go", interrupt: true })
  const aborted = () => calls.flatMap((c, i) => c.signal?.aborted ? [i] : [])
  t.mock.timers.tick(14_999)
  assert.deepEqual(aborted(), [5])
  t.mock.timers.tick(1)
  assert.deepEqual(aborted(), [0, 1, 2, 3, 5, 7, 8])
  t.mock.timers.tick(5000)
  assert.deepEqual(aborted(), [0, 1, 2, 3, 4, 5, 7, 8])
  controller.abort()
  const errors = await results
  for (const index of [0, 1, 2, 3, 4, 5, 7, 8]) {
    const err = errors[index]
    assert.ok(err instanceof GatewayApiError)
    assert.equal(err.status, 408)
    assert.equal(err.code, "timeout")
  }
  for (const index of [6, 9]) assert.match(String(errors[index]), /AbortError/)
})

async function mount(t: TestContext) {
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const { createRoot } = await import("react-dom/client")
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  t.after(async () => {
    await act(async () => root.unmount())
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })
  return { host, root }
}

test("胶囊保留 3s 确认，按钮显示进度，其他成员持续展开，折叠时可直接处理静默告警", async (t) => {
  const server = await createServer({
    configFile: false,
    root: fileURLToPath(new URL("../", import.meta.url)),
    plugins: [react()],
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const { root, host } = await mount(t)
  const { BotGroupLiveWorkCards } = await server.ssrLoadModule("/src/components/botgroup-mention-ui.tsx")
  const a = { botId: "a", botName: "Alpha", status: "running", turnId: "one" }
  const b = { botId: "b", botName: "Beta", status: "running", turnId: "two" }
  const calls: string[] = []
  const render = (activities: (typeof a & { label?: string })[], busy = false, ids: string[] = []) =>
    act(async () => root.render(createElement(BotGroupLiveWorkCards, {
      activities, members: [], expandedBotId: null, defaultExpanded: true,
      interrupting: busy, interruptingBotIds: new Set(ids),
      onInterrupt: () => calls.push("all"),
      onInterruptBot: (id: string) => calls.push(id),
    })))
  const button = (label: string) => {
    const node = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === label)
    assert.ok(node, label + " / " + host.textContent)
    return node
  }
  const click = (label: string) => act(async () => button(label).click())
  await render([a, b])
  const timers = t.mock.method(window, "setTimeout")
  await click("全部打断")
  const confirm = timers.mock.calls.find((call) => call.arguments[1] === 3000)
  assert.ok(confirm)
  await act(async () => (confirm.arguments[0] as () => void)())
  await click("全部打断")
  assert.deepEqual(calls, [])
  await click("确认打断？")
  assert.deepEqual(calls, ["all"])
  await render([a, b], true)
  assert.equal(host.querySelectorAll("button[disabled][aria-busy=true]").length, 2)
  assert.equal(host.querySelectorAll('button[disabled] [data-slot="spinner"]').length, 2)
  await render([a, b])
  await click("打断此成员")
  await click("确认打断？")
  assert.deepEqual(calls, ["all", "a"])
  await render([a, b], true, ["a"])
  await click("Beta")
  assert.equal(button("打断此成员").disabled, false)
  await render([b])
  assert.equal(host.querySelector("[aria-expanded]")?.getAttribute("aria-expanded"), "true")
  assert.match(host.textContent!, /Beta/)
  await click("收起")
  await render([{ ...a, label: warning }, b])
  assert.ok(host.querySelector('[role="alert"]')?.textContent?.includes(warning))
  await click("强制打断")
  await render([{ ...a, turnId: "replacement", label: warning }, b])
  await click("强制打断")
  assert.deepEqual(calls, ["all", "a"])
  await click("确认打断？")
  assert.deepEqual(calls, ["all", "a", "a"])
})

async function harness(t: TestContext, initial = "group:g") {
  const { root } = await mount(t)
  const notices: Array<{ title: string; type: string; description?: string }> = []
  const dirty: string[] = []
  const synced: string[] = []
  let snapshot: () => Promise<boolean | undefined> = async () => false
  let hook: ReturnType<typeof useInterrupt>
  function Probe({ id }: { id: string }) {
    hook = useInterrupt(id, {
      notify: (notice) => notices.push(notice),
      markDirty: () => dirty.push(id),
      reconcile(botId) {
        synced.push(botId ? id + "/" + botId : id)
        return snapshot()
      },
    })
    return null
  }
  const render = (id: string) => act(async () => root.render(id ? createElement(Probe, { id }) : null))
  await render(initial)
  return {
    get hook() { return hook },
    render, notices, synced, dirty,
    setSnapshot: (next: typeof snapshot) => { snapshot = next },
  }
}

test("整群、单成员和普通会话同一帧连点只发一次 POST，重编/发送/重置共享锁", async (t) => {
  const ui = await harness(t)
  const replies: Array<() => void> = []
  t.mock.method(globalThis, "fetch", () => new Promise<Response>((resolve) => {
    replies.push(() => resolve(Response.json({ ok: true })))
  }))
  for (const [target, botId] of [["group:g", undefined], ["group:g", "a"], ["session:s", undefined]]) {
    await ui.render(target!)
    const send = (signal: AbortSignal) => target === "session:s"
      ? sessionsApi.interrupt("s", { signal })
      : gatewayApi.interruptBotGroup("g", { signal, botId })
    let accepted!: Promise<boolean>
    await act(async () => {
      accepted = ui.hook.runInterrupt(send, { botId })
      assert.equal(ui.hook.isLocked(), true)
      assert.equal(await ui.hook.runInterrupt(send, { botId }), false)
      assert.equal(await ui.hook.runInterrupt(send), false)
      if (!botId) assert.equal(await ui.hook.runInterrupt(send, { botId: "b" }), false)
    })
    assert.equal(ui.hook.interrupting, true)
    assert.deepEqual([...ui.hook.interruptingBotIds], botId ? [botId] : [])
    assert.equal(replies.length, 1)
    await act(async () => {
      replies.shift()!()
      assert.equal(await accepted, true)
    })
    assert.equal(ui.hook.interrupting, false)
  }
  assert.deepEqual(ui.synced, ["group:g", "group:g/a", "session:s"])
})

test("成员可独立打断，单个回包不会释放其他成员锁或整群互斥", async (t) => {
  const ui = await harness(t)
  const a = Promise.withResolvers<void>()
  const b = Promise.withResolvers<void>()
  let first!: Promise<boolean>
  let second!: Promise<boolean>
  await act(async () => {
    first = ui.hook.runInterrupt(() => a.promise, { botId: "a" })
    second = ui.hook.runInterrupt(() => b.promise, { botId: "b" })
  })
  assert.deepEqual([...ui.hook.interruptingBotIds], ["a", "b"])
  await act(async () => { b.resolve(); await second })
  assert.deepEqual([...ui.hook.interruptingBotIds], ["a"])
  assert.equal(ui.hook.isLocked(), true)
  await act(async () => { a.resolve(); await first })
  assert.deepEqual(ui.synced, ["group:g/b", "group:g/a"])
  assert.equal(ui.hook.interrupting, false)
})

test("底层不响应取消时 15s 解除挂起并对账，重置使用 20s", async (t) => {
  const ui = await harness(t)
  t.mock.timers.enable({ apis: ["setTimeout"] })
  for (const timeoutMs of [undefined, 20_000]) {
    let result!: Promise<boolean>
    let signal!: AbortSignal
    await act(async () => {
      result = ui.hook.runInterrupt((s) => { signal = s; return pending() }, { ...failure, timeoutMs })
    })
    await act(async () => t.mock.timers.tick((timeoutMs ?? 15_000) - 1))
    assert.equal(signal.aborted, false)
    await act(async () => { t.mock.timers.tick(1); assert.equal(await result, false) })
    assert.equal(signal.aborted, true)
    assert.equal(ui.hook.interrupting, false)
    assert.equal(ui.notices.at(-1)?.description, "请求超时，请检查连接后重试")
  }
  t.mock.timers.reset()
  assert.deepEqual(ui.synced, ["group:g", "group:g"])
})

test("失败必对账，409 / 超时仅在确认已结束且仅停止时给中性提示", async (t) => {
  const ui = await harness(t, "session:s")
  for (const [status, ended, stopOnly, neutral] of [
    [500, true, true, false], [409, false, true, false], [409, undefined, true, false],
    [409, true, true, true], [408, true, true, true], [409, true, false, false],
  ] as const) {
    ui.setSnapshot(async () => ended)
    const synced = ui.synced.length
    await act(async () => {
      const result = await ui.hook.runInterrupt(
        async () => { throw new GatewayApiError("unavailable", status, "session_interrupt_unavailable") },
        { ...failure, stopOnly }
      )
      assert.equal(result, neutral)
    })
    assert.equal(ui.synced.length, synced + 1)
    assert.equal(ui.notices.at(-1)?.type, neutral ? "info" : "error")
    assert.equal(ui.notices.at(-1)?.title, neutral ? "当前任务已结束" : "中断失败")
    assert.equal(ui.hook.interrupting, false)
  }
})

test("无法读取快照时不误报已结束，复合发送保留失败反馈且能重试", async (t) => {
  const ui = await harness(t)
  ui.setSnapshot(async () => { throw new Error("offline") })
  await act(async () => {
    const ok = await ui.hook.runInterrupt(
      async () => { throw new GatewayApiError("conflict", 409) },
      { ...failure, botId: "a" }
    )
    assert.equal(ok, false)
  })
  assert.equal(ui.notices[0]?.type, "error")
  assert.deepEqual(ui.dirty, ["group:g"])
  assert.equal(ui.hook.isLocked(), false)
  let failed = 0
  ui.setSnapshot(async () => undefined)
  await act(async () => {
    const send = () => ui.hook.runInterrupt(async () => ({ ok: false }), {
      onFailure: () => { failed++ },
    })
    assert.equal(await send(), false)
    assert.equal(await send(), false)
  })
  assert.equal(failed, 2)
  assert.deepEqual(ui.synced, ["group:g/a", "group:g", "group:g"])
})

test("切群、切会话、切回同一目标及卸载后不更新新视图，对账中切走也标脏", async (t) => {
  const ui = await harness(t)
  for (const id of ["group:g", "session:s"]) {
    await ui.render(id)
    let signal!: AbortSignal
    const late = Promise.withResolvers<void>()
    let old!: Promise<boolean>
    await act(async () => {
      old = ui.hook.runInterrupt((s) => { signal = s; return late.promise }, failure)
    })
    await ui.render(id + "2")
    assert.ok(signal.aborted)
    assert.equal(ui.hook.interrupting, false)
    await ui.render(id)
    const fresh = Promise.withResolvers<void>()
    let next!: Promise<boolean>
    await act(async () => {
      next = ui.hook.runInterrupt(() => fresh.promise)
      late.resolve()
      assert.equal(await old, false)
    })
    assert.equal(ui.hook.interrupting, true)
    await act(async () => { fresh.resolve(); await next })
  }
  await ui.render("group:other")
  const snapshot = Promise.withResolvers<boolean>()
  ui.setSnapshot(() => snapshot.promise)
  let last!: Promise<boolean>
  await act(async () => {
    last = ui.hook.runInterrupt(async () => { throw new GatewayApiError("conflict", 409) }, failure)
  })
  await ui.render("")
  snapshot.resolve(true)
  assert.equal(await last, false)
  assert.deepEqual(ui.dirty, ["group:g", "session:s", "group:other"])
  assert.deepEqual(ui.synced, ["group:g", "session:s", "group:other"])
  assert.deepEqual(ui.notices, [])
})

test("视图所有停止、复合发送、重试和重编入口与快照对账接线", () => {
  const source = (name: string) => readFileSync(new URL("../src/views/" + name + "-view.tsx", import.meta.url), "utf8")
  const group = source("botgroups")
  const sessions = source("sessions")
  for (const view of [group, sessions]) {
    assert.match(view, /blocked: sending \|\| interrupting/)
    assert.match(view, /onClick=\{handleInterrupt\}/)
    assert.match(view, /disabled=\{interrupting\}/)
    assert.match(view, /handleSend\(\{ interrupt: true \}\)/)
    assert.match(view, /await runInterrupt\(send,/)
    assert.doesNotMatch(view, /interruptLockRef/)
  }
  assert.match(group, /stop: \(\) => stopGroup\(undefined, true\)/)
  assert.match(group, /onInterruptBot=\{\(botId\) => void stopGroup\(botId\)\}/)
  assert.match(group, /interruptingBotIds=\{interruptingBotIds\}/)
  assert.match(group, /function handleResetContext\([^]*?return runInterrupt\([^]*?resetBotGroupContext\(/)
  assert.match(group, /function handleApplyGroupModelNewChat\([^]*?await runInterrupt\([^]*?interruptBotGroup\(/)
  assert.match(group, /function handleRetryPendingOutbound\([^]*?isLocked\(\)[^]*?executePendingSend\(nextItem\)/)
  assert.match(group, /markDirty: .*markDirty\(selectedGroupId\)/)
  assert.match(group, /await loadGroupFeed\(selectedGroupId, true\)/)
  assert.match(group, /if \(!silent \|\| Array.isArray\(resp.liveActivities\)\)/)
  assert.match(group, /!live.some\(\(a\) => a.botId === botId\)/)
  assert.match(sessions, /stop: \(\) => stopSession\(true\)/)
  assert.match(sessions, /runInterrupt\(\(signal\) => sessionsApi.interrupt\(/)
  assert.match(sessions, /runInterrupt\(async \(signal\) => \{\s+const res = await sessionsApi.sendQueuedInputNow/)
  assert.match(sessions, /reconcileSelectedEvents\(selectedId, false\),\s+refreshSelectedSessionMeta\(selectedId\)/)
  for (const message of [warning, "正在打断", "强制打断", "当前任务已结束", "立即发送失败", "取消排队失败"]) {
    assert.ok(EN_EXACT_MESSAGES[message], message)
    assert.doesNotMatch(EN_EXACT_MESSAGES[message], /[\u4e00-\u9fff]/)
  }
})
