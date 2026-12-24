import test from "node:test"
import assert from "node:assert/strict"
import {
  metric,
  rankModels,
  speedApi,
  speedConfig,
  speedEvents,
  type SpeedResult,
} from "../src/lib/model-speed.ts"
import { createDraftFromProvider } from "../src/lib/provider-form-utils.ts"
const provider = {
  type: "openai-compatible",
  id: "channel",
  displayName: "channel",
  baseUrl: "https://example.invalid",
  enabled: false,
}
const sample: SpeedResult = {
  model: "one",
  providerId: provider.id,
  mode: "api_stream",
  status: "ok",
  ttftMs: 120,
  totalMs: 1000,
  tokensPerSecond: 70,
  testedAt: new Date().toISOString(),
}
test("三类口径分离，拦截异常速度、缺失值和失败结果", () => {
  const cache = new Map<string, SpeedResult>([
    ["bad", { ...sample, status: "timeout" }],
    ["zero", { ...sample, ttftMs: 0, tokensPerSecond: 0 }],
    [
      "buffer",
      { ...sample, fakeStream: true, ttftMs: 1, tokensPerSecond: 1000 },
    ],
    ["slow", { ...sample, ttftMs: 5000, tokensPerSecond: 10 }],
    ["fast", sample],
  ])
  const ids = ["unseen", ...cache.keys()]
  for (const key of ["ttft", "tps"] as const) {
    const ranked = rankModels(ids, key, (id) => cache.get(id))
    assert.deepEqual(ranked.list, [
      "fast",
      "slow",
      "unseen",
      "bad",
      "zero",
      "buffer",
    ])
    assert.equal(ranked.ratio("fast"), 1)
    assert.equal(ranked.ratio("buffer"), undefined)
  }
  assert.equal(
    rankModels(ids, "default", (id) => cache.get(id)).ratio("slow"),
    0.12
  )
  assert.equal(metric({ ...sample, generationMs: 49 }, "tps"), undefined)
  assert.equal(metric({ ...sample, tokensPerSecond: 2001 }, "tps"), undefined)
  assert.equal(metric({ ...sample, mode: "api_non_stream" }, "ttft"), undefined)
  assert.equal(
    metric({ ...sample, mode: "cli_e2e", startupMs: 440 }, "total"),
    1000
  )
  assert.equal(metric({ ...sample, fakeStream: true }, "total"), 1000)
})
test("体验码不带连接草稿，换址不得复用旧密钥", () => {
  const form = createDraftFromProvider(provider)
  assert.equal(speedConfig(provider, form).limit, 20)
  form.baseUrl = "https://changed.invalid"
  assert.match(speedConfig(provider, form).blocked, /API Key/)
  form.apiKey = "new"
  assert.deepEqual(speedConfig(provider, form).params, {
    draft: { baseUrl: form.baseUrl, apiKey: "new" },
  })
  const trial = speedConfig(
    { ...provider, voucherMeta: { mode: "trial_encrypted" } },
    form
  )
  assert.equal(trial.limit, 5)
  assert.deepEqual(trial.params, {})
  assert.ok(trial.blocked)
  assert.equal(
    speedConfig({ ...provider, type: "deepseek-harness" }, form).blocked,
    "暂不支持测速"
  )
})
test("分片事件流保留跨字节中文、回车换行及心跳", async () => {
  const bytes = new TextEncoder().encode(
    ': ping\r\n\r\nevent: item\r\ndata: {"model":"示例"}\r\n\r\n'
  )
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const b of bytes) c.enqueue(Uint8Array.of(b))
      c.close()
    },
  })
  const items = []
  for await (const item of speedEvents(body)) items.push(item)
  assert.deepEqual(items, [{ event: "item", data: { model: "示例" } }])
})
test("批量逐条提交，提前断流触发 DELETE，正常结束不重复取消", async (ctx) => {
  const calls: string[] = []
  const frame = (event: string, data: object) =>
    "event: " +
    event +
    "\ndata: " +
    JSON.stringify({ batchId: "b", ...data }) +
    "\n\n"
  let stream =
    frame("start", { providerId: provider.id }) +
    frame("item", { result: sample })
  ctx.mock.method(
    globalThis,
    "fetch",
    async (url: string, init: RequestInit) => {
      calls.push(init.method + " " + url)
      return new Response(init.method === "DELETE" ? "{}" : stream)
    }
  )
  const rows: SpeedResult[] = []
  const run = () =>
    speedApi.batch(provider.id, ["one"], {}, new AbortController(), (r) =>
      rows.push(r)
    )
  await assert.rejects(run())
  assert.deepEqual(rows, [sample])
  assert.match(calls[1], /^DELETE .*speed-test\/batch\/b$/)
  stream += frame("done", { cancelled: false, completed: 1 })
  await run()
  assert.equal(calls.length, 3)
})

test("单测串行、重复拦截、取消、草稿失效和缓存晚到", async (ctx) => {
  const { GlobalRegistrator } = await import("@happy-dom/global-registrator")
  const { createServer } = await import("vite")
  const { fileURLToPath } = await import("node:url")
  const server = await createServer({
    configFile: false,
    root: fileURLToPath(new URL("../", import.meta.url)),
    resolve: {
      alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
    },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const { act, createElement } = await import("react")
  const { createRoot } = await import("react-dom/client")
  const root = createRoot(
    document.body.appendChild(document.createElement("div"))
  )
  ctx.after(async () => {
    await act(async () => root.unmount())
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })
  const { useModelSpeed } = await server.ssrLoadModule(
    "/src/hooks/use-model-speed.ts"
  )
  const { speedApi: api } = await server.ssrLoadModule(
    "/src/lib/model-speed.ts"
  )
  const calls: string[] = []
  const cache = Promise.withResolvers<{ items: SpeedResult[] }>()
  const runs: ReturnType<typeof Promise.withResolvers<SpeedResult>>[] = []
  api.cache = () => cache.promise
  api.single = (
    _: string,
    model: string,
    _params: unknown,
    signal: AbortSignal
  ) => {
    calls.push(model)
    const run = Promise.withResolvers<SpeedResult>()
    signal.addEventListener("abort", () => run.reject(signal.reason))
    runs.push(run)
    return run.promise
  }
  const form = createDraftFromProvider(provider)
  let s!: import("../src/hooks/use-model-speed.ts").ModelSpeed
  function Fixture() {
    s = useModelSpeed(provider, form, null, () => {})
    return null
  }
  const render = () => act(async () => root.render(createElement(Fixture)))
  await render()
  await act(async () => {
    void s.single("one")
    void s.single("one")
    void s.single("two")
    void s.single("three")
    s.cancel("two")
  })
  assert.deepEqual(calls, ["one"])
  assert.deepEqual(s.pending, ["one", "three"])
  await act(async () => runs[0].resolve(sample))
  assert.deepEqual(calls, ["one", "three"])
  await act(async () => s.cancel("three"))
  await act(async () =>
    cache.resolve({
      items: [
        { ...sample, ttftMs: 1 },
        {
          ...sample,
          model: "expired",
          testedAt: new Date(Date.now() - 31 * 60000).toISOString(),
        },
      ],
    })
  )
  assert.equal(s.current("one")?.ttftMs, 120)
  assert.equal(s.current("expired"), undefined)
  await act(async () => {
    void s.single("one")
    s.cancel("one")
  })
  assert.equal(s.current("one")?.ttftMs, 120)
  form.apiKey = "changed"
  await render()
  assert.equal(s.current("one"), undefined)
  assert.ok(s.samples.has("one"))
})
