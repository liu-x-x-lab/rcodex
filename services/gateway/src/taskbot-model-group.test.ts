import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { StoredProviderConfig } from "./provider-config.js";
import { ProviderModelDiscoveryService } from "./provider-model-discovery-service.js";
import { handleTaskBotModelGroupRoute } from "./taskbot-model-group-route.js";
import { TaskBotModelGroupService } from "./taskbot-model-group-service.js";
import { TASKBOT_MODEL_GROUP_BATCH_MAX_BOTS, TASKBOT_MODEL_GROUP_BATCH_MAX_GROUPS, TASKBOT_MODEL_GROUP_MAX_HISTORY } from "./taskbot-model-group-types.js";
import { handleTaskBotAdminRoute } from "./taskbot-route.js";
import type { TaskBotService } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";
import { TaskBotValidationError } from "./taskbot-types.js";

function provider(id: string, models: string[], overrides: Partial<Record<string, unknown>> = {}): StoredProviderConfig {
  return {
    id,
    type: "codex",
    displayName: id,
    enabled: true,
    baseUrl: "https://api.example.invalid/v1",
    providerName: id,
    models,
    defaultModel: models[0] ?? "",
    modelsSource: "manual",
    updatedAt: new Date(0).toISOString(),
    order: 0,
    ...overrides,
  } as StoredProviderConfig;
}

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-model-groups-"));
  const taskBots = new TaskBotStore(root);
  await taskBots.createBot({ id: "bot-a", name: "甲", provider: "codex", model: "m1" });
  await taskBots.createBot({ id: "bot-b", name: "乙", provider: "codex", model: "m1" });
  const providers = new Map([
    ["provider-a", provider("provider-a", ["m1", "m2"])],
    ["provider-b", provider("provider-b", ["m2"], { defaultModel: "m2" })],
  ]);
  const syncCalls: string[] = [];
  const service = new TaskBotModelGroupService({
    taskBotStore: taskBots,
    providers: { getStored: (id) => providers.get(id) },
    syncPrimaryChatModelConfig: async (botId) => { syncCalls.push(botId); },
  });
  return { root, taskBots, service, providers, syncCalls };
}

test("模型分组：创建时校验 Provider、严格单归属并物化写穿", async () => {
  const fixtureData = await fixture();
  try {
    const created = await fixtureData.service.create({
      name: "研发统一模型",
      providerConfigId: "provider-a",
      model: "m1",
      memberBotIds: ["bot-a"],
    });
    assert.equal(created.group.memberCount, 1);
    const bot = await fixtureData.taskBots.requireBot("bot-a");
    assert.equal(bot.modelGroupId, created.group.id);
    assert.equal(bot.providerConfigId, "provider-a");
    assert.equal(bot.model, "m1");
    assert.equal((await fixtureData.service.list())[0]?.providerHealth, "ready");

    await assert.rejects(
      () => fixtureData.service.create({ name: "重复成员", providerConfigId: "provider-a", model: "m1", memberBotIds: ["bot-a"] }),
      (error: unknown) => error instanceof TaskBotValidationError && error.code === "model_group_member_already_grouped",
    );
    const second = await fixtureData.service.create({ name: "第二组", providerConfigId: "provider-a", model: "m1" });
    await assert.rejects(
      () => fixtureData.service.updateMembers(second.group.id, { botIds: ["bot-a"] }),
      (error: unknown) => error instanceof TaskBotValidationError && error.code === "model_group_member_already_grouped",
    );
  } finally {
    await fs.rm(fixtureData.root, { recursive: true, force: true });
  }
});

test("模型分组：转移成员、统一切换和温和下轮状态", async () => {
  const fixtureData = await fixture();
  try {
    const group = await fixtureData.service.create({ name: "主组", providerConfigId: "provider-a", model: "m1", memberBotIds: ["bot-a"] });
    const revision = group.group.revision;
    const updated = await fixtureData.service.updateMembers(group.group.id, { addBotIds: ["bot-b"], expectedRevision: revision });
    assert.deepEqual(updated.addedBotIds, ["bot-b"]);
    assert.equal(updated.group.memberCount, 2);
    assert.equal(updated.group.revision, revision + 1);
    assert.deepEqual([...new Set(fixtureData.syncCalls)].sort(), ["bot-a", "bot-b"]);
    const before = await fixtureData.service.switchPreview(group.group.id, { providerConfigId: "provider-b", model: "m2", expectedRevision: updated.group.revision });
    assert.equal(before.summary.totalMembers, 2);
    assert.equal(before.summary.willUpdateCount, 2);
    assert.equal(before.summary.runningNowCount, 0);

    const switched = await fixtureData.service.switch(group.group.id, {
      providerConfigId: "provider-b",
      model: "m2",
      expectedRevision: updated.group.revision,
    });
    assert.deepEqual(switched.updatedBotIds.sort(), ["bot-a", "bot-b"]);
    assert.deepEqual(switched.deferredRunningBotIds, []);
    for (const id of ["bot-a", "bot-b"]) {
      const bot = await fixtureData.taskBots.requireBot(id);
      assert.equal(bot.modelGroupId, group.group.id);
      assert.equal(bot.providerConfigId, "provider-b");
      assert.equal(bot.model, "m2");
    }
    await assert.rejects(
      () => fixtureData.service.switch(group.group.id, { providerConfigId: "provider-b", model: "m2", expectedRevision: 1 }),
      (error: unknown) => error instanceof TaskBotValidationError && error.code === "model_group_revision_conflict",
    );
  } finally {
    await fs.rm(fixtureData.root, { recursive: true, force: true });
  }
});

test("模型分组：组内直接改模型返回 409，显式脱离后允许独立配置", async () => {
  const fixtureData = await fixture();
  try {
    const group = await fixtureData.service.create({ name: "跟随组", providerConfigId: "provider-a", model: "m1", memberBotIds: ["bot-a"] });
    await assert.doesNotReject(() => fixtureData.service.assertBotModelPatchAllowed("bot-a", false, { name: "只改名称" }));
    await assert.doesNotReject(() => fixtureData.service.assertBotModelPatchAllowed("bot-a", false, { providerConfigId: "provider-a", model: "m1" }));
    await assert.rejects(
      () => fixtureData.service.assertBotModelPatchAllowed("bot-a", false, { providerConfigId: "provider-b", model: "m2" }),
      (error: unknown) => error instanceof TaskBotValidationError
        && error.code === "taskbot_managed_by_model_group"
        && error.statusCode === 409,
    );
    const allowed = await fixtureData.service.assertBotModelPatchAllowed("bot-a", true, { providerConfigId: "provider-b", model: "m2" });
    assert.equal(allowed.modelChanged, true);
    await fixtureData.taskBots.updateBot("bot-a", { modelGroupId: null, providerConfigId: "provider-b", model: "m2" });
    const detached = await fixtureData.taskBots.requireBot("bot-a");
    assert.equal(detached.modelGroupId, undefined);
    assert.equal(detached.providerConfigId, "provider-b");
    assert.equal((await fixtureData.service.get(group.group.id)).memberCount, 0);
  } finally {
    await fs.rm(fixtureData.root, { recursive: true, force: true });
  }
});

