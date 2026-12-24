import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { GatewayConfig } from "./config.js";
import type { RemoteSession } from "./session.js";
import {
  buildRuntimeModelCatalog,
  buildRuntimeModelCatalogFromProviders,
  discoverCodexProviderModels,
  parseCodexDebugModels,
} from "./runtime-models.js";

function config(input: Partial<GatewayConfig> = {}): GatewayConfig {
  return {
    host: "0.0.0.0",
    port: 8787,
    gatewayName: "test-gateway",
    gatewayVersion: "1.0.0",
    dataDir: "data",
    updateManifestFilePath: "../../deploy/version/version.json",
    appReleaseDirectory: "../../apps/mobile/build/app/outputs/flutter-apk",
    allowedFilesystemRoots: ["/data"],
    codexCommand: "codex",
    codexDefaultArgs: [],
    codexAvailableModels: ["gpt-5.5", "gpt-5.4-mini"],
    codexConfigPath: "/tmp/codex-config.toml",
    codexAppServerPort: 8899,
    codexAppServerStartupTimeoutMs: 60_000,
    enableClaudeCode: false,
    claudeCommand: "claude",
    claudeHomePath: "/tmp/claude",
    claudeDefaultModel: "",
    claudeAvailableModels: [],
    claudePermissionMode: "default",
    claudeAutoApprove: false,
    authUsername: "user",
    authPassword: "pass",
    authToken: "token",
    updateManifestUrl: "",
    ...input,
  };
}

function withCodexConfig(
  content: string,
  run: (configPath: string) => Promise<void> | void,
  authContent?: string,
): Promise<void> | void {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-models-"));
  const file = path.join(dir, "config.toml");
  writeFileSync(file, content);
  if (authContent) {
    writeFileSync(path.join(dir, "auth.json"), authContent);
  }

  const result = run(file);
  if (result && typeof result.then === "function") {
    return result.finally(() => rmSync(dir, { recursive: true, force: true }));
  }

  rmSync(dir, { recursive: true, force: true });
}

function session(
  input: Partial<RemoteSession> & { id: string },
): RemoteSession {
  return {
    id: input.id,
    provider: input.provider,
    title: "测试会话",
    workspacePath: "/data/project",
    status: "completed",
    command: "codex",
    args: [],
    prompt: "test",
    modelLabel: input.modelLabel,
    modelOverride: input.modelOverride,
    createdAt: "2026-05-26T00:00:00.000Z",
    lastUpdatedAt: "2026-05-26T00:00:00.000Z",
  };
}

test("buildRuntimeModelCatalog 使用配置模型且不加入历史模型", () => {
  const catalog = buildRuntimeModelCatalog(config(), [
    session({ id: "s1", modelLabel: "gpt-5.1" }),
    session({ id: "s2", modelOverride: "gpt-5.2" }),
  ]);

  assert.deepEqual(
    catalog.providers[0]?.models.map((item) => item.id),
    ["gpt-5.5", "gpt-5.4-mini"],
  );
  assert.deepEqual(
    catalog.providers[0]?.models[0]?.supportedReasoningEfforts,
    ["low", "medium", "high", "xhigh"],
  );
  assert.deepEqual(
    catalog.providers[0]?.models[0]?.supportedServiceTiers,
    ["fast"],
  );
  assert.deepEqual(catalog.providers[0]?.models[1]?.supportedServiceTiers, []);
});

test("buildRuntimeModelCatalog 合并配置模型和 Codex 发现模型并去重", () => {
  const catalog = buildRuntimeModelCatalog(
    config({ codexAvailableModels: ["qwen3-coder", "gpt-5.5"] }),
    [session({ id: "s1", modelOverride: "gpt-5.2" })],
    {
      codexDiscoveredModels: [
        { id: "gpt-5.5", label: "GPT-5.5", source: "codex" },
        { id: "gpt-5.4-mini", label: "GPT-5.4 Mini", source: "codex" },
        { id: "gpt-5.3-codex", label: "GPT-5.3 Codex", source: "codex" },
        { id: "gpt-5.2", label: "GPT-5.2", source: "codex" },
      ],
    },
  );

  assert.deepEqual(
    catalog.providers[0]?.models.map((item) => item.id),
    ["qwen3-coder", "gpt-5.5", "gpt-5.4-mini"],
  );
});

