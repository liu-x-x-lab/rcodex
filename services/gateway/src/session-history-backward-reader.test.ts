import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readHistoryBackward } from "./session-history-backward-reader.js";
import { buildClientSessionEventPage, buildClientSessionEventPageAsync } from "./session-event-page.js";
import { SessionHistoryStore, trimSessionTimelineEntriesToRecentRounds, trimSessionTimelineEntriesToRecentTimestampBoundary, type SessionTimelineEntry } from "./session-history.js";

const entry = (i: number): SessionTimelineEntry => ({ message: {
  type: "session-user-input", sessionId: "s", timestamp: new Date(1700000000000 + i).toISOString(),
  payload: { sessionId: "s", prompt: `输入${i}中文` },
} });

test("异步最近两轮与旧裁剪一致，覆盖跨段、坏行和单轮大量输出", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "async-rounds-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const active = path.join(root, "active"), backup = path.join(root, "backup");
  fs.mkdirSync(active); fs.mkdirSync(backup);
  const entries = Array.from({ length: 1600 }, (_, i): SessionTimelineEntry => i % 500 === 0 ? entry(i) : ({ message: {
    type: "session-output", sessionId: "s", timestamp: entry(i).message.timestamp,
    payload: { sessionId: "s", stream: "stdout", chunk: "正文".repeat(50) },
  } }));
  fs.writeFileSync(path.join(backup, "000000000001.jsonl"), entries.slice(0, 1200).map(JSON.stringify).join("\n") + "\n");
  fs.writeFileSync(path.join(active, "000000000002.jsonl"), entries.slice(1200).map(JSON.stringify).join("\n") + "\n{bad}\n");
  for (const rounds of [0, 1, 2, 10]) {
    assert.deepEqual(await readHistoryBackward(active, backup, Infinity, {}, undefined, rounds),
      trimSessionTimelineEntriesToRecentRounds(entries, rounds));
  }
  const legacy = path.join(root, "legacy.jsonl");
  fs.writeFileSync(legacy, entries.map(JSON.stringify).join("\n"));
  assert.deepEqual(await readHistoryBackward(path.join(root, "absent"), path.join(root, "absent-backup"), Infinity, {}, legacy, 2),
    trimSessionTimelineEntriesToRecentRounds(entries, 2));
});

test("异步两轮读取保留未落盘缓存，同时间重复 delta 按次数合并", async () => {
  let resolve!: (entries: SessionTimelineEntry[]) => void;
  const store = new SessionHistoryStore({ maxCachedEntries: 2,
    loadRecentSessionHistoryAsync: () => new Promise((r) => { resolve = r; }),
  });
  const delta: SessionTimelineEntry = { message: { type: "session-output", sessionId: "s",
    timestamp: entry(1).message.timestamp, payload: { sessionId: "s", stream: "stdout", chunk: "甲" } } };
  store.append("s", delta.message); store.append("s", delta.message);
  const pending = store.listRecentConversationEntriesAsync("s", 2);
  store.append("s", entry(2).message); store.append("s", entry(3).message);
  resolve([entry(0), delta]);
  assert.deepEqual(await pending, [entry(0), delta, delta]);
});

test("异步倒读覆盖归档、坏行、多字节边界与同毫秒组，并让出事件循环", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "async-history-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const active = path.join(root, "active"), backup = path.join(root, "backup");
  fs.mkdirSync(active); fs.mkdirSync(backup);
  const entries = Array.from({ length: 2400 }, (_, i) => entry(i));
  entries[1999]!.message.timestamp = entries[1998]!.message.timestamp;
  for (const [directory, name, items] of [
    [backup, "000000000001.jsonl", entries.slice(0, 1200)],
    [active, "000000000002.jsonl", entries.slice(1200)],
  ] as const) fs.writeFileSync(path.join(directory, name), items.map((item) => JSON.stringify(item)).join("\n") + "\n{bad}\n");
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  const all = await readHistoryBackward(active, backup, 3000);
  clearInterval(timer);
  assert.deepEqual(all, entries);
  assert.ok(ticks > 0, "读取期间其他事件循环任务能执行");
  const page = await readHistoryBackward(active, backup, 401);
  assert.equal(page.length, 402);
  const older = await readHistoryBackward(active, backup, 3000, { before: page[0]!.message.timestamp });
  assert.deepEqual([...older, ...page], entries);
  assert.deepEqual(await readHistoryBackward(active, backup, 20, { after: entries[2394]!.message.timestamp }), entries.slice(2395));
});

