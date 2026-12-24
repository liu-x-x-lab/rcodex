import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { loadGatewayConfig } from "./config.js";
import { ConsoleTtlCache } from "./console-cache.js";
import { handleConsoleApiRoutes } from "./routes/console-api-routes.js";
import {
  bindHttpRequestContext,
  writeConditionalJson,
  writeJson,
} from "./routes/gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./routes/gateway-route-context.js";
import { handlePlatformRoutes } from "./routes/platform-routes.js";
import { handleProviderRoutes } from "./routes/provider-routes.js";
import { handleSessionContentRoutes } from "./routes/session-content-routes.js";

async function startRawHttpServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> | void,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer(async (req, res) => {
    bindHttpRequestContext(req, res);
    await handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

/** 用 raw http.request 读取未经自动解压的响应头与原始字节，准确验证 Content-Encoding 与 Content-Length。 */
async function rawHttpGet(
  urlString: string,
  headers: Record<string, string> = {},
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return await new Promise((resolve, reject) => {
    const parsed = new URL(urlString);
    const req = http.request({
      host: parsed.hostname,
      port: parsed.port,
      path: `${parsed.pathname}${parsed.search}`,
      method: "GET",
      headers,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      res.on("end", () => resolve({
        statusCode: res.statusCode ?? 0,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

test("writeJson 按 1KB 阈值与 Accept-Encoding 自动 gzip 并合并 Vary 头", async () => {
  const srv = await startRawHttpServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (pathname === "/large") {
      writeJson(res, 200, { text: "payload-".repeat(300) }, { Vary: "X-Custom-Vary" });
      return;
    }
    writeJson(res, 200, { ok: true });
  });
  try {
    const gzipped = await rawHttpGet(`${srv.baseUrl}/large`, { "Accept-Encoding": "gzip" });
    assert.equal(gzipped.statusCode, 200);
    assert.equal(gzipped.headers["content-encoding"], "gzip");
    assert.equal(gzipped.headers.vary, "X-Custom-Vary, Accept-Encoding");
    assert.deepEqual(
      JSON.parse(gunzipSync(gzipped.body).toString("utf8")),
      { text: "payload-".repeat(300) },
    );

    const plain = await rawHttpGet(`${srv.baseUrl}/large`, { "Accept-Encoding": "identity" });
    assert.equal(plain.statusCode, 200);
    assert.equal(plain.headers["content-encoding"], undefined);
    assert.equal(plain.headers.vary, "X-Custom-Vary, Accept-Encoding");
    assert.deepEqual(JSON.parse(plain.body.toString("utf8")), { text: "payload-".repeat(300) });

    const small = await rawHttpGet(`${srv.baseUrl}/small`, { "Accept-Encoding": "gzip" });
    assert.equal(small.statusCode, 200);
    assert.equal(small.headers["content-encoding"], undefined);
    assert.deepEqual(JSON.parse(small.body.toString("utf8")), { ok: true });
  } finally {
    await srv.close();
  }
});

test("writeConditionalJson 生成弱 ETag 并支持 If-None-Match 304 与 gzip", async () => {
  const payload = { items: Array.from({ length: 40 }, (_, i) => ({ id: `id-${i}`, text: "x".repeat(40) })) };
  const srv = await startRawHttpServer((req, res) => {
    writeConditionalJson(req, res, 200, payload);
  });
  try {
    const first = await rawHttpGet(`${srv.baseUrl}/items`, { "Accept-Encoding": "gzip" });
    assert.equal(first.statusCode, 200);
    assert.equal(first.headers["content-encoding"], "gzip");
    assert.equal(first.headers["cache-control"], "private, no-cache");
    const etag = first.headers.etag;
    assert.match(String(etag), /^W\/"[a-f0-9]{16}"$/);
    assert.deepEqual(JSON.parse(gunzipSync(first.body).toString("utf8")), payload);

    const cached = await rawHttpGet(`${srv.baseUrl}/items`, {
      "Accept-Encoding": "gzip",
      "If-None-Match": String(etag),
    });
    assert.equal(cached.statusCode, 304);
    assert.equal(cached.body.length, 0);
    assert.equal(cached.headers.etag, etag);
  } finally {
    await srv.close();
  }
});

test("高频只读路由统一支持弱 ETag 304、gzip 及 Timeline afterSequence 增量", async () => {
  const config = loadGatewayConfig({});
  const sessions = Array.from({ length: 12 }, (_, idx) => ({
    id: `s-${idx}`,
    title: `会话 ${idx}`,
    workspacePath: "/tmp/ws",
    status: "completed" as const,
    command: "codex",
    args: [],
    prompt: "p".repeat(120),
    createdAt: "2026-12-05T10:00:00.000Z",
    lastUpdatedAt: "2026-12-05T10:00:00.000Z",
  }));
  const providers = Array.from({ length: 6 }, (_, idx) => ({
    id: `prov-${idx}`,
    type: "codex",
    displayName: `Provider ${idx} ${"m".repeat(180)}`,
    enabled: true,
    models: [],
  }));
  const timelineItems = [
    {
      itemId: "item-1",
      sessionId: "s-0",
      turnId: "t-1",
      kind: "assistant-message",
      text: "hello-".repeat(220),
      status: "completed",
      createdAt: "2026-12-05T10:00:00.000Z",
      updatedAt: "2026-12-05T10:00:00.000Z",
      firstSequence: 1,
      lastSequence: 1,
    },
    {
      itemId: "item-2",
      sessionId: "s-0",
      turnId: "t-2",
      kind: "assistant-message",
      text: "delta-".repeat(220),
      status: "completed",
      createdAt: "2026-12-05T10:01:00.000Z",
      updatedAt: "2026-12-05T10:01:00.000Z",
      firstSequence: 2,
      lastSequence: 3,
    },
  ];
  const usageCache = new ConsoleTtlCache(60_000);
  const deps = {
    config,
    allowedFilesystemRoots: ["/tmp"],
    sessionManager: {
      listSessions: () => sessions,
      getSessionById: (id: string) => sessions.find((s) => s.id === id),
      getAgentTimelineSequence: () => 3,
      listAgentTimelineItems: () => timelineItems,
      listAgentTimelineItemsAfter: (_id: string, afterSeq: number, limit: number) => ({
        items: timelineItems.filter((item) => item.lastSequence > afterSeq).slice(0, limit),
        hasMore: false,
      }),
      listApprovalRules: () => [],
    },
    sessionInsightService: {
      getTurnFileCounts: async () => ({}),
      getTurnFileChanges: async () => ({}),
    },
    timelineReadBudget: { acquire: () => true },
    eventHistoryReadBudget: { acquire: () => true },
    unifiedProviderService: {
      list: () => providers,
      getAllProviders: () => providers,
    },
    usageLedgerStore: {
      toSnapshot: () => ({ rawHourlyBuckets: {}, detailedHourlyBuckets: {}, sessions: {} }),
    },
    consoleDashboard: {
      appUsageCacheFor: () => usageCache,
    },
    taskBotService: {
      store: { avatarsDir: "/tmp/avatars" },
      listBotsWithRuntime: async () => [{ id: "bot-1", name: "B".repeat(1200) }],
      getPrimaryChatView: async (botId: string) => ({
        thread: { id: "primary", botId, status: "idle", messages: [{ id: "m1", content: "c".repeat(1200) }] },
        activeTasks: [],
      }),
    },
    botGroupService: {
      listGroups: async () => [{ id: "g-1", name: "G".repeat(1200), members: [] }],
    },
  } as unknown as GatewayRouteDeps;

  const srv = await startRawHttpServer(async (req, res) => {
    const url = req.url ?? "/";
    const requestUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const ctx: GatewayHttpRequestContext = {
      req,
      res,
      url,
      requestUrl,
      pathname: requestUrl.pathname,
      method: req.method ?? "GET",
      authorizedAsUser: true,
      authorizedAsBoard: false,
    };
    if (await handlePlatformRoutes(ctx, deps)) return;
    if (await handleProviderRoutes(ctx, deps)) return;
    if (await handleConsoleApiRoutes(ctx, deps)) return;
    if (await handleSessionContentRoutes(ctx, deps)) return;
    writeJson(res, 404, { error: "not_found" });
  });

  try {
    for (const route of [
      "/sessions",
      "/providers",
      "/api/usage/summary?period=today",
      "/taskbots",
      "/taskbots/bot-1/chat",
      "/botgroups",
    ]) {
      const first = await rawHttpGet(`${srv.baseUrl}${route}`, { "Accept-Encoding": "gzip" });
      assert.equal(first.statusCode, 200, route);
      assert.equal(first.headers["content-encoding"], "gzip", route);
      assert.match(String(first.headers.etag), /^W\/"[a-f0-9]{16}"$/, route);
      const cached = await rawHttpGet(`${srv.baseUrl}${route}`, {
        "Accept-Encoding": "gzip",
        "If-None-Match": String(first.headers.etag),
      });
      assert.equal(cached.statusCode, 304, route);
      assert.equal(cached.body.length, 0, route);
    }

    const delta = await rawHttpGet(`${srv.baseUrl}/sessions/s-0/timeline?afterSequence=1`, {
      "Accept-Encoding": "gzip",
    });
    assert.equal(delta.statusCode, 200);
    assert.equal(delta.headers["content-encoding"], "gzip");
    const deltaJson = JSON.parse(gunzipSync(delta.body).toString("utf8"));
    assert.deepEqual(deltaJson.items.map((item: { itemId: string }) => item.itemId), ["item-2"]);
    assert.equal(deltaJson.hasMore, false);
    assert.equal(deltaJson.latestSequence, 3);

    const upToDate = await rawHttpGet(`${srv.baseUrl}/sessions/s-0/timeline?afterSequence=3`);
    assert.equal(upToDate.statusCode, 200);
    assert.deepEqual(JSON.parse(upToDate.body.toString("utf8")).items, []);

    const conflict = await rawHttpGet(`${srv.baseUrl}/sessions/s-0/timeline?afterSequence=1&beforeSequence=2`);
    assert.equal(conflict.statusCode, 400);
  } finally {
    await srv.close();
  }
});
