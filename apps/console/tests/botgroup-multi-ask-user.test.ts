import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { resolveBotGroupAskCardState, settleBotGroupAskCards } from "../src/lib/botgroup-ask-user-decision.ts"
import {
  countPendingAskUserMessages,
  mergeBotGroupPendingAsks,
  resolveNextFocusedPendingAskSeq,
} from "../src/lib/botgroup-list-rail.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

test("resolveBotGroupAskCardState 严格遵循一卡一态且禁止后续聊天关闭未决卡", () => {
  const messages = [
    {
      seq: 100,
      id: "gm-100",
      senderType: "bot",
      senderBotId: "bot-a",
      senderName: "前端",
      meta: {
        askUser: true,
        askUserQuestion: "方案 A",
        askUserOptions: ["1. 同意", "2. 暂缓"],
        askUserStatus: "pending",
      },
    },
    {
      seq: 101,
      id: "gm-101",
      senderType: "bot",
      senderBotId: "bot-b",
      senderName: "后端",
      meta: {
        askUser: true,
        askUserQuestion: "方案 B",
        askUserOptions: ["1. 缓存", "2. 直连"],
        askUserStatus: "pending",
      },
    },
    {
      seq: 102,
      id: "gm-102",
      senderType: "user",
      content: "先聊个无关话题，顺便帮我查一下日志",
      meta: {},
    },
  ]

  // 即使 seq 102 是用户发言，显式 askUserStatus === "pending" 绝不误闭环
  assert.equal(
    resolveBotGroupAskCardState({ msg: messages[0]!, messages, lastUserMessageSeq: 102 }).status,
    "pending"
  )
  assert.equal(
    resolveBotGroupAskCardState({ msg: messages[1]!, messages, lastUserMessageSeq: 102 }).status,
    "pending"
  )

  // 仅拍板 A（seq 100）后，A 变为 resolved 并解析精确匹配回复，B 仍保持 pending
  const afterResolveA = [
    {
      ...messages[0]!,
      meta: {
        ...messages[0]!.meta,
        askUserStatus: "resolved",
        askResolvedBySeq: 103,
        askResolvedReply: "选择方案 1：同意",
      },
    },
    messages[1]!,
    messages[2]!,
    {
      seq: 103,
      id: "gm-103",
      senderType: "user",
      content: "选择方案 1：同意",
      meta: { replyToAskSeq: 100, resolvedAskSeqs: [100] },
    },
  ]

  const stateA = resolveBotGroupAskCardState({
    msg: afterResolveA[0]!,
    messages: afterResolveA,
    lastUserMessageSeq: 103,
  })
  assert.equal(stateA.status, "resolved")
  assert.equal(stateA.matchedReply, "选择方案 1：同意")
  assert.equal(stateA.resolvedBySeq, 103)

  const stateB = resolveBotGroupAskCardState({
    msg: afterResolveA[1]!,
    messages: afterResolveA,
    lastUserMessageSeq: 103,
  })
  assert.equal(stateB.status, "pending")
})

test("resolveBotGroupAskCardState 识别 dismissed 态并保证历史老卡绝不复活", () => {
  const messages = [
    {
      seq: 50,
      senderType: "bot",
      meta: { askUser: true, askUserQuestion: "历史老卡 1" },
    },
    {
      seq: 51,
      senderType: "user",
      content: "按方案 1",
      meta: {},
    },
    {
      seq: 60,
      senderType: "bot",
      meta: {
        askUser: true,
        askUserQuestion: "新卡被忽略",
        askUserStatus: "dismissed",
        askResolvedAt: "2026-12-16T01:20:00.000Z",
        askDismissReason: "user_dismissed",
      },
    },
  ]

  const legacyState = resolveBotGroupAskCardState({
    msg: messages[0]!,
    messages,
    lastUserMessageSeq: 51,
  })
  assert.equal(legacyState.status, "resolved")
  assert.equal(legacyState.matchedReply, "按方案 1")

  const dismissedState = resolveBotGroupAskCardState({
    msg: messages[2]!,
    messages,
    lastUserMessageSeq: 51,
  })
  assert.equal(dismissedState.status, "dismissed")
  assert.equal(dismissedState.dismissReason, "user_dismissed")
})

