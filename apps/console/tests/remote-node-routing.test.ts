import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test, { type TestContext } from "node:test"
import { createBotGroupFileLink } from "../src/lib/botgroup-file-source.ts"
import { openFileInDesktop } from "../src/lib/desktop-file-actions.ts"
import {
  requestJson, resolveControlPlaneUrl, resolveGatewayUrl, setUnauthorizedHandler,
} from "../src/lib/gateway-api.ts"
import { getActiveRemoteNode, LOCAL_NODE_ID, selectRemoteNode } from "../src/lib/remote-node-selection.ts"

function useLocation(t: TestContext, pathname: string) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window")
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { pathname } } })
  t.after(() => {
    selectRemoteNode(LOCAL_NODE_ID)
    setUnauthorizedHandler(null)
    if (original) Object.defineProperty(globalThis, "window", original)
    else Reflect.deleteProperty(globalThis, "window")
  })
}

test("节点切换只改写业务和 WebSocket 路由，保留 Relay 前缀和主控入口", (t) => {
  const prefix = "/gw-1234567890abcdef"
  useLocation(t, `${prefix}/console-v2/`)
  assert.equal(resolveGatewayUrl("/sessions"), `${prefix}/sessions`)
  selectRemoteNode("lab-node", "Lab node")
  assert.equal(resolveGatewayUrl("/sessions?limit=5"), `${prefix}/nodes/lab-node/api/sessions?limit=5`)
  assert.equal(resolveGatewayUrl("/console-ws?view=console"), `${prefix}/nodes/lab-node/console-ws?view=console`)
  assert.equal(resolveGatewayUrl("/ws?sessionId=fixture"), `${prefix}/nodes/lab-node/ws?sessionId=fixture`)
  assert.equal(resolveGatewayUrl("/nodes/lab-node/connect"), `${prefix}/nodes/lab-node/connect`)
  assert.equal(resolveGatewayUrl("/auth/login"), `${prefix}/auth/login`)
  assert.equal(resolveGatewayUrl("/console-api/connection"), `${prefix}/console-api/connection`)
  assert.equal(resolveControlPlaneUrl("/healthz"), `${prefix}/healthz`)
})

test("迟到的上一节点请求被取消，返回同一节点时也不会复用旧代次", async (t) => {
  useLocation(t, "/console-v2/")
  const initial = getActiveRemoteNode()
  const response = Promise.withResolvers<Response>()
  t.mock.method(globalThis, "fetch", () => response.promise)
  const request = requestJson("/sessions")
  selectRemoteNode("lab-node", "Lab node")
  selectRemoteNode(LOCAL_NODE_ID)
  response.resolve(Response.json({ items: ["stale item"] }))
  await assert.rejects(request, { name: "AbortError" })
  assert.equal(initial.signal.aborted, true)
  assert.notEqual(getActiveRemoteNode().epoch, initial.epoch)
})

test("群外引用在选中节点鉴权读票据，Web 不请求宿主机打开", async (t) => {
  useLocation(t, "/console-v2/")
  Object.assign(window.location, { origin: "http://localhost" })
  Object.assign(window, { localStorage: { getItem: () => "test-token" } })
  selectRemoteNode("lab-node", "Lab node")
  const href = "file:///allowed/Team%20Map.drawio.xml"
  const link = createBotGroupFileLink("group-1", href, "图纸", () => assert.fail("群外引用不能定位到抽屉"))
  const resolveUrl = `/nodes/lab-node/api/botgroups/group-1/files/resolve?${new URLSearchParams({ href })}`
  const contentUrl = "/nodes/lab-node/api/botgroups/group-1/files/content?fileToken=fixture.file.ticket"

  const requests: string[] = []
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    requests.push(url)
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer test-token")
    assert.equal(init.method ?? "GET", "GET")
    if (url === contentUrl) return Promise.resolve(new Response("<mxfile/>"))
    assert.equal(url, resolveUrl)
    return Promise.resolve(Response.json({ ok: true, file: {
      accessMode: "referenced-readonly", fileToken: "fixture.file.ticket", readonly: true,
      displayName: "Team Map.drawio.xml", size: 9, modifiedAt: "2026-01-01T00:00:00Z",
      expiresAt: new Date(Date.now() + 60_000).toISOString(), previewKind: "text", mimeType: "application/xml",
    } }))
  })

  const { source } = await link.resolve()
  assert.equal(source.accessMode, "referenced-readonly")
  assert.equal(source.onLocateInSheet, undefined)
  assert.equal(await source.readContent("text"), "<mxfile/>")
  await assert.rejects(openFileInDesktop("default", () => assert.fail("Web 不应解析桌面打开目标")))
  assert.deepEqual(requests, [resolveUrl, contentUrl])
})

test("远端 401 不清除主控登录，控制面 401 仍走全局登录处理", async (t) => {
  useLocation(t, "/console-v2/")
  selectRemoteNode("lab-node", "Lab node")
  let invalidations = 0
  setUnauthorizedHandler(() => { invalidations += 1 })
  t.mock.method(globalThis, "fetch", (url: string) => Promise.resolve(Response.json({ error: "unauthorized" }, {
    status: 401,
    headers: url.startsWith("/nodes/lab-node/api/") ? { "x-rcodex-remote-response": "1" } : {},
  })))
  await assert.rejects(requestJson("/sessions"), { code: "remote_node_remote_unauthorized", status: 401 })
  assert.equal(invalidations, 0)
  await assert.rejects(requestJson("/nodes"), { code: "unauthorized", status: 401 })
  assert.equal(invalidations, 1)
})

test("左侧导航栏不再渲染切换主机下拉菜单，系统管理远程主机仍保留", () => {
  const consoleRoot = path.resolve(import.meta.dirname, "..")
  const appShellSrc = fs.readFileSync(path.join(consoleRoot, "src/components/app-shell.tsx"), "utf8")
  const appSrc = fs.readFileSync(path.join(consoleRoot, "src/App.tsx"), "utf8")
  const switcherSrc = fs.readFileSync(
    path.join(consoleRoot, "src/components/remote-node-switcher.tsx"),
    "utf8"
  )

  assert.doesNotMatch(appShellSrc, /RemoteNodeSwitcher/)
  assert.doesNotMatch(appShellSrc, /onManageRemoteNodes/)
  assert.doesNotMatch(appSrc, /onManageRemoteNodes/)
  assert.doesNotMatch(switcherSrc, /RemoteNodeSwitcher/)
  assert.match(appShellSrc, /ActiveRemoteNodeBanner/)
  assert.match(appSrc, /#system\/nodes/)
})
