import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { modelOptionsFromMetadata } from "./provider-model-discovery-adapters.js";
import type { GatewayConfig } from "./config.js";
import { buildCodexModelCatalog } from "./codex-model-catalog.js";
import {
  CodexProviderConfigService,
  testCodexProviderConfig,
} from "./codex-provider-config-service.js";
import { codexProviderApiKeyEnvName } from "./codex-provider-config.js";
import { GatewayPersistence } from "./persistence.js";

const TEST_BUNDLED_MODEL_CATALOG = {
  models: [
    {
      slug: "gpt-5.5",
      display_name: "GPT-5.5",
      supported_reasoning_levels: [{ effort: "high", description: "High" }],
    },
  ],
};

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

test("testCodexProviderConfig fetches only models endpoint", async () => {
  const requestedUrls: string[] = [];
  const result = await testCodexProviderConfig(
    {
      providerName: "rcodex_app",
      baseUrl: "https://example.com/v1",
      apiKey: "secret",
    },
    {
      fetch: async (url, init) => {
        requestedUrls.push(String(url));
        assert.equal(
          (init?.headers as Record<string, string>).Authorization,
          "Bearer secret",
        );
        return new Response(JSON.stringify({ data: [{ id: "glm-5.2" }] }), {
          status: 200,
        });
      },
    },
  );

  assert.deepEqual(requestedUrls, ["https://example.com/v1/models"]);
  assert.deepEqual(result, { ok: true, models: ["glm-5.2"] });
});

