import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import type http from "node:http";
import {
  ConsoleClientErrorStore,
  MAX_CLIENT_ERROR_BODY_BYTES,
  parseConsoleClientErrorPayload,
} from "./console-client-errors.js";
import { handleConsoleApiRoutes } from "./routes/console-api-routes.js";

const VALID_PAYLOAD = {
  build: "abc12345",
  scope: "item" as const,
  type: "RenderError" as const,
  errorName: "Error",
  code: "R185",
  component: "BotGroupMessageRow",
  resource: null,
  topFrame: "assets/index-a1b2c3d4.js:12:3456",
  route: "botgroups" as const,
  count: 1,
};

test("严格白名单校验：放行合法载荷，拒绝未知字段、非法帧、非白名单枚举与超 1KiB", () => {
  const ok = parseConsoleClientErrorPayload(VALID_PAYLOAD);
  assert.equal(ok.ok, true);

  assert.equal(parseConsoleClientErrorPayload(null).ok, false);
  assert.equal(parseConsoleClientErrorPayload([]).ok, false);
  assert.equal(parseConsoleClientErrorPayload({ ...VALID_PAYLOAD, message: "secret draft" }).ok, false);
  assert.equal(parseConsoleClientErrorPayload({ ...VALID_PAYLOAD, stack: "raw stack" }).ok, false);
  assert.equal(parseConsoleClientErrorPayload({ ...VALID_PAYLOAD, topFrame: "/Users/example/app.ts:1:1" }).ok, false);
  assert.equal(parseConsoleClientErrorPayload({ ...VALID_PAYLOAD, topFrame: "assets/index-a1b2c3d4.js:1:1?t=1" }).ok, false);
  assert.equal(parseConsoleClientErrorPayload({ ...VALID_PAYLOAD, resource: "https://evil/assets/a-12345678.js" }).ok, false);
  assert.equal(parseConsoleClientErrorPayload({ ...VALID_PAYLOAD, component: "bad.component" }).ok, false);
  assert.equal(parseConsoleClientErrorPayload({ ...VALID_PAYLOAD, route: "secret-session-id" }).ok, false);
  assert.equal(parseConsoleClientErrorPayload({ ...VALID_PAYLOAD, code: "arbitrary error" }).ok, false);
  assert.equal(parseConsoleClientErrorPayload({ ...VALID_PAYLOAD, errorName: "CustomError" }).ok, false);
  assert.equal(parseConsoleClientErrorPayload({ ...VALID_PAYLOAD, count: 0 }).ok, false);
  assert.equal(parseConsoleClientErrorPayload({ ...VALID_PAYLOAD, count: 1001 }).ok, false);
});

test("令牌桶限流（突发 5、10 req/min 补充）、200 指纹 LRU 与 JSONL 轮转封顶", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-client-err-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  let fakeNow = 1_700_000_000_000;
  const store = new ConsoleClientErrorStore({
    dataDir: tmpDir,
    maxFingerprints: 200,
    maxFileBytes: 600,
    maxRotatedFiles: 2,
    rateLimitCapacity: 5,
    rateLimitPerMin: 10,
    now: () => fakeNow,
  });

  // 突发 5 次通过，第 6 次触发限流
  for (let i = 0; i < 5; i += 1) {
    assert.equal(store.allowRequest("Bearer tok-a"), true);
  }
  assert.equal(store.allowRequest("Bearer tok-a"), false);
  // 不同来源独立计算
  assert.equal(store.allowRequest("Bearer tok-b"), true);
  // 6 秒补充 1 个令牌（10 req/min）
  fakeNow += 6_000;
  assert.equal(store.allowRequest("Bearer tok-a"), true);
  assert.equal(store.allowRequest("Bearer tok-a"), false);

  // LRU 200 指纹上限：先写入 205 个不同组件，最旧 5 个被淘汰
  for (let i = 0; i < 205; i += 1) {
    fakeNow += 10;
    store.record({ ...VALID_PAYLOAD, component: `Comp_${i}` });
  }
  assert.equal(store.size, 200);
  const recent = store.getRecent(50);
  assert.equal(recent.length, 20);
  assert.equal(recent[0]?.component, "Comp_204");

  // 重复指纹聚合计数并刷新 LRU 顺序
  store.record({ ...VALID_PAYLOAD, component: "Comp_5", count: 3 });
  assert.equal(store.size, 200);
  assert.equal(store.getRecent(1)[0]?.component, "Comp_5");
  assert.equal(store.getRecent(1)[0]?.count, 4);

  // JSONL 轮转最多保留当前文件 + 2 个归档分片
  const diagDir = path.join(tmpDir, "diagnostics");
  const files = fs.readdirSync(diagDir).sort();
  assert.deepEqual(files, [
    "console-errors.jsonl",
    "console-errors.jsonl.1",
    "console-errors.jsonl.2",
  ]);
  for (const name of files) {
    const stat = fs.statSync(path.join(diagDir, name));
    assert.ok(stat.size <= 700, `分片体积应受限: ${name}=${stat.size}`);
  }
});

function createMockReq(method: string, url: string, body: string, headers: Record<string, string> = {}) {
  const req = Readable.from(body ? [Buffer.from(body, "utf8")] : []) as unknown as http.IncomingMessage;
  req.method = method;
  req.url = url;
  req.headers = headers;
  (req as unknown as { socket: { remoteAddress: string } }).socket = { remoteAddress: "127.0.0.1" };
  return req;
}

