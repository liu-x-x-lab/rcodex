import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import test from "node:test"

test("真实 Console 入口最多 8 个预加载、12 个静态请求，懒加载模块保持隔离", () => {
  const root = new URL("../", import.meta.url)
  const index = new URL("dist/index.html", root)
  // 干净检出时也必须检查真实生产构建，不能跳过预算测试。
  if (!existsSync(index)) {
    execFileSync(
      process.execPath,
      [
        "--import",
        "./scripts/openharmony-lightningcss-hook.mjs",
        "./node_modules/vite/bin/vite.js",
        "build",
      ],
      { cwd: root }
    )
  }
  const html = readFileSync(index, "utf8").replace(
    /(<script\b[^>]*>)[\s\S]*?<\/script>/gi,
    "$1"
  )
  const tags = html.match(/<(?:link|script)\b[^>]*>/gi) ?? []
  const preload = tags.filter((tag) => /rel=["']modulepreload["']/i.test(tag))
  const css = tags.filter((tag) => /rel=["']stylesheet["']/i.test(tag))
  const entry = tags.filter(
    (tag) => /type=["']module["']/i.test(tag) && /src=/.test(tag)
  )
  assert.equal(entry.length, 1)
  assert.ok(css.length > 0)
  assert.ok(preload.length <= 8)
  assert.ok(preload.length + css.length + entry.length <= 12)
  const resources = [...preload, ...entry, ...css].join("\n")
  assert.doesNotMatch(resources, /novnc|rfb-|shiki|[-/]view-/i)
  for (const name of [
    "vendor-react",
    "vendor-ui",
    "vendor-icons",
    "vendor-markdown",
    "app-shared",
  ]) {
    assert.ok(resources.includes("/" + name + "-"), name)
  }
})
