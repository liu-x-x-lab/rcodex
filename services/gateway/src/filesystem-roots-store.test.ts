import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { FILESYSTEM_ROOT_LIMITS, FilesystemRootsStore } from "./filesystem-roots-store.js";
import { handleFilesystemRootsRoute } from "./filesystem-roots-route.js";
import { JsonBodyReadError, readJsonBody } from "./http-json-body.js";
import { PassThrough } from "node:stream";
import type http from "node:http";
import { UndoWorkspaceAccess } from "./turn-file-undo-files.js";
import { isPathWithinAllowedRoots } from "./workspace-path.js";
import { WorkspaceGitStatusService } from "./workspace-git-status.js";
import { WorkspaceGitHistoryService } from "./workspace-git-history.js";

async function fixture(t: test.TestContext) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-roots-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const configured = path.join(base, "configured");
  const extra = path.join(base, " extra root ");
  await fs.mkdir(configured); await fs.mkdir(extra);
  return { base, configured, extra, file: path.join(base, "data", "filesystem-roots.json") };
}

test("只持久化新增根，0600 原子文件，重启合并且保留空格和默认根", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const shared = [configured];
  const store = new FilesystemRootsStore(file, shared);
  await store.load();
  assert.equal((await store.add(configured)).path, configured);
  await assert.rejects(fs.stat(file), { code: "ENOENT" });
  assert.deepEqual(await store.add(extra), { roots: [configured, extra], defaultRoot: configured, path: extra });
  assert.deepEqual(shared, [configured, extra]);
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), { version: 1, roots: [extra] });
  if (process.platform !== "win32") assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ["filesystem-roots.json"]);
  const another = path.join(base, "another"); await fs.mkdir(another);
  const restarted = new FilesystemRootsStore(file, [another, configured]);
  await restarted.load(); await restarted.load();
  assert.deepEqual(restarted.snapshot().roots, [another, configured, extra]);
  const adopted = new FilesystemRootsStore(file, [configured, extra]);
  await adopted.load(); await adopted.add(another);
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")).roots, [another]);
});

test("POST 后共享 config/会话浅拷贝、目录授权、Undo 和两类 Git 立即生效", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const shared = [configured];
  const config = { allowedFilesystemRoots: shared };
  const sessionConfig = { ...config };
  const store = new FilesystemRootsStore(file, shared); await store.load();
  const undo = new UndoWorkspaceAccess(shared, path.join(base, "undo"));
  const status = new WorkspaceGitStatusService(shared);
  const history = new WorkspaceGitHistoryService(shared);
  assert.equal(isPathWithinAllowedRoots(extra, config.allowedFilesystemRoots), false);
  await assert.rejects(undo.resolve(extra), { code: "unsafe_path" });
  await assert.rejects(status.load({ workspacePath: extra }), /workspace_not_allowed/);
  await assert.rejects(history.load({ workspacePath: extra }), /workspace_not_allowed/);
  const response = await handleFilesystemRootsRoute({ method: "POST", pathname: "/filesystem/roots", authorized: true,
    readBody: async () => ({ path: extra }) }, store, (root) => {
    status.addAllowedFilesystemRoot(root); history.addAllowedFilesystemRoot(root);
  });
  assert.equal(response?.statusCode, 200);
  assert.equal(config.allowedFilesystemRoots, sessionConfig.allowedFilesystemRoots);
  assert.equal(isPathWithinAllowedRoots(extra, sessionConfig.allowedFilesystemRoots), true);
  assert.equal((await undo.resolve(extra)).root, extra);
  assert.equal((await status.load({ workspacePath: extra })).state, "not-repository");
  assert.equal((await history.load({ workspacePath: extra })).state, "not-repository");
});

test("并发添加不丢更新，别名/重复幂等，32 个新增上限不限制配置根", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const alias = path.join(base, "alias"); await fs.symlink(extra, alias, "dir");
  const store = new FilesystemRootsStore(file, [configured]); await store.load();
  await Promise.all([store.add(extra), store.add(alias), store.add(extra + path.sep)]);
  const additions = Array.from({ length: 31 }, (_, index) => path.join(base, String(index)));
  await Promise.all(additions.map((root) => fs.mkdir(root)));
  await Promise.all(additions.map((root) => store.add(root)));
  assert.equal(store.snapshot().roots.length, 33);
  assert.equal(JSON.parse(await fs.readFile(file, "utf8")).roots.length, 32);
  const overflow = path.join(base, "overflow"); await fs.mkdir(overflow);
  await assert.rejects(store.add(overflow), /filesystem_roots_limit/);
  assert.equal((await store.add(alias)).path, extra);
  assert.equal((await store.add(configured)).path, configured);
  const child = path.join(extra, "child"); await fs.mkdir(child);
  const persisted = await fs.readFile(file, "utf8");
  assert.deepEqual(await store.add(child), { ...store.snapshot(), path: child });
  assert.equal(store.snapshot().roots.length, 33);
  assert.equal(await fs.readFile(file, "utf8"), persisted);
});

