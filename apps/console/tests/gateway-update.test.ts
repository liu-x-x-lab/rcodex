import { platformApi } from "../src/lib/platform-api.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  applyRuntimeUpdateStatus,
  compareSemverTriplet,
  DEFAULT_RELEASE_NOTES_URL,
  gatewayUpdateDelay,
  GATEWAY_UPDATE_INTERVAL_MS,
  refreshGatewayUpdateState,
  updateReminder,
  deriveGatewayUpdatePresentation,
  getGatewayUpdateSnapshot,
  normalizeReleaseHighlights,
  resetGatewayUpdateState,
  safeUpgradeDocUrl,
  shouldPollGatewayUpdate,
} from "../src/lib/gateway-update-state.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")

test("safeUpgradeDocUrl 仅放行 http/https 协议并过滤异常链接", () => {
  assert.equal(
    safeUpgradeDocUrl("https://dl.rcodex.org/rcodex/deploy.html"),
    "https://dl.rcodex.org/rcodex/deploy.html"
  )
  assert.equal(safeUpgradeDocUrl("http://127.0.0.1:8787/rcodex/deploy.html"), "http://127.0.0.1:8787/rcodex/deploy.html")
  assert.equal(safeUpgradeDocUrl("javascript:alert(1)"), "")
  assert.equal(safeUpgradeDocUrl("data:text/html,hi"), "")
  assert.equal(safeUpgradeDocUrl(""), "")
})

test("normalizeReleaseHighlights 过滤空项并截断最多 5 条", () => {
  assert.deepEqual(normalizeReleaseHighlights(["  修复白屏  ", "", 123, "优化更新提示", "a", "b", "c", "d"]), [
    "修复白屏",
    "优化更新提示",
    "a",
    "b",
    "c",
  ])
})

test("deriveGatewayUpdatePresentation 正确合并 diagnostics 清单与 runtime 状态", () => {
  const withUpdate = deriveGatewayUpdatePresentation({
    diagnostics: {
      gatewayVersion: "2.0.1",
      gatewayUpdate: {
        latestVersion: "2.0.3",
        hasUpdate: true,
        upgradeDocUrl: "https://dl.rcodex.org/rcodex/deploy.html",
        releaseHighlights: ["修复 Console v2 白屏", "补全更新状态同步"],
      },
    },
    runtimeStatus: {
      phase: "idle",
      currentVersion: "2.0.1",
      supported: true,
    },
  })
  assert.equal(withUpdate.hasUpdateIndicator, true)
  assert.equal(withUpdate.action, "download")
  assert.equal(withUpdate.actionLabel, "下载更新")
  assert.equal(withUpdate.targetVersion, "2.0.3")
  assert.equal(withUpdate.statusText, "当前 v2.0.1，可升级至 v2.0.3")
  assert.deepEqual(withUpdate.releaseHighlights, ["修复 Console v2 白屏", "补全更新状态同步"])
  assert.equal(withUpdate.upgradeDocUrl, "https://dl.rcodex.org/rcodex/deploy.html")

  // 非全局 npm 部署且存在新版时，仍亮起更新提示但展示宿主升级指引且不提供下载按钮
  const unsupportedWithUpdate = deriveGatewayUpdatePresentation({
    diagnostics: {
      gatewayVersion: "2.0.1",
      gatewayUpdate: {
        latestVersion: "2.0.3",
        hasUpdate: true,
      },
    },
    runtimeStatus: {
      phase: "idle",
      currentVersion: "2.0.1",
      supported: false,
      unsupportedReason: "此 Gateway 不是通过全局 npm 安装，请在部署设备上更新。",
    },
  })
  assert.equal(unsupportedWithUpdate.hasUpdateIndicator, true)
  assert.equal(unsupportedWithUpdate.action, "none")
  assert.equal(unsupportedWithUpdate.statusText, "此 Gateway 不是通过全局 npm 安装，请在部署设备上更新。")

  // 已是最新版时，即使 supported === false 也不显示报错或更新指示器
  const unsupportedUpToDate = deriveGatewayUpdatePresentation({
    diagnostics: {
      gatewayVersion: "2.0.3",
      gatewayUpdate: {
        latestVersion: "2.0.3",
        hasUpdate: false,
      },
    },
    runtimeStatus: {
      phase: "idle",
      currentVersion: "2.0.3",
      supported: false,
    },
  })
  assert.equal(unsupportedUpToDate.hasUpdateIndicator, false)
  assert.equal(unsupportedUpToDate.isError, false)
  assert.equal(unsupportedUpToDate.statusText, "当前 v2.0.3 已是最新版本")

  // ready 状态（待重启）即使未拿到 diagnostics 也应亮起提示并提供重启按钮
  const readyState = deriveGatewayUpdatePresentation({
    diagnostics: null,
    runtimeStatus: {
      phase: "ready",
      currentVersion: "2.0.1",
      targetVersion: "2.0.3",
      installedVersion: "2.0.3",
      supported: true,
    },
  })
  assert.equal(readyState.hasUpdateIndicator, true)
  assert.equal(readyState.action, "restart")
  assert.equal(readyState.actionLabel, "重启升级")
  assert.equal(readyState.statusText, "v2.0.3 已下载就绪，点击重启即可生效。")

  // failed 且已完成安装时支持重试重启，否则重试下载
  const failedRetryRestart = deriveGatewayUpdatePresentation({
    runtimeStatus: {
      phase: "failed",
      currentVersion: "2.0.1",
      targetVersion: "2.0.3",
      installedVersion: "2.0.3",
      errorMessage: "无法重启 Gateway，请重试。",
      supported: true,
    },
  })
  assert.equal(failedRetryRestart.action, "restart")
  assert.equal(failedRetryRestart.actionLabel, "重试重启")
  assert.equal(failedRetryRestart.isError, true)
})

