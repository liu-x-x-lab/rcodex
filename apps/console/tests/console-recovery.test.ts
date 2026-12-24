import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import {
  areResetKeysEqual,
  consoleBuildId,
  hasConsoleDraft,
  installPreloadRecovery,
  loadWithBackoff,
  markConsoleReady,
  recoverModule,
  recoverySummary,
  trackRetryAttempt,
} from "../src/lib/console-recovery.ts"

const failure = new TypeError("Failed to fetch dynamically imported module: https://internal/g/private/console/assets/page-a1b2C3_d.js?token=secret#private")

test("诊断仅包含分类与构建资源名", () => {
  const summary = recoverySummary(failure, "view")
  assert.equal(JSON.parse(summary).resource, "/assets/page-a1b2C3_d.js")
  assert.equal(JSON.parse(summary).errorName, "TypeError")
  assert.equal(JSON.parse(summary).code, null)
  assert.equal(JSON.parse(summary).component, null)
  assert.doesNotMatch(summary, /internal|private|secret|token/)
  assert.doesNotMatch(recoverySummary(new Error("secret"), "root"), /secret/)
})

test("诊断摘要提取受限 errorName、React/DOMException code 与顶层组件名", () => {
  const reactFailure = new Error("Minified React error #185; see https://react.dev/errors/185?token=secret")
  const reactSummary = JSON.parse(recoverySummary(reactFailure, "view", "BotGroupMentionComposerInput"))
  assert.equal(reactSummary.errorName, "Error")
  assert.equal(reactSummary.code, "R185")
  assert.equal(reactSummary.component, "BotGroupMentionComposerInput")
  assert.doesNotMatch(JSON.stringify(reactSummary), /react\.dev|secret|token/)

  const domFailure = new DOMException("private path /Users/abner/secret", "NotFoundError")
  const domSummary = JSON.parse(recoverySummary(domFailure, "root", "not-found"))
  assert.equal(domSummary.errorName, "DOMException")
  assert.equal(domSummary.code, "NotFoundError")
  assert.equal(domSummary.component, null)
  assert.doesNotMatch(JSON.stringify(domSummary), /private|Users|secret/)

  const customFailure = Object.assign(new Error("sensitive stack https://internal/private?q=token"), {
    name: "CustomApplicationError",
  })
  const customSummary = JSON.parse(recoverySummary(customFailure, "view", "Safe_Component"))
  assert.equal(customSummary.errorName, "Error")
  assert.equal(customSummary.code, null)
  assert.equal(customSummary.component, "Safe_Component")
  assert.doesNotMatch(JSON.stringify(customSummary), /sensitive|internal|private|token/)

  const invalidComponent = JSON.parse(recoverySummary(new RangeError("boom"), "view", "Bad.Component"))
  assert.equal(invalidComponent.errorName, "RangeError")
  assert.equal(invalidComponent.component, null)
})

test("inert 容器内的隐藏草稿不触发恢复页未保存提示", t => {
  const activeField = { value: "", closest: () => null }
  const inertField = { value: "hidden draft", closest: (selector: string) => selector === "[inert]" ? {} : null }
  const activeEditor = { textContent: "", closest: () => null }
  const inertEditor = { textContent: "hidden editor draft", closest: (selector: string) => selector === "[inert]" ? {} : null }
  const globals = {
    document: {
      querySelectorAll: (selector: string) => selector.startsWith("textarea")
        ? [activeField, inertField]
        : [activeEditor, inertEditor],
      querySelector: () => null,
    },
  }
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old)
      else Reflect.deleteProperty(globalThis, key)
    })
  }

  assert.equal(hasConsoleDraft(), false)
  activeField.value = "visible draft"
  assert.equal(hasConsoleDraft(), true)
})

