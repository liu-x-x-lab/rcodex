import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { ApprovalDecision } from "./approval.js";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import type { StartSessionRequest } from "./codex-session-manager.js";
import type { StoredProviderConfig } from "./provider-config.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession, SessionInternalOrigin } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import { handleTaskBotAdminRoute } from "./taskbot-route.js";
import { TaskBotService, type TaskBotSessionManager } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";
import { TemplateApplyService } from "./templates/template-apply-service.js";
import { loadBuiltinTemplateCatalog } from "./templates/template-builtin-loader.js";
import { handleTemplateLibraryRoute } from "./templates/template-route.js";
import { scanTemplateSensitivity } from "./templates/template-sanitizer.js";
import { TemplateStore } from "./templates/template-store.js";
import {
  TEMPLATE_MAX_CUSTOM_BLUEPRINTS,
  TEMPLATE_MAX_CUSTOM_ROLES,
} from "./templates/template-types.js";

class StubSessionManager implements TaskBotSessionManager {
  async startSession(input: StartSessionRequest & { memoryMode?: "enabled" | "disabled" }): Promise<RemoteSession> {
    const now = new Date().toISOString();
    return {
      id: "stub-session",
      title: input.title ?? "stub",
      sessionType: input.sessionType ?? "development",
      workspacePath: input.workspacePath ?? "",
      provider: input.provider ?? "codex",
      status: "completed",
      createdAt: now,
      updatedAt: now,
    } as RemoteSession;
  }
  async continueSession(): Promise<RemoteSession> {
    return await this.startSession({ title: "continue" });
  }
  async steerSession(): Promise<void> {}
  async interruptSession(): Promise<void> {}
  getSessionById(): RemoteSession | undefined {
    return undefined;
  }
  async resolveApproval(_id: string, _decision: ApprovalDecision): Promise<void> {}
  async listRecentSessionEvents(): Promise<SessionTimelineEntry[]> {
    return [];
  }
  async hideSession(): Promise<void> {}
  async waitForSessionTerminal(): Promise<RemoteSession | undefined> {
    return undefined;
  }
  onSessionEvent(_listener: (message: ServerMessage) => void): () => void {
    return () => {};
  }
  listSessionsByInternalOrigin(_origin: SessionInternalOrigin): RemoteSession[] {
    return [];
  }
}

function makeFakeProvider(overrides: Partial<StoredProviderConfig> = {}): StoredProviderConfig {
  return {
    id: "prov-codex-1",
    type: "codex",
    providerName: "openai",
    displayName: "Codex Test",
    enabled: true,
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-5.3-codex", "gpt-5.2"],
    defaultModel: "gpt-5.3-codex",
    modelsSource: "manual",
    updatedAt: new Date().toISOString(),
    order: 0,
    ...overrides,
  } as StoredProviderConfig;
}

async function createTestHarness(options?: {
  providers?: StoredProviderConfig[];
  availableSkillIds?: string[];
  createGroupImpl?: (base: BotGroupService) => (input: Parameters<BotGroupService["createGroup"]>[0]) => ReturnType<BotGroupService["createGroup"]>;
}) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-tpl-test-"));
  const sessions = new StubSessionManager();
  const taskBotStore = new TaskBotStore(tempDir);
  const taskBotService = new TaskBotService({ store: taskBotStore, sessions });
  const botGroupStore = new BotGroupStore(tempDir);
  const botGroupService = new BotGroupService({
    store: botGroupStore,
    taskBotStore,
    worklog: taskBotService.worklog,
    sessions,
  });
  const templateStore = new TemplateStore(tempDir);
  const providers = options?.providers ?? [makeFakeProvider()];
  const skillIds = options?.availableSkillIds ?? ["doc-coauthoring", "shadcn"];
  const templateApplyService = new TemplateApplyService({
    templateStore,
    taskBotStore,
    botGroupStore,
    createGroup: options?.createGroupImpl
      ? options.createGroupImpl(botGroupService)
      : (input) => botGroupService.createGroup(input),
    providers: {
      list: () => providers,
      get: (id) => providers.find((p) => p.id === id),
    },
    listAvailableSkills: async () =>
      skillIds.map((id) => ({
        id,
        name: id,
        description: `${id} skill`,
        path: `/skills/${id}/SKILL.md`,
        source: "agents",
      })),
    refreshBotHeartbeat: (botId) => taskBotService.refreshBotHeartbeat(botId),
    validateWorkspacePath: (ws) => {
      if (!ws.startsWith(tempDir)) {
        throw new Error("workspace_not_allowed");
      }
    },
  });

  const callTemplateApi = async (
    method: string,
    pathname: string,
    body?: unknown,
    authorized = true,
  ) => {
    const url = new URL(`http://127.0.0.1${pathname}`);
    const res = await handleTemplateLibraryRoute(
      {
        method,
        pathname: url.pathname,
        searchParams: url.searchParams,
        authorized,
        readBody: async () => body ?? {},
      },
      { store: templateStore, applyService: templateApplyService },
    );
    assert.ok(res, `路由未匹配: ${method} ${pathname}`);
    return res;
  };

  return {
    tempDir,
    taskBotStore,
    taskBotService,
    botGroupStore,
    botGroupService,
    templateStore,
    templateApplyService,
    callTemplateApi,
    cleanup: async () => {
      taskBotService.close();
      botGroupService.dispose();
      await fs.rm(tempDir, { recursive: true, force: true });
    },
  };
}

