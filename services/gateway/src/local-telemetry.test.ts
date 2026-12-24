import { LocalCliHistoryIndexer } from "./local-telemetry/local-cli-history-indexer.js";
import { MAX_INDEX_BYTES, loadIndex, saveIndex, type IndexedFile } from "./local-telemetry/local-history-checkpoint.js";

import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { appendFile, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { LocalReader, identify, roots } from "./local-telemetry/local-cli-telemetry-readers.js";
import { handleLocalTelemetrySettingsRoute } from "./local-telemetry/local-telemetry-settings-route.js";
import { PluginTelemetryService } from "./user-plugins/telemetry-service.js";
import { hash, type LocalCliUsageStep } from "./local-telemetry/local-cli-telemetry-types.js";

async function fixture(t: TestContext, empty = false) {
  const home = await realpath(await mkdtemp(resolve(".local-test-")));
  const before = { ...process.env };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  delete process.env.GATEWAY_LOCAL_CLI_TELEMETRY;
  process.env.RCODEX_GATEWAY_ENV = join(home, "gateway.env");
  const dir = join(roots()[1]!, "project");
  if (!empty) await mkdir(dir, { recursive: true });
  t.after(async () => {
    for (const key of ["HOME", "USERPROFILE", "RCODEX_GATEWAY_ENV", "GATEWAY_LOCAL_CLI_TELEMETRY"]) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
    await rm(home, { recursive: true, force: true });
  });
  return { home, dir, file: join(dir, "external-123.jsonl") };
}
const line = (id: string, sessionId = "external-123") => JSON.stringify({
  type: "assistant", message: { id, model: "claude-test", content: "PRIVATE_EMAIL@example.org", usage: {
    input_tokens: 8, cache_creation_input_tokens: 2, cache_read_input_tokens: 5, output_tokens: 4,
  } }, timestamp: new Date().toISOString(), sessionId, durationMs: 2000,
}) + "\n";

test("白名单拒绝文件、祖先软链和非日志路径", async t => {
  const { home, dir, file } = await fixture(t);
  const outside = join(home, "other.jsonl");
  await writeFile(outside, line("secret"));
  await symlink(outside, file);
  await symlink(home, join(dir, "link"), "dir");
  const reader = new LocalReader();
  for (const path of [outside, file, join(dir, "link", "other.jsonl")]) {
    assert.equal(await reader.read(path, assert.fail), false);
  }
  assert.equal(reader.size, 0);
  assert.equal(identify(join(home, ".gemini/antigravity-other/brain/anything/.system_generated/logs/transcript.jsonl")), undefined);
});

test("字节游标处理半行、超长行、截断、轮转、2 MiB 追赶和 500 文件上限", async t => {
  const { dir, file } = await fixture(t);
  const reader = new LocalReader();
  const steps: LocalCliUsageStep[] = [];
  const read = () => reader.read(file, s => steps.push(s));
  await writeFile(file, line("α").trimEnd());
  await read();
  assert.equal(steps.length, 0);
  await appendFile(file, "\n" + "x".repeat(2200000) + "\n" + line("β"));
  assert.equal(await read(), true);
  assert.equal(await read(), false);
  assert.equal(steps.length, 2);
  await writeFile(file, line("c"));
  await read();
  await rename(file, file + ".old");
  await writeFile(file, line("d"));
  await read();
  await read();
  assert.equal(steps.length, 4);
  for (let i = 0; i < 501; i++) {
    const path = join(dir, "session-" + i + ".jsonl");
    await writeFile(path, "");
    await reader.read(path, assert.fail);
  }
  assert.equal(reader.size, 500);
});

test("Codex 累计去重、Antigravity 离线步与脱敏", async t => {
  await fixture(t);
  const reader = new LocalReader();
  const steps: LocalCliUsageStep[] = [];
  const timestamp = new Date().toISOString();
  const id = "11111111-1111-1111-1111-111111111111";
  const dir = join(roots()[2]!, id, ".system_generated/logs");
  await mkdir(dir, { recursive: true });
  await mkdir(roots()[0]!, { recursive: true });
  const agy = join(dir, "transcript.jsonl");
  const rollout = join(roots()[0]!, "rollout-2026-12-17T10-01-01-" + id + ".jsonl");
  await writeFile(agy, JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 1, model: "gemini",
    created_at: timestamp, input_tokens: 4, cache_read_tokens: 2, output_tokens: 5, thought: "PRIVATE" }) + "\n");
  const event = JSON.stringify({ type: "event_msg", timestamp, payload: { type: "token_count",
    info: { total_token_usage: { total_tokens: 87 }, last_token_usage: {
      input_tokens: 10, cached_input_tokens: 5, output_tokens: 3, reasoning_output_tokens: 1,
    } } } }) + "\n";
  await writeFile(rollout, '{"type":"turn_context","payload":{"model":"/PRIVATE/path"}}\n' + event.repeat(2));
  for (const path of [agy, rollout]) await reader.read(path, s => steps.push(s));
  assert.deepEqual(steps.map(s => [s.engine, s.totalTokens, s.cachedInputTokens]), [["antigravity",11,2],["codex",13,5]]);
  assert.doesNotMatch(JSON.stringify(steps), /PRIVATE/);
});

