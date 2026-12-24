import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import {
  distillConversationBatch,
  MemoryBatchBuffer,
  parseDistilledBatchJson,
  resolveDistillModelTarget,
} from "./memory-bridge/memory-batch-distiller.js";
import { computeMemorySemanticSimilarity } from "./memory-bridge/memory-fingerprint.js";
import { MemoryBridgeService } from "./memory-bridge/memory-bridge-service.js";
import { handleMemoryGovernanceRoute } from "./memory-bridge/memory-governance-route.js";
import { MemoryGovernanceService } from "./memory-bridge/memory-governance-service.js";
import type { StoredProviderConfig } from "./provider-config.js";
import type { RemoteSession, SessionTimelineEntry } from "./session.js";
import { TaskBotService, type TaskBotSessionManager } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";

function makeFakeProvider(overrides: Partial<StoredProviderConfig> = {}): StoredProviderConfig {
  return {
    id: "fast-flash",
    name: "DeepSeek Flash",
    type: "openai-compatible",
    enabled: true,
    baseUrl: "https://mock-llm.local/v1",
    apiKey: "mock-key",
    models: ["deepseek-v4-1-flash-1017"],
    defaultModel: "deepseek-v4-1-flash-1017",
    createdAt: "2026-12-04T00:00:00.000Z",
    updatedAt: "2026-12-04T00:00:00.000Z",
    ...overrides,
  } as StoredProviderConfig;
}

test("parseDistilledBatchJson 与 distillConversationBatch：提取5类高价值知识、支持空返回、异常降级绝不原文直灌", async () => {
  const provider = makeFakeProvider();
  const target = resolveDistillModelTarget(
    { list: () => [provider], get: (id) => (id === provider.id ? provider : undefined) },
    { autoRouteProviderConfigId: "fast-flash", autoRouteModel: "deepseek-v4-1-flash-1017" },
  );
  assert.equal(target?.model, "deepseek-v4-1-flash-1017");

  // 1. 正常蒸馏：保留真实路径，过滤不存在的幻觉路径，清理模板词
  const okRes = await distillConversationBatch({
    turns: [
      {
        speakerType: "user",
        speakerName: "管理员",
        content: "以后保留 .rc-effort-fill 紫红渐变滑轨，纯前端改动不要重启 Gateway。",
      },
      {
        speakerType: "bot",
        speakerName: "产品经理",
        content: "已确认 apps/console/src/index.css 保留紫红滑轨，前端改动仅同步 dist/console-v2。",
        relatedPaths: ["apps/console/src/index.css"],
      },
    ],
    modelTarget: target,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  items: [
                    {
                      kind: "preference",
                      title: "保留紫红渐变推理滑轨",
                      content: "Console v2 必须保留 .rc-effort-fill 紫红渐变滑轨样式。",
                      relatedPaths: ["apps/console/src/index.css", "fake/hallucinated/path.ts"],
                      confidence: 0.95,
                    },
                    {
                      kind: "convention",
                      title: "纯前端改动免重启 Gateway",
                      content: "仅修改 apps/console/ 静态产物时严禁重启 Gateway。",
                      relatedPaths: [],
                      confidence: 0.92,
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.items.length, 2);
  assert.deepEqual(okRes.items[0]!.relatedPaths, ["apps/console/src/index.css"]);

  // 2. 空数组返回
  const emptyRes = await distillConversationBatch({
    turns: [{ speakerType: "user", speakerName: "管理员", content: "继续推进吧，测试过了吗？" }],
    modelTarget: target,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: '{"items":[]}' } }] }),
        { status: 200 },
      ),
  });
  assert.equal(emptyRes.ok, true);
  assert.equal(emptyRes.items.length, 0);

  // 3. 超时 / 无模型降级：必须返回 ok=false 且 items=[]（绝不回退原文直灌）
  const noModelRes = await distillConversationBatch({
    turns: [{ speakerType: "user", speakerName: "管理员", content: "这是一段长长长长长长的测试正文用于验证绝不直灌" }],
    modelTarget: undefined,
  });
  assert.equal(noModelRes.ok, false);
  assert.equal(noModelRes.items.length, 0);

  const failedRes = await distillConversationBatch({
    turns: [{ speakerType: "user", speakerName: "管理员", content: "测试接口故障时的安全降级行为" }],
    modelTarget: target,
    fetchImpl: async () => new Response("internal error", { status: 500 }),
  });
  assert.equal(failedRes.ok, false);
  assert.equal(failedRes.items.length, 0);

  // 4. 含凭据文本的条目必须被拦截
  const redactedParsed = parseDistilledBatchJson(
    JSON.stringify({
      items: [
        {
          kind: "digest",
          title: "密钥记录",
          content: "API_KEY=sk-secret-12345678901234567890",
          confidence: 0.9,
        },
      ],
    }),
  );
  assert.equal(redactedParsed?.length, 0);
});