test("官方 11 个内置角色与 3 套组织蓝图通过零泄漏脱敏校验并强制只读（403）", async () => {
  const catalog = loadBuiltinTemplateCatalog();
  assert.equal(catalog.roles.length, 11);
  assert.equal(catalog.blueprints.length, 3);

  for (const role of catalog.roles) {
    assert.ok(role.id.startsWith("builtin-role-"));
    assert.equal(role.source, "builtin");
    assert.equal(role.readonly, true);
    assert.ok(role.avatar.mediaUrl?.startsWith("/taskbots/avatars/preset-"));
    assert.deepEqual(scanTemplateSensitivity(role), []);
  }
  for (const bp of catalog.blueprints) {
    assert.ok(bp.id.startsWith("builtin-bp-"));
    assert.equal(bp.source, "builtin");
    assert.equal(bp.readonly, true);
    assert.equal(bp.members.filter((m) => m.role === "lead").length, 1);
    assert.deepEqual(scanTemplateSensitivity(bp), []);
  }

  const h = await createTestHarness();
  try {
    const unauth = await h.callTemplateApi("GET", "/templates/roles", undefined, false);
    assert.equal(unauth.status, 401);

    // 同时验证 /templates/* 与 /api/templates/* 前缀兼容
    const listRoles = await h.callTemplateApi("GET", "/api/templates/roles?source=builtin");
    assert.equal(listRoles.status, 200);
    const rolesBody = listRoles.body as {
      ok: boolean;
      roles: Array<{ id: string; identity?: string; soul?: string }>;
      counts: { all: number; builtin: number; custom: number };
    };
    assert.equal(rolesBody.roles.length, 11);
    assert.equal(rolesBody.counts.builtin, 11);
    assert.equal(rolesBody.roles[0]?.identity, undefined);
    assert.equal(rolesBody.roles[0]?.soul, undefined);

    const patchBuiltinRole = await h.callTemplateApi("PATCH", "/templates/roles/builtin-role-pm", {
      name: "篡改",
    });
    assert.equal(patchBuiltinRole.status, 403);
    assert.equal((patchBuiltinRole.body as { error: string }).error, "template_builtin_readonly");

    const deleteBuiltinRole = await h.callTemplateApi("DELETE", "/templates/roles/builtin-role-pm");
    assert.equal(deleteBuiltinRole.status, 403);

    const patchBuiltinBp = await h.callTemplateApi("PATCH", "/templates/blueprints/builtin-bp-fullstack-dev", {
      name: "篡改蓝图",
    });
    assert.equal(patchBuiltinBp.status, 403);

    const deleteBuiltinBp = await h.callTemplateApi("DELETE", "/templates/blueprints/builtin-bp-fullstack-dev");
    assert.equal(deleteBuiltinBp.status, 403);
  } finally {
    await h.cleanup();
  }
});

