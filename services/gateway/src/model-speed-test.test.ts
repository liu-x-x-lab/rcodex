import { strict as assert } from "node:assert";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { setCallObserver } from "./llm-call-observer.js";
import { SpeedMeter, type ModelSpeedTestResult } from "./model-speed-test-types.js";
import { handleModelSpeedTest, registerModelSpeedTester } from "./model-speed-test-service.js";
import type { GatewayRouteDeps } from "./routes/gateway-route-context.js";

async function server(handler: RequestListener) {
  const http = createServer(handler);
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const a = http.address();
  assert.ok(a && typeof a === "object");
  return { url: "http://127.0.0.1:" + a.port, close() { http.close(); http.closeAllConnections(); } };
}
async function gateway(config: Record<string, unknown>, mocks = {}) {
  const deps = { unifiedProviderService: { getStoredSnapshot: (id: string) => ({
    id, displayName: "test", updatedAt: "1", models: ["m"], defaultModel: "m", ...config,
  }) }, ...mocks } as unknown as GatewayRouteDeps;
  const http = await server((req, res) => {
    const requestUrl = new URL(req.url!, "http://localhost");
    void handleModelSpeedTest({ req, res, url: req.url!, method: req.method!, pathname: requestUrl.pathname,
      requestUrl, authorizedAsUser: !req.headers["x-deny"], authorizedAsBoard: false }, deps);
  });
  const base = (id: string) => http.url + "/providers/" + id + "/models/speed-test";
  return { ...http, base, post: (id: string, body: unknown, path = "", signal?: AbortSignal) =>
    fetch(base(id) + path, { method: "POST", body: JSON.stringify(body), signal }) };
}

test("计时排除启动和尾部事件，过滤短帧、尖峰和整包", () => {
  for (const [count, ms, tokens, fake] of [[3, 100, 20, false], [2, 200, 20, true], [3, 49, 12, true], [3, 50, 151, true]] as const) {
    let now = 0;
    const r = { mode: "cli_e2e" } as ModelSpeedTestResult;
    const m = new SpeedMeter(r, () => now);
    now = 75;
    m.readyNow();
    for (let i = 0; i < count; i++) { now = 90 + ms * i / (count - 1); m.delta("字"); }
    now = 5000;
    m.usage({ output_tokens: tokens, reasoning_tokens: 0 });
    m.finish();
    assert.equal(r.startupMs, 75);
    assert.equal(!!r.fakeStream, fake);
    assert.equal(r.ttftMs, fake ? undefined : 15);
    assert.equal(r.tokensPerSecond, fake ? undefined : 133.3);
  }
});

test("每秒20个 Token，扣除首包积压、隐藏推理并保留原始计费", () => {
  function sample(first: number, hidden: number, details = {}, thinking = false) {
    let now = 0;
    const result = { mode: "cli_e2e" } as ModelSpeedTestResult;
    const meter = new SpeedMeter(result, () => now);
    now = 750;
    meter.readyNow();
    for (let i = 0; i < hidden; i++) {
      now += 50;
      if (thinking) meter.thinkingDelta("推");
    }
    now += first * 50;
    meter.delta("字".repeat(first));
    for (let i = first + hidden; i < 60; i++) {
      now += 50;
      meter.delta("字");
    }
    now += 5000;
    meter.usage({ input_tokens: 12, output_tokens: 60, ...details });
    meter.finish();
    assert.deepEqual([result.inputTokens, result.outputTokens, result.startupMs], [12, 60, 750]);
    return result;
  }
  const check = (r: ModelSpeedTestResult, first: number, generation: number) =>
    assert.deepEqual([r.ttftMs, r.generationMs, r.tokensPerSecond], [first, generation, 20]);
  check(sample(1, 0), 50, 2950);
  check(sample(40, 0), 2000, 1000);
  check(sample(1, 39), 2000, 3000);
  for (const details of [{ reasoning_tokens: 39 }, { reasoningOutputTokens: 39 },
    { completion_tokens_details: { reasoning_tokens: 39 } }, { output_tokens_details: { reasoning_tokens: 39 } }]) {
    check(sample(1, 39, details), 2000, 1000);
  }
  check(sample(1, 39, { reasoning_tokens: 39 }, true), 2000, 2950);
  for (const r of [sample(46, 0), sample(1, 39, { reasoning_tokens: 60 })]) {
    assert.equal(r.fakeStream, true);
    assert.equal(r.tokensPerSecond, undefined);
  }
});