test("MemoryBatchBuffer：单聊 6 轮满批与静音触发、群聊按空闲成批冲刷", async () => {
  const flushed: Array<{ key: string; count: number }> = [];
  const buffer = new MemoryBatchBuffer({
    quietMs: 40,
    maxTurns: 3,
    onFlush: async (bucket) => {
      flushed.push({ key: bucket.key, count: bucket.turns.length });
    },
  });

  try {
    // 单聊满 3 轮立即触发
    for (let i = 1; i <= 3; i += 1) {
      buffer.enqueue({
        key: "session:bot1:t1",
        channel: "session",
        ctx: { botId: "bot1" },
        turn: { speakerType: "bot", speakerName: "助手", content: `第 ${i} 轮有效回复内容` },
      });
    }
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(flushed, [{ key: "session:bot1:t1", count: 3 }]);

    // 单聊未满轮等待静音触发
    buffer.enqueue({
      key: "session:bot1:t2",
      channel: "session",
      ctx: { botId: "bot1" },
      turn: { speakerType: "bot", speakerName: "助手", content: "单轮等待静音冲刷的内容" },
    });
    assert.equal(flushed.length, 1);
    await new Promise((r) => setTimeout(r, 70));
    assert.deepEqual(flushed[1], { key: "session:bot1:t2", count: 1 });

    // 群聊等待显式空闲冲刷
    buffer.enqueue({
      key: "group:g1",
      channel: "botgroup",
      ctx: { groupId: "g1" },
      turn: { speakerType: "user", speakerName: "管理员", content: "群内消息 1" },
    });
    buffer.enqueue({
      key: "group:g1",
      channel: "botgroup",
      ctx: { groupId: "g1" },
      turn: { speakerType: "bot", speakerName: "PM", content: "群内消息 2" },
    });
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(flushed.length, 2, "群聊不应因静音 timer 提前切碎，应等协作链空闲冲刷");
    await buffer.flushKey("group:g1");
    assert.deepEqual(flushed[2], { key: "group:g1", count: 2 });
  } finally {
    buffer.dispose();
  }
});

