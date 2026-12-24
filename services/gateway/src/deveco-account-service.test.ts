import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DevecoAccountError,
  DevecoAccountService,
  buildDevecoLoginUrl,
  parseDevecoCallbackInput,
} from "./deveco-account-service.js";
import {
  readDevecoCredential,
  readDevecoJwt,
  resolveDevecoPaths,
  writeDevecoCredential,
} from "./deveco-auth-store.js";

function makeJwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown): string => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.${encode("sig")}`;
}

const JWT = makeJwt({ userId: "deveco-user", userName: "YG", exp: 4_000_000_000, iat: 1_700_000_000 });

function createFetcher(log: string[]) {
  const fetcher = (async (input: string | URL | Request) => {
    const url = String(input);
    log.push(url);
    if (url.includes("/authrouter/auth/api/temptoken/check")) {
      return new Response(JWT, { status: 200 });
    }
    if (url.includes("/authrouter/auth/api/jwToken/check")) {
      return new Response(
        JSON.stringify({
          status: true,
          userInfo: { accessToken: "access-1", refreshToken: "refresh-1", realName: "true" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
  return fetcher;
}

function makeService() {
  const root = mkdtempSync(path.join(tmpdir(), "rcodex-deveco-svc-"));
  const paths = resolveDevecoPaths({ HOME: root } as NodeJS.ProcessEnv, root);
  const calls: string[] = [];
  const service = new DevecoAccountService({
    paths,
    fetchImpl: createFetcher(calls),
    callbackPorts: [0],
  });
  return {
    root,
    paths,
    calls,
    service,
    cleanup: () => {
      service.shutdown();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("等待条件超时");
}

function hitCallback(port: number, query: string): Promise<number> {
  return new Promise((resolve, reject) => {
    http
      .get(`http://127.0.0.1:${port}/callback?${query}`, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode ?? 0));
      })
      .on("error", reject);
  });
}

test("登录链接携带 port/appid/code 三个参数", () => {
  const url = new URL(buildDevecoLoginUrl(10101, "secret"));
  assert.equal(url.origin, "https://cn.devecostudio.huawei.com");
  assert.equal(url.pathname, "/console/DevEcoIDE/apply");
  assert.equal(url.searchParams.get("port"), "10101");
  assert.equal(url.searchParams.get("appid"), "1008");
  assert.equal(url.searchParams.get("code"), "secret");
});

test("回调输入支持整条链接、查询串与裸 tempToken", () => {
  assert.deepEqual(
    parseDevecoCallbackInput("http://127.0.0.1:10101/callback?code=abc&tempToken=t-1&siteId=1"),
    { tempToken: "t-1", code: "abc", siteId: "1" },
  );
  assert.deepEqual(parseDevecoCallbackInput("?tempToken=t-2&quit=true"), { tempToken: "t-2", quit: "true" });
  assert.deepEqual(parseDevecoCallbackInput("bare-token"), { tempToken: "bare-token" });
  assert.deepEqual(parseDevecoCallbackInput("   "), {});
});

test("本地回调完成后写入 CLI 凭据，状态切换为已登录", async () => {
  const ctx = makeService();
  try {
    const pending = await ctx.service.startLogin();
    assert.ok(pending.port > 0);
    const code = new URL(pending.verificationUrl).searchParams.get("code");
    assert.ok(code);

    // 重复发起登录复用同一个会话，避免占用更多端口
    const again = await ctx.service.startLogin();
    assert.equal(again.loginId, pending.loginId);

    const statusCode = await hitCallback(pending.port, `code=${code}&tempToken=temp-1&siteId=1`);
    assert.equal(statusCode, 200);

    await waitFor(async () => (await ctx.service.getStatus()).loggedIn);

    const status = await ctx.service.getStatus();
    assert.equal(status.installed, true);
    assert.equal(status.userName, "YG");
    assert.equal(status.userId, "deveco-user");
    assert.equal(status.realName, true);
    assert.equal(status.pendingLogin, undefined);
    assert.ok(status.accessExpiresAt);

    const credential = readDevecoCredential(ctx.paths);
    assert.equal(credential?.accessToken, "access-1");
    assert.equal(credential?.refreshToken, "refresh-1");
    assert.equal(readDevecoJwt(ctx.paths), JWT);
    assert.equal(ctx.calls.length, 2);
  } finally {
    ctx.cleanup();
  }
});

