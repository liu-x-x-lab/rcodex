import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { resolve } from "node:path"
import test from "node:test"

const src = resolve(import.meta.dirname, "../src")
const read = (file: string) => readFileSync(resolve(src, file), "utf8")
const view = (name: string) => read(`views/${name}-view.tsx`)

test("视图与组件禁用非标准字号，保留 11.5px 元信息", () => {
  for (const dir of ["views", "components"]) {
    for (const file of readdirSync(resolve(src, dir), { recursive: true })) {
      if (!/\.tsx?$/.test(file)) continue
      const path = `${dir}/${file}`
      const source = read(path)
      assert.doesNotMatch(source, /text-\[0\.8rem\]/, path)
      for (const [, value] of source.matchAll(/text-\[(\d*\.?\d+)px\]/g)) {
        const size = Number(value)
        assert.ok(size >= 10 && ![10.5, 12.5, 13.5].includes(size), `${path}: ${value}px`)
      }
    }
  }
})

test("记忆中心先显示顶栏再显示移动导航，仅内层内容限宽", () => {
  const main = view("memory").match(/<main\b[\s\S]*?<\/main>/)?.[0] ?? ""
  assert.match(main, /<\/header>[\s\S]*?<MobilePill[\s\S]*?overflow-y-auto/)
  const scroll = main.match(/<div className="([^"]*overflow-y-auto[^"]*)">\s*<div className="max-w-5xl /)
  assert.ok(scroll)
  assert.doesNotMatch(scroll[1], /max-w-5xl/)
})

test("个人统计的生成时间和操作区均位于标签组之后，切换时标签不横跳", () => {
  const header = view("usage").match(/<header className="([^"]+)">([\s\S]*?)<\/header>/)
  assert.ok(header)
  assert.doesNotMatch(header[1], /justify-between/)
  const [before, after] = header[2].split("</ToggleGroup>")
  assert.match(before, /value=\{\[tab\]\}/)
  assert.doesNotMatch(before, /generatedAt|personal &&/)
  assert.match(after, /personal && analytics\?\.generatedAt &&[\s\S]*formatTimestamp\(analytics\.generatedAt\)[\s\S]*ml-auto/)
})

test("模型服务与人才市场首行占满 52px 顶栏扣除上下内边距和底边框后的 35px", () => {
  for (const name of ["providers", "templates"]) {
    assert.match(view(name), /<header className="[^"]*border-b [^"]*py-2 [^"]*">\s*<div className="[^"]*min-h-\[35px\][^"]*items-center/, name)
  }
})

test("模型服务工具独立于标题栏，窄屏分行、宽屏同行", () => {
  const source = view("providers")
  const [header, tools] = source.split("</header>")
  assert.match(header, /flex-col xl:flex-row[^"]*">\s*<header [^>]*>\s*<div className="[^"]*min-h-\[35px\][^"]*items-center[^"]*">\s*<h1 [^>]+>模型服务<\/h1>\s*<Badge\b/)
  assert.match(tools, /^\s*<div className="[^"]*flex-wrap[^"]*xl:flex-1[^"]*">[\s\S]*?value=\{searchQuery\}/)
})

test("人才市场标题栏只包含标题和页签，筛选工具在下方独立换行", () => {
  const [header, body] = view("templates").split("</header>")
  assert.match(header, /<div className="[^"]*min-h-\[35px\][^"]*items-center[^"]*">\s*<SidebarTrigger[\s\S]*?<h1 [^>]+>人才市场<\/h1>[\s\S]*<\/Tabs>/)
  assert.doesNotMatch(header.split("<header ")[1], /sourceFilter|categoryFilter|searchInput/)
  assert.match(body, /^\s*<div className="[^"]*flex-wrap[^"]*">\s*<ToggleGroup\s+value=\{\[sourceFilter\]\}/)
})

test("12 个一级视图的顶栏和双栏详情保持 52px 基准", () => {
  for (const name of ["automation", "sessions", "system", "taskbots"]) {
    assert.match(view(name), /<div className="flex h-\[52px\] [^"]*border-b[^"]*">\s*<div[^>]*>\s*<SidebarTrigger[^>]*>\s*<h1 /, name)
  }
  for (const name of ["usage", "providers", "templates", "memory", "sessions", "taskbots", "botgroups"]) {
    assert.match(view(name), /<header className="[^"]*min-h-\[52px\][^"]*border-b/, name)
  }
  assert.equal(view("plugin-page").match(/<div className="flex min-h-\[52px\][^"]*border-b/g)?.length, 2)
  // 目录页通过共享类设置顶栏高度，引用与定义需同时生效。
  for (const name of ["skills", "plugins"]) {
    assert.match(view(name), /<header className=\{catalogHeader\}>/, name)
  }
  assert.match(read("components/catalog-controls.tsx"), /export const catalogHeader\s*=[^\n]*min-h-\[52px\]/)
})

test("系统分组标题与内容用正间距排列", () => {
  const system = view("system")
  assert.doesNotMatch(system, /-mb-4\b/)
  assert.equal(system.match(/<div className="flex flex-col gap-2">\s*(?:<div[^>]*>\s*)?<h2 className="px-1 text-xs font-semibold text-muted-foreground">/g)?.length, 4)
})

test("四项用量 KPI 使用无衬线字体与等宽数字", () => {
  const metrics = view("usage").match(/className="[^"]*\btext-2xl\b[^"]*"/g) ?? []
  assert.equal(metrics.length, 4)
  for (const metric of metrics) {
    assert.match(metric, /\bfont-sans\b/)
    assert.match(metric, /\btabular-nums\b/)
  }
})
