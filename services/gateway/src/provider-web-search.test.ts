import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { WebSearchCapabilities } from "./provider-web-search-probe.js";
import type { OpenAiCompatibleProviderConfig } from "./provider-config.js";
import { webThreadConfig } from "./web-tools/web-tool-policy.js";
import { readWeb } from "./web-tools/web-reader.js";

const provider: OpenAiCompatibleProviderConfig = {
  id: "p", providerName: "p", displayName: "p", enabled: true, type: "openai-compatible",
  baseUrl: "https://example.invalid/v1/", apiKey: "dummy-secret", defaultModel: "model",
  models: ["model"], modelsSource: "manual", updatedAt: "", order: 1,
};
for (const [status, output, state] of [
  [200, [{ type: "web_search_call" }], "supported"],
  [200, [{ type: "message", text: "web_search_call" }], "unsupported"],
  [400, [], "unsupported"], [501, [], "unsupported"], [429, [], "unknown"], [503, [], "unknown"],
] as const) {
  test("探测及缓存 " + status + " " + state, async t => {
    const dir = mkdtempSync(join(process.cwd(), ".web-test-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    let now = Date.now();
    const requests: [string, RequestInit | undefined][] = [];
    const request: typeof fetch = async (url, opts) => {
      requests.push([String(url), opts]);
      return Response.json({ output }, { status });
    };
    const cache = new WebSearchCapabilities(dir, request, () => now);
    for (let i = 0; i < 10; i++) assert.equal(cache.route(provider), false);
    await setImmediate();
    assert.equal(requests.length, 1);
    assert.equal(requests[0][0], "https://example.invalid/v1/responses");
    const body = JSON.parse(String(requests[0][1]?.body));
    assert.deepEqual(body.tools, [{ type: "web_search" }]);
    assert.deepEqual(body.tool_choice, body.tools[0]);
    assert.equal(body.max_output_tokens, 16);
    const disk = readFileSync(join(dir, "provider-capability-cache.json"), "utf8");
    assert.ok(!disk.includes(provider.apiKey!));
    assert.equal(Object.values<any>(JSON.parse(disk))[0].state, state);
    const restored = new WebSearchCapabilities(dir, request, () => now);
    const config = webThreadConfig({ mcp_servers: { rcodex_web_search: { enabled: true } } }, provider, restored, "s");
    const live = state === "supported";
    assert.equal(config.web_search, live ? "live" : "disabled");
    const servers = config.mcp_servers as any;
    assert.equal(servers.rcodex_web_search.enabled, false);
    assert.deepEqual(servers.rcodex_web.enabled_tools, live ? ["web_fetch"] : ["web_search", "web_fetch"]);
    if (live) {
      restored.failure("s", "429 web_search");
      assert.equal(restored.route(provider, "s"), true);
      restored.failure("s", "400 unsupported tool: web_search");
      assert.equal(webThreadConfig({}, provider, restored, "next").web_search, "disabled");
    }
    now += (live ? 86400000 : state === "unknown" ? 600000 : 7 * 86400000) - 1;
    restored.route(provider);
    await setImmediate();
    assert.equal(requests.length, 1);
    now++;
    restored.route(provider);
    await setImmediate();
    assert.equal(requests.length, 2);
  });
}

test("逐跳校验内网、元数据与回环，拒绝非 HTTP", async () => {
  for (const url of ["http://127.0.0.1", "http://169.254.169.254", "http://10.1.1.1",
    "http://192.168.1.1", "http://[::ffff:7f00:1]", "file:///etc/passwd"]) {
    let count = 0;
    const redirect = async () => { count++; return Response.redirect(url); };
    await assert.rejects(readWeb(url, 1, redirect));
    assert.equal(count, 0);
    await assert.rejects(readWeb("https://8.8.8.8", 1, redirect));
    assert.equal(count, 1);
  }
});

test("读取原始流 512KiB 即取消，正文限长", async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) { controller.enqueue(Buffer.alloc(65536, 32)); },
    cancel() { cancelled = true; },
  });
  assert.equal(await readWeb("https://8.8.8.8", 1, async () => new Response(stream)), "");
  assert.ok(cancelled);
  const request = async () => new Response("<script>ignore</script>" + "字".repeat(20000));
  assert.equal((await readWeb("https://8.8.8.8", undefined, request)).length, 8000);
  assert.equal((await readWeb("https://8.8.8.8", 99999, request)).length, 16000);
});

test("真实 stdio 两种工具清单，fetch 模式不能调用搜索", async () => {
  for (const live of [false, true]) {
    const config = webThreadConfig({}, provider, { route: () => live } as WebSearchCapabilities, "s");
    const { command, args, enabled_tools } = (config.mcp_servers as any).rcodex_web;
    const client = new Client({ name: "test", version: "1" });
    try {
      await client.connect(new StdioClientTransport({ command, args }));
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map(tool => tool.name).sort(), [...enabled_tools].sort());
      for (const tool of tools) assert.ok(Object.keys(tool.inputSchema.properties ?? {}).length);
      if (live) assert.equal((await client.callTool({ name: "web_search", arguments: { query: "test" } })).isError, true);
    } finally {
      await client.close();
    }
  }
});
