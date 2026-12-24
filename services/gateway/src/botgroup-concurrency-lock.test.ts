import assert from "node:assert/strict";
import test from "node:test";
import { BotGroupConcurrencyGate } from "./botgroup/botgroup-concurrency-lock.js";

test("BotGroupConcurrencyGate 同时限制单 Bot 与全局并发，并支持热更新唤醒", async () => {
  const gate = new BotGroupConcurrencyGate({ maxPerBotConcurrency: 1, maxGlobalConcurrency: 2 });
  assert.equal(await gate.acquire("bot-a"), true);
  assert.equal(await gate.acquire("bot-b"), true);

  let released = false;
  const waiting = gate.acquire("bot-a").then((acquired) => {
    released = acquired;
    return acquired;
  });
  await Promise.resolve();
  assert.deepEqual(gate.inspectBot("bot-a"), { active: 1, queued: 1 });

  gate.setLimits({ maxPerBotConcurrency: 2, maxGlobalConcurrency: 3 });
  assert.equal(await waiting, true);
  assert.equal(released, true);
  assert.equal(gate.activeGlobalCount, 3);

  gate.setLimits({ maxGlobalConcurrency: 1 });
  assert.equal(gate.activeGlobalCount, 3, "调低限制不能打断已获取的在途回合");
  gate.release(" bot-a ");
  gate.release("bot-a");
  gate.release("bot-b");
  assert.equal(gate.activeGlobalCount, 0);
});

test("BotGroupConcurrencyGate 的 AbortSignal 退队不泄漏计数", async () => {
  const gate = new BotGroupConcurrencyGate({ maxPerBotConcurrency: 1, maxGlobalConcurrency: 1 });
  assert.equal(await gate.acquire("bot-a"), true);
  const controller = new AbortController();
  const waiting = gate.acquire("bot-b", controller.signal);
  controller.abort();
  assert.equal(await waiting, false);
  assert.deepEqual(gate.inspectBot("bot-b"), { active: 0, queued: 0 });
  gate.release("bot-a");
  assert.equal(gate.activeGlobalCount, 0);
});
