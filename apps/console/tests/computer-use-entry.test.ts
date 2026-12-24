import assert from "node:assert/strict"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import react from "@vitejs/plugin-react"
import { act, createElement, useState } from "react"
import { createServer } from "vite"
import type {
  ComputerUseApi,
  CreateComputerUseRequest,
} from "../src/lib/computer-use-api.ts"
import type { ComputerUseSession } from "../src/lib/computer-use-protocol.ts"
import type { ConsoleRealtimeMessage, ConsoleRealtimeStatus } from "../src/lib/console-realtime.ts"
import type { ComputerUseStreamFactory } from "../src/hooks/use-computer-use-session.ts"
import type { useComputerUseCapabilities } from "../src/hooks/use-computer-use-capabilities.ts"
import type { useComputerUseLaunch } from "../src/hooks/use-computer-use-launch.ts"
import type { useComputerUseWorkspace } from "../src/hooks/use-computer-use-workspace.ts"

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
const snapshot: ComputerUseSession = {
  sessionId: "computer-one",
  gatewaySessionId: "gateway-one",
  status: "created",
  control: "none",
  sensitiveInput: false,
  expiresAt: new Date(Date.now() + 1800_000).toISOString(),
}
const catalog = [
  {
    provider: "cli",
    providerConfigId: "cli-config",
    providerType: "codex",
    label: "CLI",
    enabled: true,
    models: [{ id: "cli-model" }],
  },
  {
    provider: "disabled",
    providerConfigId: "disabled-config",
    providerType: "openai-compatible",
    label: "Disabled",
    enabled: false,
    models: [{ id: "disabled-model" }],
  },
  {
    provider: "model-runtime",
    providerConfigId: "api-config",
    providerType: "openai-compatible",
    label: "API",
    enabled: true,
    defaultModel: "model-2",
    models: [{ id: "model-1" }, { id: "model-2" }],
  },
]

