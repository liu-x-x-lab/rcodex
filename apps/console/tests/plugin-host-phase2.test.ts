import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { Select as BaseSelect } from "@base-ui/react/select"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import {
  createPluginHostBridge,
  PLUGIN_HOST_PROTOCOL,
  PLUGIN_UI_MAX_PAYLOAD_BYTES,
  RCODEX_PLUGIN_API_DTS,
  validatePluginCopyText,
  validatePluginDownloadInput,
} from "../src/lib/plugin-host-bridge.ts"
import { EN_EXACT_MESSAGES } from "../src/lib/i18n-en.ts"
import {
  extractActivePluginSlots,
  fitStatusBarPanels,
  hasPluginGrantedCapability,
  matchesMessageActionAppliesTo,
  matchesWhenExpression,
  normalizePanelLocation,
  normalizePolledTelemetryEvents,
  resolveAllowedPlacementsForPanel,
  resolvePanelIdFromSlotAction,
  resolvePanelPresentation,
  resolvePluginGrantedCapabilities,
  resolveTelemetryPollIntervalMs,
  serializeCapabilitiesSignature,
  TELEMETRY_POLL_ACTIVE_MS,
  TELEMETRY_POLL_IDLE_MS,
  touchLruSlotKeys,
} from "../src/lib/plugin-slot-helpers.ts"
import { resolveSafePluginLogoSrc } from "../src/lib/plugin-ui-overrides.ts"
import { parseBridgeErrorObject, PLUGIN_CAPABILITY_LABELS } from "../src/lib/plugins-helpers.ts"
import {
  buildHostThemeCss,
  collectConsoleThemeTokens,
  injectHostThemeIntoBundleHtml,
} from "../src/lib/plugin-theme-tokens.ts"
import type { PluginView } from "../src/lib/plugins-api.ts"

function createMockBus() {
  const listeners = new Set<(e: MessageEvent) => void>()
  const postedToIframe: unknown[] = []
  const iframeWin = {
    postMessage(payload: unknown) {
      postedToIframe.push(payload)
    },
  } as unknown as Window
  const rogueWin = {} as unknown as Window

  const bus: Pick<Window, "addEventListener" | "removeEventListener"> = {
    addEventListener(_type, handler) {
      listeners.add(handler as (e: MessageEvent) => void)
    },
    removeEventListener(_type, handler) {
      listeners.delete(handler as (e: MessageEvent) => void)
    },
  }

  const dispatchFrom = (source: Window, data: unknown) => {
    const evt = { source, data } as unknown as MessageEvent
    for (const listener of listeners) {
      listener(evt)
    }
  }

  return { bus, iframeWin, rogueWin, postedToIframe, dispatchFrom }
}

test("六个状态栏插件按实测宽度为唯一菜单留位，缩窄后可恢复", () => {
  const desktop = [105, 105, 105, 104]
  const mobile = [106]
  for (const [available, candidates, expected] of [
    [471, desktop, 4], [311, desktop, 2], [140, mobile, 1],
    [139.9, mobile, 0], [111, mobile, 0], [311, desktop, 2], [471, desktop, 4],
  ] as const) {
    assert.equal(fitStatusBarPanels(available, candidates, 6, 28, 6), expected)
  }
  assert.equal(fitStatusBarPanels(28, desktop, 6, 28, 6), 0)
  assert.equal(fitStatusBarPanels(471, mobile, 6, 28, 6), 1)
})

test("状态栏全部直露时无需菜单，最后一枚图标可比菜单更窄", () => {
  assert.equal(fitStatusBarPanels(0, [], 0, 28, 6), 0)
  assert.equal(fitStatusBarPanels(131, [105, 20], 2, 28, 6), 2)
  assert.equal(fitStatusBarPanels(130, [105, 20], 2, 28, 6), 0)
  assert.equal(fitStatusBarPanels(139, [105, 60], 2, 28, 6), 1)
})

