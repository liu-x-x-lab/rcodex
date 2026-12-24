import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

test("Console 群聊发送支持 0ms 乐观消息、路由唤醒胶囊、13s 防假转圈与失败原地重试", () => {
  const gatewayApiSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/lib/gateway-api.ts"),
    "utf8"
  )
  const mentionUiSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-mention-ui.tsx"),
    "utf8"
  )
  const viewSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/botgroups-view.tsx"),
    "utf8"
  )

  // 1. gatewayApi.sendBotGroupMessage 完整暴露 userMessage / routedBotIds / steeredBotIds 返回契约
  const send = gatewayApiSrc.split("sendBotGroupMessage:")[1]?.split("}>(")[0] ?? ""
  assert.match(send, /mentions\?: string\[\]/)
  assert.match(send, /userMessage\?: BotGroupMessage/)
  assert.match(send, /routedBotIds\?: string\[\]/)
  assert.match(send, /steeredBotIds\?: string\[\]/)

  // 2. 乐观气泡与过渡胶囊组件具备明确测试锚点与交互动作
  assert.match(mentionUiSrc, /export function BotGroupDispatchStatusCapsule/)
  assert.match(mentionUiSrc, /data-testid="botgroup-dispatch-capsule"/)
  assert.match(mentionUiSrc, /data-testid="botgroup-dispatch-spinner"/)
  assert.match(mentionUiSrc, /export function BotGroupPendingUserMessageRow/)
  assert.match(mentionUiSrc, /正在上传附件…/)
  assert.match(mentionUiSrc, /发送中…/)
  assert.match(mentionUiSrc, /重试/)
  assert.match(mentionUiSrc, /编辑/)

  // 3. 视图状态机串接 0ms 入列、即时合入落盘消息、13s 超时兜底止转及 liveActivities 无缝交棒
  assert.match(viewSrc, /setPendingOutbound\(\(prev\) => \[\.\.\.prev, outboundItem\]\)/)
  assert.match(viewSrc, /item\.handles\.length > 0 \? item\.handles : undefined/)
  assert.match(viewSrc, /applyAskReceipt\(item\.groupId, resp, item\.replyTarget\?\.seq\)/)
  assert.match(viewSrc, /const reply = resp\.userMessage/)
  assert.match(viewSrc, /mergeBotGroupMessages\(settleBotGroupAskCards\(prev, reply, targetSeq\), \[reply\]\)/)
  assert.match(viewSrc, /13_000/)
  assert.match(viewSrc, /已派发，正在唤醒/)
  assert.match(viewSrc, /已送达，暂未收到实时状态 · 点此刷新/)
  assert.match(viewSrc, /liveActivities\.length > 0 \? \(\s*<BotGroupLiveWorkCards/)
})
