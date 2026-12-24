import assert from "node:assert/strict";
import test from "node:test";
import type { ServerMessage, SessionOutputPayload } from "./protocol.js";
import {
  failureReasonFromSessionEvents,
  finalAnswerFromSessionEvents,
  resolveSessionFailureReason,
} from "./session-final-answer.js";
import type { SessionTimelineEntry } from "./session-history.js";

function output(
  text: string,
  phase?: string,
  eventType = "item/completed",
): SessionTimelineEntry {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "session-1",
    timestamp: "2026-08-28T00:00:00.000Z",
    payload: {
      sessionId: "session-1",
      stream: "event",
      eventType,
      jsonPayload: {
        item: {
          type: "agentMessage",
          ...(phase ? { phase } : {}),
          text,
        },
      },
    },
  };
  return { message };
}

test("只返回最近的正式 final_answer 完成事件", () => {
  const result = finalAnswerFromSessionEvents([
    output("处理中", "commentary"),
    output("第一轮结论", "final_answer"),
    output("增量片段", "final_answer", "item/agentMessage/delta"),
    output("最终结论", "final_answer"),
  ]);
  assert.equal(result, "最终结论");
});

test("默认不把未标记阶段的历史消息当作正式回答", () => {
  const entries = [output("旧版回答")];
  assert.equal(finalAnswerFromSessionEvents(entries), undefined);
  assert.equal(finalAnswerFromSessionEvents(entries, {
    allowLegacyFallback: true,
  }), "旧版回答");
});

test("开启 allowLegacyFallback 时仍严格跳过 commentary 旁白且优先返回 final_answer", () => {
  assert.equal(
    finalAnswerFromSessionEvents([output("先查一下日志", "commentary")], {
      allowLegacyFallback: true,
    }),
    undefined,
  );
  assert.equal(
    finalAnswerFromSessionEvents(
      [output("无 phase 正常回复"), output("工具前旁白", "commentary")],
      { allowLegacyFallback: true },
    ),
    "无 phase 正常回复",
  );
  assert.equal(
    finalAnswerFromSessionEvents(
      [output("正式结论", "final_answer"), output("无 phase 尾随", undefined)],
      { allowLegacyFallback: true },
    ),
    "正式结论",
  );
});

function failureOutput(payload: Partial<Omit<SessionOutputPayload, "sessionId">>): SessionTimelineEntry {
  return {
    message: {
      type: "session-output",
      timestamp: "2026-08-28T00:00:00.000Z",
      payload: { sessionId: "session-1", stream: "event", ...payload },
    },
  };
}

test("失败原因优先结构化错误，同类倒序并跳过空消息", () => {
  const olderError = failureOutput({ eventType: "error", chunk: "旧错误" });
  const latestError = failureOutput({
    eventType: "error/antigravity",
    chunk: " \r\n ",
    jsonPayload: { error: { message: "  CLI\r\n  连接\t已中断  " }, message: "外层说明" },
  });
  const turnError = failureOutput({
    eventType: "turn/completed",
    jsonPayload: { turn: { error: { message: "本轮结束错误" } } },
  });
  const stderr = failureOutput({ stream: "stderr", chunk: "最新 stderr" });
  const emptyError = failureOutput({ eventType: "error", jsonPayload: { error: [], message: " " } });
  assert.equal(failureReasonFromSessionEvents([olderError, latestError, turnError, stderr, emptyError]), "CLI 连接 已中断");
  assert.equal(failureReasonFromSessionEvents([turnError, stderr, emptyError]), "本轮结束错误");
  assert.equal(failureReasonFromSessionEvents([stderr, emptyError]), "最新 stderr");
  assert.equal(failureReasonFromSessionEvents([output("普通输出", "final_answer"), emptyError]), undefined);
});

test("显式错误支持内外层消息、优先使用 chunk 并限制长度", () => {
  assert.equal(failureReasonFromSessionEvents([failureOutput({
    eventType: "error", jsonPayload: { error: { message: 42 }, message: "外层\n消息" },
  })]), "外层 消息");
  assert.equal(failureReasonFromSessionEvents([failureOutput({
    eventType: "error/test", chunk: `  ${"错".repeat(340)}\n`, jsonPayload: { message: "备选消息" },
  })]), "错".repeat(300));
});

test("重启提示优先于恢复失败说明和回合错误", () => {
  const entries = [failureOutput({ eventType: "error", chunk: "回合错误" })];
  const resumeFailureReason = "恢复失败";
  assert.match(resolveSessionFailureReason({ interruptionReason: "gateway_restart", resumeFailureReason }, entries) ?? "", /网关重启/);
  assert.equal(resolveSessionFailureReason({ resumeFailureReason }, entries), "恢复失败");
  assert.equal(resolveSessionFailureReason({}, entries), "回合错误");
});
