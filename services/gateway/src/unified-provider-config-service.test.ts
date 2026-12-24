import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";
import type http from "node:http";
import { GatewayPersistence } from "./persistence.js";
import { handleProviderRoutes } from "./routes/provider-routes.js";
import type { GatewayRouteDeps } from "./routes/gateway-route-context.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";
import { PiAgentRuntimeClient } from "./pi-agent-runtime-client.js";
import type { GatewayConfig } from "./config.js";
import type { PiAgentSdkModule } from "./pi-agent-sdk-installer.js";

test("Pi 停用配置测试透传草稿快照，未保存的端点和凭据不污染已存配置", async () => {
  const context = createService();
  try {
    const config = context.service.create({ type: "pi-agent", enabled: false,
      modelProvider: "openai", models: ["model"], defaultModel: "model", apiKey: "stored-secret" });
    let seenKey: string | undefined;
    let seenBase: unknown;
    const client = new PiAgentRuntimeClient({ dataDir: context.directory } as GatewayConfig,
      () => { throw new Error("不能读取默认 Provider"); }, { sdkLoader: async () => ({
        InMemoryCredentialStore: class {},
        ModelRuntime: { create: async () => ({
          registerProvider: (_id: string, input: unknown) => { seenBase = input; },
          setRuntimeApiKey: async (_id: string, key: string) => { seenKey = key; },
          getModel: () => ({ id: "model" }),
          completeSimple: async () => ({ stopReason: "stop", content: [{ type: "text", text: "OK" }] }),
        }) },
      } as unknown as PiAgentSdkModule) });
    context.service.registerRuntimeTester("pi-agent", provider => client.testConfig(provider));
    const result = await context.service.test(config.id, { apiKey: "draft-secret", baseUrl: "https://draft.invalid/v1" });
    assert.equal(result.ok, true);
    assert.equal(seenKey, "draft-secret");
    assert.equal((seenBase as any).baseUrl, "https://draft.invalid/v1");
    assert.equal((seenBase as any).api, "openai-completions");
    assert.equal(context.service.getStored(config.id)?.enabled, false);
    assert.equal(context.service.getStored(config.id)?.apiKey, "stored-secret");
  } finally { rmSync(context.directory, { recursive: true, force: true }); }
});

function createService(options = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), "rcodex-unified-provider-"));
  const persistence = new GatewayPersistence(directory);
  return {
    directory,
    persistence,
    service: new UnifiedProviderConfigService(persistence, options),
  };
}

test("Pi 协议和模型定义持久化、摘要及轮次快照互相隔离", () => {
  const context = createService();
  try {
    const input = { type: "pi-agent", modelProvider: "openai", models: ["custom"], defaultModel: "custom",
      apiKey: "private-key", modelApi: "openai-responses", modelCompat: { supportsStrictMode: false },
      modelDefinitions: [{ id: "custom", reasoning: true, contextWindow: 128000, maxTokens: 4096,
        thinkingLevelMap: { high: "high" }, compat: { supportsDeveloperRole: false } }] };
    const created = context.service.create(input);
    assert.equal(created.type, "pi-agent");
    if (created.type !== "pi-agent") throw new Error("wrong type");
    assert.equal(created.modelApi, "openai-responses");
    assert.ok(!JSON.stringify(created).includes("private-key"));
    created.modelDefinitions![0]!.thinkingLevelMap!.high = "changed";
    input.modelDefinitions[0]!.compat.supportsDeveloperRole = true;
    const snapshot = context.service.getStoredSnapshot(created.id);
    if (snapshot?.type !== "pi-agent") throw new Error("wrong type");
    assert.equal(snapshot.modelDefinitions![0]!.thinkingLevelMap!.high, "high");
    assert.equal(snapshot.modelDefinitions![0]!.compat!.supportsDeveloperRole, false);
    context.service.save(created.id, { displayName: "Renamed", apiKey: "" });
    const reload = new UnifiedProviderConfigService(context.persistence).get(created.id);
    assert.equal(reload.type, "pi-agent");
    if (reload.type !== "pi-agent") throw new Error("wrong type");
    assert.equal(reload.modelCompat!.supportsStrictMode, false);
    assert.equal(reload.hasApiKey, true);
    assert.throws(() => context.service.save(created.id, { modelDefinitions: [{ id: "custom", contextWindow: 100, maxTokens: 101 }] }), /最大输出不能超过/);
  } finally { rmSync(context.directory, { recursive: true, force: true }); }
});

