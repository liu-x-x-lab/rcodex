import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { BotGroupConfig, BotGroupPublicView, CreateBotGroupInput } from "./botgroup/botgroup-types.js";
import type { StoredProviderConfig } from "./provider-config.js";
import type { RuntimeModelOption } from "./runtime-models.js";
import type { CreateTaskBotInput, TaskBotPublicView } from "./taskbot-types.js";
import {
  BOTGROUP_TEMPLATE_KIND,
  BOTGROUP_TEMPLATE_MAX_BYTES,
  BotGroupTemplateBridge,
  type BotGroupImportTemplateInput,
  type BotGroupPreviewImportInput,
  type BotGroupTemplateV1,
} from "./user-plugins/botgroup-template-bridge.js";
import { UserPluginManager } from "./user-plugins/manager.js";
import { USER_PLUGIN_MANIFEST_FILENAME } from "./user-plugins/manifest.js";
import { UserPluginRouteService } from "./user-plugins/route.js";
import { UserPluginRpcService } from "./user-plugins/rpc-service.js";
import { HOST_BRIDGE_BOOTSTRAP_JS } from "./user-plugins/sandbox-bundle.js";

function createFakeAvatar() {
  return {
    mascot: "bot" as const,
    accessory: "none" as const,
    palette: "ocean" as const,
  };
}

function createFakeStores() {
  const bots = new Map<string, TaskBotPublicView>();
  const groups = new Map<string, BotGroupConfig>();
  let botSeq = 0;
  let groupSeq = 0;

  const taskBotStore = {
    async listBots(): Promise<TaskBotPublicView[]> {
      return [...bots.values()];
    },
    async getBot(id: string): Promise<TaskBotPublicView | undefined> {
      return bots.get(id);
    },
    async createBot(input: CreateTaskBotInput): Promise<{ bot: TaskBotPublicView }> {
      botSeq += 1;
      const id = `bot-created-${botSeq}`;
      const now = new Date().toISOString();
      const bot: TaskBotPublicView = {
        id,
        name: input.name,
        description: input.description ?? "",
        avatar: {
          ...createFakeAvatar(),
          ...(input.avatar ?? {}),
        },
        provider: input.provider ?? "codex",
        ...(input.providerConfigId ? { providerConfigId: input.providerConfigId } : {}),
        ...(input.model ? { model: input.model } : {}),
        ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
        ...(input.workspacePath ? { workspacePath: input.workspacePath } : {}),
        executionMode: input.executionMode ?? "direct",
        permissionMode: input.permissionMode ?? "ask",
        worktreeMode: input.worktreeMode ?? "isolated",
        skills: input.skills ?? [],
        enabled: true,
        createdAt: now,
        updatedAt: now,
      } as TaskBotPublicView;
      bots.set(id, bot);
      return { bot };
    },
    async deleteBot(id: string): Promise<boolean> {
      return bots.delete(id);
    },
  };

  const botGroupStore = {
    async listGroups(): Promise<BotGroupConfig[]> {
      return [...groups.values()];
    },
    async getGroup(id: string): Promise<BotGroupConfig | undefined> {
      return groups.get(id);
    },
  };

  const createGroup = async (input: CreateBotGroupInput): Promise<BotGroupPublicView> => {
    groupSeq += 1;
    const id = `grp-created-${groupSeq}`;
    const now = new Date().toISOString();
    const cfg: BotGroupConfig = {
      id,
      name: input.name,
      description: input.description ?? "",
      enabled: true,
      ...(input.sourceBlueprintId ? { sourceBlueprintId: input.sourceBlueprintId } : {}),
      ...(input.capabilityPolicyMode ? { capabilityPolicyMode: input.capabilityPolicyMode } : {}),
      members: input.members.map((m) => ({
        botId: m.botId,
        role: m.role,
        handle: m.handle ?? m.botId,
        focus: m.focus ?? "",
        ...(m.specialties ? { specialties: m.specialties } : {}),
        ...(m.capabilities !== undefined ? { capabilities: m.capabilities } : {}),
        ...(m.resourceScopes !== undefined ? { resourceScopes: m.resourceScopes } : {}),
        ...(m.policyVersion !== undefined ? { policyVersion: m.policyVersion } : {}),
      })),
      orchestration: input.orchestration ?? {},
      createdAt: now,
      updatedAt: now,
    };
    groups.set(id, cfg);
    return {
      ...cfg,
      members: cfg.members.map((m) => ({
        ...m,
        name: bots.get(m.botId)?.name ?? m.handle,
        description: bots.get(m.botId)?.description ?? "",
        available: true,
      })),
      stats: {
        messageCount: 0,
        latestSeq: 0,
        pendingAsk: false,
        pendingAskCount: 0,
        pendingAsks: [],
      },
    };
  };

  return { bots, groups, taskBotStore, botGroupStore, createGroup };
}

