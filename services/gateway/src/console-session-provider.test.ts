import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultSessionProviderOptionValue,
  enabledSessionProviderCatalogs,
  resolveSessionProviderCatalog,
  sessionProviderOptionValue,
} from "./console-assets/console-session-provider.js";

const providerSummary = {
  models: {
    providers: [
      {
        provider: "codex",
        providerConfigId: "openclaw-id",
        providerType: "openai-compatible",
        label: "openclaw",
        enabled: true,
        models: [{ id: "gpt-5.6", label: "GPT-5.6" }],
      },
      {
        provider: "deepseek-harness",
        providerConfigId: "harness-id",
        providerType: "deepseek-harness",
        label: "DeepSeek Harness",
        enabled: true,
        models: [{ id: "deepseek-v4-flash", label: "deepseek-v4-flash" }],
      },
      {
        provider: "pi-agent",
        providerConfigId: "disabled-id",
        label: "PI Disabled",
        enabled: false,
        models: [],
      },
      {
        provider: "claude-code",
        providerConfigId: "claude-id",
        label: "Claude Empty",
        enabled: true,
        models: [],
      },
    ],
  },
};

test("Console 新建会话 Provider 目录过滤禁用项并保留零模型配置", () => {
  const catalogs = enabledSessionProviderCatalogs(providerSummary);

  assert.deepEqual(catalogs.map((catalog) => catalog.providerConfigId), [
    "openclaw-id",
    "harness-id",
    "claude-id",
  ]);
  assert.equal(catalogs[2]?.models.length, 0);
  assert.equal(sessionProviderOptionValue(catalogs[0]), "openclaw-id");
  assert.equal(sessionProviderOptionValue({ provider: " claude-code " }), "claude-code");
});

test("Console 新建会话 Provider 目录优先按配置 ID 解析并兼容旧运行时值", () => {
  assert.equal(
    resolveSessionProviderCatalog(providerSummary, "harness-id")?.label,
    "DeepSeek Harness",
  );
  assert.equal(
    resolveSessionProviderCatalog(providerSummary, "deepseek-harness")?.providerConfigId,
    "harness-id",
  );
  assert.equal(resolveSessionProviderCatalog(providerSummary, "disabled-id"), undefined);
});

test("Console 显式失效配置不能按运行时恢复成另一份模型目录", () => {
  const legacySummary = {
    models: {
      providers: [
        {
          provider: "codex",
          label: "Codex",
          models: [{ id: "gpt-5.6", label: "GPT-5.6" }],
        },
      ],
    },
  };

  assert.equal(
    resolveSessionProviderCatalog(legacySummary, "missing-config-id", "codex"),
    undefined,
  );
});

test("Console 新建会话 Provider 默认值保留有效选择并优先 Codex", () => {
  assert.equal(defaultSessionProviderOptionValue(providerSummary, "harness-id"), "harness-id");
  assert.equal(defaultSessionProviderOptionValue(providerSummary, "missing-id"), "missing-id");
  assert.equal(
    defaultSessionProviderOptionValue({
      models: {
        providers: [
          { provider: "deepseek-harness", providerConfigId: "harness-id", enabled: true },
          { provider: "claude-code", providerConfigId: "claude-id", enabled: true },
        ],
      },
    }),
    "harness-id",
  );
});

test("Console 新建会话 Provider 目录最多处理 65 项并忽略无标识异常项", () => {
  const providers = Array.from({ length: 70 }, (_, index) => ({
    provider: index === 0 ? "" : "codex",
    providerConfigId: index === 0 ? "" : `provider-${index}`,
    enabled: true,
  }));

  const catalogs = enabledSessionProviderCatalogs({ models: { providers } });

  assert.equal(catalogs.length, 64);
  assert.equal(catalogs.at(-1)?.providerConfigId, "provider-64");
  assert.equal(resolveSessionProviderCatalog({ models: { providers } }, "provider-64")?.providerConfigId,
    "provider-64");
  assert.equal(resolveSessionProviderCatalog({ models: { providers } }, "provider-65"), undefined);
});

test("日常助手只呈现支持的 Provider 且保留明确的官方或兼容选择", () => {
  const summary = { models: { providers: [
    { provider: "codex", providerConfigId: "official", providerType: "codex", enabled: true },
    { provider: "codex", providerConfigId: "compatible", providerType: "openai-compatible", enabled: true },
    ...providerSummary.models.providers,
  ] } };
  assert.deepEqual(enabledSessionProviderCatalogs(summary, "assistant").map((p) => p.providerConfigId), ["official", "compatible", "openclaw-id", "harness-id", "claude-id"]);
  assert.equal(resolveSessionProviderCatalog(summary, "disabled-id", "", "assistant"), undefined);
  assert.equal(defaultSessionProviderOptionValue(summary, "official", "assistant"), "official");
  assert.equal(defaultSessionProviderOptionValue(summary, "compatible", "assistant"), "compatible");
  assert.equal(defaultSessionProviderOptionValue(summary, "deleted", "assistant"), "deleted");
  assert.equal(resolveSessionProviderCatalog(summary, "harness-id", "", "assistant")?.providerConfigId, "harness-id");
});
