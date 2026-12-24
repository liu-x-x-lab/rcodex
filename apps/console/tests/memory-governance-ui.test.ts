import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import ts from "typescript"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const DRAWER_PATH = path.join(CONSOLE_ROOT, "src/components/memory-governance/memory-entry-drawer.tsx")
const VIEW_PATH = path.join(CONSOLE_ROOT, "src/views/memory-view.tsx")

test("MemoryEntryDrawer 所有 React Hooks 均位于条件 return null 之前，避免打开记忆时 Hook 序变更白屏", () => {
  const sourceText = fs.readFileSync(DRAWER_PATH, "utf8")
  const sf = ts.createSourceFile(DRAWER_PATH, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

  let drawerFn: ts.FunctionDeclaration | undefined
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === "MemoryEntryDrawer") {
      drawerFn = stmt
      break
    }
  }
  assert.ok(drawerFn?.body, "未找到 MemoryEntryDrawer 函数体")

  let firstEarlyReturnLine: number | null = null
  const hooksAfterEarlyReturn: Array<{ line: number; name: string }> = []

  const visitTopLevelStatements = (stmts: readonly ts.Statement[]) => {
    for (const stmt of stmts) {
      if (ts.isIfStatement(stmt)) {
        const text = stmt.getText(sf)
        if (/if\s*\(\s*!entry\s*\)\s*return\s+null/.test(text) && firstEarlyReturnLine === null) {
          firstEarlyReturnLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1
        }
      }
      if (firstEarlyReturnLine !== null) {
        const walk = (node: ts.Node) => {
          if (ts.isCallExpression(node)) {
            const expr = node.expression.getText(sf)
            if (/^(?:React\.)?use[A-Z]/.test(expr)) {
              const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
              hooksAfterEarlyReturn.push({ line, name: expr })
            }
          }
          ts.forEachChild(node, walk)
        }
        walk(stmt)
      }
    }
  }

  visitTopLevelStatements(drawerFn.body.statements)

  assert.ok(firstEarlyReturnLine !== null, "应存在 if (!entry) return null 守卫")
  assert.deepEqual(
    hooksAfterEarlyReturn,
    [],
    `发现位于条件 return null（第 ${firstEarlyReturnLine} 行）之后的 Hook：${JSON.stringify(hooksAfterEarlyReturn)}`,
  )
})

