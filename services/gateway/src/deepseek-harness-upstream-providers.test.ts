import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type http from "node:http";
import test from "node:test";
import { Readable } from "node:stream";
import { DeepSeekHarnessRemoteRuntimeClient } from "./deepseek-harness-remote-runtime-client.js";
import { DeepSeekHarnessRuntimeClient } from "./deepseek-harness-runtime-client.js";
import { handleDshUpstreamProvidersRoute } from "./deepseek-harness-upstream-providers-route.js";
import {
  DeepSeekHarnessUpstreamProvidersService,
  DshUpstreamProviderError,
} from "./deepseek-harness-upstream-providers.js";
import type { GatewayConfig } from "./config.js";
import type {
  DeepSeekHarnessProviderConfig,
  OpenAiCompatibleProviderConfig,
  ProviderConfigSummary,
  StoredProviderConfig,
} from "./provider-config.js";

const GATEWAY_CONFIG = { dataDirectory: "/tmp/rcodex-dsh-upstream-test" } as GatewayConfig;

function createHarnessConfig(overrides: Partial<DeepSeekHarnessProviderConfig> = {}): DeepSeekHarnessProviderConfig {
  return {
    id: "dsh-main",
    type: "deepseek-harness",
    displayName: "DSH 远程实例",
    enabled: true,
    baseUrl: "http://127.0.0.1:3080",
    authToken: "dsh-secret-token-xyz",
    command: "dsh",
    models: ["deepseek-chat"],
    defaultModel: "deepseek-chat",
    modelsSource: "remote",
    updatedAt: "2026-12-10T07:00:00.000Z",
    order: 0,
    ...overrides,
  };
}

function createCompatConfig(overrides: Partial<OpenAiCompatibleProviderConfig> = {}): OpenAiCompatibleProviderConfig {
  return {
    id: "my-openrouter_01",
    type: "openai-compatible",
    providerName: "my-openrouter_01",
    displayName: "OpenRouter 中转",
    enabled: true,
    baseUrl: "https://openrouter.example/v1",
    apiKey: "sk-live-secret-998877",
    models: ["deepseek/deepseek-r1", "anthropic/claude-sonnet-4"],
    defaultModel: "deepseek/deepseek-r1",
    modelsSource: "remote",
    updatedAt: "2026-12-10T07:00:00.000Z",
    order: 1,
    ...overrides,
  };
}

interface MockDshState {
  writable: boolean;
  validToken: string;
  validCookie: string;
  revisionByNs: Record<string, number>;
  piAiProviders: Record<string, Record<string, unknown>>;
  piAiBaseProviders: Record<string, Record<string, unknown>>;
  deepseekUser: Record<string, unknown>;
  deepseekBase: Record<string, unknown>;
  credentials: Record<string, string>;
  activeRoutes: string[];
  rpcCalls: Array<{ method: string; args: Record<string, unknown> }>;
  failNextCredSet?: boolean;
  failAuthAlways?: boolean;
  forceExpireCookieOnce?: boolean;
  forceConflictOnce?: boolean;
  hangNextRpc?: boolean;
}

