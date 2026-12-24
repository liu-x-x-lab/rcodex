import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  GatewayConnectionError,
  probeGateway,
  probeProfile,
} from "../src/gateway-probe.js";
import { isLoopbackUrl } from "../src/gateway-url.js";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("健康检查返回规范化的 Gateway 信息及 RTT 延迟", async () => {
  const calls = [];
  let tick = 100;
  const result = await probeGateway("http://127.0.0.1:8787", {
    now: () => {
      const cur = tick;
      tick += 24.4;
      return cur;
    },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return jsonResponse({
        ok: true,
        gatewayName: "Home Gateway",
        gatewayVersion: "1.5.1-beta.1",
        timestamp: "2026-08-27T00:00:00.000Z",
      });
    },
  });

  assert.deepEqual(result, {
    origin: "http://127.0.0.1:8787",
    gatewayName: "Home Gateway",
    gatewayVersion: "1.5.1-beta.1",
    latencyMs: 24,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://127.0.0.1:8787/healthz");
  assert.equal(calls[0].options.headers.accept, "application/json");
  assert.ok(calls[0].options.signal instanceof AbortSignal);
});

test("健康检查忽略异常或缺失的 Gateway 版本", async () => {
  for (const gatewayVersion of [undefined, "../invalid", "v".repeat(81)]) {
    let tick = 0;
    const result = await probeGateway("http://127.0.0.1:8787", {
      now: () => {
        const cur = tick;
        tick += 8;
        return cur;
      },
      fetchImpl: async () => jsonResponse({
        ok: true,
        gatewayName: "Home Gateway",
        gatewayVersion,
      }),
    });

    assert.deepEqual(result, {
      origin: "http://127.0.0.1:8787",
      gatewayName: "Home Gateway",
      latencyMs: 8,
    });
  }
});

test("HTTP 错误和非 Gateway 响应使用稳定错误码", async () => {
  await assert.rejects(
    () => probeGateway("http://127.0.0.1:8787", {
      fetchImpl: async () => jsonResponse({ ok: false }, 503),
    }),
    (error) => error instanceof GatewayConnectionError
      && error.code === "http_error"
      && error.status === 503,
  );

  await assert.rejects(
    () => probeGateway("http://127.0.0.1:8787", {
      fetchImpl: async () => jsonResponse({ ok: true }),
    }),
    (error) => error instanceof GatewayConnectionError
      && error.code === "invalid_gateway",
  );
});

test("网络错误会映射为可展示的稳定错误码", async () => {
  const cases = [
    [{ name: "AbortError" }, "timeout"],
    [{ cause: { code: "ENOTFOUND" } }, "dns_error"],
    [{ cause: { code: "ECONNREFUSED" } }, "connection_refused"],
    [{ cause: { code: "ECONNRESET" } }, "connection_reset"],
    [{ cause: { code: "ERR_PROXY_CONNECTION_FAILED" } }, "proxy_error"],
    [{ cause: { code: "DEPTH_ZERO_SELF_SIGNED_CERT" } }, "certificate_error"],
    [{ message: "socket closed" }, "network_error"],
  ];

  for (const [source, expectedCode] of cases) {
    await assert.rejects(
      () => probeGateway("https://gateway.example.com", {
        fetchImpl: async () => {
          throw Object.assign(new Error("request failed"), source);
        },
      }),
      (error) => error instanceof GatewayConnectionError
        && error.code === expectedCode
        && !error.message.includes("token"),
      expectedCode,
    );
  }
});

test("健康检查支持通过本地 P2P 代理入口探测并保留逻辑 origin", async () => {
  const calls = [];
  const relayOrigin = "https://relay.rcodex.org/gw-1234567890abcdef";
  const proxyOrigin = "http://127.0.0.1:48787/gw-1234567890abcdef";
  const result = await probeGateway(relayOrigin, {
    targetOrigin: proxyOrigin,
    now: () => 10,
    fetchImpl: async (url) => {
      calls.push(url);
      return jsonResponse({
        ok: true,
        gatewayName: "Home Gateway",
        gatewayVersion: "2.0.5",
      });
    },
  });

  assert.deepEqual(calls, [`${proxyOrigin}/healthz`]);
  assert.equal(result.origin, relayOrigin);
  assert.equal(result.gatewayName, "Home Gateway");
  assert.equal(result.gatewayVersion, "2.0.5");
});

test("局域网探测超时后只回退一次，取消时不再访问主地址", async (t) => {
  const profile = { origin: "https://primary.example", lanOrigin: "http://lan.local" };
  const calls = [];
  const probe = (origin, options) => probeGateway(origin, {
    ...options,
    fetchImpl: (url, { signal }) => {
      calls.push(url);
      if (origin === profile.origin) return jsonResponse({ ok: true, gatewayName: "Office" });
      return new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    },
  });
  const keepAlive = setTimeout(() => {}, 2000);
  t.after(() => clearTimeout(keepAlive));
  assert.equal((await probeProfile(profile, probe)).origin, profile.origin);
  const task = new AbortController();
  const pending = probeProfile(profile, probe, task.signal);
  task.abort();
  await assert.rejects(pending);
  assert.deepEqual(calls, ["http://lan.local/healthz", "https://primary.example/healthz", "http://lan.local/healthz"]);
});

test("局域网声明不同中继空间 ID 时拒绝切换", async () => {
  await assert.rejects(probeGateway("http://lan.local", {
    expectedId: "gw-1234567890abcdef",
    fetchImpl: () => jsonResponse({
      ok: true, gatewayName: "Other", relayE2ee: { gatewayId: "gw-fedcba0987654321" },
    }),
  }), { code: "invalid_gateway" });
});

test("PATROL-47: 回环地址识别正确且直连探测绕过 HTTP_PROXY 环境变量", async (t) => {
  assert.equal(isLoopbackUrl("http://127.0.0.1:8787/healthz"), true);
  assert.equal(isLoopbackUrl("http://localhost:8787/healthz"), true);
  assert.equal(isLoopbackUrl("http://[::1]:8787/healthz"), true);
  assert.equal(isLoopbackUrl("https://relay.rcodex.org/gw-1234567890abcdef"), false);

  const server = http.createServer((req, res) => {
    if (req.url === "/healthz") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, gatewayName: "Local Mac Gateway", gatewayVersion: "2.2.3" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  const addr = server.address();
  const origin = `http://127.0.0.1:${addr.port}`;
  const prevHttpProxy = process.env.HTTP_PROXY;
  const prevLowerHttpProxy = process.env.http_proxy;
  // 模拟不可达系统代理，验证回环探测不走代理仍可直连成功。
  process.env.HTTP_PROXY = "http://127.0.0.1:1";
  process.env.http_proxy = "http://127.0.0.1:1";
  t.after(() => {
    if (prevHttpProxy === undefined) delete process.env.HTTP_PROXY;
    else process.env.HTTP_PROXY = prevHttpProxy;
    if (prevLowerHttpProxy === undefined) delete process.env.http_proxy;
    else process.env.http_proxy = prevLowerHttpProxy;
  });

  const result = await probeGateway(origin, { timeoutMs: 1500 });
  assert.equal(result.origin, origin);
  assert.equal(result.gatewayName, "Local Mac Gateway");
  assert.equal(result.gatewayVersion, "2.2.3");
});

test("PATROL-47: 回环直连探测限制响应体大小并在响应流异常断开时立即失败", async (t) => {
  const mainSource = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/main.js"),
    "utf8",
  );
  assert.doesNotMatch(mainSource, /appendSwitch.*proxy-bypass-list/);

  const bigServer = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end("x".repeat(80 * 1024));
  });
  await new Promise((resolve) => bigServer.listen(0, "127.0.0.1", resolve));
  t.after(() => bigServer.close());

  const bigOrigin = `http://127.0.0.1:${bigServer.address().port}`;
  await assert.rejects(
    () => probeGateway(bigOrigin, { timeoutMs: 1500 }),
    (error) => error instanceof GatewayConnectionError && error.code === "invalid_gateway",
  );

  const dropServer = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.write('{"ok":true,');
    setTimeout(() => res.socket?.destroy(), 20);
  });
  await new Promise((resolve) => dropServer.listen(0, "127.0.0.1", resolve));
  t.after(() => dropServer.close());

  const dropOrigin = `http://127.0.0.1:${dropServer.address().port}`;
  const start = Date.now();
  await assert.rejects(
    () => probeGateway(dropOrigin, { timeoutMs: 5000 }),
    (error) => error instanceof GatewayConnectionError,
  );
  assert.ok(Date.now() - start < 2000, "响应流断开应立即失败而非等到超时");
});