test("草稿和存储故障阻止静默刷新，预加载与懒加载共用一次额度", t => {
  const target = new EventTarget()
  const values = new Map<string, string>()
  const field = { value: "draft" }
  const dataset: Record<string, string> = {}
  const globals = {
    window: target,
    document: {
      documentElement: { dataset },
      querySelectorAll: (selector: string) => selector.startsWith("textarea") ? [field] : [],
      querySelector: () => null,
    },
    sessionStorage: {
      getItem: (key: string) => values.get(key),
      setItem: (key: string, value: string) => values.set(key, value),
    },
  }
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  let reloads = 0
  const reload = () => { reloads++ }
  const dispose = installPreloadRecovery(reload)
  const preload = () => target.dispatchEvent(Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload: failure }))
  assert.equal(preload(), true)
  field.value = ""
  recoverModule(new Error("render"), reload)
  t.mock.method(globals.sessionStorage, "setItem", () => { throw new Error("blocked") }, { times: 1 })
  preload()
  assert.equal(reloads, 0)
  assert.equal(values.size, 0)
  preload()
  assert.equal(values.get("rcodex:console-reload:" + consoleBuildId), "1")
  let ready = false
  target.addEventListener("rcodex:console-ready", () => { ready = true })
  markConsoleReady()
  assert.ok(ready)
  assert.equal(dataset.rcodexConsoleReady, "true")
  recoverModule(failure, reload)
  preload()
  dispose()
  values.clear()
  preload()
  assert.equal(reloads, 1)
})

test("首屏在读取主题前识别 Mac，排除触控 iPad 和其他平台", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8")
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .find(match => match[1]?.includes("rcodexConsoleTheme"))?.[1]
  assert.ok(script)
  assert.ok(html.indexOf(script) < html.indexOf("<body>"))
  for (const [platform, hints, userAgent, maxTouchPoints, expected] of [
    ["MacIntel", undefined, "Macintosh", 0, "mac"],
    ["", "macOS", "Electron", 0, "mac"],
    ["MacIntel", "macOS", "Macintosh", 5, undefined],
    ["MacIntel", undefined, "iPhone", 0, undefined],
    ["Win32", "Windows", "Windows", 0, undefined],
    ["Linux x86_64", undefined, "Linux", 0, undefined],
    ["Linux armv8l", "Android", "Android", 5, undefined],
  ] as const) {
    const dataset: Record<string, string> = {}
    runInNewContext(script, {
      navigator: { platform, userAgentData: hints ? { platform: hints } : undefined, userAgent, maxTouchPoints },
      document: { documentElement: { dataset } },
      localStorage: { getItem() { throw new Error("浏览器已禁用存储") } },
    })
    assert.equal(dataset.platform, expected, userAgent)
  }
})

test("模块失败退避两次，Vite 预加载事件不会抢先刷新", async (t) => {
  const target = new EventTarget()
  const old = Object.getOwnPropertyDescriptor(globalThis, "window")
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: target,
  })
  t.after(() => {
    dispose()
    if (old) Object.defineProperty(globalThis, "window", old)
    else Reflect.deleteProperty(globalThis, "window")
  })
  const reloads = t.mock.fn()
  const dispose = installPreloadRecovery(reloads)
  t.mock.timers.enable({ apis: ["setTimeout"] })
  let attempts = 0
  const result = loadWithBackoff(async () => {
    if (++attempts === 3) return "ok"
    target.dispatchEvent(
      Object.assign(new Event("vite:preloadError"), { payload: failure })
    )
    throw failure
  })
  await Promise.resolve()
  for (const [ms, count] of [
    [400, 1],
    [1200, 2],
  ]) {
    t.mock.timers.tick(ms - 1)
    await Promise.resolve()
    assert.equal(attempts, count)
    t.mock.timers.tick(1)
    await Promise.resolve()
    await Promise.resolve()
  }
  assert.equal(await result, "ok")
  assert.equal(attempts, 3)
  assert.equal(reloads.mock.callCount(), 0)
})