test("shouldPollGatewayUpdate 仅在 installing 与 restarting 阶段轮询", () => {
  assert.equal(shouldPollGatewayUpdate({ phase: "installing" }), true)
  assert.equal(shouldPollGatewayUpdate({ phase: "restarting" }), true)
  assert.equal(shouldPollGatewayUpdate({ phase: "ready" }), false)
  assert.equal(shouldPollGatewayUpdate({ phase: "idle" }), false)
  assert.equal(shouldPollGatewayUpdate({ phase: "failed" }), false)
})

test("applyRuntimeUpdateStatus 与 resetGatewayUpdateState 正确更新全局快照", () => {
  resetGatewayUpdateState()
  assert.equal(getGatewayUpdateSnapshot().loaded, false)
  applyRuntimeUpdateStatus({ phase: "ready", targetVersion: "2.0.3", installedVersion: "2.0.3" })
  assert.equal(getGatewayUpdateSnapshot().loaded, true)
  assert.equal(getGatewayUpdateSnapshot().runtimeStatus?.phase, "ready")
  resetGatewayUpdateState()
  assert.equal(getGatewayUpdateSnapshot().runtimeStatus, null)
  assert.equal(getGatewayUpdateSnapshot().loaded, false)
})

test("Console 一级与二级导航同步挂载更新小黄点且登录后轻量触发一次", () => {
  const appSource = fs.readFileSync(path.join(SRC_ROOT, "App.tsx"), "utf8")
  const shellSource = fs.readFileSync(path.join(SRC_ROOT, "components/app-shell.tsx"), "utf8")
  const systemViewSource = fs.readFileSync(path.join(SRC_ROOT, "views/system-view.tsx"), "utf8")
  const aboutPanelSource = fs.readFileSync(path.join(SRC_ROOT, "components/system-about-panel.tsx"), "utf8")

  assert.match(appSource, /refreshGatewayUpdateState\(\{\s*silent:\s*true\s*\}\)/)
  assert.match(appSource, /hasGatewayUpdate=\{gatewayUpdatePresentation\.hasUpdateIndicator\}/)
  assert.match(shellSource, /id:\s*"system"[\s\S]*dot:\s*Boolean\(hasGatewayUpdate\)/)
  assert.match(shellSource, /bg-warning/)
  assert.match(systemViewSource, /section === "about"[\s\S]*SystemAboutPanel/)
  assert.match(systemViewSource, /关于[\s\S]*hasGatewayUpdate[\s\S]*bg-warning/)
  assert.match(aboutPanelSource, /refreshGatewayUpdateState\(\{\s*silent:\s*false\s*\}\)/)
  assert.match(aboutPanelSource, /shouldPollGatewayUpdate/)
  assert.match(aboutPanelSource, /buildSanitizedEnvInfo/)
  assert.match(aboutPanelSource, /bg-white p-3/)
})