function createMockDshFetch(state: MockDshState): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(url);
    if (parsed.pathname === "/" && (init?.method ?? "GET") === "GET") {
      const token = parsed.searchParams.get("token");
      if (state.failAuthAlways || token !== state.validToken) {
        return new Response("Unauthorized", { status: 401 });
      }
      return new Response(null, {
        status: 303,
        headers: {
          "set-cookie": `${state.validCookie}; Path=/; HttpOnly; Max-Age=3600`,
        },
      });
    }

    const headers = new Headers(init?.headers);
    const cookie = headers.get("cookie") ?? "";
    if (state.forceExpireCookieOnce) {
      state.forceExpireCookieOnce = false;
      return new Response("Expired", { status: 401 });
    }
    if (!cookie.includes(state.validCookie)) {
      return new Response("Unauthorized", { status: 401 });
    }

    if (state.hangNextRpc) {
      state.hangNextRpc = false;
      return await new Promise<Response>((_resolve, reject) => {
        const timer = setTimeout(() => {
          const err = new Error("The operation timed out");
          err.name = "TimeoutError";
          reject(err);
        }, 400);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          const err = new Error("The operation was aborted");
          err.name = "TimeoutError";
          reject(err);
        }, { once: true });
      });
    }

    const method = parsed.pathname.replace(/^\/api\//, "");
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      rpcId: string;
      method: string;
      payload?: { args?: Record<string, unknown> };
    };
    const args = body.payload?.args ?? {};
    state.rpcCalls.push({ method, args });

    const ok = (value: unknown) =>
      Response.json({ rpcId: body.rpcId, result: { ok: true, value } });
    const fail = (code: string, message: string) =>
      Response.json({ rpcId: body.rpcId, result: { ok: false, error: { code, message } } });

    if (method === "session/modelCatalog") {
      return ok({
        groups: [
          {
            id: "pi-ai",
            models: Object.entries(state.piAiProviders).flatMap(([route, prof]) =>
              (Array.isArray(prof.models) ? prof.models : []).map((m) => ({
                id: `${route}/${(m as { id: string }).id}`,
                name: (m as { id: string }).id,
              })),
            ),
          },
        ],
      });
    }

    if (method === "llm/listProviders") {
      const list = state.activeRoutes.map((id) => ({ id, name: id }));
      for (const route of Object.keys(state.piAiProviders)) {
        if (!state.activeRoutes.includes(route)) list.push({ id: route, name: route });
      }
      return ok(list);
    }

    if (method === "llm/listConfigurableProviders") {
      const rows: Array<Record<string, unknown>> = [
        {
          provider: "deepseek-account",
          displayName: "DeepSeek 账号",
          settingsNs: "",
          settingsPath: [],
        },
        {
          provider: "deepseek-official",
          displayName: "DeepSeek 官方",
          settingsNs: "llm-deepseek",
          settingsPath: [],
          declared: false,
          defaultBaseURL: "https://api.deepseek.com",
          nativeAuth: { env: ["DEEPSEEK_API_KEY"], oauth: false },
        },
        {
          provider: "openai",
          displayName: "OpenAI (内置)",
          settingsNs: "llm-pi-ai",
          settingsPath: ["providers", "openai"],
          declared: false,
        },
      ];
      for (const [route, prof] of Object.entries(state.piAiProviders)) {
        if (route === "openai") continue;
        rows.push({
          provider: route,
          displayName: typeof prof.displayName === "string" ? prof.displayName : route,
          settingsNs: "llm-pi-ai",
          settingsPath: ["providers", route],
          declared: !Object.hasOwn(state.piAiBaseProviders, route),
        });
      }
      return ok(rows);
    }

    if (method === "settings/describe") {
      const piAiValue = {
        providers: {
          ...structuredClone(state.piAiBaseProviders),
          ...structuredClone(state.piAiProviders),
        },
      };
      const piAiUser = { providers: structuredClone(state.piAiProviders) };
      const piAiBase = { providers: structuredClone(state.piAiBaseProviders) };
      return ok({
        writable: state.writable,
        hasDocument: true,
        namespaces: [
          {
            ns: "llm-deepseek",
            value: { ...state.deepseekBase, ...state.deepseekUser },
            base: state.deepseekBase,
            user: state.deepseekUser,
            revision: state.revisionByNs["llm-deepseek"] ?? 1,
          },
          {
            ns: "llm-pi-ai",
            value: piAiValue,
            base: piAiBase,
            user: piAiUser,
            revision: state.revisionByNs["llm-pi-ai"] ?? 1,
          },
        ],
      });
    }

    if (method === "credentials/describe") {
      const refs = Array.isArray(args.refs) ? (args.refs as string[]) : [];
      const res: Record<string, unknown> = {};
      for (const ref of refs) {
        const val = state.credentials[ref];
        res[ref] = val
          ? {
              configured: true,
              writable: true,
              masked: `${val.slice(0, 3)}****${val.slice(-4)}`,
            }
          : { configured: false, writable: true };
      }
      return ok(res);
    }

    if (method === "credentials/set") {
      if (state.failNextCredSet) {
        state.failNextCredSet = false;
        return fail("credentials/write-failed", "凭证存储失败");
      }
      state.credentials[String(args.ref)] = String(args.value);
      return ok(undefined);
    }

    if (method === "credentials/unset") {
      delete state.credentials[String(args.ref)];
      return ok(undefined);
    }

    if (method === "settings/mutate") {
      if (!state.writable) return fail("settings/read-only", "只读模式");
      const ns = String(args.ns);
      const currentRev = state.revisionByNs[ns] ?? 1;
      if (state.forceConflictOnce) {
        state.forceConflictOnce = false;
        return fail("settings/conflict", "revision mismatch");
      }
      if (args.expectedRevision !== undefined && args.expectedRevision !== currentRev) {
        return fail("settings/conflict", "revision mismatch");
      }
      const ops = Array.isArray(args.ops)
        ? (args.ops as Array<{ op: "set" | "unset"; path: string[]; value?: unknown }>)
        : [];
      if (ns === "llm-pi-ai") {
        for (const op of ops) {
          if (op.path[0] === "providers" && op.path.length === 2) {
            const routeId = op.path[1]!;
            if (op.op === "set") {
              state.piAiProviders[routeId] = structuredClone(op.value) as Record<string, unknown>;
            } else {
              delete state.piAiProviders[routeId];
            }
          } else if (op.path[0] === "providers" && op.path.length === 3) {
            const routeId = op.path[1]!;
            const field = op.path[2]!;
            const target = (state.piAiProviders[routeId] ??= {});
            if (op.op === "set") target[field] = structuredClone(op.value);
            else delete target[field];
          }
        }
        state.revisionByNs[ns] = currentRev + 1;
        return ok({
          ns,
          value: { providers: { ...structuredClone(state.piAiBaseProviders), ...structuredClone(state.piAiProviders) } },
          base: { providers: structuredClone(state.piAiBaseProviders) },
          user: { providers: structuredClone(state.piAiProviders) },
          revision: state.revisionByNs[ns],
        });
      }
    }

    return fail("unknown_method", `Unknown method: ${method}`);
  }) as typeof fetch;
}