test("异步快照分页与原过滤器结果一致且每请求只加载一次", async () => {
  const entries = Array.from({ length: 2600 }, (_, i) => i % 3 === 0 ? entry(i) : ({ message: {
    type: "session-timeline", sessionId: "s", timestamp: entry(i).message.timestamp,
    payload: { sessionId: "s", sequence: i, items: [] },
  } } as SessionTimelineEntry));
  let cursor: string | undefined;
  for (let index = 0; index < 4; index++) {
    const eligible = entries.filter((item) => !cursor || item.message.timestamp < cursor);
    const load = (n: number, c?: string) => trimSessionTimelineEntriesToRecentTimestampBoundary(eligible.filter((item) => !c || item.message.timestamp < c), n);
    const options = { limit: 400, direction: cursor ? "before" as const : "latest" as const, cursor, includeRaw: false };
    const old = buildClientSessionEventPage({ ...options, loadEntries: load, hasEarlierEntries: (c) => load(1, c).length > 0 });
    let calls = 0;
    const page = await buildClientSessionEventPageAsync({ ...options, loadSnapshot: async (n) => { calls++; return load(n, cursor); } });
    assert.equal(calls, 1);
    assert.deepEqual({ ...page, nextAfter: "" }, { ...old, nextAfter: "" });
    if (!cursor) assert.equal(page.nextAfter, entries.at(-1)!.message.timestamp);
    cursor = page.nextBefore;
  }
});

test("异步磁盘读取期间缓存淘汰不会丢掉请求起点的未落盘事件", async () => {
  let resolve!: (entries: SessionTimelineEntry[]) => void;
  const store = new SessionHistoryStore({ maxCachedEntries: 1, loadSessionHistorySnapshot: () => new Promise((r) => { resolve = r; }) });
  store.append("s", entry(1).message);
  const pending = store.listSnapshot("s", 10);
  store.append("s", entry(2).message);
  resolve([entry(0)]);
  assert.deepEqual(await pending, [entry(0), entry(1)]);
});

test("旧单文件与归档 legacy 文件仍可异步读取", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "legacy-history-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "s.jsonl");
  fs.writeFileSync(file, JSON.stringify(entry(0)));
  assert.deepEqual(await readHistoryBackward(path.join(root, "absent"), path.join(root, "backup"), 10, {}, file), [entry(0)]);
  const backup = path.join(root, "backup");
  fs.mkdirSync(backup);
  fs.writeFileSync(path.join(backup, "legacy.jsonl"), JSON.stringify(entry(1)));
  assert.deepEqual(await readHistoryBackward(path.join(root, "absent"), backup, 10), [entry(1)]);
});

test("增量页保留同毫秒组和原始水位，积压时提示回退快照", async () => {
  const entries = Array.from({ length: 8 }, (_, i) => entry(i));
  entries[6]!.message.timestamp = entries[5]!.message.timestamp;
  for (const limit of [1, 4, 20]) {
    const options = { limit, direction: "after" as const, cursor: entries[1]!.message.timestamp, includeRaw: false };
    const eligible = entries.filter(({ message }) => message.timestamp > options.cursor);
    const load = (n: number) => trimSessionTimelineEntriesToRecentTimestampBoundary(eligible, n);
    const expected = buildClientSessionEventPage({ ...options, loadEntries: load });
    const actual = await buildClientSessionEventPageAsync({ ...options, loadSnapshot: async (n) => load(n) });
    assert.deepEqual(actual, expected);
    assert.equal(actual.hasMore, eligible.length > limit);
  }
});

