import assert from "node:assert/strict";
import type http from "node:http";
import test from "node:test";

import {
  getWeakAuthTokenWarning,
  isAuthorizedRequest,
  safeCredentialEqual,
  validateLoginCredentials,
} from "./auth.js";
import type { GatewayConfig } from "./config.js";

const config = {
  authUsername: "admin",
  authPassword: "test-password",
  authToken: "token-abc",
} as GatewayConfig;

function requestWith(headers: http.IncomingHttpHeaders, url = "/"): http.IncomingMessage {
  return { headers: { host: "127.0.0.1", ...headers }, url } as http.IncomingMessage;
}

test("safeCredentialEqual 区分相等、不等、长度不同与空值", () => {
  assert.equal(safeCredentialEqual("abc", "abc"), true);
  assert.equal(safeCredentialEqual("abd", "abc"), false);
  assert.equal(safeCredentialEqual("abcd", "abc"), false);
  assert.equal(safeCredentialEqual(undefined, "abc"), false);
  // 未配置的凭据永远不匹配，避免空字符串被当成合法口令。
  assert.equal(safeCredentialEqual("", ""), false);
});

test("登录校验要求用户名和密码同时匹配", () => {
  assert.equal(validateLoginCredentials(config, "admin", "test-password"), true);
  assert.equal(validateLoginCredentials(config, "admin", "wrong"), false);
  assert.equal(validateLoginCredentials(config, "other", "test-password"), false);
});

test("请求鉴权支持 Bearer 头和 query token", () => {
  assert.equal(isAuthorizedRequest(requestWith({ authorization: "Bearer token-abc" }), config), true);
  assert.equal(isAuthorizedRequest(requestWith({}, "/x?token=token-abc"), config), true);
  assert.equal(isAuthorizedRequest(requestWith({ authorization: "Bearer token-abx" }), config), false);
  assert.equal(isAuthorizedRequest(requestWith({}), config), false);
});

test("getWeakAuthTokenWarning 对短令牌告警且绝不含明文，>=16 位静默", () => {
  const shortWarning = getWeakAuthTokenWarning("short123");
  assert.ok(shortWarning);
  assert.match(shortWarning, /8 位/);
  assert.doesNotMatch(shortWarning, /short123/);
  assert.equal(getWeakAuthTokenWarning("1234567890abcdef"), undefined);
});