test("buildRuntimeModelCatalog 使用已保存 provider 模型覆盖内置 Codex 候选", () => {
  const catalog = buildRuntimeModelCatalog(config(), [], {
    codexConfiguredModels: ["glm-5.2"],
    codexConfiguredModelOptions: [
      {
        id: "glm-5.2",
        label: "GLM 5.2",
        source: "config",
        supportedReasoningEfforts: ["low", "high"],
        supportedServiceTiers: [],
      },
    ],
  });

  assert.deepEqual(catalog.providers[0]?.models, [
    {
      id: "glm-5.2",
      label: "GLM 5.2",
      source: "config",
      supportedReasoningEfforts: ["low", "medium", "high"],
      supportedServiceTiers: [],
      reasoning: { status: "supported", source: "model-fallback",
        efforts: ["low", "medium", "high"].map((id) => ({ id, label: id })) },
    },
  ]);
});

test("buildRuntimeModelCatalog 未收录型号使用三档而不继承上游禁用声明", () => {
  const catalog = buildRuntimeModelCatalog(config(), [], {
    codexConfiguredModels: ["grok-4.5"],
    codexConfiguredModelOptions: [
      {
        id: "grok-4.5",
        label: "grok-4.5",
        source: "config",
        supportedReasoningEfforts: [],
        supportedServiceTiers: [],
      },
    ],
  });

  assert.deepEqual(catalog.providers[0]?.models, [
    {
      id: "grok-4.5",
      label: "grok-4.5",
      source: "config",
      supportedReasoningEfforts: ["low", "medium", "high"],
      supportedServiceTiers: [],
      reasoning: { status: "supported", source: "model-fallback",
        efforts: ["low", "medium", "high"].map((id) => ({ id, label: id })) },
    },
  ]);
});

test("parseCodexDebugModels 只保留 Codex 可见模型", () => {
  const models = parseCodexDebugModels(
    JSON.stringify({
      models: [
        { slug: "gpt-5.5", display_name: "GPT-5.5", visibility: "list" },
        {
          slug: "internal-only",
          display_name: "Internal",
          visibility: "hidden",
        },
        {
          slug: "gpt-5.4",
          display_name: "",
          visibility: "list",
          supported_reasoning_levels: [
            { effort: "low", description: "Low" },
            { effort: "high", description: "High" },
          ],
          service_tiers: [{ id: "priority" }],
        },
      ],
    }),
  );

  assert.deepEqual(models, [
    {
      id: "gpt-5.5",
      label: "GPT-5.5",
      source: "codex",
      supportedReasoningEfforts: [],
      supportedServiceTiers: [],
    },
    {
      id: "gpt-5.4",
      label: "gpt-5.4",
      source: "codex",
      supportedReasoningEfforts: ["low", "high"],
      supportedServiceTiers: ["fast"],
    },
  ]);
});

test("discoverCodexProviderModels 读取 Codex 当前 provider 的 v1/models", async () => {
  await withCodexConfig(
    `
model_provider = "openclaw"

[model_providers.openclaw]
base_url = "https://example.test/v1"
env_key = "OPENCLAW_API_KEY"
`,
    async (configPath) => {
      const models = await discoverCodexProviderModels(
        config({ codexConfigPath: configPath }),
        {
          env: { OPENCLAW_API_KEY: "test-key" },
          fetch: async (input, init) => {
            assert.equal(String(input), "https://example.test/v1/models");
            assert.equal(
              (init?.headers as Record<string, string> | undefined)
                ?.Authorization,
              "Bearer test-key",
            );
            return new Response(
              JSON.stringify({
                data: [
                  { id: "qwen3-coder" },
                  { id: "qwen3-coder" },
                  { id: "deepseek-coder" },
                ],
              }),
            );
          },
        },
      );

      assert.deepEqual(models, [
        {
          id: "qwen3-coder",
          label: "qwen3-coder",
          source: "codex",
          supportedServiceTiers: [],
        },
        {
          id: "deepseek-coder",
          label: "deepseek-coder",
          source: "codex",
          supportedServiceTiers: [],
        },
      ]);
    },
  );
});

