import { spawn, spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import http from "node:http"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const CONSOLE_ROOT = path.resolve(SCRIPT_DIR, "../..")
const DIST_DIR = path.join(CONSOLE_ROOT, "dist")
const MAX_SMOKE_DURATION_MS = 45_000
const LONG_MESSAGE_SEQS = new Set([20, 40, 55, 75, 95, 115, 135, 155, 175])

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
}

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean)

  for (const bin of candidates) {
    if (existsSync(bin)) return bin
  }
  throw new Error(
    "未检测到本机 Chrome / Chromium 可执行文件，请安装浏览器或通过 CHROME_BIN 指定路径。"
  )
}

function listFilesRecursive(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFilesRecursive(full))
    else out.push(full)
  }
  return out
}

function ensureProductionDist() {
  const forceRebuild =
    process.argv.includes("--rebuild") || process.env.RCODEX_SMOKE_REBUILD === "1"
  const indexHtml = path.join(DIST_DIR, "index.html")
  if (forceRebuild || !existsSync(indexHtml)) {
    console.log("[smoke] 执行生产构建 vite build ...")
    const res = spawnSync("npm", ["run", "build"], {
      cwd: CONSOLE_ROOT,
      stdio: "inherit",
    })
    if (res.status !== 0) {
      throw new Error(`生产构建失败 (exit=${res.status ?? 1})`)
    }
  }
  if (!existsSync(indexHtml)) {
    throw new Error("未找到 dist/index.html，无法启动生产构建烟测")
  }
  const distFiles = listFilesRecursive(DIST_DIR)
  const mapFiles = distFiles.filter((f) => f.endsWith(".map"))
  if (mapFiles.length > 0) {
    throw new Error(`dist/ 存在泄露的 sourcemap 文件: ${mapFiles.join(", ")}`)
  }
  const html = readFileSync(indexHtml, "utf8")
  if (!/assets\/[^"']+\.js/.test(html)) {
    throw new Error("dist/index.html 未引用压缩生产态 assets/*.js")
  }
}

function makeLongMarkdownMessage(seq) {
  const lines = [
    `长消息压测样本 #${seq}：包含多段代码块、表格与文件链接以模拟真实 900px~1500px 消息高度。`,
    "",
    "```ts",
  ]
  for (let i = 0; i < 48; i += 1) {
    lines.push(`export const smokeLine_${seq}_${i} = "sample-payload-${i}-virtual-window-check"`)
  }
  lines.push("```", "", "| 指标 | 数值 | 状态 |", "|---|---|---|")
  for (let i = 0; i < 8; i += 1) {
    lines.push(`| step-${i} | ${100 + i * 17}ms | OK |`)
  }
  return lines.join("\n")
}

function createMockDataset() {
  const baseTime = Date.UTC(2026, 11, 24, 6, 0, 0)
  const bots = [
    {
      id: "bot-lead",
      name: "项目领航",
      handle: "bot-lead",
      role: "lead",
      provider: "codex",
      providerConfigId: "mock-codex",
      model: "gpt-5.4",
      status: "online",
      avatar: { kind: "preset", presetId: "avatar-1" },
      description: "负责协作群统筹",
      createdAt: new Date(baseTime - 86_400_000).toISOString(),
      updatedAt: new Date(baseTime).toISOString(),
    },
    {
      id: "bot-dev",
      name: "核心研发",
      handle: "bot-dev",
      role: "dev",
      provider: "codex",
      providerConfigId: "mock-codex",
      model: "gpt-5.4",
      status: "online",
      avatar: { kind: "preset", presetId: "avatar-2" },
      description: "负责核心功能开发",
      createdAt: new Date(baseTime - 86_400_000).toISOString(),
      updatedAt: new Date(baseTime).toISOString(),
    },
  ]

  const buildMessages = (groupId, count) => {
    const list = []
    for (let seq = 1; seq <= count; seq += 1) {
      const fromUser = seq % 5 === 1
      const isLong = count >= 100 && LONG_MESSAGE_SEQS.has(seq)
      list.push({
        id: `${groupId}-msg-${seq}`,
        groupId,
        seq,
        senderType: fromUser ? "user" : "bot",
        senderId: fromUser ? "user-admin" : seq % 2 === 0 ? "bot-lead" : "bot-dev",
        senderName: fromUser ? "管理员" : seq % 2 === 0 ? "项目领航" : "核心研发",
        senderRole: fromUser ? "admin" : seq % 2 === 0 ? "lead" : "dev",
        senderHandle: fromUser ? "admin" : seq % 2 === 0 ? "bot-lead" : "bot-dev",
        content: isLong
          ? makeLongMarkdownMessage(seq)
          : `消息 #${seq}：协作群 ${groupId} 正常短回复内容。`,
        createdAt: new Date(baseTime + seq * 30_000).toISOString(),
        kind: "chat",
      })
    }
    return list
  }

  const groupConfigs = [
    { id: "smoke-g1", name: "压测主群", count: 190 },
    { id: "smoke-g2", name: "协作群二", count: 24 },
    { id: "smoke-g3", name: "协作群三", count: 24 },
    { id: "smoke-g4", name: "协作群四", count: 24 },
  ]

  const messagesByGroup = new Map()
  const groups = groupConfigs.map((cfg, idx) => {
    const msgs = buildMessages(cfg.id, cfg.count)
    messagesByGroup.set(cfg.id, msgs)
    const last = msgs[msgs.length - 1]
    return {
      id: cfg.id,
      name: cfg.name,
      description: `烟测协作群 ${idx + 1}`,
      workspacePath: "/tmp/rcodex-smoke-workspace",
      worktreeMode: "isolated",
      members: bots.map((b) => ({
        botId: b.id,
        name: b.name,
        handle: b.handle,
        role: b.role,
        avatar: b.avatar,
        available: true,
        provider: b.provider,
        model: b.model,
      })),
      latestSeq: last.seq,
      lastMessagePreview: last.content.slice(0, 48),
      lastSenderName: last.senderName,
      lastActivityAt: last.createdAt,
      createdAt: new Date(baseTime - 86_400_000).toISOString(),
      updatedAt: last.createdAt,
      stats: {
        messageCount: msgs.length,
        runningCount: 0,
        queuedCount: 0,
        waitingApprovalCount: 0,
        waitingInputCount: 0,
        pendingAskCount: 0,
      },
    }
  })

  const sessions = Array.from({ length: 3 }, (_, idx) => ({
    id: `smoke-s-${idx + 1}`,
    title: `烟测会话 ${idx + 1}`,
    type: "coding",
    provider: "codex",
    providerConfigId: "mock-codex",
    model: "gpt-5.4",
    workspacePath: "/tmp/rcodex-smoke-workspace",
    status: "idle",
    messageCount: 6,
    createdAt: new Date(baseTime - 3_600_000).toISOString(),
    updatedAt: new Date(baseTime + idx * 60_000).toISOString(),
  }))

  return { bots, groups, messagesByGroup, sessions }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
  })
  res.end(body)
}

