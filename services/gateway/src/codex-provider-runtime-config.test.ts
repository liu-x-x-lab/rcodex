import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CodexProviderRuntimeConfig, isolatedCodexEnvironment } from "./codex-provider-runtime-config.js";
import type { GatewayConfig } from "./config.js";
import type { StoredProviderConfig } from "./provider-config.js";

const provider = (id: string, official = false): StoredProviderConfig => ({
  id, type: official ? "codex" : "openai-compatible", providerName: official ? "openai" : id,
  displayName: id, enabled: true, baseUrl: official ? "" : `https://${id}.example/v1`,
  apiKey: official ? undefined : `${id}-secret`, models: official ? [] : [id], modelsSource: "manual",
  defaultModel: official ? "" : id, updatedAt: "now", order: 0,
});

for (const official of [false, true]) {
  test(`${official ? "官方" : "兼容"}私有启动配置读取固定默认，不随名单顺序变化`, async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-config-default-"));
    try {
      const service = new CodexProviderRuntimeConfig({ dataDir: root } as GatewayConfig,
        { loadBundledCatalog: async () => ({ models: [{ slug: "first" }, { slug: "chosen" }] }) });
      const config = { ...provider("fixed", official), models: ["first", "chosen"], defaultModel: "chosen" };
      const prepared = await service.prepare(config);
      assert.match(await fs.readFile(prepared.configPath, "utf8"), /^model = "chosen"$/m);
      await service.prepare({ ...config, models: ["chosen", "first"] });
      assert.match(await fs.readFile(prepared.configPath, "utf8"), /^model = "chosen"$/m);
      // 无默认时必须清掉旧的受管型号；不能借用旧 TOML 或发现名单猜默认。
      await service.prepare({ ...config, defaultModel: "" });
      assert.doesNotMatch(await fs.readFile(prepared.configPath, "utf8"), /^model\s*=/m);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
}

test("私有 Codex home 配置与模型目录分离且不读写用户全局认证", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-private-config-"));
  try {
    const globalHome = path.join(root, "global");
    await fs.mkdir(globalHome);
    await fs.writeFile(path.join(globalHome, "auth.json"), '{"OPENAI_API_KEY":"global-secret"}');
    await fs.writeFile(path.join(globalHome, "config.toml"), 'model_provider = "old"\n');
    const service = new CodexProviderRuntimeConfig({ dataDir: root, codexConfigPath: path.join(globalHome, "config.toml") } as GatewayConfig,
      { loadBundledCatalog: async () => ({ models: [{ slug: "gpt-5.6", apply_patch_tool_type: "freeform", supports_search_tool: true, supports_image_detail_original: true }] }) });
    const official = await service.prepare(provider("official", true));
    const a = await service.prepare(provider("compatible_a"));
    const b = await service.prepare(provider("compatible_b"));
    assert.notEqual(a.homePath, b.homePath);
    assert.notEqual(a.homePath, official.homePath);
    const officialToml = await fs.readFile(official.configPath, "utf8");
    assert.match(officialToml, /model_provider = "openai"/);
    assert.match(officialToml, /cli_auth_credentials_store = "file"/);
    assert.doesNotMatch(officialToml, /base_url|env_key|secret/);
    assert.doesNotMatch(officialToml, /^web_search\s*=/m);
    assert.doesNotMatch(officialToml, /model_catalog_json/);
    assert.equal(official.commandOverrides.some((arg) => arg.includes("model_catalog_json")), false);
    await assert.rejects(fs.stat(path.join(official.homePath, "rcodex-model-catalog.json")), { code: "ENOENT" });
    const compatibleToml = await fs.readFile(a.configPath, "utf8");
    assert.match(compatibleToml, /requires_openai_auth = false/);
    assert.match(compatibleToml, /^web_search = "disabled"$/m);
    assert.equal(Object.values(a.environment).includes("compatible_a-secret"), true);
    assert.equal(Object.values(b.environment).includes("compatible_a-secret"), false);
    const compatibleCatalog = JSON.parse(await fs.readFile(path.join(a.homePath, "rcodex-model-catalog.json"), "utf8"));
    assert.deepEqual(compatibleCatalog.models.map((x: {slug:string}) => x.slug), ["compatible_a"]);
    assert.equal(compatibleCatalog.models[0]?.apply_patch_tool_type, null);
    assert.equal(compatibleCatalog.models[0]?.supports_search_tool, false);
    assert.equal(compatibleCatalog.models[0]?.supports_image_detail_original, false);
    await assert.rejects(fs.stat(path.join(official.homePath, "auth.json")), { code: "ENOENT" });
    await assert.rejects(fs.stat(path.join(a.homePath, "auth.json")), { code: "ENOENT" });
    assert.equal(await fs.readFile(path.join(globalHome, "config.toml"), "utf8"), 'model_provider = "old"\n');
    assert.equal(await fs.readFile(path.join(globalHome, "auth.json"), "utf8"), '{"OPENAI_API_KEY":"global-secret"}');
    if (process.platform !== "win32") {
      assert.equal((await fs.stat(a.homePath)).mode & 0o777, 0o700);
      assert.equal((await fs.stat(a.configPath)).mode & 0o777, 0o600);
    }
    await assert.rejects(service.prepare(provider("../escape")), /invalid_codex_provider_id/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("子进程认证环境移除全局覆盖，仅携带目标 Provider 的密钥", () => {
  const env = isolatedCodexEnvironment({ HOME: "/user", PATH: "/bin", HTTPS_PROXY: "http://proxy",
    OPENAI_API_KEY: "global", OPENAI_BASE_URL: "http://old", CODEX_ACCESS_TOKEN: "token",
    CODEX_SQLITE_HOME: "/shared", RCODEX_CODEX_PROVIDER_OLD_API_KEY: "other",
    OPENAI_IDENTITY_TOKEN_FILE: "/global-token", OPENAI_FEDERATION_RULE_ID: "global-rule",
    OPENAI_WORKLOAD_IDENTITY_CONTEXT: "global-context" },
    { CODEX_HOME: "/private", RCODEX_CODEX_PROVIDER_A_API_KEY: "a-secret" });
  assert.equal(env.HOME, "/user");
  assert.equal(env.HTTPS_PROXY, "http://proxy");
  assert.equal(env.OPENAI_API_KEY, undefined);
  assert.equal(env.OPENAI_BASE_URL, undefined);
  assert.equal(env.CODEX_ACCESS_TOKEN, undefined);
  assert.equal(env.CODEX_SQLITE_HOME, undefined);
  assert.equal(env.OPENAI_IDENTITY_TOKEN_FILE, undefined);
  assert.equal(env.OPENAI_FEDERATION_RULE_ID, undefined);
  assert.equal(env.OPENAI_WORKLOAD_IDENTITY_CONTEXT, undefined);
  assert.equal(env.RCODEX_CODEX_PROVIDER_OLD_API_KEY, undefined);
  assert.equal(env.CODEX_HOME, "/private");
  assert.equal(env.RCODEX_CODEX_PROVIDER_A_API_KEY, "a-secret");
});

test("同一 Provider 并发配置准备串行写入，不互相覆盖临时文件", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-config-concurrent-"));
  try {
    const service = new CodexProviderRuntimeConfig({ dataDir: root } as GatewayConfig,
      { loadBundledCatalog: async () => ({ models: [{ slug: "gpt-5.6" }] }) });
    const prepared = await Promise.all(Array.from({ length: 8 }, (_, index) =>
      service.prepare({ ...provider("concurrent"), models: [`model-${index}`] })));
    const catalog = JSON.parse(await fs.readFile(path.join(prepared[0]!.homePath, "rcodex-model-catalog.json"), "utf8"));
    assert.deepEqual(catalog.models.map((m: { slug: string }) => m.slug), ["model-7"]);
    assert.equal((await fs.readdir(prepared[0]!.homePath)).some((name) => name.endsWith(".tmp")), false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

for (const official of [false, true]) {
  test(`${official ? "官方" : "兼容"}新用户不再安装内置搜索，保留其他技能和禁用设置`, async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-retired-runtime-"));
    try {
      const service = new CodexProviderRuntimeConfig({ dataDir: root } as GatewayConfig,
        { loadBundledCatalog: async () => ({ models: [{ slug: "gpt-5.6" }] }) });
      const config = provider(official ? "official" : "compatible", official);
      const prepared = await service.prepare(config);
      const skillsPath = path.join(prepared.homePath, "skills");
      await assert.rejects(fs.lstat(skillsPath), { code: "ENOENT" });
      const skillPath = path.join(skillsPath, "houhoukang-search", "SKILL.md");
      const disabled = `[[skills.config]]\npath = ${JSON.stringify(skillPath)}\nenabled = false`;
      await fs.appendFile(prepared.configPath, `\n${disabled}\n`);
      await fs.mkdir(path.join(skillsPath, "personal-skill"), { recursive: true });
      await service.prepare(config);
      assert.equal((await fs.readFile(prepared.configPath, "utf8")).includes(disabled), true);
      assert.deepEqual(await fs.readdir(skillsPath), ["personal-skill"]);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });

  test(`${official ? "官方" : "兼容"}旧 Provider 准备时撤下原内置搜索链接`, async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-retired-upgrade-"));
    try {
      const service = new CodexProviderRuntimeConfig({ dataDir: root } as GatewayConfig,
        { loadBundledCatalog: async () => ({ models: [{ slug: "gpt-5.6" }] }) });
      const config = provider(official ? "official" : "compatible", official);
      const skillsPath = path.join(service.homePath(config.id), "skills");
      const target = path.join(skillsPath, "houhoukang-search");
      await fs.mkdir(skillsPath, { recursive: true });
      const source = path.join(path.dirname(fileURLToPath(import.meta.url)), "runtime-skills", "houhoukang-search");
      await fs.symlink(source, target, process.platform === "win32" ? "junction" : "dir");
      const prepared = await service.prepare(config);
      await assert.rejects(fs.lstat(target), { code: "ENOENT" });
      assert.equal(prepared.environment.CODEX_HOME, prepared.homePath);
      if (official) {
        assert.doesNotMatch(await fs.readFile(prepared.configPath, "utf8"), /model_catalog_json/);
      } else {
        assert.match(await fs.readFile(prepared.configPath, "utf8"), /model_catalog_json = /);
      }
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
}
