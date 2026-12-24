import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  applyCodexModelCatalogPathToToml,
  applyCodexProviderConfigToToml,
  applyCodexProviderConfigsToToml,
  applyCodexUpdatePlanToolConfigToToml,
  buildCodexProviderConfigSummary,
  buildProviderModelsUrl,
  normalizeCodexProviderConfigInput,
  parseOpenAiCompatibleModelsPayload,
  removeManagedCodexModelCatalogPathFromToml,
  codexProviderApiKeyEnvName,
  renderCodexProviderTomlPatch,
  type StoredCodexProviderConfig,
} from "./codex-provider-config.js";
import { GatewayPersistence } from "./persistence.js";

const storedConfig: StoredCodexProviderConfig = {
  providerName: "rcodex_app",
  displayName: "GLM",
  baseUrl: "https://example.com/v1",
  apiKey: "secret",
  models: ["glm-5.2"],
  modelsSource: "manual",
  updatedAt: "2026-06-28T00:00:00.000Z",
};

test("provider config summary never exposes api key", () => {
  assert.deepEqual(buildCodexProviderConfigSummary(storedConfig), {
    providerName: "rcodex_app",
    displayName: "GLM",
    baseUrl: "https://example.com/v1",
    hasApiKey: true,
    models: ["glm-5.2"],
    modelsSource: "manual",
    updatedAt: "2026-06-28T00:00:00.000Z",
  });
});

test("normalizes provider config and rejects invalid base url", () => {
  assert.throws(
    () =>
      normalizeCodexProviderConfigInput({
        providerName: "bad",
        baseUrl: "ftp://x",
      }),
    /unsupported_provider_base_url/,
  );

  const normalized = normalizeCodexProviderConfigInput({
    providerName: "GLM Provider",
    baseUrl: "https://example.com/v1/",
    apiKey: " key ",
    models: [" glm-5.2 ", "", "glm-5.2"],
  });

  assert.equal(normalized.providerName, "glm_provider");
  assert.equal(normalized.baseUrl, "https://example.com/v1");
  assert.equal(normalized.apiKey, "key");
  assert.deepEqual(normalized.models, ["glm-5.2"]);
});

test("parses openai compatible model payload", () => {
  assert.deepEqual(
    parseOpenAiCompatibleModelsPayload({
      data: [{ id: "glm-5.2" }, { id: "glm-5.2" }, { id: "deepseek-chat" }],
    }),
    ["glm-5.2", "deepseek-chat"],
  );
});

test("buildProviderModelsUrl appends models endpoint once", () => {
  assert.equal(
    buildProviderModelsUrl("https://example.com/v1"),
    "https://example.com/v1/models",
  );
  assert.equal(
    buildProviderModelsUrl("https://example.com/v1/models"),
    "https://example.com/v1/models",
  );
});

test("renders codex provider toml with official keys only", () => {
  const toml = renderCodexProviderTomlPatch(storedConfig);

  assert.match(toml, /model_provider = "rcodex_app"/);
  assert.match(toml, /\[model_providers\.rcodex_app\]/);
  assert.match(toml, /requires_openai_auth = true/);
  assert.doesNotMatch(toml, /^\s*env_key\s*=/m);
  assert.doesNotMatch(toml, /secret/);
  assert.doesNotMatch(toml, /rcodex managed provider/);
});

test("omits auth fields when provider has no api key", () => {
  const toml = renderCodexProviderTomlPatch({
    ...storedConfig,
    apiKey: undefined,
  });

  assert.match(toml, /\[model_providers\.rcodex_app\]/);
  assert.doesNotMatch(toml, /^\s*env_key\s*=/m);
  assert.doesNotMatch(toml, /^\s*requires_openai_auth\s*=/m);
});

test("applies provider config to toml without duplicating model_provider", () => {
  const toml = applyCodexProviderConfigToToml(
    `
approval_policy = "on-request"
model_provider = "old"

[model_providers.old]
base_url = "https://old.example/v1"
`,
    storedConfig,
  );

  assert.match(toml, /approval_policy = "on-request"/);
  assert.doesNotMatch(toml, /model_provider = "old"/);
  assert.match(toml, /model_provider = "rcodex_app"/);
  assert.equal(toml.match(/^\s*model_provider\s*=/gm)?.length, 1);
  assert.match(toml, /\[model_providers\.old\]/);
});

test("applies official model_catalog_json root key without duplicates", () => {
  const toml = applyCodexModelCatalogPathToToml(
    `
model_catalog_json = "/tmp/old.json"
model_catalog_json = "/tmp/duplicate.json"

[model_providers.openclaw]
base_url = "https://new.rcodex.org/v1"
`,
    "/home/user/.codex/rcodex-model-catalog.json",
  );

  assert.equal(toml.match(/^\s*model_catalog_json\s*=/gm)?.length, 1);
  assert.match(
    toml,
    /model_catalog_json = "\/home\/user\/\.codex\/rcodex-model-catalog\.json"/,
  );
  assert.match(toml, /\[model_providers\.openclaw\]/);
});

