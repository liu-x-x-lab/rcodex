import assert from "node:assert/strict"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import react from "@vitejs/plugin-react"
import { act, createElement } from "react"
import { createServer } from "vite"

test("打开消息更多插件动作菜单时正常渲染标签和动作", { timeout: 15_000 }, async (context) => {
  const server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    configFile: false,
    cacheDir: fileURLToPath(new URL("../../../.local/console-menu-vite-test", import.meta.url)),
    plugins: [react()],
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })

  context.after(async () => {
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    try {
      if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister()
    } finally {
      await server.close()
    }
  })
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)

  const [{ createRoot }, { MessagePluginActions }, { PluginHostContext }, { TooltipProvider }] =
    await Promise.all([
      import("react-dom/client"),
      server.ssrLoadModule("/src/components/plugins/message-plugin-actions.tsx"),
      server.ssrLoadModule("/src/lib/plugin-slot-registry.ts"),
      server.ssrLoadModule("/src/components/ui/tooltip.tsx"),
    ])

  const container = document.body.appendChild(document.createElement("div"))
  const errors: unknown[] = []
  const menuRoot = createRoot(container, { onUncaughtError: (error) => errors.push(error) })
  const messageActions = ["主动作", "菜单动作"].map((title) => ({
    key: title,
    plugin: { name: "测试插件" },
    action: { title },
    displayMode: "icon-only",
  }))

  try {
    await act(async () => {
      menuRoot.render(createElement(
        TooltipProvider,
        null,
        createElement(
          PluginHostContext.Provider,
          { value: { messageActions } },
          createElement(MessagePluginActions, { scope: "session", role: "assistant", text: "回答" })
        )
      ))
    })

    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="更多插件动作"]')
    assert.ok(trigger)
    assert.equal(trigger.getAttribute("aria-expanded"), "false")
    await act(async () => trigger.click())

    assert.deepEqual(errors, [])
    assert.equal(trigger.getAttribute("aria-expanded"), "true")
    const group = document.querySelector('[data-slot="dropdown-menu-content"] [role="group"]')
    assert.ok(group)
    assert.equal(group.querySelector('[data-slot="dropdown-menu-label"]')?.textContent, "插件动作")
    assert.equal(group.querySelector('[role="menuitem"]')?.textContent, "菜单动作")
  } finally {
    await act(async () => menuRoot.unmount())
  }
})
