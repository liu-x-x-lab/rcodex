import { shouldFallbackToDownloadAfterLocalOpenError, tryLocalFileOpen } from "../src/lib/botgroup-file-action.ts"
import { getLocalAppOpenStatus, ensureLocalAppOpenState, getLocalAppOpenEnabled, setLocalAppOpenEnabled } from "../src/lib/local-app-open-state.ts"
import assert from "node:assert/strict"
import test, { type TestContext } from "node:test"
import { openGroupHtmlInBrowser, LocalAppUnavailableError, canOpenGroupFileLocally, createBotGroupFileLink, openGroupFileLocally } from "../src/lib/botgroup-file-source.ts"
import {
  buildDesktopFileOpenRequest,
  canOpenFileWithSystemApp,
  getDesktopFileCapabilities,
  initializeDesktopFileCapabilities,
  openFileInDesktop,
} from "../src/lib/desktop-file-actions.ts"
import { GatewayApiError, saveStoredToken } from "../src/lib/gateway-api.ts"
import { LOCAL_NODE_ID, selectRemoteNode } from "../src/lib/remote-node-selection.ts"

function useFileConsole(t: TestContext, bridge?: unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window")
  const location = { origin: "http://localhost", pathname: "/console-v2/", hostname: "localhost" }
  const storage = new Map<string, string>()
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    location, rcodexDesktopShell: bridge,
    localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage), removeItem: storage.delete.bind(storage) },
  } })
  saveStoredToken("fixture-login")
  t.after(() => {
    selectRemoteNode(LOCAL_NODE_ID)
    if (original) Object.defineProperty(globalThis, "window", original)
    else Reflect.deleteProperty(globalThis, "window")
  })
  return location
}

const owned = {
  scope: "deliverables", relativePath: "diagram-2.drawio.xml", displayName: "diagram-2.drawio.xml",
  readonly: false, size: 10, modifiedAt: "2026-01-01T00:00:00Z", previewKind: "text", mimeType: "text/plain",
}

const referenced = {
  accessMode: "referenced-readonly", fileToken: "fixture.file.ticket", canArchiveToDeliverables: true,
  readonly: true, displayName: "diagram.drawio.xml", size: 10, modifiedAt: owned.modifiedAt, previewKind: "text", mimeType: "text/plain",
}

test("文件入口首次渲染不解析，动作合并请求并按群与链接缓存 60s", async (t) => {
  useFileConsole(t)
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  const routes: string[] = []
  t.mock.method(globalThis, "fetch", async (url: string) => {
    routes.push(url)
    return Response.json({ ok: true, file: owned })
  })

  const makeLink = (groupId = "group-a", href = "file:///docs/diagram-2.drawio.xml") => createBotGroupFileLink(groupId, href, "图")
  const message = makeLink()
  const artifact = makeLink()
  assert.equal(message.fileName, "diagram-2.drawio.xml")
  assert.deepEqual(routes, [])

  const [preview, desktop] = await Promise.all([message.resolve(), artifact.resolveDesktopTarget?.()])
  assert.equal(preview.source.sizeBytes, owned.size)
  assert.deepEqual(desktop, {
    kind: "botgroup", groupId: "group-a", file: { scope: "deliverables", path: owned.relativePath },
    fileName: owned.displayName, revisionKey: owned.modifiedAt, localHintPath: "/docs/diagram-2.drawio.xml",
  })
  assert.equal(buildDesktopFileOpenRequest("default", desktop!).localHintPath, "/docs/diagram-2.drawio.xml")
  assert.equal(buildDesktopFileOpenRequest("default", desktop!, "node-b").localHintPath, undefined)
  assert.equal(routes.length, 1)
  now += 59_999
  await makeLink().resolve()
  assert.equal(routes.length, 1)
  await makeLink("group-b").resolve()
  await makeLink("group-a", "another.drawio.xml").resolve()
  assert.equal(routes.length, 3)
  now += 1
  await message.resolve()
  assert.equal(routes.length, 4)
})

test("解析按 Gateway、节点代次与登录会话隔离；迟到响应和失败不复用", async (t) => {
  const location = useFileConsole(t)
  const late = Promise.withResolvers<Response>()
  let count = 0
  t.mock.method(globalThis, "fetch", async () => {
    count += 1
    if (count === 1) return late.promise
    if (count === 5) return Response.json({ error: "not_found" }, { status: 404 })
    return Response.json({ ok: true, file: owned })
  })
  const link = createBotGroupFileLink("group-a", "drawio.xml", "图")
  const first = link.resolve()
  saveStoredToken("")
  saveStoredToken("fixture-login")
  late.resolve(Response.json({ ok: true, file: owned }))
  await assert.rejects(first, { name: "AbortError" })
  await link.resolve()
  selectRemoteNode("node-a")
  await link.resolve()
  location.pathname = "/gw-1234567890abcdef/console-v2/"
  await link.resolve()
  selectRemoteNode(LOCAL_NODE_ID)
  await assert.rejects(link.resolve(), { status: 404 })
  await link.resolve()
  assert.equal(count, 6)
})