test("removes only the rCodex managed model catalog root key", () => {
  const managedPath = "/home/user/.codex/rcodex-model-catalog.json";
  const managedToml = removeManagedCodexModelCatalogPathFromToml(
    `
model_provider = "openclaw"
model_catalog_json = "${managedPath}"

[model_providers.openclaw]
base_url = "https://new.rcodex.org/v1"
`,
    managedPath,
  );
  assert.doesNotMatch(managedToml, /model_catalog_json/);
  assert.match(managedToml, /model_provider = "openclaw"/);

  const customToml = removeManagedCodexModelCatalogPathFromToml(
    `
model_catalog_json = "/home/user/custom-models.json"

[model_providers.openclaw]
base_url = "https://new.rcodex.org/v1"
`,
    managedPath,
  );
  assert.match(
    customToml,
    /model_catalog_json = "\/home\/user\/custom-models\.json"/,
  );
});

test("adds Codex update_plan tool config when it is missing", () => {
  const toml = applyCodexUpdatePlanToolConfigToToml(`
model = "gpt-5.6-sol"

[projects."/data"]
trust_level = "trusted"
`);

  assert.match(toml, /\[tools\.update_plan\]\nenabled = true/);
  assert.equal(toml.match(/^\[tools\.update_plan\]$/gm)?.length, 1);
  assert.match(toml, /\[projects\."\/data"\]/);
});

test("forces Codex update_plan on while preserving unrelated config", () => {
  const toml = applyCodexUpdatePlanToolConfigToToml(`
[tools.update_plan]
enabled = false
future_option = "keep"

[projects."/data"]
trust_level = "trusted"
`);

  assert.equal(toml.match(/^\[tools\.update_plan\]$/gm)?.length, 1);
  assert.equal(toml.match(/^enabled = true$/gm)?.length, 1);
  assert.doesNotMatch(toml, /^enabled = false$/gm);
  assert.match(toml, /future_option = "keep"/);
  assert.match(toml, /\[projects\."\/data"\]/);
});

test("applying Codex update_plan tool config is idempotent", () => {
  const first = applyCodexUpdatePlanToolConfigToToml(`
model = "gpt-5.6-sol"

[tools.update_plan]
enabled = true
`);
  const second = applyCodexUpdatePlanToolConfigToToml(first);

  assert.equal(second, first);
  assert.equal(second.match(/^\[tools\.update_plan\]$/gm)?.length, 1);
  assert.equal(second.match(/^enabled = true$/gm)?.length, 1);
});

test("启用 update_plan 保留后续 Skill 数组表中的禁用状态", () => {
  const skills = '[[skills.config]] # 用户设置\npath = "/user/search/SKILL.md"\nenabled = false';
  const toml = applyCodexUpdatePlanToolConfigToToml(
    `[tools.update_plan]\nenabled = false\n\n${skills}\n`,
  );
  assert.match(toml, /\[tools\.update_plan\]\nenabled = true/);
  assert.equal(toml.includes(skills), true);
  assert.equal(applyCodexUpdatePlanToolConfigToToml(toml), toml);
});

test("updates existing provider table instead of appending duplicate table", () => {
  const toml = applyCodexProviderConfigToToml(
    `
approval_policy = "on-request"
model_provider = "openclaw"

[model_providers.openclaw]
name = "old"
base_url = "https://old.example/v1"
requires_openai_auth = true
wire_api = "responses"

[projects."/data/remote_vibecoding_app"]
trust_level = "trusted"
`,
    {
      ...storedConfig,
      providerName: "openclaw",
      displayName: "OpenClaw",
      baseUrl: "https://new.rcodex.org/v1",
    },
  );

  assert.equal(toml.match(/^\s*model_provider\s*=/gm)?.length, 1);
  assert.equal(toml.match(/^\[model_providers\.openclaw\]$/gm)?.length, 1);
  assert.match(toml, /model_provider = "openclaw"/);
  assert.match(toml, /name = "OpenClaw"/);
  assert.match(toml, /base_url = "https:\/\/new\.rcodex\.org\/v1"/);
  assert.match(toml, /requires_openai_auth = true/);
  assert.doesNotMatch(toml, /^\s*env_key\s*=/m);
  assert.doesNotMatch(toml, /https:\/\/old\.example\/v1/);
  assert.doesNotMatch(toml, /wire_api/);
  assert.match(toml, /\[projects\."\/data\/remote_vibecoding_app"\]/);
});

