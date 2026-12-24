import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { RemoteSession } from "./session.js";
import { UndoWorkspaceAccess } from "./turn-file-undo-files.js";
import { TurnFileUndoStore } from "./turn-file-undo-store.js";
import { TurnFileUndoService } from "./turn-file-undo-service.js";
import type { UndoAction } from "./turn-file-undo-types.js";

const patch = (name: string, old = "old", next = "new") => `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-${old}\n+${next}\n`;
async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-turn-undo-"));
  const work = path.join(root, "work"), storage = path.join(root, "records");
  await fs.mkdir(work);
  const session = { id: "s1", provider: "codex", workspacePath: work, status: "completed" } as RemoteSession;
  const sessions = [session];
  const access = new UndoWorkspaceAccess([root], storage);
  const store = new TurnFileUndoStore(storage);
  const deps = { access, store, getSession: (id: string) => sessions.find((s) => s.id === id), listSessions: () => sessions };
  const service = new TurnFileUndoService(deps);
  t.after(async () => { await service.flush(); await fs.rm(root, { recursive: true, force: true }); });
  const record = async (turnId: string, diff: string, after: Record<string, string>) => {
    service.observe(session, "turn/started", { turn: { id: turnId } });
    for (const [name, content] of Object.entries(after)) await fs.writeFile(path.join(work, name), content);
    service.observe(session, "turn/diff/updated", { turnId, diff });
    service.observe(session, "turn/completed", { turn: { id: turnId, status: "completed" } });
    await service.flush();
  };
  const apply = async (action: UndoAction, turnId = "t1", requestId = `request-${action}-00000001`) => {
    const preview = await service.preview("s1", turnId);
    assert.equal(preview.action, action, JSON.stringify(preview));
    return service.execute({ sessionId: "s1", turnId, action, token: preview.token!, requestId });
  };
  return { root, work, storage, session, sessions, access, store, deps, service, record, apply };
}

test("整轮修改、新增、删除可撤销并恢复，不触碰 Git 和其他文件", async (t) => {
  const f = await fixture(t);
  await fs.mkdir(path.join(f.work, ".git"));
  await fs.writeFile(path.join(f.work, ".git/index"), "untouched index");
  await fs.writeFile(path.join(f.work, "manual"), "user edit");
  const diff = patch("a")
    + "diff --git a/added b/added\nnew file mode 100644\n--- /dev/null\n+++ b/added\n@@ -0,0 +1 @@\n+created\n"
    + "diff --git a/deleted b/deleted\ndeleted file mode 100644\n--- a/deleted\n+++ /dev/null\n@@ -1 +0,0 @@\n-removed\n";
  await f.record("t1", diff, { a: "new\n", added: "created\n" });
  assert.equal((await f.apply("undo")).state, "undone");
  assert.equal(await fs.readFile(path.join(f.work, "a"), "utf8"), "old\n");
  assert.equal(await fs.readFile(path.join(f.work, "deleted"), "utf8"), "removed\n");
  await assert.rejects(fs.stat(path.join(f.work, "added")), { code: "ENOENT" });
  assert.equal((await f.apply("redo")).state, "ready");
  assert.equal(await fs.readFile(path.join(f.work, "a"), "utf8"), "new\n");
  assert.equal(await fs.readFile(path.join(f.work, "added"), "utf8"), "created\n");
  await assert.rejects(fs.stat(path.join(f.work, "deleted")), { code: "ENOENT" });
  assert.equal(await fs.readFile(path.join(f.work, "manual"), "utf8"), "user edit");
  assert.equal(await fs.readFile(path.join(f.work, ".git/index"), "utf8"), "untouched index");
});

test("预览后手工编辑时整轮拒绝，不能先撤销另一文件", async (t) => {
  const f = await fixture(t);
  await f.record("t1", patch("a") + patch("b"), { a: "new\n", b: "new\n" });
  const preview = await f.service.preview("s1", "t1");
  await fs.writeFile(path.join(f.work, "b"), "manual\n");
  await assert.rejects(f.service.execute({ sessionId: "s1", turnId: "t1", action: "undo", token: preview.token!, requestId: "request-conflict-0001" }), { code: "conflict" });
  assert.equal(await fs.readFile(path.join(f.work, "a"), "utf8"), "new\n");
  assert.equal((await f.service.preview("s1", "t1")).files.find((file) => file.path === "b")?.conflict, true);
});

