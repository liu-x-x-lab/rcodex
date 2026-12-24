import assert from "node:assert/strict";
import test from "node:test";

import {
  buildConsoleCacheHeaders,
  installConsoleCachePolicy,
  isConsoleStaticResource,
  LONG_CONSOLE_CACHE_CONTROL,
} from "../src/console-cache-policy.js";

test("缓存策略只识别当前 Gateway 的 Console 静态资源", () => {
  const direct = "https://gateway.example.com";
  const relay = "https://relay.rcodex.org/gw-1234567890abcdef";

  for (const url of [
    "https://gateway.example.com/console",
    "https://gateway.example.com/console/console.js?v=1",
    "https://gateway.example.com/console/theme.css",
    "https://gateway.example.com/console/vendor/inter/font.woff2",
    "https://relay.rcodex.org/gw-1234567890abcdef/console",
    "https://relay.rcodex.org/gw-1234567890abcdef/console/console.js?v=1",
    "https://relay.rcodex.org/gw-1234567890abcdef/console/app-icon.svg",
  ]) {
    assert.equal(isConsoleStaticResource(url, url.includes("relay") ? relay : direct), true, url);
  }

  for (const url of [
    "https://gateway.example.com/console/",
    "https://gateway.example.com/console-api/summary",
    "https://gateway.example.com/console-ws",
    "https://gateway.example.com/sessions/session-1/events",
    "https://gateway.example.com/console/readme.txt",
    "https://other.example.com/console/console.js",
    "https://relay.rcodex.org/gw-fedcba0987654321/console/console.js",
  ]) {
    assert.equal(isConsoleStaticResource(url, url.includes("relay") ? relay : direct), false, url);
  }

  const localProxy = "http://127.0.0.1:48787/gw-1234567890abcdef";
  assert.equal(isConsoleStaticResource(`${localProxy}/console`, localProxy), true);
  assert.equal(isConsoleStaticResource(`${localProxy}/console/console.js?v=1`, localProxy), true);
  assert.equal(
    isConsoleStaticResource("http://127.0.0.1:48787/gw-fedcba0987654321/console/console.js", localProxy),
    false,
  );
});

test("长期缓存响应头保留 ETag 并移除冲突缓存字段", () => {
  const headers = buildConsoleCacheHeaders({
    "cache-control": ["public, max-age=300"],
    Pragma: ["no-cache"],
    Expires: ["0"],
    ETag: ["sha256-test"],
    Vary: ["Accept-Encoding"],
  });

  assert.deepEqual(headers, {
    ETag: ["sha256-test"],
    Vary: ["Accept-Encoding"],
    "Cache-Control": [LONG_CONSOLE_CACHE_CONTROL],
  });
});

test("同一个 Electron Session 只安装一次缓存监听器", () => {
  const registrations = [];
  const session = {
    webRequest: {
      onHeadersReceived(filter, listener) {
        registrations.push({ filter, listener });
      },
    },
  };
  const getGatewayOrigin = () => "https://gateway.example.com";

  assert.equal(installConsoleCachePolicy(session, { getGatewayOrigin }), true);
  assert.equal(installConsoleCachePolicy(session, { getGatewayOrigin }), false);
  assert.equal(registrations.length, 1);

  let unchanged;
  registrations[0].listener({
    url: "https://gateway.example.com/console-api/summary",
    responseHeaders: { "Cache-Control": ["no-store"] },
  }, (result) => { unchanged = result; });
  assert.deepEqual(unchanged, {});

  let cached;
  registrations[0].listener({
    url: "https://gateway.example.com/console/console.js",
    responseHeaders: { "Cache-Control": ["public, max-age=300"] },
  }, (result) => { cached = result; });
  assert.deepEqual(cached.responseHeaders["Cache-Control"], [LONG_CONSOLE_CACHE_CONTROL]);
});
