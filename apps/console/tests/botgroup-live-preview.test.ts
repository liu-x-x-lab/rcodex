import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

function source(path: string) {
  return readFileSync(new URL("../src/" + path, import.meta.url), "utf8")
}

test("群消息仅展示正式进度，实时状态集中在底部执行卡", () => {
  const view = source("views/botgroups-view.tsx")
  assert.doesNotMatch(view, /BotGroupLivePreviewRow|previewFrame|frame\.rows/)
  assert.match(view, /msg\.kind === "bot_progress"/)
  assert.match(view, /<BotGroupLiveWorkCards/)
})

test("成员流水原位展示全部步骤，文本占满可用宽度并换行", () => {
  const cards = source("components/botgroup-mention-ui.tsx").split("function LiveSteps(")[1]!.split("export function BotGroupDispatchStatusCapsule")[0]!
  assert.doesNotMatch(cards, /<Dialog|steps\.slice\(|查看全部|focusActivity\.preview/)
  assert.match(cards, /steps\.map\(/)
  assert.match(cards, /overflow-y-auto/)
  assert.match(cards, /flex-col-reverse/)
  const row = source("components/trace-step-utils.tsx").split("export function TraceLiveStepRow(")[1]!
  assert.match(row, /flex-1/)
  assert.match(row, /whitespace-pre-wrap \[overflow-wrap:anywhere\]/)
  assert.doesNotMatch(row, /truncate|Tooltip/)
})