test("同文件的后续轮次形成冲突，先撤销后轮再撤销前轮", async (t) => {
  const f = await fixture(t);
  await f.record("t1", patch("a", "old", "first"), { a: "first\n" });
  await f.record("t2", patch("a", "first", "second"), { a: "second\n" });
  assert.equal((await f.service.preview("s1", "t1")).reason, "conflict");
  await f.apply("undo", "t2", "request-second-0001");
  await f.apply("undo", "t1");
  assert.equal(await fs.readFile(path.join(f.work, "a"), "utf8"), "old\n");
});

test("稳定请求标识跨重启幂等，旧预览不能用于另一操作", async (t) => {
  const f = await fixture(t);
  await f.record("t1", patch("a"), { a: "new\n" });
  const preview = await f.service.preview("s1", "t1");
  const input = { sessionId: "s1", turnId: "t1", action: "undo" as const, token: preview.token!, requestId: "request-duplicate-0001" };
  await f.service.execute(input);
  const restarted = new TurnFileUndoService({ ...f.deps, store: new TurnFileUndoStore(f.storage) });
  assert.equal((await restarted.execute(input)).state, "undone");
  await assert.rejects(restarted.execute({ ...input, action: "redo" }), { code: "request_conflict" });
  await assert.rejects(restarted.execute({ ...input, action: "redo", requestId: "request-different-0001" }), { code: "expired_preview" });
  await restarted.flush();
});

test("运行中的其他会话和父子工作区启动预约阻止撤销", async (t) => {
  const f = await fixture(t);
  await f.record("t1", patch("a"), { a: "new\n" });
  f.sessions.push({ ...f.session, id: "other", provider: "claude-code", workspacePath: f.root, status: "running" });
  assert.equal((await f.service.preview("s1", "t1")).reason, "workspace_busy");
  f.sessions.pop();
  const release = await f.service.beginRun(path.join(f.work, "future"));
  assert.equal((await f.service.preview("s1", "t1")).reason, "workspace_busy");
  release();
  assert.equal((await f.service.preview("s1", "t1")).action, "undo");
});

test("多文件写入中途失败会恢复已写文件，记录可再次使用", async (t) => {
  const f = await fixture(t);
  await f.record("t1", patch("a") + patch("b"), { a: "new\n", b: "new\n" });
  const originalWrite = f.access.write.bind(f.access);
  let failed = false;
  f.access.write = async (...args) => {
    if (args[1] === "b" && !failed) { failed = true; throw new Error("injected disk failure"); }
    return originalWrite(...args);
  };
  await assert.rejects(f.apply("undo"), { code: "storage_error" });
  assert.equal(await fs.readFile(path.join(f.work, "a"), "utf8"), "new\n");
  assert.equal((await f.service.preview("s1", "t1")).state, "ready");
  await f.apply("undo");
});

test("重启后识别中断事务，可显式恢复操作前状态", async (t) => {
  const f = await fixture(t);
  await f.record("t1", patch("a") + patch("b"), { a: "new\n", b: "new\n" });
  const record = (await f.store.get("s1", "t1"))!;
  record.state = "applying"; record.operation = { origin: "ready", action: "undo", requestId: "request-interrupted-01" };
  await f.store.save(record);
  const file = record.files[0];
  await f.access.write(await f.access.resolve(f.work), file.path, file.after, file.before, await f.store.image(record, file.before));
  const restarted = new TurnFileUndoService({ ...f.deps, store: new TurnFileUndoStore(f.storage) });
  const preview = await restarted.preview("s1", "t1");
  assert.equal(preview.action, "recover");
  const result = await restarted.execute({ sessionId: "s1", turnId: "t1", action: "recover", token: preview.token!, requestId: "request-recovery-0001" });
  assert.equal(result.state, "ready");
  for (const name of ["a", "b"]) assert.equal(await fs.readFile(path.join(f.work, name), "utf8"), "new\n");
  await restarted.flush();
});

