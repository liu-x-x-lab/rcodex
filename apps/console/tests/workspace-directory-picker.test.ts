import assert from "node:assert/strict"
import test from "node:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import react from "@vitejs/plugin-react"
import { createServer } from "vite"
import { act, createElement } from "react"
import { fileURLToPath } from "node:url"
test("新会话目录弹层保持输入焦点、即时筛选和回车跳转", async (ctx) => {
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
  const { SessionCreateDraft } = await server.ssrLoadModule(
    "/src/components/session-create-draft.tsx"
  )
  const { sessionsApi } = await server.ssrLoadModule("/src/lib/sessions-api.ts")
  const visits: string[] = []
  const selected: string[] = []
  sessionsApi.listFilesystemRoots = async () => ({ roots: ["/data"] })
  sessionsApi.listHostDir = async (path: string) => {
    visits.push(path)
    return {
      path,
      isWithinAllowedRoots: true,
      entries: ["my-order", "support", "OrderHub", "project"].map((name) => ({
        name,
        path: path + "/" + name,
        type: "directory",
      })),
    }
  }
  await act(async () => {
    root.render(
      createElement(SessionCreateDraft, {
        catalog: [],
        sessionType: "development",
        workspace: "/data",
        onWorkspaceChange: (v: string) => selected.push(v),
        recentWorkspaces: [],
        modelSelection: {},
        permissionOptions: [],
        prompt: "",
        focusToken: 1,
      })
    )
  })
  const click = async (el: HTMLElement) =>
    act(async () => {
      el.click()
    })
  await click(
    container.querySelector<HTMLButtonElement>('[aria-label="浏览目录"]')!
  )
  const input = document.querySelector<HTMLInputElement>(
    '[data-slot="popover-content"] input'
  )!
  assert.ok(input)
  await act(async () => {
    input.focus()
    input.click()
  })
  assert.equal(
    document.activeElement === input,
    true,
    "弹层输入框不能被外层工作区输入框抢焦点"
  )
  async function type(text: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, text)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }
  const enter = async () =>
    act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        })
      )
    })
  const names = () =>
    Array.from(
      document.querySelectorAll(
        '[data-slot="popover-content"] button[title^="/data/"] span.truncate'
      ),
      (e) => e.textContent
    )
  await type("/data/sup")
  assert.deepEqual(names(), ["support"])
  await type("missing")
  assert.match(document.body.textContent!, /无匹配子文件夹/)
  await enter()
  await type("order")
  assert.deepEqual(names(), ["OrderHub", "my-order"])
  assert.deepEqual(visits, ["/data"])
  await enter()
  assert.equal(visits.at(-1), "/data/OrderHub")
  await type("/other")
  await enter()
  assert.equal(visits.at(-1), "/other")
  await type("order")
  await click(
    Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === "选中当前目录"
    )!
  )
  assert.deepEqual(selected, ["/other"])
})

import {
  directoryQuery,
  filterDirectories,
} from "../src/lib/workspace-directory-filter.ts"

test("只提取当前路径的直接尾段，兼容盘符、UNC、根目录和目录边界", () => {
  for (const [base, address] of [
    ["C:\\Data", "c:\\data\\SUP"],
    ["D:\\", "d:/sup"],
    ["\\\\NAS\\share", "//nas/share/Sup"],
    ["/", "/sup"],
    ["/data/", "/data/sup/"],
  ]) {
    assert.deepEqual(directoryQuery(base, address), {
      keyword: "sup",
      absolute: true,
      canSelectCurrent: true,
    })
  }
  for (const address of ["/database/sub", "/data/x/y", "/Data/x", "/data/.."]) {
    assert.deepEqual(directoryQuery("/data", address), {
      keyword: "",
      absolute: true,
      canSelectCurrent: false,
    })
  }
  assert.equal(directoryQuery("/data", "").canSelectCurrent, true)
  assert.equal(directoryQuery("/data", "/data/").canSelectCurrent, true)
})
test("500 条目录单次过滤，忽略文件，前缀优先并保留同组顺序", () => {
  const entries = Array.from({ length: 500 }, (_, i) => ({
    type: "directory",
    name: "project-" + i,
  }))
  entries[0] = { type: "file", name: "order" }
  entries[2].name = "my-order"
  entries[450].name = "Order-Z"
  entries[499].name = "ORDER-A"
  assert.deepEqual(
    filterDirectories(entries, "order").map((e) => e.name),
    ["Order-Z", "ORDER-A", "my-order"]
  )
  assert.equal(filterDirectories(entries, "").length, 499)
})