test("createPluginHostBridge enforces contentWindow identity, 256-bit sessionNonce, local ui.* and RPC forwarding", async () => {
  const { bus, iframeWin, rogueWin, postedToIframe, dispatchFrom } = createMockBus()
  const notifications: Array<{ level: string; message: string }> = []
  const openedFiles: string[] = []
  const openedPanels: string[] = []
  const rpcCalls: string[] = []
  const deniedMethods: string[] = []
  let readyCount = 0

  const bridge = createPluginHostBridge({
    context: {
      pluginId: "acme.review",
      slotId: "review-drawer",
      theme: "dark",
      locale: "zh-CN",
      grantedCapabilities: ["workspace:read"],
      activeWorkspaceId: "/repo/demo",
    },
    getContentWindow: () => iframeWin,
    messageTarget: bus,
    handshakeTimeoutMs: 5_000,
    uiHandlers: {
      getContext: () => ({ theme: "dark", locale: "zh-CN", initialPayload: { draft: 1 } }),
      notify: (input) => {
        notifications.push(input)
      },
      confirm: async (input) => input.title.includes("继续"),
      openFile: (relPath) => {
        openedFiles.push(relPath)
      },
      openPanel: (panelId) => {
        openedPanels.push(panelId)
      },
      runCommand: () => {},
    },
    invokeRpc: async (method) => {
      rpcCalls.push(method)
      if (method === "workspace.writeFile") {
        throw { code: "PERMISSION_DENIED", message: "missing workspace:write" }
      }
      return { branch: "main", dirty: false, changed: [] }
    },
    onReady: () => {
      readyCount += 1
    },
    onPermissionDenied: (method) => {
      deniedMethods.push(method)
    },
  })

  assert.match(bridge.sessionNonce, /^[a-f0-9]{64}$/)

  // 非目标 iframe.contentWindow 的消息必须被严格忽略
  dispatchFrom(rogueWin, { protocol: PLUGIN_HOST_PROTOCOL, type: "bridge:hello" })
  assert.equal(bridge.isReady(), false)
  assert.equal(postedToIframe.length, 0)

  // 合法握手
  dispatchFrom(iframeWin, { protocol: PLUGIN_HOST_PROTOCOL, type: "bridge:hello", apiVersion: 1 })
  assert.equal(bridge.isReady(), true)
  assert.equal(readyCount, 1)
  assert.equal((postedToIframe[0] as Record<string, unknown>).type, "bridge:init")

  // 错误 nonce 与重复 reqId 丢弃
  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: "wrong-nonce",
    type: "bridge:req",
    reqId: "r-bad",
    method: "ui.notify",
    params: { level: "info", message: "blocked" },
  })
  assert.equal(notifications.length, 0)

  // 本地 ui.* 调用（ui.notify / ui.confirm / ui.openFile / ui.openPanel）不触发后端 RPC
  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge.sessionNonce,
    type: "bridge:req",
    reqId: "r-1",
    method: "ui.notify",
    params: { level: "success", message: "hello" },
  })
  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge.sessionNonce,
    type: "bridge:req",
    reqId: "r-2",
    method: "ui.confirm",
    params: { title: "确认继续吗？" },
  })
  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge.sessionNonce,
    type: "bridge:req",
    reqId: "r-3",
    method: "ui.openFile",
    params: { relPath: "src/index.ts" },
  })
  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge.sessionNonce,
    type: "bridge:req",
    reqId: "r-4",
    method: "ui.openPanel",
    params: { panelId: "summary" },
  })
  // 重复 r-1 被防重放丢弃
  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge.sessionNonce,
    type: "bridge:req",
    reqId: "r-1",
    method: "ui.notify",
    params: { level: "info", message: "replay" },
  })

  // 后端 RPC 与 PERMISSION_DENIED 回调
  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge.sessionNonce,
    type: "bridge:req",
    reqId: "r-5",
    method: "workspace.gitStatus",
  })
  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge.sessionNonce,
    type: "bridge:req",
    reqId: "r-6",
    method: "workspace.writeFile",
  })

  await new Promise((r) => setTimeout(r, 20))

  assert.equal(notifications.length, 1)
  assert.equal(notifications[0]?.message, "hello")
  assert.deepEqual(openedFiles, ["src/index.ts"])
  assert.deepEqual(openedPanels, ["summary"])
  assert.deepEqual(rpcCalls, ["workspace.gitStatus", "workspace.writeFile"])
  assert.deepEqual(deniedMethods, ["workspace.writeFile"])

  const resConfirm = postedToIframe.find((m) => (m as Record<string, unknown>).reqId === "r-2") as Record<
    string,
    unknown
  >
  assert.equal(resConfirm.data, true)

  const resDenied = postedToIframe.find((m) => (m as Record<string, unknown>).reqId === "r-6") as {
    ok: boolean
    error: { code: string }
  }
  assert.equal(resDenied.ok, false)
  assert.equal(resDenied.error.code, "PERMISSION_DENIED")

  bridge.destroy()
  assert.equal(bridge.isDestroyed(), true)
  assert.equal(bridge.isReady(), false)
})

test("createPluginHostBridge triggers handshake timeout when sandbox stays silent", async () => {
  const { bus, iframeWin } = createMockBus()
  let timedOut = false
  const bridge = createPluginHostBridge({
    context: {
      pluginId: "acme.slow",
      slotId: "slow-panel",
      theme: "light",
      locale: "en-US",
      grantedCapabilities: [],
    },
    getContentWindow: () => iframeWin,
    messageTarget: bus,
    handshakeTimeoutMs: 25,
    uiHandlers: {
      getContext: () => ({ theme: "light", locale: "en-US" }),
      notify: () => {},
      confirm: async () => false,
      openFile: () => {},
      openPanel: () => {},
      runCommand: () => {},
    },
    invokeRpc: async () => null,
    onHandshakeTimeout: () => {
      timedOut = true
    },
  })

  await new Promise((r) => setTimeout(r, 45))
  assert.equal(timedOut, true)
  bridge.destroy()
})

test("plugin-slot-helpers normalizes locations, maintains 3-slot drawer LRU, and filters active slots", () => {
  assert.equal(normalizePanelLocation(undefined), "workspace-drawer")
  assert.equal(normalizePanelLocation("modal"), "modal")
  assert.equal(normalizePanelLocation("sidebar-tool"), "page")
  assert.equal(normalizePanelLocation("page"), "page")

  let lru = touchLruSlotKeys([], "p1:a", 3)
  assert.deepEqual(lru.nextKeys, ["p1:a"])
  lru = touchLruSlotKeys(lru.nextKeys, "p2:b", 3)
  lru = touchLruSlotKeys(lru.nextKeys, "p3:c", 3)
  lru = touchLruSlotKeys(lru.nextKeys, "p1:a", 3)
  assert.deepEqual(lru.nextKeys, ["p2:b", "p3:c", "p1:a"])
  lru = touchLruSlotKeys(lru.nextKeys, "p4:d", 3)
  assert.deepEqual(lru.evictedKeys, ["p2:b"])
  assert.deepEqual(lru.nextKeys, ["p3:c", "p1:a", "p4:d"])

  assert.equal(
    matchesMessageActionAppliesTo(["assistant", "session"], {
      scope: "session",
      role: "assistant",
    }),
    true
  )
  assert.equal(
    matchesMessageActionAppliesTo(["assistant", "session"], {
      scope: "botgroup",
      role: "assistant",
    }),
    false
  )

  const makePlugin = (over: Partial<PluginView>): PluginView => ({
    id: "p1",
    name: "Plugin 1",
    source: "git",
    enabled: true,
    needsPermissionConfirm: false,
    missingRequiredSettings: [],
    settings: {},
    configuredSecrets: [],
    circuitOpen: false,
    ...over,
  })

  const extracted = extractActivePluginSlots(
    [
      makePlugin({
        id: "ok.plugin",
        capabilities: {
          panels: [
            { id: "drawer1", title: "D1", location: "workspace-drawer" },
            { id: "modal1", title: "M1", location: "modal" },
            { id: "page1", title: "P1", location: "page" },
          ],
          commands: [
            { id: "cmd1", title: "Session Cmd", when: "session" },
            { id: "cmd2", title: "Global Cmd", when: "always" },
          ],
          messageActions: [{ id: "act1", title: "Summarize" }],
        },
      }),
      makePlugin({
        id: "paused.plugin",
        circuitOpen: true,
        capabilities: { panels: [{ id: "bad", title: "Bad", location: "modal" }] },
      }),
    ],
    "botgroups"
  )

  assert.equal(extracted.drawerPanels.length, 1)
  assert.equal(extracted.modalPanels.length, 1)
  assert.equal(extracted.pagePanels.length, 1)
  assert.deepEqual(
    extracted.commands.map((c) => c.command.id),
    ["cmd2"]
  )
  assert.equal(extracted.messageActions.length, 1)
  assert.match(RCODEX_PLUGIN_API_DTS, /export interface RcodesPluginApiV1/)
})