test("模型分组 PATCH：元信息与模型四元组原子保存，并在失败时零落盘", async () => {
  const fixtureData = await fixture();
  try {
    fixtureData.service.setRuntimeAccess({ isBotRunning: (botId) => botId === "bot-a" });
    const created = await fixtureData.service.create({ name: "原子组", description: "旧说明", providerConfigId: "provider-a", model: "m1", memberBotIds: ["bot-a", "bot-b"] });
    const syncCountAfterCreate = fixtureData.syncCalls.length;

    const metadataOnly = await fixtureData.service.update(created.group.id, {
      name: "元信息组",
      description: "新说明",
      expectedRevision: created.group.revision,
    });
    assert.equal(metadataOnly.group.name, "元信息组");
    assert.equal(metadataOnly.group.description, "新说明");
    assert.deepEqual(metadataOnly.updatedBotIds, []);
    assert.deepEqual(metadataOnly.deferredRunningBotIds, []);
    assert.equal(fixtureData.syncCalls.length, syncCountAfterCreate);
    assert.equal((await fixtureData.taskBots.requireBot("bot-a")).model, "m1");

    const atomicResult = await fixtureData.service.update(created.group.id, {
      name: "统一新模型",
      description: "模型与说明同时保存",
      providerConfigId: "provider-b",
      model: "m2",
      reasoningEffort: "high",
      expectedRevision: metadataOnly.group.revision,
    });
    assert.equal(atomicResult.group.name, "统一新模型");
    assert.equal(atomicResult.group.model, "m2");
    assert.equal(atomicResult.group.reasoningEffort, "high");
    assert.deepEqual(atomicResult.updatedBotIds.sort(), ["bot-a", "bot-b"]);
    assert.deepEqual(atomicResult.deferredRunningBotIds, ["bot-a"]);
    for (const botId of ["bot-a", "bot-b"]) {
      const bot = await fixtureData.taskBots.requireBot(botId);
      assert.equal(bot.providerConfigId, "provider-b");
      assert.equal(bot.model, "m2");
      assert.equal(bot.reasoningEffort, "high");
    }

    const stableGroup = await fixtureData.service.get(created.group.id);
    const stableBot = await fixtureData.taskBots.requireBot("bot-a");
    await assert.rejects(
      () => fixtureData.service.update(created.group.id, {
        name: "校验失败不应保存",
        providerConfigId: "provider-b",
        model: "not-listed",
        expectedRevision: stableGroup.revision,
      }),
      (error: unknown) => error instanceof TaskBotValidationError && error.code === "model_group_model_not_in_provider",
    );
    const afterValidationFailure = await fixtureData.service.get(created.group.id);
    assert.equal(afterValidationFailure.name, stableGroup.name);
    assert.equal(afterValidationFailure.revision, stableGroup.revision);
    assert.equal((await fixtureData.taskBots.requireBot("bot-a")).model, stableBot.model);

    await assert.rejects(
      () => fixtureData.service.update(created.group.id, { name: "冲突版本", expectedRevision: stableGroup.revision - 1 }),
      (error: unknown) => error instanceof TaskBotValidationError
        && error.code === "model_group_revision_conflict"
        && error.statusCode === 409,
    );

    const routeResponse = await handleTaskBotModelGroupRoute({
      method: "PATCH",
      pathname: `/taskbots/model-groups/${created.group.id}`,
      authorized: true,
      readBody: async () => ({ name: "路由原子保存", expectedRevision: afterValidationFailure.revision }),
    }, fixtureData.service);
    assert.equal(routeResponse?.status, 200);
    const routeBody = routeResponse?.body as Record<string, unknown>;
    assert.equal(routeBody.ok, true);
    assert.ok(Array.isArray(routeBody.updatedBotIds));
    assert.ok(Array.isArray(routeBody.deferredRunningBotIds));
    assert.ok(routeBody.group && typeof routeBody.group === "object");
  } finally {
    await fs.rm(fixtureData.root, { recursive: true, force: true });
  }
});

test("模型分组：切换到运行时默认 Provider 时清除旧模型", async () => {
  const fixtureData = await fixture();
  try {
    fixtureData.providers.set("antigravity", provider("antigravity", [], { type: "antigravity", defaultModel: "" }));
    const created = await fixtureData.service.create({ name: "运行时默认组", providerConfigId: "provider-a", model: "m1", memberBotIds: ["bot-a"] });
    const switched = await fixtureData.service.switch(created.group.id, { providerConfigId: "antigravity" });
    assert.equal(switched.group.model, undefined);
    const bot = await fixtureData.taskBots.requireBot("bot-a");
    assert.equal(bot.provider, "antigravity");
    assert.equal(bot.model, undefined);
    const persisted = JSON.parse(await fs.readFile(path.join(fixtureData.root, "taskbots", "_model-groups.json"), "utf8")) as { groups: Array<Record<string, unknown>> };
    assert.equal("model" in persisted.groups[0]!, false);
  } finally {
    await fs.rm(fixtureData.root, { recursive: true, force: true });
  }
});

test("模型分组：Provider 可用性校验与删除引用查询", async () => {
  const fixtureData = await fixture();
  try {
    await assert.rejects(
      () => fixtureData.service.create({ name: "缺模型", providerConfigId: "provider-a", model: "not-listed" }),
      (error: unknown) => error instanceof TaskBotValidationError && error.code === "model_group_model_not_in_provider",
    );
    fixtureData.providers.set("disabled", provider("disabled", ["m1"], { enabled: false }));
    await assert.rejects(
      () => fixtureData.service.create({ name: "停用组", providerConfigId: "disabled", model: "m1" }),
      (error: unknown) => error instanceof TaskBotValidationError && error.code === "model_group_provider_disabled",
    );
    const created = await fixtureData.service.create({ name: "引用组", providerConfigId: "provider-a", model: "m1", memberBotIds: ["bot-a"] });
    assert.deepEqual(await fixtureData.service.providerReferences("provider-a"), [{ id: created.group.id, name: "引用组", memberCount: 1 }]);
  } finally {
    await fs.rm(fixtureData.root, { recursive: true, force: true });
  }
});