test("回环门禁、实时启停、托管历史去重、500ms 合并、筛选与过期", async t => {
  const { home, file } = await fixture(t);
  let now = Date.now();
  const api = new PluginTelemetryService({ listSessions: () => [{
    id: "managed", provider: "claude-code", providerSessionId: "managed-123", pastProviderSessionIds: ["managed-456"],
    hiddenAt: "hidden",
  }], getProviders: () => [], now: () => now } as never);
  const events: unknown[] = [];
  api.tracker.onUsageUpdated(e => events.push(e));
  const envPath = join(home, "gateway.env");
  const call = async (method: string, body?: unknown, headers = {}, remoteAddress = "127.0.0.1", authorized = true) => {
    const res = { statusCode: 0, setHeader() {}, end() {} };
    await handleLocalTelemetrySettingsRoute({ req: { headers: { host: "localhost:8788",
      "content-type": "application/json", ...headers }, socket: { remoteAddress } } as never,
      res: res as never, method, pathname: "/console-api/system/local-telemetry", authorized,
      local: api.local, envPath, readBody: async () => body });
    return res.statusCode;
  };
  try {
    assert.equal(api.local.enabled, true);
    assert.equal(await call("PUT", { enabled: false }), 200);
    assert.equal(await call("GET"), 200);
    assert.equal(await call("GET", null, {}, "127.0.0.1", false), 401);
    assert.equal(await call("GET", null, {}, "192.168.0.1"), 403);
    for (const headers of [{ host: "remote" }, { origin: "https://remote" }, { "x-forwarded-for": "localhost" }]) {
      assert.equal(await call("PUT", { enabled: true }, headers), 403);
    }
    assert.equal(await call("PUT", {}, { "content-type": "text/plain" }), 415);
    assert.equal(await call("PUT", { enabled: "true" }), 400);
    assert.equal(await call("PUT", { enabled: true }), 200);
    assert.equal(api.local.enabled, true);
    await sleep(150);
    await writeFile(file, line("a") + line("a") + line("b", "managed-123") + line("c", "managed-456"));
    await appendFile(file, line("d"));
    for (let i = 0; i < 60 && !events.length; i++) await sleep(50);
    // 写入可能落在已开始的窗口内，实际计时边界由独立的虚拟时钟测试验证。
    assert.equal(events.length, 1);
    now = Date.now();
    const live = api.getLive({ sourceTypes: ["local"] });
    assert.deepEqual(live.activeTokens, { total: 38, input: 30, cachedInput: 10, output: 8, reasoning: 0 });
    assert.equal(live.sessions[0]?.currentTps, 2);
    assert.equal(live.sessions[0]?.sourceLabel, "本机");
    assert.equal(api.getLive({ sourceTypes: ["session"] }).sessions.length, 0);
    const requests = api.requests.getRecentRequests({ sourceType: "local" });
    assert.equal(requests.items.length, 2);
    assert.doesNotMatch(JSON.stringify({ requests, live, events }), /PRIVATE|external-123|managed-123|@example/);
    now += 16000;
    assert.equal(api.getLive().sessions[0]?.status, "idle");
    now += 600000;
    assert.equal(api.getLive().sessions.length, 0);
    await appendFile(file, line("e"));
    assert.equal(await call("PUT", { enabled: false }), 200);
    await sleep(600);
    assert.equal(events.length, 1);
    assert.equal(api.local.enabled, false);
    assert.match(await readFile(envPath, "utf8"), /GATEWAY_LOCAL_CLI_TELEMETRY=false/);
  } finally { api.local.setEnabled(false); }
});

