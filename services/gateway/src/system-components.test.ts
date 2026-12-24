import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MemoryBridgeService } from "./memory-bridge/memory-bridge-service.js";
import { handleSystemComponentsRoute } from "./memory-bridge/system-components-route.js";
import {
  maskApiKey,
  SystemComponentsStore,
  SystemComponentValidationError,
  validateAndNormalizeOpenVikingBaseUrl,
} from "./memory-bridge/system-components-store.js";

function createMockFetch(routes: {
  healthy?: boolean;
  version?: string;
  authStatus?: number;
  failHealth?: Error;
}): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const parsed = new URL(url);
    if (parsed.pathname === "/health") {
      if (routes.failHealth) throw routes.failHealth;
      return new Response(
        JSON.stringify({
          status: routes.healthy === false ? "error" : "ok",
          healthy: routes.healthy !== false,
          version: routes.version ?? "0.5.7",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (parsed.pathname === "/api/v1/fs/ls") {
      const status = routes.authStatus ?? 200;
      return new Response(JSON.stringify({ status: status === 200 ? "ok" : "error" }), {
        status,
        headers: { "content-type": "application/json" },
      });
    }
    if (parsed.pathname === "/api/v1/search/find") {
      return new Response(JSON.stringify({ status: "ok", result: { memories: [], resources: [] } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    void init;
    return new Response(JSON.stringify({ status: "ok", result: {} }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

test("SystemComponentsStore 优先级（UI > ENV）、0600 权限、URL 校验与密钥脱敏", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-syscomp-"));
  try {
    const store = new SystemComponentsStore(dataDir, {
      enabled: true,
      baseUrl: "http://127.0.0.1:1933",
      apiKey: "env-secret-token-1234",
      requestTimeoutMs: 1_500,
      circuitFailureThreshold: 3,
      circuitCooldownMs: 30_000,
    });

    // 1. 未保存 UI 配置时，回落环境变量且 source === "env"
    const initial = await store.resolveOpenVikingState();
    assert.equal(initial.source, "env");
    assert.equal(initial.config.enabled, true);
    assert.equal(initial.config.baseUrl, "http://127.0.0.1:1933");
    assert.equal(initial.config.apiKey, "env-secret-token-1234");

    // 2. 脱敏输出绝不含明文
    const masked = maskApiKey("env-secret-token-1234");
    assert.equal(masked.hasApiKey, true);
    assert.equal(masked.apiKeyMasked, "env****1234");

    // 3. URL 安全校验
    assert.equal(
      validateAndNormalizeOpenVikingBaseUrl("http://127.0.0.1:1933/"),
      "http://127.0.0.1:1933",
    );
    assert.throws(
      () => validateAndNormalizeOpenVikingBaseUrl("ftp://127.0.0.1:1933"),
      SystemComponentValidationError,
    );
    assert.throws(
      () => validateAndNormalizeOpenVikingBaseUrl("http://user:pass@127.0.0.1:1933"),
      SystemComponentValidationError,
    );
    assert.throws(
      () => validateAndNormalizeOpenVikingBaseUrl("http://127.0.0.1:1933?foo=bar"),
      SystemComponentValidationError,
    );

    // 4. 保存 UI 配置后持久化至 system-components.json（0600），且覆盖 env 优先级
    const saved = await store.saveOpenVikingConfig({
      enabled: true,
      baseUrl: "http://192.168.1.50:1933/",
      apiKey: "ui-override-key-9876",
      requestTimeoutMs: 2_000,
      circuitFailureThreshold: 5,
      circuitCooldownMs: 45_000,
    });
    assert.equal(saved.source, "ui");
    assert.equal(saved.config.baseUrl, "http://192.168.1.50:1933");
    assert.equal(saved.config.apiKey, "ui-override-key-9876");
    assert.equal(saved.config.requestTimeoutMs, 2_000);

    const stat = await fs.stat(path.join(dataDir, "system-components.json"));
    assert.equal(stat.mode & 0o777, 0o600);

    // 5. 不传 apiKey 时保留现有密钥；传 clearApiKey 时清空
    const kept = await store.saveOpenVikingConfig({ enabled: true, requestTimeoutMs: 1_800 });
    assert.equal(kept.config.apiKey, "ui-override-key-9876");

    const cleared = await store.saveOpenVikingConfig({ clearApiKey: true });
    assert.equal(cleared.config.apiKey, undefined);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("MemoryBridgeService 运行时热更新配置、重置熔断器及测试连接不影响运行态熔断", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-hotcfg-"));
  let failHealth: Error | undefined = new Error("connect ECONNREFUSED 127.0.0.1:1933");
  let authStatus = 200;
  try {
    const fetchImpl = createMockFetch({
      version: "0.5.7",
      get authStatus() {
        return authStatus;
      },
      get failHealth() {
        return failHealth;
      },
    } as unknown as Parameters<typeof createMockFetch>[0]);

    // 用可控 mock fetch
    const dynamicFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const parsed = new URL(url);
      if (parsed.pathname === "/health") {
        if (failHealth) throw failHealth;
        return new Response(
          JSON.stringify({ status: "ok", healthy: true, version: "0.5.7" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (parsed.pathname === "/api/v1/fs/ls") {
        return new Response(JSON.stringify({ status: authStatus === 200 ? "ok" : "error" }), {
          status: authStatus,
          headers: { "content-type": "application/json" },
        });
      }
      void init;
      return new Response(JSON.stringify({ status: "ok", result: {} }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    void fetchImpl;

    const bridge = new MemoryBridgeService({
      dataDir,
      openViking: {
        enabled: false,
        requestTimeoutMs: 1_500,
        circuitFailureThreshold: 2,
        circuitCooldownMs: 30_000,
      },
      fetchImpl: dynamicFetch,
    });
    await bridge.initialize();

    const initSnap = await bridge.getOpenVikingSnapshot({ probe: false });
    assert.equal(initSnap.config.enabled, false);
    assert.equal(initSnap.config.source, "default");
    assert.equal(initSnap.runtime.status, "disabled");
    assert.equal(bridge.mode(), "fallback");

    // 1. 启用但服务不可达：不阻断保存，立即标示 degraded + lastError
    const degradedSnap = await bridge.updateOpenVikingConfig({
      enabled: true,
      baseUrl: "http://127.0.0.1:1933",
      apiKey: "secret-key-0001",
    });
    assert.equal(degradedSnap.config.enabled, true);
    assert.equal(degradedSnap.config.hasApiKey, true);
    assert.equal(degradedSnap.config.apiKeyMasked, "sec****0001");
    assert.equal(degradedSnap.runtime.status, "degraded");
    assert.match(degradedSnap.runtime.lastError ?? "", /网络不通/);

    // 2. 服务恢复后：保存新配置热生效，无需重启 Gateway 即转为 healthy + 版本号 + studioUrl
    failHealth = undefined;
    const healthySnap = await bridge.updateOpenVikingConfig({
      enabled: true,
      baseUrl: "http://127.0.0.1:1933",
    });
    assert.equal(healthySnap.runtime.status, "healthy");
    assert.equal(healthySnap.runtime.version, "0.5.7");
    assert.equal(healthySnap.runtime.studioUrl, "http://127.0.0.1:1933/studio/");
    assert.equal(bridge.mode(), "openviking");

    // 3. 测试错误密钥返回 auth_failed，且不影响当前已启用客户端的 healthy 状态
    authStatus = 401;
    const badAuthTest = await bridge.testOpenVikingConnection({
      baseUrl: "http://127.0.0.1:1933",
      apiKey: "wrong-key",
    });
    assert.equal(badAuthTest.ok, false);
    assert.equal(badAuthTest.code, "auth_failed");
    assert.equal(bridge.mode(), "openviking");

    authStatus = 200;
    const okTest = await bridge.testOpenVikingConnection({
      baseUrl: "http://127.0.0.1:1933",
    });
    assert.equal(okTest.ok, true);
    assert.equal(okTest.version, "0.5.7");

    // 4. 新建实例启动 initialize() 自动加载 system-components.json（UI 配置 > env）
    const restartedBridge = new MemoryBridgeService({
      dataDir,
      openViking: {
        enabled: true,
        baseUrl: "http://10.0.0.9:1933",
        requestTimeoutMs: 1_500,
        circuitFailureThreshold: 3,
        circuitCooldownMs: 30_000,
      },
      fetchImpl: dynamicFetch,
    });
    await restartedBridge.initialize();
    const restartedSnap = await restartedBridge.getOpenVikingSnapshot({ probe: false });
    assert.equal(restartedSnap.config.source, "ui");
    assert.equal(restartedSnap.config.baseUrl, "http://127.0.0.1:1933");
    assert.equal(restartedSnap.config.hasApiKey, true);

    bridge.dispose();
    restartedBridge.dispose();
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("handleSystemComponentsRoute 鉴权隔离、脱敏输出与保存/测试路由闭环", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sysroute-"));
  try {
    const bridge = new MemoryBridgeService({
      dataDir,
      openViking: {
        enabled: true,
        baseUrl: "http://127.0.0.1:1933",
        apiKey: "super-secret-value-xyz",
        requestTimeoutMs: 1_500,
        circuitFailureThreshold: 3,
        circuitCooldownMs: 30_000,
      },
      fetchImpl: createMockFetch({ version: "0.5.7" }),
    });
    await bridge.initialize();

    // 1. 非用户态（如 Board Widget Token）严禁访问系统组件配置
    const unauth = await handleSystemComponentsRoute(
      {
        method: "GET",
        pathname: "/console-api/system/components",
        searchParams: new URLSearchParams(),
        authorizedAsUser: false,
        readBody: async () => ({}),
      },
      bridge,
    );
    assert.equal(unauth?.statusCode, 401);

    // 2. GET 响应仅含掩码，绝不出现明文密钥
    const getResp = await handleSystemComponentsRoute(
      {
        method: "GET",
        pathname: "/console-api/system/components",
        searchParams: new URLSearchParams(),
        authorizedAsUser: true,
        readBody: async () => ({}),
      },
      bridge,
    );
    assert.equal(getResp?.statusCode, 200);
    const serialized = JSON.stringify(getResp?.body);
    assert.equal(serialized.includes("super-secret-value-xyz"), false);
    assert.match(serialized, /sup\*\*\*\*-xyz/);

    // 3. PUT 保存无效 URL 返回 400
    const badPut = await handleSystemComponentsRoute(
      {
        method: "PUT",
        pathname: "/console-api/system/components/openviking",
        searchParams: new URLSearchParams(),
        authorizedAsUser: true,
        readBody: async () => ({ enabled: true, baseUrl: "not-a-url" }),
      },
      bridge,
    );
    assert.equal(badPut?.statusCode, 400);

    // 4. POST test 成功返回 version 与 latencyMs
    const testResp = await handleSystemComponentsRoute(
      {
        method: "POST",
        pathname: "/console-api/system/components/openviking/test",
        searchParams: new URLSearchParams(),
        authorizedAsUser: true,
        readBody: async () => ({ baseUrl: "http://127.0.0.1:1933" }),
      },
      bridge,
    );
    assert.equal(testResp?.statusCode, 200);
    assert.equal((testResp?.body as { ok: boolean }).ok, true);

    bridge.dispose();
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

const presetsRequest = {
  pathname: "/console-api/system/components/openviking/install-presets",
  method: "GET",
  searchParams: new URLSearchParams(),
  authorizedAsUser: true,
  readBody: async () => assert.fail("安装预设不应读取请求体"),
};

test("安装预设在鉴权和方法检查前不读取模型商", async () => {
  const read = () => assert.fail("不应读取配置");
  const call = (changes: Partial<typeof presetsRequest>) =>
    handleSystemComponentsRoute({ ...presetsRequest, ...changes }, undefined, read);
  assert.equal((await call({ authorizedAsUser: false }))?.statusCode, 401);
  assert.equal((await call({ method: "POST" }))?.statusCode, 405);
});

test("安装预设仅返回启用的兼容模型商公开字段，去重限量且不泄露凭据", async () => {
  const models = Array.from({ length: 51 }, (_, i) => "model-" + i);
  const provider = {
    type: "openai-compatible" as const, id: "p1", displayName: "模型商", providerName: "p1",
    enabled: true, apiKey: "sk-private", baseUrl: "https://user:pass@EXAMPLE.org:9443/v1?key=sk-private#token",
    defaultModel: "model-0", models: [" ", " model-0 ", ...models],
    modelsSource: "manual" as const, updatedAt: "", order: 0,
  };
  const response = await handleSystemComponentsRoute(presetsRequest, undefined, () => [
    provider,
    { ...provider, enabled: false },
    { ...provider, type: "codex" },
    { ...provider, baseUrl: "ftp://example.org" },
    { ...provider, baseUrl: "https://[" },
    { ...provider, baseUrl: "https://example.org/sk-private/v1" },
    { ...provider, voucherMeta: { mode: "trial_encrypted", expiresAt: "2099-01-01" } },
  ]);
  assert.equal(response?.statusCode, 200);
  assert.doesNotMatch(JSON.stringify(response?.body), /sk-private|user:pass|#token|"(apiKey|authToken|secret)"/);
  assert.deepEqual(response?.body, {
    ok: true,
    defaults: {
      port: 1933, image: "openviking/openviking:latest", llmModelPlaceholder: "gpt-4o-mini",
      embeddingModelPlaceholder: "text-embedding-3-small", apiKeyPlaceholder: "<替换为你的模型 API Key>",
    },
    providers: [{
      providerId: "p1", name: "模型商", type: "openai-compatible",
      baseUrl: "https://example.org:9443/v1", defaultModel: "model-0", models: models.slice(0, 50),
    }],
  });
});
