import assert from "node:assert/strict"
import test from "node:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import react from "@vitejs/plugin-react"
import { createServer } from "vite"
import { act, createElement } from "react"
import { fileURLToPath } from "node:url"
const GiB = 1024 ** 3
test("智能体资源监控组件", async (ctx) => {
  const server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    configFile: false,
    plugins: [react()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
    },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  GlobalRegistrator.register()
  // Happy DOM 的动画取消会产生未处理拒绝，组件测试禁用入场动效。
  Object.defineProperty(HTMLElement.prototype, "animate", {
    value: undefined,
    configurable: true,
  })
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const { createRoot } = await import("react-dom/client")
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  ctx.after(async () => {
    await act(() => root.unmount())
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })
  const { AgentResourceMonitorCard } = await server.ssrLoadModule(
    "/src/components/agent-resource-monitor-card.tsx"
  )
  const { AgentHealthRow } = await server.ssrLoadModule(
    "/src/components/health-quota-popover.tsx"
  )
  const { gatewayApi: api } = await server.ssrLoadModule(
    "/src/lib/gateway-api.ts"
  )
  const idle = {
    instanceId: "test",
    kind: "session_runtime",
    provider: "claude",
    totalRssBytes: GiB,
    cpuPercent: 12.5,
    childCount: 2,
    mcpCount: 1,
    mcpRssBytes: GiB / 2,
    status: "idle",
    idleMs: 90000,
    releasable: true,
  }
  const snapshot = {
    summary: {
      runningCount: 1,
      idleCount: 2,
      releasableRssBytes: GiB,
      totalInstances: 3,
    },
    sampledAt: new Date().toISOString(),
    items: [
      idle,
      { ...idle, status: "running", instanceId: "live" },
      {
        ...idle,
        provider: "codex",
        kind: "shared_runtime",
        instanceId: "shared",
      },
    ],
  }
  let scans = 0
  const requests: unknown[] = []
  api.getAgentResources = async () => {
    scans++
    return snapshot
  }
  api.releaseAgentResources = async (body: unknown) => {
    requests.push(body)
    if (requests.length === 1) throw { status: 409 }
    return {
      released: [{}],
      estimatedReclaimBytes: GiB,
      skipped: [{}],
      errors: [],
    }
  }
  const render = async (active: boolean) =>
    act(async () => {
      root.render(createElement(AgentHealthRow, { active }))
    })
  await render(false)
  assert.equal(scans, 0)
  await render(true)
  assert.equal(scans, 1)
  assert.equal(
    container.querySelector("a")?.getAttribute("href"),
    "#system/resources"
  )
  await act(async () => {
    root.render(createElement(AgentResourceMonitorCard))
  })
  assert.match(container.textContent!, /512 MB/)
  assert.match(container.textContent!, /12.5%/)
  const buttons = () => Array.from(document.querySelectorAll("button"))
  const click = async (el: HTMLElement) =>
    act(async () => {
      el.click()
    })
  const button = (name: string) =>
    buttons().find((b) => b.textContent === name)!
  const releases = buttons().filter((b) => b.textContent === "释放")
  assert.deepEqual(
    releases.map((b) => b.disabled),
    [false, true, false]
  )
  await click(releases[0])
  assert.match(document.body.textContent!, /会话与记忆记录完全保留/)
  assert.equal(requests.length, 0)
  await click(button("确认释放"))
  assert.match(container.textContent!, /正在释放，请稍后再试/)
  assert.deepEqual(requests, [
    { mode: "execute", scope: "instance", instanceIds: ["test"] },
  ])
  await click(
    buttons().find((b) => b.textContent?.includes("释放全部空闲实例 (1)"))!
  )
  assert.equal(requests.length, 1)
  await click(button("全部释放"))
  assert.deepEqual(requests[1], { mode: "execute", scope: "all_idle" })
  assert.match(container.textContent!, /已跳过/)
})

import { readFileSync } from "node:fs"
import { collectTelemetryTargets } from "../src/lib/telemetry-navigation.ts"
import { releasePlan, type AgentSnapshot } from "../src/lib/agent-resources.ts"
test("共享进程仅支持单条，过期快照及等待审批不可释放", () => {
  const snapshot = {
    items: [
      {
        instanceId: "s",
        status: "idle",
        kind: "shared_runtime",
        releasable: true,
      },
      { status: "waiting_approval", releasable: true },
    ],
  } as AgentSnapshot
  assert.equal(releasePlan(snapshot), null)
  assert.deepEqual(releasePlan(snapshot, "s")?.body.instanceIds, ["s"])
  assert.equal(releasePlan({ ...snapshot, stale: true }, "s"), null)
})
const read = (path: string) =>
  readFileSync(
    new URL(
      "../../../plugins/rcodex.llm-telemetry-inspector/" + path,
      import.meta.url
    ),
    "utf8"
  )
