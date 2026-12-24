import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { GatewayPersistence } from "./persistence.js";
import { migrateToUnifiedProviders } from "./provider-config-migration.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";
import { resolveCodexArchiveProviderId } from "./provider-config.js";

test("旧 Codex 自定义配置迁移为 OpenAI Compatible 并保留密钥", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "rcodex-provider-migration-"));
  try {
    const persistence = new GatewayPersistence(directory);
    persistence.saveCodexProviderConfig({
      providerName: "legacy_codex",
      displayName: "Legacy Codex",
      baseUrl: "https://api.example.com/v1",
      apiKey: "codex-secret",
      models: ["gpt-a"],
      modelsSource: "manual",
      updatedAt: "2026-09-01T00:00:00.000Z",
    });
    persistence.saveClaudeCodeConfig({
      enabled: true,
      command: "claude",
      homePath: "C:/Claude",
      baseUrl: "https://claude.example.com",
      apiKey: "claude-secret",
      defaultModel: "claude-a",
      models: ["claude-a"],
      permissionMode: "acceptEdits",
      autoApprove: false,
      updatedAt: "2026-09-02T00:00:00.000Z",
    });

    const first = migrateToUnifiedProviders(persistence);
    const second = migrateToUnifiedProviders(persistence);

    assert.equal(first.length, 2);
    assert.deepEqual(second, first);
    assert.deepEqual(first.map((provider) => provider.type), [
      "openai-compatible",
      "claude-code",
    ]);
    assert.equal(first[0]?.apiKey, "codex-secret");
    assert.equal(first[1]?.apiKey, "claude-secret");
    assert.deepEqual(first.map((provider) => provider.enabled), [true, true]);
    assert.deepEqual(first.map((provider) => provider.order), [0, 1]);
    await persistence.flushPendingWrites();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("已存在空统一配置文件时仍从有效旧配置自愈", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "rcodex-provider-existing-"));
  try {
    const persistence = new GatewayPersistence(directory);
    persistence.saveProviderConfigs([]);
    persistence.saveCodexProviderConfig({
      providerName: "legacy",
      displayName: "Legacy",
      baseUrl: "https://api.example.com/v1",
      models: ["legacy-model"],
      modelsSource: "manual",
      updatedAt: "2026-09-01T00:00:00.000Z",
    });

    const migrated = migrateToUnifiedProviders(persistence);
    assert.equal(migrated.length, 1);
    assert.equal(migrated[0]?.type, "openai-compatible");
    assert.equal(migrated[0]?.providerName, "legacy");
    assert.equal(migrated[0]?.baseUrl, "https://api.example.com/v1");
    await persistence.flushPendingWrites();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("统一配置中的旧 Codex 自定义项原地改型并保留绑定 ID", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "rcodex-provider-normalize-"));
  try {
    const persistence = new GatewayPersistence(directory);
    persistence.saveProviderConfigs([{
      id: "legacy-provider-id",
      type: "codex",
      providerName: "legacy_custom",
      displayName: "Legacy Custom",
      baseUrl: "https://legacy.example.com/v1",
      apiKey: "legacy-secret",
      models: ["gpt-5.6"],
      modelsSource: "manual",
      updatedAt: "2026-09-03T00:00:00.000Z",
      order: 7,
    } as never]);

    const migrated = migrateToUnifiedProviders(persistence);

    assert.deepEqual(migrated, [{
      id: "legacy-provider-id",
      type: "openai-compatible",
      providerName: "legacy_custom",
      displayName: "Legacy Custom",
      baseUrl: "https://legacy.example.com/v1",
      apiKey: "legacy-secret",
      models: ["gpt-5.6"],
      modelsSource: "manual",
      updatedAt: "2026-09-03T00:00:00.000Z",
      order: 7,
      enabled: true,
      defaultModel: "gpt-5.6",
    }]);
    assert.deepEqual(persistence.loadProviderConfigs(), migrated);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("已存在可用兼容配置时不重复导入旧配置且重复启动不写入", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "rcodex-provider-idempotent-"));
  try {
    const persistence = new GatewayPersistence(directory);
    const stored = [{
      id: "compatible-provider-id",
      type: "openai-compatible" as const,
      providerName: "compatible",
      displayName: "Compatible",
      baseUrl: "https://compatible.example.com/v1",
      apiKey: "compatible-secret",
      models: ["gpt-5.6"],
      defaultModel: "gpt-5.6",
      modelsSource: "manual" as const,
      updatedAt: "2026-09-04T00:00:00.000Z",
      order: 0,
      enabled: true,
    }];
    persistence.saveProviderConfigs(stored);
    persistence.saveCodexProviderConfig({
      providerName: "stale_legacy",
      displayName: "Stale Legacy",
      baseUrl: "https://stale.example.com/v1",
      apiKey: "stale-secret",
      models: ["stale-model"],
      modelsSource: "manual",
      updatedAt: "2026-09-01T00:00:00.000Z",
    });
    let writes = 0;
    const saveProviderConfigs = persistence.saveProviderConfigs.bind(persistence);
    persistence.saveProviderConfigs = (configs) => {
      writes += 1;
      saveProviderConfigs(configs);
    };

    const first = migrateToUnifiedProviders(persistence);
    const second = migrateToUnifiedProviders(persistence);

    assert.deepEqual(first, stored);
    assert.deepEqual(second, stored);
    assert.equal(writes, 0);
    await persistence.flushPendingWrites();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("统一配置为旧 Provider 补齐持久化启停状态", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "rcodex-provider-enabled-"));
  try {
    const persistence = new GatewayPersistence(directory);
    persistence.saveProviderConfigs([{
      id: "legacy-openai",
      type: "openai-compatible",
      providerName: "legacy_openai",
      displayName: "Legacy OpenAI",
      baseUrl: "https://legacy.example.com/v1",
      models: ["gpt-5.6"],
      modelsSource: "manual",
      updatedAt: "2026-09-04T00:00:00.000Z",
      order: 0,
    } as never]);

    const first = migrateToUnifiedProviders(persistence);
    const second = migrateToUnifiedProviders(persistence);

    assert.equal(first[0]?.enabled, true);
    assert.deepEqual(second, first);
    assert.equal(persistence.loadProviderConfigs()[0]?.enabled, true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("空官方占位配置不会生成虚假的兼容 Provider", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "rcodex-provider-placeholder-"));
  try {
    const persistence = new GatewayPersistence(directory);
    persistence.saveProviderConfigs([]);
    persistence.saveCodexProviderConfig({
      providerName: "rcodex_app",
      displayName: "rCodex App Provider",
      baseUrl: "",
      models: ["gpt-5.6"],
      modelsSource: "manual",
      updatedAt: "2026-09-01T00:00:00.000Z",
    });

    assert.deepEqual(migrateToUnifiedProviders(persistence), []);
    await persistence.flushPendingWrites();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("统一配置迁移会清除 DeepSeek Harness 历史密钥", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "rcodex-provider-dsh-auth-"));
  try {
    const persistence = new GatewayPersistence(directory);
    persistence.saveProviderConfigs([{
      id: "deepseek-provider-id",
      type: "deepseek-harness",
      displayName: "DeepSeek Harness",
      baseUrl: "http://127.0.0.1:3080",
      apiKey: "legacy-secret",
      models: ["deepseek-chat"],
      modelsSource: "remote",
      updatedAt: "2026-09-11T00:00:00.000Z",
      order: 0,
      enabled: true,
      command: "dsh",
      defaultModel: "deepseek-chat",
    }]);

    const migrated = migrateToUnifiedProviders(persistence);

    assert.equal(migrated[0]?.apiKey, undefined);
    assert.equal(persistence.loadProviderConfigs()[0]?.apiKey, undefined);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("旧兼容保留名称原地迁移且官方归档歧义不自动改绑", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "rcodex-provider-reserved-"));
  try {
    const persistence = new GatewayPersistence(directory);
    persistence.saveProviderConfigs([{
      id: "legacy-openai", type: "codex", providerName: "openai", displayName: "旧兼容服务",
      baseUrl: "https://proxy.example/v1", apiKey: "legacy-secret", models: ["legacy-model"],
      enabled: true, order: 7, modelsSource: "manual", updatedAt: "legacy",
    }]);
    const service = new UnifiedProviderConfigService(persistence);
    const official = service.ensureOfficialCodexProvider();
    const compatible = service.getStored("legacy-openai");
    assert.equal(compatible?.type, "openai-compatible");
    assert.equal(compatible?.order, 7);
    assert.equal(compatible?.apiKey, "legacy-secret");
    assert.notEqual((compatible as { providerName: string }).providerName, "openai");
    assert.equal(resolveCodexArchiveProviderId(service.getAllProviders(), "openai"), undefined);
    assert.equal(resolveCodexArchiveProviderId(service.getAllProviders(), (compatible as { providerName: string }).providerName), "legacy-openai");
    assert.equal(official.order, 8);
    assert.deepEqual(migrateToUnifiedProviders(persistence), JSON.parse(JSON.stringify(service.getAllProviders())));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("旧空地址官方项补齐启用状态并清除第三方密钥", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "rcodex-provider-official-normalize-"));
  try {
    const persistence = new GatewayPersistence(directory);
    persistence.saveProviderConfigs([{
      id: "official", type: "codex", providerName: "old-placeholder", displayName: "官方",
      baseUrl: "", apiKey: "mistaken-key", models: [], order: 2, modelsSource: "manual", updatedAt: "legacy",
    } as never]);
    const migrated = migrateToUnifiedProviders(persistence);
    assert.equal(migrated[0]?.enabled, true);
    assert.equal(migrated[0]?.apiKey, undefined);
    assert.equal((migrated[0] as { providerName: string }).providerName, "openai");
    assert.deepEqual(migrateToUnifiedProviders(persistence), migrated);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
