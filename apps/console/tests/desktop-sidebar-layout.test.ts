import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

test("Desktop 壳内侧栏展开态将折叠钮并入工作区行右侧，折叠态顶部居中恢复，且 Web 原样保留", () => {
  const appShell = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/app-shell.tsx"),
    "utf8",
  )
  const indexCss = fs.readFileSync(path.join(CONSOLE_ROOT, "src/index.css"), "utf8")

  // AppShell 具备双处互斥标记：顶部头按钮 + 首组工作区行内联按钮（默认 hidden）
  assert.match(appShell, /data-desktop-header-trigger="true"/)
  assert.match(appShell, /data-desktop-sidebar-content="true"/)
  assert.match(appShell, /data-desktop-first-group=\{idx === 0 \? "true" : undefined\}/)
  assert.match(appShell, /data-desktop-workspace-row="true"/)
  assert.match(appShell, /data-desktop-workspace-trigger="true"/)
  assert.match(
    appShell,
    /data-desktop-workspace-trigger="true"[\s\S]*className="hidden size-6 shrink-0 text-sidebar-foreground\/50/,
  )

  // Desktop 展开态：隐藏 SidebarHeader，首组工作区行右侧展示 size-6 按钮，避免出现顶部空栏与重复焦点
  assert.match(
    indexCss,
    /:root\[data-desktop-shell="1"\] \[data-desktop-sidebar-header="true"\]\s*\{\s*display:\s*none;/,
  )
  assert.match(
    indexCss,
    /:root\[data-desktop-shell="1"\] \[data-desktop-workspace-trigger="true"\]\s*\{\s*display:\s*inline-flex;/,
  )
  assert.match(
    indexCss,
    /:root\[data-desktop-shell="1"\] \[data-desktop-sidebar-content="true"\]\s*\{\s*padding-top:\s*0\.5rem;/,
  )
  assert.match(
    indexCss,
    /:root\[data-desktop-shell="1"\] \[data-desktop-first-group="true"\]\s*\{\s*padding-top:\s*0;/,
  )

  // Desktop 折叠态（icon 轨）：恢复极简居中 size-8 顶部触发钮，并隐藏工作区行按钮确保零重复焦点
  assert.match(
    indexCss,
    /:root\[data-desktop-shell="1"\] \[data-collapsible="icon"\] \[data-desktop-sidebar-header="true"\]\s*\{[\s\S]*display:\s*flex;/,
  )
  assert.match(
    indexCss,
    /:root\[data-desktop-shell="1"\] \[data-collapsible="icon"\] \[data-desktop-header-trigger="true"\]\s*\{\s*width:\s*2rem;\s*height:\s*2rem;/,
  )
  assert.match(
    indexCss,
    /:root\[data-desktop-shell="1"\] \[data-collapsible="icon"\] \[data-desktop-workspace-trigger="true"\]\s*\{\s*display:\s*none;/,
  )
})

test("侧栏菜单垂直间距为 2px，会话树子项保留 4px", () => {
  const sidebarSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/ui/sidebar.tsx"),
    "utf8",
  )
  const sessionsViewSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/sessions-view.tsx"),
    "utf8",
  )

  assert.match(
    sidebarSrc,
    /function SidebarMenu[\s\S]*?className=\{cn\("flex w-full min-w-0 flex-col gap-0\.5", className\)\}/,
  )
  assert.match(sidebarSrc, /function SidebarMenuSub[\s\S]*?flex-col gap-0\.5/)
  assert.match(
    sessionsViewSrc,
    /className="ml-3 flex flex-col gap-1 border-l border-border\/60 pl-2"/,
  )
})