test("复合 after 游标跨同毫秒事件边界连续增量拉取不漏读、不重复", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "same-ms-after-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const active = path.join(root, "active");
  const backup = path.join(root, "backup");
  fs.mkdirSync(active);
  fs.mkdirSync(backup);

  const sameMs = "2026-06-01T00:05:00.123Z";
  const nextMs = "2026-06-01T00:05:00.124Z";
  const makeOutput = (ts: string, chunk: string): SessionTimelineEntry => ({
    message: {
      type: "session-output",
      sessionId: "s",
      timestamp: ts,
      payload: { sessionId: "s", stream: "stdout", chunk },
    },
  });

  const e0 = entry(0);
  const e1 = makeOutput(sameMs, "same-ms-1");
  const e2 = makeOutput(sameMs, "same-ms-2");
  const e3 = makeOutput(sameMs, "same-ms-3");
  const e4 = makeOutput(nextMs, "next-ms-4");

  const activeFile = path.join(active, "000000000001.jsonl");
  fs.writeFileSync(activeFile, [e0, e1].map((item) => JSON.stringify(item)).join("\n") + "\n");

  const store = new SessionHistoryStore({
    maxCachedEntries: 2,
    loadSessionHistorySnapshot: (sessionId, maxEntries, cursor) => {
      assert.equal(sessionId, "s");
      return readHistoryBackward(active, backup, maxEntries, cursor);
    },
  });
  store.append("s", e0.message);
  store.append("s", e1.message);

  // 首屏快照停在 sameMs 第 1 条事件
  const initialPage = await buildClientSessionEventPageAsync({
    includeRaw: true,
    limit: 50,
    direction: "latest",
    loadSnapshot: (maxEntries) => store.listSnapshot("s", maxEntries, {}),
  });
  assert.equal(initialPage.nextAfter, sameMs);
  assert.equal(initialPage.nextAfterCursor, `${sameMs}|1`);
  assert.deepEqual(initialPage.events, [e0, e1]);

  // 同一毫秒内新到达 e2、e3（其中 e2 落盘且 e1 被内存缓存淘汰，e3 仍在内存未落盘）
  fs.appendFileSync(activeFile, JSON.stringify(e2) + "\n");
  store.append("s", e2.message);
  store.append("s", e3.message);

  const delta1 = await buildClientSessionEventPageAsync({
    includeRaw: true,
    limit: 50,
    direction: "after",
    cursor: initialPage.nextAfterCursor,
    loadSnapshot: (maxEntries) => store.listSnapshot("s", maxEntries, { after: initialPage.nextAfterCursor }),
  });
  assert.deepEqual(delta1.events, [e2, e3]);
  assert.equal(delta1.nextAfter, sameMs);
  assert.equal(delta1.nextAfterCursor, `${sameMs}|3`);

  // 无新事件时再次按复合游标轮询，返回空且游标保持稳定
  const emptyDelta = await buildClientSessionEventPageAsync({
    includeRaw: true,
    limit: 50,
    direction: "after",
    cursor: delta1.nextAfterCursor,
    loadSnapshot: (maxEntries) => store.listSnapshot("s", maxEntries, { after: delta1.nextAfterCursor }),
  });
  assert.deepEqual(emptyDelta.events, []);
  assert.equal(emptyDelta.nextAfter, sameMs);
  assert.equal(emptyDelta.nextAfterCursor, `${sameMs}|3`);

  // 下一毫秒到达 e4 后游标正常推进到 nextMs|1
  store.append("s", e4.message);
  const delta2 = await buildClientSessionEventPageAsync({
    includeRaw: true,
    limit: 50,
    direction: "after",
    cursor: emptyDelta.nextAfterCursor,
    loadSnapshot: (maxEntries) => store.listSnapshot("s", maxEntries, { after: emptyDelta.nextAfterCursor }),
  });
  assert.deepEqual(delta2.events, [e4]);
  assert.equal(delta2.nextAfter, nextMs);
  assert.equal(delta2.nextAfterCursor, `${nextMs}|1`);
});
