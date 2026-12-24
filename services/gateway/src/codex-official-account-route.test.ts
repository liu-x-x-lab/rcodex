import assert from "node:assert/strict";
import test from "node:test";
import { handleOfficialCodexAccountRoute } from "./codex-official-account-route.js";

test("官方账号读取不回传凭据，兼容服务不能触发官方登录", async () => {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const deps = {
    getProvider: (id: string) => ({ id, type: id === "official" ? "codex" : "openai-compatible" }),
    runtime: { assertCanChangeProvider: () => {}, request: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      return { account: { type: "chatgpt", email: "user@example.test", planType: "plus", accessToken: "never-return" } };
    } },
  };
  const status = await handleOfficialCodexAccountRoute({ method: "GET", pathname: "/providers/official/codex-account" }, deps);
  assert.equal(status?.statusCode, 200);
  assert.equal(status?.body.loggedIn, true);
  assert.doesNotMatch(JSON.stringify(status), /never-return|accessToken/);
  const blocked = await handleOfficialCodexAccountRoute({ method: "POST", pathname: "/providers/compatible/codex-account/login" }, deps);
  assert.equal(blocked?.statusCode, 400);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.params.providerConfigId, "official");
});

test("只有显式登录操作发起设备授权并只返回用户需要的信息", async () => {
  const calls: string[] = [];
  const deps = { getProvider: () => ({ type: "codex" }), runtime: {
    assertCanChangeProvider: () => {}, request: async (method: string, params: Record<string, unknown>) => {
      calls.push(method); assert.equal(params.type, "chatgptDeviceCode");
      return { type: "chatgptDeviceCode", loginId: "attempt", verificationUrl: "https://auth.openai.com/codex/device", userCode: "ABCD-1234", token: "hidden" };
    },
  } };
  assert.equal(await handleOfficialCodexAccountRoute({ method: "GET", pathname: "/unrelated" }, deps), undefined);
  assert.equal(calls.length, 0);
  const result = await handleOfficialCodexAccountRoute({ method: "POST", pathname: "/providers/official/codex-account/login" }, deps);
  assert.equal(result?.body.userCode, "ABCD-1234");
  assert.doesNotMatch(JSON.stringify(result), /hidden/);
});

test("停用、未安装、占用和超时返回明确状态码与可读原因", async () => {
  const disabled = await handleOfficialCodexAccountRoute(
    { method: "POST", pathname: "/providers/official/codex-account/login" },
    {
      getProvider: () => ({ type: "codex", enabled: false }),
      runtime: { assertCanChangeProvider: () => {}, request: async () => ({}) },
    },
  );
  assert.equal(disabled?.statusCode, 409);
  assert.equal(disabled?.body.error, "codex_provider_disabled");

  const cases = [
    { message: "session_provider_config_disabled", status: 409, error: "codex_provider_disabled" },
    { message: "codex_provider_runtime_busy", status: 409, error: "codex_provider_runtime_busy" },
    { message: "codex_not_installed", status: 503, error: "codex_not_installed" },
    { message: "Codex app-server 启动失败：spawn C:\\missing\\codex.exe ENOENT", status: 503, error: "codex_not_installed" },
    { message: "codex_provider_runtime_capacity", status: 503, error: "codex_provider_runtime_capacity" },
    { message: "codex_provider_port_in_use", status: 502, error: "codex_provider_port_in_use" },
    { message: "Codex 请求超时：account/login/start", status: 504, error: "official_codex_account_timeout" },
  ];
  for (const item of cases) {
    const res = await handleOfficialCodexAccountRoute(
      { method: "POST", pathname: "/providers/official/codex-account/login" },
      {
        getProvider: () => ({ type: "codex", enabled: true }),
        runtime: {
          assertCanChangeProvider: () => {},
          assertCanManageOfficialAccount: () => {},
          request: async () => { throw new Error(item.message); },
        },
      },
    );
    assert.equal(res?.statusCode, item.status);
    assert.equal(res?.body.error, item.error);
  }
});