test("真实 HTTP 探针覆盖三协议、分帧、回退、估算、错误脱敏和观测台", async t => {
  const rows: unknown[] = [];
  setCallObserver(r => rows.push(r));
  t.after(() => setCallObserver());
  const upstream = await server(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    assert.equal(body.stream, true);
    assert.equal(body.max_tokens ?? body.max_output_tokens, 96);
    if (body.model === "bad") { res.writeHead(401); res.end("sk-secret private.example"); return; }
    if (body.model === "json") { res.setHeader("Content-Type", "application/json"); res.end('{"choices":[{"message":{"content":"你好"}}]}'); return; }
    if (body.model === "retry" && body.stream_options) { res.writeHead(400); res.end(); return; }
    if (body.model === "fallback" && req.url?.includes("chat")) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const msg = req.url === "/v1/messages", responses = req.url === "/v1/responses";
    assert.equal(msg, body.model === "claude");
    assert.equal(responses, ["responses", "fallback"].includes(body.model));
    if (msg) assert.equal(req.headers["x-api-key"], "sk-secret");
    // 只有两片正文，探针必须识别思考片段才能满足三片的最低采样要求。
    const thought = msg ? { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "思考" } }
      : responses ? { type: body.model === "fallback" ? "response.reasoning_summary_text.delta"
        : "response.reasoning_text.delta", delta: "思考" }
      : { choices: [{ delta: { reasoning_content: "思考" } }] };
    res.write("data: " + JSON.stringify(thought) + "\n\n");
    await delay(40);
    for (const text of ["控制", "系统"]) {
      const event = msg ? { type: "content_block_delta", delta: { type: "text_delta", text } }
        : responses ? { type: "response.output_text.delta", delta: text } : { choices: [{ delta: { content: text } }] };
      res.write("da");
      res.write("ta: " + JSON.stringify(event) + "\r\n\r\n");
      await delay(40);
    }
    res.end('data: {"usage":{"output_tokens":8}}\n\ndata: [DONE]\n\n');
  });
  t.after(upstream.close);
  for (const type of ["openai-compatible", "claude-code"]) {
    const g = await gateway({ type, apiKey: "sk-secret", baseUrl: upstream.url });
    t.after(g.close);
    for (const model of type === "claude-code" ? ["claude"] : ["retry", "fallback", "responses", "json", "bad"]) {
      const response = await g.post(type, { model, draft: model === "responses" ? { modelApi: "openai-responses" } : {} });
      const r = await response.json() as ModelSpeedTestResult;
      if (model === "bad") {
        assert.equal(r.errorCode, "auth_failed");
        assert.doesNotMatch(JSON.stringify(r), /sk-secret|private.example/);
      } else if (model === "json") {
        assert.equal(r.mode, "api_non_stream");
        assert.equal(r.usageEstimated, true);
        assert.equal(r.tokensPerSecond, undefined);
      } else {
        assert.equal(r.outputTokens, 8);
        assert.ok(r.tokensPerSecond && r.generationMs! >= 50);
        const observed = rows.at(-1) as ModelSpeedTestResult;
        for (const key of ["ttftMs", "generationMs", "tokensPerSecond", "outputTokens"] as const)
          assert.equal(observed[key], r[key]);
        assert.ok(r.ttftMs! <= r.totalMs - (r.startupMs ?? 0));
      }
    }
  }
  assert.equal(rows.length, 6);
  assert.match(JSON.stringify(rows), /model_benchmark/);
  assert.doesNotMatch(JSON.stringify(rows), /sk-secret|private.example/);
});

test("凭据保护、鉴权、批次上限及 DSH 降级", async t => {
  for (const trial of [true, false]) {
    const g = await gateway({ type: "openai-compatible", baseUrl: "https://private.example", apiKey: "secret",
      voucherMeta: trial ? { mode: "trial_encrypted" } : undefined });
    t.after(g.close);
    assert.equal((await fetch(g.base("locked") + "/cache", { headers: { "x-deny": "1" } })).status, 401);
    const response = await g.post("locked", { model: "m", draft: { baseUrl: "https://changed.example" } });
    assert.equal(response.status, trial ? 403 : 400);
    assert.equal((await response.json()).error, trial ? "voucher_base_url_locked" : "draft_api_key_required");
    if (trial) assert.equal((await g.post("locked", { model: "m", draft: { apiKey: "" } })).status, 403);
    const models = Array.from({ length: trial ? 6 : 21 }, (_, i) => String(i));
    assert.equal((await g.post("locked", { models }, "/batch")).status, 400);
  }
  const g = await gateway({ type: "deepseek-harness" });
  t.after(g.close);
  assert.equal((await (await g.post("dsh", { model: "m" })).json()).status, "unsupported");
});

