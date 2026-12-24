// 在 apps/console 运行 node --test tests/plugin-drawer.browser.test.mjs，可用 CHROME_BIN 指定浏览器。
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { resolve } from "node:path"
import test from "node:test"
import react from "@vitejs/plugin-react"
import { createServer } from "vite"

test("Chrome 抽屉 A→B→C→A→D 保留 A、C 的窗口与状态，仅淘汰 B", async t => {
  const profile = await mkdtemp(resolve("node_modules/.drawer-chrome-"))
  t.after(() => rm(profile, { recursive: true, maxRetries: 3 }))
  const result = Promise.withResolvers()
  const server = await createServer({
    configFile: false,
    plugins: [react(), {
      name: "drawer-test-result",
      configureServer(server) {
        server.middlewares.use("/__drawer_result", (req, res) => {
          result.resolve(new URL(req.url, "http://localhost").searchParams.get("result"))
          res.end("ok")
        })
      },
    }],
    resolve: { alias: { "@": resolve("src") } },
    cacheDir: resolve(profile, "vite"),
    server: { host: "127.0.0.1", port: 0, hmr: false },
  })
  t.after(() => server.close())
  await server.listen()
  const url = new URL("tests/plugin-drawer.browser.html", server.resolvedUrls.local[0])
  const chrome = process.env.CHROME_BIN || (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome")
  const browser = spawn(chrome, [
    "--headless", "--no-first-run", "--disable-gpu", "--user-data-dir=" + profile, url.href,
  ], { stdio: "ignore" })
  const exit = new Promise(resolve => {
    browser.once("error", error => resolve(error.message))
    browser.once("exit", code => resolve("Chrome exited: " + code))
  })
  const timeout = setTimeout(() => browser.kill(), 30000)
  try {
    assert.equal(await Promise.race([result.promise, exit]), "PASS")
  } finally {
    clearTimeout(timeout)
    browser.kill()
    await exit
  }
})
