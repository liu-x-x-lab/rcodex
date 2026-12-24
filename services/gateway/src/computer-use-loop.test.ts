import test from "node:test";
import assert from "node:assert/strict";
import { computerFixture } from "./computer-use-test-fixture.test.js";
import { ComputerUseLoop } from "./computer-use/computer-use-loop.js";
import {
  COMPUTER_MODEL_SYSTEM_PROMPT,
  configuredComputerModel,
  extractAssistantMessageText,
  formatComputerModelPrompt,
  parseComputerModelJson,
} from "./computer-use/computer-use-http-model.js";
import { ComputerUseProviderAdapter, parseComputerDecision, type ComputerModelInput } from "./computer-use/computer-use-provider-adapter.js";
const display = { width: 1280, height: 900 };
test("三类Provider原生动作只能转换到白名单", () => {
  for (const raw of [ { type: "computer_call", action: { type: "click", x: 1, y: 2 } },
    { type: "tool_use", input: { action: "left_click", coordinate: [1, 2] } },
    { functionCall: { name: "computer_action", args: { type: "left_click", coordinate: [1, 2] } } } ])
    assert.deepEqual(parseComputerDecision(raw, display), { kind: "actions", actions: [{ type: "left_click", coordinate: [1, 2] }] });
  assert.throws(() => parseComputerDecision({ actions: Array(6).fill({ type: "screenshot" }) }, display));
  assert.throws(() => parseComputerDecision({ type: "computer_call", action: { type: "javascript", code: "secret" } }, display));
});
test("假模型完整循环先观察、执行动作再完成并回收", async () => {
  const f = computerFixture(); let calls = 0;
  try {
    const id = (await f.create()).body.sessionId, session = f.service.get("user-one", id).session;
    await session.start();
    const adapter = new ComputerUseProviderAdapter({ complete: async input => {
      assert.ok(input.frame.dataBase64); calls++;
      return calls === 1 ? { actions: [{ type: "left_click", coordinate: [1, 2] }] } : { type: "completed" };
    } }, display);
    await new ComputerUseLoop(session, adapter, { prompt: "test", providerId: "test", model: "test" }).run();
    assert.equal(session.snapshot().status, "completed"); assert.equal(f.destroyed(), 1);
    assert.deepEqual(f.actions, [{ type: "left_click", coordinate: [1, 2] }]);
  } finally { await f.service.shutdown(); }
});
test("人工接管中止模型请求，迟到模型结果不能越过交还epoch", async () => {
  const f = computerFixture(); let modelStarted!: () => void, resolve!: (v: unknown) => void;
  const started = new Promise<void>(r => { modelStarted = r; });
  try {
    const id = (await f.create()).body.sessionId, session = f.service.get("user-one", id).session; await session.start();
    const loop = new ComputerUseLoop(session, new ComputerUseProviderAdapter({ complete: async () => { modelStarted(); return new Promise(r => { resolve = r; }); } }, display),
      { prompt: "test", providerId: "test", model: "test" });
    const running = loop.run(); await started;
    await session.takeover("user-one"); assert.throws(() => session.observeAgent());
    resolve({ actions: [{ type: "type", text: "SHOULD_NOT_EXECUTE" }] });
    await loop.stop(); await running; assert.deepEqual(f.actions, []);
  } finally { await f.service.shutdown(); }
});

