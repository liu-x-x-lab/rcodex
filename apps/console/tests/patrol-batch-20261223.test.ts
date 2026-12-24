import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { normalizeImportableThreadGroups } from "../src/lib/importable-threads.ts"
import {
  formatPendingApprovalDisplay,
  resolveApprovalMethodLabel,
} from "../src/lib/session-approval-display.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const srcDir = path.resolve(__dirname, "../src")

function readSrc(rel: string): string {
  return fs.readFileSync(path.join(srcDir, rel), "utf8")
}

test("PATROL-51: normalizeImportableThreadGroups 兼容 Gateway { workspacePath, threads: [{ id }] } 结构", () => {
  const groups = normalizeImportableThreadGroups({
    groups: [
      {
        workspacePath: "/srv/rcodex-app",
        threads: [
          {
            id: "codex-thread-1",
            provider: "codex",
            title: "修复登录问题",
            workspacePath: "/srv/rcodex-app",
          },
          {
            id: "   ",
            provider: "codex",
            title: "无效空 ID 条目应过滤",
          },
        ],
      },
      {
        provider: "claude-code",
        label: "Claude Code",
        items: [
          {
            threadId: "claude-thread-2",
            provider: "claude-code",
            preview: "历史预览",
          },
        ],
      },
    ],
  })

  assert.equal(groups.length, 2)
  assert.equal(groups[0]?.label, "rcodex-app")
  assert.equal(groups[0]?.items.length, 1)
  assert.equal(groups[0]?.items[0]?.threadId, "codex-thread-1")
  assert.equal(groups[1]?.label, "Claude Code")
  assert.equal(groups[1]?.items[0]?.threadId, "claude-thread-2")
})

test("PATROL-51: normalizeImportableThreadGroups 兼容扁平 threads 数组与空响应", () => {
  assert.deepEqual(normalizeImportableThreadGroups(null), [])
  const groups = normalizeImportableThreadGroups({
    threads: [
      { id: "t-a", provider: "codex", title: "A" },
      { threadId: "t-b", provider: "codex", title: "B" },
      { id: "t-c", provider: "claude-code", title: "C" },
    ],
  })
  assert.equal(groups.length, 2)
  assert.equal(groups[0]?.provider, "codex")
  assert.deepEqual(
    groups[0]?.items.map((x) => x.threadId),
    ["t-a", "t-b"]
  )
  assert.equal(groups[1]?.items[0]?.threadId, "t-c")
})

test("PATROL-40: 未枚举 GPT 审批/提问方法映射为可读中文标题且不暴露内部英文名", () => {
  assert.equal(
    resolveApprovalMethodLabel("item/permissions/requestApproval"),
    "权限授权请求"
  )
  assert.equal(
    resolveApprovalMethodLabel("mcpServer/elicitation/request"),
    "等待你的输入确认"
  )
  const generic = formatPendingApprovalDisplay({
    approvalId: "a1",
    requestMethod: "item/permissions/requestApproval",
  })
  assert.equal(generic.title, "权限授权请求")
  assert.equal(generic.approveLabel, "允许本次")

  const unknown = formatPendingApprovalDisplay({
    approvalId: "a2",
    requestMethod: "custom/vendor/unknown",
  })
  assert.equal(unknown.title, "待授权操作")
})

test("PATROL-36: 三大对话视图均接入复制与重新编辑，且无裸调 navigator.clipboard", () => {
  const sessionRow = readSrc("components/session-timeline-row.tsx")
  const botGroupRow = readSrc("components/botgroup-message-row.tsx")
  const botGroupsView = readSrc("views/botgroups-view.tsx")
  const taskBotsView = readSrc("views/taskbots-view.tsx")
  const messageReedit = readSrc("components/message-reedit.tsx")

  assert.match(messageReedit, /copyTextToClipboard/)
  assert.match(sessionRow, /CopyMessageAction/)
  assert.match(sessionRow, /EditMessageAction/)
  assert.match(taskBotsView, /CopyMessageAction/)
  assert.match(taskBotsView, /EditMessageAction/)
  assert.match(botGroupRow, /CopyMessageAction/)
  assert.match(botGroupRow, /EditMessageAction/)
  assert.match(botGroupsView, /EditMessageContext\.Provider/)
  assert.match(botGroupsView, /useMessageReedit/)

  for (const file of [
    "components/taskbot-process.tsx",
    "components/ui/code-block.tsx",
    "views/skills-view.tsx",
  ]) {
    const content = readSrc(file)
    assert.doesNotMatch(content, /navigator\.clipboard/, `${file} 不应裸调 navigator.clipboard`)
    assert.match(content, /copyTextToClipboard/, `${file} 应复用 copyTextToClipboard`)
  }
})

test("PATROL-46: 待办卡片支持卡住 in_progress 条目人工确认完成兜底", () => {
  const todoCard = readSrc("components/botgroup-todo-card.tsx")
  assert.match(todoCard, /ConfirmAlertDialog/)
  assert.match(todoCard, /手动标记为已完成？/)
  assert.match(todoCard, /setConfirmFinish\(true\)/)
})
