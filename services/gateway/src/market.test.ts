import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { deriveMarketRelayUrl } from "./config.js";
import { MarketService, marketHash } from "./templates/market-service.js";
import { MarketTransport } from "./templates/market-transport.js";
import { handleTemplateLibraryRoute } from "./templates/template-route.js";
import { TemplateStore } from "./templates/template-store.js";
import { TemplateApplyService } from "./templates/template-apply-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { TaskBotStore } from "./taskbot-store.js";

const identity = async () => ({ installationId: "ri-" + "a".repeat(32), installationSecret: "b".repeat(36) });
const id = "mkt_0123456789abcdef",
  origin = "https://example.org";
test("市场地址跟随私有 Relay，不依赖遥测，禁止跳转及回显身份", async () => {
  assert.equal(
    deriveMarketRelayUrl({ GATEWAY_TELEMETRY_ENABLED: "false" }, "wss://example.org/relay/gateway"),
    origin,
  );
  assert.equal(deriveMarketRelayUrl({ GATEWAY_MARKET_ENABLED: "off" }, origin), undefined);
  assert.equal(deriveMarketRelayUrl({ GATEWAY_MARKET_RELAY_URL: "http://example.org" }), undefined);
  assert.equal(
    deriveMarketRelayUrl({ GATEWAY_MARKET_RELAY_URL: "https://private.example.org" }, origin),
    "https://private.example.org",
  );
  const t = new MarketTransport(origin, identity, async (_, opts) => {
    assert.equal(opts?.redirect, "error");
    return Response.json({ value: (await identity()).installationSecret });
  });
  await assert.rejects(t.send("mine"), /market_invalid_response/);
});
test("列表 15 分钟、手动刷新、304 续期和离线状态", async () => {
  let calls = 0,
    now = 0;
  const market = new MarketService(
    new MarketTransport(origin, identity, async (url, opts) => {
      if (String(url).endsWith("mine")) throw Error("offline");
      if (++calls === 1) return Response.json({ items: [] }, { headers: { etag: "v1" } });
      assert.equal(new Headers(opts?.headers).get("if-none-match"), "v1");
      return new Response(null, { status: 304 });
    }),
    {} as TemplateStore,
    {} as TemplateApplyService,
    () => now,
  );
  const list = () => market.list(new URLSearchParams());
  await list();
  now = 899999;
  await list();
  assert.equal(calls, 1);
  await market.list(new URLSearchParams("refresh=1"));
  now += 899999;
  await list();
  assert.equal(calls, 2);
  now += 2;
  await list();
  assert.equal(calls, 3);
  const status = await market.handle("status", {
    method: "GET",
    pathname: "",
    authorized: true,
    searchParams: new URLSearchParams(),
    readBody: async () => ({}),
  });
  assert.equal(status.body.available, false);
});
test("预检不联网，密钥不可推送，告警需确认并脱敏", async () => {
  let text = "sk-" + "a".repeat(36),
    calls = 0;
  const store = {
    requireRole: async () => ({ source: "custom", name: "开发", identity: text }),
  } as unknown as TemplateStore;
  const market = new MarketService(
    new MarketTransport(origin, identity, async (_, opts) => {
      calls++;
      const body = JSON.parse(String(opts?.body));
      assert.equal(body.payloadSha256, marketHash(body.payload));
      assert.doesNotMatch(String(opts?.body), /192\.168|example\.com/);
      return Response.json({ created: true });
    }),
    store,
    {} as TemplateApplyService,
  );
  const pre = await market.preflight("role_template", "local");
  assert.equal(pre.canPublish, false);
  assert.ok(!JSON.stringify(pre).includes(text));
  const publish = (confirmRedaction: boolean) =>
    market.handle("publish", {
      method: "POST",
      pathname: "",
      searchParams: new URLSearchParams(),
      authorized: true,
      readBody: async () => ({ localId: "local", kind: "role_template", confirmRedaction }),
    });
  await assert.rejects(publish(true), /market_secret_detected/);
  text = "http://192.168.1.2/a user@example.com";
  await assert.rejects(publish(false), /market_confirmation_required/);
  assert.equal(calls, 0);
  await publish(true);
  assert.equal(calls, 1);
});
test("实际导入与聘用角色、蓝图原子建群，失败不计数", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "market-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new TemplateStore(dir),
    bots = new TaskBotStore(dir),
    groups = new BotGroupStore(dir);
  const applyService = new TemplateApplyService({
    templateStore: store,
    taskBotStore: bots,
    botGroupStore: groups,
    providers: { list: () => [], get: () => undefined },
    listAvailableSkills: async () => [],
    createGroup: async (input) => (await groups.createGroup(input)) as never,
  });
  let installs = 0;
  const payload = { name: "开发", permissionMode: "full" };
  const asset = {
    id,
    kind: "role_template",
    schemaVersion: 2,
    version: 1,
    reviewStatus: "approved",
    payload: payload as object,
    payloadSha256: "wrong",
  };
  const marketService = new MarketService(
    new MarketTransport(origin, identity, async (url) => {
      if (String(url).endsWith("/install")) {
        installs++;
        return Response.json({ ok: true });
      }
      return Response.json({ asset });
    }),
    store,
    applyService,
  );
  async function call(action: string, authorized = true) {
    const pathname = "/api/templates/market/assets/" + id + action;
    return (await handleTemplateLibraryRoute(
      {
        method: action ? "POST" : "GET",
        pathname,
        authorized,
        searchParams: new URLSearchParams(),
        readBody: async () => ({ defaultModelSelection: { provider: "codex" } }),
      },
      { store, applyService, marketService },
    ))!;
  }
  assert.equal((await call("", false)).status, 401);
  assert.equal((await call("")).status, 422);
  asset.schemaVersion = 1;
  assert.equal((await call("/import")).status, 502);
  assert.equal(installs, 0);
  asset.payloadSha256 = marketHash(payload);
  assert.equal((await call("/import")).status, 200);
  assert.equal((await store.requireRole(id + "_v1")).permissionMode, "ask");
  assert.equal((await call("/apply")).status, 200);
  asset.kind = "org_blueprint";
  asset.version = 2;
  asset.payload = { name: "研发", members: [{ name: "负责人", role: "lead", handle: "lead" }] };
  asset.payloadSha256 = marketHash(asset.payload);
  assert.equal((await call("/import")).status, 200);
  const res = await call("/apply");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await groups.listGroups()).length, 1);
  assert.equal((await bots.listBots()).length, 2);
  assert.equal(installs, 4);
});