for (const create of [true, false]) {
  const method = create ? "POST" : "PUT";
  test(method + " 整批预检、跨组去重、下轮生效及旧组通知", async t => {
    const { root, taskBots, service } = await fixture();
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    await taskBots.createBot({ id: "bot-c", name: "丙", provider: "codex" });
    const source = await service.create({ name: "旧组", providerConfigId: "provider-a", memberBotIds: ["bot-a", "bot-b"] });
    const target = { name: "新组", providerConfigId: "provider-b" };
    const id = create ? "" : (await service.create(target)).group.id;
    const before = await service.list();
    const replace = t.mock.method(service.store, "replace");
    const notify = t.mock.method(taskBots, "notifyModelGroupChange");
    const update = t.mock.method(taskBots, "updateBot");
    const request = (ids: string[], options = {}) => handleTaskBotModelGroupRoute({
      method, authorized: true, pathname: "/taskbots/model-groups" + (create ? "" : "/" + id + "/members"),
      readBody: async () => ({ ...(create ? { ...target, memberBotIds: ids } : { botIds: ids, expectedRevision: 1 }), ...options }),
    }, service);
    const ids = ["bot-c", "bot-a", "bot-b", "bot-a"];
    assert.equal((await request(ids))?.status, 409);
    assert.equal((await request(ids, { allowTransfer: false }))?.status, 409);
    assert.equal((await request([...ids, "missing"], { allowTransfer: true }))?.status, 404);
    if (!create) assert.equal((await request(ids, { expectedRevision: 0, allowTransfer: true }))?.status, 409);
    assert.deepEqual(await service.list(), before);
    assert.equal(replace.mock.callCount(), 0);
    assert.equal(update.mock.callCount(), 0);
    service.setRuntimeAccess({ isBotGroupRunning: bot => bot === "bot-b" });
    const result = await request(ids, { allowTransfer: true });
    assert.equal(result?.status, create ? 201 : 200);
    const body = result!.body as Awaited<ReturnType<typeof service.create>>;
    assert.deepEqual(body.transferredBotIds, ["bot-a", "bot-b"]);
    if (create) assert.deepEqual(body.transferredMembers, body.transferredBotIds);
    assert.deepEqual(body.transferredFrom, [source.group.id]);
    assert.deepEqual(body.deferredRunningBotIds, ["bot-b"]);
    assert.equal(body.group.memberCount, 3);
    assert.equal(body.group.revision, create ? 1 : 2);
    assert.equal(body.affectedGroups[0]?.revision, 2);
    assert.equal(body.affectedGroups[0]?.memberCount, 0);
    assert.deepEqual(body.groups, await service.list());
    assert.deepEqual(notify.mock.calls.map(call => call.arguments[0]).sort(), [source.group.id, body.group.id].sort());
    const back = await service.updateMembers(source.group.id, { addBotIds: ids, transferFromOtherGroups: true });
    assert.equal(back.affectedGroups[0]?.revision, body.group.revision + 1);
  });

  test(method + " 第二个成员落盘后抛错时容错隔离、记录失败成员并仍发通知", async t => {
    const { root, taskBots, service, syncCalls } = await fixture();
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const source = await service.create({ name: "旧组", providerConfigId: "provider-a", memberBotIds: ["bot-b"] });
    const target = { name: "新组", providerConfigId: "provider-b" };
    const id = create ? "" : (await service.create(target)).group.id;
    const original = taskBots.updateBot.bind(taskBots);
    const notify = t.mock.method(taskBots, "notifyModelGroupChange");
    syncCalls.length = 0;
    let writes = 0;
    t.mock.method(taskBots, "updateBot", async (...args: Parameters<typeof original>) => {
      const bot = await original(...args);
      if (++writes === 2) throw new Error("write_failed");
      return bot;
    });
    const ids = ["bot-b", "bot-a"];
    const result = await (create
      ? service.create({ ...target, memberBotIds: ids, transferFromOtherGroups: true })
      : service.updateMembers(id, { addBotIds: ids, transferFromOtherGroups: true }));
    assert.deepEqual(result.materializedFailedBotIds, ["bot-b"]);
    assert.deepEqual(result.updatedBotIds, ["bot-a"]);
    assert.equal((await service.get(source.group.id)).revision, 2);
    assert.equal((await service.get(source.group.id)).memberCount, 0);
    assert.equal((await taskBots.requireBot("bot-a")).modelGroupId, result.group.id);
    assert.equal((await taskBots.requireBot("bot-b")).modelGroupId, result.group.id);
    assert.deepEqual(syncCalls, ["bot-a"]);
    assert.deepEqual(notify.mock.calls.map(call => call.arguments[0]).sort(), [source.group.id, result.group.id].sort());
  });
}

test("同版本并发只提交一次，重试及移除非本组成员不写盘", async t => {
  const { root, taskBots, service } = await fixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = await service.create({ name: "来源", providerConfigId: "provider-a", memberBotIds: ["bot-a", "bot-b"] });
  const { group } = await service.create({ name: "目标", providerConfigId: "provider-b" });
  const replace = t.mock.method(service.store, "replace");
  const move = (id: string) => service.updateMembers(group.id, {
    expectedRevision: 1, addBotIds: [id], allowTransfer: true,
  });
  const [first, second] = await Promise.allSettled([move("bot-a"), move("bot-b")]);
  assert.equal(first.status, "fulfilled");
  assert.equal(second.status, "rejected");
  assert.equal(second.reason.code, "model_group_revision_conflict");
  const retry = await service.updateMembers(group.id, {
    expectedRevision: 2, addBotIds: ["bot-a"], removeBotIds: ["bot-b"],
  });
  assert.deepEqual(retry.addedBotIds, []);
  assert.deepEqual(retry.removedBotIds, []);
  assert.equal(retry.group.revision, 2);
  assert.equal((await taskBots.requireBot("bot-b")).modelGroupId, source.group.id);
  assert.equal(replace.mock.callCount(), 1);
});

test("同批迁入多个来源并移除本组成员，单成员运行时同步失败时容错隔离并保留通知", async t => {
  const { root, taskBots, service } = await fixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await taskBots.createBot({ id: "bot-c", name: "丙", provider: "codex" });
  const createGroup = (id: string) => service.create({ name: id, providerConfigId: "provider-a", memberBotIds: [id] });
  await createGroup("bot-a");
  await createGroup("bot-b");
  const { group } = await createGroup("bot-c");
  const notify = t.mock.method(taskBots, "notifyModelGroupChange");
  service.setPrimaryChatModelSync(async id => {
    if (id === "bot-c") throw new Error("sync_failed");
  });
  const result = await service.updateMembers(group.id, {
    expectedRevision: 1, botIds: ["bot-a", "bot-b"], allowTransfer: true,
  });
  assert.deepEqual(result.removedBotIds, ["bot-c"]);
  assert.deepEqual(result.updatedBotIds.sort(), ["bot-a", "bot-b"]);
  assert.deepEqual(result.materializedFailedBotIds, ["bot-c"]);
  assert.deepEqual(result.affectedGroups.map(g => [g.revision, g.memberCount]), [[2, 0], [2, 0]]);
  assert.equal(result.group.memberCount, 2);
  assert.equal(notify.mock.calls.length, 3);
});

test("detachFromModelGroup 走全局锁递增原分组版本，并发解绑与换源严格串行", async t => {
  const { root, taskBots, service } = await fixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const group = await service.create({ name: "并发组", providerConfigId: "provider-a", model: "m1", memberBotIds: ["bot-a", "bot-b"] });
  const originalUpdatedAt = group.group.updatedAt;
  await new Promise((resolve) => setTimeout(resolve, 10));
  const notify = t.mock.method(taskBots, "notifyModelGroupChange");
  const synced: string[] = [];
  const fakeService = {
    store: taskBots,
    syncPrimaryChatModelConfig: async (id: string) => { synced.push(id); },
    refreshBotHeartbeat: async () => undefined,
    getBotPublicViewWithRuntime: async (id: string) => taskBots.getBotPublicView(id),
  } as unknown as TaskBotService;

  const routeRes = await handleTaskBotAdminRoute({
    method: "PATCH",
    pathname: "/taskbots/bot-a",
    searchParams: new URLSearchParams(),
    authorized: true,
    readBody: async () => ({
      detachFromModelGroup: true,
      providerConfigId: "provider-b",
      model: "m2",
      expectedModelGroupId: group.group.id,
      expectedModelGroupRevision: group.group.revision,
    }),
  }, { service: fakeService, modelGroupService: service });
  assert.equal(routeRes?.status, 200);
  const afterDetach = await service.get(group.group.id);
  assert.equal(afterDetach.revision, group.group.revision + 1);
  assert.notEqual(afterDetach.updatedAt, originalUpdatedAt);
  assert.deepEqual(afterDetach.memberBotIds, ["bot-b"]);
  assert.equal((await taskBots.requireBot("bot-a")).modelGroupId, undefined);
  assert.equal((await taskBots.requireBot("bot-a")).providerConfigId, "provider-b");
  assert.equal(notify.mock.calls.length, 1);
  assert.equal(notify.mock.calls[0]?.arguments[0], group.group.id);

  // 并发解绑 bot-b 与同旧 revision 换源：必须一个成功、另一个收到 409 版本冲突。
  const [detachRes, switchRes] = await Promise.allSettled([
    service.detachBot("bot-b", { expectedRevision: afterDetach.revision }),
    service.switch(group.group.id, { providerConfigId: "provider-b", model: "m2", expectedRevision: afterDetach.revision }),
  ]);
  assert.equal([detachRes, switchRes].filter((r) => r.status === "fulfilled").length, 1);
  const rejected = [detachRes, switchRes].find((r) => r.status === "rejected") as PromiseRejectedResult;
  assert.equal((rejected.reason as TaskBotValidationError).code, "model_group_revision_conflict");
  assert.equal((rejected.reason as TaskBotValidationError).statusCode, 409);
  assert.equal((await service.get(group.group.id)).revision, afterDetach.revision + 1);
});