function createHarnessTestContext(state: MockDshState, extraProviders: StoredProviderConfig[] = []) {
  const providers = new Map<string, StoredProviderConfig>();
  const harness = createHarnessConfig();
  providers.set(harness.id, harness);
  for (const p of extraProviders) providers.set(p.id, p);

  const mockFetch = createMockDshFetch(state);
  const remoteClient = new DeepSeekHarnessRemoteRuntimeClient(GATEWAY_CONFIG, {
    fetch: mockFetch,
    requestTimeoutMs: 500,
  });
  const runtimeClient = new DeepSeekHarnessRuntimeClient(GATEWAY_CONFIG, undefined, {
    remoteClient,
  });

  let refreshModelsFail = false;
  let refreshCallCount = 0;
  let discoverCallCount = 0;

  const service = new DeepSeekHarnessUpstreamProvidersService({
    getStoredSnapshot: (id) => {
      const item = providers.get(id);
      return item ? structuredClone(item) : undefined;
    },
    getProviderSummary: (id) => {
      const item = providers.get(id);
      if (!item) return undefined;
      return {
        id: item.id,
        type: item.type,
        sessionProvider: item.type === "deepseek-harness" ? "deepseek-harness" : "codex",
        displayName: item.displayName,
        enabled: item.enabled,
        baseUrl: item.baseUrl,
        requiresApiKey: true,
        hasApiKey: Boolean(item.apiKey),
        models: [...item.models],
        defaultModel: item.defaultModel,
        modelsSource: item.modelsSource,
        updatedAt: item.updatedAt,
        order: item.order,
        capabilities: {} as ProviderConfigSummary["capabilities"],
      } as ProviderConfigSummary;
    },
    refreshModels: async (id) => {
      refreshCallCount += 1;
      if (refreshModelsFail) throw new Error("refresh failed");
      const item = providers.get(id);
      if (!item) return undefined;
      const catalogModels = await runtimeClient.refreshModels(item as DeepSeekHarnessProviderConfig);
      item.models = catalogModels;
      return undefined;
    },
    discoverModels: async () => {
      discoverCallCount += 1;
      return [];
    },
    getAuth: () => runtimeClient.getAuth(),
    invalidateModelCatalogCache: (cfg) => runtimeClient.invalidateModelCatalogCache(cfg),
    rpcTimeoutMs: 300,
    writeBudgetMs: 600,
  });

  return {
    providers,
    runtimeClient,
    service,
    setRefreshFail: (val: boolean) => { refreshModelsFail = val; },
    counts: () => ({ refreshCallCount, discoverCallCount }),
  };
}

