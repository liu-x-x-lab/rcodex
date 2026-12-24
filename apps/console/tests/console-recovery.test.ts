import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import {
  consoleBuildId,
  hasConsoleDraft,
  installPreloadRecovery,
  loadWithBackoff,
  markConsoleReady,
  recoverModule,
  recoverySummary,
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