test("PATCH 增量增删成员与模型原子保存，expectedSourceRevisions 冲突返回 409 零落盘", async t => {
  const { root, taskBots, service } = await fixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await taskBots.createBot({ id: "bot-c", name: "丙", provider: "codex", model: "m1" });
  const source = await service.create({ name: "来源组", providerConfigId: "provider-a", model: "m1", memberBotIds: ["bot-a"] });
  const target = await service.create({ name: "目标组", providerConfigId: "provider-a", model: "m1", memberBotIds: ["bot-b"] });

  // 过期来源版本 409 且零落盘
  const replace = t.mock.method(service.store, "replace");
  await assert.rejects(
    () => service.updateMembers(target.group.id, {
      addBotIds: ["bot-a"],
      transferFromOtherGroups: true,
      expectedSourceRevisions: { [source.group.id]: source.group.revision + 99 },
    }),
    (error: unknown) => error instanceof TaskBotValidationError && error.code === "model_group_source_revision_conflict" && error.statusCode === 409,
  );
  // 成员实际来源未包含在 expectedSourceRevisions 中也返回 409
  await assert.rejects(
    () => service.create({
      name: "越权来源组",
      providerConfigId: "provider-a",
      memberBotIds: ["bot-a"],
      transferFromOtherGroups: true,
      expectedSourceRevisions: { [target.group.id]: target.group.revision },
    }),
    (error: unknown) => error instanceof TaskBotValidationError && error.code === "model_group_source_revision_conflict" && error.statusCode === 409,
  );
  assert.equal(replace.mock.callCount(), 0);

  // PATCH 增量 addBotIds / removeBotIds + 换模型一次 replace 原子提交
  const patchRes = await handleTaskBotModelGroupRoute({
    method: "PATCH",
    pathname: `/taskbots/model-groups/${target.group.id}`,
    authorized: true,
    readBody: async () => ({
      name: "目标组升级",
      providerConfigId: "provider-b",
      model: "m2",
      addBotIds: ["bot-a", "bot-c"],
      removeBotIds: ["bot-b"],
      transferFromOtherGroups: true,
      expectedRevision: target.group.revision,
      expectedSourceRevisions: { [source.group.id]: source.group.revision },
    }),
  }, service);
  assert.equal(patchRes?.status, 200);
  const body = patchRes!.body as Record<string, unknown>;
  assert.equal(replace.mock.callCount(), 1);
  assert.deepEqual((body.addedBotIds as string[]).sort(), ["bot-a", "bot-c"]);
  assert.deepEqual(body.removedBotIds, ["bot-b"]);
  assert.equal((await service.get(source.group.id)).revision, source.group.revision + 1);
  assert.equal((await service.get(target.group.id)).name, "目标组升级");
  assert.equal((await taskBots.requireBot("bot-a")).providerConfigId, "provider-b");
  assert.equal((await taskBots.requireBot("bot-b")).modelGroupId, undefined);
  assert.equal((await taskBots.requireBot("bot-c")).model, "m2");
});

test("model: null 与 reasoningEffort: null 显式清空不继承旧值，recentSwitches 按 from 四元组去重", async t => {
  const agProvider = provider("ag", [], { type: "antigravity", defaultModel: "" });
  const root2 = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-mg-clear-"));
  t.after(() => fs.rm(root2, { recursive: true, force: true }));
  const bots2 = new TaskBotStore(root2);
  await bots2.createBot({ id: "bot-1", name: "一", provider: "codex", model: "m1" });
  const pMap = new Map<string, StoredProviderConfig>([
    ["ag", agProvider],
    ["p-codex", provider("p-codex", ["m1", "m2"], { defaultModel: "m1" })],
  ]);
  const svc = new TaskBotModelGroupService({
    taskBotStore: bots2,
    providers: { getStored: (id) => pMap.get(id) },
  });

  const agGroup = await svc.create({ name: "AG组", providerConfigId: "ag", model: "gemini-2.5-pro", reasoningEffort: "high", memberBotIds: ["bot-1"] });
  assert.equal(agGroup.group.model, "gemini-2.5-pro");
  assert.equal(agGroup.group.reasoningEffort, "high");

  const cleared = await svc.switch(agGroup.group.id, { providerConfigId: "ag", model: null, reasoningEffort: null, expectedRevision: agGroup.group.revision });
  assert.equal(cleared.group.model, undefined);
  assert.equal(cleared.group.reasoningEffort, null);
  const bot1 = await bots2.requireBot("bot-1");
  assert.equal(bot1.model, undefined);
  assert.equal(bot1.reasoningEffort, null);

  // 同 Provider 下传 model: null 回到 provider.defaultModel 而非继承旧 m2
  const codexGroup = await svc.create({ name: "Codex组", providerConfigId: "p-codex", model: "m2", reasoningEffort: "high" });
  const resetToDefault = await svc.switch(codexGroup.group.id, { providerConfigId: "p-codex", model: null, reasoningEffort: null });
  assert.equal(resetToDefault.group.model, "m1");
  assert.equal(resetToDefault.group.reasoningEffort, null);

  // 多次来回切换，recentSwitches 按 from 四元组去重且最多 5 条
  let rev = resetToDefault.group.revision;
  for (let i = 0; i < 4; i++) {
    const a = await svc.switch(codexGroup.group.id, { providerConfigId: "p-codex", model: "m2", expectedRevision: rev });
    rev = a.group.revision;
    const b = await svc.switch(codexGroup.group.id, { providerConfigId: "p-codex", model: "m1", expectedRevision: rev });
    rev = b.group.revision;
  }
  const latest = await svc.get(codexGroup.group.id);
  const keys = (latest.recentSwitches ?? []).map((item) => JSON.stringify([item.from.provider, item.from.providerConfigId, item.from.model ?? null, item.from.reasoningEffort ?? null]));
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.length <= TASKBOT_MODEL_GROUP_MAX_HISTORY);
  assert.equal(keys.length, 3);
});