function defaultState(): MockDshState {
  return {
    writable: true,
    validToken: "dsh-secret-token-xyz",
    validCookie: "dsh-auth-1=cookie-val-abc",
    revisionByNs: { "llm-deepseek": 2, "llm-pi-ai": 5 },
    piAiBaseProviders: {},
    piAiProviders: {
      "my-relay": {
        displayName: "我的中转",
        api: "openai-completions",
        baseURL: "https://relay.example/v1",
        apiKeyEnv: "MY_RELAY_API_KEY",
        headers: { "X-Custom-Header": "keep-me" },
        compat: { supportsStore: false },
        retryPolicy: { maxRetries: 4 },
        models: [
          { id: "deepseek-r1", contextWindow: 65536, reasoningEfforts: { high: true } },
        ],
      },
    },
    deepseekBase: { apiKeyEnv: "DEEPSEEK_API_KEY", baseURL: "https://api.deepseek.com" },
    deepseekUser: {},
    credentials: {
      MY_RELAY_API_KEY: "sk-relay-1234567890",
      DEEPSEEK_API_KEY: "sk-ds-abcdef1234",
    },
    activeRoutes: ["deepseek-account", "deepseek-official", "my-relay"],
    rpcCalls: [],
  };
}

test("DSH 上游列表聚合默认过滤未配置内置模板、全脱敏输出且支持 includeUnconfigured=1", async () => {
  const state = defaultState();
  const { service } = createHarnessTestContext(state);

  const list = await service.listUpstreamProviders("dsh-main");
  assert.equal(list.writable, true);
  assert.equal(list.revision, 5);
  assert.deepEqual(list.supportedApis, [
    "openai-completions",
    "openai-responses",
    "anthropic-messages",
    "google-generative-ai",
  ]);
  // 未配置内置 openai 不在默认列表中
  assert.deepEqual(list.providers.map((p) => p.id), ["deepseek-account", "deepseek-official", "my-relay"]);

  const account = list.providers.find((p) => p.id === "deepseek-account")!;
  assert.equal(account.editable, false);
  assert.equal(account.removable, false);

  const official = list.providers.find((p) => p.id === "deepseek-official")!;
  assert.equal(official.builtin, true);
  assert.equal(official.removable, false);
  assert.equal(official.hasApiKey, true);
  assert.equal(official.apiKeyMasked, "sk-****1234");

  const relay = list.providers.find((p) => p.id === "my-relay")!;
  assert.equal(relay.builtin, false);
  assert.equal(relay.editable, true);
  assert.equal(relay.removable, true);
  assert.equal(relay.hasApiKey, true);
  assert.equal(relay.apiKeyMasked, "sk-****7890");

  // 绝不透出任何明文密钥或认证令牌
  const serialized = JSON.stringify(list);
  assert.equal(serialized.includes("sk-relay-1234567890"), false);
  assert.equal(serialized.includes("sk-ds-abcdef1234"), false);
  assert.equal(serialized.includes(state.validToken), false);
  assert.equal(serialized.includes(state.validCookie), false);

  const full = await service.listUpstreamProviders("dsh-main", { includeUnconfigured: true });
  assert.equal(full.providers.some((p) => p.id === "openai"), true);
});