test("discoverCodexProviderModels 没有 env_key 时按 requires_openai_auth 使用 OPENAI_API_KEY", async () => {
  await withCodexConfig(
    `
model_provider = "openclaw"

[model_providers.openclaw]
base_url = "https://example.test/v1"
requires_openai_auth = true
`,
    async (configPath) => {
      const models = await discoverCodexProviderModels(
        config({ codexConfigPath: configPath }),
        {
          env: {},
          fetch: async (_input, init) => {
            assert.equal(
              (init?.headers as Record<string, string> | undefined)
                ?.Authorization,
              "Bearer openai-key",
            );
            return new Response(
              JSON.stringify({ data: [{ id: "gpt-compatible" }] }),
            );
          },
        },
      );

      assert.deepEqual(
        models.map((item) => item.id),
        ["gpt-compatible"],
      );
    },
    JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: "openai-key" }),
  );
});

test("discoverCodexProviderModels 配置不完整时返回空列表", async () => {
  await withCodexConfig(
    `
model_provider = "missing"

[model_providers.openclaw]
base_url = "https://example.test/v1"
env_key = "OPENCLAW_API_KEY"
`,
    async (configPath) => {
      const models = await discoverCodexProviderModels(
        config({ codexConfigPath: configPath }),
        {
          env: { OPENCLAW_API_KEY: "test-key" },
          fetch: async () => {
            throw new Error("不应请求 provider");
          },
        },
      );

      assert.deepEqual(models, []);
    },
  );
});

test("buildRuntimeModelCatalog 在启用 Claude Code 时返回对应 provider", () => {
  const catalog = buildRuntimeModelCatalog(
    config({
      enableClaudeCode: true,
      claudeAvailableModels: ["claude-sonnet-4-6"],
      claudeDefaultModel: "claude-opus-4-6",
    }),
    [
      session({
        id: "s1",
        provider: "claude-code",
        modelLabel: "claude-sonnet-4-6",
      }),
    ],
  );

  assert.equal(catalog.providers[1]?.provider, "claude-code");
  assert.equal(catalog.providers[1]?.defaultModel, "claude-opus-4-6");
  assert.equal(
    catalog.providers[1]?.defaultModelSource,
    "provider-default",
  );
  assert.deepEqual(
    catalog.providers[1]?.models.map((item) => item.id),
    ["claude-sonnet-4-6", "claude-opus-4-6"],
  );
});

test("buildRuntimeModelCatalog 使用 App 保存的 Claude Code 模型", () => {
  const catalog = buildRuntimeModelCatalog(
    config({
      enableClaudeCode: true,
      claudeAvailableModels: ["claude-old"],
      claudeDefaultModel: "claude-default",
    }),
    [],
    {
      claudeConfiguredModels: ["claude-sonnet-app", "claude-opus-app"],
      claudeEnabled: true,
    },
  );

  assert.equal(catalog.providers[1]?.provider, "claude-code");
  assert.deepEqual(
    catalog.providers[1]?.models.map((item) => item.id),
    ["claude-sonnet-app", "claude-opus-app"],
  );
});

test("buildRuntimeModelCatalog 可通过 App 配置关闭 Claude Code provider", () => {
  const catalog = buildRuntimeModelCatalog(
    config({
      enableClaudeCode: true,
      claudeAvailableModels: ["claude-sonnet-4-6"],
    }),
    [],
    {
      claudeEnabled: false,
    },
  );

  assert.deepEqual(
    catalog.providers.map((provider) => provider.provider),
    ["codex"],
  );
});