test("统一 Provider CRUD 保持顺序并正确保留或清除 API Key", () => {
  const context = createService();
  try {
    const first = context.service.create({
      type: "openai-compatible",
      displayName: "First",
      baseUrl: "https://first.example.com/v1",
      apiKey: "secret-a",
      models: ["model-a"],
    });
    const second = context.service.create({
      type: "pi-agent",
      displayName: "PI",
      enabled: true,
      apiKey: "secret-pi",
      thinkingLevel: "HIGH",
      approvedTools: [
        "Read",
        "Read",
        ...Array.from({ length: 300 }, (_, index) => `tool-${index}-${"x".repeat(300)}`),
      ],
    });

    assert.deepEqual(context.service.list().map((provider) => provider.id), [first.id, second.id]);
    assert.equal(context.service.getStored(first.id)?.apiKey, "secret-a");
    assert.equal(context.service.get(first.id)?.enabled, true);
    const disabled = context.service.save(first.id, { enabled: false });
    assert.equal(disabled.enabled, false);
    assert.equal(context.service.getStored(first.id)?.baseUrl, "https://first.example.com/v1");
    assert.equal(context.service.getStored(first.id)?.apiKey, "secret-a");
    assert.deepEqual(context.service.getStored(first.id)?.models, ["model-a"]);
    assert.equal(context.service.save(first.id, { displayName: "Renamed", apiKey: "" }).hasApiKey, true);
    assert.equal(context.service.getStored(first.id)?.apiKey, "secret-a");
    assert.equal(context.service.save(first.id, { clearApiKey: true }).hasApiKey, false);
    assert.equal(context.service.getStored(first.id)?.apiKey, undefined);
    assert.equal(context.service.getStored(second.id)?.type, "pi-agent");
    assert.equal(context.service.getStored(second.id)?.type === "pi-agent"
      ? context.service.getStored(second.id)?.thinkingLevel
      : "", "high");
    const approvedTools = context.service.getStored(second.id)?.type === "pi-agent"
      ? context.service.getStored(second.id)?.approvedTools
      : undefined;
    assert.equal(approvedTools?.length, 256);
    assert.equal(approvedTools?.[0], "Read");
    assert.equal(approvedTools?.every((item) => item.length <= 256), true);

    context.service.delete(first.id);
    assert.deepEqual(context.service.list().map((provider) => provider.id), [second.id]);
    assert.throws(() => context.service.delete(first.id), /provider_not_found/);
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("DeepSeek Harness 由 Harness 管理认证且忽略 Provider API Key", async () => {
  const context = createService();
  try {
    const provider = context.service.create({
      type: "deepseek-harness",
      displayName: "DeepSeek Harness",
      enabled: true,
      apiKey: "must-not-store",
    });

    assert.equal(provider.requiresApiKey, false);
    assert.equal(provider.hasApiKey, false);
    assert.equal(context.service.getStored(provider.id)?.apiKey, undefined);

    const saved = context.service.save(provider.id, {
      apiKey: "still-ignore",
      clearApiKey: false,
    });
    assert.equal(saved.requiresApiKey, false);
    assert.equal(saved.hasApiKey, false);
    assert.equal(context.service.getStored(provider.id)?.apiKey, undefined);

    let testedApiKey: string | undefined = "not-called";
    context.service.registerRuntimeTester("deepseek-harness", async (config) => {
      testedApiKey = config.apiKey;
      return { ok: true };
    });
    assert.deepEqual(
      await context.service.test(provider.id, { apiKey: "test-secret" }),
      { ok: true },
    );
    assert.equal(testedApiKey, undefined);
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("DSH Token 独立保存、空输入保留、显式清除且摘要不泄漏", async () => {
  const context = createService();
  try {
    const provider = context.service.create({ type: "deepseek-harness", enabled: true,
      baseUrl: "http://127.0.0.1:3080", authToken: " launch-secret ", apiKey: "ignored" });
    assert.equal(provider.type === "deepseek-harness" && provider.hasAuthToken, true);
    assert.equal(JSON.stringify(context.service.list()).includes("launch-secret"), false);
    const stored = context.service.getStored(provider.id);
    assert.equal(stored?.type === "deepseek-harness" && stored.authToken, "launch-secret");
    assert.equal(stored?.apiKey, undefined);
    context.service.save(provider.id, { authToken: "", displayName: "改名" });
    const reloaded = new UnifiedProviderConfigService(context.persistence);
    const loaded = reloaded.getStored(provider.id);
    assert.equal(loaded?.type === "deepseek-harness" && loaded.authToken, "launch-secret");
    let seen: string | undefined;
    context.service.registerRuntimeTester("deepseek-harness", async (config) => {
      seen = config.authToken; return { ok: true };
    });
    await context.service.test(provider.id, { authToken: "draft-secret" });
    assert.equal(seen, "draft-secret");
    await context.service.test(provider.id, {});
    assert.equal(seen, "launch-secret");
    const cleared = context.service.save(provider.id, { clearAuthToken: true, authToken: "ignored" });
    assert.equal(cleared.type === "deepseek-harness" && cleared.hasAuthToken, false);
    assert.throws(() => context.service.save(provider.id, { authToken: "bad\nheader" }), /invalid_deepseek_harness_token/);
    assert.throws(() => context.service.save(provider.id, { authToken: "a".repeat(16385) }), /invalid_deepseek_harness_token/);
  } finally { rmSync(context.directory, { recursive: true, force: true }); }
});

test("Codex 运行时自动默认项只从 OpenAI Compatible 中选择", () => {
  const context = createService();
  try {
    const official = context.service.create({
      type: "codex",
      displayName: "Official Codex",
    });
    const compatible = context.service.create({
      type: "openai-compatible",
      displayName: "Compatible",
      providerName: "compatible",
      baseUrl: "https://compatible.example.com/v1",
    });

    assert.equal(
      context.service.findFirstEnabledForSessionProvider("codex")?.id,
      compatible.id,
    );
    assert.equal(context.service.getStoredSnapshot(official.id)?.id, official.id);
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("Provider 模型刷新同飞并在失败时保留旧模型", async () => {
  let calls = 0;
  let resolveFetch!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    resolveFetch = resolve;
  });
  const context = createService({
    fetch: async () => {
      calls += 1;
      return pending;
    },
  });
  try {
    const provider = context.service.create({
      type: "openai-compatible",
      displayName: "Example",
      baseUrl: "https://api.example.com/v1",
      models: ["old-model"],
    });
    const first = context.service.refreshModels(provider.id);
    const second = context.service.refreshModels(provider.id);
    assert.equal(calls, 1);
    resolveFetch(Response.json({ data: [{ id: "new-model" }] }));
    const [firstResult, secondResult] = await Promise.all([first, second]);
    assert.deepEqual(firstResult?.models, ["new-model"]);
    assert.deepEqual(secondResult?.models, ["new-model"]);

    const failedContext = createService({
      fetch: async () => new Response("failed", { status: 503 }),
    });
    try {
      const failedProvider = failedContext.service.create({
        type: "openai-compatible",
        displayName: "Failed",
        baseUrl: "https://failed.example.com/v1",
        models: ["stable-model"],
      });
      assert.deepEqual(
        (await failedContext.service.refreshModels(failedProvider.id))?.models,
        ["stable-model"],
      );
    } finally {
      rmSync(failedContext.directory, { recursive: true, force: true });
    }
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("模型刷新期间的新保存不会被旧请求结果覆盖", async () => {
  let resolveFetch!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    resolveFetch = resolve;
  });
  const context = createService({ fetch: async () => pending });
  try {
    const provider = context.service.create({
      type: "openai-compatible",
      displayName: "Example",
      baseUrl: "https://api.example.com/v1",
      models: ["old-model"],
    });
    const refresh = context.service.refreshModels(provider.id);
    context.service.save(provider.id, {
      models: ["user-model"],
      defaultModel: "user-model",
      modelsSource: "manual",
    });
    resolveFetch(Response.json({ data: [{ id: "stale-remote-model" }] }));

    assert.deepEqual((await refresh)?.models, ["user-model"]);
    assert.deepEqual(context.service.get(provider.id)?.models, ["user-model"]);
    assert.equal(context.service.get(provider.id)?.modelsSource, "manual");
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("模型刷新期间删除 Provider 不会让旧请求恢复已删除配置", async () => {
  let resolveFetch!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    resolveFetch = resolve;
  });
  const context = createService({ fetch: async () => pending });
  try {
    const provider = context.service.create({
      type: "openai-compatible",
      displayName: "Example",
      baseUrl: "https://api.example.com/v1",
      models: ["old-model"],
    });
    const refresh = context.service.refreshModels(provider.id);
    context.service.delete(provider.id);
    resolveFetch(Response.json({ data: [{ id: "stale-model" }] }));

    assert.equal(await refresh, undefined);
    assert.equal(context.service.get(provider.id), undefined);
    assert.deepEqual(context.service.list(), []);
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("DeepSeek Harness 运行时探针测试草稿时不合并历史密钥", async () => {
  const context = createService();
  try {
    const provider = context.service.create({
      type: "deepseek-harness",
      displayName: "DeepSeek",
      command: "dsh-old",
      apiKey: "stored-secret",
    });
    let received: unknown;
    context.service.registerRuntimeTester("deepseek-harness", async (config) => {
      received = config;
      return { ok: true, version: "1.2.3" };
    });

    assert.deepEqual(
      await context.service.test(provider.id, { command: "dsh-new", apiKey: "" }),
      { ok: true, version: "1.2.3" },
    );
    assert.equal((received as { command?: string }).command, "dsh-new");
    assert.equal((received as { apiKey?: string }).apiKey, undefined);
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("DeepSeek Harness 使用 Provider-specific 模型刷新且不携带密钥", async () => {
  const context = createService();
  const calls: Array<{ id: string; baseUrl?: string; apiKey?: string }> = [];
  try {
    const first = context.service.create({
      type: "deepseek-harness",
      displayName: "DeepSeek A",
      baseUrl: "http://127.0.0.1:3080",
      apiKey: "key-a",
      enabled: true,
      models: ["old-a"],
    });
    const second = context.service.create({
      type: "deepseek-harness",
      displayName: "DeepSeek B",
      baseUrl: "http://192.168.1.10:3080",
      apiKey: "key-b",
      enabled: true,
      models: ["old-b"],
    });

    context.service.registerModelRefresher("deepseek-harness", async (provider) => {
      calls.push({ id: provider.id, baseUrl: provider.baseUrl, apiKey: provider.apiKey });
      return provider.id === first.id ? ["deepseek-v4-flash"] : ["deepseek-v4-pro"];
    });

    const [firstResult, secondResult] = await Promise.all([
      context.service.refreshModels(first.id),
      context.service.refreshModels(second.id),
    ]);
    assert.deepEqual(firstResult?.models, ["deepseek-v4-flash"]);
    assert.deepEqual(secondResult?.models, ["deepseek-v4-pro"]);
    assert.deepEqual(calls, [
      { id: first.id, baseUrl: "http://127.0.0.1:3080", apiKey: undefined },
      { id: second.id, baseUrl: "http://192.168.1.10:3080", apiKey: undefined },
    ]);
    assert.equal(context.service.get(first.id)?.modelsSource, "remote");
    assert.equal(context.service.get(second.id)?.modelsSource, "remote");
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("Provider-specific 模型刷新失败时保留旧模型", async () => {
  const context = createService();
  try {
    const provider = context.service.create({
      type: "deepseek-harness",
      displayName: "DeepSeek",
      baseUrl: "http://127.0.0.1:3080",
      enabled: true,
      models: ["stable-model"],
    });
    context.service.registerModelRefresher("deepseek-harness", async () => {
      throw new Error("remote_unavailable");
    });

    assert.deepEqual(
      (await context.service.refreshModels(provider.id))?.models,
      ["stable-model"],
    );
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("统一 Provider 数量限制避免配置文件无界增长", () => {
  const context = createService();
  try {
    for (let index = 0; index < 64; index += 1) {
      context.service.create({
        type: "pi-agent",
        displayName: `PI ${index}`,
      });
    }
    assert.equal(context.service.list().length, 64);
    assert.throws(
      () => context.service.create({ type: "pi-agent" }),
      /provider_limit_reached/,
    );
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("宿主机级 CLI（antigravity / deveco-code）禁止重复创建多个模型源但保留历史重复项，HTTP 返回 409", async () => {
  const context = createService();
  try {
    // 1) 创建第 1 个 antigravity 与 deveco-code 成功，第 2 个抛出 provider_singleton_exists
    const agy1 = context.service.create({ type: "antigravity", displayName: "Antigravity CLI" });
    assert.equal(agy1.type, "antigravity");
    assert.throws(
      () => context.service.create({ type: "antigravity", displayName: "Antigravity CLI 2" }),
      /provider_singleton_exists/,
    );

    const deveco1 = context.service.create({ type: "deveco-code", displayName: "DevEco Code" });
    assert.equal(deveco1.type, "deveco-code");
    assert.throws(
      () => context.service.create({ type: "deveco-code", displayName: "DevEco Code 2" }),
      /provider_singleton_exists/,
    );

    // 2) HTTP POST /providers 映射 provider_singleton_exists 为 409 中文提示
    const req = Readable.from([JSON.stringify({ type: "antigravity", displayName: "重复 AGY" })]) as unknown as http.IncomingMessage;
    let statusCode = 0;
    let rawBody = "";
    const res = {
      writeHead(code: number) { statusCode = code; return this; },
      end(chunk?: string) { if (chunk) rawBody += chunk; },
      setHeader() {},
    } as unknown as http.ServerResponse;
    const handled = await handleProviderRoutes(
      {
        req,
        res,
        url: "/providers",
        requestUrl: new URL("http://127.0.0.1:8787/providers"),
        pathname: "/providers",
        method: "POST",
        authorizedAsUser: true,
        authorizedAsAdmin: true,
      },
      {
        unifiedProviderService: context.service,
        config: { piAgentRuntimeDir: context.directory },
      } as unknown as GatewayRouteDeps,
    );
    assert.equal(handled, true);
    assert.equal(statusCode, 409);
    const parsed = JSON.parse(rawBody) as { error?: string; message?: string };
    assert.equal(parsed.error, "provider_singleton_exists");
    assert.match(parsed.message ?? "", /仅支持添加一个模型源/);

    // 3) 若历史配置文件已存在多条同类型记录，加载时不会强删，仍完整保留，但继续新增仍被拦截
    const legacyDir = mkdtempSync(path.join(tmpdir(), "rcodex-singleton-legacy-"));
    try {
      const persistence = new GatewayPersistence(legacyDir);
      persistence.saveProviderConfigs([
        { id: "agy-legacy-1", type: "antigravity", displayName: "AGY 1", enabled: true, models: [], defaultModel: "", modelsSource: "manual", updatedAt: "2026-12-01T00:00:00.000Z", order: 0 },
        { id: "agy-legacy-2", type: "antigravity", displayName: "AGY 2", enabled: true, models: [], defaultModel: "", modelsSource: "manual", updatedAt: "2026-12-02T00:00:00.000Z", order: 1 },
      ]);
      const reloaded = new UnifiedProviderConfigService(persistence);
      assert.equal(reloaded.list().filter((p) => p.type === "antigravity").length, 2);
      assert.throws(() => reloaded.create({ type: "antigravity" }), /provider_singleton_exists/);
    } finally {
      rmSync(legacyDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("deveco-code 保存时可以带回模型列表与默认模型，但拒绝非法宿主字段", () => {
  const context = createService();
  try {
    const created = context.service.create({
      type: "deveco-code",
      displayName: "DevEco Code",
      enabled: true,
    });
    const saved = context.service.save(created.id, {
      type: "deveco-code",
      displayName: "DevEco Code",
      models: ["deveco/DeepSeek-V4.1-Flash-1017", "deveco/GLM-5.3"],
      defaultModel: "deveco/GLM-5.3",
    });
    assert.deepEqual(saved.models, ["deveco/DeepSeek-V4.1-Flash-1017", "deveco/GLM-5.3"]);
    assert.equal(saved.defaultModel, "deveco/GLM-5.3");
    assert.throws(
      () => context.service.save(created.id, { baseUrl: "https://example.invalid/v1" }),
      /deveco_code_config_field_unsupported/,
    );
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("antigravity 支持保存/刷新常用模型与默认模型（允许显式留空且不强填 models[0]），非法字段仍受限", async () => {
  const context = createService();
  try {
    // 1) 创建 AGY 携带 models 但不传 defaultModel：defaultModel 保持 ""，绝不强行回填 models[0]
    const agy = context.service.create({
      type: "antigravity",
      displayName: "Antigravity CLI",
      models: ["gemini-2.5-pro", "claude-sonnet-4-5"],
      modelsSource: "manual",
    });
    assert.deepEqual(agy.models, ["gemini-2.5-pro", "claude-sonnet-4-5"]);
    assert.equal(agy.defaultModel, "");
    assert.equal(agy.modelsSource, "manual");

    // 重载持久化不回填 defaultModel
    const reloadedAfterCreate = new UnifiedProviderConfigService(context.persistence);
    assert.equal(reloadedAfterCreate.get(agy.id)?.defaultModel, "");
    assert.deepEqual(reloadedAfterCreate.get(agy.id)?.models, ["gemini-2.5-pro", "claude-sonnet-4-5"]);

    // 2) 非法宿主字段继续拒绝
    for (const invalidInput of [
      { baseUrl: "https://example.invalid/v1" },
      { apiKey: "sk-secret" },
      { clearApiKey: true },
    ]) {
      assert.throws(
        () => context.service.save(agy.id, invalidInput),
        /antigravity_config_field_unsupported/,
      );
    }

    // 3) 设为明确默认并保存；随后允许显式传 "" 清空恢复跟随 CLI 默认，并支持同时裁剪列表
    const withDefault = context.service.save(agy.id, { defaultModel: "claude-sonnet-4-5" });
    assert.equal(withDefault.defaultModel, "claude-sonnet-4-5");
    const cleared = context.service.save(agy.id, {
      models: ["gemini-2.5-pro"],
      defaultModel: "",
    });
    assert.deepEqual(cleared.models, ["gemini-2.5-pro"]);
    assert.equal(cleared.defaultModel, "");

    // 4) refreshModels 支持 AGY 并发去重，不覆盖用户清空的 defaultModel，且 CLI 异常不破坏旧配置
    let discoverCalls = 0;
    context.service.registerModelRefresher("antigravity", async () => {
      discoverCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return ["gemini-2.5-pro", "gemini-2.5-flash", "claude-sonnet-4-5"];
    });
    const [r1, r2] = await Promise.all([
      context.service.refreshModels(agy.id),
      context.service.refreshModels(agy.id),
    ]);
    assert.equal(discoverCalls, 1);
    assert.deepEqual(r1?.models, ["gemini-2.5-pro", "gemini-2.5-flash", "claude-sonnet-4-5"]);
    assert.deepEqual(r2?.models, ["gemini-2.5-pro", "gemini-2.5-flash", "claude-sonnet-4-5"]);
    assert.equal(r1?.defaultModel, "");
    assert.equal(r1?.modelsSource, "remote");

    // 设置默认后再刷新，仍保留已设默认
    context.service.save(agy.id, { defaultModel: "claude-sonnet-4-5" });
    context.service.registerModelRefresher("antigravity", async () => ["gemini-2.5-flash"]);
    const afterExplicitDefaultRefresh = await context.service.refreshModels(agy.id);
    assert.deepEqual(afterExplicitDefaultRefresh?.models, ["gemini-2.5-flash"]);
    assert.equal(afterExplicitDefaultRefresh?.defaultModel, "claude-sonnet-4-5");

    // 失败时明确抛错且不清空旧配置
    context.service.registerModelRefresher("antigravity", async () => {
      throw new Error("antigravity_not_logged_in");
    });
    await assert.rejects(
      () => context.service.refreshModels(agy.id),
      /antigravity_not_logged_in/,
    );
    assert.deepEqual(context.service.get(agy.id)?.models, ["gemini-2.5-flash"]);
    assert.equal(context.service.get(agy.id)?.defaultModel, "claude-sonnet-4-5");

    // HTTP POST /providers/:id/refresh-models 返回明确中文提示且 GET /providers 不触发探针
    let routeDiscoverCalls = 0;
    context.service.registerModelRefresher("antigravity", async () => {
      routeDiscoverCalls += 1;
      throw new Error("antigravity_not_installed");
    });
    let getStatusCode = 0;
    let getBody = "";
    await handleProviderRoutes(
      {
        req: { headers: {} } as http.IncomingMessage,
        res: {
          setHeader() {},
          end(chunk?: string) {
            getBody = String(chunk ?? "");
          },
          get statusCode() {
            return getStatusCode;
          },
          set statusCode(code: number) {
            getStatusCode = code;
          },
          writeHead(code: number) {
            getStatusCode = code;
          },
        } as unknown as http.ServerResponse,
        url: "/providers",
        pathname: "/providers",
        requestUrl: new URL("http://127.0.0.1/providers"),
        method: "GET",
        authorizedAsUser: true,
        authorizedAsAdmin: true,
      },
      {
        unifiedProviderService: context.service,
        config: { piAgentRuntimeDir: context.directory },
      } as unknown as GatewayRouteDeps,
    );
    assert.equal(getStatusCode, 200);
    assert.equal(routeDiscoverCalls, 0);
    assert.ok(JSON.parse(getBody));

    let refreshStatus = 0;
    let refreshBody = "";
    await handleProviderRoutes(
      {
        req: { headers: {} } as http.IncomingMessage,
        res: {
          setHeader() {},
          end(chunk?: string) {
            refreshBody = String(chunk ?? "");
          },
          get statusCode() {
            return refreshStatus;
          },
          set statusCode(code: number) {
            refreshStatus = code;
          },
          writeHead(code: number) {
            refreshStatus = code;
          },
        } as unknown as http.ServerResponse,
        url: `/providers/${agy.id}/refresh-models`,
        pathname: `/providers/${agy.id}/refresh-models`,
        requestUrl: new URL(`http://127.0.0.1/providers/${agy.id}/refresh-models`),
        method: "POST",
        authorizedAsUser: true,
        authorizedAsAdmin: true,
      },
      {
        unifiedProviderService: context.service,
        config: { piAgentRuntimeDir: context.directory },
      } as unknown as GatewayRouteDeps,
    );
    assert.equal(routeDiscoverCalls, 1);
    assert.equal(refreshStatus, 503);
    assert.equal((JSON.parse(refreshBody) as { error?: string }).error, "antigravity_not_installed");
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("Claude 官方模型经运行时刷新，自定义地址仍按地址读取，失败不改旧配置", async () => {
  const context = createService({ fetch: async () => Response.json({ data: [{ id: "proxy-model" }] }) });
  try {
    let fail = false;
    context.service.registerModelRefresher("claude-code", async () => {
      if (fail) throw new Error("claude_models_timeout");
      return ["claude-opus-5-5"];
    });
    const official = context.service.create({ type: "claude-code", displayName: "官方", enabled: true });
    assert.deepEqual((await context.service.refreshModels(official.id))?.models, ["claude-opus-5-5"]);
    fail = true;
    await assert.rejects(context.service.refreshModels(official.id), /claude_models_timeout/);
    assert.deepEqual(context.service.getStoredSnapshot(official.id)?.models, ["claude-opus-5-5"]);
    const proxy = context.service.create({
      type: "claude-code", displayName: "中转", enabled: true, baseUrl: "https://proxy.example.com",
    });
    assert.deepEqual((await context.service.refreshModels(proxy.id))?.models, ["proxy-model"]);
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});