test("DSH 新增、细粒度编辑（保密钥与高级字段）、清除密钥与删除完整闭环", async () => {
  const state = defaultState();
  const { service, counts } = createHarnessTestContext(state);

  // 1. 新增自定义路由
  const created = await service.createUpstreamProvider("dsh-main", {
    id: "packy-code",
    displayName: "Packy Relay",
    api: "openai-responses",
    baseUrl: "https://packy.example/v1",
    apiKey: "sk-packy-99998888",
    models: ["gpt-5.4", "gpt-5.4"],
    expectedRevision: 5,
  });
  assert.equal(created.provider.id, "packy-code");
  assert.equal(created.provider.hasApiKey, true);
  assert.equal(created.revision, 6);
  assert.equal(state.credentials.PACKY_CODE_API_KEY, "sk-packy-99998888");
  assert.equal(counts().refreshCallCount, 1);
  assert.equal(counts().discoverCallCount, 1);

  // 2. 编辑 my-relay：留空 apiKey 保留原密钥，仅修改 baseUrl 与 models，高级字段与模型扩展字段不被覆盖
  const updated = await service.updateUpstreamProvider("dsh-main", "my-relay", {
    baseUrl: "https://relay-v2.example/v1",
    models: ["deepseek-r1", "deepseek-v4"],
    expectedRevision: 6,
  });
  assert.equal(updated.provider.baseUrl, "https://relay-v2.example/v1");
  assert.equal(updated.provider.hasApiKey, true);
  assert.equal(updated.provider.apiKeyMasked, "sk-****7890");
  assert.equal(state.credentials.MY_RELAY_API_KEY, "sk-relay-1234567890");
  assert.deepEqual(state.piAiProviders["my-relay"]?.headers, { "X-Custom-Header": "keep-me" });
  assert.deepEqual(state.piAiProviders["my-relay"]?.compat, { supportsStore: false });
  assert.deepEqual(state.piAiProviders["my-relay"]?.retryPolicy, { maxRetries: 4 });
  const storedModels = state.piAiProviders["my-relay"]?.models as Array<Record<string, unknown>>;
  assert.equal(storedModels[0]?.contextWindow, 65536);
  assert.deepEqual(storedModels[0]?.reasoningEfforts, { high: true });
  assert.deepEqual(storedModels[1], { id: "deepseek-v4" });

  // 3. clearApiKey=true 清除密钥与 apiKeyEnv
  const cleared = await service.updateUpstreamProvider("dsh-main", "my-relay", {
    clearApiKey: true,
    expectedRevision: 7,
  });
  assert.equal(cleared.provider.hasApiKey, false);
  assert.equal(state.credentials.MY_RELAY_API_KEY, undefined);
  assert.equal(state.piAiProviders["my-relay"]?.apiKeyEnv, undefined);

  // 4. 删除自定义路由 & 拦截内置路由删除
  const deleted = await service.deleteUpstreamProvider("dsh-main", "packy-code");
  assert.equal(deleted.deleted, true);
  assert.equal(state.credentials.PACKY_CODE_API_KEY, undefined);
  assert.equal(state.piAiProviders["packy-code"], undefined);

  await assert.rejects(
    () => service.deleteUpstreamProvider("dsh-main", "deepseek-official"),
    (err: unknown) => err instanceof DshUpstreamProviderError && err.status === 400 && err.code === "dsh_provider_not_removable",
  );
});

