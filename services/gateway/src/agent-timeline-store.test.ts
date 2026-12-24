import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { TimelineItem } from "./agent-runtime-event.js";
import { atomicTimelineJson } from "./agent-timeline-page-storage.js";
import { migrateLegacyTimeline } from "./agent-timeline-migration-worker.js";
import {
  AgentTimelineStore,
  resolveAgentTimelineSessionPaths,
} from "./agent-timeline-store.js";

function item(
  itemId: string,
  sequence: number,
  text = itemId,
): TimelineItem {
  return {
    itemId,
    sessionId: "session-1",
    turnId: `turn-${sequence}`,
    kind: "assistant-message",
    text,
    status: "completed",
    createdAt: `2026-09-07T00:00:${String(sequence).padStart(2, "0")}.000Z`,
    updatedAt: `2026-09-07T00:00:${String(sequence).padStart(2, "0")}.000Z`,
    firstSequence: sequence,
    lastSequence: sequence,
  };
}

test("Agent 时间线存储追加日志并从物化索引恢复", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agent-timeline-"));
  try {
    const store = new AgentTimelineStore(root);
    store.append({ sessionId: "session-1", sequence: 1, item: item("message-1", 1, "初稿") });
    store.append({
      sessionId: "session-1",
      sequence: 2,
      item: { ...item("message-1", 1, "完成"), lastSequence: 2 },
    }, { terminal: true });
    await store.flush("session-1");

    const restored = new AgentTimelineStore(root).load("session-1");
    assert.equal(restored.sequence, 2);
    assert.equal(restored.items.length, 1);
    assert.equal(restored.items[0]?.text, "完成");
    assert.equal(restored.items[0]?.lastSequence, 2);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("Agent 时间线存储忽略异常尾部并允许后续继续追加", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agent-recover-"));
  try {
    const paths = resolveAgentTimelineSessionPaths(root, "session-1");
    await fs.mkdir(paths.directoryPath, { recursive: true });
    await fs.writeFile(paths.indexPath, JSON.stringify({ version: 1, sessionId: "session-1", sequence: 1, items: [item("message-1", 1)] }));
    const secondItem = item("message-2", 2);
    await fs.appendFile(
      paths.logPath,
      `${JSON.stringify({ version: 1, sessionId: "session-1", sequence: 2, item: secondItem })}\n{"broken"`,
      "utf8",
    );

    await migrateLegacyTimeline(root, "session-1");
    const recoveredStore = new AgentTimelineStore(root);
    const recovered = recoveredStore.load("session-1");
    assert.equal(recovered.sequence, 2);
    assert.deepEqual(recovered.items.map((entry) => entry.itemId), ["message-1", "message-2"]);
    assert.match(await fs.readFile(paths.logPath, "utf8"), /broken/u);

    recoveredStore.append({ sessionId: "session-1", sequence: 3, item: item("message-3", 3) }, { terminal: true });
    await recoveredStore.flush("session-1");
    assert.equal(new AgentTimelineStore(root).load("session-1").sequence, 3);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("Agent 时间线存储按首次 sequence 稳定分页", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agent-page-"));
  try {
    const store = new AgentTimelineStore(root);
    for (let sequence = 1; sequence <= 5; sequence += 1) {
      store.append({
        sessionId: "session-1",
        sequence,
        item: item(`message-${sequence}`, sequence),
      });
    }
    await store.flush("session-1");

    assert.deepEqual(store.latest("session-1", 2).map((entry) => entry.itemId), ["message-4", "message-5"]);
    assert.deepEqual(store.before("session-1", 4, 2).map((entry) => entry.itemId), ["message-2", "message-3"]);

    store.append({ sessionId: "session-1", sequence: 6, item: item("message-6", 6) });
    assert.deepEqual(store.before("session-1", 4, 2).map((entry) => entry.itemId), ["message-2", "message-3"]);
    await store.close();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("时间线分页缓存淘汰后仍可读取完整历史和更新旧条目", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-timeline-bound-"));
  try {
    const store = new AgentTimelineStore(root, { maxCacheBytes: 16 * 1024 });
    for (let n = 1; n <= 1024; n++) {
      store.append({ sessionId: "session-1", sequence: n, item: item(`m-${n}`, n) });
      if (n % 64 === 0) await store.flush();
    }
    assert.ok(store.stats().cacheBytes <= 16 * 1024);
    const cold = new AgentTimelineStore(root, { maxCacheBytes: 16 * 1024 });
    assert.equal(cold.latest("session-1", 100).length, 100);
    assert.ok(cold.stats().readPages <= 3);
    assert.equal(cold.find("session-1", "m-1")?.firstSequence, 1);
    const old = item("m-1", 1, "旧条目最后更新");
    store.append({ sessionId: "session-1", sequence: 1025, item: { ...old, lastSequence: 1025 } });
    await store.close();
    const restored = new AgentTimelineStore(root);
    assert.equal(restored.find("session-1", "m-1")?.text, "旧条目最后更新");
    let before = Number.MAX_SAFE_INTEGER, count = 0;
    for (;;) {
      const page = restored.before("session-1", before, 100);
      if (!page.length) break;
      count += page.length;
      before = page[0]!.firstSequence;
    }
    assert.equal(count, 1024);
    await cold.close();
    await restored.close();
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("同条目一千次更新只落盘一个页且旧 sequence 不会覆盖", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-timeline-coalesce-"));
  try {
    const store = new AgentTimelineStore(root);
    for (let n = 1; n <= 1000; n++) store.append({ sessionId: "session-1", sequence: n,
      item: { ...item("m", 1, `内容${n}`), lastSequence: n } });
    store.append({ sessionId: "session-1", sequence: 2, item: { ...item("m", 1, "旧"), lastSequence: 2 } });
    await store.close();
    assert.equal(store.stats().writtenPages, 1);
    assert.equal(new AgentTimelineStore(root).latest("session-1", 1)[0]?.text, "内容1000");
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("慢磁盘期间待写入量有界，超限拒绝不推进保存水位", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-timeline-pressure-"));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  try {
    const store = new AgentTimelineStore(root, { maxPendingBytes: 4096,
      writeJson: async (file, value) => { await gate; await atomicTimelineJson(file, value); } });
    store.append({ sessionId: "session-1", sequence: 1, item: item("m", 1) });
    const writing = store.flush();
    for (let n = 2; n < 20; n++) store.append({ sessionId: "session-1", sequence: n,
      item: { ...item("m", 1, "小段追加"), lastSequence: n } });
    assert.throws(() => store.append({ sessionId: "session-1", sequence: 20, item: item("huge", 20, "x".repeat(4096)) }), /capacity/);
    assert.equal(store.sequence("session-1"), 19);
    assert.ok(store.stats().pendingBytes <= 4096);
    release();
    await writing;
    // 首次 flush 只保证调用时的水位；再次 flush 等待其后的更新。
    await store.flush();
    assert.equal(new AgentTimelineStore(root).sequence("session-1"), 19);
    await store.close();
  } finally { release(); await fs.rm(root, { recursive: true, force: true }); }
});

test("append 已写入但返回失败时可从完整日志行恢复终态", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-timeline-journal-"));
  try {
    const store = new AgentTimelineStore(root, { appendFile: async (file, data, encoding) => {
      await fs.appendFile(file, data, encoding);
      throw new Error("ENOSPC-test");
    } });
    store.append({ sessionId: "session-1", sequence: 1, item: item("m", 1, "最终结果") });
    await assert.rejects(store.flush(), /ENOSPC/);
    const recovered = new AgentTimelineStore(root);
    assert.equal(recovered.latest("session-1", 1)[0]?.text, "最终结果");
    await recovered.close();
    assert.equal(new AgentTimelineStore(root).find("session-1", "m")?.text, "最终结果");
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("旧索引流式迁移保留源文件和全部条目", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-timeline-migrate-"));
  try {
    const paths = resolveAgentTimelineSessionPaths(root, "session-1");
    await fs.mkdir(paths.directoryPath, { recursive: true });
    const items = Array.from({ length: 300 }, (_, n) => item(`m-${n + 1}`, n + 1, '[引号"\\]🙂'.repeat(128)));
    const source = JSON.stringify({ version: 1, sessionId: "session-1", sequence: 300, items });
    await fs.writeFile(paths.indexPath, source);
    await migrateLegacyTimeline(root, "session-1");
    assert.equal(await fs.readFile(paths.indexPath, "utf8"), source);
    const restored = new AgentTimelineStore(root);
    assert.equal(restored.sequence("session-1"), 300);
    assert.deepEqual(restored.before("session-1", 101, 100), items.slice(0, 100));
    await restored.close();
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("v2 页面与 journal 懒迁移到 v3 后保留源文件", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-timeline-migrate-v2-"));
  try {
    const paths = resolveAgentTimelineSessionPaths(root, "session-1");
    await fs.mkdir(path.join(paths.directoryPath, "pages"), { recursive: true });
    const first = item("m-1", 1, "页面正文");
    await fs.writeFile(paths.legacyManifestPath, JSON.stringify({ version: 2, sessionId: "session-1", sequence: 2, pages: [0] }));
    await fs.writeFile(path.join(paths.directoryPath, "pages", "0.json"), JSON.stringify({ version: 2, id: 0, items: [first] }));
    await fs.writeFile(paths.legacyJournalPath, JSON.stringify({ page: { version: 2, id: 0,
      items: [{ ...first, text: "journal 最终正文", lastSequence: 2 }] }, sequence: 2 }));

    await migrateLegacyTimeline(root, "session-1");
    assert.equal(new AgentTimelineStore(root).find("session-1", "m-1")?.text, "journal 最终正文");
    assert.equal(JSON.parse(await fs.readFile(paths.legacyManifestPath, "utf8")).version, 2);
    assert.equal(JSON.parse(await fs.readFile(paths.migratedPath, "utf8")).version, 3);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("多会话共享缓存上限，淘汰后序号与正文可恢复", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-timeline-multi-"));
  try {
    const store = new AgentTimelineStore(root, { maxCachedSessions: 3, maxCacheBytes: 8 * 1024 });
    for (let n = 0; n < 20; n++) {
      const sessionId = `session-${n}`;
      store.append({ sessionId, sequence: 1, item: { ...item("m", 1, sessionId), sessionId } });
      await store.flush(sessionId);
      assert.ok(store.stats().cachedSessions <= 3);
      assert.ok(store.stats().cacheBytes <= 8 * 1024);
    }
    assert.equal(store.latest("session-0", 1)[0]?.text, "session-0");
    assert.equal(store.sequence("session-0"), 1);
    await store.close();
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("旧历史自动迁移在 worker 中完成，首次读取明确报告准备中", { timeout: 10000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-timeline-worker-"));
  try {
    const paths = resolveAgentTimelineSessionPaths(root, "session-1");
    await fs.mkdir(paths.directoryPath, { recursive: true });
    await fs.writeFile(paths.indexPath, JSON.stringify({ version: 1, sessionId: "session-1", sequence: 1, items: [item("m", 1)] }));
    const store = new AgentTimelineStore(root);
    assert.throws(() => store.load("session-1"), /migration_pending/);
    const deadline = Date.now() + 7000;
    while (Date.now() < deadline) {
      if (await fs.access(paths.migratedPath).then(() => true, () => false)) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(store.load("session-1").items[0]?.text, "m");
    await store.close();
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("Agent 时间线存储删除会话时移除索引和日志", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agent-delete-"));
  try {
    const store = new AgentTimelineStore(root);
    store.append({ sessionId: "session-1", sequence: 1, item: item("message-1", 1) });
    await store.flush("session-1");
    await store.delete("session-1");

    await assert.rejects(fs.access(resolveAgentTimelineSessionPaths(root, "session-1").directoryPath));
    assert.deepEqual(store.load("session-1"), { sequence: 0, items: [] });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("分段达到阈值后轮转且默认只读取最近两个分段", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agent-segments-"));
  try {
    const store = new AgentTimelineStore(root, { maxSegmentBytes: 1_024 });
    for (let sequence = 1; sequence <= 12; sequence++) {
      store.append({ sessionId: "session-1", sequence,
        item: item(`message-${sequence}`, sequence, `${sequence}:${"x".repeat(420)}`) }, { terminal: true });
    }
    await store.close();
    const paths = resolveAgentTimelineSessionPaths(root, "session-1");
    const segments = (await fs.readdir(path.join(paths.directoryPath, "segments")))
      .filter((name) => name.endsWith(".jsonl"));
    assert.ok(segments.length >= 3);

    const restored = new AgentTimelineStore(root);
    const latest = restored.latest("session-1", 200);
    assert.ok(latest.length > 0 && latest.length < 12);
    let before = latest[0]!.firstSequence;
    const all = [...latest];
    while (before > 1) {
      const older = restored.before("session-1", before, 200);
      assert.ok(older.length > 0);
      all.unshift(...older);
      before = older[0]!.firstSequence;
    }
    assert.deepEqual(all.map((entry) => entry.itemId),
      Array.from({ length: 12 }, (_, index) => `message-${index + 1}`));
    await restored.close();
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("持续增长正文的物理写入保持线性", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agent-linear-"));
  try {
    const store = new AgentTimelineStore(root);
    let text = "";
    for (let sequence = 1; sequence <= 1_000; sequence++) {
      text += "增量正文".repeat(8);
      store.append({ sessionId: "session-1", sequence,
        item: { ...item("message-1", 1, text), status: sequence === 1_000 ? "completed" : "streaming",
          lastSequence: sequence, updatedAt: `2026-09-07T01:${String(sequence % 60).padStart(2, "0")}:00.000Z` } },
      { terminal: sequence === 1_000 });
    }
    await store.close();
    const logicalBytes = Buffer.byteLength(text, "utf8");
    assert.ok(store.stats().writtenBytes < logicalBytes * 8,
      `写入放大异常: ${store.stats().writtenBytes}/${logicalBytes}`);
    assert.equal(new AgentTimelineStore(root).latest("session-1", 1)[0]?.text, text);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("不同会话分别写入自己的活跃分段", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agent-session-files-"));
  try {
    const store = new AgentTimelineStore(root);
    for (const sessionId of ["session-a", "session-b"]) {
      store.append({ sessionId, sequence: 1, item: { ...item("message-1", 1, sessionId), sessionId } });
    }
    await store.close();
    for (const sessionId of ["session-a", "session-b"]) {
      const paths = resolveAgentTimelineSessionPaths(root, sessionId);
      assert.deepEqual((await fs.readdir(path.join(paths.directoryPath, "segments")))
        .filter((name) => name.endsWith(".jsonl")), ["00000001.jsonl"]);
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("轮转索引已提交但 manifest 更新失败时仍能恢复", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agent-rotate-recover-"));
  let manifestWrites = 0;
  try {
    const store = new AgentTimelineStore(root, { maxSegmentBytes: 1_024,
      writeJson: async (file, value) => {
        if (file.endsWith("manifest-v3.json") && ++manifestWrites >= 2) throw new Error("manifest-interrupted");
        await atomicTimelineJson(file, value);
      } });
    for (let sequence = 1; sequence <= 3; sequence++) {
      store.append({ sessionId: "session-1", sequence,
        item: item(`message-${sequence}`, sequence, "x".repeat(600)) }, { terminal: true });
    }
    await assert.rejects(store.flush(), /manifest-interrupted/);

    const recovered = new AgentTimelineStore(root);
    assert.equal(recovered.sequence("session-1"), 3);
    assert.deepEqual(recovered.before("session-1", 4, 10).map((entry) => entry.itemId),
      ["message-1", "message-2", "message-3"]);
    await recovered.close();
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("v3 活跃分段异常半行会在继续追加前截断", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agent-tail-truncate-"));
  try {
    const first = new AgentTimelineStore(root);
    first.append({ sessionId: "session-1", sequence: 1, item: item("message-1", 1) }, { terminal: true });
    await first.close();
    const paths = resolveAgentTimelineSessionPaths(root, "session-1");
    const segment = path.join(paths.directoryPath, "segments", "00000001.jsonl");
    await fs.appendFile(segment, "{\"broken\"", "utf8");

    const second = new AgentTimelineStore(root);
    second.append({ sessionId: "session-1", sequence: 2, item: item("message-2", 2) }, { terminal: true });
    await second.close();
    const text = await fs.readFile(segment, "utf8");
    assert.equal(text.includes("broken"), false);
    assert.deepEqual(new AgentTimelineStore(root).latest("session-1", 10).map((entry) => entry.itemId),
      ["message-1", "message-2"]);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("after 按 lastSequence 增量返回更新项与新增项并感知超限回落", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agent-after-"));
  try {
    const store = new AgentTimelineStore(root, { maxSegmentBytes: 1_024 });
    store.append({ sessionId: "session-1", sequence: 1, item: item("message-1", 1, "first") }, { terminal: true });
    const msg2 = item("message-2", 2, "initial");
    store.append({ sessionId: "session-1", sequence: 2, item: msg2 });
    await store.flush();

    assert.deepEqual(store.after("session-1", 2, 50), { items: [], hasMore: false });

    store.append({
      sessionId: "session-1",
      sequence: 4,
      item: { ...msg2, text: "updated", lastSequence: 4, status: "completed" },
    }, { terminal: true });
    store.append({ sessionId: "session-1", sequence: 5, item: item("message-3", 5, "third") }, { terminal: true });

    const delta = store.after("session-1", 2, 50);
    assert.equal(delta.hasMore, false);
    assert.deepEqual(delta.items.map((entry) => entry.itemId), ["message-2", "message-3"]);
    assert.equal(delta.items[0]?.text, "updated");

    const capped = store.after("session-1", 2, 1);
    assert.equal(capped.hasMore, true);
    assert.deepEqual(capped.items.map((entry) => entry.itemId), ["message-2"]);
    await store.close();
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