test("空 HOME 首次创建 Claude 根目录后及时计入活跃用量，后续追加继续推送", async t => {
  const { home } = await fixture(t, true);
  const api = new PluginTelemetryService({ listSessions: () => [], getProviders: () => [] } as never);
  const events: number[] = [];
  api.tracker.onUsageUpdated(e => events.push(e.usage.total));
  const dir = join(home, ".claude/projects/qa");
  const file = join(dir, "external-123.jsonl");
  api.local.setEnabled(true);
  try {
    await sleep(1200);
    await mkdir(dir, { recursive: true });
    for (const i of [1, 2]) {
      const start = performance.now();
      await appendFile(file, line("event-" + i));
      while (events.length < i && performance.now() - start < 1500) await sleep(20);
      const elapsed = Math.round(performance.now() - start);
      t.diagnostic("第 " + i + " 条延迟 " + elapsed + "ms");
      assert.equal(events.length, i);
      assert.ok(elapsed <= 1500);
      assert.equal(api.getLive({ sourceTypes: ["local"] }).activeTokens.total, i * 19);
    }
  } finally { api.local.setEnabled(false); }
});

test("500ms 固定窗口合并写入，后续事件不推迟窗口截止时间", async t => {
  const { file } = await fixture(t);
  const api = new PluginTelemetryService({ listSessions: () => [], getProviders: () => [] } as never);
  const totals: number[] = [];
  api.tracker.onUsageUpdated(e => totals.push(e.usage.total));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const timers = t.mock.method(globalThis, "setTimeout");
  const windows = () => timers.mock.calls.filter(call => call.arguments[1] === 500).length;
  api.local.setEnabled(true);
  try {
    // 只推进防抖时钟，文件事件与异步读取使用真实事件循环。
    await writeFile(file, line("first"));
    // 初扫和监听注册并行，明确标记为启动后写入，避免文件系统时间精度导致漏采。
    const writtenAt = new Date(Date.now() + 1);
    await utimes(file, writtenAt, writtenAt);
    for (let i = 0; i < 100 && !windows(); i++) await sleep(10);
    assert.equal(windows(), 1);
    t.mock.timers.tick(300);
    await appendFile(file, line("second"));
    await sleep(50);
    assert.equal(windows(), 1);
    t.mock.timers.tick(199);
    await sleep(50);
    assert.deepEqual(totals, []);
    t.mock.timers.tick(1);
    for (let i = 0; i < 50 && !totals.length; i++) await sleep(20);
    assert.deepEqual(totals, [38]);
  } finally { api.local.setEnabled(false); }
});

test("历史扫描分批让出、重启跳过、追加半行恢复、跨文件去重和脱敏", async t => {
  const { home, dir, file } = await fixture(t);
  await Promise.all(Array.from({ length: 21 }, (_, i) => writeFile(join(dir, i + ".jsonl"), line("same"))));
  await writeFile(file, line("next").trimEnd());
  const first = new LocalCliHistoryIndexer(home);
  first.start();
  t.after(() => first.stop());
  await first.refresh();
  assert.equal(first.stats.read, 22);
  assert.ok(first.stats.yields >= 1);
  assert.equal(first.snapshot[0]?.totalTokens, 19);
  first.stop();
  const saved = await readFile(join(home, "local-telemetry-index.json"), "utf8");
  assert.doesNotMatch(saved, /PRIVATE_EMAIL|external-123|jsonl|project/);
  const second = new LocalCliHistoryIndexer(home);
  second.start();
  t.after(() => second.stop());
  await second.refresh();
  assert.equal(second.stats.skipped, 22);
  assert.equal(second.stats.read, 0);
  await appendFile(file, "\n");
  await second.refresh();
  assert.equal(second.stats.appended, 1);
  assert.equal(second.snapshot.reduce((n, row) => n + row.totalTokens, 0), 38);
});