test("CodexProviderConfigService saves config, toml and private api key", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const configPath = path.join(dir, "codex", "config.toml");
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: configPath }),
      persistence,
      { loadBundledModelCatalog: async () => TEST_BUNDLED_MODEL_CATALOG },
    );

    const summary = await service.save({
      providerName: "GLM Provider",
      baseUrl: "https://example.com/v1",
      apiKey: "secret",
      models: ["glm-5.2"],
      modelsSource: "manual",
    });

    assert.equal(summary.hasApiKey, true);
    assert.deepEqual(summary.models, ["glm-5.2"]);
    assert.deepEqual(service.getProviderApiKeyEnv(), {});

    const toml = readFileSync(configPath, "utf8");
    assert.match(toml, /model_provider = "glm_provider"/);
    assert.match(toml, /requires_openai_auth = true/);
    assert.match(toml, /\[tools\.update_plan\]\nenabled = true/);
    assert.doesNotMatch(toml, /^\s*env_key\s*=/m);
    assert.doesNotMatch(toml, /secret/);

    const auth = JSON.parse(
      readFileSync(path.join(dir, "codex", "auth.json"), "utf8"),
    );
    assert.equal(auth.OPENAI_API_KEY, "secret");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService 将统一 Provider 同步到运行时和旧配置", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-unified-"));
  try {
    const configPath = path.join(dir, "codex", "config.toml");
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: configPath }),
      persistence,
    );

    const summary = await service.syncFromUnifiedProvider({
      id: "provider-1",
      type: "openai-compatible",
      providerName: "unified_provider",
      displayName: "Unified Provider",
      baseUrl: "https://unified.example.com/v1",
      apiKey: "unified-secret",
      models: [],
      modelsSource: "manual",
      updatedAt: "2026-09-07T00:00:00.000Z",
      order: 0,
      enabled: true,
    });

    assert.equal(summary.providerName, "unified_provider");
    assert.equal(service.getStoredConfig()?.apiKey, "unified-secret");
    const firstToml = readFileSync(configPath, "utf8");
    assert.match(firstToml, /unified_provider/);
    assert.match(firstToml, /\[tools\.update_plan\]\nenabled = true/);
    assert.equal(
      JSON.parse(readFileSync(path.join(dir, "codex", "auth.json"), "utf8"))
        .OPENAI_API_KEY,
      "unified-secret",
    );

    await service.syncFromUnifiedProvider({
      id: "provider-1",
      type: "openai-compatible",
      providerName: "unified_provider",
      displayName: "Unified Provider",
      baseUrl: "https://unified.example.com/v1",
      models: [],
      modelsSource: "manual",
      updatedAt: "2026-09-07T00:01:00.000Z",
      order: 0,
      enabled: true,
    });
    assert.equal(
      JSON.parse(readFileSync(path.join(dir, "codex", "auth.json"), "utf8"))
        .OPENAI_API_KEY,
      undefined,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService 同步多个 Provider 并隔离额外密钥环境变量", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-multi-"));
  try {
    const configPath = path.join(dir, "codex", "config.toml");
    mkdirSync(path.dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      '[model_providers.manual]\nname = "Manual"\nbase_url = "https://manual.example.com/v1"\n',
      { encoding: "utf8", flag: "w" },
    );
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: configPath }),
      persistence,
      {
        loadBundledModelCatalog: async () => ({
          models: [{
            slug: "gpt-5.5",
            display_name: "GPT-5.5",
            base_instructions: "template instructions",
            supported_reasoning_levels: [],
          }],
        }),
      },
    );
    const providers = [
      {
        id: "provider-a",
        type: "openai-compatible" as const,
        providerName: "provider_a",
        displayName: "Provider A",
        baseUrl: "https://provider-a.example.com/v1",
        apiKey: "provider-a-key",
        models: ["model-a"],
        modelsSource: "manual" as const,
        updatedAt: "2026-09-08T00:00:00.000Z",
        order: 0,
        enabled: true,
      },
      {
        id: "provider-b",
        type: "openai-compatible" as const,
        providerName: "provider_b",
        displayName: "Provider B",
        baseUrl: "https://provider-b.example.com/v1",
        apiKey: "provider-b-key",
        models: ["model-b"],
        modelsSource: "manual" as const,
        updatedAt: "2026-09-08T00:01:00.000Z",
        order: 1,
        enabled: true,
      },
      {
        id: "provider-disabled",
        type: "openai-compatible" as const,
        providerName: "provider_disabled",
        displayName: "Provider Disabled",
        baseUrl: "https://provider-disabled.example.com/v1",
        apiKey: "provider-disabled-key",
        models: ["model-disabled"],
        modelsSource: "manual" as const,
        updatedAt: "2026-09-08T00:02:00.000Z",
        order: 2,
        enabled: false,
      },
    ];

    await service.syncUnifiedProviders(providers);

    const secondEnvKey = codexProviderApiKeyEnvName("provider-b");
    assert.deepEqual(service.getProviderApiKeyEnv(), {
      [secondEnvKey]: "provider-b-key",
    });
    const toml = readFileSync(configPath, "utf8");
    assert.match(toml, /model_provider = "provider_a"/);
    assert.match(toml, /\[model_providers\.provider_a\]/);
    assert.match(toml, /\[model_providers\.provider_b\]/);
    assert.doesNotMatch(toml, /provider_disabled/);
    assert.match(toml, new RegExp(`env_key = "${secondEnvKey}"`));
    assert.match(toml, /\[model_providers\.manual\]/);
    assert.doesNotMatch(toml, /provider-a-key|provider-b-key/);
    assert.doesNotMatch(toml, /provider-disabled-key/);
    const auth = JSON.parse(
      readFileSync(path.join(dir, "codex", "auth.json"), "utf8"),
    );
    assert.equal(auth.OPENAI_API_KEY, "provider-a-key");
    assert.equal(service.getStoredConfig()?.providerName, "provider_a");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService writes GPT-5.6 model catalog metadata", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const configPath = path.join(dir, "codex", "config.toml");
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    let catalogLoads = 0;
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: configPath }),
      persistence,
      {
        loadBundledModelCatalog: async () => {
          catalogLoads += 1;
          return {
            models: [
              {
                slug: "gpt-5.5",
                display_name: "GPT-5.5",
                supported_reasoning_levels: [
                  { effort: "high", description: "High" },
                ],
                base_instructions: "template instructions",
                model_messages: null,
                instructions_variables: {},
                context_window: 272000,
                effective_context_window_percent: 95,
                use_responses_lite: true,
              },
            ],
          };
        },
      },
    );

    await service.save({
      providerName: "openclaw",
      baseUrl: "https://new.rcodex.org/v1",
      models: ["gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.6-sol"],
    });

    assert.equal(catalogLoads, 1);
    const catalogPath = path.join(dir, "codex", "rcodex-model-catalog.json");
    const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
    assert.deepEqual(
      catalog.models.map((model: { slug: string }) => model.slug),
      ["gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.6-sol"],
    );
    assert.equal(
      catalog.models.find(
        (model: { slug: string }) => model.slug === "gpt-5.6-sol",
      ).base_instructions,
      "template instructions",
    );
    assert.equal(
      catalog.models.find(
        (model: { slug: string }) => model.slug === "gpt-5.6-sol",
      ).use_responses_lite,
      false,
    );

    const toml = readFileSync(configPath, "utf8");
    assert.match(toml, /model_catalog_json = /);
    assert.match(toml, /rcodex-model-catalog\.json/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService writes third-party model catalog metadata", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const configPath = path.join(dir, "codex", "config.toml");
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: configPath }),
      persistence,
      {
        loadBundledModelCatalog: async () => ({
          models: [
            {
              slug: "gpt-5.5",
              display_name: "GPT-5.5",
              supported_reasoning_levels: [
                { effort: "high", description: "High" },
              ],
              base_instructions: "template instructions",
            },
          ],
        }),
      },
    );

    await service.save({
      providerName: "openclaw",
      baseUrl: "https://new.rcodex.org/v1",
      models: ["deepseek-v4-pro", "glm-5.2", "grok-4.5"],
    });

    const catalogPath = path.join(dir, "codex", "rcodex-model-catalog.json");
    const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
    assert.deepEqual(
      catalog.models.map((model: { slug: string }) => model.slug),
      ["deepseek-v4-pro", "glm-5.2", "grok-4.5"],
    );
    assert.deepEqual(await service.getConfiguredModelOptions(), [
      {
        id: "deepseek-v4-pro",
        label: "deepseek-v4-pro",
        source: "config",
        supportedReasoningEfforts: ["low", "medium", "high"],
        supportedServiceTiers: [],
      },
      {
        id: "glm-5.2",
        label: "glm-5.2",
        source: "config",
        supportedReasoningEfforts: ["low", "medium", "high"],
        supportedServiceTiers: [],
      },
      {
        id: "grok-4.5",
        label: "grok-4.5",
        source: "config",
        supportedReasoningEfforts: ["low", "medium", "high"],
        supportedServiceTiers: [],
      },
    ]);
    assert.equal(
      await service.supportsModelReasoningEffort("grok-4.5", "medium"),
      true,
    );
    assert.match(readFileSync(configPath, "utf8"), /model_catalog_json = /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService 读取 JSON 档位、复用模板缓存且不受上游覆盖", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-sol-reasoning-"));
  try {
    const configPath = path.join(dir, "codex", "config.toml");
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    persistence.saveCodexProviderConfig({
      providerName: "sol_provider",
      displayName: "Sol Provider",
      baseUrl: "https://example.com/v1",
      models: ["gpt-6.1-sol", "gpt-6.1-sol-preview"],
      modelsSource: "manual",
      updatedAt: "2026-09-30T00:00:00.000Z",
    });
    const efforts = ["low", "medium", "high", "xhigh", "max", "ultra"];
    let loads = 0;
    let builds = 0;
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: configPath }),
      persistence,
      {
        loadBundledModelCatalog: async () => {
          loads += 1;
          return {
            models: [{
              slug: "gpt-5.6-sol",
              default_reasoning_level: "low",
              supported_reasoning_levels: efforts.map((effort) => ({
                effort, description: effort,
              })),
              service_tiers: [{ id: "priority" }],
            }],
          };
        },
        buildModelCatalog: (bundled, models, options) => {
          builds += 1;
          return buildCodexModelCatalog(bundled, models, options);
        },
      },
    );

    await service.syncRuntimeConfig();
    await service.updateDiscoveredModels(modelOptionsFromMetadata([
      { id: "gpt-6.1-sol", supportedEffortLevels: efforts, defaultReasoningEffort: "low" },
      { id: "gpt-6.1-sol-preview" },
    ], "provider-api"));
    const options = await service.getConfiguredModelOptions();
    assert.deepEqual(options?.[0]?.supportedReasoningEfforts, efforts);
    assert.deepEqual(options?.[0]?.supportedServiceTiers, ["fast"]);
    assert.deepEqual(options?.[1]?.supportedReasoningEfforts, ["low", "medium", "high"]);
    assert.deepEqual(options?.[1]?.supportedServiceTiers, []);
    for (const effort of ["low", "medium", "high", "xhigh", "max", "ultra"] as const) {
      assert.equal(await service.supportsModelReasoningEffort("gpt-6.1-sol", effort), true);
      assert.equal(await service.supportsModelReasoningEffort("gpt-6.1-sol-preview", effort), ["low", "medium", "high"].includes(effort));
    }
    assert.equal(await service.supportsModelReasoningEffort("gpt-6.1-sol", "none"), false);
    assert.equal(await service.supportsModelReasoningEffort("gpt-6.1-sol", "minimal"), false);
    assert.equal(await service.supportsModelServiceTier("gpt-6.1-sol", "fast"), true);
    assert.equal(await service.supportsModelServiceTier("gpt-6.1-sol-preview", "fast"), false);

    const catalogPath = path.join(dir, "codex", "rcodex-model-catalog.json");
    const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
    assert.deepEqual(
      catalog.models[0].supported_reasoning_levels.map((level: { effort: string }) => level.effort),
      efforts,
    );
    assert.equal(catalog.models[0].default_reasoning_level, "low");
    assert.equal(catalog.models[0].use_responses_lite, false);
    assert.deepEqual(catalog.models[0].service_tiers, [
      { id: "priority", name: "Fast", description: "优先处理请求" },
    ]);
    assert.deepEqual(catalog.models[1].service_tiers, []);
    assert.match(readFileSync(configPath, "utf8"), /model_catalog_json = /);

    options?.[0]?.supportedReasoningEfforts?.pop();
    assert.deepEqual((await service.getConfiguredModelOptions())?.[0]?.supportedReasoningEfforts, efforts);
    const timestamp = new Date(1_000);
    utimesSync(catalogPath, timestamp, timestamp);
    await service.syncRuntimeConfig();
    assert.equal(statSync(catalogPath).mtimeMs, timestamp.getTime());
    assert.equal(loads, 1);
    assert.equal(builds, 2);
    await service.updateDiscoveredModels([
      ...modelOptionsFromMetadata([{ id: "gpt-6.1-sol", supportsEffort: false }], "api-one"),
      ...modelOptionsFromMetadata([{ id: "gpt-6.1-sol", supportedEffortLevels: ["high"] }], "api-two"),
    ]);
    assert.deepEqual((await service.getConfiguredModelOptions())?.[0]?.supportedReasoningEfforts, efforts);
    await service.updateDiscoveredModels([]);
    const clearedCatalog = JSON.parse(readFileSync(catalogPath, "utf8"));
    assert.deepEqual(clearedCatalog.models[0].supported_reasoning_levels.map((item: { effort: string }) => item.effort), efforts);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService syncs stored catalog metadata on startup", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const configPath = path.join(dir, "codex", "config.toml");
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    persistence.saveCodexProviderConfig({
      providerName: "rcodex_app",
      displayName: "rCodex App Provider",
      baseUrl: "https://example.com/v1",
      models: ["gpt-5.6-sol", "gpt-5.6-terra"],
      modelsSource: "manual",
      updatedAt: "2026-07-13T00:00:00.000Z",
    });
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: configPath }),
      persistence,
      {
        loadBundledModelCatalog: async () => ({
          models: [
            {
              slug: "gpt-5.6-sol",
              display_name: "GPT-5.6 Sol",
              supported_reasoning_levels: [
                { effort: "low", description: "Low" },
                { effort: "max", description: "Max" },
                { effort: "ultra", description: "Ultra" },
              ],
              service_tiers: [{ id: "priority" }],
            },
            {
              slug: "gpt-5.6-terra",
              display_name: "GPT-5.6 Terra",
              supported_reasoning_levels: [
                { effort: "low", description: "Low" },
                { effort: "max", description: "Unexpected Max" },
              ],
              service_tiers: [{ id: "priority" }],
            },
          ],
        }),
      },
    );

    await service.syncRuntimeConfig();
    const options = await service.getConfiguredModelOptions();
    const catalog = JSON.parse(
      readFileSync(
        path.join(dir, "codex", "rcodex-model-catalog.json"),
        "utf8",
      ),
    );

    assert.deepEqual(options, [
      {
        id: "gpt-5.6-sol",
        label: "GPT-5.6 Sol",
        source: "config",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
        supportedServiceTiers: ["fast"],
      },
      {
        id: "gpt-5.6-terra",
        label: "GPT-5.6 Terra",
        source: "config",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
        supportedServiceTiers: ["fast"],
      },
    ]);
    assert.equal(
      await service.supportsModelServiceTier("gpt-5.6-sol", "fast"),
      true,
    );
    assert.equal(
      await service.supportsModelServiceTier("third-party-model", "fast"),
      false,
    );
    assert.deepEqual(
      catalog.models.find(
        (model: { slug: string }) => model.slug === "gpt-5.6-terra",
      ).supported_reasoning_levels,
      ["low", "medium", "high", "xhigh", "max", "ultra"].map((effort) => ({ effort, description: effort })),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService removes its model catalog key after models are cleared", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const configPath = path.join(dir, "codex", "config.toml");
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: configPath }),
      persistence,
      {
        loadBundledModelCatalog: async () => ({
          models: [
            {
              slug: "gpt-5.5",
              display_name: "GPT-5.5",
              base_instructions: "template instructions",
            },
          ],
        }),
      },
    );

    await service.save({
      providerName: "openclaw",
      baseUrl: "https://new.rcodex.org/v1",
      models: ["gpt-5.6-sol"],
    });
    assert.match(readFileSync(configPath, "utf8"), /model_catalog_json = /);

    await service.save({
      providerName: "openclaw",
      baseUrl: "https://new.rcodex.org/v1",
      models: [],
    });
    assert.doesNotMatch(readFileSync(configPath, "utf8"), /model_catalog_json = /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService enables update_plan for built-in Codex login", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const dataDir = path.join(dir, "data");
    const persistence = new GatewayPersistence(dataDir);
    const service = new CodexProviderConfigService(
      config({
        codexConfigPath: path.join(dir, "missing-config.toml"),
        codexAvailableModels: ["gpt-5.5", "gpt-5.4-mini"],
      }),
      persistence,
    );

    assert.deepEqual(service.getSummary(), {
      providerName: "rcodex_app",
      displayName: "rCodex App Provider",
      baseUrl: "",
      hasApiKey: false,
      models: ["gpt-5.5", "gpt-5.4-mini"],
      modelsSource: "manual",
      updatedAt: service.getSummary()?.updatedAt,
    });

    const refreshed = await service.refreshModels();
    assert.equal(refreshed?.baseUrl, "");
    assert.deepEqual(refreshed?.models, ["gpt-5.5", "gpt-5.4-mini"]);
    await service.syncRuntimeConfig();
    const configPath = path.join(dir, "missing-config.toml");
    assert.equal(existsSync(configPath), true);
    assert.match(
      readFileSync(configPath, "utf8"),
      /\[tools\.update_plan\]\nenabled = true/,
    );
    assert.equal(
      JSON.parse(readFileSync(path.join(dataDir, "codex-provider-config.json"), "utf8")).providerName,
      "rcodex_app",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService corrects disabled update_plan once on startup", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const configPath = path.join(dir, "codex", "config.toml");
    mkdirSync(path.dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      `model = "gpt-5.6-sol"

[tools.update_plan]
enabled = false
future_option = "keep"

[projects."/data"]
trust_level = "trusted"
`,
      "utf8",
    );
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: configPath }),
      persistence,
    );

    await service.syncRuntimeConfig();
    const firstToml = readFileSync(configPath, "utf8");
    assert.match(firstToml, /\[tools\.update_plan\]\nenabled = true/);
    assert.doesNotMatch(firstToml, /^enabled = false$/m);
    assert.match(firstToml, /future_option = "keep"/);
    assert.match(firstToml, /\[projects\."\/data"\]/);

    const unchangedTimestamp = new Date("2026-09-01T00:00:00.000Z");
    utimesSync(configPath, unchangedTimestamp, unchangedTimestamp);
    await service.syncRuntimeConfig();
    assert.equal(readFileSync(configPath, "utf8"), firstToml);
    assert.equal(statSync(configPath).mtimeMs, unchangedTimestamp.getTime());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService keeps existing initialized config", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    persistence.saveCodexProviderConfig({
      providerName: "openclaw",
      displayName: "openclaw",
      baseUrl: "https://new.rcodex.org/v1",
      models: ["gpt-5.5"],
      modelsSource: "manual",
      updatedAt: "2026-06-28T00:00:00.000Z",
    });

    const service = new CodexProviderConfigService(
      config({ codexConfigPath: path.join(dir, "config.toml") }),
      persistence,
    );

    assert.equal(service.getSummary()?.providerName, "openclaw");
    assert.equal(service.getSummary()?.baseUrl, "https://new.rcodex.org/v1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService preserves existing api key when draft omits it", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: path.join(dir, "config.toml") }),
      persistence,
      { loadBundledModelCatalog: async () => TEST_BUNDLED_MODEL_CATALOG },
    );

    await service.save({
      providerName: "rcodex_app",
      baseUrl: "https://example.com/v1",
      apiKey: "secret",
      models: ["old-model"],
    });
    await service.save({
      providerName: "rcodex_app",
      baseUrl: "https://example.com/v1",
      models: ["new-model"],
    });

    assert.deepEqual(service.getProviderApiKeyEnv(), {});
    assert.deepEqual(service.getConfiguredModels(), ["new-model"]);
    const auth = JSON.parse(readFileSync(path.join(dir, "auth.json"), "utf8"));
    assert.equal(auth.OPENAI_API_KEY, "secret");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService clears api key from codex auth json", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const authPath = path.join(dir, "auth.json");
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: path.join(dir, "config.toml") }),
      persistence,
      { loadBundledModelCatalog: async () => TEST_BUNDLED_MODEL_CATALOG },
    );

    await service.save({
      providerName: "rcodex_app",
      baseUrl: "https://example.com/v1",
      apiKey: "secret",
      models: ["manual-model"],
    });
    writeFileSync(
      authPath,
      `${JSON.stringify({ OPENAI_API_KEY: "secret", tokens: { id: "keep" } }, null, 2)}\n`,
      "utf8",
    );

    const summary = await service.save({
      providerName: "rcodex_app",
      baseUrl: "https://example.com/v1",
      clearApiKey: true,
      models: ["manual-model"],
    });

    assert.equal(summary.hasApiKey, false);
    assert.deepEqual(service.getProviderApiKeyEnv(), {});

    const toml = readFileSync(path.join(dir, "config.toml"), "utf8");
    assert.doesNotMatch(toml, /^\s*requires_openai_auth\s*=/m);

    const auth = JSON.parse(readFileSync(authPath, "utf8"));
    assert.equal(auth.OPENAI_API_KEY, undefined);
    assert.deepEqual(auth.tokens, { id: "keep" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService refreshModels updates models only on success", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: path.join(dir, "config.toml") }),
      persistence,
      {
        loadBundledModelCatalog: async () => TEST_BUNDLED_MODEL_CATALOG,
        fetch: async () =>
          new Response(JSON.stringify({ data: [{ id: "remote-model" }] }), {
            status: 200,
          }),
      },
    );

    await service.save({
      providerName: "rcodex_app",
      baseUrl: "https://example.com/v1",
      apiKey: "secret",
      models: ["manual-model"],
    });

    const refreshed = await service.refreshModels();
    assert.deepEqual(refreshed?.models, ["remote-model"]);
    assert.equal(refreshed?.modelsSource, "remote");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService merges concurrent model refreshes", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    let fetchCalls = 0;
    let releaseFetch: (() => void) | undefined;
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: path.join(dir, "config.toml") }),
      persistence,
      {
        loadBundledModelCatalog: async () => TEST_BUNDLED_MODEL_CATALOG,
        fetch: async () => {
          fetchCalls += 1;
          await fetchGate;
          return new Response(
            JSON.stringify({ data: [{ id: "remote-model" }] }),
            { status: 200 },
          );
        },
      },
    );

    await service.save({
      providerName: "rcodex_app",
      baseUrl: "https://example.com/v1",
      apiKey: "secret",
      models: ["manual-model"],
    });

    const firstRefresh = service.refreshModels();
    const secondRefresh = service.refreshModels();
    await new Promise((resolve) => setImmediate(resolve));

    releaseFetch?.();
    const [first, second] = await Promise.all([firstRefresh, secondRefresh]);
    assert.equal(fetchCalls, 1);
    assert.deepEqual(first?.models, ["remote-model"]);
    assert.deepEqual(second?.models, ["remote-model"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService does not apply stale refresh to a newly saved provider", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    let releaseOldFetch: (() => void) | undefined;
    const oldFetchGate = new Promise<void>((resolve) => {
      releaseOldFetch = resolve;
    });
    const requestedUrls: string[] = [];
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: path.join(dir, "config.toml") }),
      persistence,
      {
        loadBundledModelCatalog: async () => TEST_BUNDLED_MODEL_CATALOG,
        fetch: async (url) => {
          const requestedUrl = String(url);
          requestedUrls.push(requestedUrl);
          if (requestedUrl === "https://old.example.com/v1/models") {
            await oldFetchGate;
            return new Response(
              JSON.stringify({ data: [{ id: "old-remote-model" }] }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({ data: [{ id: "new-remote-model" }] }),
            { status: 200 },
          );
        },
      },
    );

    await service.save({
      providerName: "old-provider",
      baseUrl: "https://old.example.com/v1",
      apiKey: "old-secret",
      models: ["old-manual-model"],
    });
    const oldRefresh = service.refreshModels();
    await new Promise((resolve) => setImmediate(resolve));

    await service.save({
      providerName: "new-provider",
      baseUrl: "https://new.example.com/v1",
      apiKey: "new-secret",
      models: ["new-manual-model"],
    });
    const newRefresh = service.refreshModels();
    releaseOldFetch?.();
    await Promise.all([oldRefresh, newRefresh]);

    assert.deepEqual(requestedUrls, [
      "https://old.example.com/v1/models",
      "https://new.example.com/v1/models",
    ]);
    assert.equal(service.getSummary()?.providerName, "new-provider");
    assert.equal(
      service.getSummary()?.baseUrl,
      "https://new.example.com/v1",
    );
    assert.deepEqual(service.getConfiguredModels(), ["new-remote-model"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService preserves updatedAt when remote models are unchanged", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    persistence.saveCodexProviderConfig({
      providerName: "rcodex_app",
      displayName: "rCodex App Provider",
      baseUrl: "https://example.com/v1",
      apiKey: "secret",
      models: ["remote-model"],
      modelsSource: "remote",
      updatedAt: "2026-07-10T00:00:00.000Z",
    });
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: path.join(dir, "config.toml") }),
      persistence,
      {
        loadBundledModelCatalog: async () => TEST_BUNDLED_MODEL_CATALOG,
        fetch: async () =>
          new Response(JSON.stringify({ data: [{ id: "remote-model" }] }), {
            status: 200,
          }),
      },
    );

    const refreshed = await service.refreshModels();

    assert.equal(refreshed?.updatedAt, "2026-07-10T00:00:00.000Z");
    assert.equal(
      service.getSummary()?.updatedAt,
      "2026-07-10T00:00:00.000Z",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CodexProviderConfigService caches and avoids rewriting unchanged model catalog", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-service-"));
  try {
    const configPath = path.join(dir, "codex", "config.toml");
    const persistence = new GatewayPersistence(path.join(dir, "data"));
    let catalogLoads = 0;
    let catalogBuilds = 0;
    let buildOptions: unknown;
    const service = new CodexProviderConfigService(
      config({ codexConfigPath: configPath }),
      persistence,
      {
        loadBundledModelCatalog: async () => {
          catalogLoads += 1;
          return {
            models: [
              {
                slug: "gpt-5.5",
                display_name: "GPT-5.5",
                supported_reasoning_levels: [
                  { effort: "high", description: "High" },
                ],
              },
            ],
          };
        },
        buildModelCatalog: (bundledCatalog, configuredModels, options) => {
          catalogBuilds += 1;
          buildOptions = options;
          return buildCodexModelCatalog(
            bundledCatalog,
            configuredModels,
            options,
          );
        },
      },
    );
    const input = {
      providerName: "rcodex_app",
      baseUrl: "https://example.com/v1",
      models: ["gpt-5.6-sol"],
    };

    await service.save(input);
    await service.getConfiguredModelOptions();
    await service.getConfiguredModelOptions();
    await service.supportsModelServiceTier("gpt-5.6-sol", "fast");
    const catalogPath = path.join(dir, "codex", "rcodex-model-catalog.json");
    const unchangedTimestamp = new Date(1_000);
    utimesSync(catalogPath, unchangedTimestamp, unchangedTimestamp);

    await service.save(input);

    assert.equal(catalogLoads, 1);
    assert.equal(catalogBuilds, 1);
    assert.deepEqual(buildOptions, { useResponsesLite: false, functionToolsOnly: true });
    assert.equal(statSync(catalogPath).mtimeMs, unchangedTimestamp.getTime());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