test("批次去重串行、全局三槽、互斥、显式停止与客户端断连释放锁", async t => {
  const g = await gateway({ type: "deepseek-harness" });
  t.after(g.close);
  const seen: string[] = [];
  const stopped: string[] = [];
  t.after(registerModelSpeedTester("deepseek-harness", async ({ signal, meter, model }) => {
    seen.push(model);
    if (model.startsWith("wait")) await new Promise<void>(resolve => signal.addEventListener("abort", () => {
      stopped.push(model); resolve();
    }, { once: true }));
    meter.delta("完成");
  }));
  const handles = [];
  for (const id of ["a", "b", "c"]) {
    const controller = new AbortController();
    const response = await g.post(id, { models: ["wait" + id, "skip"] }, "/batch", controller.signal);
    const reader = response.body!.getReader();
    const start = new TextDecoder().decode((await reader.read()).value);
    const batchId = JSON.parse(start.split("data: ")[1]!).batchId;
    handles.push({ controller, reader, batchId, id });
  }
  for (const id of ["a", "d"]) assert.equal((await g.post(id, { model: "locked" })).status, 409);
  const first = handles[0]!;
  await fetch(g.base("a") + "/batch/" + first.batchId, { method: "DELETE" });
  let rest = "";
  for (;;) {
    const frame = await first.reader.read();
    if (frame.done) break;
    rest += new TextDecoder().decode(frame.value);
  }
  assert.match(rest, /"cancelled":true/);
  for (const h of handles.slice(1)) h.controller.abort();
  for (let i = 0; i < 50 && stopped.length < 3; i++) await delay(10);
  assert.equal(stopped.length, 3);
  const result = await g.post("a", { models: ["first", "first", "last"] }, "/batch");
  assert.match(await result.text(), /event: start.*event: item.*event: item.*event: done.*"completed":2/s);
  assert.deepEqual(seen, ["waita", "waitb", "waitc", "first", "last"]);
  assert.equal((await (await fetch(g.base("a") + "/cache")).json()).items.length, 2);
});