test("MemoryEntryDrawer 支持 概览失败回退摘要与重试，且对 relatedPaths 做空安全兜底", () => {
  const sourceText = fs.readFileSync(DRAWER_PATH, "utf8")
  assert.doesNotMatch(sourceText, /L[012] (摘要|概览|全文)/)
  assert.match(sourceText, /setOverviewError\(/, "应记录 L1 概览请求失败状态")
  assert.match(sourceText, /概览加载失败，已显示摘要/, "应展示 L1 失败回退 L0 提示")
  assert.match(sourceText, /onClick=\{\(\)\s*=>\s*void loadOverview\(entry\.id\)\}/, "应提供 L1 概览重试按钮")
  assert.match(sourceText, /entry\.relatedPaths\s*\?\?\s*\[\]/, "应对 relatedPaths 做空数组兜底")
})

test("MemoryView 记忆卡片采用紧凑布局与无障碍键盘可达性", () => {
  const sourceText = fs.readFileSync(VIEW_PATH, "utf8")
  assert.match(sourceText, /className="py-0 gap-0 hover:bg-accent/, "Card 应去除默认 py-4 避免双重内边距")
  assert.match(sourceText, /<CardContent className="px-3 py-2 space-y-1">/, "CardContent 应采用紧凑 px-3 py-2 内边距")
  assert.doesNotMatch(sourceText, /max-w-\[360px\]/, "标题不应硬编码 max-w-[360px] 截断")
  assert.match(sourceText, /line-clamp-1 leading-snug/, "摘要应单行紧凑截断")
  assert.match(sourceText, /role="button"/, "记忆卡片应具备 button 语义")
  assert.match(sourceText, /tabIndex=\{0\}/, "记忆卡片应支持 Tab 键盘聚焦")
  assert.match(sourceText, /e\.key === "Enter" \|\| e\.key === " "/, "记忆卡片应支持 Enter/Space 键盘打开")
})

test("MemoryRecallTraceBar 与 ChatMemoryCaptureCapsule 支持主动 toolCalls 展示与空安全兜底", () => {
  const widgetsPath = path.join(CONSOLE_ROOT, "src/components/memory-governance/chat-memory-widgets.tsx")
  const memoryApiPath = path.join(CONSOLE_ROOT, "src/lib/memory-api.ts")
  const botgroupsViewPath = path.join(CONSOLE_ROOT, "src/components/botgroup-message-row.tsx")

  const widgetsSource = fs.readFileSync(widgetsPath, "utf8")
  const memoryApiSource = fs.readFileSync(memoryApiPath, "utf8")
  const botgroupsViewSource = fs.readFileSync(botgroupsViewPath, "utf8")

  assert.match(memoryApiSource, /export interface MemoryRecallToolCall/, "应定义 MemoryRecallToolCall 类型")
  assert.match(memoryApiSource, /hitCount\?: number/, "应支持后端 hitCount 字段")
  assert.match(memoryApiSource, /latencyMs\?: number/, "应支持后端 latencyMs 字段")
  assert.match(memoryApiSource, /toolCalls\?: MemoryRecallToolCall\[\]/, "MemoryRecallTrace 应支持 toolCalls 字段")
  assert.match(
    widgetsSource,
    /entries\.length === 0 &&\s+toolCalls\.length === 0 &&\s+!trace\.repoMapIncluded &&\s+omittedTotal === 0 &&\s+delivery !== "failed"/,
    "MemoryRecallTraceBar 保留省略或送达失败提示",
  )
  assert.match(widgetsSource, /调用记忆工具 \$\{toolCalls\.length\} 次/, "纯主动调用场景应展示记忆工具调用摘要")
  assert.match(widgetsSource, /主动调用 \$\{toolCalls\.length\} 次/, "同时存在召回与工具调用时应展示主动调用徽章")
  assert.match(widgetsSource, /formatMemoryToolLabel/, "应格式化记忆 MCP 工具名称")
  assert.match(widgetsSource, /Array\.isArray\(event\.capturedEntries\)/, "ChatMemoryCaptureCapsule 应对 capturedEntries 做空安全保护")
  assert.match(widgetsSource, /Array\.isArray\(event\.pendingProposals\)/, "ChatMemoryCaptureCapsule 应对 pendingProposals 做空安全保护")
  assert.match(botgroupsViewSource, /msg\.meta\?\.memoryCapture/, "群聊消息应读取持久化 meta.memoryCapture")
  assert.match(botgroupsViewSource, /msg\.meta\?\.memoryTrace/, "群聊消息应读取持久化 meta.memoryTrace")
  assert.match(botgroupsViewSource, /<MemoryRecallTraceBar trace=\{recallTrace\} \/>/, "群聊非用户消息应渲染记忆召回与调用 bar")
  assert.match(botgroupsViewSource, /<ChatMemoryCaptureCapsule event=\{captured\} \/>/, "群聊非用户消息应渲染记忆沉淀胶囊")
})

import { memoryExcerpt, memoryPage } from "../src/lib/chat-memory-display.ts"

test("记忆摘要清理标题和装饰，保留正文", () => {
  assert.equal(memoryExcerpt("# Summary 2026\n**发布**   __步骤__ `git`"), "2026 发布 步骤 git")
  assert.equal(memoryExcerpt("摘要：  说明"), "说明")
  assert.equal(memoryExcerpt("# Summary"), "")
  assert.equal(memoryExcerpt("C# Summary"), "C# Summary")
})

test("记忆行默认五条，可展开再收起，召回和沉淀均无灰色卡片", () => {
  const items = [1, 2, 3, 4, 5, 6]
  assert.deepEqual(memoryPage(items, false), { visible: items.slice(0, 5), more: 1 })
  assert.deepEqual(memoryPage(items, true).visible, items)
  assert.equal(memoryPage(items.slice(0, 5), false).more, 0)
  const source = fs.readFileSync(path.join(CONSOLE_ROOT, "src/components/memory-governance/chat-memory-widgets.tsx"), "utf8")
  assert.doesNotMatch(source.split("export function ChatRememberDialog")[0]!, /bg-muted\/60/)
  assert.doesNotMatch(source.split("export function MemoryRecallTraceBar")[1]!, /bg-muted\/60/)
  assert.equal(source.match(/<MemoryList items=\{entries\}/g)?.length, 2)
})
