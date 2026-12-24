import { hasRunningAutomation, taskBotSubtitle } from "../src/lib/taskbot-subtitle.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import type { TaskBot } from "../src/lib/gateway-api.ts"
import {
  TASKBOT_MAX_TAGS,
  TASKBOT_PRESET_TAGS,
  TASKBOT_TAG_MAX_CHARS,
  TASKBOT_UNGROUPED_KEY,
  collectTaskBotTagPool,
  formatTaskBotTagError,
  groupTaskBotsByPrimaryTag,
  hasAnyTaskBotTags,
  matchesTaskBotSearchQuery,
  matchesTaskBotTagFilter,
  normalizeTaskBotTagsLenient,
  pinTaskBotTagAsPrimary,
  removeTaskBotTag,
  sanitizeTaskBotTag,
  toggleTaskBotTag,
  validateAndAddTaskBotTag,
} from "../src/lib/taskbot-tags.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

function makeBot(partial: Partial<TaskBot> & { id: string; name: string }): TaskBot {
  return {
    enabled: true,
    provider: "codex",
    ...partial,
  }
}

test("taskbot-tags 严格校验、去重保序、截断与置顶主标签规则与后端完全对齐", () => {
  assert.equal(sanitizeTaskBotTag("  前端\t  架构 \u0007 "), "前端 架构")

  const added1 = validateAndAddTaskBotTag(["研发"], "  rCodex  ")
  assert.deepEqual(added1, { ok: true, tags: ["研发", "rCodex"] })

  // 大小写不敏感去重
  assert.deepEqual(validateAndAddTaskBotTag(["rCodex"], "rcodex"), {
    ok: false,
    reason: "duplicate",
  })
  assert.deepEqual(validateAndAddTaskBotTag(["a"], "   "), {
    ok: false,
    reason: "empty",
  })
  assert.deepEqual(
    validateAndAddTaskBotTag([], "x".repeat(TASKBOT_TAG_MAX_CHARS + 1)),
    { ok: false, reason: "too_long" }
  )
  assert.deepEqual(
    validateAndAddTaskBotTag(["1", "2", "3", "4", "5"], "6"),
    { ok: false, reason: "limit_exceeded" }
  )
  assert.equal(TASKBOT_MAX_TAGS, 5)

  // 置顶设为主标签
  assert.deepEqual(pinTaskBotTagAsPrimary(["研发", "rCodex", "前端"], "rcodex"), [
    "rCodex",
    "研发",
    "前端",
  ])
  assert.deepEqual(removeTaskBotTag(["研发", "rCodex"], "RCODEX"), ["研发"])

  // 切换开关
  assert.deepEqual(toggleTaskBotTag(["研发"], "研发"), { ok: true, tags: [] })
  assert.deepEqual(toggleTaskBotTag(["研发"], "运维"), {
    ok: true,
    tags: ["研发", "运维"],
  })

  // 宽容归一化
  assert.deepEqual(
    normalizeTaskBotTagsLenient([
      " 研发 ",
      "R&D",
      "研发",
      123,
      "12345678901234567890",
      "A",
      "B",
      "C",
    ]),
    ["研发", "R&D", "1234567890123456", "A", "B"]
  )

  assert.equal(
    formatTaskBotTagError({ code: "taskbot_tags_limit_exceeded" }),
    "每个智能体最多配置 5 个标签"
  )
})

test("collectTaskBotTagPool 动态聚合频次并去重合并推荐标签", () => {
  const bots = [
    makeBot({ id: "b1", name: "前端", tags: ["研发", "rCodex"] }),
    makeBot({ id: "b2", name: "后端", tags: ["研发", "接口"] }),
    makeBot({ id: "b3", name: "PM", tags: ["产品设计"] }),
  ]

  const existingOnly = collectTaskBotTagPool(bots, [])
  assert.deepEqual(
    existingOnly.map((i) => ({ tag: i.tag, count: i.count })),
    [
      { tag: "研发", count: 2 },
      { tag: "产品设计", count: 1 },
      { tag: "接口", count: 1 },
      { tag: "rCodex", count: 1 },
    ]
  )

  const withPresets = collectTaskBotTagPool(bots, TASKBOT_PRESET_TAGS)
  // 推荐中已在 bots 使用过的「研发」「产品设计」不重复出现
  const keys = withPresets.map((i) => i.tag.toLowerCase())
  assert.equal(new Set(keys).size, keys.length)
  assert.ok(withPresets.some((i) => i.tag === "内容运营" && i.count === 0))
  assert.ok(withPresets.some((i) => i.tag === "运维" && i.count === 0))
  assert.ok(withPresets.some((i) => i.tag === "个人助手" && i.count === 0))
})