test("多轮循环携带最近 N 步动作记忆且提示词有界截断", async () => {
  const f = computerFixture();
  const seenInputs: ComputerModelInput[] = [];
  let turn = 0;
  try {
    const id = (await f.create()).body.sessionId, session = f.service.get("user-one", id).session;
    await session.start();
    const adapter = new ComputerUseProviderAdapter({
      complete: async input => {
        seenInputs.push(input);
        turn++;
        if (turn <= 6) {
          return {
            actions: [
              { type: "left_click", coordinate: [turn * 10, turn * 10] },
              { type: "type", text: `step-${turn}-` + "x".repeat(150) },
            ],
          };
        }
        return { type: "completed" };
      },
    }, display);
    await new ComputerUseLoop(session, adapter, { prompt: "完成登录页检查", providerId: "test", model: "test" }).run();
    assert.equal(session.snapshot().status, "completed");
    assert.equal(seenInputs.length, 7);
    assert.deepEqual(seenInputs[0].recentActions, []);
    assert.equal(seenInputs[1].recentActions?.length, 2);
    // 第 7 轮前累计执行了 12 个动作，recentActions 应截断保留最近 10 步
    assert.equal(seenInputs[6].recentActions?.length, 10);
    assert.equal(seenInputs[6].recentActions?.[0].turn, 2);
    assert.equal(seenInputs[6].recentActions?.[9].turn, 6);

    const promptTurn1 = formatComputerModelPrompt(seenInputs[0]);
    assert.equal(promptTurn1, "完成登录页检查");
    const promptTurn7 = formatComputerModelPrompt(seenInputs[6]);
    assert.match(promptTurn7, /Current turn: 7/);
    assert.match(promptTurn7, /\.\.\.\(truncated\)/);
  } finally { await f.service.shutdown(); }
});