test("索引限制 16 MiB，超限项留待重扫，拒绝加载超限文件", async t => {
  const { home } = await fixture(t);
  const path = join(home, "index.json");
  const events: IndexedFile["events"] = Array(2048).fill(["a".repeat(16), "local:claude:" + "b".repeat(16),
    Date.now(), "claude", 1, 0, 1, 0, 2]);
  const files = Array.from({ length: 120 }, (_, i) => ({ key: String(i).padStart(16, "0"),
    dev: 1, ino: i, size: 10, offset: 10, mtimeMs: 1, events }));
  await saveIndex(path, files, () => undefined, () => true);
  const data = await readFile(path);
  assert.ok(data.length <= MAX_INDEX_BYTES && data.length > 15 * 1024 * 1024);
  assert.ok(JSON.parse(data.toString()).files.length < files.length);
  await appendFile(path, Buffer.alloc(MAX_INDEX_BYTES - data.length + 1));
  assert.equal((await loadIndex(path, () => undefined)).size, 0);
});

test("插件汇总按日、模型与来源聚合，托管历史去重，关闭立即回退", async t => {
  const { home, file } = await fixture(t);
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  const entries = [0, 0, 5, 15, 70, 91].map((days, i) => {
    const row = JSON.parse(line(String(i)));
    const date = new Date(now);
    date.setDate(date.getDate() - days);
    row.timestamp = date.toISOString();
    if (i === 1) row.message.model = "claude-other";
    return JSON.stringify(row) + "\n";
  });
  await writeFile(file, entries.join(""));
  let changes = 0;
  const pastProviderSessionIds: string[] = [];
  process.env.GATEWAY_LOCAL_CLI_TELEMETRY = "false";
  const api = new PluginTelemetryService({ localHistoryDirectory: home, now: () => now.getTime(),
    onLocalHistoryChanged: () => changes++, getProviders: () => [],
    listSessions: () => [{ id: "managed", provider: "claude-code", pastProviderSessionIds,
      title: "managed", workspacePath: "/test", status: "completed" },
      { id: "empty", provider: "claude-code", title: "empty", workspacePath: "/test", status: "completed" }],
    getUsageLedgerSnapshot: () => ({ sessions: { managed: { rawTotalTokens: 10, totalTokens: 10 } }, hourlyBuckets: {} }),
    getTokenUsageSnapshot: () => ({ sessions: {} }), getUsageHistorySupplement: () => undefined,
  } as never);
  t.after(() => api.local.setEnabled(false));
  const history = api.local.history!;
  await history.refresh();
  assert.equal(history.stats.read, 0);
  api.local.setEnabled(true);
  await history.refresh(now.getTime());
  for (const period of ["yesterday", "this_week", "this_month"]) {
    assert.equal(api.getSummary({ period }).period, period);
  }
  assert.equal(api.getSummary({ period: "invalid" }).period, "7d");
  assert.equal(api.getSummary({ period: "yesterday" }).tokenBreakdown.rawTotalTokens, 0);
  for (const [period, count] of Object.entries({ today: 2, "7d": 3, "30d": 4, all: 5 })) {
    const summary = api.getSummary({ period });
    const local = summary.sourceBreakdown.find(row => row.id === "local");
    assert.equal(local?.rawTokens, count * 19);
    assert.equal(local?.sessionCount, 1);
    assert.equal(summary.sourceBreakdown.reduce((n, row) => n + row.sessionCount, 0), 2);
    assert.equal(summary.providerBreakdown.reduce((n, row) => n + row.sessionCount, 0), 2);
    assert.equal(summary.tokenBreakdown.rawTotalTokens, count * 19 + 10);
    assert.equal(summary.lifetimeRawTotalTokens, 105);
    assert.equal(summary.trend.reduce((n, row) => n + row.rawTokens, 0), count * 19);
    assert.equal(summary.dailyActivity.at(-1)?.sessionCount, 1);
    assert.equal(summary.rankings.models.filter(row => row.id.startsWith("claude-")).length, 2);
    assert.equal(summary.rankings.sessions.filter(row => row.id.startsWith("local:")).length, 1);
  }
  pastProviderSessionIds.push("external-123");
  assert.equal(api.getSummary().lifetimeRawTotalTokens, 10);
  pastProviderSessionIds.pop();
  api.local.setEnabled(false);
  assert.equal(changes, 2);
  assert.equal(api.getSummary().lifetimeRawTotalTokens, 10);
});

