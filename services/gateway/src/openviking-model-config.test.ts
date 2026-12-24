import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { MemoryBridgeService } from "./memory-bridge/memory-bridge-service.js";
import { handleSystemComponentsRoute } from "./memory-bridge/system-components-route.js";
import { parseObserver, redactSecrets } from "./memory-bridge/openviking-admin-client.js";
import { SystemComponentsStore } from "./memory-bridge/system-components-store.js";
import { loadGatewayConfig } from "./config.js";
import type { StoredProviderConfig } from "./provider-config.js";

const primary = "primary-private-98765",
  root = "root-private-12345",
  key = "sk-provider-67890",
  manual = "manual-private-12345";
const config = {
  enabled: true,
  baseUrl: "https://ov.invalid",
  apiKey: primary,
  rootApiKey: root,
  requestTimeoutMs: 500,
  circuitFailureThreshold: 1,
  circuitCooldownMs: 30000,
};
const provider = {
  id: "p",
  enabled: true,
  type: "openai-compatible",
  baseUrl: "https://models.invalid/v1",
  displayName: "Model",
  apiKey: key,
  models: ["a", "a"],
  defaultModel: "a",
};
const providers = [
  provider,
  { ...provider, id: "trial", voucherMeta: { mode: "trial_encrypted" } },
  { ...provider, id: "off", enabled: false },
  { ...provider, id: "empty", apiKey: "" },
  { ...provider, id: "missing", baseUrl: undefined },
] as StoredProviderConfig[];
const models = {
  vlm: { provider: "openai", model: "before", api_key: manual },
  embedding: { dense: { model: "dense", dimension: 1024, api_key: "****" } },
};
const keep = { revision: "v1", dryRun: false, vlm: { apiKeyMode: "keep", model: "after" } };
function response(result: unknown, status = 200) {
  return Response.json({ status: status >= 400 ? "error" : "ok", result }, { status });
}
async function fixture(t: TestContext, options: { env?: boolean; ordinary?: boolean } = {}) {
  const dataDir = await fs.mkdtemp(path.resolve(".ov-test-"));
  const calls: { url: URL; body: any; key: string | null }[] = [];
  const behavior = { denied: 0, preview: 200, save: 200, restart: 202, full: false, unavailable: false };
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input)),
      body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const auth = new Headers(init?.headers).get("X-API-Key");
    calls.push({ url, body, key: auth });
    if (url.pathname.includes("/admin/")) {
      assert.equal(init?.redirect, "error");
      assert.ok(init?.signal);
      if (behavior.unavailable) throw new Error(root);
      if (behavior.denied) return response(root, behavior.denied);
      if (url.pathname.endsWith("restart")) return response({ message: primary }, behavior.restart);
      if (body) {
        const dry = url.searchParams.get("dry_run") === "true";
        assert.equal(url.searchParams.get("source"), "file");
        return response(
          dry ? { valid: true, content: "validated-private-content" } : { revision: "v2" },
          dry ? behavior.preview : behavior.save,
        );
      }
      if (url.searchParams.get("source") === "runtime") return response({ settings: models });
      if (behavior.full)
        return response({
          revision: "v1",
          content: "original-private-content",
          models: { vlm: { config: models.vlm }, embedding: { config: models.embedding } },
          restart_required: true,
        });
      return response({ revision: "v1", settings: models });
    }
    if (url.pathname.endsWith("/models"))
      return response({
        status:
          "Embedding dimension: 1024\nVLM Models:\n+----+\n| Model | Provider |\n+---+\n| model-a | openai |\nEmbedding Models:\n| Model | Provider |\n| bge | example |",
      });
    if (url.pathname === "/health") return Response.json({ healthy: true, version: "0.5.7" });
    return response({});
  };
  const bridge = new MemoryBridgeService({
    dataDir,
    openViking:
      options.env === false
        ? { ...config, enabled: false, baseUrl: undefined, apiKey: undefined, rootApiKey: undefined }
        : { ...config, rootApiKey: options.ordinary ? undefined : root },
    providers: { list: () => providers, get: (id) => providers.find((p) => p.id === id) },
    fetchImpl,
  });
  t.after(async () => {
    bridge.dispose();
    await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  const api = async (method: string, suffix = "/models", body: unknown = {}, authorizedAsUser = true) => {
    const r = await handleSystemComponentsRoute(
      {
        method,
        pathname: "/console-api/system/components/openviking" + suffix,
        searchParams: new URLSearchParams(),
        authorizedAsUser,
        readBody: async (limit) => {
          assert.equal(limit, 32768);
          return body;
        },
      },
      bridge,
    );
    assert.ok(r);
    const json = JSON.stringify(r.body);
    for (const secret of [primary, root, key, manual, "private-content"]) assert.ok(!json.includes(secret));
    return { status: r.statusCode, ...(r.body as any) };
  };
  return { api, bridge, behavior, calls };
}

test("连接密钥独立持久化、环境注入、权限与日常客户端隔离", async (t) => {
  const { api, bridge, calls } = await fixture(t, { env: false });
  for (const [method, suffix] of [
    ["GET", "/models"],
    ["PATCH", "/models"],
    ["POST", "/restart"],
  ])
    assert.equal((await api(method, suffix, {}, false)).status, 401);
  assert.equal(calls.length, 0);
  assert.equal((await api("GET")).accessMode, "disabled");
  assert.equal(loadGatewayConfig({ RCODEX_OPENVIKING_ROOT_API_KEY: root }).openViking.rootApiKey, root);
  const result = await api("PUT", "", config);
  assert.equal(result.component.config.hasRootApiKey, true);
  assert.equal(bridge.client.getConfig().rootApiKey, undefined);
  assert.equal((await fs.stat(bridge.componentsStore.filePath)).mode & 0o777, 0o600);
  const reload = new SystemComponentsStore(path.dirname(bridge.componentsStore.filePath), config);
  assert.equal((await reload.resolveOpenVikingState()).config.rootApiKey, root);
  await api("PUT", "", { requestTimeoutMs: 700 });
  assert.equal((await api("GET")).credentialSource, "root_key");
  assert.ok(calls.every((c) => c.key === (c.url.pathname.includes("/admin/") ? root : primary)));
  assert.equal((await api("PUT", "", { clearRootApiKey: true })).component.config.hasRootApiKey, false);
  assert.equal((await api("GET")).credentialSource, "api_key");
});
test("普通密钥与 0.5.7 表格、结构化、未知格式降级不触发熔断", async (t) => {
  const { api, behavior, bridge, calls } = await fixture(t, { ordinary: true });
  behavior.denied = 403;
  const result = await api("GET");
  assert.equal(result.accessMode, "readonly");
  assert.equal(result.readonlyReason, "env_root_key_required");
  assert.equal(result.runtime.vlm.model, "model-a");
  assert.equal(result.runtime.embedding.dimension, 1024);
  assert.equal(result.runtime.embedding.model, "bge");
  assert.ok(calls.every((c) => c.key === primary));
  assert.equal((await api("PATCH", "/models", keep)).status, 403);
  behavior.denied = 404;
  assert.equal((await api("GET")).accessMode, "unsupported");
  assert.equal(bridge.client.getRuntimeState().consecutiveFailures, 0);
  assert.equal(parseObserver({ status: { vlm: [{ Model: "a", Provider: "b" }] } }).vlm.model, "a");
  assert.equal(parseObserver("VLM:\nProvider: p\nModel: m").vlm.model, "m");
  const fallback = parseObserver("unknown " + root + "\napi_key=" + manual + "\n" + "测".repeat(3000), [root]);
  assert.equal(fallback.parseMode, "raw_fallback");
  assert.ok(Buffer.byteLength(fallback.rawText!) <= 2048);
  assert.doesNotMatch(fallback.rawText!, /private/);
  assert.equal(redactSecrets("Bearer abc"), "****");
});
test("写入强制预检，保留密钥、同版本、预检失败中止、冲突不重试", async (t) => {
  const { api, behavior, calls } = await fixture(t);
  const view = await api("GET");
  assert.equal(view.accessMode, "writable");
  assert.equal(view.pendingRestart, false);
  assert.equal(view.file.embedding.dimension, 1024);
  assert.equal(view.file.vlm.hasApiKey, true);
  assert.deepEqual(
    view.providers.map((p: any) => p.providerId),
    ["p", "empty"],
  );
  assert.equal((await api("PUT", "", {})).status, 403);
  assert.equal((await api("PATCH", "/models", keep)).revision, "v2");
  const writes = calls.filter((c) => c.body);
  assert.deepEqual(
    writes.map((c) => c.url.searchParams.get("dry_run")),
    ["true", "false"],
  );
  for (const w of writes) assert.deepEqual(w.body, { revision: "v1", settings: { vlm: { model: "after" } } });
  behavior.preview = 422;
  calls.length = 0;
  assert.equal((await api("PATCH", "/models", keep)).status, 422);
  assert.equal(calls.filter((c) => c.body).length, 1);
  behavior.preview = 200;
  behavior.save = 409;
  assert.equal((await api("PATCH", "/models", keep)).error, "openviking_config_conflict");
  assert.equal((await api("PATCH", "/models", { ...keep, revision: "old" })).status, 409);
});
test("模型商凭据限制、白名单与向量风险确认", async (t) => {
  const { api, calls } = await fixture(t);
  const patch = (vlm: unknown) => api("PATCH", "/models", { ...keep, vlm, dryRun: true });
  for (const id of ["trial", "missing", "off", "unknown"])
    assert.equal((await patch({ apiKeyMode: "provider", providerId: id })).error, "provider_not_eligible");
  assert.equal((await patch({ apiKeyMode: "provider", providerId: "empty" })).error, "provider_api_key_missing");
  assert.equal(
    (await patch({ apiKeyMode: "provider", providerId: "p", apiBase: "https://other.invalid" })).status,
    400,
  );
  for (const vlm of [{ model: "a" }, { apiKeyMode: "manual", apiKey: "sk-****" }, { apiKeyMode: "keep", api_key: key }])
    assert.equal((await patch(vlm)).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await patch({ apiKeyMode: "provider", providerId: "p" })).valid, true);
  assert.equal(calls.at(-1)!.body.settings.vlm.api_key, key);
  const edit = { revision: "v1", dryRun: true, embedding: { apiKeyMode: "manual", apiKey: manual, dimension: 768 } };
  assert.equal((await api("PATCH", "/models", edit)).error, "embedding_risk_confirmation_required");
  assert.equal((await api("PATCH", "/models", { ...edit, confirmEmbeddingRisk: true })).embeddingChanged, true);
  assert.equal(calls.at(-1)!.body.settings.embedding.dense.api_key, manual);
  assert.equal(
    (await api("PATCH", "/models", { ...edit, embedding: { ...edit.embedding, dimension: 1024 } })).embeddingChanged,
    false,
  );
});
test("0.5.7 只在服务端透传预检文件，保存后重启及不支持降级，单飞互斥", async (t) => {
  const { api, calls, behavior } = await fixture(t);
  behavior.full = true;
  const snapshot = await api("GET");
  assert.equal(snapshot.pendingRestart, true);
  assert.equal(snapshot.file.vlm.model, "before");
  const save = () => api("PATCH", "/models", { ...keep, restart: true });
  const pair = await Promise.all([save(), save()]);
  assert.equal(pair[0].restart.accepted, true);
  assert.equal(pair[1].error, "openviking_operation_in_progress");
  const writes = calls.filter((c) => c.body);
  assert.equal(writes[0].body.content, "original-private-content");
  assert.deepEqual(writes[1].body, { revision: "v1", content: "validated-private-content" });
  assert.deepEqual(writes[2].body, { revision: "v2" });
  const restart = () => api("POST", "/restart", { revision: "v2" });
  assert.equal((await restart()).status, 202);
  behavior.restart = 400;
  const result = await save();
  assert.equal(result.saved, true);
  assert.equal(result.restart.code, "openviking_restart_unsupported");
  assert.equal((await restart()).status, 422);
  behavior.restart = 409;
  assert.equal((await restart()).status, 409);
  behavior.unavailable = true;
  assert.equal((await restart()).status, 503);
});

test("重启失联时返回不可用快照，且不额外发探测请求", async (t) => {
  const { api, calls, behavior } = await fixture(t);
  behavior.unavailable = true;
  const result = await api("GET");
  assert.equal(result.status, 200);
  assert.equal(result.healthy, false);
  assert.equal(result.accessMode, "unavailable");
  assert.equal(calls.length, 2);
});

test("同地址保存保留管理密钥，切换服务不携带旧凭据", async (t) => {
  const { api, bridge } = await fixture(t, { env: false });
  await api("PUT", "", config);
  const saved = await api("PUT", "", { baseUrl: "https://new.invalid" });
  assert.equal(saved.component.config.hasRootApiKey, false);
  assert.equal(saved.component.config.hasApiKey, false);
  assert.equal((await bridge.componentsStore.resolveOpenVikingState()).config.rootApiKey, undefined);
});