test("缺少开始事件、历史轮次、缺少完整 diff 和不支持的 Agent 均不伪造记录", async (t) => {
  const f = await fixture(t);
  f.service.observe(f.session, "turn/diff/updated", { turnId: "history", diff: patch("a") });
  f.service.observe(f.session, "turn/completed", { turn: { id: "history" } });
  assert.equal((await f.service.preview("s1", "history")).reason, "record_missing");
  f.service.observe(f.session, "turn/started", { turn: { id: "t1" } });
  f.service.observe(f.session, "turn/completed", { turn: { id: "t1" } });
  await f.service.flush();
  assert.equal((await f.service.preview("s1", "t1")).reason, "incomplete");
  f.session.provider = "deepseek-harness";
  assert.equal((await f.service.preview("s1", "t1")).reason, "unsupported_provider");
});

test("原生长 diff 完整保存，重复事件不会覆盖已完成记录", async (t) => {
  const f = await fixture(t);
  const text = "x".repeat(100_000);
  await f.record("t1", patch("a", text, "new"), { a: "new\n" });
  await f.apply("undo");
  assert.equal((await fs.readFile(path.join(f.work, "a"))).length, 100_001);
  await f.record("t1", patch("a", "wrong", "new"), {});
  assert.equal((await f.service.preview("s1", "t1")).state, "undone");
});

test("恢复操作自身失败时保留原中断状态，不能误报已经恢复", async (t) => {
  const f = await fixture(t);
  await f.record("t1", patch("a") + patch("b"), { a: "new\n", b: "new\n" });
  const record = (await f.store.get("s1", "t1"))!;
  record.state = "applying"; record.operation = { origin: "ready", action: "undo", requestId: "request-original-0001" };
  await f.store.save(record);
  for (const file of record.files) await f.access.write(await f.access.resolve(f.work), file.path, file.after, file.before, await f.store.image(record, file.before));
  const write = f.access.write.bind(f.access);
  let failed = false;
  f.access.write = async (...args) => {
    if (args[1] === "b" && !failed) { failed = true; throw new Error("disk failure during recovery"); }
    return write(...args);
  };
  await assert.rejects(f.apply("recover"), { code: "storage_error" });
  const retained = (await f.store.get("s1", "t1"))!;
  assert.equal(retained.state, "applying");
  assert.deepEqual(retained.operation, record.operation);
  assert.equal(await fs.readFile(path.join(f.work, "a"), "utf8"), "old\n");
  assert.equal((await f.apply("recover")).state, "ready");
});

test("撤销中外部编辑不可回滚覆盖，保留中断记录", async (t) => {
  const f = await fixture(t);
  await f.record("t1", patch("a") + patch("b"), { a: "new\n", b: "new\n" });
  const write = f.access.write.bind(f.access);
  f.access.write = async (...args) => {
    if (args[1] === "b") { await fs.writeFile(path.join(f.work, "a"), "external\n"); throw new Error("interrupted"); }
    return write(...args);
  };
  await assert.rejects(f.apply("undo"), { code: "interrupted" });
  assert.equal(await fs.readFile(path.join(f.work, "a"), "utf8"), "external\n");
  assert.equal((await f.store.get("s1", "t1"))!.state, "applying");
  assert.equal((await f.service.preview("s1", "t1")).reason, "conflict");
  await assert.rejects(f.service.deleteSession("s1"), { code: "workspace_busy" });
});

test("文件写入期间阻止新建、续聊与删除；中断事务也阻止重启后的新任务", async (t) => {
  const f = await fixture(t);
  await f.record("t1", patch("a"), { a: "new\n" });
  let entered!: () => void, resume!: () => void;
  const writing = new Promise<void>((resolve) => { entered = resolve; });
  const waiting = new Promise<void>((resolve) => { resume = resolve; });
  const write = f.access.write.bind(f.access);
  f.access.write = async (...args) => { entered(); await waiting; return write(...args); };
  const applying = f.apply("undo");
  await writing;
  await assert.rejects(f.service.beginRun(f.work), { code: "workspace_busy" });
  await assert.rejects(f.service.deleteSession("s1"), { code: "workspace_busy" });
  resume(); await applying;
  const record = (await f.store.get("s1", "t1"))!;
  record.state = "applying"; record.operation = { origin: "undone", action: "redo", requestId: "request-interrupted-03" };
  await f.store.save(record);
  const restarted = new TurnFileUndoService({ ...f.deps, store: new TurnFileUndoStore(f.storage) });
  await assert.rejects(restarted.beginRun(f.work), { code: "interrupted" });
  await restarted.flush();
});

