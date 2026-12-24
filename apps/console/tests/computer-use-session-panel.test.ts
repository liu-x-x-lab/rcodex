import assert from "node:assert/strict"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import react from "@vitejs/plugin-react"
import { act, createElement } from "react"
import { createServer } from "vite"
import type { ComputerUseApi } from "../src/lib/computer-use-api.ts"
import type {
  ComputerUseSession,
  ComputerUseTakeoverSession,
} from "../src/lib/computer-use-protocol.ts"
import type { ComputerUseStreamOptions } from "../src/lib/computer-use-stream.ts"
import type { ComputerUseStreamFactory } from "../src/hooks/use-computer-use-session.ts"
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
test(
  "模拟Console单条输入确认、接管竞态与重连",
  { timeout: 30_000 },
  async (context) => {
    const server = await createServer({
      root: fileURLToPath(new URL("../", import.meta.url)),
      configFile: false,
      cacheDir: fileURLToPath(
        new URL("../../../.local/console-computer-use-test", import.meta.url)
      ),
      plugins: [react()],
      resolve: {
        alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
      },
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    })
    GlobalRegistrator.register()
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
    let unmount = async () => {}
    context.after(async () => {
      await unmount()
      Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
      try {
        await GlobalRegistrator.unregister()
      } finally {
        await server.close()
      }
    })
    const [{ createRoot }, { ComputerUseSessionPanel }] = await Promise.all([
      import("react-dom/client"),
      server.ssrLoadModule("/src/components/computer-use-session-panel.tsx"),
    ])
    const container = document.body.appendChild(document.createElement("div"))
    const errors: unknown[] = [],
      commands: string[] = [],
      inputs: unknown[] = [],
      connections: ComputerUseStreamOptions[] = []
    const root = createRoot(container, {
      onUncaughtError: (error) => errors.push(error),
    })
    unmount = async () => {
      await act(async () => root.unmount())
    }
    let snapshot: ComputerUseSession = {
      sessionId: "session-1",
      gatewaySessionId: "gateway-session-1",
      status: "created",
      control: "none",
      sensitiveInput: false,
      expiresAt: new Date(Date.now() + 1800_000).toISOString(),
    }
    let options!: ComputerUseStreamOptions,
      closed = 0,
      ack = () => {}
    let takeoverGate: ReturnType<
      typeof deferred<ComputerUseTakeoverSession>
    > | null = null
    const streamFactory: ComputerUseStreamFactory = (callbacks) => {
      options = callbacks
      connections.push(callbacks)
      let pending = false,
        ended = false
      const clear = () => {
        pending = false
        if (!ended) callbacks.onInputPending(false)
      }
      ack = clear
      queueMicrotask(() => {
        if (!ended) callbacks.onConnection("connected")
      })
      return {
        setLease: (lease) => {
          if (!lease) clear()
        },
        setSensitive() {},
        isInputPending: () => pending,
        sendInput: (event) => {
          if (pending || ended) return false
          pending = true
          callbacks.onInputPending(true)
          inputs.push(event)
          return true
        },
        close: () => {
          closed++
          clear()
          ended = true
        },
      }
    }
    const response = async (name: string, next: ComputerUseSession) => {
      commands.push(name)
      snapshot = next
      return next
    }
    const granted = (leaseId: string): ComputerUseTakeoverSession => ({
      ...snapshot,
      status: "user_control",
      control: "user",
      sensitiveInput: true,
      lease: {
        leaseId,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      },
    })
    const api: ComputerUseApi = {
      capabilities: async () => ({ available: true }),
      create: async () => snapshot,
      getSession: async () => snapshot,
      start: () =>
        response("start", {
          ...snapshot,
          status: "agent_running",
          control: "agent",
        }),
      takeover: () => {
        commands.push("takeover")
        return takeoverGate?.promise ?? Promise.resolve(granted("lease-1"))
      },
      renew: async () => granted("lease-1").lease,
      release: () =>
        response("release", {
          ...snapshot,
          status: "agent_running",
          control: "agent",
          sensitiveInput: false,
        }),
      input: async () => {},
      stop: () =>
        response("stop", {
          ...snapshot,
          status: "stopped",
          control: "none",
          sensitiveInput: false,
        }),
    }
    let newTasks = 0
    const render = async (available = true) =>
      act(async () =>
        root.render(
          createElement(ComputerUseSessionPanel, {
            sessionId: "session-1",
            capabilities: { available },
            api,
            streamFactory,
            onNewTask: () => {
              newTasks++
            },
            startError: "任务未能启动，请重试开始任务",
          })
        )
      )
    const button = (text: string) =>
      Array.from(container.querySelectorAll("button")).find(
        (node) =>
          node.textContent === text || node.getAttribute("aria-label") === text
      )
    const click = async (text: string) => {
      const target = button(text)
      assert.ok(target, `缺少按钮 ${text}`)
      await act(async () => target.click())
    }
    await context.test("不可用时不渲染、不连接", async () => {
      await render(false)
      assert.equal(container.textContent, "")
      assert.equal(connections.length, 0)
    })
    await context.test(
      "准备、等待人工、接管；ACK前禁用提交与交还，停止仍可用",
      async () => {
        await render()
        assert.ok(container.textContent?.includes("任务未能启动，请重试开始任务"))
        await click("开始")
        assert.equal(
          container.textContent?.includes("任务未能启动，请重试开始任务"),
          false
        )
        await act(async () =>
          options.onState({
            type: "screen-state",
            sessionId: "session-1",
            seq: 1,
            state: "waiting_user",
            control: "none",
            reason: "登录",
          })
        )
        await click("开始接管")
        assert.ok(connections.length >= 2)
        const input = container.querySelector<HTMLInputElement>(
          'input[aria-label="一次性输入"]'
        )!
        assert.equal(input.type, "text")
        await click("隐藏内容")
        assert.equal(input.type, "password")
        await click("显示内容")
        assert.equal(input.type, "text")
        input.value = "test-only-code"
        await click("发送到页面")
        assert.equal(input.value, "")
        assert.equal(input.disabled, true)
        assert.equal(button("发送到页面")!.disabled, true)
        assert.equal(button("交还智能体")!.disabled, true)
        assert.equal(button("下一输入框")!.disabled, true)
        assert.equal(button("终止")!.disabled, false)
        assert.ok(container.textContent?.includes("正在执行操作，请稍候"))
        const count = commands.length
        await click("交还智能体")
        assert.equal(commands.length, count)
        assert.deepEqual(inputs.at(-1), {
          type: "type",
          text: "test-only-code",
        })
        await act(async () => ack())
        assert.equal(button("交还智能体")!.disabled, false)
        await click("发送回车")
        assert.equal(inputs.length, 2)
        await act(async () => ack())
        await click("交还智能体")
        assert.equal(container.querySelector("input"), null)
      }
    )
    await context.test(
      "流状态先到、接管HTTP后到仍绑定同一连接的租约",
      async () => {
        takeoverGate = deferred<ComputerUseTakeoverSession>()
        await click("暂停并接管")
        await act(async () =>
          options.onState({
            type: "screen-state",
            sessionId: "session-1",
            seq: 1,
            state: "user_control",
            control: "user",
          })
        )
        await act(async () => takeoverGate!.resolve(granted("lease-2")))
        assert.ok(button("交还智能体"))
        await click("交还智能体")
      }
    )
    await context.test(
      "旧连接ACK和状态回调不能影响新租约，迟到ACK不解锁新输入",
      async () => {
        const old = options
        takeoverGate = null
        await click("暂停并接管")
        await click("发送回车")
        await act(async () => {
          old.onInputPending(false)
          old.onState({
            type: "screen-state",
            sessionId: "session-1",
            seq: 99,
            state: "waiting_user",
            control: "none",
          })
        })
        assert.equal(button("交还智能体")!.disabled, true)
        assert.equal(button("开始接管"), undefined)
        await act(async () => ack())
        await click("交还智能体")
      }
    )
    await context.test(
      "重复点击只请求一次；断线先到，迟到授权不恢复输入",
      async () => {
        takeoverGate = deferred<ComputerUseTakeoverSession>()
        const before = commands.filter((name) => name === "takeover").length
        const target = button("暂停并接管")!
        await act(async () => {
          target.click()
          target.click()
        })
        assert.equal(
          commands.filter((name) => name === "takeover").length - before,
          1
        )
        await act(async () => options.onConnection("disconnected"))
        await act(async () => takeoverGate!.resolve(granted("lease-3")))
        assert.equal(button("交还智能体"), undefined)
        assert.equal(container.querySelector("input"), null)
      }
    )
    await context.test("重连只观看；输入未确认也可以立即停止", async () => {
      takeoverGate = null
      await click("重新连接")
      assert.equal(container.querySelector("input"), null)
      await click("暂停并接管")
      await click("发送回车")
      assert.equal(button("交还智能体")!.disabled, true)
      assert.equal(button("终止")!.disabled, false)
      await click("终止")
      assert.ok(container.textContent?.includes("确认终止？"))
      await click("取消")
      assert.equal(button("终止")!.disabled, false)
      await click("终止")
      await click("确认终止")
      assert.ok(closed > 0)
      assert.equal(container.querySelector("input"), null)
      await click("重新打开")
      assert.equal(newTasks, 1)
    })
    await context.test("user_control 收起隐藏时不释放租约，展开后仍可继续操作", async () => {
      snapshot = {
        sessionId: "session-3",
        gatewaySessionId: "gateway-session-1",
        status: "waiting_user",
        control: "none",
        sensitiveInput: false,
        expiresAt: new Date(Date.now() + 1800_000).toISOString(),
      }
      await act(async () =>
        root.render(
          createElement(ComputerUseSessionPanel, {
            sessionId: "session-3",
            capabilities: { available: true },
            visible: true,
            api,
            streamFactory,
          })
        )
      )
      await click("开始接管")
      assert.ok(button("交还智能体"))
      const beforeCommands = commands.slice()
      await act(async () =>
        root.render(
          createElement(ComputerUseSessionPanel, {
            sessionId: "session-3",
            capabilities: { available: true },
            visible: false,
            api,
            streamFactory,
          })
        )
      )
      assert.deepEqual(commands, beforeCommands)
      await act(async () =>
        root.render(
          createElement(ComputerUseSessionPanel, {
            sessionId: "session-3",
            capabilities: { available: true },
            visible: true,
            api,
            streamFactory,
          })
        )
      )
      assert.ok(button("交还智能体"))
      assert.ok(
        container.querySelector('input[aria-label="一次性输入"]')
      )
    })
    await context.test("failed 态收到 reason 时以 alert 展示可读失败原因", async () => {
      snapshot = {
        sessionId: "session-2",
        gatewaySessionId: "gateway-session-1",
        status: "agent_running",
        control: "agent",
        sensitiveInput: false,
        expiresAt: new Date(Date.now() + 1800_000).toISOString(),
      }
      await act(async () =>
        root.render(
          createElement(ComputerUseSessionPanel, {
            sessionId: "session-2",
            capabilities: { available: true },
            api,
            streamFactory,
          })
        )
      )
      await act(async () =>
        options.onState({
          type: "screen-state",
          sessionId: "session-2",
          seq: 2,
          state: "failed",
          control: "none",
          reason: "浏览器执行器连接异常",
        })
      )
      const alertNode = container.querySelector('[role="alert"]')
      assert.ok(alertNode)
      assert.equal(alertNode.textContent, "浏览器执行器连接异常")
      assert.ok(alertNode.className.includes("text-destructive"))
    })
    await context.test(
      "vncAvailable 开启时连接失败自动降级回 JPEG 画布，不阻塞控制栏",
      async () => {
        snapshot = {
          sessionId: "session-vnc-fallback",
          gatewaySessionId: "gateway-session-1",
          status: "agent_running",
          control: "agent",
          sensitiveInput: false,
          expiresAt: new Date(Date.now() + 1800_000).toISOString(),
        }
        await act(async () =>
          root.render(
            createElement(ComputerUseSessionPanel, {
              sessionId: "session-vnc-fallback",
              capabilities: { available: true, vncAvailable: true },
              api,
              streamFactory,
            })
          )
        )
        for (let i = 0; i < 20; i++) {
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 25))
          })
          if (container.querySelector("canvas")) break
        }
        assert.ok(container.querySelector("canvas"))
        assert.ok(button("暂停并接管"))
      }
    )
    assert.deepEqual(errors, [])
  }
)