test("resolvePanelIdFromSlotAction and matchesWhenExpression handle panel:<id> and workspace-open", () => {
  assert.equal(resolvePanelIdFromSlotAction({ handler: "panel:pulse" }), "pulse")
  assert.equal(resolvePanelIdFromSlotAction({ panelId: "explicit", handler: "panel:ignored" }), "explicit")
  assert.equal(resolvePanelIdFromSlotAction({ handler: "rpc.run" }), null)

  assert.equal(matchesWhenExpression("workspace-open", "sessions"), true)
  assert.equal(matchesWhenExpression("workspace-open", "botgroups"), true)
  assert.equal(matchesWhenExpression("workspace-open", "plugins"), false)
})

test("plugin-theme-tokens wraps defaults in @layer rcodex-host and injects before plugin <head> styles", () => {
  const tokens = collectConsoleThemeTokens("dark")
  tokens["--background"] = "#18181b"
  tokens["--primary"] = "#fafafa"

  const css = buildHostThemeCss("dark", tokens)
  assert.match(css, /color-scheme:\s*dark;/)
  assert.match(css, /--background:\s*#18181b;/)
  assert.match(css, /--rcodex-bg:\s*var\(--background\);/)
  assert.match(css, /@layer rcodex-host\s*\{[\s\S]*html,\s*body\s*\{/)

  const pluginStyle = "<style>body{background:#090014;color:#f5d0fe;}</style>"
  const rawHtml = `<!doctype html>\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'">\n<script data-rcodex-bridge="v1"></script>\n<html><head>${pluginStyle}</head><body>ok</body></html>`
  const injected = injectHostThemeIntoBundleHtml(rawHtml, "dark", tokens)
  assert.ok(injected.indexOf('http-equiv="Content-Security-Policy"') < injected.indexOf('id="rcodex-host-theme"'))
  assert.ok(injected.indexOf('data-rcodex-bridge="v1"') < injected.indexOf('id="rcodex-host-theme"'))
  assert.ok(injected.indexOf("<head>") < injected.indexOf('id="rcodex-host-theme"'))
  assert.ok(injected.indexOf('id="rcodex-host-theme"') < injected.indexOf(pluginStyle))
})

test("telemetry polling helpers, capability grant check, and session.usage.updated bridge forwarding", () => {
  assert.equal(PLUGIN_CAPABILITY_LABELS["telemetry:read"]?.label, "读取实时用量与配额遥测")
  assert.equal(PLUGIN_CAPABILITY_LABELS["telemetry:read"]?.highRisk, false)

  const makePlugin = (over: Partial<PluginView>): PluginView => ({
    id: "p1",
    name: "Plugin 1",
    source: "git",
    enabled: true,
    needsPermissionConfirm: false,
    missingRequiredSettings: [],
    settings: {},
    configuredSecrets: [],
    circuitOpen: false,
    ...over,
  })

  assert.equal(
    hasPluginGrantedCapability(
      makePlugin({ approvedCapabilities: ["telemetry:read"] }),
      "telemetry:read"
    ),
    true
  )
  assert.equal(
    hasPluginGrantedCapability(
      makePlugin({ approvedCapabilities: [], declaredCapabilities: ["telemetry:read"] }),
      "telemetry:read"
    ),
    false
  )
  assert.equal(
    hasPluginGrantedCapability(
      makePlugin({ declaredCapabilities: ["telemetry:read"] }),
      "telemetry:read"
    ),
    true
  )

  assert.equal(
    resolveTelemetryPollIntervalMs({
      hasActiveTelemetryPanels: false,
      isVisible: true,
      hasRunningSession: true,
    }),
    null
  )
  assert.equal(
    resolveTelemetryPollIntervalMs({
      hasActiveTelemetryPanels: true,
      isVisible: false,
      hasRunningSession: true,
    }),
    null
  )
  assert.equal(
    resolveTelemetryPollIntervalMs({
      hasActiveTelemetryPanels: true,
      isVisible: true,
      hasRunningSession: true,
    }),
    TELEMETRY_POLL_ACTIVE_MS
  )
  assert.equal(
    resolveTelemetryPollIntervalMs({
      hasActiveTelemetryPanels: true,
      isVisible: true,
      hasRunningSession: false,
    }),
    TELEMETRY_POLL_IDLE_MS
  )

  const polled = normalizePolledTelemetryEvents({
    nextCursor: "cur-2",
    hasRunningSessions: true,
    events: [
      {
        event: "session.usage.updated",
        payload: { sessionId: "s1", usage: { outputTokens: 1200, cachedInputTokens: 900 } },
      },
      { event: "rogue.unknown.event", payload: { ignored: true } },
    ],
  })
  assert.equal(polled.nextCursor, "cur-2")
  assert.equal(polled.hasRunningSessions, true)
  assert.equal(polled.events.length, 1)
  assert.equal(polled.events[0]?.event, "session.usage.updated")

  assert.match(RCODEX_PLUGIN_API_DTS, /telemetry:\s*\{/)
  assert.match(RCODEX_PLUGIN_API_DTS, /getLive\(/)
  assert.match(RCODEX_PLUGIN_API_DTS, /session\.usage\.updated/)

  const { bus, iframeWin, postedToIframe, dispatchFrom } = createMockBus()
  const bridge = createPluginHostBridge({
    context: {
      pluginId: "liuwei.token-pulse",
      slotId: "dashboard",
      theme: "dark",
      locale: "zh-CN",
      grantedCapabilities: ["telemetry:read"],
    },
    getContentWindow: () => iframeWin,
    messageTarget: bus,
    handshakeTimeoutMs: 5_000,
    uiHandlers: {
      getContext: () => ({ theme: "dark", locale: "zh-CN" }),
      notify() {},
      async confirm() {
        return true
      },
    },
    invokeRpc: async () => ({}),
    mapRpcError: () => "INTERNAL_ERROR",
  })

  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    type: "bridge:hello",
    apiVersion: 1,
  })
  bridge.pushEvent("session.usage.updated", { sessionId: "s1", tps: 42.5 })

  const pushed = postedToIframe.filter(
    (msg) =>
      typeof msg === "object" &&
      msg !== null &&
      (msg as { type?: string }).type === "bridge:event" &&
      (msg as { event?: string }).event === "session.usage.updated"
  )
  assert.equal(pushed.length, 1)
  bridge.destroy()
})

test("6 standard plugin placements, legacy fallback mapping, uiOverrides, and safe logo checks", () => {
  assert.equal(
    resolveSafePluginLogoSrc("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="),
    "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="
  )
  assert.equal(
    resolveSafePluginLogoSrc("/user-plugins/liuwei.token-pulse/assets/logo.svg"),
    "/user-plugins/liuwei.token-pulse/assets/logo.svg"
  )
  assert.equal(resolveSafePluginLogoSrc("https://evil.example.com/logo.svg"), null)
  assert.equal(resolveSafePluginLogoSrc("javascript:alert(1)"), null)

  const footerDefault = resolvePanelPresentation({
    id: "pulse",
    title: "Token Pulse",
    location: "workspace-drawer",
    placement: "sidebar.footer",
    openMode: "popover",
  })
  assert.equal(footerDefault.placement, "sidebar.footer")
  assert.equal(footerDefault.openMode, "popover")
  assert.equal(footerDefault.displayMode, "icon-only")

  const legacyModal = resolvePanelPresentation({
    id: "legacy",
    title: "Legacy",
    location: "modal",
  })
  assert.equal(legacyModal.placement, "workspace.header")
  assert.equal(legacyModal.openMode, "modal")
  assert.equal(legacyModal.displayMode, "icon-label")

  const restrictedAllowed = resolveAllowedPlacementsForPanel({
    id: "p",
    title: "P",
    location: "workspace-drawer",
    allowedPlacements: ["sidebar.footer", "status.bar", "invalid.slot"],
  })
  assert.deepEqual(restrictedAllowed, ["sidebar.footer", "status.bar"])

  const makePlugin = (over: Partial<PluginView>): PluginView => ({
    id: "liuwei.token-pulse",
    name: "Token Pulse",
    source: "git",
    enabled: true,
    needsPermissionConfirm: false,
    missingRequiredSettings: [],
    settings: {},
    configuredSecrets: [],
    circuitOpen: false,
    ...over,
  })

  const slots = extractActivePluginSlots([
    makePlugin({
      uiOverrides: {
        pulse: { placement: "status.bar", displayMode: "icon-only", openMode: "modal" },
        hiddenPanel: { placement: "hidden" },
        "action:summarize": { placement: "hidden" },
      },
      capabilities: {
        panels: [
          {
            id: "pulse",
            title: "Token Pulse",
            location: "workspace-drawer",
            placement: "sidebar.footer",
            logo: "data:image/png;base64,iVBORw0KGgo=",
          },
          {
            id: "helper",
            title: "Prompt Helper",
            location: "workspace-drawer",
            placement: "composer.toolbar",
          },
          {
            id: "hiddenPanel",
            title: "Command Only",
            location: "workspace-drawer",
          },
        ],
        messageActions: [
          { id: "summarize", title: "Summarize" },
          { id: "export", title: "Export", displayMode: "icon-only" },
        ],
      },
    }),
  ])

  assert.equal(slots.statusBarPanels.length, 1)
  assert.equal(slots.statusBarPanels[0]?.openMode, "modal")
  assert.equal(slots.statusBarPanels[0]?.displayMode, "icon-only")
  assert.equal(slots.statusBarPanels[0]?.logoSrc, "data:image/png;base64,iVBORw0KGgo=")
  assert.equal(slots.composerToolbarPanels.length, 1)
  assert.equal(slots.composerToolbarPanels[0]?.displayMode, "icon-only")
  assert.equal(slots.workspaceHeaderPanels.length, 0)
  // hidden 面板仍可通过 allPanels + 命令面板唤起
  assert.equal(slots.allPanels.length, 3)
  assert.equal(slots.messageActions.length, 1)
  assert.equal(slots.messageActions[0]?.action.id, "export")
  assert.equal(slots.messageActions[0]?.displayMode, "icon-only")

  // 权限指纹应忽略数组引用与顺序差异，仅在真实权限集合变化时变更
  assert.equal(
    serializeCapabilitiesSignature(["telemetry:read", "session:read"], ["telemetry:read", "session:read", "ui:notify"]),
    serializeCapabilitiesSignature(["session:read", "telemetry:read"], ["ui:notify", "session:read", "telemetry:read"])
  )
  assert.notEqual(
    serializeCapabilitiesSignature(["telemetry:read"], ["telemetry:read"]),
    serializeCapabilitiesSignature(["telemetry:read", "session:write"], ["telemetry:read", "session:write"])
  )
})

test("PluginMarketplacePanel Select 传入 items 映射以在首屏/切换/异步加载正确解析市场源标签", () => {
  const src = fs.readFileSync(
    path.join(import.meta.dirname, "../src/components/plugins/plugin-marketplace-panel.tsx"),
    "utf8"
  )
  assert.match(src, /const marketItems = React\.useMemo\(/)
  assert.match(src, /<Select[\s\S]*?value=\{marketFilter\}[\s\S]*?items=\{marketItems\}/)

  const items = [
    { value: "all", label: "全部市场源" },
    { value: "market-17", label: "本地市场" },
  ]
  const renderValue = (value: string) =>
    renderToStaticMarkup(
      React.createElement(
        BaseSelect.Root,
        { value, items },
        React.createElement(
          BaseSelect.Trigger,
          null,
          React.createElement(BaseSelect.Value, { placeholder: "全部市场源" })
        )
      )
    )

  assert.match(renderValue("all"), /全部市场源/)
  assert.match(renderValue("market-17"), /本地市场/)
})

test("插件在亮暗双态继承 Mac 字族和防假粗体设置，默认平台保持原样", () => {
  const macSans = '-apple-system, BlinkMacSystemFont, "PingFang SC", "PingFang TC", "PingFang HK", "Hiragino Sans GB", sans-serif'
  const stylesheet = fs.readFileSync(new URL("../src/index.css", import.meta.url), "utf8")
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8")
  const mac = stylesheet.split(':root[data-platform="mac"] {')[1].split("}")[0]
  const startup = html.split(':root[data-platform="mac"] #console-startup {')[1].split("}")[0]
  assert.ok(mac.includes(`--rc-font-sans: ${macSans};`))
  assert.ok(mac.includes("--rc-font-synthesis-weight: none;"))
  assert.ok(mac.includes("font-synthesis-weight: var(--rc-font-synthesis-weight);"))
  assert.ok(startup.includes(`font-family: ${macSans};`))
  assert.ok(startup.includes("font-synthesis-weight: none;"))
  assert.match(stylesheet, /:root\s*\{[^}]*--rc-font-sans: "Geist Variable",[^;]*"Microsoft YaHei"/)
  const original = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle")
  const values = new Map([
    ["--font-sans", macSans],
    ["--font-mono", 'ui-monospace, Menlo, "PingFang SC", monospace'],
    ["--rc-font-synthesis-weight", "none"],
  ])
  try {
    Object.defineProperty(globalThis, "getComputedStyle", {
      configurable: true, value: () => ({ getPropertyValue: (key: string) => values.get(key) ?? "" }),
    })
    for (const theme of ["light", "dark"] as const) {
      const tokens = collectConsoleThemeTokens(theme, { documentElement: {} } as Document)
      const css = buildHostThemeCss(theme, tokens)
      assert.ok(css.includes(`--font-sans: ${macSans};`))
      assert.match(css, /--font-mono: ui-monospace, Menlo, "PingFang SC"/)
      assert.match(css, /\n {2}font-synthesis-weight: none;/)
      assert.doesNotMatch(buildHostThemeCss(theme, {}), /font-synthesis-weight/)
    }
  } finally {
    if (original) Object.defineProperty(globalThis, "getComputedStyle", original)
    else Reflect.deleteProperty(globalThis, "getComputedStyle")
  }
})

import { decodePluginFrame, isTerminalUsageStatus, LIVE_OPTIONS, snapshotRunning, startTelemetrySync } from "../src/lib/plugin-telemetry-sync.ts"
import { clampDrawerWidth, drawerCapacity, MAX_DRAWER_ALIVE_IFRAMES, MAX_GLOBAL_ACTIVE_IFRAMES, toggleDrawerWidth } from "../src/lib/plugin-slot-helpers.ts"

test("遥测与插件帧保留扩展字段，拒绝无效会话", () => {
  const usage = { sessionId: "s", status: "running", currentTps: 41, peakTps: 57, avgTps: 32,
    usage: { output: 78 }, sourceType: "local", sourceLabel: "本机", extra: { foo: 1 } }
  assert.deepEqual(decodePluginFrame("session.usage.updated", "t", usage),
    { type: "session.usage.updated", timestamp: "t", payload: usage })
  for (const sessionId of [null, "", "  ", 42]) {
    assert.equal(decodePluginFrame("session.usage.updated", "t", { sessionId }), undefined)
  }
  const changed = { reason: "enabled", pluginId: "p", updatedAt: "t" }
  assert.deepEqual(decodePluginFrame("plugins.changed", "t", changed),
    { type: "plugins.changed", timestamp: "t", payload: changed })
  assert.equal(decodePluginFrame("unknown", "", {}), undefined)
})

test("可见首轮立即拉 50 条，正速率提频，终态刷新回退，隐藏或无授权不启动", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 })
  const calls: number[] = []
  const forwarded: unknown[] = []
  let refreshes = 0
  const opts = {
    visible: true, active: true, running: false,
    pull: async () => { calls.push(Date.now()); return false },
    forward: (payload: unknown) => forwarded.push(payload),
    refreshPlugins: () => { refreshes++ },
  }
  assert.deepEqual(LIVE_OPTIONS, { limit: 50 })
  assert.equal(startTelemetrySync({ ...opts, visible: false }), undefined)
  assert.equal(startTelemetrySync({ ...opts, active: false }), undefined)
  assert.equal(calls.length, 0)
  const sync = startTelemetrySync(opts)!
  t.after(() => sync.stop())
  const frame = (status: string) => decodePluginFrame("session.usage.updated", "", { sessionId: "s", currentTps: 9, status })!
  sync.receive(frame("running"))
  sync.receive(decodePluginFrame("plugins.changed", "", {})!)
  await Promise.resolve()
  assert.deepEqual(calls, [1000])
  assert.equal(refreshes, 1)
  assert.deepEqual(forwarded, [frame("running").payload])
  t.mock.timers.tick(2000)
  await Promise.resolve()
  assert.deepEqual(calls, [1000, 3000])
  sync.receive(frame("completed"))
  t.mock.timers.tick(499)
  assert.equal(calls.length, 2)
  t.mock.timers.tick(1)
  await Promise.resolve()
  assert.equal(calls.length, 3)
  t.mock.timers.tick(7999)
  assert.equal(calls.length, 3)
  t.mock.timers.tick(1)
  assert.equal(calls.length, 4)
  sync.stop()
  await Promise.resolve()
  t.mock.timers.tick(20000)
  assert.equal(calls.length, 4)
  for (const status of ["starting", "running"]) {
    assert.equal(isTerminalUsageStatus(status), false)
    assert.ok(snapshotRunning({ sessions: [{ status }] }))
  }
  assert.ok(snapshotRunning({ liveTps: 2 }))
  assert.equal(snapshotRunning({ sessions: [{ status: "completed" }], liveTps: 0 }), false)
})

test("会话、群、小助手事件共用单请求与 500ms 尾部刷新，卸载取消慢请求", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 })
  const signals: AbortSignal[] = []
  let finish!: (result: boolean) => void
  const sync = startTelemetrySync({
    visible: true, active: true, running: false,
    pull: signal => {
      signals.push(signal)
      return new Promise<boolean>(resolve => { finish = resolve })
    },
    forward() {}, refreshPlugins() {},
  })!
  const emit = () => {
    sync.receive({ type: "console-sessions-update", timestamp: "", payload: { revision: 1, sessions: [], events: [], requiresReconcile: false } })
    sync.receive({ type: "botgroup-update", timestamp: "", payload: {} })
    sync.receive({ type: "taskbot-update", timestamp: "", payload: {} })
  }
  emit()
  t.mock.timers.tick(1000)
  assert.equal(signals.length, 1)
  finish(false)
  await Promise.resolve()
  t.mock.timers.tick(0)
  assert.equal(signals.length, 2)
  finish(false)
  await Promise.resolve()
  emit()
  emit()
  t.mock.timers.tick(499)
  assert.equal(signals.length, 2)
  t.mock.timers.tick(1)
  assert.equal(signals.length, 3)
  sync.stop()
  assert.ok(signals[2]?.aborted)
  finish(false)
  await Promise.resolve()
  t.mock.timers.tick(10000)
  assert.equal(signals.length, 3)
})