test("冷扫开始后写入的事件在签名未变时也保留，索引使用统一相对路径", async t => {
  const { home, file } = await fixture(t);
  const now = Date.now();
  await writeFile(file, JSON.stringify({ ...JSON.parse(line("active")), timestamp: new Date(now + 3000).toISOString() }) + "\n");
  const index = new LocalCliHistoryIndexer(home);
  t.after(() => index.stop());
  index.start();
  await index.refresh(now);
  assert.equal(index.snapshot[0]?.totalTokens, 19);
  await index.refresh(now + 30000);
  assert.equal(index.stats.skipped, 1);
  assert.equal(index.snapshot[0]?.totalTokens, 19);
  const saved = await loadIndex(join(home, "local-telemetry-index.json"), () => undefined);
  assert.ok(saved.has(hash(".claude/projects/project/external-123.jsonl")));
});

test("数据目录软链重启命中索引，索引文件软链仍拒绝", async t => {
  const { home, file } = await fixture(t);
  const dir = join(home, "data");
  const alias = join(home, "alias");
  await mkdir(dir);
  await symlink(dir, alias, "dir");
  await writeFile(file, line("checkpoint"));
  const first = new LocalCliHistoryIndexer(alias);
  t.after(() => first.stop());
  first.start();
  await first.refresh();
  first.stop();
  const second = new LocalCliHistoryIndexer(alias);
  t.after(() => second.stop());
  second.start();
  await second.refresh();
  assert.equal(second.stats.read, 0);
  assert.equal(second.stats.skipped, 1);
  assert.equal(second.snapshot[0]?.totalTokens, 19);
  const link = join(alias, "link.json");
  await symlink(join(dir, "local-telemetry-index.json"), link);
  assert.equal((await loadIndex(link, () => undefined)).size, 0);
});

test("快切开关解绑旧扫描，旧任务返回不影响新任务或触发重复发布", async t => {
  const { home, file } = await fixture(t);
  await writeFile(file, line("restart"));
  let changes = 0;
  const index = new LocalCliHistoryIndexer(home, () => changes++);
  t.after(() => index.stop());
  index.start();
  const old = index.refresh();
  index.stop();
  index.start();
  const current = index.refresh();
  assert.notEqual(old, current);
  await old;
  assert.equal(index.refresh(), current);
  await current;
  assert.equal(changes, 2);
  assert.equal(index.snapshot[0]?.totalTokens, 19);
});

test("本机 CLI 保持五秒后按余弦衰减，重复读取不改变原始速率", () => {
  const now = Date.now();
  const { local } = new PluginTelemetryService({ listSessions: () => [], getProviders: () => [] });
  local["record"]({
    engine: "codex", externalSessionId: "test-session", stableId: "local:test", eventKey: "step",
    timestamp: new Date(now).toISOString(), provider: "codex", model: "test", durationMs: 1000,
    inputTokens: 0, cachedInputTokens: 0, outputTokens: 100, reasoningTokens: 0, totalTokens: 100,
  });
  for (const [age, expected] of [[0, 100], [5000, 100], [8000, 79.39], [10000, 50], [12000, 20.61],
    [14900, 0], [15000, 0], [15001, 0], [8000, 79.39], [600000, 0]] as const) {
    const row = local.live(now + age)[0]!;
    assert.equal(row.currentTps, expected);
    assert.equal(row.status, age <= 15000 ? "running" : "idle");
    assert.equal(row.avgTps, 100);
    assert.equal(row.peakTps, 100);
    assert.deepEqual(row.sparkline, [100]);
  }
  assert.equal(local.live(now + 600001).length, 0);
});

test("本机 CLI 采集支持显式关闭", async t => {
  await fixture(t);
  for (const value of ["false", "0", " OFF "]) {
    process.env.GATEWAY_LOCAL_CLI_TELEMETRY = value;
    const { local } = new PluginTelemetryService({ listSessions: () => [], getProviders: () => [] });
    assert.equal(local.enabled, false);
  }
});