function createMockRes() {
  let statusCode = 0;
  let body = "";
  const res = {
    headersSent: false,
    setHeader() {},
    writeHead(code: number) {
      statusCode = code;
      res.headersSent = true;
      return res;
    },
    end(chunk?: string | Buffer) {
      if (chunk) body += chunk.toString();
      return res;
    },
  } as unknown as http.ServerResponse;
  return { res, status: () => statusCode, body: () => body };
}

test("POST /console-api/client-errors 路由校验 401/204/400(未知字段/超1KiB)/429", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-route-err-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const deps = { config: { dataDir: tmpDir } } as never;
  const call = async (
    authorizedAsUser: boolean,
    rawBody: string,
    authHeader = "Bearer test-tok",
    cookieHeader?: string,
  ) => {
    const url = "/console-api/client-errors";
    const headers: Record<string, string> = {};
    if (authHeader) headers.authorization = authHeader;
    if (cookieHeader) headers.cookie = cookieHeader;
    const req = createMockReq("POST", url, rawBody, headers);
    const mockRes = createMockRes();
    const handled = await handleConsoleApiRoutes(
      {
        req,
        res: mockRes.res,
        url,
        requestUrl: new URL(`http://127.0.0.1${url}`),
        pathname: url,
        method: "POST",
        authorizedAsUser,
        authorizedAsBoard: false,
      },
      deps,
    );
    assert.equal(handled, true);
    return mockRes;
  };

  // 未鉴权拒绝
  assert.equal((await call(false, JSON.stringify(VALID_PAYLOAD))).status(), 401);
  // 合法上报 204
  const okRes = await call(true, JSON.stringify(VALID_PAYLOAD));
  assert.equal(okRes.status(), 204);
  assert.equal(okRes.body(), "");
  // 未知字段拒绝 400 且不回显外部原始字段名
  const unknownRes = await call(true, JSON.stringify({ ...VALID_PAYLOAD, secretCustomField: "boom" }));
  assert.equal(unknownRes.status(), 400);
  assert.equal(JSON.parse(unknownRes.body()).detail, "unexpected_field");
  assert.doesNotMatch(unknownRes.body(), /secretCustomField/);
  // 超过 1 KiB 拒绝 413
  const oversize = JSON.stringify({ ...VALID_PAYLOAD, padding: "x".repeat(MAX_CLIENT_ERROR_BODY_BYTES + 10) });
  assert.equal((await call(true, oversize)).status(), 413);
  // 突发耗尽后返回 429
  assert.equal((await call(true, JSON.stringify(VALID_PAYLOAD))).status(), 204);
  assert.equal((await call(true, JSON.stringify(VALID_PAYLOAD))).status(), 204);
  assert.equal((await call(true, JSON.stringify(VALID_PAYLOAD))).status(), 429);

  // P1-1 回归：相同 Authorization 变换不同 Cookie 头仍共享同一令牌桶并在第 6 次返回 429
  for (let i = 0; i < 5; i += 1) {
    assert.equal(
      (await call(true, JSON.stringify(VALID_PAYLOAD), "Bearer shared-bearer-tok", `session=rand-${i}`)).status(),
      204,
    );
  }
  assert.equal(
    (await call(true, JSON.stringify(VALID_PAYLOAD), "Bearer shared-bearer-tok", "session=rand-5")).status(),
    429,
  );
});

test("Gateway 重启新建 Store 实例能从 JSONL 轮转分片恢复历史聚合计数与时间戳并跳过损坏行", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-restart-err-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  let fakeNow = Date.parse("2026-12-24T01:00:00.000Z");
  const writer = new ConsoleClientErrorStore({
    dataDir: tmpDir,
    maxFingerprints: 200,
    maxFileBytes: 1024 * 1024,
    maxRotatedFiles: 2,
    now: () => fakeNow,
  });
  writer.record({ ...VALID_PAYLOAD, component: "CompRestartA", count: 2 });
  fakeNow = Date.parse("2026-12-24T01:05:00.000Z");
  writer.record({ ...VALID_PAYLOAD, component: "CompRestartA", count: 3 });
  fakeNow = Date.parse("2026-12-24T01:10:00.000Z");
  writer.record({ ...VALID_PAYLOAD, component: "CompRestartB", count: 1 });

  // 追加损坏 JSON 行与非法 Schema 行，确保恢复时容错跳过
  const logFile = path.join(tmpDir, "diagnostics", "console-errors.jsonl");
  fs.appendFileSync(
    logFile,
    `${"{broken json"}\n${JSON.stringify({ timestamp: "2026-12-24T01:11:00.000Z", ...VALID_PAYLOAD, extra: "bad" })}\n`,
    "utf8",
  );

  // 模拟进程重启新建 Store
  const restored = new ConsoleClientErrorStore({
    dataDir: tmpDir,
    maxFingerprints: 200,
    maxFileBytes: 1024 * 1024,
    maxRotatedFiles: 2,
    now: () => Date.parse("2026-12-24T02:00:00.000Z"),
  });
  const recent = restored.getRecent(10);
  assert.equal(recent.length, 2);
  const compB = recent.find((item) => item.component === "CompRestartB");
  const compA = recent.find((item) => item.component === "CompRestartA");
  assert.equal(compB?.count, 1);
  assert.equal(compA?.count, 5);
  assert.equal(compA?.firstSeenAt, "2026-12-24T01:00:00.000Z");
  assert.equal(compA?.lastSeenAt, "2026-12-24T01:05:00.000Z");
});
