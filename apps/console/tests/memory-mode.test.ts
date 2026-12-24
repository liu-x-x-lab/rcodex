import assert from "node:assert/strict"
import test from "node:test"
import { parseRuleMarkdown, resolveMemoryTab } from "../src/lib/memory-mode.ts"

test("状态未知和远端托管时不挂载本地面板，切回本地后可正常访问", () => {
  for (const tab of ["inbox", "stale_conflicts", "dream", "trash"]) {
    assert.equal(resolveMemoryTab(tab), "entries")
    assert.equal(resolveMemoryTab(tab, "openviking_native"), "entries")
    assert.equal(resolveMemoryTab(tab, "local_managed"), tab)
  }
  assert.equal(resolveMemoryTab("pinned", "openviking_native"), "pinned")
  assert.equal(resolveMemoryTab("pinned", "local_managed"), "entries")
  assert.equal(resolveMemoryTab("unknown", "openviking_native"), "entries")
})

test("导入单条规则保留 Markdown 层次，首行没有标题时使用文件名", () => {
  assert.deepEqual(parseRuleMarkdown("test.md", "\uFEFF# 规范\r\n\r\n## 前端\n- 使用主题色"), {
    title: "规范",
    content: "## 前端\n- 使用主题色",
  })
  assert.deepEqual(parseRuleMarkdown("规范.MD", "保留原文"), { title: "规范", content: "保留原文" })
  assert.equal(parseRuleMarkdown("test.md", "   ").content, "")
})
