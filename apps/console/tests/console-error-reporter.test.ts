import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  buildConsoleErrorReportPayload,
  CONSOLE_ERROR_DEDUP_WINDOW_MS,
  CONSOLE_ERROR_MAX_REPORTS_PER_LIFECYCLE,
  CONSOLE_ERROR_REPORT_DISABLE_KEY,
  extractSafeResource,
  extractSafeTopFrame,
  reportConsoleClientError,
  resetConsoleErrorReporterForTest,
  resolveSafeRoute,
} from "../src/lib/console-error-reporter.ts"
import { archiveConsoleSourcemaps } from "../../../scripts/archive_console_sourcemaps.mjs"
import { decodeConsoleErrorFrame, decodeFrameFromSourceMap } from "../../../scripts/decode_console_error.mjs"

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")

function encodeVlq(value: number): string {
  const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  let vlq = value < 0 ? ((-value) << 1) + 1 : value << 1
  let out = ""
  do {
    let digit = vlq & 31
    vlq >>>= 5
    if (vlq > 0) digit |= 32
    out += BASE64[digit]
  } while (vlq > 0)
  return out
}

function encodeSegment(fields: number[]): string {
  return fields.map(encodeVlq).join("")
}

test("脱敏错误指纹白名单、topFrame/resource 正则与路由枚举零泄露", () => {
  const err = new TypeError("Failed to fetch dynamically imported module: https://internal/g/sec/assets/view-a1B2c3_9.js?token=SECRET_TOKEN")
  err.stack = [
    "TypeError: sensitive message /Users/abner/secret",
    "    at Vf (https://internal/console/assets/index-a1b2C3d4.js?token=SECRET#hash:12:3456)",
    "    at /Users/abner/projects/src/app.ts:9:2",
  ].join("\n")

  const payload = buildConsoleErrorReportPayload(err, "composer", "BotGroupComposer", "botgroups")
  assert.deepEqual(Object.keys(payload).sort(), [
    "build",
    "code",
    "component",
    "count",
    "errorName",
    "resource",
    "route",
    "scope",
    "topFrame",
    "type",
  ])
  assert.equal(payload.scope, "composer")
  assert.equal(payload.type, "ModuleError")
  assert.equal(payload.errorName, "TypeError")
  assert.equal(payload.component, "BotGroupComposer")
  assert.equal(payload.resource, "/assets/view-a1B2c3_9.js")
  assert.equal(payload.topFrame, "assets/index-a1b2C3d4.js:12:3456")
  assert.equal(payload.route, "botgroups")
  assert.equal(payload.count, 1)
  assert.doesNotMatch(JSON.stringify(payload), /SECRET|sensitive|Users|abner|internal/)

  assert.equal(extractSafeTopFrame("at foo (http://x/src/main.ts:1:2)"), null)
  assert.equal(extractSafeTopFrame("at foo (http://x/assets/plain.js:1:2)"), null)
  assert.equal(extractSafeTopFrame("at foo (http://x/assets/app-12345678.js:42:9)"), "assets/app-12345678.js:42:9")
  assert.equal(extractSafeResource(new Error("boom secret")), null)
  assert.equal(resolveSafeRoute("session-12345"), "other")
  assert.equal(resolveSafeRoute("providers"), "providers")
  assert.equal(buildConsoleErrorReportPayload(new Error("x"), "unknown", "bad.name", "x").component, null)
  assert.equal(buildConsoleErrorReportPayload(new Error("x"), "unknown", "bad.name", "x").scope, "view")
})

test("未登录跳过、本地开关关闭、60 秒去重、生命周期 20 次上限与 keepalive 静默吞错", async () => {
  resetConsoleErrorReporterForTest()
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    return Promise.reject(new Error("network offline"))
  }) as typeof fetch

  const disabledStorage = { getItem: (k: string) => k === CONSOLE_ERROR_REPORT_DISABLE_KEY ? "off" : null }
  const enabledStorage = { getItem: () => null }

  // 1. 开关关闭不上报
  assert.equal(
    reportConsoleClientError(new Error("a"), "view", "CompA", {
      token: "tok",
      storage: disabledStorage,
      fetchImpl: mockFetch,
      now: 1000,
    }),
    false
  )
  // 2. 未登录不上报
  assert.equal(
    reportConsoleClientError(new Error("a"), "view", "CompA", {
      token: "",
      storage: enabledStorage,
      fetchImpl: mockFetch,
      now: 1000,
    }),
    false
  )
  assert.equal(calls.length, 0)

  // 3. 首次上报成功（keepalive + 吞掉 reject）
  const err = new Error("Minified React error #185")
  err.stack = "Error\n    at fn (http://127.0.0.1/assets/index-abcd1234.js:5:22)"
  assert.equal(
    reportConsoleClientError(err, "view", "CompA", {
      token: "tok-123",
      storage: enabledStorage,
      fetchImpl: mockFetch,
      endpoint: "/console-api/client-errors",
      route: "sessions",
      now: 10_000,
    }),
    true
  )
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.url, "/console-api/client-errors")
  assert.equal(calls[0]?.init?.keepalive, true)
  const sentBody = JSON.parse(String(calls[0]?.init?.body))
  assert.equal(sentBody.code, "R185")
  assert.equal(sentBody.route, "sessions")

  // 4. 60 秒内同指纹去重
  assert.equal(
    reportConsoleClientError(err, "view", "CompA", {
      token: "tok-123",
      storage: enabledStorage,
      fetchImpl: mockFetch,
      now: 10_000 + CONSOLE_ERROR_DEDUP_WINDOW_MS - 1,
    }),
    false
  )
  // 5. 超过 60 秒允许再次上报
  assert.equal(
    reportConsoleClientError(err, "view", "CompA", {
      token: "tok-123",
      storage: enabledStorage,
      fetchImpl: mockFetch,
      now: 10_000 + CONSOLE_ERROR_DEDUP_WINDOW_MS,
    }),
    true
  )
  assert.equal(calls.length, 2)

  // 6. 单页生命周期总上限 20 次
  for (let i = 0; i < 30; i += 1) {
    reportConsoleClientError(new Error(`err-${i}`), "item", `Comp_${i}`, {
      token: "tok-123",
      storage: enabledStorage,
      fetchImpl: mockFetch,
      now: 200_000 + i,
    })
  }
  assert.equal(calls.length, CONSOLE_ERROR_MAX_REPORTS_PER_LIFECYCLE)
  await Promise.resolve()
})