test("群外预览以票据读文件，归档采用返回的交付路径并可定位", async (t) => {
  useFileConsole(t)
  selectRemoteNode("node-b")
  const routes: { url: string; body?: string }[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const route = new URL(url, "http://localhost")
    routes.push({ url, body: typeof init.body === "string" ? init.body : undefined })
    if (route.pathname.endsWith("/resolve")) return Response.json({ ok: true, file: { ...referenced, expiresAt: new Date(Date.now() + 900_000).toISOString() } })
    if (route.pathname.endsWith("/archive-referenced")) return Response.json({ ok: true, file: owned })
    return new Response(route.searchParams.has("fileToken") ? "原预览" : "群交付副本")
  })
  const located: string[] = []
  const link = createBotGroupFileLink("group-a", "file:///docs/diagram.drawio.xml", "图", (groupId, file) => {
    located.push(`${groupId}/${file.scope}/${file.relativePath}`)
  })
  const { source } = await link.resolve()
  assert.equal(source.accessMode, "referenced-readonly")
  assert.equal(source.onLocateInSheet, undefined)
  assert.equal(await source.readContent("text"), "原预览")
  const target = await link.resolveDesktopTarget!()
  assert.equal(buildDesktopFileOpenRequest("default", target).localHintPath, undefined)
  const request = buildDesktopFileOpenRequest("default", target, "node-b")
  assert.equal(request.downloadPath, "/nodes/node-b/api/botgroups/group-a/files/download?fileToken=fixture.file.ticket")
  assert.equal(request.readonly, true)
  assert.equal("localHintPath" in request, false)

  const copy = await source.archiveToDeliverables!()
  assert.equal(copy.accessMode, undefined)
  assert.equal(copy.archiveToDeliverables, undefined)
  assert.equal(copy.fileName, owned.displayName)
  assert.notEqual(copy.sourceKey, source.sourceKey)
  copy.onLocateInSheet?.()
  assert.equal(await copy.readContent("text"), "群交付副本")
  assert.deepEqual(located, ["group-a/deliverables/diagram-2.drawio.xml"])
  assert.deepEqual(routes.slice(1), [
    { url: "/nodes/node-b/api/botgroups/group-a/files/content?fileToken=fixture.file.ticket", body: undefined },
    { url: "/nodes/node-b/api/botgroups/group-a/files/archive-referenced", body: JSON.stringify({ fileToken: "fixture.file.ticket" }) },
    { url: "/nodes/node-b/api/botgroups/group-a/files/content?scope=deliverables&path=diagram-2.drawio.xml", body: undefined },
  ])
})

test("本机默认应用仅提交群文件定位或票据，不提交本地路径提示", async (t) => {
  useFileConsole(t)
  const requests: unknown[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("/botgroups/group-a/files/resolve?")) return Response.json({ ok: true, file: requests.length ? referenced : owned })
    assert.equal(url, "/files/open-local")
    assert.equal(init.method, "POST")
    requests.push(JSON.parse(String(init.body)))
    return Response.json({ ok: true })
  })
  const link = createBotGroupFileLink("group-a", "file:///docs/diagram-2.drawio.xml", "图")
  assert.equal(canOpenGroupFileLocally(link), true)
  await openGroupFileLocally(link)
  await openGroupFileLocally(createBotGroupFileLink("group-a", "file:///docs/other.drawio.xml", "图"))
  assert.deepEqual(requests, [
    { action: "default", groupId: "group-a", scope: owned.scope, path: owned.relativePath },
    { action: "default", groupId: "group-a", fileToken: referenced.fileToken },
  ])
})