test("delete 和 switch 部分写穿失败隔离并确保通知不丢失", async t => {
  const { root, taskBots, service } = await fixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const created = await service.create({ name: "容错组", providerConfigId: "provider-a", model: "m1", memberBotIds: ["bot-a", "bot-b"] });
  const notify = t.mock.method(taskBots, "notifyModelGroupChange");
  const original = taskBots.updateBot.bind(taskBots);
  t.mock.method(taskBots, "updateBot", async (...args: Parameters<typeof original>) => {
    if (args[0] === "bot-a") throw new Error("disk_busy");
    return original(...args);
  });

  const switched = await service.switch(created.group.id, { providerConfigId: "provider-b", model: "m2" });
  assert.deepEqual(switched.updatedBotIds, ["bot-b"]);
  assert.deepEqual(switched.materializedFailedBotIds, ["bot-a"]);
  assert.equal(notify.mock.calls.length, 1);

  const deleted = await service.delete(created.group.id);
  assert.deepEqual(deleted.detachedBotIds, ["bot-a", "bot-b"]);
  assert.deepEqual(deleted.materializedFailedBotIds, ["bot-a"]);
  assert.equal((await service.list()).length, 0);
  assert.equal((await taskBots.requireBot("bot-b")).modelGroupId, undefined);
  // 分组已删除后，bot-a 读时也会被剥离为独立配置。
  assert.equal((await taskBots.requireBot("bot-a")).modelGroupId, undefined);
  assert.equal(notify.mock.calls.length, 2);
});

test("POST /taskbots/model-groups/batch-switch 原子提交、幂等持久化、冲突 409 与容量边界 413", async t => {
  const { root, taskBots, service, providers } = await fixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  providers.set("ag", provider("ag", [], { type: "antigravity", defaultModel: "" }));
  await taskBots.createBot({ id: "bot-c", name: "丙", provider: "codex", model: "m1" });
  const g1 = await service.create({ name: "组1", providerConfigId: "provider-a", model: "m1", reasoningEffort: "high", memberBotIds: ["bot-a"] });
  const g2 = await service.create({ name: "组2", providerConfigId: "provider-a", model: "m1", memberBotIds: ["bot-b", "bot-c"] });

  const replace = t.mock.method(service.store, "replace");
  const notify = t.mock.method(taskBots, "notifyModelGroupChange");

  // 同源换源 -> 400 且不占用幂等槽位、零落盘
  const sameSourceRes = await handleTaskBotModelGroupRoute({
    method: "POST",
    pathname: "/taskbots/model-groups/batch-switch",
    authorized: true,
    readBody: async () => ({
      clientRequestId: "req-same-source",
      sourceProviderConfigId: "provider-a",
      targetProviderConfigId: "provider-a",
      items: [{ groupId: g1.group.id, expectedRevision: g1.group.revision, model: "m2" }],
    }),
  }, service);
  assert.equal(sameSourceRes?.status, 400);
  assert.equal((sameSourceRes?.body as Record<string, unknown>).error, "model_group_same_provider");
  assert.equal((await service.store.listIdempotency()).some((e) => e.clientRequestId === "req-same-source"), false);
  assert.equal(replace.mock.callCount(), 0);

  // 重复 groupId -> 400
  const dupRes = await handleTaskBotModelGroupRoute({
    method: "POST",
    pathname: "/taskbots/model-groups/batch-switch",
    authorized: true,
    readBody: async () => ({
      clientRequestId: "req-dup",
      sourceProviderConfigId: "provider-a",
      targetProviderConfigId: "provider-b",
      items: [
        { groupId: g1.group.id, expectedRevision: g1.group.revision, model: "m2" },
        { groupId: g1.group.id, expectedRevision: g1.group.revision, model: "m2" },
      ],
    }),
  }, service);
  assert.equal(dupRes?.status, 400);
  assert.equal((dupRes?.body as Record<string, unknown>).error, "model_group_duplicate_group_id");

  // 版本冲突 -> 409 返回 conflicts 明细且零落盘
  const conflictRes = await handleTaskBotModelGroupRoute({
    method: "POST",
    pathname: "/taskbots/model-groups/batch-switch",
    authorized: true,
    readBody: async () => ({
      clientRequestId: "req-conflict",
      sourceProviderConfigId: "provider-a",
      targetProviderConfigId: "provider-b",
      items: [
        { groupId: g1.group.id, expectedRevision: g1.group.revision, model: "m2" },
        { groupId: g2.group.id, expectedRevision: 99, model: "m2" },
      ],
    }),
  }, service);
  assert.equal(conflictRes?.status, 409);
  const conflictBody = conflictRes!.body as { error: string; conflicts: Array<{ groupId: string; reason: string }> };
  assert.equal(conflictBody.error, "model_group_batch_conflict");
  assert.equal(conflictBody.conflicts.length, 1);
  assert.equal(conflictBody.conflicts[0]?.groupId, g2.group.id);
  assert.equal(conflictBody.conflicts[0]?.reason, "revision_conflict");
  assert.equal(replace.mock.callCount(), 0);
  assert.equal(notify.mock.callCount(), 0);

  // 请求体超 32 KiB -> 413
  const oversizedRes = await handleTaskBotModelGroupRoute({
    method: "POST",
    pathname: "/taskbots/model-groups/batch-switch",
    authorized: true,
    readBody: async (maxBytes) => {
      assert.equal(maxBytes, 32 * 1024);
      throw new Error("request_body_too_large");
    },
  }, service);
  assert.equal(oversizedRes?.status, 413);

  // 超过 30 组 -> 413
  const tooManyGroups = await handleTaskBotModelGroupRoute({
    method: "POST",
    pathname: "/taskbots/model-groups/batch-switch",
    authorized: true,
    readBody: async () => ({
      clientRequestId: "req-too-many",
      sourceProviderConfigId: "provider-a",
      targetProviderConfigId: "provider-b",
      items: Array.from({ length: TASKBOT_MODEL_GROUP_BATCH_MAX_GROUPS + 1 }, (_, i) => ({
        groupId: `mg_${i}`,
        expectedRevision: 1,
        model: "m2",
      })),
    }),
  }, service);
  assert.equal(tooManyGroups?.status, 413);

  // 正常批量切换（含单成员写穿失败隔离 + 显式 null 清空）：严格 1 次 replace + 1 次聚合 notify
  const originalUpdate = taskBots.updateBot.bind(taskBots);
  const updateSpy = t.mock.method(taskBots, "updateBot", async (...args: Parameters<typeof originalUpdate>) => {
    if (args[0] === "bot-c") throw new Error("write_through_err");
    return originalUpdate(...args);
  });
  service.setRuntimeAccess({ isBotRunning: (id) => id === "bot-b" });

  const batchPayload = {
    clientRequestId: "req-ok-1",
    sourceProviderConfigId: "provider-a",
    targetProviderConfigId: "ag",
    items: [
      { groupId: g1.group.id, expectedRevision: g1.group.revision, model: null, reasoningEffort: null },
      { groupId: g2.group.id, expectedRevision: g2.group.revision, model: null, reasoningEffort: null },
    ],
  };
  const okRes = await handleTaskBotModelGroupRoute({
    method: "POST",
    pathname: "/taskbots/model-groups/batch-switch",
    authorized: true,
    readBody: async () => batchPayload,
  }, service);
  assert.equal(okRes?.status, 200);
  const okBody = okRes!.body as { ok: boolean; committed: boolean; results: Array<{ groupId: string; revision: number; updatedBotIds: string[]; deferredRunningBotIds: string[]; materializedFailedBotIds: string[] }> };
  assert.equal(okBody.ok, true);
  assert.equal(okBody.committed, true);
  // 部分写穿失败时：1 次原子提交 + 1 次仅刷新幂等响应（分组 revision 不重复递增）
  assert.equal(replace.mock.callCount(), 2);
  assert.equal(notify.mock.callCount(), 1);
  assert.equal(notify.mock.calls[0]?.arguments[0], "*");
  const r1 = okBody.results.find((r) => r.groupId === g1.group.id)!;
  const r2 = okBody.results.find((r) => r.groupId === g2.group.id)!;
  assert.equal(r1.revision, g1.group.revision + 1);
  assert.equal(r2.revision, g2.group.revision + 1);
  assert.deepEqual(r1.updatedBotIds, ["bot-a"]);
  assert.deepEqual(r2.updatedBotIds, ["bot-b"]);
  assert.deepEqual(r2.deferredRunningBotIds, ["bot-b"]);
  assert.deepEqual(r2.materializedFailedBotIds, ["bot-c"]);
  assert.equal((await service.get(g1.group.id)).model, undefined);
  assert.equal((await service.get(g1.group.id)).reasoningEffort, null);

  // 新建 Service 实例验证磁盘幂等持久化：同键同参回放返回真实 materializedFailedBotIds（零落盘、零通知），同键异参 409
  const reloadedService = new TaskBotModelGroupService({
    taskBotStore: taskBots,
    providers: { getStored: (id) => providers.get(id) },
  });
  const replayReplace = t.mock.method(reloadedService.store, "replace");
  const replay = await reloadedService.batchSwitch({
    ...batchPayload,
    items: [...batchPayload.items].reverse(),
  });
  assert.equal(replay.committed, true);
  assert.equal(replayReplace.mock.callCount(), 0);
  assert.equal(notify.mock.callCount(), 1);
  const replayR1 = replay.results.find((r) => r.groupId === g1.group.id)!;
  const replayR2 = replay.results.find((r) => r.groupId === g2.group.id)!;
  assert.equal(replayR1.revision, g1.group.revision + 1);
  assert.equal(replayR2.revision, g2.group.revision + 1);
  assert.deepEqual(replayR2.updatedBotIds, ["bot-b"]);
  assert.deepEqual(replayR2.materializedFailedBotIds, ["bot-c"]);
  await assert.rejects(
    () => reloadedService.batchSwitch({
      ...batchPayload,
      targetProviderConfigId: "provider-b",
    }),
    (error: unknown) => error instanceof TaskBotValidationError && error.code === "model_group_idempotency_conflict" && error.statusCode === 409,
  );
  updateSpy.mock.restore();

  // 验证超过 100 个成员 -> 413
  const manyRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-mg-101-"));
  t.after(() => fs.rm(manyRoot, { recursive: true, force: true }));
  const manyBots = new TaskBotStore(manyRoot);
  const fakeList = Array.from({ length: TASKBOT_MODEL_GROUP_BATCH_MAX_BOTS + 1 }, (_, i) => ({
    id: `bot-${i}`,
    name: `b${i}`,
    provider: "codex" as const,
    providerConfigId: "provider-a",
    modelGroupId: "mg_big",
    stats: { runningChatCount: 0, activeTasks: 0 },
  }));
  const manySvc = new TaskBotModelGroupService({
    taskBotStore: manyBots,
    providers: { getStored: (id) => providers.get(id) },
  });
  await manySvc.store.replace([{
    id: "mg_big",
    name: "超大组",
    description: "",
    provider: "codex",
    providerConfigId: "provider-a",
    model: "m1",
    revision: 1,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  }]);
  t.mock.method(manyBots, "listBots", async () => fakeList as never);
  await assert.rejects(
    () => manySvc.batchSwitch({
      clientRequestId: "req-101",
      sourceProviderConfigId: "provider-a",
      targetProviderConfigId: "provider-b",
      items: [{ groupId: "mg_big", expectedRevision: 1, model: "m2" }],
    }),
    (error: unknown) => error instanceof TaskBotValidationError && error.code === "model_group_batch_limit_exceeded" && error.statusCode === 413,
  );
});