test("MemoryBridgeService batch_distill 端到端：空闲聚批蒸馏、相似度>=0.88 合并防膨胀、无模型零直灌、存量清理可逆", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-distill-e2e-"));
  const repoDir = path.join(dataDir, "repo");
  await fs.mkdir(repoDir, { recursive: true });

  const provider = makeFakeProvider();
  let llmCallCount = 0;
  let llmMode: "normal" | "repeat" | "fail" = "normal";

  const mockFetch: typeof fetch = async () => {
    llmCallCount += 1;
    if (llmMode === "fail") {
      return new Response("timeout", { status: 504 });
    }
    const items = llmMode === "normal"
      ? [
          {
            kind: "decision",
            title: "采用双目录隔离方案保护生产代码",
            content: "代码仓群保留隔离工作树为 cwd，非研发产物统一写入独立 deliverablesDir。",
            relatedPaths: ["services/gateway/src/botgroup/botgroup-service.ts"],
            confidence: 0.94,
          },
        ]
      : [
          {
            kind: "decision",
            title: "采用双目录隔离方案保护生产代码",
            content: "代码仓群保留隔离工作树为 cwd，非研发产物统一写入独立 deliverablesDir 并通过面板预览。",
            relatedPaths: ["services/gateway/src/botgroup/botgroup-files.ts"],
            confidence: 0.95,
          },
        ];
    return new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items }) } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  try {
    const taskBotStore = new TaskBotStore(dataDir);
    await taskBotStore.ensureRoot();
    const { bot } = await taskBotStore.createBot({
      id: "dev-bot",
      name: "主程研发",
      provider: "codex",
      permissionMode: "auto",
    });
    const groupStore = new BotGroupStore(dataDir);
    await groupStore.ensureRoot();
    const group = await groupStore.createGroup({
      id: "grp-distill",
      name: "蒸馏联调群",
      workspacePath: repoDir,
      worktreeMode: "direct",
      members: [{ botId: bot.id, role: "lead", handle: "dev", focus: "研发" }],
    });

    const bridge = new MemoryBridgeService({
      dataDir,
      taskBotStore,
      openViking: {
        enabled: false,
        requestTimeoutMs: 1_500,
        circuitFailureThreshold: 3,
        circuitCooldownMs: 30_000,
      },
      providers: {
        list: () => [provider],
        get: (id) => (id === provider.id ? provider : undefined),
      },
      getDistillSettings: async () => ({
        autoRouteProviderConfigId: provider.id,
        autoRouteModel: "deepseek-v4-1-flash-1017",
      }),
      fetchImpl: mockFetch,
      repoMapDebounceMs: 0,
    });
    assert.equal(bridge.turnCaptureMode, "batch_distill", "默认采集模式必须为 batch_distill");
    await bridge.initialize();
    const gov = new MemoryGovernanceService({ bridge });

    // 验证相似度函数：同语义扩写 >= 0.88，无关主题 < 0.3
    const simSame = computeMemorySemanticSimilarity(
      "采用双目录隔离方案保护生产代码\n代码仓群保留隔离工作树为 cwd，非研发产物统一写入独立 deliverablesDir。",
      "采用双目录隔离方案保护生产代码\n代码仓群保留隔离工作树为 cwd，非研发产物统一写入独立 deliverablesDir 并通过面板预览。",
    );
    assert.ok(simSame >= 0.88, `期望同义扩写相似度 >= 0.88，实际 ${simSame}`);

    // 1. 通过 BotGroupService 跑一轮协作，协作链空闲后自动触发聚批蒸馏
    const fakeSession = {
      id: "sess_distill_1",
      sessionType: "development",
      title: "distill",
      status: "completed",
      provider: "codex",
      workspacePath: repoDir,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      events: [],
      approvals: [],
    } as unknown as RemoteSession;

    const bgService = new BotGroupService({
      store: groupStore,
      taskBotStore,
      sessions: {
        startSession: async () => fakeSession,
        getSessionById: () => fakeSession,
        waitForSessionTerminal: async () => fakeSession,
        listRecentSessionEvents: () => [
          {
            seq: 1,
            message: {
              type: "session-output",
              sessionId: fakeSession.id,
              payload: {
                eventType: "item/completed",
                jsonPayload: {
                  item: {
                    type: "agentMessage",
                    phase: "final_answer",
                    text: "已拍板采用双目录隔离方案，保留工作树 cwd 并为非研发配置独立 deliverablesDir。",
                  },
                },
              },
            },
          } as unknown as SessionTimelineEntry,
        ],
        interruptSession: async () => undefined,
        resolveApproval: async () => undefined,
        onSessionEvent: () => () => {},
      },
      memoryBridge: bridge,
    });

    await bgService.sendGroupMessage(group.id, { content: "@dev 请敲定双目录方案" });
    await bgService.waitForIdle();
    await bridge.flushBatchBuffers();
    assert.equal(llmCallCount, 1);

    let entries = await bridge.governanceStore.listEntries();
    assert.equal(entries.length, 1);
    assert.equal(entries[0]!.kind, "decision");
    assert.equal(entries[0]!.version, 1);
    assert.equal(entries[0]!.abstract.includes("**触发任务**"), false, "绝不能再产生过程模板前缀");

    // 2. 再次讨论高度相似结论 -> 触发 >= 0.88 自动合并更新，条目总数仍为 1 且 version 升为 2
    llmMode = "repeat";
    const { resolveCanonicalProjectId } = await import("./memory-bridge/memory-bridge-types.js");
    const { projectId } = await resolveCanonicalProjectId(repoDir);
    await bridge.recordTurnWithResult(
      { projectId, canonicalRepoRoot: repoDir, groupId: group.id, botId: bot.id },
      { sourceType: "botgroup_turn", botName: "架构师", summary: "补充说明 deliverablesDir 支持文件面板预览。" },
      { channel: "botgroup", groupId: group.id },
    );
    await bridge.flushBatchGroup(group.id);
    entries = await bridge.governanceStore.listEntries();
    assert.equal(entries.length, 1, "相似结论应原地合并，不得膨胀新增条目");
    assert.equal(entries[0]!.version, 2);
    assert.ok(entries[0]!.relatedPaths.includes("services/gateway/src/botgroup/botgroup-files.ts"));

    // 3. 模型失败降级 -> 绝不回退原文直灌
    llmMode = "fail";
    await bridge.recordTurnWithResult(
      { groupId: group.id, botId: bot.id },
      { sourceType: "botgroup_turn", botName: "运维", summary: "这是模型故障期间的一条普通播报消息，绝不应该被原文直灌入库。" },
      { channel: "botgroup", groupId: group.id },
    );
    await bridge.flushBatchGroup(group.id);
    entries = await bridge.governanceStore.listEntries();
    assert.equal(entries.length, 1, "模型降级时绝不能回退原文直灌");

    // 4. 第一层显式纠错通道（user_correction）实时生效
    const correctionEv = await bridge.recordTurnWithResult(
      { groupId: group.id, botId: bot.id },
      {
        sourceType: "user_correction",
        userPrompt: "以后不要把调试细节写进 UI",
        summary: "UI 文案严禁包含研发调试说明或版本号迭代描述。",
      },
      { channel: "botgroup", groupId: group.id },
    );
    assert.ok(correctionEv);
    assert.equal(correctionEv.capturedEntries.length, 1);

    // 5. 存量模板过程流水精准预览与可逆移入回收站（保护 Pinned 与显式 decision/legacy 条）
    await bridge.proposeInternal(
      { groupId: group.id, botId: bot.id },
      {
        kind: "experience",
        title: "旧过程流水样本",
        content: "**触发任务**：对 Phase 2A 提交做走查\n\n**结论摘要**：已完成构建与走查并汇报通过。",
      },
      { forceCreate: true },
    );
    await bridge.proposeInternal(
      { groupId: group.id, botId: bot.id },
      {
        kind: "rule",
        title: "Pinned 保护样本",
        content: "**触发任务**：保护测试\n\n**结论摘要**：这是一条被置顶保护且带模板文本的规则。",
      },
      { forceCreate: true, pinned: true },
    );

    const preview = await gov.previewLegacyTemplatePollution();
    assert.equal(preview.matchedCount, 1);
    assert.equal(preview.items[0]!.title, "旧过程流水样本");

    // 路由层验证：未鉴权 401；预览返回 1 条；未传 confirmed=true 拦截 400；confirmed=true 移入回收站
    const unauthPreview = await handleMemoryGovernanceRoute(
      {
        method: "GET",
        pathname: "/memory/v2/legacy-templates/preview",
        searchParams: new URLSearchParams(),
        authorized: false,
        readBody: async () => ({}),
      },
      gov,
      bridge,
    );
    assert.equal(unauthPreview?.statusCode, 401);

    const routePreview = await handleMemoryGovernanceRoute(
      {
        method: "GET",
        pathname: "/memory/v2/legacy-templates/preview",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({}),
      },
      gov,
      bridge,
    );
    assert.equal(routePreview?.statusCode, 200);
    assert.equal((routePreview?.body as { matchedCount: number }).matchedCount, 1);

    const unconfirmedCleanup = await handleMemoryGovernanceRoute(
      {
        method: "POST",
        pathname: "/memory/v2/legacy-templates/cleanup",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ confirmed: false }),
      },
      gov,
      bridge,
    );
    assert.equal(unconfirmedCleanup?.statusCode, 400);

    const routeCleaned = await handleMemoryGovernanceRoute(
      {
        method: "POST",
        pathname: "/memory/v2/legacy-templates/cleanup",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ confirmed: true }),
      },
      gov,
      bridge,
    );
    assert.equal(routeCleaned?.statusCode, 200);
    const cleaned = routeCleaned?.body as { trashedIds: string[] };
    assert.equal(cleaned.trashedIds.length, 1);

    const afterCleanup = await bridge.governanceStore.listEntries();
    const trashed = afterCleanup.find((e) => e.id === cleaned.trashedIds[0]);
    const pinnedRule = afterCleanup.find((e) => e.title === "Pinned 保护样本");
    assert.equal(trashed?.status, "forgotten");
    assert.equal(pinnedRule?.status, "active");

    // 支持从回收站一键恢复
    const restored = await gov.restoreEntry(trashed!.id);
    assert.equal(restored.entry.status, "active");

    bgService.dispose();
    bridge.dispose();
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("TaskBotService 已停用旧 memoryCurator 自动双写，仅保留手动提炼入口", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-no-dual-write-"));
  try {
    const store = new TaskBotStore(dataDir);
    await store.ensureRoot();
    const { bot } = await store.createBot({
      id: "chat-bot",
      name: "单聊助手",
      provider: "codex",
      permissionMode: "auto",
    });

    const fakeSession = {
      id: "sess_tb_1",
      sessionType: "development",
      title: "chat",
      status: "completed",
      provider: "codex",
      workspacePath: dataDir,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      events: [],
      approvals: [],
    } as unknown as RemoteSession;

    const sessions: TaskBotSessionManager = {
      startSession: async () => fakeSession,
      getSessionById: () => fakeSession,
      waitForSessionTerminal: async () => fakeSession,
      listRecentSessionEvents: () => [
        {
          seq: 1,
          message: {
            type: "session-output",
            sessionId: fakeSession.id,
            payload: {
              eventType: "item/completed",
              jsonPayload: {
                item: { type: "agentMessage", phase: "final_answer", text: "好的，以后统一使用中文回复。" },
              },
            },
          },
        } as unknown as SessionTimelineEntry,
      ],
      interruptSession: async () => undefined,
      resolveApproval: async () => undefined,
      onSessionEvent: () => () => {},
    };

    const bridge = new MemoryBridgeService({
      dataDir,
      taskBotStore: store,
      turnCaptureMode: "batch_distill",
      openViking: {
        enabled: false,
        requestTimeoutMs: 1_500,
        circuitFailureThreshold: 3,
        circuitCooldownMs: 30_000,
      },
    });
    const service = new TaskBotService({ store, sessions, memoryBridge: bridge });

    await service.sendChatMessage(bot.id, { content: "记住：以后统一使用中文回复" });
    await new Promise((r) => setTimeout(r, 80));

    const coreFiles = await store.readCoreFiles(bot.id);
    assert.equal(coreFiles.memory.includes("以后统一使用中文回复"), false, "不应再由旧 memoryCurator 自动双写到 MEMORY.md");

    service.close();
    bridge.dispose();
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("OpenViking 降本与可观测闭环：vectors_only 写入、Repo Map 纯本地、检索并发去重/45s缓存/短口令跳过及用量统计", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-ov-cost-"));
  const repoDir = path.join(dataDir, "repo");
  await fs.mkdir(path.join(repoDir, "src"), { recursive: true });
  await fs.writeFile(path.join(repoDir, "src", "index.ts"), "export function helloWorld() { return 1; }\n", "utf8");

  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const execFileAsync = promisify(execFile);
  await execFileAsync("git", ["init"], { cwd: repoDir });
  await execFileAsync("git", ["config", "user.email", "test@local"], { cwd: repoDir });
  await execFileAsync("git", ["config", "user.name", "Test"], { cwd: repoDir });
  await execFileAsync("git", ["add", "."], { cwd: repoDir });
  await execFileAsync("git", ["commit", "-m", "init"], { cwd: repoDir });

  const findRequests: string[] = [];
  const writePayloads: Array<Record<string, unknown>> = [];
  let batchWriteCalls = 0;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.endsWith("/health")) {
      return new Response(JSON.stringify({ status: "ok", healthy: true, version: "0.5.7" }), { status: 200 });
    }
    if (url.includes("/api/v1/search/find")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
      findRequests.push(body.query ?? "");
      await new Promise((r) => setTimeout(r, 20));
      return new Response(
        JSON.stringify({
          status: "ok",
          result: {
            memories: [
              {
                uri: "viking://resources/projects/proj/decisions/sample.md",
                score: 0.9,
                tags: ["status=active", "scope=project"],
                abstract: "示例记忆摘要",
              },
            ],
            resources: [],
            skills: [],
          },
        }),
        { status: 200 },
      );
    }
    if (url.includes("/api/v1/content/write")) {
      writePayloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(JSON.stringify({ status: "ok", result: {} }), { status: 200 });
    }
    if (url.includes("/api/v1/content/batch-write")) {
      batchWriteCalls += 1;
      return new Response(JSON.stringify({ status: "ok", result: {} }), { status: 200 });
    }
    return new Response(JSON.stringify({ status: "ok", result: {} }), { status: 200 });
  };

  try {
    const bridge = new MemoryBridgeService({
      dataDir,
      openViking: {
        enabled: true,
        baseUrl: "http://127.0.0.1:19999",
        requestTimeoutMs: 3_000,
        circuitFailureThreshold: 3,
        circuitCooldownMs: 30_000,
      },
      fetchImpl: mockFetch,
      repoMapDebounceMs: 0,
    });
    await bridge.initialize();
    const gov = new MemoryGovernanceService({ bridge });
    const { resolveCanonicalProjectId } = await import("./memory-bridge/memory-bridge-types.js");
    const { projectId } = await resolveCanonicalProjectId(repoDir);

    // 1. Repo Map 仅本地缓存同步，绝不推 OpenViking batch-write
    const syncRes = await bridge.repoMapSync.syncNow(repoDir, "manual");
    assert.ok(syncRes.syncedModules >= 1);
    assert.equal(batchWriteCalls, 0, "Repo Map 不得再推 OpenViking 消耗向量与 VLM");
    const mapText = await bridge.repoMap({ projectId, canonicalRepoRoot: repoDir });
    assert.match(mapText, /核心模块索引/);

    // 2. writeContent 默认采用 vectors_only
    await bridge.proposeInternal(
      { projectId, canonicalRepoRoot: repoDir },
      {
        kind: "rule",
        title: "置顶铁律：禁止越权修改源码",
        content: "非研发角色不得修改工作树内的生产源码。",
      },
      { pinned: true },
    );
    assert.equal(writePayloads.length, 1);
    assert.equal(writePayloads[0]!.processing_mode, "vectors_only");

    // 3. 低信号短口令跳过云端检索，但不影响 Pinned 铁律召回
    const ctx = { projectId, canonicalRepoRoot: repoDir, botId: "bot-a", groupId: "grp-a" };
    const skipped1 = await bridge.search(ctx, "继续吧");
    const skipped2 = await bridge.search(ctx, "选择方案 1：推荐方案：立即执行合入");
    assert.equal(skipped1.length, 0);
    assert.equal(skipped2.length, 0);
    assert.equal(findRequests.length, 0);

    const recalledOnShortCmd = await bridge.assemblePromptContextWithTrace(ctx, "选择方案 1");
    assert.match(recalledOnShortCmd.promptText, /禁止越权修改源码/, "跳过云端检索时 Pinned 铁律仍须召回");
    assert.equal(findRequests.length, 0);

    // 4. 并发检索去重 + 45s 短窗缓存命中
    await Promise.all([
      bridge.search(ctx, "如何校验 Token"),
      bridge.search(ctx, "如何校验 Token"),
      bridge.search(ctx, "如何校验 Token"),
    ]);
    assert.equal(findRequests.length, 1, "3 路并发相同检索应合并为 1 次底层请求");

    await bridge.search(ctx, "如何校验 Token");
    assert.equal(findRequests.length, 1, "45s 缓存窗口内二次检索不应再发请求");

    // 5. 写入新条目后缓存失效，再次检索重新触发
    await bridge.proposeInternal(
      ctx,
      { kind: "decision", title: "Token 签名规范", content: "必须使用非空密钥验签。" },
      { forceCreate: true },
    );
    await bridge.search(ctx, "如何校验 Token");
    assert.equal(findRequests.length, 2, "写入新记忆后应自动失效缓存");

    // 6. /memory/v2/status 透出轻量用量统计
    const statusRes = await handleMemoryGovernanceRoute(
      {
        method: "GET",
        pathname: "/memory/v2/status",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({}),
      },
      gov,
      bridge,
    );
    assert.equal(statusRes?.statusCode, 200);
    const usage = (statusRes?.body as { usageStats?: Record<string, number> }).usageStats;
    assert.ok(usage, "status 应包含 usageStats");
    assert.equal(usage.findCalls, 2);
    assert.ok(usage.findCacheHits >= 3);
    assert.ok(usage.findSkippedLowSignal >= 3);
    assert.equal(usage.writeCalls, 2);
    assert.equal(usage.repoMapSkippedRemote, 1);

    bridge.dispose();
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("显式写入规则指令触发立即蒸馏且停机前 flushBatchBuffers 不丢队列", async () => {
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-rule-repo-"));
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-rule-flush-"));
  const { isExplicitRuleCommandText } = await import("./memory-bridge/memory-batch-distiller.js");
  assert.equal(isExplicitRuleCommandText("记到规则里：以后发版禁止跳过 typecheck"), true);
  assert.equal(isExplicitRuleCommandText("记住这个规则：APK build-number 必须递增"), true);
  assert.equal(isExplicitRuleCommandText("以后每次都带 HTTP 200 下载链接"), true);
  assert.equal(isExplicitRuleCommandText("以后都按此流程执行"), true);
  assert.equal(isExplicitRuleCommandText("写进规则：隔离 HOME 需透传签名配置"), true);
  assert.equal(isExplicitRuleCommandText("帮我查一下今天的日志"), false);

  const provider = makeFakeProvider({ id: "prov-rule-flush" });

  let distillCount = 0;
  const mockFetch: typeof fetch = async () => {
    distillCount += 1;
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                items: [
                  {
                    kind: "rule",
                    title: `蒸馏规则-${distillCount}`,
                    content: `第 ${distillCount} 批落盘规则：构建测试包必须递增构建号。`,
                    relatedPaths: ["AGENTS.md"],
                    confidence: 0.96,
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  try {
    const taskBotStore = new TaskBotStore(dataDir);
    await taskBotStore.ensureRoot();
    const { bot } = await taskBotStore.createBot({
      id: "ops-rule-bot",
      name: "运维",
      provider: "codex",
      permissionMode: "auto",
    });
    const groupStore = new BotGroupStore(dataDir);
    await groupStore.ensureRoot();
    const group = await groupStore.createGroup({
      id: "grp-rule-flush",
      name: "规则立即落盘验证群",
      workspacePath: repoDir,
      worktreeMode: "direct",
      members: [{ botId: bot.id, role: "lead", handle: "ops" }],
    });

    const bridge = new MemoryBridgeService({
      dataDir,
      taskBotStore,
      openViking: {
        enabled: false,
        requestTimeoutMs: 1_500,
        circuitFailureThreshold: 3,
        circuitCooldownMs: 30_000,
      },
      providers: {
        list: () => [provider],
        get: (id) => (id === provider.id ? provider : undefined),
      },
      getDistillSettings: async () => ({
        autoRouteProviderConfigId: provider.id,
        autoRouteModel: "deepseek-v4-1-flash-1017",
      }),
      fetchImpl: mockFetch,
      repoMapDebounceMs: 0,
    });
    await bridge.initialize();

    const dummySession = {
      id: "sess_rule_flush_dummy",
      sessionType: "development",
      title: "rule-flush",
      status: "completed",
      provider: "codex",
      workspacePath: repoDir,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      events: [],
      approvals: [],
    } as unknown as RemoteSession;

    const bgService = new BotGroupService({
      store: groupStore,
      taskBotStore,
      sessions: {
        startSession: async () => dummySession,
        getSessionById: () => dummySession,
        waitForSessionTerminal: async () => dummySession,
        listRecentSessionEvents: () => [],
        interruptSession: async () => undefined,
        resolveApproval: async () => undefined,
        onSessionEvent: () => () => {},
      },
      memoryBridge: bridge,
    });

    // 1. 管理员显式说“记到规则里”时 sendGroupMessage 自动传 flushImmediately=true 立即蒸馏
    await bgService.sendGroupMessage(group.id, {
      content: "记到规则里：测试 Android APK 必须递增 build-number 且附带 HTTP 200 链接",
    });
    for (let i = 0; i < 40 && distillCount < 1; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(distillCount, 1, "显式写入规则指令应触发立即蒸馏而非继续积压");
    await bgService.waitForIdle();

    // 2. 普通未立即冲刷的队列条目，在停机前执行 flushBatchBuffers() 必须完成全量落盘
    const { resolveCanonicalProjectId } = await import("./memory-bridge/memory-bridge-types.js");
    const { projectId } = await resolveCanonicalProjectId(repoDir);
    bridge.enqueueBatchTurn({
      key: `group:${group.id}`,
      channel: "botgroup",
      ctx: { projectId, canonicalRepoRoot: repoDir, groupId: group.id },
      turn: {
        speakerType: "user",
        speakerName: "管理员",
        content: "补充确认：隔离 HOME 下也必须沿用同一签名证书。",
      },
    });
    await bridge.flushBatchBuffers();
    assert.equal(distillCount, 2, "停机前调用 flushBatchBuffers 应冲刷剩余缓冲队列");

    bgService.dispose();
    bridge.dispose();
  } finally {
    await fs.rm(repoDir, { recursive: true, force: true });
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