test("自定义角色与蓝图 CRUD、查询过滤及容量上限（100 角色 / 50 蓝图 / 512KB）校验", async () => {
  const h = await createTestHarness();
  try {
    // 1. 角色 CRUD
    const createdRoleRes = await h.callTemplateApi("POST", "/templates/roles", {
      name: "数据合规官",
      description: "负责数据安全审计与脱敏把关",
      category: "engineering",
      tags: ["安全", "审计"],
      recommendedRole: "reviewer",
      defaultHandle: "sec-auditor",
      identity: "# 身份\n负责评审数据合规。",
      soul: "# 规约\n只读检查，不修改业务代码。",
      recommendedSkills: ["systematic-debugging"],
    });
    assert.equal(createdRoleRes.status, 201);
    const roleId = (createdRoleRes.body as { role: { id: string } }).role.id;

    const getRes = await h.callTemplateApi("GET", `/templates/roles/${roleId}`);
    assert.equal(getRes.status, 200);
    assert.equal((getRes.body as { role: { name: string } }).role.name, "数据合规官");

    const searchRes = await h.callTemplateApi("GET", "/templates/roles?source=custom&q=合规");
    assert.equal(searchRes.status, 200);
    assert.equal((searchRes.body as { roles: unknown[] }).roles.length, 1);

    const patchRes = await h.callTemplateApi("PATCH", `/templates/roles/${roleId}`, {
      description: "更新后的描述",
    });
    assert.equal(patchRes.status, 200);
    assert.equal((patchRes.body as { role: { description: string } }).role.description, "更新后的描述");

    // 2. 蓝图必须恰好 1 名 lead
    const badBp = await h.callTemplateApi("POST", "/templates/blueprints", {
      name: "无主团队",
      members: [
        { role: "dev", handle: "dev1", name: "开发", identity: "id", soul: "soul" },
      ],
    });
    assert.equal(badBp.status, 400);
    assert.equal((badBp.body as { error: string }).error, "template_lead_required");

    const delRes = await h.callTemplateApi("DELETE", `/templates/roles/${roleId}`);
    assert.equal(delRes.status, 200);

    // 3. 容量上限验证（100 角色 / 50 蓝图）
    for (let i = 0; i < TEMPLATE_MAX_CUSTOM_ROLES; i += 1) {
      await h.templateStore.createRole({
        id: `custom-role-${i}`,
        name: `角色-${i}`,
        identity: "id",
        soul: "soul",
      });
    }
    const overRoleLimit = await h.callTemplateApi("POST", "/templates/roles", {
      name: "超限角色",
      identity: "id",
      soul: "soul",
    });
    assert.equal(overRoleLimit.status, 409);
    assert.equal((overRoleLimit.body as { error: string }).error, "template_role_limit_reached");

    for (let i = 0; i < TEMPLATE_MAX_CUSTOM_BLUEPRINTS; i += 1) {
      await h.templateStore.createBlueprint({
        id: `custom-bp-${i}`,
        name: `蓝图-${i}`,
        members: [{ role: "lead", handle: "lead", name: "负责人", identity: "id", soul: "soul" }],
      });
    }
    const overBpLimit = await h.callTemplateApi("POST", "/templates/blueprints", {
      name: "超限蓝图",
      members: [{ role: "lead", handle: "lead", name: "负责人", identity: "id", soul: "soul" }],
    });
    assert.equal(overBpLimit.status, 409);
    assert.equal((overBpLimit.body as { error: string }).error, "template_blueprint_limit_reached");

    // 4. 512KB payload 拦截
    const hugeSoul = "x".repeat(520 * 1024);
    const hugeRes = await h.callTemplateApi("POST", "/templates/roles", {
      name: "超大模板",
      soul: hugeSoul,
    });
    assert.equal(hugeRes.status, 413);
  } finally {
    await h.cleanup();
  }
});