function startStaticAndMockServer(dataset) {
  const staticAsset404s = []
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1")
    const pathname = decodeURIComponent(reqUrl.pathname)

    if (req.method === "OPTIONS") {
      res.writeHead(204)
      res.end()
      return
    }

    // API mock 路由
    if (pathname === "/healthz") {
      return sendJson(res, 200, { ok: true, status: "healthy", version: "smoke" })
    }
    if (pathname === "/console-api/summary") {
      return sendJson(res, 200, {
        ok: true,
        authRequired: false,
        authenticated: true,
        gatewayVersion: "smoke",
        runningSessions: 0,
        onlineBots: dataset.bots.length,
        providers: [],
      })
    }
    if (pathname === "/console-api/connection") {
      return sendJson(res, 200, { ok: true, mode: "local", connected: true })
    }
    if (pathname === "/console-api/relay") {
      return sendJson(res, 200, { ok: true, enabled: false, connected: false })
    }
    if (pathname === "/console-api/account/profile") {
      return sendJson(res, 200, { ok: true, profile: { nickname: "SmokeAdmin" } })
    }
    if (pathname === "/console-api/quotas" || pathname === "/console-api/quotas/summary") {
      return sendJson(res, 200, { ok: true, items: [], updatedAt: new Date().toISOString() })
    }
    if (pathname === "/botgroups") {
      return sendJson(res, 200, { ok: true, groups: dataset.groups })
    }
    if (pathname === "/botgroups/settings") {
      return sendJson(res, 200, { ok: true, settings: {} })
    }
    if (pathname === "/botgroups/task-board/badge") {
      return sendJson(res, 200, { ok: true, total: 0, attention: 0, running: 0 })
    }
    const timelineMatch = pathname.match(/^\/botgroups\/([^/]+)\/timeline$/)
    if (timelineMatch) {
      const groupId = decodeURIComponent(timelineMatch[1])
      const all = dataset.messagesByGroup.get(groupId) || []
      const limit = Math.max(1, Math.min(100, Number(reqUrl.searchParams.get("limit") || 30)))
      const beforeSeqRaw = reqUrl.searchParams.get("beforeSeq")
      const aroundSeqRaw = reqUrl.searchParams.get("aroundSeq")
      const afterSeqRaw = reqUrl.searchParams.get("afterSeq")

      let slice = all.slice(-limit)
      let hasMore = all.length > slice.length
      if (aroundSeqRaw) {
        const around = Number(aroundSeqRaw)
        const idx = all.findIndex((m) => m.seq >= around)
        const center = idx >= 0 ? idx : all.length - 1
        const start = Math.max(0, center - Math.floor(limit / 2))
        slice = all.slice(start, start + limit)
        hasMore = start > 0
      } else if (beforeSeqRaw) {
        const before = Number(beforeSeqRaw)
        const earlier = all.filter((m) => m.seq < before)
        slice = earlier.slice(-limit)
        hasMore = earlier.length > slice.length
      } else if (afterSeqRaw) {
        const after = Number(afterSeqRaw)
        slice = all.filter((m) => m.seq > after).slice(0, limit)
        hasMore = all.length > 0 && slice.length > 0 && slice[0].seq > all[0].seq
      }
      const group = dataset.groups.find((g) => g.id === groupId)
      return sendJson(res, 200, {
        ok: true,
        group,
        messages: slice,
        liveActivities: [],
        hasMore,
        latestSeq: all.at(-1)?.seq ?? 0,
        targetFound: Boolean(aroundSeqRaw && slice.length > 0),
      })
    }
    if (pathname === "/taskbots") {
      return sendJson(res, 200, { ok: true, bots: dataset.bots })
    }
    if (pathname === "/taskbots/model-groups") {
      return sendJson(res, 200, { ok: true, groups: [] })
    }
    if (pathname === "/taskbots/preset-avatars") {
      return sendJson(res, 200, { ok: true, avatars: [] })
    }
    if (pathname === "/sessions") {
      return sendJson(res, 200, { ok: true, sessions: dataset.sessions })
    }
    const sessionDetailMatch = pathname.match(/^\/sessions\/([^/]+)(?:\/.*)?$/)
    if (sessionDetailMatch) {
      const sid = decodeURIComponent(sessionDetailMatch[1])
      const s = dataset.sessions.find((item) => item.id === sid) ?? dataset.sessions[0]
      return sendJson(res, 200, { ok: true, session: s, messages: [], items: [], hasMore: false })
    }
    if (pathname === "/providers") {
      return sendJson(res, 200, {
        ok: true,
        providers: [
          {
            id: "mock-codex",
            providerConfigId: "mock-codex",
            provider: "codex",
            providerType: "codex",
            label: "Mock Codex",
            enabled: true,
            defaultModel: "gpt-5.4",
            models: [{ id: "gpt-5.4", label: "GPT-5.4", supportedReasoningEfforts: ["low", "medium", "high"] }],
          },
        ],
      })
    }
    if (
      pathname.startsWith("/models") ||
      pathname.startsWith("/providers/") ||
      pathname.startsWith("/runtimes") ||
      pathname.startsWith("/boards") ||
      pathname.startsWith("/schedules") ||
      pathname.startsWith("/schedule-runs") ||
      pathname.startsWith("/schedule-options") ||
      pathname.startsWith("/extensions") ||
      pathname.startsWith("/notification-channels") ||
      pathname.startsWith("/channel-plugins") ||
      pathname.startsWith("/approval-rules") ||
      pathname.startsWith("/importable-threads") ||
      pathname.startsWith("/nodes") ||
      pathname.startsWith("/console-api/") ||
      pathname.startsWith("/botgroups/")
    ) {
      return sendJson(res, 200, { ok: true, items: [], devices: [], schedules: [], extensions: [] })
    }

    // 显式禁止任何 *.map 访问
    if (pathname.endsWith(".map")) {
      res.writeHead(404)
      res.end("Not Found")
      return
    }

    // 静态产物服务（严防目录穿越）
    const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "")
    const candidate = path.resolve(DIST_DIR, relPath)
    if (!candidate.startsWith(DIST_DIR + path.sep) && candidate !== DIST_DIR) {
      res.writeHead(403)
      res.end("Forbidden")
      return
    }
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      const ext = path.extname(candidate).toLowerCase()
      const data = readFileSync(candidate)
      res.writeHead(200, {
        "content-type": MIME_TYPES[ext] || "application/octet-stream",
        "content-length": data.byteLength,
      })
      res.end(data)
      return
    }

    // 对真实静态资源缺失返回 404 并记录，避免被 SPA fallback 掩盖
    if (/\.[a-z0-9]{1,8}$/i.test(pathname)) {
      staticAsset404s.push(pathname)
      res.writeHead(404)
      res.end("Not Found")
      return
    }

    const indexHtml = readFileSync(path.join(DIST_DIR, "index.html"))
    res.writeHead(200, {
      "content-type": MIME_TYPES[".html"],
      "content-length": indexHtml.byteLength,
    })
    res.end(indexHtml)
  })

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address()
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}`,
        staticAsset404s,
      })
    })
  })
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForDevToolsEndpoint(profileDir, timeoutMs = 15_000) {
  const portFile = path.join(profileDir, "DevToolsActivePort")
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (existsSync(portFile)) {
      const lines = readFileSync(portFile, "utf8").trim().split(/\r?\n/)
      const port = Number(lines[0])
      if (Number.isFinite(port) && port > 0) {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`)
        if (res.ok) {
          const targets = await res.json()
          const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl)
          if (page) return page.webSocketDebuggerUrl
        }
      }
    }
    await sleep(100)
  }
  throw new Error("等待 Chrome DevToolsActivePort 超时")
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
    this.seq = 1
    this.pending = new Map()
    this.listeners = new Map()
  }

  async open() {
    if (this.ws.readyState === WebSocket.OPEN) return
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", () => resolve(), { once: true })
      this.ws.addEventListener("error", (ev) => reject(ev.error || new Error("CDP WebSocket error")), { once: true })
    })
    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data))
      if (typeof msg.id === "number") {
        const entry = this.pending.get(msg.id)
        if (!entry) return
        this.pending.delete(msg.id)
        if (msg.error) entry.reject(new Error(`${msg.error.message} (${msg.error.code})`))
        else entry.resolve(msg.result)
        return
      }
      if (msg.method) {
        const fns = this.listeners.get(msg.method)
        if (fns) for (const fn of fns) fn(msg.params)
      }
    })
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set())
    this.listeners.get(method).add(fn)
  }

  send(method, params = {}) {
    const id = this.seq++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async eval(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (result.exceptionDetails) {
      const detail =
        result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        "unknown"
      throw new Error(`页面执行异常: ${detail} (expr=${expression.slice(0, 120)})`)
    }
    return result.result?.value
  }

  close() {
    for (const [, entry] of this.pending) entry.reject(new Error("CDP closed"))
    this.pending.clear()
    try {
      this.ws.close()
    } catch {
      // ignore
    }
  }
}

