import test from "node:test";
import assert from "node:assert/strict";
import { applyServerMessageToLiveActivity, sanitizeLivePreview } from "./botgroup/botgroup-live.js";
import type { BotGroupLiveMemberActivity } from "./botgroup/botgroup-types.js";
import type { ServerMessage } from "./protocol.js";

function fixture() {
  const activity: BotGroupLiveMemberActivity = {
    groupId: "g", botId: "b", botName: "成员", status: "running", label: "回复",
    startedAt: "now", updatedAt: "now",
  };
  const apply = (message: object) => applyServerMessageToLiveActivity(activity, message as ServerMessage, "now");
  const delta = (delta: string) => apply({ type: "session-output", payload: {
    eventType: "item/agentMessage/delta", jsonPayload: { delta },
  } });
  return { activity, apply, delta };
}

test("跨帧逐字符隐藏动作块，动作超过原始缓冲仍可继续输出正文", () => {
  const { activity, delta } = fixture();
  delta("进展\n");
  for (const part of [..."```botgroup-action\n", "秘密".repeat(3000), ..."参数\n```"]) {
    delta(part);
    assert.equal(activity.preview, "进展");
    assert.doesNotMatch(JSON.stringify(activity), /秘密|参数|botgroup-action/);
  }
  delta("\n完成");
  assert.equal(activity.preview, "进展\n\n完成");
});

test("时间线、旧事件及最终快照替换缓冲，空内容清除旧预览", () => {
  const { activity, apply, delta } = fixture();
  delta("旧正文");
  apply({ type: "session-timeline", payload: { items: [{ kind: "assistant-message", text: "  \n" }] } });
  assert.ok(!("preview" in activity));
  apply({ type: "session_event", event: { text: "新正文\n```botgroup-action\n隐藏" } });
  delta("更多");
  assert.equal(activity.preview, "新正文");
  apply({ type: "session-output", payload: { eventType: "item/completed",
    jsonPayload: { item: { type: "agentMessage", text: "[PASS]" } } } });
  assert.ok(!("preview" in activity));
  for (const text of ["", " \n", "…", "。！？", "```botgroup-action\n隐藏\n```", "```bot", "```"]) {
    assert.equal(sanitizeLivePreview(text), undefined);
  }
});

test("保留段落、内联代码和最新句，按码点限长并闭合代码块", () => {
  assert.equal(sanitizeLivePreview("开始  \r\n[PASS]\n\n\n结束 `a`"), "开始\n\n结束 `a`");
  assert.equal(sanitizeLivePreview("示例\n```ts\nlet x"), "示例\n```ts\nlet x\n```");
  const latest = "𠮷".repeat(650);
  assert.equal(sanitizeLivePreview("旧".repeat(120) + "。\n\n" + latest), "…" + latest);
  assert.equal(sanitizeLivePreview("旧".repeat(120) + "。" + latest), "…" + latest);
  assert.equal(sanitizeLivePreview("旧".repeat(120) + "\n" + latest), "…" + latest);
  assert.equal(sanitizeLivePreview("𠮷".repeat(721)), "…" + "𠮷".repeat(719));
});

test("长回合大量 delta 仅保留有界最新正文", () => {
  const { activity, delta } = fixture();
  for (let i = 0; i < 5000; i++) delta("连续输出正文");
  delta("结束");
  assert.equal([...activity.preview!].length, 720);
  assert.ok(activity.preview?.startsWith("…") && activity.preview.endsWith("结束"));
});
