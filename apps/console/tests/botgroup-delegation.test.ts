import assert from "node:assert/strict"
import test from "node:test"
import {
  findDelegationReply,
  findDelegationTerminal,
} from "../src/lib/botgroup-delegation.ts"
import type { BotGroupMessage } from "../src/lib/gateway-api.ts"

function message(input: Partial<BotGroupMessage> & Pick<BotGroupMessage, "seq">): BotGroupMessage {
  return {
    id: `m-${input.seq}`,
    groupId: "g1",
    seq: input.seq,
    senderType: "system",
    senderName: "群聊调度",
    kind: "stage_event",
    content: "状态",
    createdAt: "2026-12-11T00:00:00.000Z",
    ...input,
  }
}

test("委派终态按 dispatchSeq 与 botId 精确归属，并停止运行态", () => {
  const messages = [
    message({
      seq: 10,
      senderType: "bot",
      senderBotId: "lead",
      senderName: "Lead",
      kind: "chat",
      meta: { handoffs: [{ botId: "qa", task: "核对" }] },
    }),
    message({
      seq: 11,
      meta: {
        botId: "dev",
        handoffTerminal: "failed",
        sourceMessageSeqs: [10],
      },
    }),
    message({
      seq: 12,
      meta: {
        botId: "qa",
        handoffTerminal: "failed",
        sourceMessageSeqs: [10],
      },
    }),
  ]

  const terminal = findDelegationTerminal(10, "qa", "测试", messages)
  assert.equal(terminal?.status, "failed")
  assert.equal(terminal?.message.seq, 12)
  assert.equal(findDelegationReply(10, "qa", "测试", messages), undefined)
  assert.equal(findDelegationTerminal(10, "dev", "研发", messages)?.status, "failed")
})

test("不同派发序号的终态不会串入旧委派卡", () => {
  const messages = [
    message({
      seq: 20,
      meta: {
        botId: "qa",
        handoffTerminal: "skipped",
        sourceMessageSeqs: [19],
      },
    }),
  ]
  assert.equal(findDelegationTerminal(18, "qa", "测试", messages), undefined)
})