test("buildRuntimeModelCatalogFromProviders 按具体 Provider 配置隔离目录", () => {
  const catalog = buildRuntimeModelCatalogFromProviders(
    [
      {
        id: "provider-a",
        type: "openai-compatible",
        providerName: "openrouter_a",
        displayName: "OpenRouter A",
        enabled: true,
        baseUrl: "https://a.example.com/v1",
        models: ["gpt-5.6", "model-a"],
        defaultModel: "gpt-5.6",
        modelsSource: "manual",
        updatedAt: "2026-09-08T00:00:00.000Z",
        order: 0,
      },
      {
        id: "provider-b",
        type: "openai-compatible",
        providerName: "openrouter_b",
        displayName: "OpenRouter B",
        enabled: true,
        baseUrl: "https://b.example.com/v1",
        models: ["gpt-5.6", "model-b"],
        defaultModel: "gpt-5.6",
        modelsSource: "manual",
        updatedAt: "2026-09-08T00:00:00.000Z",
        order: 1,
      },
      {
        id: "provider-disabled",
        type: "pi-agent",
        displayName: "PI Disabled",
        enabled: false,
        modelProvider: "openai",
        defaultModel: "pi-model",
        thinkingLevel: "medium",
        trustMode: "default",
        models: ["pi-model"],
        modelsSource: "manual",
        updatedAt: "2026-09-08T00:00:00.000Z",
        order: 2,
      },
    ],
    config(),
    {
      codexConfiguredModelOptions: [
        {
          id: "gpt-5.6",
          label: "GPT-5.6",
          source: "config",
          supportedReasoningEfforts: ["low", "high"],
          supportedServiceTiers: ["fast"],
        },
      ],
    },
  );

  assert.deepEqual(
    catalog.providers.map((provider) => ({
      provider: provider.provider,
      providerConfigId: provider.providerConfigId,
      providerType: provider.providerType,
      label: provider.label,
      enabled: provider.enabled,
      models: provider.models.map((model) => model.id),
      defaultModel: provider.defaultModel,
      defaultModelSource: provider.defaultModelSource,
      permissionModes: provider.capabilities.runtimeConfig.permissionModes,
      canContinue: provider.capabilities.actions.continue,
    })),
    [
      {
        provider: "codex",
        providerConfigId: "provider-a",
        providerType: "openai-compatible",
        label: "OpenRouter A",
        enabled: true,
        models: ["gpt-5.6", "model-a"],
        defaultModel: "gpt-5.6",
        defaultModelSource: "provider-default",
        permissionModes: ["ask", "auto", "full"],
        canContinue: true,
      },
      {
        provider: "codex",
        providerConfigId: "provider-b",
        providerType: "openai-compatible",
        label: "OpenRouter B",
        enabled: true,
        models: ["gpt-5.6", "model-b"],
        defaultModel: "gpt-5.6",
        defaultModelSource: "provider-default",
        permissionModes: ["ask", "auto", "full"],
        canContinue: true,
      },
      {
        provider: "pi-agent",
        providerConfigId: "provider-disabled",
        providerType: "pi-agent",
        label: "PI Disabled",
        enabled: false,
        models: ["pi-model"],
        defaultModel: "pi-model",
        defaultModelSource: "provider-default",
        permissionModes: [],
        canContinue: true,
      },
    ],
  );
  assert.deepEqual(catalog.providers[0]?.models[0], {
    id: "gpt-5.6",
    label: "GPT-5.6",
    source: "config",
    supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
    supportedServiceTiers: [],
    reasoning: {
      status: "supported", source: "model-policy", defaultEffort: "medium",
      efforts: ["low", "medium", "high", "xhigh", "max"].map((id) => ({ id, label: id })),
    },
  });
  assert.deepEqual(catalog.providers[1]?.models[0], {
    id: "gpt-5.6",
    label: "GPT-5.6",
    source: "config",
    supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
    supportedServiceTiers: [],
    reasoning: {
      status: "supported", source: "model-policy", defaultEffort: "medium",
      efforts: ["low", "medium", "high", "xhigh", "max"].map((id) => ({ id, label: id })),
    },
  });
});