test("待捕获 diff 同样占用总预算，队列释放后后续轮次可继续记录", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.work, "a"), "new\n");
  const get = f.store.get.bind(f.store);
  let resume!: () => void;
  const hold = new Promise<void>((resolve) => { resume = resolve; });
  f.store.get = async (...args) => { await hold; return get(...args); };
  const large = patch("a", "x".repeat(4 * 1024 * 1024 - 100), "new");
  for (let i = 0; i < 5; i++) {
    const turnId = `large-${i}`;
    f.service.observe(f.session, "turn/started", { turn: { id: turnId } });
    f.service.observe(f.session, "turn/diff/updated", { turnId, diff: large });
    f.service.observe(f.session, "turn/completed", { turn: { id: turnId } });
  }
  resume(); await f.service.flush();
  assert.equal((await f.service.preview("s1", "large-4")).reason, "too_large");
  await f.record("after-budget", patch("a"), { a: "new\n" });
  assert.equal((await f.service.preview("s1", "after-budget")).action, "undo");
});

test("不依赖预览页面的凭证无法执行，过期和被篡改的预览整轮拒绝", async (t) => {
  const f = await fixture(t);
  await f.record("t1", patch("a"), { a: "new\n" });
  const preview = await f.service.preview("s1", "t1");
  const input = { sessionId: "s1", turnId: "t1", action: "undo" as const, requestId: "request-expiry-0001", token: preview.token! };
  await assert.rejects(f.service.execute({ ...input, token: input.token + "tampered" }), { code: "expired_preview" });
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 6 * 60 * 1000);
  await assert.rejects(f.service.execute(input), { code: "expired_preview" });
  assert.equal(await fs.readFile(path.join(f.work, "a"), "utf8"), "new\n");
});

test("最终状态落盘前后失败都不能造成日志已完成但文件被自动回退", async (t) => {
  for (const afterSave of [false, true]) {
    const f = await fixture(t);
    await f.record("t1", patch("a"), { a: "new\n" });
    const save = f.store.save.bind(f.store);
    f.store.save = async (...args) => {
      if (args[0].state === "undone") {
        if (afterSave) await save(...args);
        throw new Error("final metadata failure");
      }
      return save(...args);
    };
    await assert.rejects(f.apply("undo"), { code: "storage_error" });
    assert.equal(await fs.readFile(path.join(f.work, "a"), "utf8"), "old\n");
    const restarted = new TurnFileUndoService({ ...f.deps, store: new TurnFileUndoStore(f.storage) });
    const preview = await restarted.preview("s1", "t1");
    assert.equal(preview.state, afterSave ? "undone" : "applying");
    if (!afterSave) {
      await restarted.execute({ sessionId: "s1", turnId: "t1", action: "recover", token: preview.token!, requestId: "request-final-recover-01" });
      assert.equal(await fs.readFile(path.join(f.work, "a"), "utf8"), "new\n");
    }
    await restarted.flush();
  }
});

test("ENOSPC 不锁死 beginRun，恢复后可再次捕获和撤销", async t => {
  const f = await fixture(t);
  await f.store.flush();
  const rename = fs.rename;
  let full = true;
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    if (full && String(args[1]).endsWith("index.json")) throw Object.assign(new Error("full"), { code: "ENOSPC" });
    return rename(...args);
  });
  await f.record("failed", patch("a"), { a: "new\n" });
  (await f.service.beginRun(f.work))();
  full = false;
  await f.record("next", patch("b"), { b: "new\n" });
  assert.equal((await f.apply("undo", "next")).state, "undone");
});

test("工作树回收与启动互斥，活跃和近期会话受保护", async t => {
  const f = await fixture(t);
  const cutoff = Date.now() - 86400000;
  let calls = 0;
  const check = () => f.service.withIdleWorkspace(f.work, cutoff, async () => {
    calls++;
    await assert.rejects(f.service.beginRun(f.work), { code: "workspace_busy" });
  });
  f.session.lastUpdatedAt = new Date().toISOString();
  await check();
  f.session.lastUpdatedAt = new Date(0).toISOString();
  f.session.status = "running";
  await check();
  assert.equal(calls, 0);
  f.session.status = "completed";
  await check();
  assert.equal(calls, 1);
});