test("持续模块失败仅调用三次，普通错误直接交给边界", async () => {
  let attempts = 0
  await assert.rejects(
    loadWithBackoff(async () => {
      attempts++
      throw failure
    }),
    failure
  )
  assert.equal(attempts, 3)
  await assert.rejects(
    loadWithBackoff(async () => {
      attempts++
      throw Error("render")
    }),
    /render/
  )
  assert.equal(attempts, 4)
})

test("启动错误与超时共享两次额度，挂载清零，草稿和存储失败不刷新", () => {
  const script = readFileSync(
    new URL("../index.html", import.meta.url),
    "utf8"
  ).match(/<script>([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script)
  const values = new Map<string, string>()
  function boot(blocked = false) {
    const timers = new Map<number, () => void>()
    const events: Record<string, () => void> = {}
    const title = { textContent: "" },
      button = { hidden: false },
      code = { textContent: "" }
    const card = {
      hidden: true,
      querySelector: (s: string) =>
        s === "strong" ? title : s === "button" ? button : code,
    }
    let draft = false,
      reloads = 0
    class HTMLScriptElement {
      type = "module"
    }
    runInNewContext(script, {
      HTMLScriptElement,
      document: {
        getElementById: () => card,
        querySelectorAll: () => [],
        querySelector: (s: string) =>
          s.startsWith("meta")
            ? { content: "abc" }
            : s.startsWith("[data") && draft,
        addEventListener() {},
      },
      window: {
        addEventListener: (name: string, fn: () => void) => {
          events[name] = fn
        },
        removeEventListener() {},
      },
      localStorage: { getItem: () => "en" },
      sessionStorage: {
        getItem: (k: string) => values.get(k) ?? null,
        setItem: (k: string, v: string) => {
          if (blocked) throw Error()
          values.set(k, v)
        },
        removeItem: (k: string) => values.delete(k),
      },
      setTimeout: (fn: () => void, ms: number) => {
        timers.set(ms, fn)
        return ms
      },
      clearTimeout: (ms: number) => timers.delete(ms),
      location: { reload: () => reloads++ },
    })
    return {
      timers,
      card,
      button,
      code,
      title,
      fail: () =>
        Reflect.apply(events.error, null, [
          { target: new HTMLScriptElement() },
        ]),
      ready: () => events["rcodex:console-ready"](),
      draft: () => {
        draft = true
      },
      reloads: () => reloads,
    }
  }
  const first = boot()
  first.fail()
  first.fail()
  assert.equal(values.get("rcodex:console-boot-retry:abc"), "1")
  assert.match(first.title.textContent, /Retrying/)
  first.timers.get(800)!()
  assert.equal(first.reloads(), 1)
  const second = boot()
  second.timers.get(8000)!()
  second.timers.get(2000)!()
  assert.equal(second.reloads(), 1)
  const last = boot()
  last.fail()
  assert.equal(last.timers.size, 0)
  assert.equal(last.button.hidden, false)
  assert.match(last.code.textContent, /abc · ModuleError · entry/)
  last.ready()
  assert.equal(values.size, 0)
  const late = boot()
  late.fail()
  late.ready()
  assert.equal(late.timers.size, 0)
  assert.equal(late.card.hidden, true)
  const denied = boot(true)
  denied.fail()
  assert.equal(denied.timers.size, 0)
  assert.equal(denied.card.hidden, false)
  const editing = boot()
  editing.fail()
  editing.draft()
  editing.timers.get(800)!()
  assert.equal(editing.reloads(), 0)
})

test("areResetKeysEqual 与 trackRetryAttempt 与扩展 scope 契约", () => {
  assert.equal(areResetKeysEqual(undefined, undefined), true)
  assert.equal(areResetKeysEqual([], []), true)
  assert.equal(areResetKeysEqual(["a", 1, NaN], ["a", 1, NaN]), true)
  assert.equal(areResetKeysEqual(["a", 1], ["a", 2]), false)
  assert.equal(areResetKeysEqual(["a"], ["a", "b"]), false)
  assert.equal(areResetKeysEqual([+0], [-0]), false)

  const first = trackRetryAttempt([], 1000)
  assert.deepEqual(first, { timestamps: [1000], repeatedFailure: false })
  const second = trackRetryAttempt(first.timestamps, 4000)
  assert.deepEqual(second, { timestamps: [1000, 4000], repeatedFailure: true })
  const afterWindow = trackRetryAttempt(first.timestamps, 7000)
  assert.deepEqual(afterWindow, { timestamps: [7000], repeatedFailure: false })

  for (const scope of ["root", "view", "chrome", "panel", "composer", "item"] as const) {
    const parsed = JSON.parse(recoverySummary(new Error("private-secret"), scope, "DemoCard"))
    assert.equal(parsed.scope, scope)
    assert.equal(parsed.component, "DemoCard")
    assert.doesNotMatch(JSON.stringify(parsed), /private-secret/)
  }
})

test("ConsoleErrorBoundary 局部隔离、零 DOM 包装、resetKeys 自动复位、草稿零泄露与连续重试提示", async (t) => {
  const { GlobalRegistrator } = await import("@happy-dom/global-registrator")
  const { default: react } = await import("@vitejs/plugin-react")
  const { createServer } = await import("vite")
  const { act, createElement } = await import("react")
  const { fileURLToPath } = await import("node:url")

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

  const copiedTexts: string[] = []
  const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard")
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        copiedTexts.push(text)
      },
    },
  })
  const origConsoleError = console.error
  console.error = () => {}

  const { createRoot } = await import("react-dom/client")
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  t.after(async () => {
    console.error = origConsoleError
    if (origClipboard) Object.defineProperty(navigator, "clipboard", origClipboard)
    else Reflect.deleteProperty(navigator, "clipboard")
    await act(() => root.unmount())
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })

  const { ConsoleErrorBoundary } = await server.ssrLoadModule(
    "/src/components/console-error-boundary.tsx"
  )

  function MaybeBoom({ boom, label }: { boom: boolean; label: string }) {
    if (boom) throw new Error("Boom secret-message-text")
    return createElement("span", { "data-testid": "healthy" }, label)
  }

  // 1. 正常态严格零额外 DOM wrapper
  await act(() => {
    root.render(
      createElement(
        ConsoleErrorBoundary,
        { scope: "item", variant: "compact", resetKeys: ["g1", 1] },
        createElement(MaybeBoom, { boom: false, label: "ok" })
      )
    )
  })
  assert.equal(container.innerHTML, '<span data-testid="healthy">ok</span>')

  // 2. chrome/silent 故障静默卸载，兄弟节点存活
  await act(() => {
    root.render(
      createElement(
        "div",
        null,
        createElement(
          ConsoleErrorBoundary,
          { scope: "chrome", variant: "silent", resetKeys: ["v1"] },
          createElement(MaybeBoom, { boom: true, label: "pet" })
        ),
        createElement("div", { "data-testid": "sibling" }, "alive")
      )
    )
  })
  assert.equal(container.querySelector('[data-testid="sibling"]')?.textContent, "alive")
  assert.equal(container.querySelector("[data-recovery-scope]"), null)

  // 3. chrome/compact & item/compact 局部故障隔离 + resetKeys 自动复位
  await act(() => {
    root.render(
      createElement(
        "div",
        null,
        createElement(
          ConsoleErrorBoundary,
          { scope: "chrome", variant: "compact", resetKeys: ["v1"] },
          createElement(MaybeBoom, { boom: true, label: "bar" })
        ),
        createElement(
          ConsoleErrorBoundary,
          { scope: "item", variant: "compact", resetKeys: ["g1", 1] },
          createElement(MaybeBoom, { boom: true, label: "row-1" })
        ),
        createElement("div", { "data-testid": "sibling-row" }, "row-2-ok")
      )
    )
  })
  assert.equal(container.querySelector('[data-testid="sibling-row"]')?.textContent, "row-2-ok")
  assert.match(container.querySelector('[data-recovery-scope="chrome"]')?.textContent ?? "", /状态条暂不可用/)
  assert.match(container.querySelector('[data-recovery-scope="item"]')?.textContent ?? "", /该消息渲染异常/)

  // 切换 resetKeys 自动恢复
  await act(() => {
    root.render(
      createElement(
        "div",
        null,
        createElement(
          ConsoleErrorBoundary,
          { scope: "chrome", variant: "compact", resetKeys: ["v2"] },
          createElement(MaybeBoom, { boom: false, label: "bar-ok" })
        ),
        createElement(
          ConsoleErrorBoundary,
          { scope: "item", variant: "compact", resetKeys: ["g1", 2] },
          createElement(MaybeBoom, { boom: false, label: "row-2" })
        )
      )
    )
  })
  assert.equal(container.querySelector('[data-recovery-scope="chrome"]'), null)
  assert.equal(container.querySelector('[data-recovery-scope="item"]'), null)
  assert.match(container.textContent ?? "", /bar-ok/)

  // 4. panel 关闭回调与主区域隔离
  let closed = false
  await act(() => {
    root.render(
      createElement(
        "div",
        null,
        createElement("div", { "data-testid": "main-chat" }, "chat-safe"),
        createElement(
          ConsoleErrorBoundary,
          {
            scope: "panel",
            variant: "panel",
            resetKeys: [true, "p1"],
            fallbackActionLabel: "关闭",
            onFallbackAction: () => { closed = true },
          },
          createElement(MaybeBoom, { boom: true, label: "drawer" })
        )
      )
    )
  })
  assert.equal(container.querySelector('[data-testid="main-chat"]')?.textContent, "chat-safe")
  const closeBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "关闭")
  assert.ok(closeBtn)
  await act(() => { closeBtn.click() })
  assert.equal(closed, true)

  // 5. composer 草稿复制兜底且零泄露进 recoverySummary
  copiedTexts.length = 0
  const secretDraft = "未发送的长文草稿-SENSITIVE-TOKEN-999"
  await act(() => {
    root.render(
      createElement(
        ConsoleErrorBoundary,
        {
          scope: "composer",
          variant: "inline",
          resetKeys: ["g-draft"],
          getDraftText: () => secretDraft,
        },
        createElement(MaybeBoom, { boom: true, label: "composer" })
      )
    )
  })
  const summaryPre = container.querySelector("pre")
  assert.ok(summaryPre)
  assert.doesNotMatch(summaryPre.textContent ?? "", /SENSITIVE-TOKEN-999|未发送的长文草稿/)
  const copyDraftBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "复制已输入草稿")
  assert.ok(copyDraftBtn)
  await act(async () => {
    copyDraftBtn.click()
    await Promise.resolve()
  })
  assert.deepEqual(copiedTexts, [secretDraft])

  // 6. view 级温和恢复与 5 秒内连续 2 次重试失败收敛提示
  let fallbackTriggered = false
  await act(() => {
    root.render(
      createElement(
        ConsoleErrorBoundary,
        {
          scope: "view",
          variant: "page",
          resetKeys: ["providers"],
          fallbackActionLabel: "返回会话",
          onFallbackAction: () => { fallbackTriggered = true },
        },
        createElement(MaybeBoom, { boom: true, label: "view" })
      )
    )
  })
  const backBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "返回会话")
  assert.ok(backBtn)
  await act(() => { backBtn.click() })
  assert.equal(fallbackTriggered, true)

  const retryBtn1 = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "重试当前页")
  assert.ok(retryBtn1)
  await act(() => { retryBtn1.click() })
  assert.doesNotMatch(container.textContent ?? "", /问题仍存在，可复制诊断信息或刷新页面。/)

  const retryBtn2 = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "重试当前页")
  assert.ok(retryBtn2)
  await act(() => { retryBtn2.click() })
  assert.match(container.textContent ?? "", /问题仍存在，可复制诊断信息或刷新页面。/)

  // 7. P1 回归：空输入框粘贴长文触发同帧渲染崩溃，「复制已输入草稿」仍出现且完整复制（零泄露进摘要）
  const { useCallback, useLayoutEffect, useRef, useState } = await import("react")
  copiedTexts.length = 0
  const pastedLongDraft = "同帧粘贴长文-PASTE-TOKEN-777"
  let triggerPasteCrash: ((text: string) => void) | null = null
  function PasteComposerHost() {
    const [draft, setDraft] = useState("")
    const draftRef = useRef(draft)
    useLayoutEffect(() => {
      draftRef.current = draft
    }, [draft])
    const getDraftText = useCallback(() => draftRef.current, [])
    triggerPasteCrash = setDraft
    return createElement(
      ConsoleErrorBoundary,
      { scope: "composer", variant: "inline", resetKeys: ["g-paste"], getDraftText },
      createElement(MaybeBoom, { boom: draft.length > 0, label: "empty" })
    )
  }
  await act(() => {
    root.render(createElement(PasteComposerHost))
  })
  assert.ok(triggerPasteCrash)
  await act(() => {
    triggerPasteCrash!(pastedLongDraft)
  })
  const pastePre = container.querySelector("pre")
  assert.ok(pastePre)
  assert.doesNotMatch(pastePre.textContent ?? "", /PASTE-TOKEN-777|同帧粘贴长文/)
  const pasteCopyBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "复制已输入草稿")
  assert.ok(pasteCopyBtn, "同帧崩溃后应显示复制已输入草稿按钮")
  await act(async () => {
    pasteCopyBtn.click()
    await Promise.resolve()
  })
  assert.deepEqual(copiedTexts, [pastedLongDraft])

  // 8. P2 回归：5 秒内重试 2 次成功恢复后，超过 5 秒再次首次崩溃不误报「问题仍存在」
  let fakeNow = 10_000
  const origDateNow = Date.now
  Date.now = () => fakeNow
  t.after(() => { Date.now = origDateNow })
  let shouldBoom = true
  function ToggleBoom() {
    if (shouldBoom) throw new Error("transient failure")
    return createElement("span", { "data-testid": "recovered" }, "recovered-ok")
  }
  await act(() => {
    root.render(
      createElement(
        ConsoleErrorBoundary,
        { scope: "view", variant: "page", resetKeys: ["same-view"] },
        createElement(ToggleBoom)
      )
    )
  })
  // 第 1 次重试仍失败
  fakeNow = 11_000
  const transientRetry1 = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "重试当前页")
  assert.ok(transientRetry1)
  await act(() => { transientRetry1.click() })
  assert.doesNotMatch(container.textContent ?? "", /问题仍存在，可复制诊断信息或刷新页面。/)
  // 第 2 次重试成功恢复（resetKeys 未变）
  shouldBoom = false
  fakeNow = 12_000
  const transientRetry2 = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "重试当前页")
  assert.ok(transientRetry2)
  await act(() => { transientRetry2.click() })
  assert.equal(container.querySelector('[data-testid="recovered"]')?.textContent, "recovered-ok")
  // 超过 5 秒后再次发生偶发首次崩溃（通过父组件重渲染触发）
  shouldBoom = true
  fakeNow = 18_000
  await act(() => {
    root.render(
      createElement(
        ConsoleErrorBoundary,
        { scope: "view", variant: "page", resetKeys: ["same-view"] },
        createElement(ToggleBoom)
      )
    )
  })
  assert.match(container.textContent ?? "", /页面加载未完成/)
  assert.doesNotMatch(container.textContent ?? "", /问题仍存在，可复制诊断信息或刷新页面。/)
})