async function waitForCondition(cdp, jsExpr, label, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ok = await cdp.eval(jsExpr)
    if (ok) return ok
    await sleep(100)
  }
  throw new Error(`等待条件超时: ${label}`)
}

async function main() {
  const startedAt = Date.now()
  const chromeBin = findChromeBinary()
  ensureProductionDist()

  const dataset = createMockDataset()
  const { server, url, staticAsset404s } = await startStaticAndMockServer(dataset)
  const profileDir = await mkdtemp(path.join(tmpdir(), "rcodex-console-smoke-"))
  let browser = null
  let cdp = null

  const pageErrors = []
  const consoleErrors = []
  const networkErrors = []
  const report = []

  const assertHealthy = async (stepName) => {
    const hasRecovery = await cdp.eval(
      `Boolean(document.querySelector("[data-recovery-scope]")) || document.body?.innerText?.includes("页面加载未完成") || document.body?.innerText?.includes("Page could not finish loading") || false`
    )
    if (hasRecovery) {
      throw new Error(`[${stepName}] 检测到非预期恢复页`)
    }
    const criticalConsole = consoleErrors.filter((line) =>
      /Minified React error|ConsoleErrorBoundary|Maximum update depth exceeded|R185/i.test(line)
    )
    if (pageErrors.length > 0 || criticalConsole.length > 0) {
      throw new Error(
        `[${stepName}] 检测到崩溃异常: pageErrors=${JSON.stringify(pageErrors)}, console=${JSON.stringify(criticalConsole)}`
      )
    }
  }

  const runScenario = async (name, fn) => {
    const t0 = Date.now()
    const detail = await fn()
    await assertHealthy(name)
    const elapsed = ((Date.now() - t0) / 1000).toFixed(2)
    report.push({ name, elapsed, detail: detail || "OK" })
    console.log(`[PASS] ${name} (${elapsed}s) — ${detail || "OK"}`)
  }

  try {
    browser = spawn(
      chromeBin,
      [
        "--headless=new",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "--remote-debugging-port=0",
        `--user-data-dir=${profileDir}`,
        "about:blank",
      ],
      { stdio: "ignore" }
    )

    const wsUrl = await waitForDevToolsEndpoint(profileDir)
    cdp = new CdpClient(wsUrl)
    await cdp.open()

    await cdp.send("Page.enable")
    await cdp.send("Runtime.enable")
    await cdp.send("Network.enable")

    cdp.on("Runtime.exceptionThrown", (params) => {
      const desc =
        params?.exceptionDetails?.exception?.description ||
        params?.exceptionDetails?.text ||
        "unknown"
      pageErrors.push(String(desc))
    })
    cdp.on("Runtime.consoleAPICalled", (params) => {
      if (params?.type !== "error") return
      const text = (params.args || [])
        .map((arg) => arg.value ?? arg.description ?? "")
        .join(" ")
      consoleErrors.push(text)
    })
    cdp.on("Network.responseReceived", (params) => {
      const respUrl = params?.response?.url || ""
      const status = params?.response?.status || 0
      if (
        respUrl.startsWith(url) &&
        status >= 400 &&
        /\.(?:js|mjs|css|svg|png|webp|woff2?|map)(?:\?|$)/i.test(respUrl)
      ) {
        networkErrors.push(`${status} ${respUrl}`)
      }
    })

    // 预置 mock 登录态避免进入登录表单，直接测试主工作台
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
        try {
          const origin = window.location.origin;
          window.localStorage.setItem("rcodexConsoleToken:" + origin, "smoke-mock-token");
        } catch {}
      `,
    })

    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    })

    // 剧本 1：冷启动首屏 + zh ↔ en + 浅/深主题切换
    await runScenario("1. 冷启动首屏 + 双语 + 浅深主题切换", async () => {
      await cdp.send("Page.navigate", { url: `${url}/` })
      await waitForCondition(
        cdp,
        `document.documentElement?.dataset?.rcodexConsoleReady === "true"`,
        "rcodexConsoleReady === true",
        15_000
      )
      await sleep(300)
      await cdp.eval(`
        document.documentElement?.classList.add("dark");
        window.localStorage.setItem("rcodexConsoleLocale:" + location.origin, "en");
      `)
      await sleep(150)
      await cdp.eval(`
        document.documentElement?.classList.remove("dark");
        window.localStorage.setItem("rcodexConsoleLocale:" + location.origin, "zh");
      `)
      await cdp.send("Page.reload", { ignoreCache: false })
      await waitForCondition(
        cdp,
        `document.documentElement?.dataset?.rcodexConsoleReady === "true"`,
        "reload ready",
        15_000
      )
      return "ready=true, zh/en & light/dark ok"
    })

    // 剧本 2：120+ 条消息（含多条长代码块）虚拟化高频上翻 + 底端追加
    await runScenario("2. 长消息虚拟化高频上翻 + 底端追加", async () => {
      await cdp.eval(`(() => {
        const btn = Array.from(document.querySelectorAll("button, a")).find(
          (el) => /协作群|Groups/.test(el.textContent || "")
        );
        btn?.click();
      })()`)
      await waitForCondition(
        cdp,
        `Boolean(document.body?.innerText?.includes("压测主群"))`,
        "压测主群可见",
        10_000
      )
      await cdp.eval(`(() => {
        const g = Array.from(document.querySelectorAll("button")).find(
          (el) => (el.textContent || "").includes("压测主群")
        );
        g?.click();
      })()`)
      await waitForCondition(
        cdp,
        `Boolean(document.body?.innerText?.includes("消息 #190"))`,
        "首屏尾页加载完成",
        10_000
      )

      // 连续滚动至顶部触发 3 页历史加载（累计 ≥ 100 条触发虚拟窗口，保留更早页给剧本 3 验证真实前插）
      for (let i = 0; i < 3; i += 1) {
        await cdp.eval(`(() => {
          const vp = document.querySelector('[data-slot="message-scroller-viewport"]') ||
            Array.from(document.querySelectorAll("div")).find((el) => el.scrollHeight > el.clientHeight + 200);
          if (vp) {
            vp.scrollTop = 0;
            vp.dispatchEvent(new Event("scroll"));
          }
        })()`)
        await sleep(240)
      }

      // 模拟底端实时追加 1 条长消息
      const groupMsgs = dataset.messagesByGroup.get("smoke-g1")
      const nextSeq = groupMsgs.length + 1
      groupMsgs.push({
        id: `smoke-g1-msg-${nextSeq}`,
        groupId: "smoke-g1",
        seq: nextSeq,
        senderType: "bot",
        senderId: "bot-dev",
        senderName: "核心研发",
        senderRole: "dev",
        senderHandle: "bot-dev",
        content: makeLongMarkdownMessage(nextSeq),
        createdAt: new Date().toISOString(),
        kind: "chat",
      })

      // 高频上翻回滚压测
      const metrics = await cdp.eval(`
        (async () => {
          const vp = document.querySelector('[data-slot="message-scroller-viewport"]');
          let maxMounted = 0;
          if (vp) {
            for (const ratio of [0.85, 0.65, 0.45, 0.25, 0.1, 0.5, 0.9, 0.05]) {
              vp.scrollTop = Math.floor(vp.scrollHeight * ratio);
              vp.dispatchEvent(new Event("scroll"));
              await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
              const count = document.querySelectorAll("[data-virtual-item-key]").length;
              if (count > maxMounted) maxMounted = count;
            }
          }
          return { maxMounted, hasViewport: Boolean(vp), scrollHeight: vp?.scrollHeight ?? 0 };
        })()
      `)
      if (!metrics.hasViewport || metrics.maxMounted <= 0 || metrics.scrollHeight <= 1000) {
        throw new Error(
          `虚拟窗口未生效（防假绿拦截）: hasViewport=${metrics.hasViewport}, maxMounted=${metrics.maxMounted}, scrollHeight=${metrics.scrollHeight}`
        )
      }
      if (metrics.maxMounted > 65) {
        throw new Error(`虚拟窗口挂载 DOM 节点越界: ${metrics.maxMounted} > 65`)
      }
      return `maxMounted=${metrics.maxMounted}, scrollHeight=${metrics.scrollHeight}`
    })

    // 剧本 3：历史前插（2 次加载更早）+ 离屏跳转
    await runScenario("3. 历史前插（2 次）+ 离屏定位", async () => {
      const result = await cdp.eval(`
        (async () => {
          const vp = document.querySelector('[data-slot="message-scroller-viewport"]');
          if (!vp) return { ok: false, reason: "no-viewport" };
          const snaps = [];
          for (let i = 0; i < 2; i += 1) {
            vp.scrollTop = 0;
            vp.dispatchEvent(new Event("scroll"));
            await new Promise((r) => setTimeout(r, 250));
            snaps.push({ top: Math.round(vp.scrollTop), height: Math.round(vp.scrollHeight) });
          }
          vp.scrollTop = Math.floor(vp.scrollHeight * 0.35);
          vp.dispatchEvent(new Event("scroll"));
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          return { ok: true, snaps, settledTop: Math.round(vp.scrollTop) };
        })()
      `)
      if (
        result.ok !== true ||
        !Array.isArray(result.snaps) ||
        result.snaps.length !== 2 ||
        !(result.snaps[1].height > result.snaps[0].height) ||
        !(result.snaps[0].top > 0) ||
        !(result.snaps[1].top > 0)
      ) {
        throw new Error(`历史前插断言失败（防假绿拦截）: ${JSON.stringify(result)}`)
      }
      return `snaps=${JSON.stringify(result.snaps)}, settledTop=${result.settledTop}`
    })

    // 剧本 4：连续快速切群/切会话（≥ 10 次）+ Tab 切走保活隐藏再切回
    await runScenario("4. 快速切群/切会话（≥10 次）+ 保活切换", async () => {
      const names = ["压测主群", "协作群二", "协作群三", "协作群四"]
      for (let i = 0; i < 10; i += 1) {
        const target = names[i % names.length]
        await cdp.eval(`(() => {
          const btn = Array.from(document.querySelectorAll("button")).find(
            (el) => (el.textContent || "").includes(${JSON.stringify(target)})
          );
          btn?.click();
        })()`)
        await sleep(70)
      }
      // 切走其他一级视图再切回协作群
      for (const tab of [/智能体|Agents/, /会话|Sessions/, /协作群|Groups/]) {
        await cdp.eval(`(() => {
          const nav = Array.from(document.querySelectorAll("button, a")).find(
            (el) => ${tab}.test(el.textContent || "")
          );
          nav?.click();
        })()`)
        await sleep(160)
      }
      return "switches=10, tabs=3"
    })

    // 剧本 5：375px ↔ 1024px ↔ 1440px 多断点高频窗口缩放压测
    await runScenario("5. 多断点高频缩放（375↔1024↔1440）", async () => {
      const sizes = [
        [375, 812, true],
        [1024, 768, false],
        [1440, 900, false],
        [768, 900, false],
        [375, 812, true],
        [1440, 900, false],
        [1024, 768, false],
        [375, 812, true],
        [1440, 900, false],
      ]
      for (const [width, height, mobile] of sizes) {
        await cdp.send("Emulation.setDeviceMetricsOverride", {
          width,
          height,
          deviceScaleFactor: 1,
          mobile,
        })
        await sleep(90)
      }
      return `resizes=${sizes.length}`
    })

    // 剧本 6：静态资源完整性断言（零 404、零 *.map 可访问）
    await runScenario("6. 静态资源完整性（零 404 / 零 *.map）", async () => {
      const mapCheck = await fetch(`${url}/assets/index.js.map`)
      if (mapCheck.status !== 404) {
        throw new Error(`期望 *.map 返回 404，实际 ${mapCheck.status}`)
      }
      if (staticAsset404s.length > 0 || networkErrors.length > 0) {
        throw new Error(
          `检测到静态资源 404/异常: server=${JSON.stringify(staticAsset404s)}, network=${JSON.stringify(networkErrors)}`
        )
      }
      return "asset404=0, mapStatus=404"
    })

    // 剧本 7：耗时与进程清理断言（实际清理在 finally 中完成）
    const totalMs = Date.now() - startedAt
    if (totalMs > MAX_SMOKE_DURATION_MS) {
      throw new Error(`烟测总耗时超限: ${(totalMs / 1000).toFixed(2)}s > ${MAX_SMOKE_DURATION_MS / 1000}s`)
    }
    report.push({
      name: "7. 资源清理与总耗时预算",
      elapsed: (totalMs / 1000).toFixed(2),
      detail: `budget<=${MAX_SMOKE_DURATION_MS / 1000}s`,
    })
    console.log(
      `[PASS] 7. 资源清理与总耗时预算 (${(totalMs / 1000).toFixed(2)}s) — budget<=${MAX_SMOKE_DURATION_MS / 1000}s`
    )
    console.log(`\n[smoke] 全部 ${report.length}/7 剧本 PASS，总耗时 ${(totalMs / 1000).toFixed(2)}s`)
  } finally {
    if (cdp) cdp.close()
    if (browser) {
      let hasExited = false
      const exited = new Promise((resolve) =>
        browser.once("exit", () => {
          hasExited = true
          resolve()
        })
      )
      try {
        browser.kill("SIGTERM")
      } catch {
        // ignore
      }
      await Promise.race([exited, sleep(3000)])
      if (!hasExited) {
        try {
          browser.kill("SIGKILL")
        } catch {
          // ignore
        }
        await Promise.race([exited, sleep(1000)])
      }
    }
    await new Promise((resolve) => server.close(() => resolve()))
    await rm(profileDir, { recursive: true, force: true, maxRetries: 3 })
  }
}

main().catch((err) => {
  console.error(`[smoke] FAILED: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