test("从智能体/协作群另存：物理隔离私密字段与上传头像，精准扫描并支持一键脱敏", async () => {
  const h = await createTestHarness();
  try {
    const botWorkspace = path.join(h.tempDir, "ws-demo");
    await fs.mkdir(botWorkspace, { recursive: true });

    const created = await h.taskBotStore.createBot(
      {
        name: "线上值班助手",
        description: "协助处理研发仓库与线上故障",
        workspacePath: botWorkspace,
        provider: "codex",
        providerConfigId: "prov-secret-id",
        model: "gpt-5.3-codex",
        avatar: {
          mascot: "orca",
          accessory: "hardhat",
          palette: "ocean",
          mediaUrl: "/taskbots/avatars/av-custom-upload.gif",
          states: {
            working: { mediaUrl: "/taskbots/avatars/av-working.gif", mediaKind: "image" },
          },
        },
        skills: [
          {
            id: "systematic-debugging",
            name: "systematic-debugging",
            path: "/Users/alice/.agents/skills/systematic-debugging/SKILL.md",
          },
        ],
        webhook: {
          enabled: true,
          url: "https://hooks.example.com/notify",
          events: ["task.completed"],
        },
        webhookSecret: "whsec_private_secret_value",
        identity: [
          "# 身份",
          "协同 @pm 与 @backend 工作，联系 owner@corp.example.com。",
          "本地仓库在 /Users/alice/projects/secret-repo，Windows 缓存 C:\\Users\\Alice\\cache。",
        ].join("\n"),
        soul: [
          "# 规约",
          "调试接口 http://192.168.10.25:8080/internal 与 10.20.30.40。",
          "令牌 sk-" + "AbCdEfGhIjKlMnOpQrStUvWxYz123456 绝不应进入模板。",
        ].join("\n"),
        memory: "PRIVATE_MEMORY_DO_NOT_LEAK_TOKEN_xyz987",
        knowledgeFiles: [
          {
            path: "playbook.md",
            content: "参考仓库 git@internal.lan:team/app.git，禁止访问 /var/lib/private/db。",
          },
          {
            path: "notes.csv",
            content: "col1,col2\n1,2\n",
          },
        ],
      },
      { validateWorkspacePath: (ws) => { if (!ws.startsWith(h.tempDir)) throw new Error("workspace_not_allowed"); } },
    );

    // 1. dryRun 预检：验证物理隔离 + 扫描告警 + @handle 不误报
    const dryRes = await h.callTemplateApi("POST", "/templates/roles/from-bot", {
      botId: created.bot.id,
      dryRun: true,
    });
    assert.equal(dryRes.status, 200);
    const dryBody = dryRes.body as {
      ok: true;
      draft: Record<string, unknown> & {
        avatar: { mediaUrl?: string; states?: unknown };
        recommendedSkills: string[];
        knowledgeFiles: Array<{ path: string; content: string }>;
      };
      findings: Array<{ ruleId: string; severity: string; field: string }>;
      strippedFields: string[];
      availableKnowledgeFiles: Array<{ path: string; selectable: boolean }>;
    };
    const serializedDraft = JSON.stringify(dryBody.draft);
    assert.equal(serializedDraft.includes("PRIVATE_MEMORY_DO_NOT_LEAK"), false);
    assert.equal(serializedDraft.includes("whsec_private_secret_value"), false);
    assert.equal(serializedDraft.includes("prov-secret-id"), false);
    assert.equal(serializedDraft.includes("av-custom-upload"), false);
    assert.equal(serializedDraft.includes(botWorkspace), false);
    assert.equal(dryBody.draft.avatar.mediaUrl, undefined);
    assert.equal(dryBody.draft.avatar.states, undefined);
    assert.deepEqual(dryBody.draft.recommendedSkills, ["systematic-debugging"]);
    assert.ok(dryBody.strippedFields.includes("secrets.json"));
    assert.ok(dryBody.strippedFields.includes("MEMORY.md"));
    assert.ok(dryBody.strippedFields.includes("workspacePath"));
    assert.ok(dryBody.strippedFields.includes("providerConfigId"));
    assert.ok(dryBody.strippedFields.includes("avatar.mediaUrl"));
    assert.ok(dryBody.strippedFields.includes("avatar.states"));

    const csvOption = dryBody.availableKnowledgeFiles.find((f) => f.path === "notes.csv");
    assert.equal(csvOption?.selectable, false);

    const ruleIds = new Set(dryBody.findings.map((f) => f.ruleId));
    assert.ok(ruleIds.has("secret_token"));
    assert.ok(ruleIds.has("abs_unix_path"));
    assert.ok(ruleIds.has("abs_windows_path"));
    assert.ok(ruleIds.has("private_ip"));
    assert.ok(ruleIds.has("private_url"));
    assert.ok(ruleIds.has("email"));
    // 确保 @pm 与 @backend 不被误判为 email
    assert.equal(dryBody.findings.filter((f) => f.ruleId === "email").length, 1);

    // 2. 含密钥即使传 acknowledgeWarnings=true 也必须被 422 template_secret_detected 硬拦截
    const blockedSave = await h.callTemplateApi("POST", "/templates/roles/from-bot", {
      botId: created.bot.id,
      dryRun: false,
      acknowledgeWarnings: true,
    });
    assert.equal(blockedSave.status, 422);
    assert.equal((blockedSave.body as { error: string }).error, "template_secret_detected");

    // 3. 一键脱敏 dryRun + 正式保存
    const redactedDry = await h.callTemplateApi("POST", "/templates/roles/from-bot", {
      botId: created.bot.id,
      dryRun: true,
      autoRedact: true,
    });
    assert.equal(redactedDry.status, 200);
    assert.equal((redactedDry.body as { findings: unknown[] }).findings.length, 0);

    const savedRes = await h.callTemplateApi("POST", "/templates/roles/from-bot", {
      botId: created.bot.id,
      dryRun: false,
      autoRedact: true,
      includeKnowledgePaths: ["playbook.md"],
    });
    assert.equal(savedRes.status, 201);
    const savedRole = (savedRes.body as { role: { soul: string; identity: string; knowledgeFiles: Array<{ content: string }> } }).role;
    assert.ok(savedRole.soul.includes("<密钥已移除>"));
    assert.ok(savedRole.identity.includes("<工作目录路径>"));
    assert.ok(savedRole.identity.includes("<邮箱已脱敏>"));
    assert.ok(savedRole.identity.includes("@pm"));
    assert.ok(savedRole.knowledgeFiles[0]!.content.includes("<私有地址已脱敏>"));

    // 4. 从协作群另存为组织蓝图（验证群聊路径/自动路由模型隔离与 warn 告警拦截）
    const warnOnlyBot = await h.taskBotStore.createBot({
      name: "群内架构师",
      description: "负责架构评审",
      identity: "# 身份\n负责项目评审。",
      soul: "# 规约\n遵守工程规范。",
    });
    const group = await h.botGroupService.createGroup({
      name: "私密实战群",
      workspacePath: botWorkspace,
      orchestration: {
        autonomousEnabled: true,
        maxAutonomousHops: 10,
        guidelines: "先在 /data/private/app 排查，联系 admin@internal.local",
        autoRouteProviderConfigId: "prov-router-secret",
        autoRouteModel: "gpt-5-mini",
      },
      members: [{ botId: warnOnlyBot.bot.id, role: "lead", handle: "owner", focus: "统筹" }],
    });

    const bpDry = await h.callTemplateApi("POST", "/templates/blueprints/from-group", {
      groupId: group.id,
      dryRun: true,
    });
    assert.equal(bpDry.status, 200);
    const bpDryBody = bpDry.body as {
      draft: Record<string, unknown>;
      findings: Array<{ severity: string }>;
      strippedFields: string[];
    };
    assert.equal(JSON.stringify(bpDryBody.draft).includes("prov-router-secret"), false);
    assert.equal(JSON.stringify(bpDryBody.draft).includes(botWorkspace), false);
    assert.ok(bpDryBody.strippedFields.includes("workspacePath"));
    assert.ok(bpDryBody.strippedFields.includes("orchestration.autoRouteProviderConfigId"));

    // 未清理告警且未确认时返回 422 template_sensitive_warnings
    const bpWarnBlock = await h.callTemplateApi("POST", "/templates/blueprints/from-group", {
      groupId: group.id,
      dryRun: false,
      autoRedact: false,
      acknowledgeWarnings: false,
    });
    assert.equal(bpWarnBlock.status, 422);
    assert.equal((bpWarnBlock.body as { error: string }).error, "template_sensitive_warnings");

    const bpSaved = await h.callTemplateApi("POST", "/templates/blueprints/from-group", {
      groupId: group.id,
      dryRun: false,
      autoRedact: true,
    });
    assert.equal(bpSaved.status, 201);
  } finally {
    await h.cleanup();
  }
});