test("私有 Source Map 移出归档、LRU 保留 20 版与零依赖 VLQ 反解", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-smap-test-"))
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }))
  const distAssets = path.join(tmpDir, "dist", "assets")
  const archiveRoot = path.join(tmpDir, "archive")

  // 构造最小合法 Source Map v3：
  // line 1: genCol 0 -> source 0 ("src/App.tsx"), origLine 10 (0-idx 9), origCol 4 (0-idx 3), name 0 ("renderApp")
  // line 2: genCol 5 -> source 0, origLine 12 (+2), origCol 2 (-1), name 1 ("handleClick")
  const line1 = encodeSegment([0, 0, 9, 3, 0])
  const line2 = encodeSegment([5, 0, 2, -1, 1])
  const mapJson = {
    version: 3,
    sourceRoot: "",
    sources: ["src/App.tsx"],
    names: ["renderApp", "handleClick"],
    mappings: `${line1};${line2}`,
  }

  for (let i = 1; i <= 22; i += 1) {
    fs.mkdirSync(distAssets, { recursive: true })
    const mapFile = path.join(distAssets, "index-a1b2c3d4.js.map")
    fs.writeFileSync(mapFile, JSON.stringify(mapJson), "utf8")
    const result = archiveConsoleSourcemaps({
      distAssetsDir: distAssets,
      archiveRoot,
      buildId: `b${String(i).padStart(2, "0")}`,
      keep: 20,
      now: new Date(1_700_000_000_000 + i * 1000),
    })
    assert.deepEqual(result.movedFiles, ["index-a1b2c3d4.js.map"])
    assert.equal(fs.existsSync(mapFile), false, "归档后 dist 不得残留 .map 文件")
  }

  const remainingBuilds = fs.readdirSync(archiveRoot).sort()
  assert.equal(remainingBuilds.length, 20)
  assert.equal(remainingBuilds.includes("b01"), false)
  assert.equal(remainingBuilds.includes("b02"), false)
  assert.equal(remainingBuilds.includes("b22"), true)

  // VLQ 反解校验
  const direct = decodeFrameFromSourceMap(mapJson, 2, 6)
  assert.deepEqual(direct, {
    file: "src/App.tsx",
    line: 12,
    column: 3,
    name: "handleClick",
  })

  const decoded = decodeConsoleErrorFrame({
    buildId: "b22",
    frame: "assets/index-a1b2c3d4.js:1:1",
    archiveRoot,
  })
  assert.deepEqual(decoded.decoded, {
    file: "src/App.tsx",
    line: 10,
    column: 4,
    name: "renderApp",
  })

  // 路径穿越拒绝
  assert.throws(() => decodeConsoleErrorFrame({ buildId: "../b22", frame: "assets/index-a1b2c3d4.js:1:1", archiveRoot }))
  assert.throws(() => decodeConsoleErrorFrame({ buildId: "b22", frame: "assets/../evil.js:1:1", archiveRoot }))
})

test("vite.config 与打包/服务脚本包含 Source Map 默认关闭与 .map 阻断红线", () => {
  const viteConfig = fs.readFileSync(path.join(ROOT_DIR, "apps/console/vite.config.ts"), "utf8")
  assert.match(viteConfig, /RCODEX_CONSOLE_SOURCEMAP === "hidden" \? "hidden" : false/)

  const npmSh = fs.readFileSync(path.join(ROOT_DIR, "scripts/package_gateway_npm.sh"), "utf8")
  assert.match(npmSh, /dist\/console-v2.*\*\.map/)
  assert.match(npmSh, /\|map\|/)

  const npmPs1 = fs.readFileSync(path.join(ROOT_DIR, "scripts/package_gateway_npm.ps1"), "utf8")
  assert.match(npmPs1, /dist\\console-v2/)
  assert.match(npmPs1, /\*\.map/)
  assert.match(npmPs1, /\|map\|/)

  const svcSh = fs.readFileSync(path.join(ROOT_DIR, "scripts/gateway_service.sh"), "utf8")
  assert.match(svcSh, /dist\/console-v2.*\*\.map/)
})