test("groupTaskBotsByPrimaryTag 严格防重复，每 Bot 仅落入 tags[0] 或末尾未分类并聚合组内计数", () => {
  const bots = [
    makeBot({
      id: "b1",
      name: "前端",
      tags: ["研发", "rCodex"],
      stats: { pendingInputCount: 1, runningChatCount: 1 },
    }),
    makeBot({
      id: "b2",
      name: "设计",
      tags: ["产品设计", "rCodex"],
      stats: { pendingApprovalCount: 1 },
    }),
    makeBot({
      id: "b3",
      name: "日常助手",
      heartbeatState: { enabled: true, running: true },
    }),
  ]

  assert.equal(hasAnyTaskBotTags(bots), true)
  assert.equal(hasAnyTaskBotTags([makeBot({ id: "x", name: "X" })]), false)

  // 副标签快筛必须命中多个不同主分组中的 Bot
  const bySecondary = bots.filter((b) => matchesTaskBotTagFilter(b, "rcodex"))
  assert.deepEqual(
    bySecondary.map((b) => b.id),
    ["b1", "b2"]
  )
  assert.deepEqual(
    bots.filter((b) => matchesTaskBotTagFilter(b, TASKBOT_UNGROUPED_KEY)).map((b) => b.id),
    ["b3"]
  )
  assert.equal(matchesTaskBotSearchQuery(bots[0]!, "rcodex"), true)

  const pool = collectTaskBotTagPool(bots, [])
  const groups = groupTaskBotsByPrimaryTag(bots, pool)
  assert.deepEqual(
    groups.map((g) => ({
      label: g.label,
      ids: g.bots.map((b) => b.id),
      waitingCount: g.waitingCount,
      runningCount: g.runningCount,
    })),
    [
      { label: "产品设计", ids: ["b2"], waitingCount: 1, runningCount: 0 },
      { label: "研发", ids: ["b1"], waitingCount: 1, runningCount: 1 },
      { label: "未分类", ids: ["b3"], waitingCount: 0, runningCount: 1 },
    ]
  )
  // 防重复硬约束：总渲染个数 === 输入智能体个数
  const totalRendered = groups.reduce((acc, g) => acc + g.bots.length, 0)
  assert.equal(totalRendered, bots.length)
})

test("Console 侧栏、详情 Popover、创建抽屉与协作群加人已接入智能体标签契约", () => {
  const viewSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/views/taskbots-view.tsx"), "utf8")
  const popoverSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/taskbot-tag-popover.tsx"),
    "utf8"
  )
  const createSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/taskbot-create-drawer.tsx"),
    "utf8"
  )
  const groupDrawerSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-settings-drawer.tsx"),
    "utf8"
  )

  assert.match(viewSrc, /sidebarBots\.length > 5/)
  assert.match(viewSrc, /<TaskBotTagPopover/)
  assert.match(viewSrc, /<TaskBotTagChipsEditor/)
  assert.match(viewSrc, /tagMutationSeqRef/)
  assert.match(popoverSrc, /modal=\{false\}/)
  assert.match(popoverSrc, /pinTaskBotTagAsPrimary/)
  assert.match(createSrc, /<TaskBotTagChipsEditor/)
  assert.match(groupDrawerSrc, /showCandidateTagBar/)
})

import {
  isBotPinned,
  resolveTaskBotPrivateChatAt,
  sortPinnedBots,
  splitSidebarBots,
} from "../src/lib/taskbot-pin.ts"

test("置顶跨标签优先，撤销乐观状态恢复原排序且不污染源数据", () => {
  const bots = [
    { id: "a", updatedAt: "2026-12-10", tags: ["work"] },
    { id: "b", pinnedAt: "2026-12-01", tags: ["home"] },
    { id: "c", pinned: true, pinnedAt: "2026-12-02", tags: ["work"] },
  ] as Parameters<typeof sortPinnedBots>[0]
  const pending = new Map([["a", { pinned: true, pinnedAt: "2026-12-03" }]])
  assert.deepEqual(sortPinnedBots(bots, pending).map(b => b.id), ["a", "c", "b"])
  assert.deepEqual(sortPinnedBots(bots, new Map()).map(b => b.id), ["c", "b", "a"])
  assert.equal(isBotPinned(bots[0]), false)
  assert.deepEqual(sortPinnedBots(bots, new Map([["c", { pinned: false, pinnedAt: undefined }]]))
    .map(b => b.id), ["b", "a", "c"])
})

