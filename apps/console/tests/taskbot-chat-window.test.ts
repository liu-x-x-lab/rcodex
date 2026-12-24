import assert from "node:assert/strict"
import test from "node:test"
import {
  TASKBOT_CHAT_PAGE_LIMIT,
  mergeTaskBotTailMessages,
  prependTaskBotHistory,
  sameTaskBotChatMeta,
} from "../src/lib/taskbot-chat-window.ts"

const page = (first: number) =>
  Array.from({ length: TASKBOT_CHAT_PAGE_LIMIT }, (_, i) => ({
    id: String(first + i),
    role: "user" as const,
    content: String(first + i),
  }))

test("三页历史与尾页交错，重复项只出现一次且旧页不覆盖新正文", () => {
  assert.equal(TASKBOT_CHAT_PAGE_LIMIT, 15)
  const latest = page(31)
  const next = page(32)
  next[0].content = "更新"
  for (const tailFirst of [true, false]) {
    let messages = latest
    if (tailFirst) messages = mergeTaskBotTailMessages(messages, next)
    messages = prependTaskBotHistory(messages, [
      ...page(16),
      page(16)[0],
      ...latest,
    ])
    if (!tailFirst) messages = mergeTaskBotTailMessages(messages, next)
    messages = prependTaskBotHistory(messages, page(1))
    assert.deepEqual(
      messages.map((m) => +m.id),
      Array.from({ length: 46 }, (_, i) => i + 1)
    )
    assert.equal(messages[31].content, "更新")
    assert.equal(mergeTaskBotTailMessages(messages, next), messages)
    assert.equal(prependTaskBotHistory(messages, page(1)), messages)
  }
})

test("轮询同长替换、非末步状态变化、清空计划与首字前等待均更新视图", () => {
  const live = {
    kind: "chat",
    label: "处理中",
    reasoning: "推理一",
    preview: "答复一",
    steps: [{ title: "分析", status: "running" }, { title: "输出" }],
    plan: {
      steps: [{ step: "检查", status: "pending" as const }],
      updatedAt: "t",
    },
  }
  const old = { ok: true, liveActivity: live }
  assert.equal(sameTaskBotChatMeta(old, structuredClone(old)), true)
  // Gateway 的 updatedAt 是每次查询时间，单独变化不应刷新。
  assert.equal(
    sameTaskBotChatMeta(old, {
      ok: true,
      liveActivity: { ...live, updatedAt: "t" },
    }),
    true
  )
  for (const liveActivity of [
    { ...live, preview: "答复二" },
    { ...live, reasoning: "推理二" },
    {
      ...live,
      steps: [{ title: "分析", status: "completed" }, { title: "输出" }],
    },
    { ...live, plan: undefined },
    { label: live.label, kind: "chat" },
    null,
  ]) {
    assert.equal(sameTaskBotChatMeta(old, { ok: true, liveActivity }), false)
  }
})

test("三次不同需求与排队转执行保留原位正式回复，实时预览不写进历史", () => {
  const all = [
    "查天气",
    "晴天",
    "写代码",
    "排日程",
    "代码完成",
    "日程完成",
  ].map((content, i) => ({
    id: String(i),
    content,
    role: ([0, 2, 3].includes(i) ? "user" : "assistant") as
      "user" | "assistant",
  }))
  let messages: typeof all = []
  for (let i = 1; i <= all.length; i++) {
    messages = mergeTaskBotTailMessages(messages, all.slice(0, i))
    assert.deepEqual(messages, all.slice(0, i))
  }
  assert.deepEqual(mergeTaskBotTailMessages(messages, [], 0), [])
})