test("DSH 一键同步（服务端直读 apiKey、409 冲突拦截与 overwrite=true 覆盖）及刷新失败降级告警", async () => {
  const state = defaultState();
  const compat = createCompatConfig();
  const { service, setRefreshFail } = createHarnessTestContext(state, [compat]);

  // 1. 首次同步创建
  const synced = await service.syncFromGatewayProvider("dsh-main", {
    sourceProviderId: compat.id,
  });
  assert.equal(synced.action, "created");
  assert.equal(synced.provider.id, "my-openrouter-01");
  assert.equal(synced.provider.hasApiKey, true);
  assert.equal(state.credentials.MY_OPENROUTER_01_API_KEY, "sk-live-secret-998877");

  // 2. 重复同步不传 overwrite 返 409 dsh_provider_exists
  await assert.rejects(
    () => service.syncFromGatewayProvider("dsh-main", { sourceProviderId: compat.id }),
    (err: unknown) => err instanceof DshUpstreamProviderError && err.status === 409 && err.code === "dsh_provider_exists",
  );

  // 3. 目标存在且保留高级字段 + refreshModels 失败不回滚写入，返回 modelRefreshWarning
  state.piAiProviders["my-openrouter-01"]!.headers = { "X-Keep": "1" };
  setRefreshFail(true);
  const overwritten = await service.syncFromGatewayProvider("dsh-main", {
    sourceProviderId: compat.id,
    overwrite: true,
  });
  assert.equal(overwritten.action, "updated");
  assert.deepEqual(state.piAiProviders["my-openrouter-01"]?.headers, { "X-Keep": "1" });
  assert.ok(overwritten.modelRefreshWarning?.includes("模型目录热刷新失败"));
});

test("DSH 401 换票重试、settings/conflict 映射、步骤2失败保留路由、只读与 per-provider 串行锁", async () => {
  const state = defaultState();
  const { service } = createHarnessTestContext(state);

  // 1. Cookie 过期触发 401 自动换票重试 1 次后成功
  await service.listUpstreamProviders("dsh-main");
  state.forceExpireCookieOnce = true;
  const retried = await service.listUpstreamProviders("dsh-main");
  assert.equal(retried.providers.length, 3);

  // 2. Cookie 失效且 Token 彻底失效返 401 dsh_auth_failed 且绝不泄漏明文 Token/Cookie/URL
  state.forceExpireCookieOnce = true;
  state.failAuthAlways = true;
  await assert.rejects(
    () => service.listUpstreamProviders("dsh-main"),
    (err: unknown) => {
      assert.ok(err instanceof DshUpstreamProviderError);
      assert.equal(err.status, 401);
      assert.equal(err.code, "dsh_auth_failed");
      assert.equal(err.message.includes(state.validToken), false);
      assert.equal(err.message.includes("127.0.0.1"), false);
      return true;
    },
  );
  state.failAuthAlways = false;

  // 3. settings/conflict -> 409 dsh_settings_conflict
  state.forceConflictOnce = true;
  await assert.rejects(
    () => service.createUpstreamProvider("dsh-main", {
      id: "conflict-route",
      api: "openai-completions",
      baseUrl: "https://api.example.com/v1",
      models: ["m1"],
    }),
    (err: unknown) => err instanceof DshUpstreamProviderError && err.status === 409 && err.code === "dsh_settings_conflict",
  );

  // 4. 第 2 步 credentials/set 失败时不回滚已建路由，返回明确错误
  state.failNextCredSet = true;
  await assert.rejects(
    () => service.createUpstreamProvider("dsh-main", {
      id: "partial-route",
      api: "openai-completions",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-partial-1234",
      models: ["m1"],
    }),
    (err: unknown) => err instanceof DshUpstreamProviderError && err.code === "dsh_unreachable",
  );
  assert.ok(state.piAiProviders["partial-route"]);

  // 5. 并发写同一 providerId 时通过内存串行锁依次执行，不会触发 revision 冲突
  const [r1, r2] = await Promise.all([
    service.createUpstreamProvider("dsh-main", {
      id: "serial-a",
      api: "openai-completions",
      baseUrl: "https://a.example/v1",
      models: ["m-a"],
    }),
    service.createUpstreamProvider("dsh-main", {
      id: "serial-b",
      api: "openai-completions",
      baseUrl: "https://b.example/v1",
      models: ["m-b"],
    }),
  ]);
  assert.notEqual(r1.revision, r2.revision);

  // 6. writable=false 返 403 dsh_settings_readonly
  state.writable = false;
  await assert.rejects(
    () => service.createUpstreamProvider("dsh-main", {
      id: "readonly-route",
      api: "openai-completions",
      baseUrl: "https://r.example/v1",
      models: ["m1"],
    }),
    (err: unknown) => err instanceof DshUpstreamProviderError && err.status === 403 && err.code === "dsh_settings_readonly",
  );
});