test("模型分组：接入 modelDiscovery.supports 后放行原生探测档位（如 antigravity gemini-4-neon xhigh），并稳定拦截不支持档位", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-mg-effort-discovery-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const taskBots = new TaskBotStore(root);
  await taskBots.createBot({ id: "bot-a", name: "甲", provider: "codex", model: "m1" });
  await taskBots.createBot({ id: "bot-b", name: "乙", provider: "codex", model: "m1" });

  const agProvider = provider("antigravity-main", ["gemini-4-neon", "gemini-3-flash", "gemini-no-reasoning"], {
    type: "antigravity",
    defaultModel: "gemini-4-neon",
  });
  const codexProvider = provider("provider-a", ["m1", "m2"], {
    type: "codex",
    defaultModel: "m1",
  });
  const providerList = [agProvider, codexProvider];
  const providerMap = new Map(providerList.map((item) => [item.id, item]));

  const discovery = new ProviderModelDiscoveryService({
    getProviders: () => providerList,
    runtimeVersion: "test-v1",
  });
  discovery.register("antigravity", async () => [
    {
      id: "gemini-4-neon",
      label: "Gemini 4 Neon",
      source: "antigravity-acp",
      reasoning: {
        status: "supported",
        source: "antigravity-acp",
        defaultEffort: "high",
        efforts: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium" },
          { id: "high", label: "High" },
          { id: "xhigh", label: "XHigh" },
        ],
      },
      supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
    },
    {
      id: "gemini-3-flash",
      label: "Gemini 3 Flash",
      source: "antigravity-acp",
      reasoning: {
        status: "supported",
        source: "antigravity-acp",
        defaultEffort: "medium",
        efforts: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium" },
          { id: "high", label: "High" },
        ],
      },
      supportedReasoningEfforts: ["low", "medium", "high"],
    },
    {
      id: "gemini-no-reasoning",
      label: "Gemini No Reasoning",
      source: "antigravity-acp",
      reasoning: {
        status: "unsupported",
        source: "antigravity-acp",
        efforts: [],
      },
      supportedReasoningEfforts: [],
    },
  ]);

  const service = new TaskBotModelGroupService({
    taskBotStore: taskBots,
    providers: { getStored: (id) => providerMap.get(id) },
    supportsReasoningEffort: (sessionProvider, model, reasoningEffort, providerConfigId) =>
      discovery.supports(sessionProvider, model, reasoningEffort, providerConfigId),
  });

  // 1. 创建分组允许原生探测的 xhigh
  const created = await service.create({
    name: "研发主力",
    providerConfigId: "antigravity-main",
    model: "gemini-4-neon",
    reasoningEffort: "xhigh",
    memberBotIds: ["bot-a"],
  });
  assert.equal(created.group.reasoningEffort, "xhigh");
  assert.equal((await taskBots.requireBot("bot-a")).reasoningEffort, "xhigh");

  // 2. PATCH 修改、switchPreview、switch 均支持 high <-> xhigh 互切
  const patchedToHigh = await service.update(created.group.id, {
    providerConfigId: "antigravity-main",
    model: "gemini-4-neon",
    reasoningEffort: "high",
    expectedRevision: created.group.revision,
  });
  assert.equal(patchedToHigh.group.reasoningEffort, "high");

  const previewXHigh = await service.switchPreview(created.group.id, {
    providerConfigId: "antigravity-main",
    model: "gemini-4-neon",
    reasoningEffort: "xhigh",
  });
  assert.equal(previewXHigh.valid, true);
  assert.equal(previewXHigh.target.reasoningEffort, "xhigh");

  const switchedToXHigh = await service.switch(created.group.id, {
    providerConfigId: "antigravity-main",
    model: "gemini-4-neon",
    reasoningEffort: "xhigh",
    expectedRevision: patchedToHigh.group.revision,
  });
  assert.equal(switchedToXHigh.group.reasoningEffort, "xhigh");

  // 3. 成员变更加入 xhigh 分组通过校验
  const added = await service.updateMembers(created.group.id, {
    addBotIds: ["bot-b"],
    expectedRevision: switchedToXHigh.group.revision,
  });
  assert.deepEqual(added.addedBotIds, ["bot-b"]);
  assert.equal((await taskBots.requireBot("bot-b")).reasoningEffort, "xhigh");

  // 4. 批量换源切换到 antigravity gemini-4-neon xhigh 成功
  const codexGroup = await service.create({
    name: "Codex 备组",
    providerConfigId: "provider-a",
    model: "m1",
    reasoningEffort: "high",
  });
  const batchRes = await service.batchSwitch({
    clientRequestId: "req-ag-xhigh",
    sourceProviderConfigId: "provider-a",
    targetProviderConfigId: "antigravity-main",
    items: [
      {
        groupId: codexGroup.group.id,
        expectedRevision: codexGroup.group.revision,
        model: "gemini-4-neon",
        reasoningEffort: "xhigh",
      },
    ],
  });
  assert.equal(batchRes.committed, true);
  assert.equal((await service.get(codexGroup.group.id)).reasoningEffort, "xhigh");

  // 5. 同 Provider 换模型（省略 reasoningEffort）：不兼容旧档位自动置 null，兼容旧档位保留，不支持推理模型自动置 null
  const switchedToFlash = await service.switch(created.group.id, {
    providerConfigId: "antigravity-main",
    model: "gemini-3-flash",
    expectedRevision: added.group.revision,
  });
  assert.equal(switchedToFlash.group.model, "gemini-3-flash");
  assert.equal(switchedToFlash.group.reasoningEffort, null);

  // 切回/撤销：按 recentSwitches[0].from 切回 gemini-4-neon + xhigh，再切到 high 后换 gemini-3-flash（兼容档位应保留 high）
  const revertFrom = switchedToFlash.group.recentSwitches?.[0]?.from;
  assert.ok(revertFrom);
  assert.equal(revertFrom.model, "gemini-4-neon");
  assert.equal(revertFrom.reasoningEffort, "xhigh");
  const revertedToXHigh = await service.switch(created.group.id, {
    provider: revertFrom.provider,
    providerConfigId: revertFrom.providerConfigId,
    model: revertFrom.model ?? null,
    reasoningEffort: revertFrom.reasoningEffort ?? null,
    expectedRevision: switchedToFlash.group.revision,
  });
  assert.equal(revertedToXHigh.group.model, "gemini-4-neon");
  assert.equal(revertedToXHigh.group.reasoningEffort, "xhigh");

  // 连续快切：high -> gemini-3-flash（省略 effort 保留兼容 high）-> gemini-no-reasoning（省略 effort 清空为 null）
  const stepHigh = await service.switch(created.group.id, {
    providerConfigId: "antigravity-main",
    model: "gemini-4-neon",
    reasoningEffort: "high",
    expectedRevision: revertedToXHigh.group.revision,
  });
  assert.equal(stepHigh.group.reasoningEffort, "high");
  const stepFlashKeepHigh = await service.switch(created.group.id, {
    providerConfigId: "antigravity-main",
    model: "gemini-3-flash",
    expectedRevision: stepHigh.group.revision,
  });
  assert.equal(stepFlashKeepHigh.group.model, "gemini-3-flash");
  assert.equal(stepFlashKeepHigh.group.reasoningEffort, "high");
  const stepUnsupportedModel = await service.switch(created.group.id, {
    providerConfigId: "antigravity-main",
    model: "gemini-no-reasoning",
    expectedRevision: stepFlashKeepHigh.group.revision,
  });
  assert.equal(stepUnsupportedModel.group.model, "gemini-no-reasoning");
  assert.equal(stepUnsupportedModel.group.reasoningEffort, null);
  assert.equal((await taskBots.requireBot("bot-a")).model, "gemini-no-reasoning");
  assert.equal((await taskBots.requireBot("bot-a")).reasoningEffort, null);

  // 6. 显式传入不支持的档位（含不支持推理的模型、ultra、非法字符串、gemini-3-flash 的 xhigh）稳定返回 400 且无部分写入
  const beforeInvalidRev = stepUnsupportedModel.group.revision;
  const replaceSpy = t.mock.method(service.store, "replace");
  const updateBotSpy = t.mock.method(taskBots, "updateBot");
  await assert.rejects(
    () => service.switch(created.group.id, {
      providerConfigId: "antigravity-main",
      model: "gemini-no-reasoning",
      reasoningEffort: "high",
      expectedRevision: beforeInvalidRev,
    }),
    (error: unknown) => error instanceof TaskBotValidationError
      && error.code === "model_group_invalid_reasoning_effort"
      && error.statusCode === 400,
  );
  for (const badEffort of ["ultra", "invalid-effort-xyz", "xhigh"]) {
    await assert.rejects(
      () => service.switch(created.group.id, {
        providerConfigId: "antigravity-main",
        model: "gemini-3-flash",
        reasoningEffort: badEffort as never,
        expectedRevision: beforeInvalidRev,
      }),
      (error: unknown) => error instanceof TaskBotValidationError
        && error.code === "model_group_invalid_reasoning_effort"
        && error.statusCode === 400,
    );
  }
  await assert.rejects(
    () => service.create({
      name: "非法档位组",
      providerConfigId: "antigravity-main",
      model: "gemini-4-neon",
      reasoningEffort: "ultra" as never,
    }),
    (error: unknown) => error instanceof TaskBotValidationError
      && error.code === "model_group_invalid_reasoning_effort"
      && error.statusCode === 400,
  );
  // PATCH 同时改名 + 移出成员 + 非法档位：校验失败必须整请求零落盘、不改名不移成员
  const routeBadRes = await handleTaskBotModelGroupRoute({
    method: "PATCH",
    pathname: `/taskbots/model-groups/${created.group.id}`,
    authorized: true,
    readBody: async () => ({
      name: "不应写入的新名称",
      removeBotIds: ["bot-b"],
      providerConfigId: "antigravity-main",
      model: "gemini-4-neon",
      reasoningEffort: "ultra",
      expectedRevision: beforeInvalidRev,
    }),
  }, service);
  assert.equal(routeBadRes?.status, 400);
  assert.equal((routeBadRes?.body as Record<string, unknown>).error, "model_group_invalid_reasoning_effort");
  const unchangedGroup = await service.get(created.group.id);
  assert.equal(unchangedGroup.revision, beforeInvalidRev);
  assert.equal(unchangedGroup.name, "研发主力");
  assert.deepEqual(unchangedGroup.memberBotIds, ["bot-a", "bot-b"]);
  assert.equal(replaceSpy.mock.callCount(), 0);
  assert.equal(updateBotSpy.mock.callCount(), 0);
  replaceSpy.mock.restore();
  updateBotSpy.mock.restore();

  // 7. 批量换源命中非法档位时整批零落盘并返回 400（两组成员与分组均不部分写入）
  const codexGroup2 = await service.create({
    name: "Codex 备组2",
    providerConfigId: "provider-a",
    model: "m1",
  });
  const codexGroup3 = await service.create({
    name: "Codex 备组3",
    providerConfigId: "provider-a",
    model: "m1",
  });
  const batchReplaceSpy = t.mock.method(service.store, "replace");
  await assert.rejects(
    () => service.batchSwitch({
      clientRequestId: "req-ag-bad-effort",
      sourceProviderConfigId: "provider-a",
      targetProviderConfigId: "antigravity-main",
      items: [
        {
          groupId: codexGroup2.group.id,
          expectedRevision: codexGroup2.group.revision,
          model: "gemini-4-neon",
          reasoningEffort: "xhigh",
        },
        {
          groupId: codexGroup3.group.id,
          expectedRevision: codexGroup3.group.revision,
          model: "gemini-4-neon",
          reasoningEffort: "ultra" as never,
        },
      ],
    }),
    (error: unknown) => error instanceof TaskBotValidationError
      && error.code === "model_group_invalid_reasoning_effort"
      && error.statusCode === 400,
  );
  assert.equal(batchReplaceSpy.mock.callCount(), 0);
  assert.equal((await service.get(codexGroup2.group.id)).providerConfigId, "provider-a");
  assert.equal((await service.get(codexGroup3.group.id)).providerConfigId, "provider-a");
  batchReplaceSpy.mock.restore();

  // 8. supportsReasoningEffort 抛异常时：无论显式切档还是同 Provider 换模型隐式继承，均严格返回 400 且零落盘（绝不静默清空写盘）
  const stableGroup = await service.create({
    name: "抛错保护组",
    providerConfigId: "antigravity-main",
    model: "gemini-4-neon",
    reasoningEffort: "xhigh",
  });
  const flakyService = new TaskBotModelGroupService({
    taskBotStore: taskBots,
    providers: { getStored: (id) => providerMap.get(id) },
    supportsReasoningEffort: async () => {
      throw new Error("discovery_boom");
    },
  });
  const flakyReplaceSpy = t.mock.method(flakyService.store, "replace");
  await assert.rejects(
    () => flakyService.create({
      name: "异常探测组",
      providerConfigId: "antigravity-main",
      model: "gemini-4-neon",
      reasoningEffort: "xhigh",
    }),
    (error: unknown) => error instanceof TaskBotValidationError
      && error.code === "model_group_invalid_reasoning_effort"
      && error.statusCode === 400,
  );
  // 显式切档抛错 -> 400 且零落盘
  await assert.rejects(
    () => flakyService.switch(stableGroup.group.id, {
      providerConfigId: "antigravity-main",
      model: "gemini-4-neon",
      reasoningEffort: "high",
      expectedRevision: stableGroup.group.revision,
    }),
    (error: unknown) => error instanceof TaskBotValidationError
      && error.code === "model_group_invalid_reasoning_effort"
      && error.statusCode === 400,
  );
  // 同 Provider 换模型省略 reasoningEffort（隐式继承）遇抛错 -> 必须 400 零落盘，禁止静默抹空为 null 写盘
  await assert.rejects(
    () => flakyService.switch(stableGroup.group.id, {
      providerConfigId: "antigravity-main",
      model: "gemini-3-flash",
      expectedRevision: stableGroup.group.revision,
    }),
    (error: unknown) => error instanceof TaskBotValidationError
      && error.code === "model_group_invalid_reasoning_effort"
      && error.statusCode === 400,
  );
  assert.equal(flakyReplaceSpy.mock.callCount(), 0);
  const afterFlaky = await flakyService.get(stableGroup.group.id);
  assert.equal(afterFlaky.model, "gemini-4-neon");
  assert.equal(afterFlaky.reasoningEffort, "xhigh");
  assert.equal(afterFlaky.revision, stableGroup.group.revision);
  flakyReplaceSpy.mock.restore();
});

