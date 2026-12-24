import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { TurnFileUndoStore, undoRecordKey } from "./turn-file-undo-store.js";
import { undoHash } from "./turn-file-undo-files.js";
import type { UndoRecord } from "./turn-file-undo-types.js";

async function fixture(t: test.TestContext, records = 2) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-undo-store-"));
  const limits = { bytes: 10_000, records, retentionMs: 60_000 };
  const store = new TurnFileUndoStore(root, limits);
  await store.flush();
  t.after(async () => { await store.flush().catch(() => undefined); await fs.rm(root, { recursive: true, force: true }); });
  const content = Buffer.from("snapshot"), hash = undoHash(content);
  const record = (turnId: string): UndoRecord => ({ version: 1, sessionId: "s1", turnId, workspacePath: root,
    workspaceIdentity: "test", createdAt: Date.now(), updatedAt: Date.now(), revision: 1, state: "ready",
    files: [{ path: "a", before: null, after: { sha256: hash, bytes: content.length, mode: 0o600 } }], changes: [], receipts: [] });
  const add = async (turnId: string) => { const r = record(turnId); await store.save(r, new Map([[hash, content]])); return r; };
  return { root, limits, store, record, add, content, hash };
}

test("容量淘汰旧轮次，pin 和 applying 跨重启均保护恢复内容", async (t) => {
  const f = await fixture(t);
  const first = await f.add("t1");
  first.state = "applying"; first.operation = { origin: "ready", action: "undo", requestId: "request-pending-01" };
  first.updatedAt -= 120_000;
  await f.store.save(first);
  await f.add("t2");
  const unpin = f.store.pin("s1", "t2");
  await assert.rejects(f.add("t3"), { code: "too_large" });
  unpin();
  await f.add("t3");
  assert.equal(await f.store.get("s1", "t2"), undefined);
  const restarted = new TurnFileUndoStore(f.root, f.limits);
  assert.equal((await restarted.get("s1", "t1"))?.state, "applying");
  assert.deepEqual(await restarted.image(first, first.files[0].after), f.content);
  await assert.rejects(restarted.deleteSession("s1"), { code: "workspace_busy" });
});

test("过期记录和未登记残余会清理，容量计入状态日志增长", async (t) => {
  const f = await fixture(t);
  const first = await f.add("t1");
  first.updatedAt -= 120_000;
  await f.store.save(first);
  const orphan = path.join(f.root, undoRecordKey("unknown", "orphan"));
  await fs.mkdir(orphan); await fs.writeFile(path.join(orphan, "partial.blob"), "partial");
  const restarted = new TurnFileUndoStore(f.root, f.limits);
  await restarted.flush();
  assert.equal(await restarted.get("s1", "t1"), undefined);
  await assert.rejects(fs.stat(orphan), { code: "ENOENT" });
  const second = f.record("t2");
  await restarted.save(second, new Map([[f.hash, f.content]]));
  second.receipts.push({ action: "undo", requestId: "request-logged-0001" });
  await restarted.save(second);
  const index = JSON.parse(await fs.readFile(path.join(f.root, "index.json"), "utf8"));
  assert.equal(index[undoRecordKey("s1", "t2")].bytes, f.content.length + Buffer.byteLength(JSON.stringify(second)));
});

test("内容只能创建一次，损坏内容拒绝读取且不覆盖原记录", async (t) => {
  const f = await fixture(t);
  const record = await f.add("t1");
  await assert.rejects(f.store.save({ ...record, state: "unavailable" }, new Map()), { code: "storage_error" });
  const blob = path.join(f.root, undoRecordKey("s1", "t1"), `${f.hash}.blob`);
  await fs.writeFile(blob, "corrupt!");
  await assert.rejects(f.store.image(record, record.files[0].after), { code: "storage_error" });
  assert.equal((await f.store.get("s1", "t1"))?.state, "ready");
});

test("记录写入失败清理未登记内容，索引保护失败不会开始文件操作", async (t) => {
  const f = await fixture(t);
  const record = f.record("t1");
  const originalOpen = fs.open;
  let injected = false;
  t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    if (!injected && String(args[0]).includes("record.json.tmp")) { injected = true; throw new Error("disk full"); }
    return originalOpen(...args);
  });
  await assert.rejects(f.store.save(record, new Map([[f.hash, f.content]])), /disk full/);
  assert.deepEqual(await fs.readdir(f.root), ["index.json"]);
  await f.store.save(record, new Map([[f.hash, f.content]]));
  const originalRename = fs.rename;
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    if (String(args[1]).endsWith("index.json")) throw new Error("index failure");
    return originalRename(...args);
  });
  record.state = "applying"; record.operation = { origin: "ready", action: "undo", requestId: "request-failure-01" };
  await assert.rejects(f.store.save(record), { code: "storage_error" });
  const persisted = JSON.parse(await fs.readFile(path.join(f.root, undoRecordKey("s1", "t1"), "record.json"), "utf8"));
  assert.equal(persisted.state, "ready");
  assert.deepEqual((await fs.readdir(f.root)).filter((name) => name.includes("tmp")), []);
});

test("索引引用丢失的处理中记录时关闭写能力，不能清空其他恢复记录", async (t) => {
  const f = await fixture(t);
  const record = await f.add("t1");
  record.state = "applying"; record.operation = { origin: "ready", action: "undo", requestId: "request-missing-01" };
  await f.store.save(record);
  await fs.unlink(path.join(f.root, undoRecordKey("s1", "t1"), "record.json"));
  const before = await fs.readFile(path.join(f.root, "index.json"), "utf8");
  const restarted = new TurnFileUndoStore(f.root, f.limits);
  await assert.rejects(restarted.flush(), { code: "storage_error" });
  assert.equal(await fs.readFile(path.join(f.root, "index.json"), "utf8"), before);
});

test("索引 ENOSPC 期间仍可检查中断，空间恢复后同实例下一次写入成功", async (t) => {
  const f = await fixture(t, 4);
  const first = await f.add("first");
  first.state = "applying";
  await f.store.save(first);
  const rename = fs.rename;
  let full = true;
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    if (full && String(args[1]).endsWith("index.json")) throw Object.assign(new Error("full"), { code: "ENOSPC" });
    return rename(...args);
  });
  await assert.rejects(f.add("retry"), { code: "storage_error" });
  assert.deepEqual(await f.store.interruptedRecords(), [first]);
  full = false;
  await f.add("retry");
  assert.equal((await f.store.get("s1", "retry"))?.state, "ready");
});

test("首次初始化满盘不会缓存拒绝状态，读中断检查无需创建目录", async t => {
  const f = await fixture(t);
  const dir = path.join(f.root, "new");
  const mock = t.mock.method(fs, "mkdir", async () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); });
  const store = new TurnFileUndoStore(dir);
  await assert.rejects(store.flush(), { code: "ENOSPC" });
  assert.deepEqual(await store.interruptedRecords(), []);
  mock.mock.restore();
  await store.save(f.record("first"), new Map([[f.hash, f.content]]));
  assert.equal((await store.get("s1", "first"))?.state, "ready");
});

test("rename 已完成才报错时，以磁盘索引为准，不误清理已提交目录", async t => {
  const f = await fixture(t);
  const rename = fs.rename;
  let injected = false;
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    await rename(...args);
    if (!injected && String(args[1]).endsWith("index.json")) {
      injected = true;
      throw Object.assign(new Error("full"), { code: "ENOSPC" });
    }
  });
  await assert.rejects(f.add("first"), { code: "storage_error" });
  await f.add("next");
  assert.equal((await f.store.get("s1", "first"))?.state, "ready");
});
