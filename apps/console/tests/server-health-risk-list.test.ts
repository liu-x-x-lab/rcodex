import assert from "node:assert/strict"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createElement, type ComponentType } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { createServer } from "vite"

async function loadServerHealthRiskList(t: test.TestContext) {
  const server = await createServer({
    configFile: false,
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const mod = await server.ssrLoadModule("/src/components/server-health-risk-list.tsx")
  return mod.ServerHealthRiskList as ComponentType<{
    risks?: Array<Record<string, unknown>>
  }>
}

test("health risk list shows each risk's label, detail and tone", async (t) => {
  const ServerHealthRiskList = await loadServerHealthRiskList(t)
  const markup = renderToStaticMarkup(createElement(ServerHealthRiskList, {
    risks: [
      { id: "disk-critical", label: "磁盘空间不足", detail: "剩余 4%。", tone: "risk", message: "历史文案" },
      { id: "cpu-high", label: "CPU 负载偏高", detail: "1 分钟负载 150%。", tone: "attention" },
    ],
  }))

  assert.match(markup, /<li class="[^"]*bg-destructive-soft[^"]*">磁盘空间不足：剩余 4%。<\/li>/)
  assert.match(markup, /<li class="[^"]*bg-warning-soft[^"]*">CPU 负载偏高：1 分钟负载 150%。<\/li>/)
  assert.doesNotMatch(markup, /历史文案/)
})

test("health risk list retains partial and legacy text without rendering blank rows", async (t) => {
  const ServerHealthRiskList = await loadServerHealthRiskList(t)
  const markup = renderToStaticMarkup(createElement(ServerHealthRiskList, {
    risks: [
      { label: " 磁盘探针不可用 " },
      { detail: " 负载持续偏高。 " },
      { code: "legacy", level: "risk", message: "旧版 Gateway 告警" },
      { label: " ", detail: "", message: " " },
    ],
  }))

  assert.match(markup, />磁盘探针不可用<\/li>/)
  assert.match(markup, />负载持续偏高。<\/li>/)
  assert.match(markup, /<li class="[^"]*bg-destructive-soft[^"]*">旧版 Gateway 告警<\/li>/)
  assert.equal([...markup.matchAll(/<li /g)].length, 3)
})

test("health risk list does not render an empty warning container", async (t) => {
  const ServerHealthRiskList = await loadServerHealthRiskList(t)
  for (const risks of [undefined, [], [{ id: "missing-text" }]]) {
    assert.equal(renderToStaticMarkup(createElement(ServerHealthRiskList, { risks })), "")
  }
})
