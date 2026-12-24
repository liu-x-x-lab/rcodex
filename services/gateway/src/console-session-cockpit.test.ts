import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cockpitContextUsage, hasSessionUsage, tokenSegments } from "./console-assets/console-session-cockpit.js";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

test("只有有效的用量或可计算的上下文占用才显示用量入口", () => {
  for (const value of [null, {}, { totalTokens: 0 }, { modelContextWindow: 128000 }, { totalTokens: -1 }]) {
    assert.equal(hasSessionUsage(value), false);
  }
  for (const value of [{ totalTokens: 123 }, { totalInputTokens: 7 }, { lastEventTokens: 10, modelContextWindow: 100 }]) {
    assert.equal(hasSessionUsage(value), true);
  }
});

test("输入缓存与推理输出只计一次，异常的子计数不超过所属总量", () => {
  assert.deepEqual(tokenSegments({
    totalInputTokens: 1000, totalCachedInputTokens: 400, totalOutputTokens: 300, totalReasoningOutputTokens: 120,
  }).map((segment) => segment.value), [600, 400, 180, 120]);
  assert.deepEqual(tokenSegments({
    totalInputTokens: 3, totalCachedInputTokens: 90, totalOutputTokens: 2, totalReasoningOutputTokens: 6,
  }).map((segment) => segment.value), [0, 3, 0, 2]);
});

test("上下文只取最近请求，不用整轮或累计消耗替代", () => {
  assert.deepEqual(cockpitContextUsage({ lastTokens: 529606, lastEventTokens: 145042, modelContextWindow: 258400 }),
    { usedTokens: 145042, windowTokens: 258400, percentage: 56 });
  assert.equal(cockpitContextUsage({ lastTokens: 529606, modelContextWindow: 258400 }), null);
  assert.equal(cockpitContextUsage({ lastEventTokens: 18607, modelContextWindow: 262144 })?.percentage, 7);
});

test("移除跨轮汇总和重复板块，但保留原有消息计划、逐轮改动及 Git 入口", () => {
  const html = readFileSync(new URL("./console-assets/index.html", import.meta.url), "utf8");
  const main = readConsoleCoreJs();
  for (const key of ["details", "usage", "pending", "git", "files"]) assert.match(html, new RegExp(`data-session-tool="${key}"`));
  for (const id of ["sessionChangesSection", "sessionCockpitVerificationSection", "sessionCockpitActivitySection",
    "sessionCockpitPlanSection", "sessionCockpitMetricsSection", "sessionRuntimePanel"]) assert.ok(!html.includes(`id="${id}"`), id);
  assert.match(html, /id="sessionPlanPanel"/);
  assert.match(main, /appendSessionTurnFileList\(stage, view\)/);
});