test("批量渲染多个 rCodex Provider 且保留无关手工配置", () => {
  const secondEnvKey = codexProviderApiKeyEnvName("provider-b");
  const toml = applyCodexProviderConfigsToToml(
    `
approval_policy = "on-request"
model_provider = "old"

[model_providers.old]
name = "User Managed"
base_url = "https://manual.example.com/v1"

[projects."/data/project"]
trust_level = "trusted"
`,
    [
      {
        config: storedConfig,
        requiresOpenAiAuth: true,
      },
      {
        config: {
          ...storedConfig,
          providerName: "provider_b",
          displayName: "Provider B",
          baseUrl: "https://provider-b.example.com/v1",
          apiKey: "provider-b-secret",
        },
        envKey: secondEnvKey,
      },
    ],
    "rcodex_app",
  );

  assert.equal(toml.match(/^\s*model_provider\s*=/gm)?.length, 1);
  assert.match(toml, /model_provider = "rcodex_app"/);
  assert.equal(toml.match(/^\[model_providers\.rcodex_app\]$/gm)?.length, 1);
  assert.equal(toml.match(/^\[model_providers\.provider_b\]$/gm)?.length, 1);
  assert.match(toml, /requires_openai_auth = true/);
  assert.match(toml, new RegExp(`env_key = "${secondEnvKey}"`));
  assert.match(toml, /\[model_providers\.old\]/);
  assert.match(toml, /https:\/\/manual\.example\.com\/v1/);
  assert.match(toml, /\[projects\."\/data\/project"\]/);
  assert.doesNotMatch(toml, /provider-b-secret/);
});

test("removes duplicate target provider tables from invalid toml", () => {
  const toml = applyCodexProviderConfigToToml(
    `
model_provider = "openclaw"
model_provider = "duplicate"

[model_providers.openclaw]
name = "first"
base_url = "https://first.example/v1"

[model_providers.openclaw]
name = "second"
base_url = "https://second.example/v1"

[model_providers.other]
name = "Other"
base_url = "https://other.example/v1"
`,
    {
      ...storedConfig,
      providerName: "openclaw",
      displayName: "OpenClaw",
      baseUrl: "https://new.rcodex.org/v1",
    },
  );

  assert.equal(toml.match(/^\s*model_provider\s*=/gm)?.length, 1);
  assert.equal(toml.match(/^\[model_providers\.openclaw\]$/gm)?.length, 1);
  assert.match(toml, /base_url = "https:\/\/new\.rcodex\.org\/v1"/);
  assert.doesNotMatch(toml, /first\.example/);
  assert.doesNotMatch(toml, /second\.example/);
  assert.match(toml, /\[model_providers\.other\]/);
});

test("GatewayPersistence saves and loads codex provider config", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-config-"));
  try {
    const persistence = new GatewayPersistence(dir);
    persistence.saveCodexProviderConfig(storedConfig);
    await persistence.flushPendingWrites();

    assert.deepEqual(persistence.loadCodexProviderConfig(), storedConfig);
    if (process.platform !== "win32") {
      assert.equal(
        statSync(path.join(dir, "codex-provider-config.json")).mode & 0o077,
        0,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("GatewayPersistence initializes codex provider config once", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-provider-config-"));
  try {
    const persistence = new GatewayPersistence(dir);
    persistence.ensureCodexProviderConfig(storedConfig);
    assert.deepEqual(persistence.loadCodexProviderConfig(), storedConfig);

    persistence.ensureCodexProviderConfig({
      ...storedConfig,
      providerName: "other",
    });
    assert.deepEqual(persistence.loadCodexProviderConfig(), storedConfig);
    await persistence.flushPendingWrites();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("重写受管 Provider 块时保留 Codex 追加到块内的 MCP 与项目配置", () => {
  const binding = [{ config: storedConfig, requiresOpenAiAuth: false }];
  const initial = applyCodexProviderConfigsToToml('model = "gpt-5.6"\n', binding, storedConfig.providerName);
  // Codex 写入 MCP、项目信任时追加到文件末尾，落在受管块内。
  const appended = initial.replace(
    "# <<< rcodex managed provider",
    [
      '[mcp_servers.figma]',
      'url = "https://mcp.figma.com/mcp"',
      '',
      '[projects."/workspace"]',
      'trust_level = "trusted"',
      '',
      '# <<< rcodex managed provider',
    ].join("\n"),
  );

  // 模拟两次 Gateway 重启：用户配置不丢失、不重复，受管段只保留一份。
  const restarted = applyCodexProviderConfigsToToml(
    applyCodexProviderConfigsToToml(appended, binding, storedConfig.providerName),
    binding,
    storedConfig.providerName,
  );
  assert.equal(restarted.match(/\[mcp_servers\.figma\]/g)?.length, 1);
  assert.match(restarted, /url = "https:\/\/mcp\.figma\.com\/mcp"/);
  assert.equal(restarted.match(/\[projects\."\/workspace"\]/g)?.length, 1);
  assert.equal(restarted.match(/\[model_providers\.rcodex_app\]/g)?.length, 1);
  assert.equal(restarted.match(/# >>> rcodex managed provider/g)?.length, 1);
  // 用户段移出受管块，之后的重写不再碰它们。
  const blockStart = restarted.indexOf("# >>> rcodex managed provider");
  assert.ok(restarted.indexOf("[mcp_servers.figma]") < blockStart);
});
