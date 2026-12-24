import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { reconcileConsoleSessionSnapshot } from "./console-assets/console-session-state-reconcile.js";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

function fullSessionSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    id: "session-runtime",
    status: "running",
    command: "codex",
    args: [],
    prompt: "检查运行配置",
    lastUpdatedAt: "2026-10-09T01:00:02.000Z",
    ...overrides,
  };
}

test("Console 完整会话省略运行配置字段时清除旧覆盖值", () => {
  const current = fullSessionSnapshot({
    modelOverride: "gpt-6-sol",
    reasoningEffort: "ultra",
    serviceTier: "fast",
    lastUpdatedAt: "2026-10-09T01:00:01.000Z",
  });
  const result = reconcileConsoleSessionSnapshot(current, fullSessionSnapshot());

  assert.equal(result.modelOverride, null);
  assert.equal(result.reasoningEffort, null);
  assert.equal(result.serviceTier, null);
});

test("Console 部分会话更新保留已确认运行配置", () => {
  const current = fullSessionSnapshot({
    modelOverride: "gpt-6-sol",
    reasoningEffort: "ultra",
    serviceTier: "fast",
  });
  const result = reconcileConsoleSessionSnapshot(current, {
    id: current.id,
    status: "completed",
  });

  assert.equal(result.status, "completed");
  assert.equal(result.modelOverride, "gpt-6-sol");
  assert.equal(result.reasoningEffort, "ultra");
  assert.equal(result.serviceTier, "fast");
});

test("Console 较旧完整会话不能清除较新运行配置", () => {
  const current = fullSessionSnapshot({
    modelOverride: "gpt-6-sol",
    reasoningEffort: "ultra",
    serviceTier: "fast",
  });
  const incoming = fullSessionSnapshot({
    lastUpdatedAt: "2026-10-09T01:00:01.000Z",
  });

  assert.equal(reconcileConsoleSessionSnapshot(current, incoming), current);
});

test("Console 首次收到或切换到完整会话时补齐空运行配置", () => {
  const incoming = fullSessionSnapshot();
  for (const current of [null, fullSessionSnapshot({ id: "other-session" })]) {
    const result = reconcileConsoleSessionSnapshot(current, incoming);
    assert.equal(result.id, incoming.id);
    assert.equal(result.modelOverride, null);
    assert.equal(result.reasoningEffort, null);
    assert.equal(result.serviceTier, null);
  }
});

test("Console 会话快照拒绝较旧运行态覆盖终态", () => {
  const current = {
    id: "session-a",
    status: "completed",
    title: "保留标题",
    lastUpdatedAt: "2026-09-27T01:00:02.000Z",
    lastTurnFinishedAt: "2026-09-27T01:00:02.000Z",
  };
  const incoming = {
    id: "session-a",
    status: "running",
    activeTurnId: "turn-old",
    lastUpdatedAt: "2026-09-27T01:00:01.000Z",
    lastTurnStartedAt: "2026-09-27T01:00:00.000Z",
  };

  assert.equal(reconcileConsoleSessionSnapshot(current, incoming), current);
});

test("Console 会话快照只有明确的新 turn 才能从终态进入运行态", () => {
  const current = {
    id: "session-a",
    status: "completed",
    title: "保留标题",
    lastUpdatedAt: "2026-09-27T01:00:02.000Z",
    lastTurnFinishedAt: "2026-09-27T01:00:02.000Z",
  };
  const stale = {
    id: "session-a",
    status: "running",
    activeTurnId: "turn-old",
    lastUpdatedAt: "2026-09-27T01:00:03.000Z",
    lastTurnStartedAt: "2026-09-27T01:00:00.000Z",
  };
  const nextTurn = {
    id: "session-a",
    status: "running",
    activeTurnId: "turn-new",
    lastUpdatedAt: "2026-09-27T01:00:03.000Z",
    lastTurnStartedAt: "2026-09-27T01:00:03.000Z",
  };

  assert.equal(reconcileConsoleSessionSnapshot(current, stale), current);
  const result = reconcileConsoleSessionSnapshot(current, nextTurn);
  assert.notEqual(result, current);
  assert.equal(result.status, "running");
  assert.equal(result.activeTurnId, "turn-new");
  assert.equal(result.title, "保留标题");
});

test("Console 详情所有异步 session 写入口使用统一对账", () => {
  const source = readConsoleCoreJs();

  assert.match(
    source,
    /import \{ reconcileConsoleSessionSnapshot \} from "\.\/console-session-state-reconcile\.js\?v=console-session-state-20260927-console-runtime-config-20261009-schedule-recovery-20261020"/,
  );
  assert.match(
    source,
    /tab\.session = reconcileConsoleSessionSnapshot\(tab\.session, session\)/,
  );
  assert.match(
    source,
    /tab\.session = reconcileConsoleSessionSnapshot\(tab\.session, workbench\.session\)/,
  );
  assert.match(
    source,
    /tab\.session = reconcileConsoleSessionSnapshot\(tab\.session, message\.payload\.session\)/,
  );
});
