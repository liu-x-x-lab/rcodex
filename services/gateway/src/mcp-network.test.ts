import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { testMcpConnectivity } from "./skill-center/mcp-tester.js";
import { assertSafePluginNetworkUrl as check } from "./user-plugins/network-guard.js";

test("仅明确配置的 MCP 回环字面量可用，插件和 DNS 别名没有例外", async () => {
  const opts = { allowPrivateNetwork: true, allowedHosts: [], blockedPorts: [8787] };
  const mcp = { ...opts, allowLoopback: true };
  for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
    await assert.rejects(check(`http://${host}:3667`, opts), { code: "network_ssrf_blocked" });
    await assert.rejects(check(`http://${host}:8787`, mcp), { code: "network_port_blocked" });
  }
  for (const host of ["127.1", "2130706433", "127.0.0.2", "[::ffff:127.0.0.1]", "0.0.0.0",
    "[::]", "169.254.169.254", "[fe80::1]", "metadata.google.internal", "test.local", "test.internal."]) {
    await assert.rejects(check(`http://${host}/`, mcp), { code: "network_ssrf_blocked" });
  }
  for (const address of ["127.0.0.1", "127.2.3.4", "::1", "::ffff:127.0.0.1"]) {
    await assert.rejects(check("https://external.example", {
      ...mcp,
      dnsLookup: async () => [{ address: "192.0.2.1", family: 4 }, { address, family: address.includes(":") ? 6 : 4 }],
    }), { code: "network_ssrf_blocked" });
  }
});

test("MCP SSE 不向跨源 endpoint 转发凭据", async () => {
  let calls = 0;
  const result = await testMcpConnectivity({ transport: "sse", url: "http://127.0.0.1:3667/sse" }, {}, {
    gatewayPort: 8787,
    fetchImpl: async () => {
      calls++;
      return new Response("event: endpoint\ndata: http://127.0.0.1:3668/post\n\n", {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  assert.equal(calls, 1);
  assert.match(result.error ?? "", /跨源/);
});

test("本机 MCP 完成 HTTP 握手，连接仅使用首次校验的 DNS 地址", async () => {
  let queries = 0;
  let calls = 0;
  const server = createServer((req, res) => {
    req.resume();
    calls++;
    res.setHeader("Connection", "close");
    res.end(JSON.stringify({ jsonrpc: "2.0", id: calls === 1 ? 1 : 2, result: { tools: [{ name: "ping" }] } }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const result = await testMcpConnectivity({ transport: "http", url: `http://localhost:${addr.port}/mcp` }, {}, {
      gatewayPort: 8787,
      dnsLookup: async () => [{ address: ++queries === 1 ? "127.0.0.1" : "169.254.169.254", family: 4 }],
    });
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(result.toolsPreview, ["ping"]);
    assert.equal(queries, 1);
    assert.equal(calls, 3);
  } finally {
    server.close();
  }
});