test("静默复检按发起时间节流一小时，切节点时丢弃旧响应", async (t) => {
  resetGatewayUpdateState()
  t.after(resetGatewayUpdateState)
  const now = 123456
  t.mock.method(Date, "now", () => now)
  const diagnostics = t.mock.method(platformApi, "getDiagnostics", async () => ({ gatewayVersion: "old" }))
  t.mock.method(platformApi, "getGatewayUpdateStatus", async () => ({ status: { phase: "ready" } }))
  assert.equal(gatewayUpdateDelay(), 0)
  const pending = [1, 2].map(() => refreshGatewayUpdateState({ silent: true }))
  assert.equal(diagnostics.mock.callCount(), 1)
  assert.equal(GATEWAY_UPDATE_INTERVAL_MS, 3600000)
  assert.equal(gatewayUpdateDelay(now + 3599999), 1)
  assert.equal(gatewayUpdateDelay(now + 3600000), 0)
  resetGatewayUpdateState()
  await Promise.all(pending)
  assert.equal(gatewayUpdateDelay(), 0)
  assert.equal(getGatewayUpdateSnapshot().diagnostics, null)
  assert.equal(getGatewayUpdateSnapshot().runtimeStatus, null)
})

test("侧栏仅在有更新时显示摘要，最多三条，按阶段切换入口", () => {
  assert.equal(updateReminder(deriveGatewayUpdatePresentation({})), null)
  const diagnostics = { gatewayUpdate: {
    hasUpdate: true, latestVersion: "2.3.0", releaseHighlights: ["一", "二", "三", "四"],
  } }
  const summary = (phase: string) => updateReminder(deriveGatewayUpdatePresentation({
    diagnostics, runtimeStatus: { phase },
  }))
  assert.deepEqual(summary("idle"), { title: "发现新版本 v2.3.0", link: "去更新", highlights: ["一", "二", "三"] })
  assert.equal(summary("ready")?.title, "v2.3.0 已就绪")
  assert.equal(summary("ready")?.link, "去重启")
  assert.equal(summary("installing")?.link, "查看进度")
  assert.equal(summary("restarting")?.link, "查看进度")
})

