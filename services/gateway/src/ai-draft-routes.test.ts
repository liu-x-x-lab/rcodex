import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { resetAiDraftGuardsForTests } from "./ai-draft-generator.js";
import { handleBotGroupRoute } from "./botgroup/botgroup-route.js";

test.beforeEach(() => {
  resetAiDraftGuardsForTests();
});

test.afterEach(() => {
  resetAiDraftGuardsForTests();
});
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import type { StartSessionRequest } from "./codex-session-manager.js";
import type { StoredProviderConfig } from "./provider-config.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import type { TaskBotSessionManager } from "./taskbot-service.js";
import { handleTaskBotAdminRoute } from "./taskbot-route.js";
import { TaskBotService } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";

function makeFakeSessions(answerText = '{"name":"CLI 生成助手"}'): TaskBotSessionManager {
  let seq = 0;
  return {
    async startSession(input: StartSessionRequest) {
      seq += 1;
      return {
        id: `sess_${seq}`,
        status: "running",
        provider: input.provider ?? "antigravity",
        workspacePath: input.workspacePath ?? os.tmpdir(),
        createdAt: "2026-12-08T00:00:00.000Z",
        lastUpdatedAt: "2026-12-08T00:00:00.000Z",
      } as RemoteSession;
    },
    hideSession: () => undefined,
    getSessionById: () => undefined,
    async waitForSessionTerminal(sessionId: string) {
      return { id: sessionId, status: "completed" } as RemoteSession;
    },
    listRecentSessionEvents(sessionId: string) {
      return [
        {
          seq: 1,
          message: {
            type: "session-output",
            sessionId,
            payload: {
              eventType: "item/completed",
              jsonPayload: {
                item: { type: "agentMessage", phase: "final_answer", text: answerText },
              },
            },
          },
        } as unknown as SessionTimelineEntry,
      ];
    },
    async interruptSession() {
      return undefined;
    },
    async resolveApproval() {
      return undefined;
    },
    onSessionEvent: () => () => undefined,
  };
}

function makeHttpProvider(): StoredProviderConfig {
  return {
    id: "http-prov",
    type: "openai-compatible",
    providerName: "deepseek",
    displayName: "DeepSeek",
    enabled: true,
    baseUrl: "http://127.0.0.1:9999/v1",
    apiKey: "sk-test",
    models: ["deepseek-chat"],
    defaultModel: "deepseek-chat",
    modelsSource: "manual",
    updatedAt: "2026-12-08T00:00:00.000Z",
    order: 0,
  } as StoredProviderConfig;
}