test(
  "浏览器能力探测自愈、顶栏徽标、非阻塞侧栏与审批接管闭环",
  { timeout: 30_000 },
  async (context) => {
    const server = await createServer({
      root: fileURLToPath(new URL("../", import.meta.url)),
      configFile: false,
      cacheDir: fileURLToPath(
        new URL(
          "../../../.local/console-computer-use-entry-test",
          import.meta.url
        )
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
    const [
      { createRoot },
      { ComputerUseTriggerButton, ComputerUseSidePanel },
      { ComputerUseInlineCard },
      { ComputerUseCreateForm },
      capHooks,
      launchHooks,
      workspaceHooks,
    ] = await Promise.all([
      import("react-dom/client"),
      server.ssrLoadModule("/src/components/computer-use-session-entry.tsx"),
      server.ssrLoadModule("/src/components/computer-use-inline-card.tsx"),
      server.ssrLoadModule("/src/components/computer-use-create-form.tsx"),
      server.ssrLoadModule("/src/hooks/use-computer-use-capabilities.ts"),
      server.ssrLoadModule("/src/hooks/use-computer-use-launch.ts"),
      server.ssrLoadModule("/src/hooks/use-computer-use-workspace.ts"),
    ])
    const container = document.body.appendChild(document.createElement("div"))
    const errors: unknown[] = []
    const root = createRoot(container, {
      onUncaughtError: (error) => errors.push(error),
    })
    context.after(async () => {
      await act(async () => root.unmount())
      Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
      try {
        await GlobalRegistrator.unregister()
      } finally {
        await server.close()
      }
    })
    const calls: string[] = [],
      requests: CreateComputerUseRequest[] = [],
      signals: AbortSignal[] = []
    let createGate: ReturnType<typeof deferred<ComputerUseSession>> | null =
      null
    let startGate: ReturnType<typeof deferred<ComputerUseSession>> | null = null
    let createFails = false,
      startFails = false
    const api: ComputerUseApi = {
      capabilities: async () => {
        calls.push("capabilities")
        return { available: true }
      },
      create: async (input, signal) => {
        calls.push("create")
        requests.push(input)
        signals.push(signal!)
        if (createFails) throw new Error("private-host")
        return createGate?.promise ?? snapshot
      },
      start: async (id) => {
        calls.push(`start:${id}`)
        if (startFails) throw new Error("private-host")
        return (
          startGate?.promise ?? {
            ...snapshot,
            status: "agent_running",
            control: "agent",
          }
        )
      },
      getActive: async () => null,
      getSession: async () => {
        calls.push("get")
        return snapshot
      },
      takeover: async () => {
        throw new Error("unused")
      },
      renew: async () => {
        throw new Error("unused")
      },
      release: async () => snapshot,
      input: async () => {},
      stop: async () => snapshot,
    }

    await context.test(
      "能力探测显式关闭不轮询；瞬断进入 retrying 并随 WS 重连自愈",
      async () => {
        let capProbeCount = 0
        let availableNow = false
        let statusListener: ((s: ConsoleRealtimeStatus) => void) | null = null
        let capState!: ReturnType<typeof useComputerUseCapabilities>
        function CapHarness({
          capApi,
        }: {
          capApi: Pick<ComputerUseApi, "capabilities">
        }) {
          capState = capHooks.useComputerUseCapabilities({
            api: capApi,
            nodeEpoch: 1,
            retryDelaysMs: [20, 40],
            reconnectDebounceMs: 10,
            subscribeRealtimeStatus: (listener: (s: ConsoleRealtimeStatus) => void) => {
              statusListener = listener
              listener("reconnecting")
              return () => {
                statusListener = null
              }
            },
          })
          return createElement("output", null, capState.status)
        }

        await act(async () =>
          root.render(
            createElement(CapHarness, {
              capApi: {
                capabilities: async () => {
                  capProbeCount++
                  return { available: false }
                },
              },
            })
          )
        )
        assert.equal(capState.status, "disabled")
        assert.equal(capProbeCount, 1)
        await new Promise((r) => setTimeout(r, 60))
        assert.equal(capProbeCount, 1)

        capProbeCount = 0
        await act(async () =>
          root.render(
            createElement(CapHarness, {
              capApi: {
                capabilities: async () => {
                  capProbeCount++
                  if (!availableNow) throw new Error("network down")
                  return { available: true }
                },
              },
            })
          )
        )
        assert.equal(capState.status, "retrying")
        assert.equal(capProbeCount, 1)
        availableNow = true
        await act(async () => {
          statusListener?.("connected")
          await new Promise((r) => setTimeout(r, 40))
        })
        assert.equal(capState.status, "available")
        assert.equal(capState.available, true)
      }
    )

    await context.test(
      "顶栏入口仅在 available 时显示并按状态呈现徽标",
      async () => {
        await act(async () =>
          root.render(
            createElement(ComputerUseTriggerButton, {
              capabilityStatus: "disabled",
              open: false,
              onToggle: () => {},
            })
          )
        )
        assert.equal(container.textContent, "")

        await act(async () =>
          root.render(
            createElement(ComputerUseTriggerButton, {
              capabilityStatus: "available",
              open: false,
              status: "waiting_user",
              onToggle: () => {},
            })
          )
        )
        assert.ok(container.textContent?.includes("浏览器"))
        assert.ok(container.textContent?.includes("待接管"))

        await act(async () =>
          root.render(
            createElement(ComputerUseTriggerButton, {
              capabilityStatus: "available",
              open: false,
              status: "failed",
              unreadFailed: true,
              onToggle: () => {},
            })
          )
        )
        assert.ok(container.textContent?.includes("失败"))
      }
    )

    await context.test(
      "现代浏览器起始页：自动补全协议、智能体登录态切换/清空隔离、切对象重置",
      async () => {
        const setUrlInput = async (val: string) => {
          const input = container.querySelector<HTMLInputElement>("input")!
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value"
          )?.set
          await act(async () => {
            setter?.call(input, val)
            input.dispatchEvent(new Event("input", { bubbles: true }))
          })
        }
        const submit = async () =>
          act(async () => {
            container
              .querySelector("form")!
              .dispatchEvent(
                new Event("submit", { bubbles: true, cancelable: true })
              )
          })

        // 1) 普通会话（非智能体）完全不渲染登录态控件
        const submitted: unknown[] = []
        await act(async () =>
          root.render(
            createElement(ComputerUseCreateForm, {
              targetKey: "session:gw-1",
              pending: false,
              isTaskBot: false,
              onSubmit: (inVal: unknown) => submitted.push(inVal),
            })
          )
        )
        assert.ok(container.textContent?.includes("打开浏览器"))
        assert.ok(container.textContent?.includes("打开"))
        assert.equal(container.textContent?.includes("保留登录态"), false)
        assert.equal(container.textContent?.includes("无痕模式"), false)
        assert.equal(container.textContent?.includes("清空已保存登录态"), false)
        assert.equal(
          container.textContent?.includes("请先配置可用的浏览器任务模型"),
          false
        )

        // 空起始网址直接打开
        await submit()
        assert.deepEqual(submitted, [{ mode: "manual" }])

        // 非法协议（javascript:/file:）阻塞并给中文提示
        await setUrlInput("javascript:alert(1)")
        await submit()
        assert.equal(submitted.length, 1)
        assert.ok(
          container.textContent?.includes("请输入有效的网址，例如 github.com")
        )

        // 裸域名自动补全 https://
        await setUrlInput("github.com")
        assert.ok(container.textContent?.includes("前往"))
        assert.equal(
          container.textContent?.includes("请输入有效的网址，例如 github.com"),
          false
        )
        await submit()
        assert.deepEqual(submitted.at(-1), {
          mode: "manual",
          initialUrl: "https://github.com",
        })

        // 2) 智能体维度显示「保留登录态 / 无痕模式」与「清空已保存登录态」内联二次确认
        let clearCalls = 0
        const clearFailsBusy = false
        await act(async () =>
          root.render(
            createElement(ComputerUseCreateForm, {
              targetKey: "bot:bot-1",
              pending: false,
              isTaskBot: true,
              onSubmit: (inVal: unknown) => submitted.push(inVal),
              onClearBrowserState: async () => {
                clearCalls += 1
                if (clearFailsBusy) {
                  const err = Object.assign(new Error("busy"), {
                    status: 409,
                    code: "COMPUTER_USE_BUSY",
                  })
                  throw err
                }
              },
            })
          )
        )
        assert.ok(container.textContent?.includes("保留登录态"))
        assert.ok(container.textContent?.includes("无痕模式"))
        assert.ok(container.textContent?.includes("清空已保存登录态"))

        // 切至无痕模式后提交携带 incognito: true
        const incognitoBtn = Array.from(
          container.querySelectorAll('[role="radio"]')
        ).find((b) => b.textContent?.includes("无痕模式")) as HTMLButtonElement
        await act(async () => incognitoBtn.click())
        await setUrlInput("example.com/app")
        await submit()
        assert.deepEqual(submitted.at(-1), {
          mode: "manual",
          initialUrl: "https://example.com/app",
          incognito: true,
        })

        // 点击清空已保存登录态 -> 原地二次确认 -> 已清空
        const clearBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.includes("清空已保存登录态")
        )!
        await act(async () => clearBtn.click())
        assert.ok(container.textContent?.includes("清空登录态？"))
        const confirmClearBtn = Array.from(
          container.querySelectorAll("button")
        ).find((b) => b.textContent === "确认清空")!
        await act(async () => confirmClearBtn.click())
        assert.equal(clearCalls, 1)
        assert.ok(container.textContent?.includes("已清空登录态"))

        // pending 态禁用输入与按钮
        await act(async () =>
          root.render(
            createElement(ComputerUseCreateForm, {
              targetKey: "bot:bot-1",
              pending: true,
              isTaskBot: true,
              onSubmit: (inVal: unknown) => submitted.push(inVal),
            })
          )
        )
        assert.equal(container.querySelector("input")!.disabled, true)
        assert.equal(
          container.querySelector<HTMLButtonElement>('button[type="submit"]')!
            .disabled,
          true
        )
        assert.ok(container.textContent?.includes("启动中"))

        // 切至新对象重置网址与无痕选择
        await act(async () =>
          root.render(
            createElement(ComputerUseCreateForm, {
              targetKey: "bot:bot-2",
              pending: false,
              isTaskBot: true,
              onSubmit: (inVal: unknown) => submitted.push(inVal),
            })
          )
        )
        assert.equal(container.querySelector("input")!.value, "")
        assert.equal(
          Array.from(container.querySelectorAll('[role="radio"]'))
            .find((b) => b.textContent?.includes("保留登录态"))
            ?.getAttribute("aria-checked"),
          "true"
        )
      }
    )

    let current!: ReturnType<typeof useComputerUseLaunch>
    function Harness() {
      current = launchHooks.useComputerUseLaunch({
        gatewaySessionId: "gateway-one",
        api,
      })
      return createElement("output", null, current.sessionId ?? "")
    }
    const input = {
      prompt: " 打开网页 ",
      providerId: "api-config",
      model: "model-2",
    }
    await context.test(
      "双击只创建一次，创建返回后才启动，两阶段完成前保持锁定",
      async () => {
        calls.length = 0
        createGate = deferred()
        startGate = deferred()
        await act(async () => root.render(createElement(Harness)))
        await act(async () => {
          void current.launch(input)
          void current.launch(input)
        })
        assert.deepEqual(calls, ["create"])
        assert.equal(current.pending, true)
        assert.equal(current.isPending(), true)
        assert.deepEqual(requests.at(-1), {
          ...input,
          prompt: "打开网页",
          gatewaySessionId: "gateway-one",
          networkPolicy: { allowedHosts: [] },
          persistentBrowserSpaceId: null,
        })
        await act(async () => createGate!.resolve(snapshot))
        assert.deepEqual(calls, ["create", "start:computer-one"])
        assert.equal(current.pending, true)
        await act(async () =>
          startGate!.resolve({
            ...snapshot,
            status: "agent_running",
            control: "agent",
          })
        )
        assert.equal(current.pending, false)
        assert.equal(current.sessionId, "computer-one")
      }
    )
    await context.test(
      "启动失败保留任务 ID，可重试开始；错误不回显宿主信息",
      async () => {
        createGate = null
        startGate = null
        startFails = true
        await act(async () => current.reset())
        await act(async () => current.launch(input))
        assert.equal(current.sessionId, "computer-one")
        assert.equal(current.error, "任务未能启动，请重试开始任务")
        assert.equal(current.pending, false)
      }
    )
    await context.test("创建失败留在表单，允许重试，不发启动请求", async () => {
      startFails = false
      createFails = true
      calls.length = 0
      await act(async () => current.reset())
      await act(async () => current.launch(input))
      assert.equal(current.sessionId, "")
      assert.equal(current.error, "创建浏览器任务失败，请重试")
      assert.deepEqual(calls, ["create"])
      assert.equal(current.pending, false)
    })
    await context.test(
      "manual 模式无需 prompt/providerId/model 即可创建并启动，支持可选 initialUrl",
      async () => {
        createFails = false
        startFails = false
        createGate = null
        startGate = null
        calls.length = 0
        await act(async () => root.render(createElement(Harness)))
        await act(async () =>
          current.launch({
            mode: "manual",
            initialUrl: "example.com/start",
            incognito: true,
          })
        )
        assert.deepEqual(calls, ["create", "start:computer-one"])
        assert.deepEqual(requests.at(-1), {
          gatewaySessionId: "gateway-one",
          mode: "manual",
          initialUrl: "https://example.com/start",
          incognito: true,
          networkPolicy: { allowedHosts: [] },
          persistentBrowserSpaceId: null,
        })
        assert.equal(current.sessionId, "computer-one")
        assert.equal(current.error, "")

        // 非法 initialUrl 不触发创建请求并设置错误提示
        calls.length = 0
        await act(async () => current.reset())
        await act(async () =>
          current.launch({ mode: "manual", initialUrl: "javascript:alert(1)" })
        )
        assert.deepEqual(calls, [])
        assert.equal(current.error, "请输入有效的网址，例如 github.com")
      }
    )

    await context.test(
      "切会话或卸载会取消创建；迟到结果不启动 VM 任务",
      async () => {
        createFails = false
        createGate = deferred()
        calls.length = 0
        await act(async () => {
          void current.launch(input)
        })
        const signal = signals.at(-1)!
        await act(async () => root.render(null))
        assert.equal(signal.aborted, true)
        await act(async () => createGate!.resolve(snapshot))
        assert.deepEqual(calls, ["create"])
      }
    )

    await context.test(
      "侧栏收起时停流保活，审批同意先展开侧栏连接流再绑定租约，并响应 computer-use-updated",
      async () => {
        createFails = false
        startFails = false
        let streamConnected = false
        let msgListener: ((msg: ConsoleRealtimeMessage) => void) | null = null
        let currentStatus: ComputerUseSession = {
          ...snapshot,
          status: "waiting_user",
          control: "none",
          reason: "需要登录",
        }
        const entryApi: ComputerUseApi = {
          ...api,
          getActive: async () => currentStatus,
          getSession: async (id) => {
            calls.push(`get:${id}`)
            return currentStatus
          },
        }
        const streamFactory: ComputerUseStreamFactory = (callbacks) => {
          queueMicrotask(() => {
            streamConnected = true
            callbacks.onConnection("connected")
          })
          return {
            setLease() {},
            setSensitive() {},
            isInputPending: () => false,
            sendInput: () => true,
            close() {
              streamConnected = false
            },
          }
        }
        let wsCtrl!: ReturnType<typeof useComputerUseWorkspace>
        let setPanelOpen!: (v: boolean) => void
        function WorkspaceHarness() {
          const [open, setOpen] = useState(false)
          setPanelOpen = setOpen
          wsCtrl = workspaceHooks.useComputerUseWorkspace({
            active: true,
            open,
            onRequestOpen: () => setOpen(true),
            taskBotId: "bot-1",
            threadId: "thread-1",
            api: entryApi,
            subscribeMessages: (listener: (msg: ConsoleRealtimeMessage) => void) => {
              msgListener = listener
              return () => {
                msgListener = null
              }
            },
            resolveHumanApproval: async (
              gwSessionId: string,
              approvalId: string,
              computerSessionId: string
            ) => {
              assert.equal(gwSessionId, "gateway-one")
              assert.equal(approvalId, "ap-login")
              assert.equal(computerSessionId, "computer-one")
              assert.equal(streamConnected, true)
              currentStatus = {
                ...currentStatus,
                status: "user_control",
                control: "user",
                sensitiveInput: true,
              }
              return {
                ...currentStatus,
                lease: {
                  leaseId: "lease-approval-1",
                  expiresAt: new Date(Date.now() + 600_000).toISOString(),
                },
              }
            },
          })
          return createElement(
            "div",
            null,
            createElement(ComputerUseTriggerButton, {
              capabilityStatus: wsCtrl.capabilityStatus,
              open,
              status: wsCtrl.snapshot?.status,
              unreadFailed: wsCtrl.unreadFailed,
              onToggle: () => setOpen((v) => !v),
            }),
            createElement(ComputerUseSidePanel, {
              open,
              onOpenChange: setOpen,
              capabilityStatus: wsCtrl.capabilityStatus,
              capabilities: wsCtrl.capabilities,
              snapshot: wsCtrl.snapshot,
              launch: wsCtrl.launch,
              pendingApproval: wsCtrl.pendingApproval,
              catalog,
              catalogLoaded: true,
              api: entryApi,
              streamFactory,
              onSessionChange: wsCtrl.handlePanelSessionChange,
              onNewTask: wsCtrl.handleNewTask,
            })
          )
        }

        await act(async () => root.render(createElement(WorkspaceHarness)))
        assert.ok(container.textContent?.includes("待接管"))

        let pending!: Promise<void>
        await act(async () => {
          pending = wsCtrl.approveHumanInput("ap-login", "computer-one", "gateway-one")
        })
        for (let i = 0; i < 12; i++) {
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 25))
          })
          if (container.textContent?.includes("交还智能体")) break
        }
        await act(async () => {
          await pending
        })
        assert.ok(container.textContent?.includes("接管中"))
        assert.ok(container.textContent?.includes("交还智能体"))
        assert.ok(container.querySelector('input[aria-label="一次性输入"]'))

        // 收起侧栏时不释放 user_control 租约
        await act(async () => setPanelOpen(false))
        assert.ok(container.textContent?.includes("接管中"))

        // 接收 computer-use-updated 失败广播时标红未读失败
        await act(async () => {
          msgListener?.({
            type: "computer-use-updated",
            timestamp: new Date().toISOString(),
            payload: {
              gatewaySessionId: "gateway-one",
              taskBotId: "bot-1",
              threadId: "thread-1",
              snapshot: {
                ...currentStatus,
                status: "failed",
                control: "none",
                sensitiveInput: false,
                reason: "模型调用超时",
              },
            },
          })
        })
        assert.equal(wsCtrl.unreadFailed, true)
        assert.ok(container.textContent?.includes("失败"))

        // 切到活跃会话后验证一键全屏同实例复用与 Esc 规则
        currentStatus = {
          ...snapshot,
          status: "user_control",
          control: "user",
          sensitiveInput: true,
          incognito: true,
        }
        await act(async () => setPanelOpen(true))
        await act(async () => {
          msgListener?.({
            type: "computer-use-updated",
            timestamp: new Date().toISOString(),
            payload: {
              gatewaySessionId: "gateway-one",
              taskBotId: "bot-1",
              threadId: "thread-1",
              snapshot: currentStatus,
            },
          })
        })
        assert.ok(container.textContent?.includes("无痕"))
        const fsBtn = container.querySelector<HTMLButtonElement>(
          'button[aria-label="全屏操作"]'
        )!
        assert.ok(fsBtn)
        const connBeforeFullscreen = streamConnected
        await act(async () => fsBtn.click())
        assert.equal(streamConnected, connBeforeFullscreen)
        assert.ok(container.textContent?.includes("退出全屏"))
        assert.ok(container.querySelector(".fixed.inset-0.z-50"))

        // 全屏接管态下按 Esc 绝不误退全屏
        await act(async () => {
          window.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", cancelable: true })
          )
        })
        assert.ok(container.querySelector(".fixed.inset-0.z-50"))

        // 全屏接管态支持收起/展开悬浮安全输入胶囊
        const collapseInputBtn = container.querySelector<HTMLButtonElement>(
          'button[aria-label="收起输入条"]'
        )!
        await act(async () => collapseInputBtn.click())
        const expandInputBtn = Array.from(
          container.querySelectorAll("button")
        ).find((b) => b.textContent?.includes("安全输入"))!
        assert.ok(expandInputBtn)
        await act(async () => expandInputBtn.click())
        assert.ok(container.querySelector('input[aria-label="一次性输入"]'))

        // 点击退出全屏恢复侧栏
        const exitFsBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.includes("退出全屏")
        )!
        await act(async () => exitFsBtn.click())
        assert.equal(container.querySelector(".fixed.inset-0.z-50"), null)

        // 非操控态全屏按 Esc 退出全屏（先交还智能体退出 user_control）
        const releaseBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.includes("交还智能体")
        )!
        assert.ok(releaseBtn)
        await act(async () => releaseBtn.click())
        await act(async () =>
          container
            .querySelector<HTMLButtonElement>('button[aria-label="全屏操作"]')!
            .click()
        )
        assert.ok(container.querySelector(".fixed.inset-0.z-50"))
        await act(async () => {
          window.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", cancelable: true })
          )
        })
        assert.equal(container.querySelector(".fixed.inset-0.z-50"), null)

        await act(async () => root.render(null))
      }
    )

    await context.test(
      "Step 2 防打扰策略：宽屏首启自动展开、手动收起静音、新任务重置、窄屏防遮挡与分级唤醒",
      async () => {
        let msgListener: ((msg: ConsoleRealtimeMessage) => void) | null = null
        let wide = true
        let canAuto = true
        let panelOpen = false
        let currentSnap: ComputerUseSession = {
          sessionId: "auto-task-1",
          gatewaySessionId: "gateway-one",
          status: "agent_running",
          control: "agent",
          sensitiveInput: false,
          expiresAt: new Date(Date.now() + 1800_000).toISOString(),
        }
        const autoApi: ComputerUseApi = {
          ...api,
          getActive: async () => null,
          getSession: async () => currentSnap,
          takeover: async () => {
            currentSnap = {
              ...currentSnap,
              status: "user_control",
              control: "user",
              sensitiveInput: true,
            }
            return {
              ...currentSnap,
              lease: {
                leaseId: "lease-direct-1",
                expiresAt: new Date(Date.now() + 600_000).toISOString(),
              },
            }
          },
        }
        const streamFactory: ComputerUseStreamFactory = (callbacks) => {
          queueMicrotask(() => callbacks.onConnection("connected"))
          return {
            setLease() {},
            setSensitive() {},
            isInputPending: () => false,
            sendInput: () => true,
            close() {},
          }
        }
        let wsCtrl!: ReturnType<typeof useComputerUseWorkspace>
        function AutoExpandHarness() {
          const [open, setOpen] = useState(false)
          panelOpen = open
          wsCtrl = workspaceHooks.useComputerUseWorkspace({
            active: true,
            open,
            canAutoExpand: canAuto,
            onRequestOpen: () => setOpen(true),
            taskBotId: "bot-auto",
            threadId: "thread-auto",
            isWideViewport: () => wide,
            api: autoApi,
            subscribeMessages: (listener: (msg: ConsoleRealtimeMessage) => void) => {
              msgListener = listener
              return () => {
                msgListener = null
              }
            },
          })
          return createElement(
            "div",
            null,
            createElement(ComputerUseTriggerButton, {
              capabilityStatus: wsCtrl.capabilityStatus,
              open,
              status: wsCtrl.snapshot?.status,
              unreadFailed: wsCtrl.unreadFailed,
              onToggle: () => {
                if (open) {
                  wsCtrl.notifyUserCollapsed()
                  setOpen(false)
                } else {
                  setOpen(true)
                }
              },
            }),
            createElement(ComputerUseInlineCard, {
              capabilityStatus: wsCtrl.capabilityStatus,
              open,
              snapshot: wsCtrl.snapshot,
              onViewScreen: () => setOpen(true),
              onTakeoverAndOpen: wsCtrl.openAndTakeover,
            }),
            createElement(ComputerUseSidePanel, {
              open,
              onOpenChange: (next: boolean) => {
                if (!next) wsCtrl.notifyUserCollapsed()
                setOpen(next)
              },
              capabilityStatus: wsCtrl.capabilityStatus,
              capabilities: wsCtrl.capabilities,
              snapshot: wsCtrl.snapshot,
              launch: wsCtrl.launch,
              pendingDirectTakeover: wsCtrl.pendingDirectTakeover,
              catalog,
              catalogLoaded: true,
              api: autoApi,
              streamFactory,
              onSessionChange: wsCtrl.handlePanelSessionChange,
            })
          )
        }

        await act(async () => root.render(createElement(AutoExpandHarness)))
        assert.equal(panelOpen, false)

        // 1) 宽屏且无互斥抽屉时，首个活跃任务自动展开侧栏
        await act(async () => {
          msgListener?.({
            type: "computer-use-updated",
            timestamp: new Date().toISOString(),
            payload: {
              gatewaySessionId: "gateway-one",
              taskBotId: "bot-auto",
              threadId: "thread-auto",
              snapshot: currentSnap,
            },
          })
          await new Promise((r) => setTimeout(r, 40))
        })
        assert.equal(panelOpen, true)
        assert.ok(container.textContent?.includes("正在操作浏览器"))
        assert.ok(container.textContent?.includes("已打开"))

        // 2) 用户手动收起后进入静音期，即使收到 waiting_user 也不强弹，对话区显示「打开浏览器接管」
        await act(async () => {
          container
            .querySelector<HTMLButtonElement>('button[aria-label="收起浏览器"]')!
            .click()
        })
        assert.equal(panelOpen, false)
        currentSnap = {
          ...currentSnap,
          status: "waiting_user",
          control: "none",
          reason: "需要验证码",
        }
        await act(async () => {
          msgListener?.({
            type: "computer-use-updated",
            timestamp: new Date().toISOString(),
            payload: {
              gatewaySessionId: "gateway-one",
              taskBotId: "bot-auto",
              threadId: "thread-auto",
              snapshot: currentSnap,
            },
          })
        })
        assert.equal(panelOpen, false)
        assert.ok(container.textContent?.includes("需要人工处理 · 需要验证码"))
        assert.ok(container.textContent?.includes("打开浏览器接管"))

        // 3) 点击对话区「打开浏览器接管」一步展开并进入人工接管
        const takeoverBtn = Array.from(
          container.querySelectorAll("button")
        ).find((b) => b.textContent === "打开浏览器接管")!
        await act(async () => {
          takeoverBtn.click()
          await new Promise((r) => setTimeout(r, 60))
        })
        assert.equal(panelOpen, true)
        assert.ok(container.textContent?.includes("正在人工接管浏览器"))
        assert.ok(container.textContent?.includes("交还智能体"))

        // 4) 窄屏 (<1280px) 时全新 sessionId 严禁自动弹出，仅展示「查看画面」
        await act(async () => {
          container
            .querySelector<HTMLButtonElement>('button[aria-label="收起浏览器"]')!
            .click()
        })
        wide = false
        currentSnap = {
          ...currentSnap,
          sessionId: "auto-task-2",
          status: "agent_running",
          control: "agent",
          sensitiveInput: false,
          reason: undefined,
        }
        await act(async () => {
          msgListener?.({
            type: "computer-use-updated",
            timestamp: new Date().toISOString(),
            payload: {
              gatewaySessionId: "gateway-one",
              taskBotId: "bot-auto",
              threadId: "thread-auto",
              snapshot: currentSnap,
            },
          })
        })
        assert.equal(panelOpen, false)
        assert.ok(container.textContent?.includes("查看画面"))

        // 5) 切回宽屏并开启新任务 (auto-task-3)，静音重置后自动展开
        wide = true
        canAuto = true
        currentSnap = {
          ...currentSnap,
          sessionId: "auto-task-3",
          status: "starting",
          control: "none",
        }
        await act(async () => {
          msgListener?.({
            type: "computer-use-updated",
            timestamp: new Date().toISOString(),
            payload: {
              gatewaySessionId: "gateway-one",
              taskBotId: "bot-auto",
              threadId: "thread-auto",
              snapshot: currentSnap,
            },
          })
          await new Promise((r) => setTimeout(r, 40))
        })
        assert.equal(panelOpen, true)

        await act(async () => root.render(null))
      }
    )
    assert.deepEqual(errors, [])
  }
)