test("默认应用拒绝远程、转发、受限类型及解析期间的节点切换", async (t) => {
  const location = useFileConsole(t)
  const link = createBotGroupFileLink("group-a", "diagram.drawio.xml", "图")
  let count = 0
  t.mock.method(globalThis, "fetch", async () => {
    count++
    return Response.json({ error: "local_app_open_disabled" }, { status: 403 })
  })
  location.hostname = "gateway.example"
  await assert.rejects(openGroupFileLocally(link))
  location.hostname = "localhost"
  location.pathname = "/gw-1234567890abcdef/console-v2/"
  await assert.rejects(openGroupFileLocally(link))
  location.pathname = "/console-v2/"
  await assert.rejects(openGroupFileLocally({ ...link, fileName: "page.html" }), /local_app_open_disabled/)
  const target = { kind: "botgroup" as const, groupId: link.groupId, fileName: link.fileName, file: { fileToken: "fixture" } }
  const source = { ...link, resolveDesktopTarget: async () => target }
  const opening = openGroupFileLocally(source)
  selectRemoteNode("node-a")
  await assert.rejects(opening, { name: "AbortError" })
  await assert.rejects(openGroupFileLocally(source))
  assert.equal(count, 1)
  selectRemoteNode(LOCAL_NODE_ID)
  setLocalAppOpenEnabled(true)
  await assert.rejects(openGroupFileLocally(source), LocalAppUnavailableError)
  assert.equal(getLocalAppOpenEnabled(), false)
  assert.equal(count, 2)
})

test("桌面能力只探测一次，工作区 IPC 只使用白名单逻辑路径", async (t) => {
  let probes = 0
  const calls: unknown[] = []
  const detected = { canOpenWithSystemApp: true, canRevealInFolder: true, platform: "darwin" }
  const location = useFileConsole(t, {
    getCapabilities: async () => { probes += 1; return detected },
    openRemoteOrLocalFile: async (request: unknown) => { calls.push(request); return { ok: true } },
  })
  await Promise.all([initializeDesktopFileCapabilities(), initializeDesktopFileCapabilities()])
  assert.equal(probes, 1)
  assert.equal(getDesktopFileCapabilities(), detected)
  assert.equal(canOpenFileWithSystemApp("arch.drawio.xml"), true)
  assert.equal(canOpenFileWithSystemApp("arch.drawio.svg"), false)
  assert.equal(canOpenFileWithSystemApp("report.html"), true)
  assert.equal(canOpenFileWithSystemApp("report.htm"), true)
  const target = { kind: "workspace" as const, workspacePath: "/fake/ws", path: "spec/系统 图.drawio.xml", fileName: "系统 图.drawio.xml", localHintPath: "/fake/ws/spec/系统 图.drawio.xml" }
  const local = buildDesktopFileOpenRequest("default", target)
  assert.equal(local.localHintPath, target.localHintPath)
  assert.equal(local.downloadPath, "/workspace/files/download?workspacePath=%2Ffake%2Fws&path=spec%2F%E7%B3%BB%E7%BB%9F+%E5%9B%BE.drawio.xml")
  location.pathname = "/gw-1234567890abcdef/console-v2/"
  selectRemoteNode("node-b")
  await openFileInDesktop("reveal", async () => target)
  assert.deepEqual(calls, [{ action: "reveal", downloadPath: `/nodes/node-b/api${local.downloadPath}`, fileName: target.fileName }])

  const session = {
    kind: "session" as const, sessionId: "session+1", path: "docs/map.drawio.xml",
    worktreePath: "/fake/ws feature", fileName: "map.drawio.xml", revisionKey: "rev-1",
  }
  assert.deepEqual(buildDesktopFileOpenRequest("default", session), {
    action: "default",
    downloadPath: "/sessions/session%2B1/files/download?path=docs%2Fmap.drawio.xml&worktreePath=%2Ffake%2Fws+feature",
    fileName: session.fileName,
    revisionKey: session.revisionKey,
  })
  const resolving = Promise.withResolvers<typeof session>()
  const opening = openFileInDesktop("default", () => resolving.promise)
  selectRemoteNode(LOCAL_NODE_ID)
  resolving.resolve(session)
  await assert.rejects(opening, { name: "AbortError" })
  assert.equal(calls.length, 1)
  await openFileInDesktop("default", () => target)
  assert.deepEqual(calls[1], local)
})

test("本机权限探测单飞，登录切换清空缓存，403 缓存关闭，远程不探测", async t => {
  const location = useFileConsole(t)
  let calls = 0
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(url, "/console-api/system/local-app-open")
    calls++
    return calls === 1 ? Response.json({ allowLocalAppOpen: true }) : Response.json({}, { status: 403 })
  })
  assert.deepEqual(await Promise.all([ensureLocalAppOpenState(), ensureLocalAppOpenState()]), [true, true])
  assert.equal(await ensureLocalAppOpenState(), true)
  assert.equal(calls, 1)
  saveStoredToken("another-login")
  assert.equal(getLocalAppOpenEnabled(), false)
  assert.equal(await ensureLocalAppOpenState(), false)
  assert.equal(await ensureLocalAppOpenState(), false)
  setLocalAppOpenEnabled(true)
  assert.equal(getLocalAppOpenEnabled(), true)
  location.hostname = "example.org"
  assert.equal(await ensureLocalAppOpenState(), false)
  location.hostname = "localhost"
  selectRemoteNode("node-b")
  assert.equal(await ensureLocalAppOpenState(), false)
  assert.equal(calls, 2)
})