test("统一模型目录明确标识未设置，不从名单或运行时猜默认", () => {
  const catalog = buildRuntimeModelCatalogFromProviders(
    [
      {
        id: "codex-empty",
        type: "openai-compatible",
        providerName: "codex_empty",
        displayName: "Codex Empty",
        baseUrl: "https://empty.example.com/v1",
        models: [],
        modelsSource: "manual",
        updatedAt: "2026-09-14T00:00:00.000Z",
        order: 0,
      },
      {
        id: "dsh-runtime-default",
        type: "deepseek-harness",
        displayName: "DSH Runtime Default",
        enabled: true,
        command: "dsh",
        defaultModel: "",
        models: ["deepseek-model"],
        modelsSource: "manual",
        updatedAt: "2026-09-14T00:00:00.000Z",
        order: 1,
      },
    ],
    config(),
  );
  assert.equal(catalog.providers.find((provider) => provider.provider === "deepseek-harness")
    ?.capabilities.runtimeConfig.reasoningEffort, false);

  assert.deepEqual(
    catalog.providers.map((provider) => ({
      defaultModel: provider.defaultModel,
      defaultModelSource: provider.defaultModelSource,
    })),
    [
      { defaultModel: undefined, defaultModelSource: "unconfigured" },
      { defaultModel: undefined, defaultModelSource: "unconfigured" },
    ],
  );
});

test("antigravity 目录按常用 models 裁剪并保留 label/reasoning，空列表回退全部 ACP 模型", () => {
  const acpDiscovered = [
    {
      id: "gemini-2.5-pro",
      label: "Gemini 2.5 Pro",
      source: "config" as const,
      supportedReasoningEfforts: ["low", "high"],
      reasoning: {
        status: "supported" as const,
        source: "antigravity-acp" as const,
        efforts: [
          { id: "low", label: "Low" },
          { id: "high", label: "High" },
        ],
      },
    },
    {
      id: "gemini-2.5-flash",
      label: "Gemini 2.5 Flash",
      source: "config" as const,
      supportedReasoningEfforts: [],
      reasoning: {
        status: "unsupported" as const,
        source: "antigravity-acp" as const,
        efforts: [],
      },
    },
    {
      id: "claude-sonnet-4-5",
      label: "Claude Sonnet 4.5",
      source: "config" as const,
      supportedReasoningEfforts: ["medium"],
      reasoning: {
        status: "supported" as const,
        source: "antigravity-acp" as const,
        efforts: [{ id: "medium", label: "Medium" }],
      },
    },
  ];

  // 非空 models 裁剪为配置子集 + 默认模型，并保留友好 label 与 antigravity-acp reasoning
  const trimmedCatalog = buildRuntimeModelCatalogFromProviders(
    [
      {
        id: "agy-1",
        type: "antigravity",
        displayName: "Antigravity CLI",
        enabled: true,
        models: ["claude-sonnet-4-5", "gemini-2.5-pro"],
        defaultModel: "gemini-2.5-pro",
        modelsSource: "remote",
        updatedAt: "2026-12-14T00:00:00.000Z",
        order: 0,
      },
    ],
    config(),
    { providerModelOptions: new Map([["agy-1", acpDiscovered]]) },
  );
  const trimmedAgy = trimmedCatalog.providers.find((p) => p.providerConfigId === "agy-1")!;
  assert.equal(trimmedAgy.defaultModel, "gemini-2.5-pro");
  assert.equal(trimmedAgy.defaultModelSource, "provider-default");
  assert.deepEqual(
    trimmedAgy.models.map((m) => ({ id: m.id, label: m.label, efforts: m.supportedReasoningEfforts })),
    [
      { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5", efforts: ["medium"] },
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", efforts: ["low", "high"] },
    ],
  );

  // 空 models + 空 defaultModel（老配置兼容）：展示全部已发现/缓存 ACP 模型，defaultModelSource 为 runtime-default
  const fallbackCatalog = buildRuntimeModelCatalogFromProviders(
    [
      {
        id: "agy-legacy",
        type: "antigravity",
        displayName: "Antigravity CLI",
        enabled: true,
        models: [],
        defaultModel: "",
        modelsSource: "manual",
        updatedAt: "2026-12-14T00:00:00.000Z",
        order: 0,
      },
    ],
    config(),
    { providerModelOptions: new Map([["agy-legacy", acpDiscovered]]) },
  );
  const fallbackAgy = fallbackCatalog.providers.find((p) => p.providerConfigId === "agy-legacy")!;
  assert.equal(fallbackAgy.defaultModel, undefined);
  assert.equal(fallbackAgy.defaultModelSource, "runtime-default");
  assert.deepEqual(
    fallbackAgy.models.map((m) => m.id),
    ["gemini-2.5-pro", "gemini-2.5-flash", "claude-sonnet-4-5"],
  );
});