test("DSH 边界校验、CLI 无 baseUrl 拦截、超时 504 映射及路由 64KB 限制", async () => {
  const state = defaultState();
  const localCli = createHarnessConfig({ id: "dsh-cli", baseUrl: undefined });
  const { service, runtimeClient, providers } = createHarnessTestContext(state, [localCli]);

  // 模型 > 256 拦截
  await assert.rejects(
    () => service.createUpstreamProvider("dsh-main", {
      id: "too-many",
      api: "openai-completions",
      baseUrl: "https://api.example/v1",
      models: Array.from({ length: 257 }, (_, i) => `m-${i}`),
    }),
    (err: unknown) => err instanceof DshUpstreamProviderError && err.status === 400 && err.code === "invalid_dsh_provider_input",
  );

  // 非法 routeId 拦截
  await assert.rejects(
    () => service.createUpstreamProvider("dsh-main", {
      id: "1bad_id",
      api: "openai-completions",
      baseUrl: "https://api.example/v1",
      models: ["m1"],
    }),
    (err: unknown) => err instanceof DshUpstreamProviderError && err.status === 400 && err.code === "invalid_dsh_provider_input",
  );

  // 纯本地 CLI 模式无 baseUrl 拦截
  await assert.rejects(
    () => service.listUpstreamProviders("dsh-cli"),
    (err: unknown) => err instanceof DshUpstreamProviderError && err.status === 400 && err.code === "dsh_remote_url_required",
  );

  // 超时映射 504 dsh_timeout
  await service.listUpstreamProviders("dsh-main"); // 先换票
  state.hangNextRpc = true;
  await assert.rejects(
    () => service.listUpstreamProviders("dsh-main"),
    (err: unknown) => err instanceof DshUpstreamProviderError && err.status === 504 && err.code === "dsh_timeout",
  );

  // HTTP 路由集成：超 64KB 请求体返 413
  const createReq = (rawBody: string) => {
    const stream = Readable.from([Buffer.from(rawBody, "utf8")]);
    return stream as unknown as http.IncomingMessage;
  };
  const createRes = () => {
    let statusCode = 200;
    let bodyText = "";
    const res = new EventEmitter() as unknown as http.ServerResponse & {
      statusCode: number;
      bodyText: string;
    };
    res.setHeader = () => res;
    res.getHeader = () => undefined;
    res.writeHead = (code: number) => {
      statusCode = code;
      res.statusCode = code;
      return res;
    };
    res.end = (chunk?: unknown) => {
      bodyText = chunk ? String(chunk) : "";
      res.bodyText = bodyText;
      return res;
    };
    return { res, read: () => ({ status: statusCode, json: JSON.parse(bodyText) as Record<string, unknown> }) };
  };

  const oversized = createRes();
  const handled = await handleDshUpstreamProvidersRoute(
    {
      req: createReq(JSON.stringify({ id: "x", baseUrl: "https://a.b", models: ["m1"], pad: "a".repeat(70 * 1024) })),
      res: oversized.res,
      pathname: "/providers/dsh-main/dsh-providers",
      method: "POST",
      searchParams: new URLSearchParams(),
    },
    {
      unifiedProviderService: {
        getStoredSnapshot: (id: string) => providers.get(id),
        get: () => undefined,
        refreshModels: async () => undefined,
      } as never,
      deepseekHarnessClient: runtimeClient,
      modelDiscovery: { getModels: async () => [] } as never,
    },
  );
  assert.equal(handled, true);
  assert.equal(oversized.read().status, 413);
});
