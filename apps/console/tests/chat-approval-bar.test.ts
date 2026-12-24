import assert from "node:assert/strict"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import react from "@vitejs/plugin-react"
import { act, createElement } from "react"
import { createServer } from "vite"
import type { ChatApprovalItem } from "../src/components/chat-approval-bar.tsx"

test("审批栏单卡、预览、队列刷新和按审批隔离的提交锁", async (context) => {
  const server = await createServer({
    configFile: false,
    root: fileURLToPath(new URL("../", import.meta.url)),
    plugins: [react()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
    },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  context.after(() => server.close())
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const { createRoot } = await import("react-dom/client")
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  context.after(async () => {
    await act(async () => root.unmount())
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })
  const { ChatApprovalBar } = await server.ssrLoadModule(
    "/src/components/chat-approval-bar.tsx"
  )
  const render = (...items: ChatApprovalItem[]) =>
    act(async () => {
      root.render(createElement(ChatApprovalBar, { items }))
    })
  const buttons = () => Array.from(host.querySelectorAll("button"))
  const button = (label: string) => {
    const node = buttons().find(
      (b) => b.textContent === label || b.getAttribute("aria-label") === label
    )
    assert.ok(node, label + " / " + host.textContent)
    return node
  }
  const click = (label: string) => act(async () => button(label).click())
  const calls: string[] = []
  const done = new Map<string, () => void>()
  const make = (id: string): ChatApprovalItem => ({
    id,
    actorName: id,
    summary: "执行检查",
    command: "  a\nb\nc\nd\ne",
    onResolve(decision) {
      calls.push(id + ":" + decision)
      return new Promise<void>((resolve) => done.set(id, resolve))
    },
  })
  const a = { ...make("a"), allowAlways: true }
  const b = { ...make("b"), approveLabel: "同意并接管" }
  await render()
  assert.equal(host.childElementCount, 0)
  await render({ ...b, canResolve: false, command: undefined })
  assert.match(host.textContent!, /正在同步审批详情/)
  assert.deepEqual(
    buttons().map((b) => b.textContent),
    ["复制"]
  )
  await render({ ...a, command: "1\n2\n3\n4" })
  assert.equal(host.querySelector("[aria-expanded]"), null)
  assert.deepEqual(
    buttons()
      .slice(-3)
      .map((b) => b.textContent),
    ["拒绝", "本会话始终允许", "允许本次"]
  )
  await render(a, b)
  assert.equal(host.querySelectorAll("pre").length, 1)
  assert.equal(button("展开全部").getAttribute("aria-expanded"), "false")
  await click("展开全部")
  assert.equal(button("收起").getAttribute("aria-expanded"), "true")
  let copied = ""
  Object.defineProperty(window, "isSecureContext", { value: true })
  Object.defineProperty(navigator, "clipboard", {
    value: {
      writeText: async (text: string) => {
        copied = text
      },
    },
  })
  await click("复制")
  assert.equal(copied, a.command)
  button("已复制")
  await act(async () => {
    button("允许本次").click()
    button("拒绝").click()
  })
  assert.deepEqual(calls, ["a:approved"])
  assert.ok(button("本会话始终允许").disabled)
  await click("下一条审批")
  assert.match(host.textContent!, /2 \/ 2/)
  assert.equal(button("展开全部").getAttribute("aria-expanded"), "false")
  button("复制")
  await click("同意并接管")
  await click("上一条审批")
  assert.ok(button("拒绝").disabled)
  await act(async () => done.get("b")!())
  assert.ok(button("允许本次").disabled)
  await render(b, a)
  assert.match(host.textContent!, /2 \/ 2/)
  await act(async () => done.get("a")!())
  await render(b)
  assert.ok(!button("同意并接管").disabled)
  assert.deepEqual(calls, ["a:approved", "b:approved"])
})