test("群活动和配置更新不影响私聊时间，无消息按创建时间倒序", () => {
  const bots = [
    { id: "a", lastActiveAt: "2030-01-01", updatedAt: "2030-01-01", createdAt: "2026-01-01" },
    { id: "b", lastMessageAt: "invalid", createdAt: "2026-01-02" },
    { id: "c", lastMessageAt: "2025-01-01" },
  ] as TaskBot[]
  assert.equal(resolveTaskBotPrivateChatAt(bots[0]), undefined)
  assert.equal(resolveTaskBotPrivateChatAt(bots[1]), undefined)
  assert.deepEqual(sortPinnedBots(bots, new Map()).map(b => b.id), ["c", "b", "a"])
})

test("私聊副标题按阻塞、进行中、预览、简介和模型降级", () => {
  const bot = { enabled: true, lastMessagePreview: "**[链接](url)**", lastMessageRole: "user",
    description: "# 简介", activeSummary: "巡检", stats: { runningScheduleCount: 1 } } as TaskBot
  assert.equal(hasRunningAutomation(bot), true)
  assert.equal(taskBotSubtitle(bot, false).text, "巡检")
  bot.activeSummary = ""
  assert.equal(taskBotSubtitle(bot, false).text, "正在执行定时任务…")
  bot.stats = {}
  assert.equal(hasRunningAutomation(bot), false)
  assert.equal(taskBotSubtitle(bot, false).text, "你：链接")
  const heartbeat = { ...bot, stats: undefined, heartbeatState: { running: true } } as TaskBot
  assert.equal(taskBotSubtitle(heartbeat, true).text, "Patrolling…")
  assert.equal(hasRunningAutomation({ ...heartbeat, enabled: false }), false)
  const scheduled = { ...bot, scheduleSummary: { runningCount: 1 } } as TaskBot
  assert.equal(taskBotSubtitle(scheduled, true).text, "Running scheduled task…")
  assert.equal(taskBotSubtitle({ ...scheduled, activeSummary: "定时任务 **检查**" }, false).text, "定时任务 检查")
  bot.stats = { runningChatCount: 1 }
  assert.equal(taskBotSubtitle(bot, true).text, "Thinking & replying…")
  bot.activeSummary = ""
  bot.stats = { pendingApprovalCount: 1, pendingInputCount: 1, awaitingConfirmation: 1 }
  assert.equal(taskBotSubtitle(bot, false).text, "等待权限审批")
  bot.stats.pendingApprovalCount = 0
  assert.equal(taskBotSubtitle(bot, false).text, "等待你回答问题")
  bot.stats.pendingInputCount = 0
  assert.equal(taskBotSubtitle(bot, true).text, "Awaiting confirmation")
  bot.enabled = false
  bot.lastMessagePreview = ""
  assert.equal(taskBotSubtitle(bot, false).text, "简介")
  bot.description = ""
  assert.equal(taskBotSubtitle(bot, false).text, "")
})

test("私聊新消息优先于群活动", () => {
  const bots = [
    {
      id: "reply-latest",
      lastActiveAt: "2026-12-21T10:00:00.000Z",
      lastMessageAt: "2026-12-21T10:05:00.000Z",
      updatedAt: "2026-12-21T10:00:00.000Z",
    },
    {
      id: "activity-latest",
      lastActiveAt: "2026-12-21T10:04:00.000Z",
      lastMessageAt: "2026-12-20T10:04:00.000Z",
      updatedAt: "2026-12-21T10:04:00.000Z",
    },
  ] as Parameters<typeof sortPinnedBots>[0]

  assert.deepEqual(sortPinnedBots(bots, new Map()).map((bot) => bot.id), [
    "reply-latest",
    "activity-latest",
  ])
})

test("筛选后的置顶区不重复进入标签组，空列表和单区不产生多余分区", () => {
  const bots = [
    { id: "a", tags: ["work"] },
    { id: "b", pinnedAt: "2026-12-01", tags: ["work"] },
  ] as TaskBot[]
  const { pinnedBots, regularBots } = splitSidebarBots(sortPinnedBots(bots, new Map()))
  assert.deepEqual(pinnedBots, [bots[1]])
  assert.deepEqual(regularBots, [bots[0]])
  assert.deepEqual(groupTaskBotsByPrimaryTag(regularBots, []).flatMap(g => g.bots), regularBots)
  assert.deepEqual(splitSidebarBots(pinnedBots), { pinnedBots, regularBots: [] })
  assert.deepEqual(splitSidebarBots(regularBots), { pinnedBots: [], regularBots })
  assert.deepEqual(splitSidebarBots([]), { pinnedBots: [], regularBots: [] })
})