test("迟到的权限响应不覆盖刚关闭的开关", async t => {
  useFileConsole(t)
  t.mock.method(globalThis, "fetch", async () => Response.json({ allowLocalAppOpen: true }))
  const loading = ensureLocalAppOpenState()
  setLocalAppOpenEnabled(false)
  assert.equal(await loading, false)
  assert.equal(getLocalAppOpenEnabled(), false)
})

test("本机权限探测网络失败后立即重试并恢复缓存", async t => {
  useFileConsole(t)
  saveStoredToken("retry-login")
  let calls = 0
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1) throw new TypeError("network error")
    return Response.json({ allowLocalAppOpen: true })
  })
  assert.equal(await ensureLocalAppOpenState(), false)
  assert.equal(await ensureLocalAppOpenState(), true)
  assert.equal(await ensureLocalAppOpenState(), true)
  assert.equal(calls, 2)
})

test("仅本机不可用和指定文件限制可降级，危险类型不关闭全局权限", async t => {
  useFileConsole(t)
  assert.equal(shouldFallbackToDownloadAfterLocalOpenError(new LocalAppUnavailableError()), true)
  for (const [code, status, expected] of [
    ["local_app_open_dangerous_type", 403, true], ["local_app_open_unsupported_platform", 400, true],
    ["botgroup_file_copy_too_large", 413, true], ["local_app_open_path_forbidden", 403, false],
    ["local_app_open_busy", 503, false], ["not_found", 404, false],
  ] as const) assert.equal(shouldFallbackToDownloadAfterLocalOpenError(new GatewayApiError("", status, code)), expected)
  const source = { groupId: "g", fileName: "app.dmg", resolveDesktopTarget: () => ({
    kind: "botgroup", groupId: "g", fileName: "app.dmg", file: { fileToken: "test" },
  }) } as never
  setLocalAppOpenEnabled(true)
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: "local_app_open_dangerous_type" }, { status: 403 }))
  assert.equal(await tryLocalFileOpen(source, () => true), false)
  assert.equal(getLocalAppOpenEnabled(), true)
  await assert.rejects(tryLocalFileOpen(source, () => false), { name: "AbortError" })
  setLocalAppOpenEnabled(false)
  assert.equal(await tryLocalFileOpen(source, () => true), false)
})

test("浏览器打开仅提交群定位、票据或附件 ID，切文件后不发请求", async (t) => {
  const location = useFileConsole(t)
  const requests: unknown[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/files/open-local")
    requests.push(JSON.parse(String(init.body)))
    return Response.json({ ok: true })
  })
  const groupId = "group-a"
  const attachment = { kind: "attachment" as const, groupId, attachment: { id: "att_a", originalName: "a.HTM", absolutePath: "/private/a.htm" } }
  const current = () => true
  await openGroupHtmlInBrowser(attachment, current)
  const link = createBotGroupFileLink(groupId, "page.html", "页面")
  for (const file of [{ fileToken: "ticket" }, { scope: "deliverables" as const, path: "page.html" }]) {
    const target = { kind: "botgroup" as const, groupId, fileName: "page.html", file }
    const source = { kind: "viewerSource" as const, source: { ...link, resolveDesktopTarget: async () => target } }
    await openGroupHtmlInBrowser(source, current)
    let active = true
    const pending = openGroupHtmlInBrowser(source, () => active)
    active = false
    await assert.rejects(pending)
  }
  location.hostname = "remote.example"
  await assert.rejects(openGroupHtmlInBrowser(attachment, current))
  assert.deepEqual(requests, [
    { groupId, action: "browser", attachmentId: "att_a" },
    { groupId, action: "browser", fileToken: "ticket" },
    { groupId, action: "browser", scope: "deliverables", path: "page.html" },
  ])
})

test("浏览器入口区分未开启与不可直连，后端拒绝覆盖旧权限", async (t) => {
  useFileConsole(t)
  const source = { kind: "attachment" as const, groupId: "g", attachment: { id: "att_a", originalName: "a.html" } }
  let code = "local_app_open_disabled"
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: code }, { status: 403 }))
  setLocalAppOpenEnabled(true)
  await assert.rejects(openGroupHtmlInBrowser(source, () => true), LocalAppUnavailableError)
  assert.equal(getLocalAppOpenStatus(), "disabled")
  code = "local_app_open_direct_loopback_required"
  await assert.rejects(openGroupHtmlInBrowser(source, () => true), LocalAppUnavailableError)
  assert.equal(getLocalAppOpenStatus(), "unavailable")
})