test("独立 CLI 探针选择指定模型并回收临时线程、ACP 会话和 Claude 查询", async t => {
  const methods: string[] = [];
  let notify: (msg: unknown) => void;
  const appServerClient = {
    onNotification(fn: typeof notify) { notify = fn; return () => methods.push("off"); },
    async request(method: string, params: Record<string, unknown>) {
      methods.push(method);
      if (method === "thread/start") {
        assert.equal(params.ephemeral, true);
        assert.equal(params.model, "m");
        assert.equal(params.codexAccountId, "slot");
        return { thread: { id: "temp" } };
      }
      if (method === "turn/start") {
        notify({ method: "item/reasoning/textDelta", params: { threadId: "temp", delta: "思考" } });
        await delay(70);
        notify({ method: "item/reasoning/summaryTextDelta", params: { threadId: "temp", delta: "摘要" } });
        notify({ method: "item/agentMessage/delta", params: { threadId: "temp", delta: "测试" } });
        notify({ method: "turn/completed", params: { threadId: "temp", turn: { status: "completed" } } });
        return { turn: { id: "t" } };
      }
    },
  };
  let handlers: { update: (data: unknown) => void };
  const agent = {
    async request(method: string, data: Record<string, unknown>) {
      methods.push(method);
      if (method === "session/new") {
        assert.deepEqual(data.mcpServers, []);
        return {
          sessionId: "temp",
          configOptions: [{ type: "select", id: "thought_level", options: [{ value: "low", name: "低" }] }],
        };
      }
      if (method === "session/set_config_option") {
        assert.equal(data.value, "m");
        return { configOptions: [{ type: "select", id: "model", currentValue: "m" }] };
      }
      if (method === "session/prompt") {
        handlers.update({ sessionId: "temp", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "版本" } } });
        return { stopReason: "end_turn" };
      }
    },
  };
  const probe = {
    alive: true, initialize: async () => ({ agentCapabilities: { sessionCapabilities: { close: {} } } }),
    call: (fn: (a: typeof agent) => unknown) => fn(agent),
    setHandlers(h: typeof handlers) { handlers = h; },
  };
  const acp = { runWithProbe: (_: unknown, fn: (p: typeof probe) => unknown) => fn(probe) };
  const claudeRuntimeInstaller = {
    loadQuery: async () => ({ options }: { options: Record<string, unknown> }) => {
      assert.equal(options.persistSession, false);
      assert.deepEqual(options.tools, []);
      assert.equal(options.model, "m");
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: "system", subtype: "init" };
          yield { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "代码" } } };
          yield { type: "result", subtype: "success", usage: { output_tokens: 9 } };
        },
        close() { methods.push("query.close"); },
      };
    },
  };
  for (const type of ["codex", "claude-code", "antigravity", "deveco-code"]) {
    const g = await gateway({ type, command: "claude", homePath: "/tmp" }, {
      appServerClient, claudeRuntimeInstaller, antigravityClient: acp, devecoCodeClient: acp,
      codexOfficialAccountService: { getActiveAccountId: () => "slot", listSlotsActiveFirst: () => [{ id: "slot" }] },
      antigravityAccountService: { getActiveAccountContext: () => ({ accountId: "slot" }), getFailoverCandidates: () => [{ id: "slot" }] },
    });
    t.after(g.close);
    const result = await (await g.post(type, { model: "m" })).json();
    assert.equal(result.ok, true, type);
    assert.equal(result.mode, "cli_e2e");
    assert.equal(typeof result.startupMs, "number");
    if (type === "codex") {
      assert.ok(result.tokensPerSecond > 0 && result.ttftMs >= 50);
      assert.equal(result.outputTokens, 4);
    } else assert.equal(result.fakeStream, true);
    const acpDefault = type === "antigravity" || type === "deveco-code";
    const offset = methods.length;
    const response = await g.post(type, { model: "" });
    assert.equal(response.status, acpDefault ? 200 : 400);
    if (acpDefault) {
      const current = await response.json();
      assert.equal(current.ok, true);
      assert.equal(current.model, "");
      assert.deepEqual(methods.slice(offset), ["session/new", "session/prompt", "session/close"]);
      assert.equal((await g.post(type, { models: ["m", ""] }, "/batch")).status, 400);
      assert.equal((await g.post(type, { model: " " })).status, 400);
      assert.equal((await g.post(type, {})).status, 400);
    }
  }
  assert.deepEqual(methods.slice(0, 5), ["thread/start", "turn/start", "off", "thread/unsubscribe", "query.close"]);
  assert.equal(methods.filter(m => m === "session/close").length, 4);
});

test("Pi 使用隔离 SDK 流，不创建会话", async t => {
  const runtime = {
    getModel: () => ({ id: "m", api: "openai-completions" }), registerProvider() {},
    async *streamSimple(_: unknown, context: { tools: unknown[] }, options: { maxTokens: number }) {
      assert.deepEqual(context.tools, []);
      assert.equal(options.maxTokens, 96);
      yield { type: "text_delta", delta: "测试" };
      yield { type: "done", message: { usage: { output: 4 } } };
    },
  };
  const g = await gateway({ type: "pi-agent", modelProvider: "openai" }, {
    piAgentSdkInstaller: { loadInstalled: async () => ({
      InMemoryCredentialStore: class {}, ModelRuntime: { create: async () => runtime },
    }) },
  });
  t.after(g.close);
  const result = await (await g.post("pi", { model: "m" })).json();
  assert.equal(result.ok, true);
  assert.equal(result.outputTokens, 4);
});

test("单项和批量草稿均不覆盖已保存配置的测速缓存", async t => {
  const g = await gateway({ type: "openai-compatible", apiKey: "saved" });
  t.after(g.close);
  t.after(registerModelSpeedTester("openai-compatible", async ({ meter, provider }) => {
    meter.delta("版本");
    meter.usage({ outputTokens: provider.apiKey === "saved" ? 5 : 10 });
  }));
  const id = "draft-cache";
  const saved = await (await g.post(id, { model: "m", draft: {} })).json();
  assert.equal(saved.outputTokens, 5);
  const draft = { apiKey: "new" };
  const single = await (await g.post(id, { model: "m", draft })).json();
  assert.equal(single.outputTokens, 10);
  assert.deepEqual((await (await fetch(g.base(id) + "/cache")).json()).items, [saved]);
  const batch = await g.post(id, { models: ["m", "extra"], draft: { modelApi: "openai-responses" } }, "/batch");
  assert.match(await batch.text(), /"completed":2/);
  assert.deepEqual((await (await fetch(g.base(id) + "/cache")).json()).items, [saved]);
});
