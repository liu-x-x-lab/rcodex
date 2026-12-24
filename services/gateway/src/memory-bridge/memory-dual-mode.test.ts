import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { MemoryBridgeService } from "./memory-bridge-service.js";
import { MemoryGovernanceService } from "./memory-governance-service.js";
import { handleMemoryGovernanceRoute } from "./memory-governance-route.js";
import { OPENVIKING_CONFIG_DEFAULTS } from "./memory-bridge-types.js";

async function setup(t: TestContext, enabled = false) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "ov-mode-"));
  const bridge = new MemoryBridgeService({
    dataDir, openViking: { ...OPENVIKING_CONFIG_DEFAULTS, enabled, baseUrl: "http://127.0.0.1:1933" },
    fetchImpl: async (url) => Response.json(String(url).endsWith("/health") ? { healthy: true } : { user: "test" }),
  });
  t.after(async () => {
    bridge.dispose();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const service = new MemoryGovernanceService({ bridge });
  const route = async (name: string, body?: object) => handleMemoryGovernanceRoute({
    pathname: "/memory/v2/" + name, method: body ? "POST" : "GET", searchParams: new URLSearchParams(),
    authorized: true, readBody: async () => body,
  }, service, bridge);
  await bridge.initialize();
  if (enabled) await bridge.getOpenVikingSnapshot({ probe: true });
  return { bridge, service, route, dataDir };
}

async function until(done: () => boolean) {
  for (let i = 0; i < 200 && !done(); i++) await delay(10);
  assert.ok(done());
}

const note = { title: "发布说明", content: "发布前核对产物版本与提交号", scope: "project" as const, projectId: "demo", forceCreate: true };

test("热切停用调度，降级只允许置顶，恢复本地调度", async t => {
  const { bridge, service, route } = await setup(t);
  const governor = t.mock.method(bridge.autoGovernor, "dispose");
  const dream = t.mock.method(bridge.dreamConsolidator, "dispose");
  assert.equal((await route("local-to-ov/start", {}))?.statusCode, 409);
  await bridge.updateOpenVikingConfig({ enabled: true });
  assert.equal(governor.mock.callCount(), 1);
  assert.equal(dream.mock.callCount(), 1);
  const remote = await service.createEntry(note);
  assert.ok(remote.entry);
  assert.equal((await bridge.governanceStore.listEntries()).length, 0);
  bridge.client.recordProbeFailure("offline");
  const status = await service.getStatus();
  assert.equal(status.health, "degraded");
  assert.equal(status.engineMode, "openviking_native");
  for (const name of ["auto-govern", "dream/run", "conflicts/batch", "stale/batch"]) {
    assert.equal((await route(name, {}))?.statusCode, 409);
  }
  assert.equal((await route("local-to-ov/start", {}))?.statusCode, 503);
  await assert.rejects(service.createEntry(note), { code: "openviking_unavailable" });
  await service.createEntry({ ...note, pinned: true });
  assert.equal((await bridge.governanceStore.listEntries())[0]?.pinned, true);
  const previous = bridge.autoGovernor;
  await bridge.updateOpenVikingConfig({ enabled: false });
  assert.notEqual(previous, bridge.autoGovernor);
  assert.equal((await service.getStatus()).engineMode, "local_managed");
  await service.createEntry(note);
  assert.equal((await bridge.governanceStore.listEntries()).length, 2);
});

test("原生会话串行、异步、长度有界、失败不回写本地", async t => {
  const { bridge, service } = await setup(t, true);
  const gate = Promise.withResolvers<void>();
  const calls: string[] = [];
  const ids = new Set<string>();
  bridge.client.createSession = async id => { calls.push("create"); ids.add(id!); await gate.promise; return { session_id: id }; };
  bridge.client.addSessionMessages = async (id, messages) => {
    assert.ok(ids.has(id));
    assert.equal(messages.at(-1)?.content.length, 8000);
    calls.push("add");
  };
  bridge.client.commitSession = async () => { calls.push("commit"); };
  const send = () => bridge.recordTurnWithResult({}, { sourceType: "taskbot_turn", sessionKey: "test", userPrompt: "任务", summary: "好".repeat(9000) });
  await send();
  await send();
  assert.deepEqual(calls, ["create"]);
  gate.resolve();
  await until(() => bridge.ovSessionSync.syncedSessions === 1);
  assert.deepEqual(calls, ["create", "add", "commit"]);
  assert.equal(ids.size, 1);
  bridge.client.commitSession = async () => { throw new Error("private-error"); };
  const status = await service.getStatus();
  assert.equal(status.bufferedTurns, 1);
  assert.ok(status.commitCooldownSec! > 0);
  await bridge.recordTurnWithResult({}, { sourceType: "taskbot_turn", sessionKey: "other", summary: "另一条明确的会话内容" });
  await bridge.flushBatchBuffers();
  await until(() => !!bridge.ovSessionSync.lastCommitError);
  assert.doesNotMatch((await service.getStatus()).ovSessionSync!.lastCommitError!, /private-error/);
  assert.equal((await bridge.governanceStore.listEntries()).length, 0);
});

test("投放过滤权限和状态，单飞、重试、增量与取消不改原件", async t => {
  const { bridge, route, service, dataDir } = await setup(t);
  const a = (await service.createEntry(note)).entry!;
  const b = (await service.createEntry(note)).entry!;
  const c = (await service.createEntry(note)).entry!;
  await service.forgetEntry(c.id, { version: c.version });
  await service.createEntry({ ...note, scope: "user", projectId: undefined });
  assert.equal((await bridge.localToOv.preview()).pendingCount, 2);
  await bridge.updateOpenVikingConfig({ enabled: true });
  const store = bridge.governanceStore;
  const original = await store.readEntryBody(a.uri);
  const writes: string[] = [];
  bridge.client.writeContent = async ({ uri }) => {
    writes.push(uri);
    if (uri === a.uri) throw new Error("private-error");
  };
  const job = bridge.localToOv.start();
  assert.equal(bridge.localToOv.start(), job);
  await until(() => !!job.finishedAt);
  assert.equal(job.failed, 1);
  assert.equal(job.synced, 1);
  assert.deepEqual(writes, [a.uri, b.uri]);
  assert.equal((await bridge.localToOv.preview()).alreadySyncedCount, 1);
  bridge.client.writeContent = async ({ uri }) => { writes.push(uri); };
  const retry = bridge.localToOv.start(true);
  await until(() => !!retry.finishedAt);
  assert.deepEqual(writes, [a.uri, b.uri, a.uri]);
  assert.equal((await fs.stat(path.join(dataDir, "memory-cache/local-to-ov-cursor.json"))).mode & 0o777, 0o600);
  const again = bridge.localToOv.start();
  await until(() => !!again.finishedAt);
  assert.equal(again.skipped, 2);
  assert.deepEqual(await store.readEntryBody(a.uri), original);
  await store.writeEntry((await store.getEntryById(a.id))!, "更新后需要再次投放");
  assert.equal((await bridge.localToOv.preview()).pendingCount, 1);
  const cancelled = bridge.localToOv.start();
  await route("local-to-ov/cancel", {});
  await until(() => !!cancelled.finishedAt);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(writes.length, 3);
});

test("目标切换隔离失败项，任务中轮询复用统计", async t => {
  const { bridge, service } = await setup(t);
  await service.createEntry(note);
  const second = (await service.createEntry(note)).entry!;
  await bridge.updateOpenVikingConfig({ enabled: true });
  const gate = Promise.withResolvers<void>();
  bridge.client.writeContent = async ({ uri }) => {
    if (uri === second.uri) {
      await gate.promise;
      throw new Error("failed");
    }
  };
  const first = bridge.localToOv.start();
  await until(() => first.synced === 1);
  const reads = t.mock.method(bridge.governanceStore, "listEntries");
  assert.equal((await bridge.localToOv.preview()).pendingCount, 1);
  await bridge.localToOv.preview();
  assert.equal(reads.mock.callCount(), 1);
  gate.resolve();
  await until(() => !!first.finishedAt);
  assert.equal(first.failed, 1);
  await bridge.updateOpenVikingConfig({ enabled: true, baseUrl: "http://127.0.0.1:1934" });
  const preview = await bridge.localToOv.preview();
  assert.equal(preview.activeJob, null);
  assert.equal(preview.pendingCount, 2);
  const retry = bridge.localToOv.start(true);
  await until(() => !!retry.finishedAt);
  assert.equal(retry.total, 0);
});

test("OV 独有条目可浏览、搜索、分层读取、置顶并按权限删除", async t => {
  const { bridge, service } = await setup(t, true);
  const uri = "viking://user/test/memories/preferences/terminal.md";
  const other = "viking://user/other/memories/preferences/private.md";
  const dirs = ["viking://user/test", "viking://user/test/memories", "viking://user/test/memories/preferences"];
  bridge.client.listDirectory = async root => {
    const i = dirs.indexOf(root);
    if (i < 0) return [];
    if (i < dirs.length - 1) return [{ uri: dirs[i + 1]!, isDir: true }];
    return [{ uri }, { uri: other }, { uri: uri.replace("terminal", "second") }];
  };
  bridge.client.find = async () => ({ memories: [{ uri, abstract: "终端偏好" }, { uri: other }, { uri },
    { uri: "viking://resources/projects/other/repo-map/_index.md" }] });
  const found = await service.listEntries({ query: "终端" });
  assert.deepEqual(found.items.map(e => e.uri), [uri]);
  const entry = found.items[0]!;
  assert.equal(entry.abstract, "终端偏好");
  assert.equal((await service.listEntries({ scope: "project", projectId: "demo", query: "终端" })).items.length, 0);
  const first = await service.listEntries({ limit: 1 });
  assert.ok(first.nextCursor);
  const second = await service.listEntries({ limit: 1, cursor: first.nextCursor });
  assert.equal(second.nextCursor, null);
  assert.ok([...first.items, ...second.items].some(e => e.id === entry.id));
  assert.notEqual(first.items[0]?.id, second.items[0]?.id);
  bridge.client.readAbstract = async () => "摘要";
  bridge.client.readOverview = async () => "概览";
  bridge.client.readContent = async () => "远端完整正文";
  for (const [level, expected] of [["abstract", "摘要"], ["overview", "概览"], ["full", "远端完整正文"]] as const) {
    const detail = await service.getEntryContent(entry.id, level);
    assert.equal(detail.content, expected);
    assert.equal(detail.source, "openviking");
  }
  assert.equal((await bridge.governanceStore.listEntries()).length, 0);
  const pin = await service.pinEntry(entry.id, { pinned: true, version: entry.version });
  assert.equal((await service.listEntries({ status: "pinned" })).items[0]?.uri, uri);
  assert.equal((await service.listEntries({ query: "终端" })).items[0]?.pinned, true);
  await assert.rejects(service.forgetEntry(entry.id, { version: pin.entry.version }), { statusCode: 409 });
  const deleted: string[] = [];
  bridge.client.deleteFs = async target => { deleted.push(target); };
  await assert.rejects(service.permanentDeleteEntry(entry.id, { confirmed: false }), { statusCode: 400 });
  await bridge.updateOpenVikingConfig({ enabled: true, baseUrl: "http://127.0.0.1:1934" });
  await assert.rejects(service.getEntryContent(entry.id), { statusCode: 404 });
  await assert.rejects(service.permanentDeleteEntry(entry.id, { confirmed: true }), { statusCode: 404 });
  assert.deepEqual(deleted, []);
});

test("OV 断连不暴露旧台账，置顶仍可浏览", async t => {
  const { bridge, service } = await setup(t);
  await service.createEntry(note);
  await service.createEntry({ ...note, pinned: true });
  await bridge.updateOpenVikingConfig({ enabled: true });
  bridge.client.recordProbeFailure("offline");
  for (const query of ["", "发布"]) {
    const page = await service.listEntries({ query });
    assert.equal(page.items.length, 0);
    assert.ok(page.degradedReason);
  }
  assert.equal((await service.listEntries({ status: "pinned" })).items.length, 1);
});

test("目录接口兼容数组和 entries 返回格式，遍历有界、删除仅针对已授权文件", async t => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "ov-catalog-"));
  const root = "viking://resources/projects/demo";
  const requests: string[] = [];
  const deletes: string[] = [];
  const bridge = new MemoryBridgeService({
    dataDir, openViking: { ...OPENVIKING_CONFIG_DEFAULTS, enabled: true, baseUrl: "http://127.0.0.1:1933" },
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      const uri = url.searchParams.get("uri")!;
      if (url.pathname === "/health") return Response.json({ healthy: true });
      if (url.pathname === "/api/v1/system/status") return Response.json({ user: "test" });
      if (url.pathname === "/api/v1/fs" && init?.method === "DELETE") {
        deletes.push(uri);
        return Response.json({});
      }
      assert.equal(url.pathname, "/api/v1/fs/ls");
      requests.push(uri);
      if (uri === root) return Response.json({ status: "ok", result: { entries: [
        { name: "decisions", isDir: true }, { name: "repo-map", isDir: true },
        { uri: root + "/../secrets", isDir: true }, { uri: "viking://resources/projects/other", isDir: true },
      ] } });
      return Response.json(Array.from({ length: 100 }, (_, i) => ({ name: i + ".md", type: "file" })));
    },
  });
  t.after(async () => {
    bridge.dispose();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  await bridge.initialize();
  await bridge.getOpenVikingSnapshot({ probe: true });
  const service = new MemoryGovernanceService({ bridge });
  const page = await service.listEntries({ scope: "project", projectId: "demo" });
  assert.equal(page.totalEstimate, 80);
  assert.deepEqual(requests, [root, root + "/decisions"]);
  const entry = page.items[0]!;
  await service.permanentDeleteEntry(entry.id, { confirmed: true });
  assert.deepEqual(deletes, [entry.uri]);
  await assert.rejects(service.getEntryContent(entry.id), { statusCode: 404 });
});