function createFakeProviders(): StoredProviderConfig[] {
  return [
    {
      id: "prov-codex-1",
      type: "codex",
      providerName: "codex",
      displayName: "Codex 主线路",
      enabled: true,
      baseUrl: "https://internal-secret-gateway.example/v1",
      apiKey: "sk-proj-SUPERSECRETKEY1234567890ABCDEF",
      models: ["gpt-5.4", "gpt-5.4-mini"],
      defaultModel: "gpt-5.4",
      modelsSource: "manual",
      updatedAt: "2026-01-01T00:00:00.000Z",
      order: 1,
    },
    {
      id: "prov-claude-1",
      type: "claude-code",
      displayName: "Claude Code 本机",
      enabled: true,
      command: "claude",
      homePath: "/Users/example/.claude",
      models: ["claude-sonnet-4-6"],
      defaultModel: "claude-sonnet-4-6",
      modelsSource: "manual",
      permissionMode: "ask",
      autoApprove: false,
      updatedAt: "2026-01-01T00:00:00.000Z",
      order: 2,
    },
  ];
}

test("exportTemplate 强脱敏：剥离宿主机路径、密钥、内网 IP 与非法 resourceScopes，保留 capabilities [] 与 undefined 差异", async () => {
  const { bots, groups, taskBotStore, botGroupStore, createGroup } = createFakeStores();
  const providers = createFakeProviders();

  bots.set("bot-lead", {
    id: "bot-lead",
    name: "架构负责人",
    description: "负责评审，禁止联系 192.168.10.22 或使用 sk-proj-SECRETTOKEN9999999999999999",
    avatar: {
      ...createFakeAvatar(),
      mediaUrl: "/taskbots/avatars/av-user-upload-123.gif",
      mediaKind: "image",
    },
    provider: "codex",
    providerConfigId: "prov-codex-1",
    model: "gpt-5.4",
    reasoningEffort: "xhigh",
    workspacePath: "/Users/example/private-repo",
    skills: [
      { id: "code-review", name: "code-review", path: "/Users/example/.agents/skills/code-review/SKILL.md" },
    ],
    enabled: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  } as TaskBotPublicView);

  bots.set("bot-dev", {
    id: "bot-dev",
    name: "核心研发",
    description: "日常开发 /Users/example/secret-workspace",
    avatar: createFakeAvatar(),
    provider: "claude-code",
    providerConfigId: "prov-claude-1",
    model: "claude-sonnet-4-6",
    enabled: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  } as TaskBotPublicView);

  groups.set("grp-src", {
    id: "grp-src",
    name: "研发群（10.0.0.8）",
    description: "项目群，代码位于 /Users/example/work/app",
    workspacePath: "/Users/example/work/app",
    managedDataRoot: "/Users/example/.rcodex/data",
    worktreeMode: "isolated",
    enabled: true,
    capabilityPolicyMode: "enforced",
    members: [
      {
        botId: "bot-lead",
        role: "lead",
        handle: "lead",
        focus: "把关架构，访问 192.168.1.99",
        capabilities: [], // 显式零授权
        resourceScopes: [
          "path:services/gateway/**",
          "path:/etc/passwd",
          "path:../escape",
          "host:10.1.2.3",
          "host:localhost:8787",
          "path:\\\\fileserver\\share\\repo",
        ],
        policyVersion: 2,
      },
      {
        botId: "bot-dev",
        role: "dev",
        handle: "dev",
        focus: "编写代码",
        // capabilities 为 undefined（老配置缺省推导）
      },
    ],
    orchestration: {
      autonomousEnabled: true,
      maxAutonomousHops: 15,
      maxPingPongRounds: 4,
      guidelines: "遵循规范，密钥 sk-ant-api03-ABCDEFGH1234567890123456 绝不泄露",
      autoRouteProviderConfigId: "prov-codex-1",
      autoRouteModel: "gpt-5.4-mini",
    },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });

  const bridge = new BotGroupTemplateBridge({
    botGroupStore,
    taskBotStore,
    createGroup,
    providers: {
      list: () => providers,
      get: (id) => {
        const found = providers.find((p) => p.id === id);
        if (found?.id === "prov-codex-1") {
          return { ...found, displayName: "内网线路 192.168.8.8 sk-proj-PROVIDERLABELSECRET999999" };
        }
        return found;
      },
    },
  });

  const exported = await bridge.exportTemplate("grp-src");
  const jsonText = JSON.stringify(exported.template);

  // 严禁泄露任何宿主机路径、providerConfigId、上传头像路径、密钥或内网 IP（含 providerLabel、localhost 与 UNC 路径）
  assert.doesNotMatch(jsonText, /workspacePath/);
  assert.doesNotMatch(jsonText, /managedDataRoot/);
  assert.doesNotMatch(jsonText, /prov-codex-1/);
  assert.doesNotMatch(jsonText, /prov-claude-1/);
  assert.doesNotMatch(jsonText, /av-user-upload-123/);
  assert.doesNotMatch(jsonText, /sk-proj-SECRETTOKEN/);
  assert.doesNotMatch(jsonText, /sk-proj-PROVIDERLABELSECRET/);
  assert.doesNotMatch(jsonText, /sk-ant-api03-/);
  assert.doesNotMatch(jsonText, /192\.168\.10\.22/);
  assert.doesNotMatch(jsonText, /192\.168\.8\.8/);
  assert.doesNotMatch(jsonText, /192\.168\.1\.99/);
  assert.doesNotMatch(jsonText, /localhost/i);
  assert.doesNotMatch(jsonText, /fileserver/i);
  assert.doesNotMatch(jsonText, /\/Users\/example/);
  assert.doesNotMatch(jsonText, /\/etc\/passwd/);
  assert.doesNotMatch(jsonText, /\.\.\/escape/);
  assert.doesNotMatch(jsonText, /10\.1\.2\.3/);
  assert.doesNotMatch(jsonText, /SKILL\.md/);
  assert.ok(
    exported.sanitization.findings.some((f) => f.field === "members[0].bot.providerLabel"),
    "providerLabel 脱敏命中应记录到 findings",
  );

  // 保留合法相对 resourceScope 与 capabilities: [] vs undefined 语义
  assert.deepEqual(exported.template.members[0]?.capabilities, []);
  assert.equal(exported.template.members[1]?.capabilities, undefined);
  assert.deepEqual(exported.template.members[0]?.resourceScopes, ["path:services/gateway/**"]);
  assert.deepEqual(exported.template.members[0]?.bot.skills, ["code-review"]);
  assert.equal(exported.template.group.orchestration.autoRouteModelHint, "gpt-5.4-mini");
  assert.ok(exported.sanitization.redactedCount >= 5);
  assert.match(exported.markdownText, /# 协作群模板：/);
  assert.match(exported.markdownText, /@lead/);

  // getCloneResources 不得泄露 apiKey / baseUrl / workspacePath
  const resources = await bridge.getCloneResources();
  const resText = JSON.stringify(resources);
  assert.doesNotMatch(resText, /sk-proj-SUPERSECRETKEY/);
  assert.doesNotMatch(resText, /internal-secret-gateway/);
  assert.doesNotMatch(resText, /private-repo/);
  assert.equal(resources.providers.length, 2);
});

test("previewImport 支持跨机模型缺失标红、reasoningEffort 降级告警、高危能力标注与群名去重建议", async () => {
  const { bots, groups, taskBotStore, botGroupStore, createGroup } = createFakeStores();
  const providers = createFakeProviders();
  groups.set("grp-exist", {
    id: "grp-exist",
    name: "核心研发群",
    description: "",
    enabled: true,
    members: [],
    orchestration: {},
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });

  const modelMap = new Map<string, RuntimeModelOption[]>([
    [
      "prov-codex-1",
      [
        {
          id: "gpt-5.4",
          label: "GPT-5.4",
          source: "config",
          supportedReasoningEfforts: ["low", "medium", "high"],
          reasoning: {
            source: "config",
            supported: true,
            supportedEfforts: ["low", "medium", "high"],
            defaultEffort: "medium",
          },
        },
      ],
    ],
  ]);

  const bridge = new BotGroupTemplateBridge({
    botGroupStore,
    taskBotStore,
    createGroup,
    providers: {
      list: () => providers,
      get: (id) => providers.find((p) => p.id === id),
    },
    modelDiscovery: {
      cachedModelOptions: () => modelMap,
      supports: async (_p, model, effort) => model === "gpt-5.4" && ["low", "medium", "high"].includes(effort),
      getDefaultReasoningEffort: () => "medium",
    },
    listAvailableSkills: async () => [
      { id: "code-review", name: "code-review", path: "/skills/code-review/SKILL.md" },
    ],
  });

  const template: BotGroupTemplateV1 = {
    schemaVersion: 1,
    kind: BOTGROUP_TEMPLATE_KIND,
    exportedAt: "2026-01-01T00:00:00.000Z",
    group: {
      name: "核心研发群",
      description: "测试跨机导入",
      capabilityPolicyMode: "enforced",
      orchestration: { autonomousEnabled: true },
    },
    members: [
      {
        handle: "lead",
        role: "lead",
        focus: "统筹",
        capabilities: ["orchestrate.delegate", "git.push_feature"],
        bot: {
          name: "技术负责人",
          description: "",
          provider: "codex",
          model: "gpt-5.4",
          reasoningEffort: "xhigh", // 目标机不支持 xhigh，应降级为 medium
          skills: ["code-review", "nonexistent-skill"],
        },
      },
      {
        handle: "designer",
        role: "specialist",
        focus: "设计",
        bot: {
          name: "设计师",
          description: "",
          provider: "antigravity", // 目标机未启用 antigravity
          model: "gemini-3-pro",
        },
      },
    ],
  };

  const preview1 = await bridge.previewImport({ template });
  assert.equal(preview1.valid, false);
  assert.equal(preview1.groupNameConflict, true);
  assert.equal(preview1.suggestedGroupName, "核心研发群（副本）");
  assert.equal(preview1.hasHighRiskCapabilities, true);
  assert.equal(preview1.memberResolutions[0]?.mappingStatus, "fallback");
  assert.equal(preview1.memberResolutions[0]?.resolvedModel?.reasoningEffort, "medium");
  assert.equal(preview1.memberResolutions[1]?.mappingStatus, "needs_selection");
  assert.deepEqual(preview1.missingSkills, [{ skillName: "nonexistent-skill", memberHandles: ["lead"] }]);

  // 为 designer 指定可用本机模型后，预检通过
  const preview2 = await bridge.previewImport({
    template,
    overrides: {
      groupName: preview1.suggestedGroupName,
      memberPlans: [
        {
          handle: "designer",
          mode: "create",
          modelSelection: {
            provider: "claude-code",
            providerConfigId: "prov-claude-1",
            model: "claude-sonnet-4-6",
          },
        },
      ],
    },
  });
  assert.equal(preview2.valid, true);
  assert.equal(preview2.groupNameConflict, false);
  assert.equal(bots.size, 0, "previewImport 不得产生任何写副作用");
});

test("importTemplate 混合复用/新建、原子回滚无孤儿 Bot、默认 shadow 且拒绝宿主机路径与超限体积", async () => {
  const { bots, groups, taskBotStore, botGroupStore, createGroup } = createFakeStores();
  const providers = createFakeProviders();

  bots.set("bot-existing-lead", {
    id: "bot-existing-lead",
    name: "既有负责人",
    description: "",
    avatar: createFakeAvatar(),
    provider: "codex",
    providerConfigId: "prov-codex-1",
    model: "gpt-5.4",
    enabled: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  } as TaskBotPublicView);

  const validTemplate: BotGroupTemplateV1 = {
    schemaVersion: 1,
    kind: BOTGROUP_TEMPLATE_KIND,
    exportedAt: "2026-01-01T00:00:00.000Z",
    group: {
      name: "克隆新群",
      description: "验证混合克隆",
      capabilityPolicyMode: "enforced", // 导入未显式确认时必须回落为 shadow
      orchestration: { autonomousEnabled: true },
    },
    members: [
      {
        handle: "lead",
        role: "lead",
        focus: "统筹",
        bot: { name: "既有负责人", description: "", provider: "codex", model: "gpt-5.4" },
      },
      {
        handle: "dev",
        role: "dev",
        focus: "编码",
        bot: { name: "新建开发", description: "", provider: "codex", model: "gpt-5.4" },
      },
    ],
  };

  // 1. 模拟 createGroup 抛错 -> 新建的 dev Bot 必须被逆序回滚删除，零孤儿残留
  const failingBridge = new BotGroupTemplateBridge({
    botGroupStore,
    taskBotStore,
    createGroup: async () => {
      throw new Error("simulated_group_write_failure");
    },
    providers: {
      list: () => providers,
      get: (id) => providers.find((p) => p.id === id),
    },
    listAvailableSkills: async () => [],
  });

  await assert.rejects(
    () =>
      failingBridge.importTemplate("rcodex.botgroup-cloner", {
        template: validTemplate,
        overrides: {
          memberPlans: [
            { handle: "lead", mode: "reuse", reuseBotId: "bot-existing-lead" },
            { handle: "dev", mode: "create" },
          ],
        },
        clientRequestId: "req-fail-1",
        confirmedByUser: true,
      }),
    /已自动回滚 1 名新建智能体/,
  );
  assert.equal(bots.size, 1, "失败后新建的 Bot 必须已被完全回滚，仅保留既有 Bot");
  assert.equal(groups.size, 0);

  // 2. 正常导入：1 复用 + 1 新建，默认 capabilityPolicyMode = shadow
  const bridge = new BotGroupTemplateBridge({
    botGroupStore,
    taskBotStore,
    createGroup,
    providers: {
      list: () => providers,
      get: (id) => providers.find((p) => p.id === id),
    },
    listAvailableSkills: async () => [],
  });

  const imported = await bridge.importTemplate("rcodex.botgroup-cloner", {
    template: validTemplate,
    overrides: {
      memberPlans: [
        { handle: "lead", mode: "reuse", reuseBotId: "bot-existing-lead" },
        { handle: "dev", mode: "create" },
      ],
    },
    clientRequestId: "req-ok-1",
    confirmedByUser: true,
  });
  assert.equal(imported.ok, true);
  assert.equal(imported.reusedBotIds.length, 1);
  assert.equal(imported.createdBots.length, 1);
  assert.equal(imported.group.capabilityPolicyMode, "shadow");
  assert.equal(bots.size, 2);

  // 3. 相同 clientRequestId 幂等命中，不重复创建 Bot/Group
  const replay = await bridge.importTemplate("rcodex.botgroup-cloner", {
    template: validTemplate,
    overrides: {
      memberPlans: [
        { handle: "lead", mode: "reuse", reuseBotId: "bot-existing-lead" },
        { handle: "dev", mode: "create" },
      ],
    },
    clientRequestId: "req-ok-1",
    confirmedByUser: true,
  });
  assert.equal(replay.group.id, imported.group.id);
  assert.equal(bots.size, 2);
  assert.equal(groups.size, 1);

  // 4. 严禁通过顶层/overrides/templateJson 偷渡 workspacePath 或 managedDataRoot
  await assert.rejects(
    () =>
      bridge.importTemplate("rcodex.botgroup-cloner", {
        template: validTemplate,
        overrides: { groupName: "新群2", workspacePath: "/etc" } as unknown as BotGroupImportTemplateInput["overrides"],
        clientRequestId: "req-bad-path-1",
        confirmedByUser: true,
      }),
    (err: { statusCode?: number; bridgeCode?: string }) =>
      err.statusCode === 400 && err.bridgeCode === "INVALID_PARAMS",
  );

  await assert.rejects(
    () =>
      bridge.importTemplate("rcodex.botgroup-cloner", {
        templateJson: JSON.stringify({
          ...validTemplate,
          group: { ...validTemplate.group, name: "新群3", managedDataRoot: "/tmp/evil" },
        }),
        clientRequestId: "req-bad-path-2",
        confirmedByUser: true,
      }),
    (err: { statusCode?: number; bridgeCode?: string }) =>
      err.statusCode === 400 && err.bridgeCode === "INVALID_PARAMS",
  );

  // 5. previewImport 与 importTemplate 共用路径禁令：拦截 members[] / members[].bot / overrides.memberPlans[] 偷渡字段
  for (const badInput of [
    {
      template: {
        ...validTemplate,
        members: [{ ...validTemplate.members[0]!, workspacePath: "/tmp/leak" }, validTemplate.members[1]!],
      } as unknown as BotGroupTemplateV1,
    },
    {
      template: {
        ...validTemplate,
        members: [
          { ...validTemplate.members[0]!, bot: { ...validTemplate.members[0]!.bot, repoKnowledgePaths: ["/etc/hosts"] } },
          validTemplate.members[1]!,
        ],
      } as unknown as BotGroupTemplateV1,
    },
    {
      template: validTemplate,
      overrides: {
        groupName: "新群4",
        memberPlans: [{ handle: "dev", mode: "create", managedDataRoot: "/tmp/evil" }],
      } as unknown as BotGroupPreviewImportInput["overrides"],
    },
  ]) {
    await assert.rejects(
      () => bridge.previewImport(badInput),
      (err: { statusCode?: number; bridgeCode?: string }) =>
        err.statusCode === 400 && err.bridgeCode === "INVALID_PARAMS",
    );
  }

  // 6. 复用已停用 Bot（enabled: false）时在 previewImport 输出告警
  bots.set("bot-disabled", {
    id: "bot-disabled",
    name: "已停用成员",
    description: "",
    avatar: createFakeAvatar(),
    provider: "codex",
    providerConfigId: "prov-codex-1",
    model: "gpt-5.4",
    enabled: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  } as TaskBotPublicView);
  const disabledPreview = await bridge.previewImport({
    template: validTemplate,
    overrides: {
      groupName: "复用停用测试群",
      memberPlans: [
        { handle: "lead", mode: "reuse", reuseBotId: "bot-disabled" },
        { handle: "dev", mode: "create" },
      ],
    },
  });
  assert.equal(disabledPreview.valid, true);
  assert.ok(
    disabledPreview.warnings.some((w) => w.includes("已停用")),
    "复用已停用 Bot 应追加提示 warning",
  );
  assert.ok(
    disabledPreview.memberResolutions[0]?.warnings.some((w) => w.includes("已停用")),
    "成员级 resolution 也应包含已停用提示",
  );

  // 7. 超 128 KiB 模板直接报 413 PAYLOAD_TOO_LARGE
  const hugeJson = JSON.stringify({
    ...validTemplate,
    group: { ...validTemplate.group, description: "A".repeat(BOTGROUP_TEMPLATE_MAX_BYTES + 1024) },
  });
  await assert.rejects(
    () => bridge.previewImport({ templateJson: hugeJson }),
    (err: { statusCode?: number; bridgeCode?: string }) =>
      err.statusCode === 413 && err.bridgeCode === "PAYLOAD_TOO_LARGE",
  );
});

test("UserPluginRpcService 鉴权、审计与 botgroups.importTemplate 5次/分钟专用限流", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-cloner-rpc-"));
  const pluginsDir = path.join(root, "plugins");
  const stateDir = path.join(root, "state");
  const skillsDir = path.join(root, "skills");
  await Promise.all([
    fs.mkdir(pluginsDir, { recursive: true }),
    fs.mkdir(stateDir, { recursive: true }),
    fs.mkdir(skillsDir, { recursive: true }),
  ]);

  try {
    // 1. 只读插件（仅有 botgroup:read）
    const roDir = path.join(pluginsDir, "acme.ro-cloner");
    await fs.mkdir(roDir, { recursive: true });
    await fs.writeFile(path.join(roDir, "panel.html"), "<html><body>RO</body></html>", "utf8");
    await fs.writeFile(
      path.join(roDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 2,
        pluginApi: 1,
        id: "acme.ro-cloner",
        name: "只读测试",
        version: "1.0.0",
        description: "仅声明 botgroup:read",
        engines: { gateway: ">=2.0.0" },
        profile: "sandboxed-ui",
        capabilities: ["botgroup:read"],
        contributes: {
          panels: [{ id: "main", title: "主面板", location: "page", entry: "panel.html" }],
        },
      }),
    );

    // 2. 读写插件（含 botgroup:read + botgroup:write）
    const rwDir = path.join(pluginsDir, "acme.rw-cloner");
    await fs.mkdir(rwDir, { recursive: true });
    await fs.writeFile(path.join(rwDir, "panel.html"), "<html><body>RW</body></html>", "utf8");
    await fs.writeFile(
      path.join(rwDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 2,
        pluginApi: 1,
        id: "acme.rw-cloner",
        name: "读写测试",
        version: "1.0.0",
        description: "声明 botgroup:read 与 botgroup:write",
        engines: { gateway: ">=2.0.0" },
        profile: "sandboxed-ui",
        capabilities: ["botgroup:read", "botgroup:write"],
        contributes: {
          panels: [{ id: "main", title: "主面板", location: "page", entry: "panel.html" }],
        },
      }),
    );

    const manager = new UserPluginManager({
      pluginsDir,
      stateDir,
      skillsTargetDir: skillsDir,
      gatewayVersion: "2.2.5",
    });
    await manager.initialize();
    await manager.enablePlugin("acme.ro-cloner", { confirmPermissions: true });
    await manager.enablePlugin("acme.rw-cloner", { confirmPermissions: true });

    const { taskBotStore, botGroupStore, createGroup } = createFakeStores();
    const providers = createFakeProviders();
    const bridge = new BotGroupTemplateBridge({
      botGroupStore,
      taskBotStore,
      createGroup,
      providers: {
        list: () => providers,
        get: (id) => providers.find((p) => p.id === id),
      },
      listAvailableSkills: async () => [],
    });

    const rpc = new UserPluginRpcService({
      manager,
      botgroups: {
        listGroups: async () => [],
        getMessages: async () => [],
        postMessage: async () => ({ messageId: "m-1" }),
        listDeliverables: async () => [],
        exportTemplate: (id) => bridge.exportTemplate(id),
        getCloneResources: () => bridge.getCloneResources(),
        previewImport: (input) => bridge.previewImport(input as unknown as BotGroupPreviewImportInput),
        importTemplate: (pid, input) => bridge.importTemplate(pid, input as unknown as BotGroupImportTemplateInput),
      },
      now: () => 1_700_000_000_000,
    });

    const baseTemplate: BotGroupTemplateV1 = {
      schemaVersion: 1,
      kind: BOTGROUP_TEMPLATE_KIND,
      exportedAt: "2026-01-01T00:00:00.000Z",
      group: { name: "群A", description: "", orchestration: {} },
      members: [
        { handle: "lead", role: "lead", focus: "负责", bot: { name: "负责", description: "", provider: "codex", model: "gpt-5.4" } },
      ],
    };

    // 未授 botgroup:write 调 importTemplate 必须 403 PERMISSION_DENIED
    const denied = await rpc.handleRpc("acme.ro-cloner", {
      method: "botgroups.importTemplate",
      params: { template: baseTemplate, clientRequestId: "r-denied", confirmedByUser: true },
    });
    assert.equal(denied.statusCode, 403);
    assert.equal(denied.body.error, "PERMISSION_DENIED");

    // 连续 5 次成功，第 6 次触发 429 RATE_LIMITED
    for (let i = 1; i <= 5; i += 1) {
      const res = await rpc.handleRpc("acme.rw-cloner", {
        method: "botgroups.importTemplate",
        params: {
          template: baseTemplate,
          overrides: { groupName: `限流群-${i}` },
          clientRequestId: `req-rl-${i}`,
          confirmedByUser: true,
        },
      });
      assert.equal(res.statusCode, 200, `第 ${i} 次导入应成功: ${JSON.stringify(res.body)}`);
    }

    const sixth = await rpc.handleRpc("acme.rw-cloner", {
      method: "botgroups.importTemplate",
      params: {
        template: baseTemplate,
        overrides: { groupName: "限流群-6" },
        clientRequestId: "req-rl-6",
        confirmedByUser: true,
      },
    });
    assert.equal(sixth.statusCode, 429);
    assert.equal(sixth.body.error, "RATE_LIMITED");

    // 校验 Bootstrap 注入包含新方法且体积 <= 6KB
    assert.match(HOST_BRIDGE_BOOTSTRAP_JS, /botgroups\.exportTemplate/);
    assert.match(HOST_BRIDGE_BOOTSTRAP_JS, /botgroups\.importTemplate/);
    assert.match(HOST_BRIDGE_BOOTSTRAP_JS, /ui\.copyText/);
    assert.match(HOST_BRIDGE_BOOTSTRAP_JS, /ui\.downloadFile/);
    assert.ok(Buffer.byteLength(HOST_BRIDGE_BOOTSTRAP_JS, "utf8") <= 6 * 1024);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("外部插件 rcodex.botgroup-cloner 清单校验、默认禁用、Logo 转码、沙箱 Bundle CSP 注入与脚本安全检查", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-cloner-bundle-"));
  const pluginsDir = path.join(root, "plugins");
  const stateDir = path.join(root, "state");
  const skillsDir = path.join(root, "skills");
  await Promise.all([
    fs.mkdir(pluginsDir, { recursive: true }),
    fs.mkdir(stateDir, { recursive: true }),
    fs.mkdir(skillsDir, { recursive: true }),
  ]);

  try {
    const repoPluginsDir = path.resolve(process.cwd(), "../../plugins");
    const manager = new UserPluginManager({
      pluginsDir,
      stateDir,
      skillsTargetDir: skillsDir,
      bundledPluginsDir: repoPluginsDir,
      gatewayVersion: "2.2.5",
    });
    const route = new UserPluginRouteService(manager);
    await manager.initialize();

    const plugin = manager.getPlugin("rcodex.botgroup-cloner");
    assert.ok(plugin, "应物化外部插件 rcodex.botgroup-cloner");
    assert.equal(plugin?.schemaVersion, 2);
    assert.equal(plugin?.enabled, false, "含 botgroup:write 的插件默认必须处于禁用态");
    assert.deepEqual(plugin?.capabilities.declaredCapabilities, ["botgroup:read", "botgroup:write", "ui:notify"]);
    assert.equal(plugin?.capabilities.panels[0]?.id, "cloner");
    assert.equal(plugin?.capabilities.panels[0]?.placement, "sidebar.nav");
    assert.match(plugin?.capabilities.panels[0]?.logoDataUri ?? "", /^data:image\/svg\+xml;base64,/);
    assert.equal(plugin?.capabilities.commands[0]?.handler, "panel:cloner");

    // 校验图标体积 <= 4 KiB
    const iconStat = await fs.stat(path.join(repoPluginsDir, "rcodex.botgroup-cloner", "icon.svg"));
    assert.ok(iconStat.size <= 4 * 1024);

    // 启用并获取沙箱 Bundle，校验 CSP、Host Bridge 注入、内联 CSS/JS 与 304 ETag
    await manager.enablePlugin("rcodex.botgroup-cloner", { confirmPermissions: true });
    const bundleRes = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.botgroup-cloner/panels/cloner/bundle",
    });
    assert.equal(bundleRes?.statusCode, 200);
    const html = String(bundleRes?.rawBody?.data);
    assert.match(html, /Content-Security-Policy/);
    assert.match(html, /data-rcodex-bridge="v1"/);
    assert.match(html, /botgroups\.exportTemplate/);
    assert.match(html, /botgroups\.importTemplate/);
    assert.match(html, /ui\.copyText/);
    assert.match(html, /ui\.downloadFile/);
    assert.match(html, /\.member-card/);
    assert.match(html, /rcodex\.botgroup-template/);
    assert.doesNotMatch(html, /https?:\/\//i, "沙箱插件不得包含外部网络引用");

    const etag = bundleRes?.rawBody?.headers?.ETag;
    assert.ok(etag);
    const notMod = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.botgroup-cloner/panels/cloner/bundle",
      ifNoneMatch: etag,
    });
    assert.equal(notMod?.statusCode, 304);

    // 脚本静态安全与双语检查：无 innerHTML，语法合法，英文词表无残留中文
    const panelJs = await fs.readFile(
      path.join(repoPluginsDir, "rcodex.botgroup-cloner", "panel", "panel.js"),
      "utf8",
    );
    assert.doesNotMatch(panelJs, /\.innerHTML\b/, "插件脚本不得使用 innerHTML 以防 XSS");
    assert.doesNotThrow(() => new Function(panelJs), "panel.js 必须通过语法解析");
    assert.match(panelJs, /function patchMemberCardsFromPreview\(/, "预检刷新必须走按节点原地增量更新");
    const enMatch = panelJs.match(/\ben:\s*\{([\s\S]*?)\n\s*\},\n\s*\};/);
    assert.ok(enMatch, "panel.js 必须包含英文词表 I18N.en");
    assert.doesNotMatch(enMatch[1]!, /[\u4e00-\u9fff]/, "英文词表不得残留中文字符");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
