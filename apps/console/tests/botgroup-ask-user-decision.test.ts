import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  buildAskOptionReplyText,
  isAskOptionDraftDirty,
  resolveAskMatchedDecisionSummary,
  switchAskOptionDraft,
} from "../src/lib/botgroup-ask-user-decision.ts"
import type { ParsedAskUserOption } from "../src/lib/botgroup-ask-user-parser.ts"

const OPTIONS: ParsedAskUserOption[] = [
  { key: "1", label: "推荐方案：卡内先选后发", isSubQuestion: false },
  { key: "2", label: "备选方案：仅回填底部输入框", isSubQuestion: false },
]

test("未手动改动草稿时切换预设选项无感替换为新模板", () => {
  const base1 = buildAskOptionReplyText(OPTIONS[0]!)
  assert.equal(isAskOptionDraftDirty(base1, base1), false)

  const res = switchAskOptionDraft({
    currentDraft: base1,
    currentBaseTemplate: base1,
    nextOption: OPTIONS[1]!,
  })
  assert.equal(res.status, "switched")
  if (res.status === "switched") {
    assert.equal(res.nextDraft, "选择方案 2：备选方案：仅回填底部输入框")
    assert.equal(res.nextBaseTemplate, "选择方案 2：备选方案：仅回填底部输入框")
  }
})

test("已补充末尾内容或保留前缀改写时切换选项保留用户补充仅替换方案前缀", () => {
  const base1 = buildAskOptionReplyText(OPTIONS[0]!)

  const appended = switchAskOptionDraft({
    currentDraft: `${base1}\n补充：不需要去除粘连逻辑`,
    currentBaseTemplate: base1,
    nextOption: OPTIONS[1]!,
  })
  assert.equal(appended.status, "switched")
  if (appended.status === "switched") {
    assert.equal(
      appended.nextDraft,
      "选择方案 2：备选方案：仅回填底部输入框\n补充：不需要去除粘连逻辑"
    )
  }

  const rewrittenWithPrefix = switchAskOptionDraft({
    currentDraft: "选择方案 1：按我的自定义方案执行并加单测",
    currentBaseTemplate: base1,
    nextOption: OPTIONS[1]!,
  })
  assert.equal(rewrittenWithPrefix.status, "switched")
  if (rewrittenWithPrefix.status === "switched") {
    assert.equal(
      rewrittenWithPrefix.nextDraft,
      "选择方案 2：按我的自定义方案执行并加单测"
    )
  }
})

test("全文重写不含原前缀时切换选项触发轻量内联确认而不静默清空草稿", () => {
  const base1 = buildAskOptionReplyText(OPTIONS[0]!)
  const res = switchAskOptionDraft({
    currentDraft: "两项一起按上述方案修复，不需要去除粘连逻辑",
    currentBaseTemplate: base1,
    nextOption: OPTIONS[1]!,
  })
  assert.equal(res.status, "confirm_needed")
  assert.equal(res.nextBaseTemplate, "选择方案 2：备选方案：仅回填底部输入框")
})

test("已拍板态摘要解析正确区分精确命中、含补充改写与纯自定义回复", () => {
  const exact = resolveAskMatchedDecisionSummary({
    options: OPTIONS,
    matchedReply: "选择方案 1：推荐方案：卡内先选后发",
  })
  assert.equal(exact.selectedKey, "1")
  assert.equal(exact.kind, "exact")
  assert.equal(exact.summaryText, "")

  const supplemented = resolveAskMatchedDecisionSummary({
    options: OPTIONS,
    matchedReply: "选择方案 1：推荐方案：卡内先选后发，补充：保留粘连逻辑",
  })
  assert.equal(supplemented.selectedKey, "1")
  assert.equal(supplemented.kind, "supplemented")
  assert.equal(supplemented.summaryText, "补充：保留粘连逻辑")

  const custom = resolveAskMatchedDecisionSummary({
    options: OPTIONS,
    matchedReply: "直接按原方案微调并补充单测",
  })
  assert.equal(custom.selectedKey, null)
  assert.equal(custom.kind, "custom")
  assert.equal(custom.summaryText, "直接按原方案微调并补充单测")
})

test("BotGroupAskUserCard 实现高频单点直发与右侧铅笔编辑入框能力", () => {
  const cardPath = path.resolve(
    import.meta.dirname,
    "../src/components/botgroup-ask-user-card.tsx"
  )
  const src = fs.readFileSync(cardPath, "utf8")

  // 主选项整行改为单点直接发送（含未发送草稿保护），保留防连点与直发标识
  assert.match(src, /onClick=\{\(\) => handlePrimaryOptionClick\(option\)\}/)
  assert.match(src, /data-testid=\{`botgroup-ask-quick-send-\$\{option\.key\}`\}/)
  assert.match(src, /title="点击直接发送确认"/)
  // 右侧独立「编辑」按钮调用 handleSelectOption 并阻止冒泡
  assert.match(src, /data-testid=\{`botgroup-ask-edit-\$\{option\.key\}`\}/)
  assert.match(src, /e\.stopPropagation\(\)\s*handleSelectOption\(option\)/)
  assert.match(src, /title="编辑后再发送"/)
  // 完整保留卡内原地编辑、草稿切换保护及已拍板摘要
  assert.match(src, /data-testid="botgroup-ask-inline-editor"/)
  assert.match(src, /data-testid="botgroup-ask-selected-input"/)
  assert.match(src, /data-testid="botgroup-ask-selected-send-btn"/)
  assert.match(src, /data-testid="botgroup-ask-switch-guard"/)
  assert.match(src, /data-testid="botgroup-ask-resolved-summary"/)
  // 不再渲染底部冗余操作提示 Footer
  assert.doesNotMatch(src, /CardFooter/)
})

test("Console 补充回复预填绑定 replyToAskSeq / replyToAskId 并支持展示、取消与重置", () => {
  const rowSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, "../src/components/botgroup-message-row.tsx"),
    "utf8"
  )
  const viewSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, "../src/views/botgroups-view.tsx"),
    "utf8"
  )

  // 行组件回填时绑定目标卡片 seq / id / senderName / question
  assert.match(rowSrc, /onPrefillAskUserReply\(draftText,\s*\{[\s\S]*?seq:\s*msg\.seq[\s\S]*?id:\s*msg\.id/)
  // 视图层保存按群草稿绑定、支持覆盖、提示条与取消关联按钮
  assert.match(viewSrc, /data-testid="botgroup-ask-reply-binding-bar"/)
  assert.match(viewSrc, /data-testid="botgroup-ask-reply-clear-btn"/)
  assert.match(viewSrc, /replyTarget\?:\s*PendingAskReplyTarget/)
  assert.match(viewSrc, /replyToAskSeq:\s*item\.replyTarget\.seq/)
  assert.match(viewSrc, /replyToAskId:\s*item\.replyTarget\.id/)
  assert.match(viewSrc, /applyAskReceipt\(item\.groupId,\s*resp,\s*item\.replyTarget\?\.seq\)/)
})