test("agent_running 执行中途 DELETE/remove 不报 502 且清理句柄", async () => {
  let actionStarted!: () => void;
  const started = new Promise<void>(resolve => { actionStarted = resolve; });
  const cleanupFailures: string[] = [];
  const f = computerFixture(
    {
      execute: async (_action, signal) => {
        actionStarted();
        await new Promise<void>((_, reject) => {
          if (signal.aborted) return reject(new Error("aborted"));
          signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
      },
    },
    {
      modelFactory: () => ({
        complete: async () => ({ actions: [{ type: "left_click", coordinate: [10, 20] }] }),
      }),
      onCleanupFailure: id => cleanupFailures.push(id),
    },
  );
  try {
    const id = (await f.create()).body.sessionId;
    const startRes = await f.request(`/computer-use/sessions/${id}/start`, "POST");
    assert.equal(startRes.status, 200);
    await started;

    const delRes = await f.request(`/computer-use/sessions/${id}`, "DELETE");
    assert.equal(delRes.status, 200);
    assert.deepEqual(delRes.body, { sessionId: id, deleted: true });
    assert.equal(f.destroyed(), 1);
    assert.deepEqual(cleanupFailures, []);
    assert.throws(() => f.service.get("user-one", id), { code: "COMPUTER_USE_NOT_FOUND" });
  } finally { await f.service.shutdown(); }
});

test("任务进入 failed 终态后 DELETE/remove 与 shutdown 均幂等成功且不报 502", async () => {
  let failedNotified!: () => void;
  const notified = new Promise<void>(resolve => { failedNotified = resolve; });
  let modelMode: "fail" | "hang" = "fail";
  let hangStarted!: () => void;
  const hung = new Promise<void>(resolve => { hangStarted = resolve; });
  const cleanupFailures: string[] = [];
  const f = computerFixture(
    {},
    {
      modelFactory: () => ({
        complete: async (_input, signal) => {
          if (modelMode === "fail") throw new Error("upstream_error");
          hangStarted();
          return await new Promise((_, reject) => {
            signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
          });
        },
      }),
      onCleanupFailure: id => {
        cleanupFailures.push(id);
        if (cleanupFailures.length === 1) failedNotified();
      },
    },
  );
  try {
    // 1) failed 终态后调用 DELETE /remove 必须返回 200 并清理句柄
    const id1 = (await f.create()).body.sessionId;
    await f.request(`/computer-use/sessions/${id1}/start`, "POST");
    await notified;
    assert.equal(f.service.get("user-one", id1).session.snapshot().status, "failed");

    const delRes = await f.request(`/computer-use/sessions/${id1}`, "DELETE");
    assert.equal(delRes.status, 200);
    assert.deepEqual(delRes.body, { sessionId: id1, deleted: true });
    assert.throws(() => f.service.get("user-one", id1), { code: "COMPUTER_USE_NOT_FOUND" });

    // 2) 混合一个 failed 会话与一个 agent_running 会话时，shutdown() 正常完成并全部清理
    const id2 = (await f.create("gateway-one", "user-one")).body.sessionId;
    await f.request(`/computer-use/sessions/${id2}/start`, "POST");
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(f.service.get("user-one", id2).session.snapshot().status, "failed");

    modelMode = "hang";
    const id3 = (await f.create("gateway-two", "user-two")).body.sessionId;
    await f.request(`/computer-use/sessions/${id3}/start`, "POST", undefined, "user-two");
    await hung;

    await f.service.shutdown();
    assert.equal(f.destroyed(), 3);
    assert.throws(() => f.service.get("user-one", id2), { code: "COMPUTER_USE_NOT_FOUND" });
    assert.throws(() => f.service.get("user-two", id3), { code: "COMPUTER_USE_NOT_FOUND" });
  } finally { await f.service.shutdown(); }
});

test("真实模型解析容错：<think>、Markdown 围栏、分段数组与无害思考字段", () => {
  assert.match(COMPUTER_MODEL_SYSTEM_PROMPT, /1280x900/);
  assert.match(COMPUTER_MODEL_SYSTEM_PROMPT, /0\.\.1279/);
  assert.match(COMPUTER_MODEL_SYSTEM_PROMPT, /0\.\.899/);

  const msgText = extractAssistantMessageText({
    choices: [{
      message: {
        content: [
          { type: "text", text: "<think>先分析页面结构</think>\n```json\n" },
          { type: "text", text: '{"thought":"点击登录按钮","actions":[{"type":"left_click","coordinate":[640,450]}]}\n```' },
        ],
      },
    }],
  });
  const parsedJson = parseComputerModelJson(msgText);
  assert.deepEqual(parseComputerDecision(parsedJson, display), {
    kind: "actions",
    actions: [{ type: "left_click", coordinate: [640, 450] }],
  });

  assert.deepEqual(
    parseComputerDecision({ type: "actions", actions: [{ type: "screenshot" }] }, display),
    { kind: "actions", actions: [{ type: "screenshot" }] },
  );
  assert.deepEqual(
    parseComputerDecision({ note: "完成", type: "completed" }, display),
    { kind: "completed" },
  );
  assert.throws(() => parseComputerDecision({ actions: [{ type: "screenshot" }], command: "id" }, display));
  assert.throws(() => parseComputerModelJson("not json at all"));
});

test("configuredComputerModel 遇到 400 response_format 不支持时自动降级重试并记忆", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const fakeFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    bodies.push(body);
    if (body.response_format) {
      return new Response(JSON.stringify({ error: { message: "response_format json_object not supported" } }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({
      choices: [{
        message: {
          content: "说明文字\n```json\n{\"actions\":[{\"type\":\"left_click\",\"coordinate\":[120,240]}]}\n```",
        },
      }],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  const model = configuredComputerModel(
    {
      getAllProviders: () => [{
        id: "p1",
        name: "Vision Proxy",
        type: "openai-compatible",
        enabled: true,
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-secret",
        models: ["vision-1"],
      }] as never,
    },
    "p1",
    "vision-1",
    fakeFetch,
  );

  const frame = {
    type: "screen-frame" as const,
    sessionId: "s1",
    seq: 1,
    width: 1280,
    height: 900,
    format: "jpeg" as const,
    dataBase64: "YWJj",
  };

  // 第 1 轮：带 response_format 400 -> 自动去掉 response_format 重试成功
  const r1 = await model.complete({ prompt: "点登录", frame, providerId: "p1", model: "vision-1", turn: 1 }, new AbortController().signal);
  assert.deepEqual(r1, { actions: [{ type: "left_click", coordinate: [120, 240] }] });
  assert.equal(bodies.length, 2);
  assert.ok(bodies[0].response_format);
  assert.equal(bodies[1].response_format, undefined);

  // 第 2 轮：已记住上游不支持 json_object，直接跳过 response_format 一次命中
  const r2 = await model.complete({ prompt: "点登录", frame, providerId: "p1", model: "vision-1", turn: 2 }, new AbortController().signal);
  assert.deepEqual(r2, { actions: [{ type: "left_click", coordinate: [120, 240] }] });
  assert.equal(bodies.length, 3);
  assert.equal(bodies[2].response_format, undefined);
});