test("抽屉切换宽度、视口钳制、LRU 与全局上限，沙箱仅允许脚本和表单", () => {
  assert.equal(MAX_DRAWER_ALIVE_IFRAMES, 3)
  assert.equal(MAX_GLOBAL_ACTIVE_IFRAMES, 4)
  assert.deepEqual(touchLruSlotKeys(["a", "b", "c"], "d").nextKeys, ["b", "c", "d"])
  assert.equal(drawerCapacity(false, true, false), 3)
  assert.equal(drawerCapacity(true, false, true), 2)
  assert.equal(toggleDrawerWidth(460, 1024), 620)
  assert.equal(toggleDrawerWidth(620, 1024), 460)
  assert.equal(clampDrawerWidth(300, 1024), 420)
  assert.equal(clampDrawerWidth(900, 1024), 680)
  assert.equal(clampDrawerWidth(620, 400), 368)
  const sandbox = fs.readFileSync(new URL("../src/components/plugins/plugin-panel-sandbox.tsx", import.meta.url), "utf8")
  assert.match(sandbox, /sandbox="allow-scripts allow-forms"/)
  assert.doesNotMatch(sandbox, /allow-same-origin|allow-top-navigation|allow-popups/)
})

test("Host Bridge ui.copyText 与 ui.downloadFile 校验 256KiB 上限、安全扩展名白名单与双语权限文案", async () => {
  const { bus, iframeWin, postedToIframe, dispatchFrom } = createMockBus()
  const copied: string[] = []
  const downloaded: Array<{ filename: string; content: string; mimeType: string }> = []

  const bridge = createPluginHostBridge({
    context: {
      pluginId: "rcodex.botgroup-cloner",
      slotId: "cloner",
      theme: "light",
      locale: "zh-CN",
      grantedCapabilities: ["botgroup:read", "botgroup:write", "ui:notify"],
    },
    getContentWindow: () => iframeWin,
    messageTarget: bus,
    handshakeTimeoutMs: 5_000,
    uiHandlers: {
      getContext: () => ({ theme: "light", locale: "zh-CN" }),
      notify: () => {},
      confirm: async () => true,
      copyText: (text) => {
        copied.push(text)
      },
      downloadFile: (input) => {
        downloaded.push(input)
      },
      openFile: () => {},
      openPanel: () => {},
      runCommand: () => {},
    },
    invokeRpc: async () => null,
  })

  dispatchFrom(iframeWin, { protocol: PLUGIN_HOST_PROTOCOL, type: "bridge:hello", apiVersion: 1 })

  // 1. 合法复制与合法下载
  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge.sessionNonce,
    type: "bridge:req",
    reqId: "c-1",
    method: "ui.copyText",
    params: { text: "{\"schemaVersion\":1}" },
  })
  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge.sessionNonce,
    type: "bridge:req",
    reqId: "d-1",
    method: "ui.downloadFile",
    params: { filename: "team-template.json", content: "{\"ok\":true}" },
  })
  // 2. 超 256KiB 拒绝
  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge.sessionNonce,
    type: "bridge:req",
    reqId: "c-big",
    method: "ui.copyText",
    params: { text: "A".repeat(PLUGIN_UI_MAX_PAYLOAD_BYTES + 1) },
  })
  // 3. 路径穿越与非法扩展名拒绝
  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge.sessionNonce,
    type: "bridge:req",
    reqId: "d-bad-ext",
    method: "ui.downloadFile",
    params: { filename: "evil.html", content: "<script>alert(1)</script>" },
  })
  dispatchFrom(iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge.sessionNonce,
    type: "bridge:req",
    reqId: "d-traversal",
    method: "ui.downloadFile",
    params: { filename: "../escape.json", content: "{}" },
  })

  await new Promise((r) => setTimeout(r, 20))

  assert.deepEqual(copied, ["{\"schemaVersion\":1}"])
  assert.equal(downloaded.length, 1)
  assert.equal(downloaded[0]?.filename, "team-template.json")
  assert.equal(downloaded[0]?.mimeType, "application/json")

  const resBig = postedToIframe.find((m) => (m as Record<string, unknown>).reqId === "c-big") as {
    ok: boolean
    error?: { code: string }
  }
  assert.equal(resBig.ok, false)
  assert.equal(resBig.error?.code, "PAYLOAD_TOO_LARGE")

  const resBadExt = postedToIframe.find((m) => (m as Record<string, unknown>).reqId === "d-bad-ext") as {
    ok: boolean
    error?: { code: string }
  }
  assert.equal(resBadExt.ok, false)
  assert.equal(resBadExt.error?.code, "INVALID_PARAMS")

  const resTraversal = postedToIframe.find((m) => (m as Record<string, unknown>).reqId === "d-traversal") as {
    ok: boolean
    error?: { code: string }
  }
  assert.equal(resTraversal.ok, false)
  assert.equal(resTraversal.error?.code, "INVALID_PARAMS")

  // 直接单元测试辅助函数（含 Windows 保留字符拦截）
  assert.equal(validatePluginCopyText({ text: "ok" }), "ok")
  assert.equal(validatePluginDownloadInput({ filename: "readme.md", content: "# Hi" }).mimeType, "text/markdown")
  assert.throws(() => validatePluginDownloadInput({ filename: "a.json", content: "{}", mimeType: "text/html" }))
  for (const badName of ["a:b.json", "a*b.json", "a?b.json", 'a"b.json', "a<b.json", "a>b.json", "a|b.json"]) {
    assert.throws(() => validatePluginDownloadInput({ filename: badName, content: "{}" }), `应拦截非法文件名 ${badName}`)
  }

  // SDK 声明与双语权限文案同步
  assert.match(RCODEX_PLUGIN_API_DTS, /exportTemplate\(/)
  assert.match(RCODEX_PLUGIN_API_DTS, /importTemplate\(/)
  assert.match(RCODEX_PLUGIN_API_DTS, /copyText\(/)
  assert.match(RCODEX_PLUGIN_API_DTS, /downloadFile\(/)
  const writeLabel = PLUGIN_CAPABILITY_LABELS["botgroup:write"].label
  assert.ok(EN_EXACT_MESSAGES[writeLabel], `英文词表缺少 botgroup:write 标签翻译: ${writeLabel}`)

  bridge.destroy()

  // 未授 ui:notify 能力时，ui.copyText 与 ui.downloadFile 必须被 PERMISSION_DENIED 拦截
  const bus2 = createMockBus()
  let deniedCopyCount = 0
  let deniedDownloadCount = 0
  const deniedMethods: string[] = []
  const restrictedBridge = createPluginHostBridge({
    context: {
      pluginId: "acme.no-ui-cap",
      slotId: "panel",
      theme: "light",
      locale: "zh-CN",
      grantedCapabilities: ["botgroup:read"],
    },
    getContentWindow: () => bus2.iframeWin,
    messageTarget: bus2.bus,
    handshakeTimeoutMs: 5_000,
    uiHandlers: {
      getContext: () => ({ theme: "light", locale: "zh-CN" }),
      notify: () => {},
      confirm: async () => true,
      copyText: () => {
        deniedCopyCount += 1
      },
      downloadFile: () => {
        deniedDownloadCount += 1
      },
      openFile: () => {},
      openPanel: () => {},
      runCommand: () => {},
    },
    invokeRpc: async () => null,
    onPermissionDenied: (method) => {
      deniedMethods.push(method)
    },
  })

  bus2.dispatchFrom(bus2.iframeWin, { protocol: PLUGIN_HOST_PROTOCOL, type: "bridge:hello", apiVersion: 1 })
  bus2.dispatchFrom(bus2.iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: restrictedBridge.sessionNonce,
    type: "bridge:req",
    reqId: "deny-copy",
    method: "ui.copyText",
    params: { text: "secret" },
  })
  bus2.dispatchFrom(bus2.iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: restrictedBridge.sessionNonce,
    type: "bridge:req",
    reqId: "deny-dl",
    method: "ui.downloadFile",
    params: { filename: "out.json", content: "{}" },
  })

  await new Promise((r) => setTimeout(r, 20))

  assert.equal(deniedCopyCount, 0)
  assert.equal(deniedDownloadCount, 0)
  assert.deepEqual(deniedMethods, ["ui.copyText", "ui.downloadFile"])
  const resDenyCopy = bus2.postedToIframe.find((m) => (m as Record<string, unknown>).reqId === "deny-copy") as {
    ok: boolean
    error?: { code: string }
  }
  const resDenyDl = bus2.postedToIframe.find((m) => (m as Record<string, unknown>).reqId === "deny-dl") as {
    ok: boolean
    error?: { code: string }
  }
  assert.equal(resDenyCopy.ok, false)
  assert.equal(resDenyCopy.error?.code, "PERMISSION_DENIED")
  assert.equal(resDenyDl.ok, false)
  assert.equal(resDenyDl.error?.code, "PERMISSION_DENIED")

  restrictedBridge.destroy()
})

