import assert from "node:assert/strict";
import test from "node:test";
import { TurnSpeedTracker, type TurnSpeedMetrics } from "./turn-speed-tracker.js";

function readSpeed(payload: ReturnType<TurnSpeedTracker["observe"]>): TurnSpeedMetrics | undefined {
  return (payload.jsonPayload?.tokenUsage as { turnSpeed?: TurnSpeedMetrics } | undefined)?.turnSpeed;
}

test("TurnSpeedTracker 多步工具调用采用排除法：精准扣除工具与嵌套审批，保留静默思考与工具参数生成耗时", () => {
  const tracker = new TurnSpeedTracker();
  // t=0 启动轮次
  tracker.observe({ sessionId: "s1", stream: "event", eventType: "turn/started", chunk: "", jsonPayload: { turnId: "t1" } }, 0);
  // t=9000 单条思考 delta（9s 思考+参数生成，旧算法曾误算为 0ms）
  tracker.observe({ sessionId: "s1", stream: "stdout", eventType: "item/reasoning/textDelta", chunk: "think", jsonPayload: { turnId: "t1" } }, 9000);
  // t=10000 工具 1 开始，中间嵌套审批（10500 -> 11500），工具 1 于 t=12000 完成（有效非模型耗时 2000ms，不能重复扣审批）
  tracker.observe({ sessionId: "s1", stream: "event", eventType: "item/started", chunk: "", jsonPayload: { turnId: "t1", item: { id: "tool-1", type: "commandExecution" } } }, 10000);
  tracker.observeWaitEvent("s1", "start", "approval:ap-1", 10500);
  tracker.observeWaitEvent("s1", "end", "approval:ap-1", 11500);
  tracker.observe({ sessionId: "s1", stream: "event", eventType: "item/completed", chunk: "", jsonPayload: { turnId: "t1", item: { id: "tool-1", type: "commandExecution" } } }, 12000);
  // t=17000 并行工具 2(17000->20000) 与工具 3(18000->22000)，并集耗时 = 5000ms（不是 3000+4000=7000ms）
  tracker.observe({ sessionId: "s1", stream: "event", eventType: "item/started", chunk: "", jsonPayload: { turnId: "t1", item: { id: "tool-2", type: "commandExecution" } } }, 17000);
  tracker.observe({ sessionId: "s1", stream: "event", eventType: "item/started", chunk: "", jsonPayload: { turnId: "t1", item: { id: "tool-3", type: "commandExecution" } } }, 18000);
  tracker.observe({ sessionId: "s1", stream: "event", eventType: "item/completed", chunk: "", jsonPayload: { turnId: "t1", item: { id: "tool-2", type: "commandExecution" } } }, 20000);
  tracker.observe({ sessionId: "s1", stream: "event", eventType: "item/completed", chunk: "", jsonPayload: { turnId: "t1", item: { id: "tool-3", type: "commandExecution" } } }, 22000);
  // 22000 -> 30000 静默隐藏思考 8s，然后 30000 -> 31000 吐出最终正文
  tracker.observe({ sessionId: "s1", stream: "stdout", eventType: "item/agentMessage/delta", chunk: "done", jsonPayload: { turnId: "t1" } }, 30000);
  tracker.observe({ sessionId: "s1", stream: "stdout", eventType: "item/agentMessage/delta", chunk: "!", jsonPayload: { turnId: "t1" } }, 31000);

  // t=32000 收到总 usage：整轮 32000ms - 非模型 7000ms = 25000ms，outputTokens=1000 -> 40.0 tok/s
  const enriched = tracker.observe({
    sessionId: "s1",
    stream: "stdout",
    eventType: "thread/tokenUsage/updated",
    chunk: "",
    jsonPayload: {
      turnId: "t1",
      tokenUsage: {
        mode: "delta",
        turnUsage: { inputTokens: 100000, outputTokens: 1000, reasoningOutputTokens: 500, totalTokens: 101000 },
      },
    },
  }, 32000);

  assert.deepEqual(readSpeed(enriched), {
    tokensPerSecond: 40,
    outputTokens: 1000,
    generationMs: 25000,
    toolCallCount: 3,
    totalMs: 32000,
    nonLlmMs: 7000,
    ttftMs: 9000,
  });
});