test("华为侧用 POST 表单回调时同样能完成登录", async () => {
  const ctx = makeService();
  try {
    const pending = await ctx.service.startLogin();
    const code = new URL(pending.verificationUrl).searchParams.get("code");
    // 华为授权页可能以 POST 表单把参数送回来，地址栏只显示裸 /callback
    const body = `code=${code}&tempToken=temp-post&siteId=1`;
    const statusCode = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: pending.port,
          path: "/callback",
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode ?? 0));
        },
      );
      req.on("error", reject);
      req.end(body);
    });
    assert.equal(statusCode, 200);
    await waitFor(async () => (await ctx.service.getStatus()).loggedIn);
    assert.equal((await ctx.service.getStatus()).userName, "YG");
  } finally {
    ctx.cleanup();
  }
});

test("远程场景可粘贴回调链接完成登录", async () => {
  const ctx = makeService();
  try {
    const pending = await ctx.service.startLogin();
    const code = new URL(pending.verificationUrl).searchParams.get("code");
    const status = await ctx.service.submitCallback(
      pending.loginId,
      `http://127.0.0.1:${pending.port}/callback?tempToken=temp-2&code=${code}&siteId=1`,
    );
    assert.equal(status.loggedIn, true);
    assert.equal(status.userName, "YG");
  } finally {
    ctx.cleanup();
  }
});

test("授权码不匹配、会话过期与用户取消分别映射为独立错误", async () => {
  const ctx = makeService();
  try {
    const pending = await ctx.service.startLogin();
    await assert.rejects(
      () => ctx.service.submitCallback(pending.loginId, "http://127.0.0.1:1/callback?tempToken=t&code=wrong&siteId=1"),
      (error: unknown) => error instanceof DevecoAccountError && error.code === "deveco_login_code_stale",
    );
    await assert.rejects(
      () => ctx.service.submitCallback("unknown-login", "temp-token"),
      (error: unknown) => error instanceof DevecoAccountError && error.code === "deveco_login_session_expired",
    );
    await assert.rejects(
      () => ctx.service.submitCallback(pending.loginId, "?quit=access_denied"),
      (error: unknown) => error instanceof DevecoAccountError && error.code === "deveco_login_cancelled",
    );
  } finally {
    ctx.cleanup();
  }
});

test("退出登录清空凭据与会话票", async () => {
  const ctx = makeService();
  try {
    const pending = await ctx.service.startLogin();
    const code = new URL(pending.verificationUrl).searchParams.get("code");
    await ctx.service.submitCallback(pending.loginId, `tempToken=temp-3&code=${code}&siteId=1`);
    assert.equal((await ctx.service.getStatus()).loggedIn, true);

    await ctx.service.logout();
    const status = await ctx.service.getStatus();
    assert.equal(status.loggedIn, false);
    assert.equal(status.userName, undefined);
    assert.equal(readDevecoJwt(ctx.paths), undefined);
  } finally {
    ctx.cleanup();
  }
});

test("access token 快到期时状态查询会自动续期并刷新过期时间", async () => {
  const ctx = makeService();
  try {
    // 先登录一次拿到凭据
    const pending = await ctx.service.startLogin();
    const code = new URL(pending.verificationUrl).searchParams.get("code");
    await ctx.service.submitCallback(pending.loginId, `tempToken=temp-auto&code=${code}&siteId=1`);
    const before = (await ctx.service.getStatus()).accessExpiresAt;
    assert.ok(before);

    // 把凭据改成即将过期，状态查询应触发一次 refresh 并写回新的过期时间
    const paths = ctx.paths;
    writeDevecoCredential(paths, {
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() + 10_000,
      realName: true,
    });
    ctx.calls.length = 0;
    const status = await ctx.service.getStatus();
    assert.equal(status.loggedIn, true);
    assert.ok(ctx.calls.some((url) => url.includes("jwToken/check")));
    const renewed = readDevecoCredential(paths);
    assert.ok((renewed?.expiresAt ?? 0) > Date.now() + 20 * 60_000);
  } finally {
    ctx.cleanup();
  }
});

test("未登录时续期直接报错而不是发请求", async () => {
  const ctx = makeService();
  try {
    await assert.rejects(
      () => ctx.service.refresh(),
      (error: unknown) => error instanceof DevecoAccountError && error.code === "deveco_not_logged_in",
    );
    assert.equal(ctx.calls.length, 0);
  } finally {
    ctx.cleanup();
  }
});