test("选择已有根内子目录仅返回真实路径，同前缀的兄弟目录仍需独立授权", async (t) => {
  const { base, configured, file } = await fixture(t);
  const child = path.join(configured, "nested", "child");
  const sibling = configured + "-sibling";
  const alias = path.join(base, "alias");
  await fs.mkdir(child, { recursive: true });
  await fs.mkdir(sibling);
  await fs.symlink(child, alias, "dir");
  const saved: string[][] = [];
  const published: string[] = [];
  const store = new FilesystemRootsStore(file, [configured], {
    save: (_, document) => { saved.push([...document.roots]); },
  });
  await store.load();
  const post = (value: string) => handleFilesystemRootsRoute({
    method: "POST", pathname: "/filesystem/roots", authorized: true, readBody: async () => ({ path: value }),
  }, store, (root) => published.push(root));
  const initial = store.snapshot();
  assert.deepEqual(await post(alias), { statusCode: 200, body: { ...initial, path: child } });
  assert.deepEqual(store.snapshot(), initial);
  assert.deepEqual(saved, []);
  assert.deepEqual(published, []);
  await post(sibling);
  assert.deepEqual(saved, [[sibling]]);
  assert.deepEqual(published, [sibling]);
  const nested = path.join(sibling, "nested");
  await fs.mkdir(nested);
  assert.deepEqual(await post(nested), { statusCode: 200, body: { ...store.snapshot(), path: nested } });
  assert.deepEqual(saved, [[sibling]]);
  assert.deepEqual(published, [sibling]);
});

test("非法路径、文件、不存在及无访问权限拒绝，保存失败不发布且后续能恢复", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const store = new FilesystemRootsStore(file, [configured]); await store.load();
  for (const invalid of [undefined, null, 123, [], {}, "", "relative", " /root", "/a\0b", "/" + "a".repeat(4096)]) {
    await assert.rejects(store.add(invalid), /filesystem_root_invalid/);
  }
  await assert.rejects(store.add(path.join(base, "missing")), /filesystem_root_unavailable/);
  const regular = path.join(base, "regular"); await fs.writeFile(regular, "file");
  await assert.rejects(store.add(regular), /filesystem_root_not_directory/);
  const inaccessible = new FilesystemRootsStore(file, [configured], { access: async () => { throw new Error("EACCES"); } });
  await inaccessible.load(); await assert.rejects(inaccessible.add(extra), /filesystem_root_unavailable/);
  // 真实 rename 失败，而不是只 mock 保存函数：正式文件位置为目录。
  await fs.mkdir(file, { recursive: true });
  await assert.rejects(store.add(extra), /filesystem_roots_storage_failed/);
  assert.deepEqual(store.snapshot().roots, [configured]);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ["filesystem-roots.json"]);
  await fs.rmdir(file);
  await store.add(extra);
  assert.deepEqual(store.snapshot().roots, [configured, extra]);
});

test("新增不重新 realpath 已有根；重启拒绝被替换为 symlink 的持久化根", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const outside = path.join(base, "outside"); await fs.mkdir(outside);
  const store = new FilesystemRootsStore(file, [configured]); await store.load();
  await store.add(extra);
  await fs.rmdir(configured); await fs.symlink(outside, configured, "dir");
  const newRoot = path.join(outside, "new"); await fs.mkdir(newRoot); await store.add(newRoot);
  assert.deepEqual(store.snapshot().roots, [configured, extra, newRoot]);
  await fs.rmdir(extra); await fs.symlink(outside, extra, "dir");
  const restarted = new FilesystemRootsStore(file, [configured]);
  await assert.rejects(restarted.load(), /filesystem_roots_storage_failed/);
  assert.deepEqual(restarted.snapshot().roots, [configured]);
});

test("损坏/超限存储不部分发布，队列最多32个且读取不阻塞", async (t) => {
  const { configured, extra, file } = await fixture(t);
  await fs.mkdir(path.dirname(file));
  for (const content of ["invalid", JSON.stringify({ version: 2, roots: [] }),
    JSON.stringify({ version: 1, roots: [extra, "relative"] }), " ".repeat(FILESYSTEM_ROOT_LIMITS.storageBytes + 1)]) {
    await fs.writeFile(file, content);
    const broken = new FilesystemRootsStore(file, [configured]);
    await assert.rejects(broken.load(), /filesystem_roots_storage_failed/);
    assert.deepEqual(broken.snapshot().roots, [configured]);
  }
  await fs.unlink(file);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const store = new FilesystemRootsStore(file, [configured], { save: () => gate }); await store.load();
  const pending = Array.from({ length: 32 }, () => store.add(extra));
  await assert.rejects(store.add(extra), /filesystem_roots_busy/);
  assert.deepEqual(store.snapshot().roots, [configured]);
  release(); await Promise.all(pending);
  assert.deepEqual(store.snapshot().roots, [configured, extra]);
});