test("TurnSpeedTracker 单步纯聊天扣除 TTFT，而单步隐藏思考保留完整模型耗时避免虚高", () => {
  const tracker = new TurnSpeedTracker();
  // 场景 1：单步纯聊天（无工具、无隐藏思考）
  tracker.observe({ sessionId: "s-chat", stream: "event", eventType: "turn/started", chunk: "", jsonPayload: { turnId: "t1" } }, 1000);
  tracker.observe({ sessionId: "s-chat", stream: "stdout", eventType: "item/agentMessage/delta", chunk: "hello", jsonPayload: { turnId: "t1" } }, 1800);
  tracker.observe({ sessionId: "s-chat", stream: "stdout", eventType: "item/agentMessage/delta", chunk: " world", jsonPayload: { turnId: "t1" } }, 5800);
  const chatRes = tracker.observe({
    sessionId: "s-chat",
    stream: "stdout",
    eventType: "thread/tokenUsage/updated",
    chunk: "",
    jsonPayload: {
      turnId: "t1",
      tokenUsage: { mode: "delta", turnUsage: { outputTokens: 320, reasoningOutputTokens: 0 } },
    },
  }, 5900);
  // 纯解码 4000ms -> 80.0 tok/s，TTFT 800ms
  assert.deepEqual(readSpeed(chatRes), {
    tokensPerSecond: 80,
    outputTokens: 320,
    generationMs: 4000,
    toolCallCount: 0,
    totalMs: 4900,
    ttftMs: 800,
  });

  // 场景 2：单步隐藏思考（0 工具、思考 600 tok 但未发 reasoning delta，8s 后才吐 2s 正文）
  tracker.observe({ sessionId: "s-hidden", stream: "event", eventType: "turn/started", chunk: "", jsonPayload: { turnId: "t1" } }, 0);
  tracker.observe({ sessionId: "s-hidden", stream: "stdout", eventType: "item/agentMessage/delta", chunk: "ans", jsonPayload: { turnId: "t1" } }, 8000);
  tracker.observe({ sessionId: "s-hidden", stream: "stdout", eventType: "item/agentMessage/delta", chunk: "wer", jsonPayload: { turnId: "t1" } }, 10000);
  const hiddenRes = tracker.observe({
    sessionId: "s-hidden",
    stream: "stdout",
    eventType: "thread/tokenUsage/updated",
    chunk: "",
    jsonPayload: {
      turnId: "t1",
      tokenUsage: { mode: "delta", turnUsage: { outputTokens: 900, reasoningOutputTokens: 600 } },
    },
  }, 10000);
  // 必须使用完整模型耗时 10000ms（90.0 tok/s），而非误扣 8s 算出 450 tok/s
  assert.equal(readSpeed(hiddenRes)?.generationMs, 10000);
  assert.equal(readSpeed(hiddenRes)?.tokensPerSecond, 90);
});