test("mergeBotGroupPendingAsks 合并服务端与本地未决卡、剔除已收敛项并支持焦点顺延", () => {
  const merged = mergeBotGroupPendingAsks({
    statsLatestSeq: 30,
    statsPendingAsks: [
      {
        messageId: "gm-20",
        seq: 20,
        botId: "pm",
        senderName: "PM",
        question: "历史分页中的待拍板",
        createdAt: "2026-12-16T00:10:00.000Z",
      },
      {
        messageId: "gm-30",
        seq: 30,
        botId: "ui",
        senderName: "UI",
        question: "已被本地忽略的卡片",
        createdAt: "2026-12-16T00:20:00.000Z",
      },
    ],
    messages: [
      {
        seq: 30,
        id: "gm-30",
        senderType: "bot",
        senderBotId: "ui",
        senderName: "UI",
        meta: {
          askUser: true,
          askUserQuestion: "已被本地忽略的卡片",
          askUserStatus: "dismissed",
        },
      },
      {
        seq: 40,
        id: "gm-40",
        senderType: "bot",
        senderBotId: "backend",
        senderName: "Backend",
        meta: {
          askUser: true,
          askUserQuestion: "新到达的未决卡",
          askUserStatus: "pending",
        },
      },
    ],
    lastUserMessageSeq: 41,
  })

  assert.deepEqual(
    merged.map((item) => item.seq),
    [20, 40]
  )
  assert.equal(
    countPendingAskUserMessages(
      [
        {
          seq: 30,
          senderType: "bot",
          meta: { askUser: true, askUserQuestion: "忽略", askUserStatus: "dismissed" },
        },
        {
          seq: 40,
          senderType: "bot",
          meta: { askUser: true, askUserQuestion: "新到达的未决卡", askUserStatus: "pending" },
        },
      ],
      41
    ).count,
    1
  )
  assert.equal(
    resolveNextFocusedPendingAskSeq({ items: merged, currentFocusedSeq: 30 }),
    40
  )
  assert.equal(
    resolveNextFocusedPendingAskSeq({ items: [{ seq: 20 }], currentFocusedSeq: 40 }),
    20
  )
  assert.equal(
    resolveNextFocusedPendingAskSeq({ items: [], currentFocusedSeq: 20 }),
    null
  )
})

test("Console 源码接入定向回绑、忽略出口、ask_updated SSE 与单行定位条", () => {
  const apiSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/lib/gateway-api.ts"), "utf8")
  const cardSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-ask-user-card.tsx"),
    "utf8"
  )
  const barSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-pending-ask-bar.tsx"),
    "utf8"
  )
  const viewSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/botgroups-view.tsx"),
    "utf8"
  )

  assert.match(apiSrc, /replyToAskSeq/)
  assert.match(apiSrc, /replyToAskId/)
  assert.match(apiSrc, /dismissBotGroupAsk/)
  assert.match(cardSrc, /botgroup-ask-dismiss-btn/)
  assert.match(cardSrc, /botgroup-ask-dismissed-card/)
  assert.match(barSrc, /botgroup-pending-ask-bar/)
  assert.match(barSrc, /待拍板 \(\$\{total\}\)/)
  assert.match(viewSrc, /es\.addEventListener\("ask_updated"/)
  assert.match(viewSrc, /alreadyResolved/)
  assert.match(viewSrc, /<BotGroupPendingAskBar/)
})

test("普通发送精确核销旧 pending 卡和定位条，保留并行卡与新增卡", () => {
  const meta = { askUser: true, askUserQuestion: "拍板", askUserStatus: "pending" }
  const a = { seq: 10, senderType: "bot", meta }
  const b = { ...a, seq: 11 }
  const base = { messages: [a, b], lastUserMessageSeq: 0 }
  const statsPendingAsks = mergeBotGroupPendingAsks(base)
  assert.equal(statsPendingAsks.length, 2)
  assert.deepEqual(mergeBotGroupPendingAsks({ ...base, statsPendingAsks: [] }), [])
  assert.deepEqual(mergeBotGroupPendingAsks({
    ...base, statsPendingAsks: [], statsLatestSeq: 10,
  }).map((item) => item.seq), [11])
  for (const marker of [{ resolvedAskSeqs: [10] }, { replyToAskSeq: 10 }]) {
    const reply = { seq: 12, senderType: "user", content: "执行", meta: marker }
    const messages = [a, b, reply]
    const state = resolveBotGroupAskCardState({ msg: a, messages })
    assert.equal(state.status, "resolved")
    assert.equal(state.resolvedBySeq, 12)
    assert.equal(state.matchedReply, "执行")
    const patched = settleBotGroupAskCards([a, b], reply)
    assert.equal(patched[0].meta.askUserStatus, "resolved")
    assert.equal(patched[1], b)
    for (const page of [messages, patched, [reply]]) {
      assert.deepEqual(mergeBotGroupPendingAsks({
        messages: page, statsPendingAsks, lastUserMessageSeq: 12,
      }).map((item) => item.seq), [11])
    }
  }
})