test("POST /taskbots/ai-draft 校验参数、422 无模型兜底、Fast Path 生成并兼容 POST /taskbots 创建", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-taskbot-ai-draft-"));
  const store = new TaskBotStore(path.join(dir, "taskbots"));
  const httpProvider = makeHttpProvider();
  let providerList: StoredProviderConfig[] = [];

  const service = new TaskBotService({
    store,
    sessions: makeFakeSessions(),
    providers: {
      list: () => providerList,
      get: (id) => providerList.find((p) => p.id === id),
    },
    curatorFetch: async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: "SQL 性能优化专家",
                  description: "专注 PostgreSQL 慢查询诊断与索引优化",
                  identity: "# 身份设定\n数据库性能专家",
                  soul: "# 行为准则\n严禁在未分析执行计划前建议删表",
                  template: "dev-assistant",
                  executionMode: "plan-then-execute",
                  avatar: { mascot: "owl", accessory: "visor", palette: "ocean" },
                }),
              },
            },
          ],
          usage: { prompt_tokens: 90, completion_tokens: 60, total_tokens: 150 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });

  const deps = {
    service,
    validateWorkspacePath: (ws: string) => {
      if (ws.includes("forbidden")) throw new Error("workspace_not_allowed");
    },
  };

  try {
    // 1. 未授权 -> 401
    const unauth = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: "/taskbots/ai-draft",
        searchParams: new URLSearchParams(),
        authorized: false,
        readBody: async () => ({ prompt: "hello" }),
      },
      deps,
    );
    assert.equal(unauth?.status, 401);

    // 2. 空描述 / 超长描述 -> 400
    const emptyRes = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: "/taskbots/ai-draft",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ prompt: "   " }),
      },
      deps,
    );
    assert.equal(emptyRes?.status, 400);
    assert.equal((emptyRes?.body as { error: string }).error, "ai_draft_prompt_required");

    const tooLongRes = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: "/taskbots/ai-draft",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ prompt: "a".repeat(2001) }),
      },
      deps,
    );
    assert.equal(tooLongRes?.status, 400);
    assert.equal((tooLongRes?.body as { error: string }).error, "ai_draft_prompt_too_long");

    // 3. 越权工作区 -> 403
    const forbiddenWs = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: "/taskbots/ai-draft",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ prompt: "创建助手", workspacePath: "/data/forbidden" }),
      },
      deps,
    );
    assert.equal(forbiddenWs?.status, 403);

    // 4. 全站无启用 Provider -> 422 ai_draft_provider_unavailable
    const noProv = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: "/taskbots/ai-draft",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ prompt: "创建一个 SQL 专家" }),
      },
      deps,
    );
    assert.equal(noProv?.status, 422);
    assert.equal((noProv?.body as { error: string }).error, "ai_draft_provider_unavailable");

    // 5. Fast Path 成功生成草稿，并能直接用草稿 + openai-compatible 创建真实智能体
    providerList = [httpProvider];
    const okRes = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: "/taskbots/ai-draft",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          prompt: "创建一个 PostgreSQL 慢查询优化智能体",
          provider: "openai-compatible",
          providerConfigId: httpProvider.id,
          model: "deepseek-chat",
        }),
      },
      deps,
    );
    assert.equal(okRes?.status, 200);
    const body = okRes?.body as {
      ok: boolean;
      draft: { name: string; template: string; executionMode: string; avatar: { mascot: string } };
      meta: { channel: string; provider: string; model: string; usage: { totalTokens: number } };
    };
    assert.equal(body.ok, true);
    assert.equal(body.draft.name, "SQL 性能优化专家");
    assert.equal(body.draft.template, "dev-assistant");
    assert.equal(body.draft.avatar.mascot, "owl");
    assert.equal(body.meta.channel, "lightweight");
    assert.equal(body.meta.provider, "openai-compatible");
    assert.equal(body.meta.usage.totalTokens, 150);

    const createRes = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: "/taskbots",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          ...body.draft,
          provider: "openai-compatible",
          providerConfigId: httpProvider.id,
          model: "deepseek-chat",
        }),
      },
      deps,
    );
    assert.equal(createRes?.status, 201);
    assert.equal((createRes?.body as { bot: { provider: string } }).bot.provider, "codex");
  } finally {
    service.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("POST /botgroups/ai-draft 与 POST /botgroups/ai-commit：幻觉 ID 过滤、5 分钟幂等及 Saga 逆序回滚", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-botgroup-ai-"));
  const taskBotStore = new TaskBotStore(path.join(dir, "taskbots"));
  const groupStore = new BotGroupStore(path.join(dir, "botgroups"));
  const httpProvider = makeHttpProvider();

  const existing = await taskBotStore.createBot({
    name: "架构师 Lead",
    description: "统筹系统设计",
    provider: "codex",
  });

  let shouldFailGroupCreate = false;
  const service = new BotGroupService({
    store: groupStore,
    taskBotStore,
    sessions: makeFakeSessions(),
    providers: {
      list: () => [httpProvider],
      get: (id) => (id === httpProvider.id ? httpProvider : undefined),
    },
    validateWorkspacePath: (ws) => {
      if (ws.includes("bad-ws")) throw new Error("workspace_not_allowed");
    },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: "全栈敏捷小队",
                  description: "产品与研发联动交付团队",
                  worktreeMode: "isolated",
                  guidelines: "先定契约后并行编码",
                  members: [
                    {
                      mode: "reuse",
                      existingBotId: existing.bot.id,
                      role: "lead",
                      handle: "lead",
                      focus: "统筹方案",
                    },
                    {
                      mode: "reuse",
                      existingBotId: "non-existent-ghost-bot",
                      role: "specialist",
                      handle: "ghost",
                      focus: "幻觉成员应被过滤",
                    },
                    {
                      mode: "create",
                      role: "dev",
                      handle: "lead", // 与上面 handle 重名，后端自动去重
                      focus: "后端接口实现",
                      newBotDraft: {
                        name: "后端专家",
                        description: "负责 API 与存储",
                        template: "dev-assistant",
                      },
                    },
                    {
                      mode: "create",
                      role: "specialist",
                      handle: "qa-1",
                      focus: "自动化测试",
                      newBotDraft: {
                        name: "测试专家",
                        description: "负责回归验证",
                      },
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

  const origCreateGroup = service.createGroup.bind(service);
  service.createGroup = async (input) => {
    if (shouldFailGroupCreate) {
      throw new Error("simulated_group_disk_failure");
    }
    return await origCreateGroup(input);
  };

  try {
    // 1. POST /api/botgroups/ai-draft：过滤幻觉复用 ID，限制 maxNewBots=1，无代码仓降级 dev -> specialist，handle 去重
    const draftRes = await handleBotGroupRoute(
      {
        method: "POST",
        pathname: "/api/botgroups/ai-draft",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          prompt: "搭建一个产品研发测试协同群",
          preferReuseExisting: true,
          maxNewBots: 1,
        }),
      },
      service,
    );
    assert.equal(draftRes?.status, 200);
    const draftBody = draftRes?.body as {
      ok: boolean;
      draft: {
        name: string;
        members: Array<{ mode: string; existingBotId?: string; role: string; handle: string }>;
      };
      warnings?: string[];
    };
    assert.equal(draftBody.ok, true);
    assert.equal(draftBody.draft.members.length, 2);
    assert.equal(draftBody.draft.members[0]?.existingBotId, existing.bot.id);
    assert.equal(draftBody.draft.members[1]?.mode, "create");
    assert.equal(draftBody.draft.members[1]?.role, "specialist");
    assert.notEqual(draftBody.draft.members[1]?.handle, "lead");
    assert.ok(draftBody.warnings?.some((w) => w.includes("non-existent-ghost-bot")));
    assert.ok(draftBody.warnings?.some((w) => w.includes("上限（1 个）")));

    // 1.5 Dry-Run 预检成员 handle 大小写去重（零落盘拦截，不新建任何 Bot）
    const dupHandleRes = await handleBotGroupRoute(
      {
        method: "POST",
        pathname: "/botgroups/ai-commit",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          clientRequestId: "commit-dup-handle",
          group: { name: "Handle 冲突群" },
          members: [
            { mode: "reuse", botId: existing.bot.id, role: "lead", handle: "Lead" },
            {
              mode: "create",
              role: "specialist",
              handle: "@lead",
              bot: { name: "不应落盘的 Bot", provider: "codex" },
            },
          ],
        }),
      },
      service,
    );
    assert.equal(dupHandleRes?.status, 400);
    assert.equal((dupHandleRes?.body as { error: string }).error, "botgroup_duplicate_handle");
    assert.equal((await taskBotStore.listBots()).length, 1);

    // 2. Saga 失败回滚：建群阶段异常时，逆序删除本次新建的所有 Bot，不留孤儿 Bot
    shouldFailGroupCreate = true;
    const rollbackRes = await handleBotGroupRoute(
      {
        method: "POST",
        pathname: "/botgroups/ai-commit",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          clientRequestId: "commit-fail-1",
          group: { name: "将回滚的群" },
          members: [
            { mode: "reuse", botId: existing.bot.id, role: "lead", handle: "lead" },
            {
              mode: "create",
              role: "specialist",
              handle: "temp-1",
              bot: { name: "临时新建 1", provider: "openai-compatible" },
            },
            {
              mode: "create",
              role: "specialist",
              handle: "temp-2",
              bot: { name: "临时新建 2", provider: "codex" },
            },
          ],
        }),
      },
      service,
    );
    assert.equal(rollbackRes?.status, 500);
    const errBody = rollbackRes?.body as {
      ok: boolean;
      error: string;
      rolledBack: boolean;
      partialCreatedBotIds: string[];
      rollbackWarnings: string[];
    };
    assert.equal(errBody.ok, false);
    assert.equal(errBody.error, "botgroup_ai_commit_failed");
    assert.equal(errBody.rolledBack, true);
    assert.equal(errBody.partialCreatedBotIds.length, 2);
    assert.deepEqual(errBody.rollbackWarnings, []);
    assert.equal((await taskBotStore.listBots()).length, 1);

    // 3. 联动创建成功 + 并发/重复 clientRequestId 幂等命中（仅建 1 群、1 新 Bot）
    shouldFailGroupCreate = false;
    const commitPayload = {
      clientRequestId: "commit-ok-1",
      group: { name: "正式交付群", description: "多成员协作" },
      members: [
        { mode: "reuse", botId: existing.bot.id, role: "lead", handle: "lead", focus: "主导" },
        {
          mode: "create",
          role: "specialist",
          handle: "analyst",
          focus: "质量分析",
          bot: {
            name: "质量分析师",
            description: "输出验收结论",
            provider: "openai-compatible",
            model: "deepseek-chat",
          },
        },
      ],
    };

    const [firstCommit, dupCommit] = await Promise.all([
      handleBotGroupRoute(
        {
          method: "POST",
          pathname: "/botgroups/ai-commit",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => commitPayload,
        },
        service,
      ),
      handleBotGroupRoute(
        {
          method: "POST",
          pathname: "/api/botgroups/ai-commit",
          searchParams: new URLSearchParams(),
          authorized: true,
          readBody: async () => commitPayload,
        },
        service,
      ),
    ]);
    assert.equal(firstCommit?.status, 201);
    assert.equal(dupCommit?.status, 201);
    const firstBody = firstCommit?.body as {
      ok: boolean;
      group: { id: string; members: Array<{ botId: string }> };
      createdBots: Array<{ id: string; provider: string }>;
      reusedBotIds: string[];
    };
    const dupBody = dupCommit?.body as typeof firstBody;
    assert.equal(firstBody.ok, true);
    assert.equal(firstBody.createdBots.length, 1);
    assert.equal(firstBody.createdBots[0]?.provider, "codex");
    assert.deepEqual(firstBody.reusedBotIds, [existing.bot.id]);
    assert.equal(dupBody.group.id, firstBody.group.id);
    assert.equal(dupBody.createdBots[0]?.id, firstBody.createdBots[0]?.id);
    assert.equal((await taskBotStore.listBots()).length, 2);
    assert.equal((await groupStore.listGroups()).length, 1);
  } finally {
    service.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