test("模型分组：未注入 modelDiscovery 时回退静态 resolveModelReasoning 兼容行为", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-mg-effort-fallback-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const taskBots = new TaskBotStore(root);
  const providers = new Map<string, StoredProviderConfig>([
    ["ag", provider("ag", ["gemini-4-neon"], { type: "antigravity", defaultModel: "gemini-4-neon" })],
    ["ag-runtime-default", provider("ag-runtime-default", [], { type: "antigravity", defaultModel: "" })],
    ["dsh-local", provider("dsh-local", ["deepseek-chat"], { type: "deepseek-harness", baseUrl: "", defaultModel: "deepseek-chat" })],
  ]);

  const fallbackService = new TaskBotModelGroupService({
    taskBotStore: taskBots,
    providers: { getStored: (id) => providers.get(id) },
  });

  // 静态策略兜底档位（low/medium/high）可用
  const created = await fallbackService.create({
    name: "静态兼容组",
    providerConfigId: "ag",
    model: "gemini-4-neon",
    reasoningEffort: "high",
  });
  assert.equal(created.group.reasoningEffort, "high");

  // 静态策略不含 xhigh/ultra 时被 400 拒绝
  await assert.rejects(
    () => fallbackService.switch(created.group.id, {
      providerConfigId: "ag",
      model: "gemini-4-neon",
      reasoningEffort: "ultra" as never,
      expectedRevision: created.group.revision,
    }),
    (error: unknown) => error instanceof TaskBotValidationError
      && error.code === "model_group_invalid_reasoning_effort"
      && error.statusCode === 400,
  );

  // 本地 DSH（unsupported）传任意档位被 400 拒绝
  await assert.rejects(
    () => fallbackService.create({
      name: "本地DSH组",
      providerConfigId: "dsh-local",
      model: "deepseek-chat",
      reasoningEffort: "high",
    }),
    (error: unknown) => error instanceof TaskBotValidationError
      && error.code === "model_group_invalid_reasoning_effort"
      && error.statusCode === 400,
  );

  // 运行时默认模型（无 defaultModel 且未传 model）显式传档位被 400 拒绝，与 modelDiscovery.supports 语义对称
  await assert.rejects(
    () => fallbackService.create({
      name: "无模型显式档位组",
      providerConfigId: "ag-runtime-default",
      model: null,
      reasoningEffort: "high",
    }),
    (error: unknown) => error instanceof TaskBotValidationError
      && error.code === "model_group_invalid_reasoning_effort"
      && error.statusCode === 400,
  );

  // 从具体模型切回运行时默认模型（model: null）且省略 reasoningEffort 时，安全清空继承档位为 null
  const runtimeGroup = await fallbackService.create({
    name: "运行时默认切回组",
    providerConfigId: "ag-runtime-default",
    model: "gemini-4-neon",
    reasoningEffort: "high",
  });
  const backToRuntimeDefault = await fallbackService.switch(runtimeGroup.group.id, {
    providerConfigId: "ag-runtime-default",
    model: null,
    expectedRevision: runtimeGroup.group.revision,
  });
  assert.equal(backToRuntimeDefault.group.model, undefined);
  assert.equal(backToRuntimeDefault.group.reasoningEffort, null);
});
