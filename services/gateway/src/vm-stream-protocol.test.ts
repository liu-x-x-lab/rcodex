import test from "node:test";
import assert from "node:assert/strict";
import { parseVmStreamFrame as parse, VmFrameCache, VmStreamSequence, type ScreenFrame } from "./vm/vm-stream-protocol.js";
const display = { width: 1280, height: 900 };
const frame: ScreenFrame = { type: "screen-frame", sessionId: "session-test", seq: 1,
  format: "jpeg", width: 1280, height: 900, dataBase64: "YWJj" };
const input = { type: "user-input", sessionId: "session-test", leaseId: "lease-test", seq: 1, event: { type: "type", text: "secret" } };
test("普通帧与合法用户输入可以解析", () => {
  assert.deepEqual(parse(frame, display), frame); assert.deepEqual(parse(input, display), input);
});
for (const [i, value] of [ { ...frame, sessionId: "../oops" }, { ...input, leaseId: "" },
  ...[0, -1, NaN, 1.1, Number.MAX_SAFE_INTEGER + 1].map(seq => ({ ...input, seq })),
  { ...input, event: { type: "screenshot" } }, { ...input, event: { type: "type", text: "x", log: true } },
  { ...frame, dataBase64: "" }, { ...frame, dataBase64: "!!!!" }, { ...frame, dataBase64: "YR==" },
  { ...frame, width: "1280" }, { ...frame, height: 1201 }, { ...frame, format: "png" },
  { ...frame, dataBase64: Buffer.alloc(1024 * 1024 + 1).toString("base64") },
  { type: "screen-state", sessionId: "session-test", seq: 1, state: "waiting_user", control: "agent" },
].entries()) test(`流拒绝非法字段 ${i}`, () => assert.throws(() => parse(value, display)));
test("画面允许跳帧，输入不允许跳号或重放", () => {
  const seq = new VmStreamSequence(); assert.equal(seq.accept(2), true); assert.equal(seq.accept(1), false);
  const inputs = new VmStreamSequence(); assert.equal(inputs.accept(2, true), false);
  assert.equal(inputs.accept(1, true), true); assert.equal(inputs.accept(1, true), false);
  assert.equal(inputs.accept(3, true), false); assert.equal(inputs.accept(2, true), true);
});
test("两帧有界缓存，敏感模式立即清空且不缓存", () => {
  const cache = new VmFrameCache(); for (let seq = 1; seq <= 100; seq++) cache.push({ ...frame, seq });
  assert.deepEqual(cache.snapshot().map(f => f.seq), [99, 100]);
  cache.setSensitive(true); cache.push({ ...frame, seq: 101 }); assert.deepEqual(cache.snapshot(), []);
  cache.setSensitive(false); cache.push({ ...frame, seq: 102 }); assert.equal(cache.snapshot().length, 1);
  const copy = cache.snapshot(); copy[0].dataBase64 = "secret"; assert.equal(cache.snapshot()[0].dataBase64, "YWJj");
});
test("输入确认使用输出序号及独立 inputSeq", () => {
  const ack = { type: "control-event", sessionId: "session-test", seq: 99, event: "input-ack", inputSeq: 3 };
  assert.deepEqual(parse(ack, display), ack); assert.throws(() => parse({ ...ack, inputSeq: 0 }, display));
});

test("硬上限大小的合法帧仍可解析，输入字段保持严格类型", () => {
  const large = { ...frame, dataBase64: Buffer.alloc(1024 * 1024).toString("base64") };
  assert.equal(parse(large, display).type, "screen-frame");
});

test("状态帧兼容人工提示并拒绝额外敏感字段", () => {
  const state = { type: "screen-state", sessionId: "session-test", seq: 1, state: "user_control", control: "user",
    sensitiveInput: true, reason: "需要登录" };
  assert.deepEqual(parse(state, display), state);
  assert.throws(() => parse({ ...state, password: "secret" }, display));
  assert.throws(() => parse({ ...state, sensitiveInput: "true" }, display));
});