test("远端目录最多保留一千个映射，切换时拒收旧请求结果", async t => {
  const { bridge, service } = await setup(t, true);
  bridge.client.find = async ({ query }) => ({
    resources: Array.from({ length: 80 }, (_, i) => ({ uri: "viking://resources/projects/demo/decisions/" + query + i + ".md" })),
  });
  const first = (await service.listEntries({ query: "first" })).items[0]!;
  for (let i = 1; i <= 13; i++) await service.listEntries({ query: "page" + i + "-" });
  await assert.rejects(service.getEntryContent(first.id), { statusCode: 404 });
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  bridge.client.find = async () => {
    started.resolve();
    await gate.promise;
    return { resources: [{ uri: first.uri }] };
  };
  const late = service.listEntries({ query: "late" });
  await started.promise;
  await bridge.updateOpenVikingConfig({ enabled: true, baseUrl: "http://127.0.0.1:1934" });
  gate.resolve();
  assert.deepEqual((await late).items, []);
  const replacement = (await service.listEntries({ query: "again" })).items[0]!;
  assert.notEqual(replacement.id, first.id);
  await assert.rejects(service.permanentDeleteEntry(first.id, { confirmed: true }), { statusCode: 404 });
});

test("远端编辑、分类与改域可连续保存，旧版本及改域失败不会删除旧正文", async t => {
  const { bridge, service } = await setup(t, true);
  const files = new Map<string, string>();
  bridge.client.writeContent = async ({ uri, content }) => { files.set(uri, content); };
  bridge.client.readContent = async uri => files.get(uri)!;
  bridge.client.find = async () => ({ resources: [...files.keys()].map(uri => ({ uri })) });
  bridge.client.deleteFs = async uri => { files.delete(uri); };
  const original = (await service.createEntry(note)).entry!;
  const { entry } = await service.patchEntry(original.id, {
    version: original.version, title: "改后标题", content: "变更后的完整记忆正文", relatedPaths: ["src/test.ts"],
  });
  assert.equal(entry.version, original.version + 1);
  await assert.rejects(service.patchEntry(original.id, { version: original.version, title: "迟到" }), { statusCode: 409 });
  const classified = await service.updateApplicability(entry.id, { version: entry.version, applicability: { mode: "always" } });
  const reloaded = new MemoryGovernanceService({ bridge });
  const found = (await reloaded.listEntries({ query: "改后" })).items[0]!;
  assert.equal(found.title, "改后标题");
  assert.equal(found.applicability?.mode, "always");
  assert.equal(found.version, classified.entry.version);
  assert.equal((await reloaded.getEntryContent(found.id, "full")).content, "变更后的完整记忆正文");
  const move = () => reloaded.patchEntry(found.id, { version: found.version, targetScope: "group", targetGroupId: "review" });
  const write = bridge.client.writeContent;
  bridge.client.writeContent = async () => { throw new Error("offline"); };
  await assert.rejects(move(), { statusCode: 503 });
  assert.ok(files.has(entry.uri));
  bridge.client.writeContent = write;
  const moved = await move();
  assert.equal(moved.migratedFromUri, entry.uri);
  assert.match(moved.entry.uri, /^viking:\/\/resources\/groups\/review\//);
  assert.equal(moved.entry.projectId, undefined);
  assert.ok(!files.has(entry.uri));
  assert.match(files.get(moved.entry.uri)!, /变更后的完整记忆正文/);
  assert.equal((await bridge.governanceStore.listEntries()).length, 0);
  await assert.rejects(reloaded.getEntryContent(entry.id), { statusCode: 404 });
});

test("无标签目录在遗忘和永久删除后不再展示，已取消置顶副本退出本地活跃集", async t => {
  const { bridge, service } = await setup(t, true);
  const uris = ["a", "b", "c"].map(name => "viking://resources/projects/demo/decisions/" + name + ".md");
  bridge.client.listDirectory = async root => root === "viking://resources/projects" ? uris.map(uri => ({ uri })) : [];
  bridge.client.find = async () => ({ resources: uris.map(uri => ({ uri })) });
  bridge.client.readContent = async () => "完整的远端正文";
  bridge.client.setTags = async () => ({});
  bridge.client.deleteFs = async () => ({});
  const page = await service.listEntries({});
  assert.equal(page.items.length, 3);
  for (const [i, entry] of page.items.entries()) {
    let version = entry.version;
    if (i) {
      const pin = await service.pinEntry(entry.id, { pinned: true, version });
      version = (await service.pinEntry(entry.id, { pinned: false, version: pin.entry.version })).entry.version;
    }
    if (i === 2) await service.permanentDeleteEntry(entry.id, { confirmed: true });
    else await service.forgetEntry(entry.id, { version });
    await assert.rejects(service.getEntryContent(entry.id), { statusCode: 404 });
  }
  const reloaded = new MemoryGovernanceService({ bridge });
  for (const query of ["", "测试"]) {
    const result = await reloaded.listEntries({ query });
    assert.equal(result.degradedReason, undefined);
    assert.equal(result.items.length, 0);
  }
  assert.equal((await bridge.localToOv.preview()).eligibleCount, 0);
  await bridge.updateOpenVikingConfig({ enabled: false });
  assert.equal((await service.listEntries({})).items.length, 0);
});

test("取消置顶后编辑、再置顶、分类，副本和远端版本一致", async t => {
  const { bridge, service } = await setup(t, true);
  let raw = "";
  bridge.client.writeContent = async ({ content }) => { raw = content; };
  bridge.client.readContent = async () => raw;
  const initial = (await service.createEntry(note)).entry!;
  const pin = await service.pinEntry(initial.id, { version: initial.version, pinned: true });
  const unpin = await service.pinEntry(initial.id, { version: pin.entry.version, pinned: false });
  const edit = await service.patchEntry(initial.id, { version: unpin.entry.version, content: "最新版远端正文" });
  const repin = await service.pinEntry(initial.id, { version: edit.entry.version, pinned: true });
  const classified = await service.updateApplicability(initial.id, { version: repin.entry.version, applicability: { mode: "always" } });
  const local = await bridge.governanceStore.getEntryByUri(initial.uri);
  assert.equal(local?.version, classified.entry.version);
  assert.equal(local?.applicability?.mode, "always");
  assert.equal((await bridge.governanceStore.readEntryBody(initial.uri))?.body, "最新版远端正文");
});

test("改域在途切换 OV 后不得向新服务发送删除请求", async t => {
  const { bridge, service } = await setup(t, true);
  const entry = (await service.createEntry(note)).entry!;
  const start = Promise.withResolvers<void>();
  const end = Promise.withResolvers<void>();
  bridge.client.readContent = async () => "旧端的记忆正文";
  bridge.client.writeContent = async () => { start.resolve(); await end.promise; };
  const deleted = t.mock.method(bridge.client, "deleteFs", async () => ({}));
  const move = service.patchEntry(entry.id, { version: entry.version, targetScope: "group", targetGroupId: "demo" });
  await start.promise;
  await bridge.updateOpenVikingConfig({ enabled: true, baseUrl: "http://127.0.0.1:1934" });
  end.resolve();
  await assert.rejects(move, { statusCode: 409 });
  assert.equal(deleted.mock.callCount(), 0);
});