test("插件只读权限、八列表格、明细和主题资产", () => {
  const manifest = JSON.parse(read("rcodex-plugin.json"))
  assert.equal(manifest.id, "rcodex.llm-telemetry-inspector")
  assert.equal(manifest.name, "调用记录")
  assert.equal(manifest.contributes.panels[0].title, manifest.name)
  assert.equal(manifest.contributes.commands[0].title, "打开调用记录")
  assert.equal(manifest.profile, "sandboxed-ui")
  assert.deepEqual(manifest.capabilities, ["telemetry:read"])
  const panel = manifest.contributes.panels[0]
  assert.equal(panel.location, "page")
  assert.equal(manifest.contributes.commands[0].handler, "panel:" + panel.id)
  const html = read(panel.entry)
  assert.match(html, /<title>调用记录<\/title>/)
  assert.match(html, /<h1>调用记录<\/h1>/)
  assert.equal(html.match(/<th>/g)?.length, 8)
  assert.match(html, /<dialog/)
  const js = read("panel/panel.js")
  for (const name of [
    "getRecentRequests",
    "showModal",
    "theme.changed",
    "failoverChain",
    "cacheHitRate",
    "generationMs",
    "contextWindowTokens",
    "telemetry.openRequest",
  ])
    assert.ok(js.includes(name))
  assert.doesNotMatch(js, /innerHTML|fetch\(|localStorage/)
  const css = read("panel/panel.css")
  assert.match(css, /--drawer-w: 448px;/)
  assert.match(css, /width: min\(var\(--drawer-w\), 100vw\)/)
  assert.match(
    css,
    /@media \(max-width: 480px\)\s*\{\s*dialog\s*\{\s*width: 100vw;/
  )
})
test("仅接受来自遥测数据的逻辑跳转目标", () => {
  const targets = collectTelemetryTargets({
    items: [
      { id: "a", jumpTarget: { kind: "session", id: "s1" } },
      { id: "b", jumpTarget: { kind: "url", id: "s2" } },
      { id: "c", jumpTarget: { kind: "taskbot", id: "../s3" } },
    ],
  })
  assert.deepEqual([...targets.keys()], ["a"])
})

test("调用记录按时间窗提供跨页模型筛选，兼容旧网关", async (ctx) => {
  GlobalRegistrator.register()
  ctx.after(() => GlobalRegistrator.unregister())
  document.body.innerHTML = read("panel/index.html")
    .split("<body>")[1]
    .split("<script")[0]
  const calls: Record<string, unknown>[] = []
  const row = {
    provider: "local",
    model: "a",
    timestamp: new Date().toISOString(),
  }
  const model = "gemini-4-hydrogen"
  const provider = "antigravity"
  const facets = {
    providers: [
      { id: "local", name: "Local" },
      { id: provider, name: "Antigravity" },
    ],
    modelsByProvider: { local: ["a"], [provider]: [model] },
  }
  let response: object = { items: Array(100).fill(row), facets }
  const sdk = {
    events: { on() {} },
    ui: { getContext: async () => ({}) },
    telemetry: {
      async getRecentRequests(query: Record<string, unknown>) {
        calls.push(query)
        return { summary: {}, totalBuffered: 201, ...response }
      },
    },
  }
  // 执行插件入口，用模拟 SDK 捕获表单提交，禁用轮询。
  new Function("window", "setInterval", read("panel/panel.js"))(
    { rcodex: sdk },
    () => {}
  )
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
  await settle()
  const select = (name: string) =>
    document.querySelector<HTMLSelectElement>(`[name=${name}]`)!
  async function choose(name: string, value: string) {
    const field = select(name)
    field.value = value
    assert.equal(field.value, value)
    field.dispatchEvent(new Event("change", { bubbles: true }))
    await settle()
  }
  assert.match(document.querySelector("#message")!.textContent!, /100.*201/)
  assert.equal(select("provider").options[2].textContent, "Antigravity")
  response = { items: [], facets }
  await choose("provider", provider)
  assert.equal(calls.at(-1)?.provider, provider)
  assert.equal(select("model").options.length, 2)
  await choose("model", model)
  assert.equal(calls.at(-1)?.model, model)
  assert.equal(calls.at(-1)?.provider, provider)
  response = { items: [], facets: { providers: [], modelsByProvider: {} } }
  await choose("range", "24")
  assert.equal(select("provider").value, provider)
  assert.equal(select("model").value, model)
  assert.equal(select("provider").options.length, 2)
  response = { items: [row] }
  await choose("provider", "")
  assert.equal(calls.at(-1)?.model, undefined)
  await choose("provider", "local")
  await choose("model", "a")
  assert.equal(calls.at(-1)?.model, "a")
  response = {
    items: [
      { ...row, streaming: true },
      { ...row, streaming: true, ttftMs: 0 },
      { ...row, streaming: false },
      { ...row, streaming: true, ttftMs: null },
    ],
  }
  await choose("range", "24")
  const rows = document.querySelectorAll<HTMLTableRowElement>("tbody tr")
  assert.equal(rows.length, 4)
  // happy-dom 未实现表格分区的 rows 属性。
  Object.defineProperty(document.querySelector("tbody")!, "rows", {
    value: rows,
  })
  for (const [index, expected] of [true, false, false, true].entries()) {
    const entry = rows[index]
    assert.ok(
      entry
        .querySelector(".latency")!
        .textContent!.startsWith(index === 1 ? "0" : "—")
    )
    entry.click()
    assert.equal(
      document
        .querySelector("dialog")!
        .textContent!.includes("未产生分段文本首字"),
      expected
    )
  }
})