test("resolvePluginGrantedCapabilities 兼容 Gateway capabilities.declaredCapabilities、parseBridgeErrorObject 透传桥接错误且主题仅在 useEffect 采样", async () => {
  // 1. 真实 Gateway 返回形状：仅在 capabilities.declaredCapabilities 携带权限，顶层无 approvedCapabilities / declaredCapabilities
  const gatewayShapePlugin = {
    capabilities: {
      declaredCapabilities: ["botgroup:read", "botgroup:write", "ui:notify"],
    },
  } as unknown as PluginView
  assert.deepEqual(resolvePluginGrantedCapabilities(gatewayShapePlugin), [
    "botgroup:read",
    "botgroup:write",
    "ui:notify",
  ])

  // 2. 优先级：approvedCapabilities > capabilities.declaredCapabilities > declaredCapabilities
  assert.deepEqual(
    resolvePluginGrantedCapabilities({
      approvedCapabilities: ["ui:notify"],
      declaredCapabilities: ["botgroup:read"],
      capabilities: { declaredCapabilities: ["botgroup:write"] },
    } as unknown as PluginView),
    ["ui:notify"]
  )
  assert.deepEqual(
    resolvePluginGrantedCapabilities({
      declaredCapabilities: ["botgroup:read"],
    } as unknown as PluginView),
    ["botgroup:read"]
  )
  assert.deepEqual(resolvePluginGrantedCapabilities({} as unknown as PluginView), [])

  // 3. parseBridgeErrorObject 透传合法桥接错误对象（PERMISSION_DENIED / INVALID_PARAMS / RATE_LIMITED）
  assert.deepEqual(
    parseBridgeErrorObject({ code: "PERMISSION_DENIED", message: 'ui.copyText requires capability "ui:notify"' }),
    { code: "PERMISSION_DENIED", message: 'ui.copyText requires capability "ui:notify"' }
  )
  assert.deepEqual(
    parseBridgeErrorObject({ code: "INVALID_PARAMS", message: "filename extension must be .json, .txt, or .md" }),
    { code: "INVALID_PARAMS", message: "filename extension must be .json, .txt, or .md" }
  )
  assert.deepEqual(
    parseBridgeErrorObject({ code: "RATE_LIMITED", message: "slow down", retryAfterMs: 3000 }),
    { code: "RATE_LIMITED", message: "slow down", retryAfterMs: 3000 }
  )
  assert.equal(parseBridgeErrorObject({ code: "UNKNOWN_CODE", message: "x" }), null)

  // 4. 配合真实 Gateway 视图形状通过 createPluginHostBridge + mapRpcError（走 parseBridgeErrorObject）验证 copyText 放行与越权准确透传
  const bus3 = createMockBus()
  const copied3: string[] = []
  const denied3: Array<{ method: string; message: string }> = []
  const bridge3 = createPluginHostBridge({
    context: {
      pluginId: "rcodex.botgroup-cloner",
      slotId: "cloner",
      theme: "light",
      locale: "zh-CN",
      grantedCapabilities: resolvePluginGrantedCapabilities(gatewayShapePlugin),
    },
    getContentWindow: () => bus3.iframeWin,
    messageTarget: bus3.bus,
    handshakeTimeoutMs: 5_000,
    uiHandlers: {
      getContext: () => ({ theme: "light", locale: "zh-CN" }),
      notify: () => {},
      confirm: async () => true,
      copyText: (text) => {
        copied3.push(text)
      },
      downloadFile: () => {},
      openFile: () => {},
      openPanel: () => {},
      runCommand: () => {},
    },
    invokeRpc: async () => null,
    mapRpcError: (err) => parseBridgeErrorObject(err) ?? { code: "INTERNAL_ERROR", message: "Plugin RPC error" },
    onPermissionDenied: (method, message) => {
      denied3.push({ method, message })
    },
  })
  bus3.dispatchFrom(bus3.iframeWin, { protocol: PLUGIN_HOST_PROTOCOL, type: "bridge:hello", apiVersion: 1 })
  bus3.dispatchFrom(bus3.iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge3.sessionNonce,
    type: "bridge:req",
    reqId: "ok-copy",
    method: "ui.copyText",
    params: { text: "hello-cloner" },
  })
  bus3.dispatchFrom(bus3.iframeWin, {
    protocol: PLUGIN_HOST_PROTOCOL,
    sessionNonce: bridge3.sessionNonce,
    type: "bridge:req",
    reqId: "bad-dl",
    method: "ui.downloadFile",
    params: { filename: "bad.exe", content: "x" },
  })
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(copied3, ["hello-cloner"])
  assert.equal(denied3.length, 0)
  const badDlRes = bus3.postedToIframe.find((m) => (m as Record<string, unknown>).reqId === "bad-dl") as {
    ok: boolean
    error?: { code: string; message: string }
  }
  assert.equal(badDlRes.ok, false)
  assert.equal(badDlRes.error?.code, "INVALID_PARAMS")
  assert.match(badDlRes.error?.message ?? "", /\.json, \.txt, or \.md/)
  bridge3.destroy()

  // 5. 静态校验 PluginPanelSandbox 不在 render 阶段 useMemo 采样主题 Token，而在 useEffect 中实时采样并推送 theme.changed
  const sandboxSrc = fs.readFileSync(
    new URL("../src/components/plugins/plugin-panel-sandbox.tsx", import.meta.url),
    "utf8"
  )
  assert.match(sandboxSrc, /resolvePluginGrantedCapabilities\(plugin\)/)
  assert.doesNotMatch(sandboxSrc, /useMemo\([\s\S]{0,120}collectConsoleThemeTokens/)
  assert.match(
    sandboxSrc,
    /useEffect\(\(\)\s*=>\s*\{\s*const freshTokens = collectConsoleThemeTokens\(theme\)[\s\S]*?pushEvent\("theme\.changed"/
  )
})
