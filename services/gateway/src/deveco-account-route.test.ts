import assert from "node:assert/strict";
import test from "node:test";
import { handleDevecoAccountRoute } from "./deveco-account-route.js";
import { DevecoAccountError } from "./deveco-account-service.js";

const STATUS = {
  installed: true,
  loggedIn: true,
  userId: "deveco-user",
  userName: "YG",
  realName: true,
  accessExpiresAt: "2026-12-12T05:30:00.000Z",
};

function createDeps(overrides: { providers?: Record<string, { type: string; enabled?: boolean }> } = {}) {
  const providers = overrides.providers ?? {
    dc: { type: "deveco-code", enabled: true },
    off: { type: "deveco-code", enabled: false },
    agy: { type: "antigravity", enabled: true },
  };
  const submitted: Array<{ loginId: string; raw: string }> = [];
  const cancelled: Array<string | undefined> = [];
  return {
    submitted,
    cancelled,
    getProvider: (id: string) => providers[id],
    accountService: {
      getStatus: async () => STATUS,
      startLogin: async () => ({
        loginId: "login-1",
        verificationUrl: "https://cn.devecostudio.huawei.com/console/DevEcoIDE/apply?port=10101&appid=1008&code=abc",
        port: 10101,
        expiresAt: "2026-12-12T05:40:00.000Z",
      }),
      submitCallback: async (loginId: string, raw: string) => {
        submitted.push({ loginId, raw });
        return STATUS;
      },
      cancelLogin: (loginId?: string) => {
        cancelled.push(loginId);
      },
      logout: async () => {},
      refresh: async () => STATUS,
    },
  };
}

test("GET 返回账号状态", async () => {
  const deps = createDeps();
  const result = await handleDevecoAccountRoute({ method: "GET", pathname: "/providers/dc/deveco-account" }, deps);
  assert.equal(result?.statusCode, 200);
  assert.equal(result?.body.loggedIn, true);
  assert.equal(result?.body.userName, "YG");
});

test("非 DevEco Provider 直接拒绝", async () => {
  const deps = createDeps();
  const result = await handleDevecoAccountRoute({ method: "GET", pathname: "/providers/agy/deveco-account" }, deps);
  assert.equal(result?.statusCode, 400);
  assert.equal(result?.body.error, "deveco_provider_required");
});

test("未知 Provider 返回 404，未启用返回 409", async () => {
  const deps = createDeps();
  const missing = await handleDevecoAccountRoute({ method: "GET", pathname: "/providers/none/deveco-account" }, deps);
  assert.equal(missing?.statusCode, 404);
  const disabled = await handleDevecoAccountRoute({ method: "GET", pathname: "/providers/off/deveco-account" }, deps);
  assert.equal(disabled?.statusCode, 409);
  assert.equal(disabled?.body.error, "deveco_provider_disabled");
});

test("登录返回授权链接与会话 ID", async () => {
  const deps = createDeps();
  const result = await handleDevecoAccountRoute(
    { method: "POST", pathname: "/providers/dc/deveco-account/login" },
    deps,
  );
  assert.equal(result?.statusCode, 200);
  assert.equal(result?.body.loginId, "login-1");
  assert.match(String(result?.body.verificationUrl), /DevEcoIDE\/apply/);
});

test("提交回调把 loginId 与原始输入交给账号服务", async () => {
  const deps = createDeps();
  const result = await handleDevecoAccountRoute(
    {
      method: "POST",
      pathname: "/providers/dc/deveco-account/submit",
      readBody: async () => ({ loginId: "login-1", code: "tempToken=t-1&code=abc&siteId=1" }),
    },
    deps,
  );
  assert.equal(result?.statusCode, 200);
  assert.equal(result?.body.ok, true);
  assert.deepEqual(deps.submitted, [{ loginId: "login-1", raw: "tempToken=t-1&code=abc&siteId=1" }]);
});

test("缺少 loginId 或回调内容时按会话过期处理", async () => {
  const deps = createDeps();
  const noLoginId = await handleDevecoAccountRoute(
    { method: "POST", pathname: "/providers/dc/deveco-account/submit", readBody: async () => ({ code: "x" }) },
    deps,
  );
  assert.equal(noLoginId?.statusCode, 409);
  assert.equal(noLoginId?.body.error, "deveco_login_session_expired");

  const noCode = await handleDevecoAccountRoute(
    { method: "POST", pathname: "/providers/dc/deveco-account/submit", readBody: async () => ({ loginId: "login-1" }) },
    deps,
  );
  assert.equal(noCode?.statusCode, 400);
  assert.equal(noCode?.body.error, "deveco_login_code_invalid");
});

test("取消、退出与续期各自返回成功", async () => {
  const deps = createDeps();
  const cancel = await handleDevecoAccountRoute(
    { method: "POST", pathname: "/providers/dc/deveco-account/cancel", readBody: async () => ({ loginId: "login-1" }) },
    deps,
  );
  assert.equal(cancel?.statusCode, 200);
  assert.deepEqual(deps.cancelled, ["login-1"]);

  const logout = await handleDevecoAccountRoute(
    { method: "POST", pathname: "/providers/dc/deveco-account/logout" },
    deps,
  );
  assert.equal(logout?.statusCode, 200);

  const refresh = await handleDevecoAccountRoute(
    { method: "POST", pathname: "/providers/dc/deveco-account/refresh" },
    deps,
  );
  assert.equal(refresh?.statusCode, 200);
  assert.equal(refresh?.body.loggedIn, true);
});

test("服务抛出的账号错误映射为对应 HTTP 状态", async () => {
  const deps = createDeps();
  deps.accountService.refresh = async () => {
    throw new DevecoAccountError("deveco_login_session_expired");
  };
  const result = await handleDevecoAccountRoute(
    { method: "POST", pathname: "/providers/dc/deveco-account/refresh" },
    deps,
  );
  assert.equal(result?.statusCode, 409);
  assert.equal(result?.body.error, "deveco_login_session_expired");

  deps.accountService.startLogin = async () => {
    throw new DevecoAccountError("deveco_login_failed");
  };
  const failed = await handleDevecoAccountRoute(
    { method: "POST", pathname: "/providers/dc/deveco-account/login" },
    deps,
  );
  assert.equal(failed?.statusCode, 502);
});

test("非本路由路径返回 undefined，方法不符返回 405", async () => {
  const deps = createDeps();
  const other = await handleDevecoAccountRoute({ method: "GET", pathname: "/providers/dc" }, deps);
  assert.equal(other, undefined);
  const wrongMethod = await handleDevecoAccountRoute(
    { method: "PUT", pathname: "/providers/dc/deveco-account/logout" },
    deps,
  );
  assert.equal(wrongMethod?.statusCode, 405);
});