test("TurnSpeedTracker 兼容 Claude Code（turnUsage 优先）与 Codex 累计模式", () => {
  const tracker = new TurnSpeedTracker();
  // Claude Code 单步场景
  tracker.observe({ sessionId: "s-cc", stream: "event", eventType: "turn/started", chunk: "", jsonPayload: { turnId: "t1" } }, 1000);
  tracker.observe({ sessionId: "s-cc", stream: "stdout", eventType: "item/agentMessage/delta", chunk: "a", jsonPayload: { turnId: "t1" } }, 1200);
  tracker.observe({ sessionId: "s-cc", stream: "stdout", eventType: "item/agentMessage/delta", chunk: "b", jsonPayload: { turnId: "t1" } }, 2200);
  const ccRes = tracker.observe({
    sessionId: "s-cc",
    stream: "stdout",
    eventType: "thread/tokenUsage/updated",
    chunk: "",
    jsonPayload: {
      turnId: "t1",
      tokenUsage: {
        mode: "delta",
        turnUsage: { inputTokens: 500, outputTokens: 55, totalTokens: 555 },
        last: { inputTokens: 500, outputTokens: 0, totalTokens: 500 },
      },
    },
  }, 2250);
  assert.equal(readSpeed(ccRes)?.outputTokens, 55);
  assert.equal(readSpeed(ccRes)?.tokensPerSecond, 55);

  // Codex 累计模式（两轮）
  tracker.observe({ sessionId: "s-cx", stream: "event", eventType: "turn/started", chunk: "", jsonPayload: { turnId: "t1" } }, 1000);
  tracker.observe({ sessionId: "s-cx", stream: "stdout", eventType: "item/agentMessage/delta", chunk: "x", jsonPayload: { turnId: "t1" } }, 1100);
  tracker.observe({ sessionId: "s-cx", stream: "stdout", eventType: "item/agentMessage/delta", chunk: "y", jsonPayload: { turnId: "t1" } }, 2100);
  const cx1 = tracker.observe({
    sessionId: "s-cx",
    stream: "stdout",
    eventType: "thread/tokenUsage/updated",
    chunk: "",
    jsonPayload: { turnId: "t1", tokenUsage: { total: { outputTokens: 100 }, last: {} } },
  }, 2150);
  assert.equal(readSpeed(cx1)?.tokensPerSecond, 100);
  tracker.observe({ sessionId: "s-cx", stream: "event", eventType: "turn/completed", chunk: "", jsonPayload: { turnId: "t1" } }, 2200);

  tracker.observe({ sessionId: "s-cx", stream: "event", eventType: "turn/started", chunk: "", jsonPayload: { turnId: "t2" } }, 3000);
  tracker.observe({ sessionId: "s-cx", stream: "stdout", eventType: "item/agentMessage/delta", chunk: "z", jsonPayload: { turnId: "t2" } }, 3200);
  tracker.observe({ sessionId: "s-cx", stream: "stdout", eventType: "item/agentMessage/delta", chunk: "w", jsonPayload: { turnId: "t2" } }, 5200);
  const cx2 = tracker.observe({
    sessionId: "s-cx",
    stream: "stdout",
    eventType: "thread/tokenUsage/updated",
    chunk: "",
    jsonPayload: { turnId: "t2", tokenUsage: { total: { outputTokens: 250 }, last: {} } },
  }, 5250);
  assert.equal(readSpeed(cx2)?.outputTokens, 150);
  assert.equal(readSpeed(cx2)?.tokensPerSecond, 75);
});

test("Codex 思考摘要计入首字，完成后尾包复用冻结时间且不污染下一轮", () => {
  const tracker = new TurnSpeedTracker();
  const emit = (eventType:string, at:number, turnId="t1", tokenUsage?:object) =>
    tracker.observe({sessionId:"s",stream:"event",eventType,chunk:"",jsonPayload:{turnId,tokenUsage}},at);
  emit("turn/started",1000);
  emit("item/reasoning/summaryTextDelta",1200);
  emit("item/reasoning/summaryTextDelta",2200);
  emit("turn/completed",2300);
  const usage = {total:{outputTokens:80,reasoningOutputTokens:80},last:{outputTokens:20}};
  const speed = readSpeed(emit("thread/tokenUsage/updated",2400,"t1",usage));
  assert.equal(speed?.ttftMs,200);
  assert.equal(speed?.totalMs,1300);
  assert.equal(speed?.tokensPerSecond,80);
  emit("turn/started",2500,"t2");
  assert.equal(readSpeed(emit("thread/tokenUsage/updated",2600,"t1",usage)),undefined);
  emit("item/agentMessage/delta",2800,"t2");
  assert.equal(readSpeed(emit("thread/tokenUsage/updated",3500,"t2",{total:{outputTokens:90}}))?.ttftMs,300);
});
