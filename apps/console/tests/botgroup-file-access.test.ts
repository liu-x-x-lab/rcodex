import assert from "node:assert/strict"
import test from "node:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import react from "@vitejs/plugin-react"
import { createServer } from "vite"
import { act, createElement } from "react"
import { fileURLToPath } from "node:url"
test("群文件访问授权", async (ctx) => {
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
  const { useBotGroupFileAccess } = await server.ssrLoadModule(
    "/src/components/botgroup-file-access.tsx"
  )
  const { createBotGroupFileLink } = await server.ssrLoadModule(
    "/src/lib/botgroup-file-source.ts"
  )
  const { toast } = await server.ssrLoadModule("/src/components/ui/toast.tsx")
  const messages: string[] = []
  ctx.mock.method(toast, "add", ({ description }: { description: string }) =>
    messages.push(description)
  )
  const directory = "D:\\other-repo\\src"
  const href = "file:///D:/other-repo/src/CraftFormModel.kt#L10C2-L20C8"
  const link = createBotGroupFileLink("g", href, "源码")
  const opened: string[] = []
  const roots: string[] = []
  let reads = 0
  let failAuth = false
  let grantEffective = true
  let allowed = false
  let hold: ReturnType<typeof Promise.withResolvers<Response>> | undefined
  const denied = {
    ok: false,
    error: "botgroup_external_root_not_allowed",
    message: "目录未授权",
    suggestedRoot: directory,
    fileName: "CraftFormModel.kt",
  }
  let rejection = denied
  ctx.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      if (url === "/filesystem/roots") {
        assert.equal(options.method, "POST")
        roots.push(JSON.parse(String(options.body)).path)
        if (hold) return hold.promise
        if (failAuth)
          return Response.json(
            { error: "limit", message: "授权目录已达上限" },
            { status: 400 }
          )
        allowed = grantEffective
        return Response.json({ path: directory })
      }
      const path = new URL(url, "https://console.test")
      assert.equal(path.pathname, "/botgroups/g/files/resolve")
      assert.equal(path.searchParams.get("href"), href)
      reads++
      if (!allowed) return Response.json(rejection, { status: 403 })
      return Response.json({
        ok: true,
        file: {
          displayName: "CraftFormModel.kt",
          relativePath: "CraftFormModel.kt",
          scope: "workspace",
          previewKind: "text",
          readonly: false,
          size: reads,
        },
      })
    }
  )
  let open!: () => void
  function Harness({ id }: { id: string }) {
    const { accessDialog, openGroupFile } = useBotGroupFileAccess(
      id,
      async (
        _link: unknown,
        { file }: { file: { size: number } },
        action: { kind: string }
      ) => {
        opened.push(action.kind + file.size)
      }
    )
    open = () => openGroupFile(link, { kind: "source" })
    return accessDialog
  }
  const render = (id: string) =>
    act(async () => {
      root.render(createElement(Harness, { id }))
    })
  const clickOpen = () =>
    act(async () => {
      open()
    })
  const button = (label: string) =>
    Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === label
    )
  const confirm = () => button("授权该目录并打开")
  await render("g")
  await ctx.test("其他拒因、空目录与盘符根不显示授权操作", async () => {
    for (const change of [
      { error: "botgroup_external_forbidden", message: "敏感文件" },
      { error: "botgroup_external_not_referenced" },
      { suggestedRoot: " " },
      { suggestedRoot: "C:\\" },
    ]) {
      rejection = { ...denied, ...change }
      await clickOpen()
      assert.equal(confirm(), undefined)
      assert.equal(messages.at(-1), rejection.message)
    }
    rejection = denied
    assert.equal(roots.length, 0)
  })
  await ctx.test("显示文件与目录，取消不授权", async () => {
    await clickOpen()
    assert.equal(link.fileName, "CraftFormModel.kt")
    assert.equal(
      createBotGroupFileLink("g", "D:/x/a.kt:10-20", "").fileName,
      "a.kt"
    )
    assert.equal(document.querySelector("code")?.textContent, directory)
    assert.match(document.body.textContent!, /CraftFormModel.kt/)
    await act(async () => {
      button("取消")!.click()
    })
    assert.equal(confirm(), undefined)
    assert.equal(roots.length, 0)
  })
  await ctx.test(
    "授权失败留驻，重试防连点，精确失效后按原动作打开",
    async () => {
      await clickOpen()
      failAuth = true
      await act(async () => {
        confirm()!.click()
      })
      assert.equal(
        document.querySelector("[role=alert]")?.textContent,
        "授权目录已达上限"
      )
      assert.equal(opened.length, 0)
      failAuth = false
      // 弹窗停留期间另一个入口写入缓存，确认后仍须取新票据。
      allowed = true
      await link.resolve()
      const before = reads
      await act(async () => {
        const el = confirm()!
        el.click()
        el.click()
      })
      assert.deepEqual(roots, [directory, directory])
      assert.equal(reads, before + 1)
      assert.deepEqual(opened, ["source" + reads])
      assert.equal(confirm(), undefined)
    }
  )
  await ctx.test("授权后仍被拒只提示原因，不重复请求授权", async () => {
    const { invalidateBotGroupFile } = await server.ssrLoadModule(
      "/src/lib/botgroup-file-source.ts"
    )
    invalidateBotGroupFile("g", href)
    allowed = false
    grantEffective = false
    await clickOpen()
    const before = reads
    await act(async () => {
      confirm()!.click()
    })
    assert.equal(reads, before + 1)
    assert.equal(confirm(), undefined)
    assert.equal(messages.at(-1), denied.message)
  })
  await ctx.test("切群后授权回包不得打开旧文件", async () => {
    const { invalidateBotGroupFile } = await server.ssrLoadModule(
      "/src/lib/botgroup-file-source.ts"
    )
    invalidateBotGroupFile("g", href)
    allowed = false
    hold = Promise.withResolvers<Response>()
    await clickOpen()
    await act(async () => {
      confirm()!.click()
    })
    assert.ok(confirm()!.disabled)
    const before = reads
    await render("other")
    await act(async () => {
      hold!.resolve(Response.json({ path: directory }))
    })
    assert.equal(reads, before)
    assert.equal(confirm(), undefined)
    assert.equal(opened.length, 1)
  })
})