test("一键蓝图建群：成员复用、Skill 软降级、幂等缓存、无模型 409 与失败 100% 孤儿回滚", async () => {
  // 场景 A：无可用模型源返回 409
  const noProviderHarness = await createTestHarness({ providers: [] });
  try {
    const noProvRes = await noProviderHarness.callTemplateApi(
      "POST",
      "/templates/blueprints/builtin-bp-content-growth/apply",
      { groupName: "无法建群" },
    );
    assert.equal(noProvRes.status, 409);
    assert.equal((noProvRes.body as { error: string }).error, "template_no_available_provider");
  } finally {
    await noProviderHarness.cleanup();
  }

  // 场景 B：正常建群 + 预匹配复用 + Skill 软降级 + 幂等
  const h = await createTestHarness({
    availableSkillIds: ["doc-coauthoring", "copywriting"], // 故意缺少 humanizer-zh 与 canvas-design
  });
  try {
    // 通过 POST /taskbots 传入 roleTemplateId 创建一个可复用的 writer 智能体
    const createBotRes = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: "/taskbots",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          name: "已有内容主笔",
          roleTemplateId: "builtin-role-writer",
          provider: "codex",
          providerConfigId: "prov-codex-1",
          model: "gpt-5.3-codex",
        }),
      },
      {
        service: h.taskBotService,
        templateApplyService: h.templateApplyService,
      },
    );
    assert.equal(createBotRes?.status, 201);
    const createdBotBody = createBotRes?.body as {
      ok: true;
      bot: { id: string; sourceTemplateId?: string; skills: Array<{ id: string }> };
      missingSkills?: string[];
    };
    assert.equal(createdBotBody.bot.sourceTemplateId, "builtin-role-writer");
    assert.deepEqual(createdBotBody.bot.skills.map((s) => s.id), ["doc-coauthoring"]);
    assert.deepEqual(createdBotBody.missingSkills, ["humanizer-zh"]);

    // 蓝图详情应预匹配出 reusableBots["writer"]
    const bpDetailRes = await h.callTemplateApi("GET", "/templates/blueprints/builtin-bp-content-growth");
    assert.equal(bpDetailRes.status, 200);
    const bpDetailBody = bpDetailRes.body as {
      reusableBots: Record<string, { botId: string; name: string }>;
    };
    assert.equal(bpDetailBody.reusableBots.writer?.botId, createdBotBody.bot.id);

    // 一键建群（无代码目录蓝图，自动复用 writer，新建 growth 与 brand）
    const applyRes1 = await h.callTemplateApi(
      "POST",
      "/templates/blueprints/builtin-bp-content-growth/apply",
      {
        clientRequestId: "req-idem-001",
        groupName: "春季宣发小队",
      },
    );
    assert.equal(applyRes1.status, 201);
    const applyBody1 = applyRes1.body as {
      ok: true;
      group: { id: string; sourceBlueprintId?: string; members: Array<{ botId: string }> };
      createdBots: Array<{ id: string; sourceTemplateId?: string }>;
      reusedBotIds: string[];
      missingSkills: Array<{ skillName: string; memberHandles: string[] }>;
    };
    assert.equal(applyBody1.group.sourceBlueprintId, "builtin-bp-content-growth");
    assert.deepEqual(applyBody1.reusedBotIds, [createdBotBody.bot.id]);
    assert.equal(applyBody1.createdBots.length, 2);
    assert.equal(applyBody1.group.members.length, 3);
    assert.ok(applyBody1.missingSkills.some((s) => s.skillName === "humanizer-zh"));
    assert.ok(applyBody1.missingSkills.some((s) => s.skillName === "canvas-design"));

    // 同 clientRequestId 重复调用应命中幂等缓存，不重复创建群或 Bot
    const applyRes2 = await h.callTemplateApi(
      "POST",
      "/templates/blueprints/builtin-bp-content-growth/apply",
      {
        clientRequestId: "req-idem-001",
        groupName: "春季宣发小队",
      },
    );
    assert.equal(applyRes2.status, 201);
    assert.equal((applyRes2.body as { group: { id: string } }).group.id, applyBody1.group.id);
    assert.equal((await h.botGroupStore.listGroups()).length, 1);
  } finally {
    await h.cleanup();
  }

  // 场景 C：注入 createGroup 失败，验证已创建的孤儿智能体 100% 逆序回滚
  const rollbackHarness = await createTestHarness({
    createGroupImpl: () => async () => {
      throw new Error("simulated_group_write_failure");
    },
  });
  try {
    const failedApply = await rollbackHarness.callTemplateApi(
      "POST",
      "/templates/blueprints/builtin-bp-content-growth/apply",
      {
        groupName: "必然回滚的群",
      },
    );
    assert.equal(failedApply.status, 500);
    const errBody = failedApply.body as {
      ok: false;
      rolledBack: boolean;
      partialCreatedBotIds: string[];
      rollbackWarnings: string[];
    };
    assert.equal(errBody.ok, false);
    assert.equal(errBody.rolledBack, true);
    assert.equal(errBody.partialCreatedBotIds.length, 3);
    assert.deepEqual(errBody.rollbackWarnings, []);
    assert.equal((await rollbackHarness.taskBotStore.listBots()).length, 0);
  } finally {
    await rollbackHarness.cleanup();
  }
});