test("状态浮层双提示与关于页深链、可见态清理均已接入", () => {
  const read = (file: string) => fs.readFileSync(path.join(SRC_ROOT, file), "utf8")
  const popover = read("components/health-quota-popover.tsx")
  assert.match(popover, /tooltip=\{label\}\s+aria-label=\{label\}/)
  assert.match(popover, /top-0.*bg-sidebar[\s\S]*CircleArrowUpIcon[\s\S]*bg-warning.*bottom-1/)
  assert.match(popover, /href="#system\/about" onClick=\{\(\) => setOpen\(false\)\}/)
  assert.match(popover, /void refreshHealth\(\)\s+void refreshGatewayUpdateState/)
  const app = read("App.tsx")
  assert.ok(app.includes('"#system/about"'))
  assert.ok(app.includes('"#system/runtime"'))
  assert.match(app, /visibilityState !== "visible"[\s\S]*removeEventListener\("visibilitychange", schedule\)/)
  const system = read("views/system-view.tsx")
  assert.equal(system.split('"#system/runtime"').length, 3)
  assert.equal(system.split('"#system/about"').length, 4)
  assert.match(system, /const linked = \["runtime", "about"/)
  assert.match(system, /运行参数/)
  assert.ok(!system.includes("GatewayUpdateCard"))
})

test("compareSemverTriplet 与 up-to-date / ahead-of-manifest / manifestError 摘要保留语义", () => {
  assert.equal(compareSemverTriplet("v2.3.0-dev", "2.2.4"), 1)
  assert.equal(compareSemverTriplet("2.2.4", "v2.2.4"), 0)
  assert.equal(compareSemverTriplet("2.2.3", "2.2.4"), -1)
  assert.equal(compareSemverTriplet("dev", "2.2.4"), null)

  // 已是最新态不再清空 releaseHighlights / releaseNotesUrl / publishedAt / latestVersion
  const upToDate = deriveGatewayUpdatePresentation({
    diagnostics: {
      gatewayVersion: "2.2.4",
      gatewayUpdate: {
        latestVersion: "2.2.4",
        hasUpdate: false,
        releaseHighlights: ["模型分组快切", "图文首条消息"],
        releaseNotesUrl: "https://dl.rcodex.org/rcodex/releases/2.2.4.html",
        publishedAt: "2026-12-23T08:00:00Z",
      },
    },
    runtimeStatus: { phase: "idle", currentVersion: "2.2.4", supported: true },
  })
  assert.equal(upToDate.versionRelation, "up-to-date")
  assert.equal(upToDate.hasUpdateIndicator, false)
  assert.equal(upToDate.latestVersion, "2.2.4")
  assert.equal(upToDate.publishedAt, "2026-12-23T08:00:00Z")
  assert.equal(upToDate.releaseNotesUrl, "https://dl.rcodex.org/rcodex/releases/2.2.4.html")
  assert.deepEqual(upToDate.releaseHighlights, ["模型分组快切", "图文首条消息"])

  // 开发版高于线上时不误报红点，仍保留线上最新摘要
  const ahead = deriveGatewayUpdatePresentation({
    diagnostics: {
      gatewayVersion: "2.3.0-dev",
      gatewayUpdate: {
        latestVersion: "2.2.4",
        hasUpdate: true,
        releaseHighlights: ["线上修复"],
        releaseNotesUrl: "javascript:alert(1)",
        publishedAt: "2026-12-23",
      },
    },
    runtimeStatus: { phase: "idle", currentVersion: "2.3.0-dev", supported: true },
  })
  assert.equal(ahead.versionRelation, "ahead-of-manifest")
  assert.equal(ahead.hasUpdateIndicator, false)
  assert.equal(ahead.latestVersion, "2.2.4")
  assert.equal(ahead.releaseNotesUrl, DEFAULT_RELEASE_NOTES_URL)
  assert.deepEqual(ahead.releaseHighlights, ["线上修复"])

  // manifestError 时清空摘要但保留默认 Releases 兜底链接
  const offline = deriveGatewayUpdatePresentation({
    diagnostics: {
      gatewayVersion: "2.2.4",
      gatewayUpdate: {
        latestVersion: "2.2.4",
        hasUpdate: false,
        releaseHighlights: ["不应展示"],
        publishedAt: "2026-12-23",
        errorMessage: "ENOTFOUND dl.rcodex.org",
      },
    },
    runtimeStatus: { phase: "idle", currentVersion: "2.2.4", supported: true },
  })
  assert.equal(offline.versionRelation, "unknown")
  assert.equal(offline.isError, true)
  assert.deepEqual(offline.releaseHighlights, [])
  assert.equal(offline.publishedAt, "")
  assert.equal(offline.latestVersion, "")
  assert.equal(offline.releaseNotesUrl, DEFAULT_RELEASE_NOTES_URL)
})