test("roots 路由认证、body 8KiB 上限、错误脱敏和成功发布", async (t) => {
  const { configured, extra, file } = await fixture(t);
  const store = new FilesystemRootsStore(file, [configured]); await store.load();
  let reads = 0; const published: string[] = [];
  const request = { method: "POST", pathname: "/filesystem/roots", authorized: false,
    readBody: async () => { reads++; return { path: extra }; } };
  const run = (override: Partial<typeof request> = {}) => handleFilesystemRootsRoute({ ...request, ...override }, store, (root) => published.push(root));
  assert.equal((await run())?.statusCode, 401); assert.equal(reads, 0);
  assert.deepEqual((await run({ authorized: true, method: "GET" }))?.body, { roots: [configured], defaultRoot: configured });
  assert.equal((await run({ authorized: true, method: "DELETE" }))?.statusCode, 405);
  assert.equal((await run({ authorized: true }))?.statusCode, 200);
  assert.deepEqual(published, [extra]);
  for (const [code, status] of [["invalid_json_body", 400], ["request_body_too_large", 413]] as const) {
    assert.equal((await run({ authorized: true, readBody: async () => { throw new JsonBodyReadError(code); } }))?.statusCode, status);
  }
  const stream = new PassThrough();
  const oversized = readJsonBody(stream as http.IncomingMessage, FILESYSTEM_ROOT_LIMITS.bodyBytes);
  stream.end(JSON.stringify({ path: "/" + "a".repeat(8192) }));
  await assert.rejects(oversized, /request_body_too_large/);
  const failing = new FilesystemRootsStore(file, [configured], { save: () => { throw new Error("secret /private/path"); } });
  await failing.load();
  const result = await handleFilesystemRootsRoute({ ...request, authorized: true, readBody: async () => ({ path: os.tmpdir() }) }, failing,
    () => assert.fail("保存失败不能发布"));
  assert.equal(result?.statusCode, 500); assert.doesNotMatch(JSON.stringify(result), /secret|private/);
});

test("重启仅对目录 ENOENT 告警跳过并保留磁盘记录；悬空 symlink/非目录/EACCES 仍拒绝启动", async (t) => {
  const { configured, extra, file, base } = await fixture(t);
  const removed = path.join(base, "temp-removed");
  const added = path.join(base, "after-restart");
  await fs.mkdir(removed);
  await fs.mkdir(added);
  const initial = new FilesystemRootsStore(file, [configured]);
  await initial.load();
  await initial.add(removed);
  await initial.add(extra);
  await fs.rmdir(removed);

  const warnings: string[] = [];
  const restarted = new FilesystemRootsStore(file, [configured], { warn: (msg) => warnings.push(msg) });
  await restarted.load();
  assert.deepEqual(restarted.snapshot().roots, [configured, extra]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /temp-removed/);

  // 后续新增其他根目录时，仍保留磁盘中暂时不可用的记录（防外置盘误删）。
  await restarted.add(added);
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")).roots, [removed, extra, added]);

  // 若目录恢复后重新 add，直接激活而不重复写入磁盘记录。
  await fs.mkdir(removed);
  const beforeReadd = await fs.readFile(file, "utf8");
  assert.equal((await restarted.add(removed)).path, removed);
  assert.equal(await fs.readFile(file, "utf8"), beforeReadd);
  assert.deepEqual(restarted.snapshot().roots, [configured, extra, added, removed]);

  // 悬空 symlink 不能被误判为 ENOENT 跳过。
  const dangling = path.join(base, "dangling");
  await fs.symlink(path.join(base, "never-existed"), dangling, "dir");
  await fs.writeFile(file, JSON.stringify({ version: 1, roots: [dangling] }));
  const badSymlink = new FilesystemRootsStore(file, [configured]);
  await assert.rejects(badSymlink.load(), /filesystem_roots_storage_failed/);
  assert.deepEqual(badSymlink.snapshot().roots, [configured]);

  // 非目录（普通文件）与访问权限错误（EACCES）仍保持 fail-closed。
  const regular = path.join(base, "regular-root");
  await fs.writeFile(regular, "x");
  await fs.writeFile(file, JSON.stringify({ version: 1, roots: [regular] }));
  await assert.rejects(new FilesystemRootsStore(file, [configured]).load(), /filesystem_roots_storage_failed/);

  await fs.writeFile(file, JSON.stringify({ version: 1, roots: [extra] }));
  const denied = new FilesystemRootsStore(file, [configured], { access: async () => { throw new Error("EACCES"); } });
  await assert.rejects(denied.load(), /filesystem_roots_storage_failed/);
  assert.deepEqual(denied.snapshot().roots, [configured]);
});
