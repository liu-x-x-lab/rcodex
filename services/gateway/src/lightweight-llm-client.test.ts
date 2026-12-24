import assert from "node:assert/strict";
import test from "node:test";
import {
  callLightweightProvider,
  setLightweightTelemetryObserver,
  type LightweightLlmUsage,
  type LightweightLlmUsageMeta,
} from "./lightweight-llm-client.js";
import { distillConversationBatch } from "./memory-bridge/memory-batch-distiller.js";
import type { LightweightLlmUsageRecord } from "./usage-ledger.js";

test("callLightweightProvider 解析 OpenAI /chat/completions 用量且重试失败不重复记账", async () => {
  const usageCalls: Array<{ usage: LightweightLlmUsage; meta: LightweightLlmUsageMeta }> = [];
  let attemptCount = 0;

  const result = await callLightweightProvider({
    provider: {
      id: "ds-provider",
      name: "DeepSeek",
      type: "openai-compatible",
      enabled: true,
      baseUrl: "https://api.deepseek.example",
      apiKey: "sk-ds",
      defaultModel: "deepseek-v4-1-flash-1017",
    } as never,
    model: "deepseek-v4-1-flash-1017",
    instructions: "你是助手",
    userPrompt: "你好",
    signal: new AbortController().signal,
    onUsage: (usage, meta) => usageCalls.push({ usage, meta }),
    fetchImpl: async (url) => {
      attemptCount += 1;
      if (String(url).includes("/v1/chat/completions")) {
        return new Response("upstream error", { status: 500 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "ok" } }],
          usage: {
            prompt_tokens: 1_200,
            completion_tokens: 80,
            total_tokens: 1_280,
            prompt_tokens_details: { cached_tokens: 900 },
            completion_tokens_details: { reasoning_tokens: 20 },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  assert.equal(attemptCount, 2);
  assert.equal(result.text, "ok");
  assert.equal(usageCalls.length, 1);
  assert.deepEqual(usageCalls[0]?.usage, {
    inputTokens: 1_200,
    cachedInputTokens: 900,
    outputTokens: 80,
    reasoningOutputTokens: 20,
    totalTokens: 1_280,
  });
  assert.equal(usageCalls[0]?.meta.providerId, "ds-provider");
  assert.equal(usageCalls[0]?.meta.providerName, "DeepSeek");
  assert.equal(usageCalls[0]?.meta.model, "deepseek-v4-1-flash-1017");
});

test("callLightweightProvider 解析 Anthropic /messages 用量并对齐含缓存总输入契约", async () => {
  const seen: LightweightLlmUsage[] = [];

  const result = await callLightweightProvider({
    provider: {
      id: "claude-light",
      name: "Claude",
      type: "claude-code",
      enabled: true,
      baseUrl: "https://api.anthropic.example/v1",
      apiKey: "sk-ant",
      defaultModel: "claude-haiku",
    } as never,
    model: "claude-haiku",
    instructions: "system",
    userPrompt: "hello",
    signal: new AbortController().signal,
    onUsage: (usage) => seen.push(usage),
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          content: [{ type: "text", text: "{\"ok\":true}" }],
          usage: {
            input_tokens: 300,
            cache_creation_input_tokens: 100,
            cache_read_input_tokens: 600,
            output_tokens: 50,
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });

  assert.equal(result.text, "{\"ok\":true}");
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], {
    inputTokens: 1_000,
    cachedInputTokens: 600,
    outputTokens: 50,
    reasoningOutputTokens: 0,
    totalTokens: 1_050,
  });
});

test("callLightweightProvider 解析 Responses API 流式最终 usage", async t => {
  const requests: import("./llm-request-telemetry-store.js").LlmRequestInput[] = [];
  setLightweightTelemetryObserver(row => requests.push(row));
  t.after(() => setLightweightTelemetryObserver());
  const seen: LightweightLlmUsage[] = [];
  const sseBody = [
    `data: ${JSON.stringify({ type: "response.output_text.delta", output_index: 0, delta: "done" })}\n\n`,
    `data: ${JSON.stringify({
      type: "response.completed",
      response: {
        status: "completed",
        output: [],
        usage: {
          input_tokens: 500,
          output_tokens: 60,
          input_tokens_details: { cached_tokens: 200 },
        },
      },
    })}\n\n`,
  ].join("");

  const result = await callLightweightProvider({
    provider: {
      id: "resp-prov",
      name: "OpenAI",
      type: "codex",
      modelApi: "openai-responses",
      enabled: true,
      baseUrl: "https://api.openai.example/v1",
      apiKey: "sk-resp",
      defaultModel: "gpt-4.1-mini",
    } as never,
    model: "gpt-4.1-mini",
    instructions: "sys",
    userPrompt: "user",
    signal: new AbortController().signal,
    onUsage: (usage) => seen.push(usage),
    fetchImpl: async () =>
      new Response(sseBody, { status: 200, headers: { "content-type": "text/event-stream" } }),
  });

  assert.equal(result.text, "done");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].streaming, true);
  assert.equal(requests[0].cachedInputTokens, 200);
  assert.ok(typeof requests[0].ttftMs === "number");
  assert.doesNotMatch(JSON.stringify(requests), /sk-resp|api.openai.example|done|userPrompt|instructions/);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], {
    inputTokens: 500,
    cachedInputTokens: 200,
    outputTokens: 60,
    reasoningOutputTokens: 0,
    totalTokens: 560,
  });
});

test("distillConversationBatch 将蒸馏消耗以 memory-distill 通道透出给 onUsage", async () => {
  const records: LightweightLlmUsageRecord[] = [];
  const res = await distillConversationBatch({
    turns: [
      { speakerType: "user", speakerName: "管理员", content: "记住：正式库必须先走只读预检再合入主分支" },
      { speakerType: "bot", speakerName: "Dev", botId: "dev-1", content: "收到，后续严格先只读核对再提交。" },
    ],
    modelTarget: {
      provider: {
        id: "ds-distill",
        name: "DeepSeek",
        type: "openai-compatible",
        enabled: true,
        baseUrl: "https://api.deepseek.example/v1",
        apiKey: "sk-ds",
        defaultModel: "deepseek-v4-1-flash-1017",
      } as never,
      model: "deepseek-v4-1-flash-1017",
    },
    onUsage: (record) => records.push(record),
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  items: [
                    {
                      kind: "rule",
                      title: "正式库上线前必须先只读预检",
                      content: "合入主分支前必须完成只读预检。",
                      relatedPaths: [],
                      confidence: 0.9,
                    },
                  ],
                }),
              },
            },
          ],
          usage: {
            prompt_tokens: 900,
            completion_tokens: 120,
            total_tokens: 1_020,
            prompt_tokens_details: { cached_tokens: 300 },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });

  assert.equal(res.ok, true);
  assert.equal(records.length, 1);
  assert.equal(records[0]?.channel, "memory-distill");
  assert.equal(records[0]?.providerId, "ds-distill");
  assert.equal(records[0]?.model, "deepseek-v4-1-flash-1017");
  assert.equal(records[0]?.usage.totalTokens, 1_020);
});

test("callLightweightProvider 在上游未返回 usage 时按 bytes/3 兜底估算并触发回调", async () => {
  const seen: LightweightLlmUsage[] = [];
  const res = await callLightweightProvider({
    provider: {
      id: "relay-no-usage",
      name: "Relay",
      type: "openai-compatible",
      enabled: true,
      baseUrl: "https://relay.example/v1",
      apiKey: "sk-relay",
      defaultModel: "deepseek-chat",
    } as never,
    model: "deepseek-chat",
    instructions: "abc",
    userPrompt: "defgh",
    signal: new AbortController().signal,
    onUsage: (usage) => seen.push(usage),
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "123456" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });

  // "abc\ndefgh" = 9 bytes -> ceil(9/3) = 3; "123456" = 6 bytes -> ceil(6/3) = 2
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], {
    inputTokens: 3,
    cachedInputTokens: 0,
    outputTokens: 2,
    reasoningOutputTokens: 0,
    totalTokens: 5,
  });
  assert.deepEqual(res.usage, seen[0]);
});

test("callLightweightProvider 优先读取 StoredProviderConfig.displayName 与 providerName 而非 UUID", async () => {
  const res = await callLightweightProvider({
    provider: {
      id: "21926bb0-3f61-444c-a087-ab8a53626853",
      displayName: "DeepSeek 中转",
      providerName: "deepseek_compat",
      type: "openai-compatible",
      enabled: true,
      baseUrl: "https://relay.example/v1",
      apiKey: "sk-relay",
      defaultModel: "deepseek-v4-1-flash-1017",
      models: ["deepseek-v4-1-flash-1017"],
      modelsSource: "manual",
      updatedAt: "2026-12-07T00:00:00.000Z",
      order: 0,
    },
    model: "deepseek-v4-1-flash-1017",
    instructions: "hi",
    userPrompt: "ping",
    signal: new AbortController().signal,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "pong" } }],
          usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });

  assert.equal(res.meta.providerId, "21926bb0-3f61-444c-a087-ab8a53626853");
  assert.equal(res.meta.providerName, "DeepSeek 中转");
  assert.equal(res.meta.providerType, "openai-compatible");
});

test("callLightweightProvider Chat Completions 透传 reasoning_effort（off->none、default 忽略）并在 400/422 时降级重试 1 次", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const res = await callLightweightProvider({
    provider: {
      id: "oai-compat",
      name: "Compat",
      type: "openai-compatible",
      enabled: true,
      baseUrl: "https://relay.example/v1",
      apiKey: "sk-test",
      defaultModel: "gpt-5",
    } as never,
    model: "gpt-5",
    instructions: "sys",
    userPrompt: "user",
    reasoningEffort: "off",
    signal: new AbortController().signal,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      bodies.push(body);
      if (bodies.length === 1) {
        return new Response("unsupported reasoning_effort", { status: 400 });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "ok-after-retry" } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  assert.equal(res.text, "ok-after-retry");
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0]?.reasoning_effort, "none");
  assert.equal("reasoning_effort" in (bodies[1] ?? {}), false);

  // default 忽略且不触发 400 重试；401/403/429/500 均不触发无推理参数降级重试
  let defaultAttempts = 0;
  await assert.rejects(
    callLightweightProvider({
      provider: {
        id: "oai-compat",
        name: "Compat",
        type: "openai-compatible",
        enabled: true,
        baseUrl: "https://relay.example/v1",
        apiKey: "sk-test",
        defaultModel: "gpt-5",
      } as never,
      model: "gpt-5",
      instructions: "sys",
      userPrompt: "user",
      reasoningEffort: "default",
      signal: new AbortController().signal,
      fetchImpl: async (url, init) => {
        if (!String(url).includes("/chat/completions")) {
          return new Response("not found", { status: 404 });
        }
        defaultAttempts += 1;
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        assert.equal("reasoning_effort" in body, false);
        return new Response("bad request", { status: 400 });
      },
    }),
    /chat_completions_http_400/,
  );
  assert.equal(defaultAttempts, 1);

  for (const status of [401, 403, 429, 500]) {
    let attempts = 0;
    await assert.rejects(
      callLightweightProvider({
        provider: {
          id: "oai-compat",
          name: "Compat",
          type: "openai-compatible",
          enabled: true,
          baseUrl: "https://relay.example/v1",
          apiKey: "sk-test",
          defaultModel: "gpt-5",
        } as never,
        model: "gpt-5",
        instructions: "sys",
        userPrompt: "user",
        reasoningEffort: "high",
        signal: new AbortController().signal,
        fetchImpl: async (url) => {
          if (status !== 500) {
            // 401/403/429 不应继续跨协议回退到 /responses，总请求数严格为 1。
            attempts += 1;
            return new Response("err", { status });
          }
          if (!String(url).includes("/chat/completions")) {
            return new Response("not found", { status: 404 });
          }
          attempts += 1;
          return new Response("err", { status });
        },
      }),
      new RegExp(`chat_completions_http_${status}`),
    );
    assert.equal(attempts, 1);
  }
});

test("callLightweightProvider Responses 透传 reasoning.effort（off->none）并在 422 时降级重试 1 次", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const sseOk = [
    `data: ${JSON.stringify({ type: "response.output_text.delta", output_index: 0, delta: "resp-ok" })}\n\n`,
    `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed", output: [] } })}\n\n`,
  ].join("");

  const res = await callLightweightProvider({
    provider: {
      id: "resp-prov",
      name: "OpenAI",
      type: "codex",
      modelApi: "openai-responses",
      enabled: true,
      baseUrl: "https://api.openai.example/v1",
      apiKey: "sk-resp",
      defaultModel: "gpt-5",
    } as never,
    model: "gpt-5",
    instructions: "sys",
    userPrompt: "user",
    reasoningEffort: "xhigh",
    signal: new AbortController().signal,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      bodies.push(body);
      if (bodies.length === 1) {
        return new Response("unsupported reasoning", { status: 422 });
      }
      return new Response(sseOk, { status: 200, headers: { "content-type": "text/event-stream" } });
    },
  });

  assert.equal(res.text, "resp-ok");
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0]?.reasoning, { effort: "xhigh" });
  assert.equal("reasoning" in (bodies[1] ?? {}), false);

  // off -> none，且第二次仍 400 时只重试 1 次后抛错
  const offBodies: Array<Record<string, unknown>> = [];
  await assert.rejects(
    callLightweightProvider({
      provider: {
        id: "resp-prov",
        name: "OpenAI",
        type: "codex",
        modelApi: "openai-responses",
        enabled: true,
        baseUrl: "https://api.openai.example/v1",
        apiKey: "sk-resp",
        defaultModel: "gpt-5",
      } as never,
      model: "gpt-5",
      instructions: "sys",
      userPrompt: "user",
      reasoningEffort: "off",
      signal: new AbortController().signal,
      fetchImpl: async (url, init) => {
        if (!String(url).includes("/responses")) {
          return new Response("not found", { status: 404 });
        }
        offBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return new Response("still bad", { status: 400 });
      },
    }),
    /HTTP 400/,
  );
  assert.equal(offBodies.length, 2);
  assert.deepEqual(offBodies[0]?.reasoning, { effort: "none" });
  assert.equal("reasoning" in (offBodies[1] ?? {}), false);

  // 首选协议返回 404 时仍允许降级尝试兼容协议并透出真实结果/错误
  const fallbackOk = await callLightweightProvider({
    provider: {
      id: "oai-compat",
      name: "Compat",
      type: "openai-compatible",
      enabled: true,
      baseUrl: "https://relay.example/v1",
      apiKey: "sk-test",
      defaultModel: "gpt-5",
    } as never,
    model: "gpt-5",
    instructions: "sys",
    userPrompt: "user",
    signal: new AbortController().signal,
    fetchImpl: async (url) => {
      if (String(url).includes("/chat/completions")) {
        return new Response("not found", { status: 404 });
      }
      return new Response(sseOk, { status: 200, headers: { "content-type": "text/event-stream" } });
    },
  });
  assert.equal(fallbackOk.text, "resp-ok");
});

test("callLightweightProvider Anthropic Messages 映射 thinking、仅提取 text 块并在 400 时恢复 temperature/max_tokens 重试 1 次", async () => {
  const cases: Array<[string, number]> = [
    ["minimal", 1024],
    ["low", 1024],
    ["medium", 2048],
    ["high", 4096],
    ["xhigh", 6144],
    ["ultra", 6144],
    ["max", 6144],
  ];

  for (const [effort, expectedBudget] of cases) {
    let seenBody: Record<string, unknown> | undefined;
    const result = await callLightweightProvider({
      provider: {
        id: "claude-light",
        name: "Claude",
        type: "claude-code",
        enabled: true,
        baseUrl: "https://api.anthropic.example/v1",
        apiKey: "sk-ant",
        defaultModel: "claude-sonnet",
      } as never,
      model: "claude-sonnet",
      instructions: "sys",
      userPrompt: "user",
      maxTokens: 2048,
      temperature: 0.35,
      reasoningEffort: effort,
      signal: new AbortController().signal,
      fetchImpl: async (_url, init) => {
        seenBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            content: [
              { type: "thinking", thinking: "secret thought", text: "ignored-text" },
              { type: "text", text: "{\"ok\":true}" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });
    assert.equal(result.text, "{\"ok\":true}");
    assert.deepEqual(seenBody?.thinking, { type: "enabled", budget_tokens: expectedBudget });
    assert.equal("temperature" in (seenBody ?? {}), false);
    assert.equal(seenBody?.max_tokens, Math.min(12288, expectedBudget + 2048));
  }

  // off/none 不传 thinking；max_tokens 封顶 12288；400 时剥离 thinking 并恢复原 temperature/max_tokens 重试 1 次
  const retryBodies: Array<Record<string, unknown>> = [];
  const retried = await callLightweightProvider({
    provider: {
      id: "claude-light",
      name: "Claude",
      type: "claude-code",
      enabled: true,
      baseUrl: "https://api.anthropic.example/v1",
      apiKey: "sk-ant",
      defaultModel: "claude-sonnet",
    } as never,
    model: "claude-sonnet",
    instructions: "sys",
    userPrompt: "user",
    maxTokens: 10000,
    temperature: 0.25,
    reasoningEffort: "max",
    signal: new AbortController().signal,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      retryBodies.push(body);
      if (retryBodies.length === 1) {
        return new Response("thinking not supported", { status: 400 });
      }
      return new Response(
        JSON.stringify({ content: [{ type: "text", text: "{\"fallback\":true}" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });
  assert.equal(retried.text, "{\"fallback\":true}");
  assert.equal(retryBodies.length, 2);
  assert.equal(retryBodies[0]?.max_tokens, 12288);
  assert.equal("temperature" in (retryBodies[0] ?? {}), false);
  assert.equal("thinking" in (retryBodies[1] ?? {}), false);
  assert.equal(retryBodies[1]?.max_tokens, 10000);
  assert.equal(retryBodies[1]?.temperature, 0.25);

  let offBody: Record<string, unknown> | undefined;
  await callLightweightProvider({
    provider: {
      id: "claude-light",
      name: "Claude",
      type: "claude-code",
      enabled: true,
      baseUrl: "https://api.anthropic.example/v1",
      apiKey: "sk-ant",
      defaultModel: "claude-sonnet",
    } as never,
    model: "claude-sonnet",
    instructions: "sys",
    userPrompt: "user",
    maxTokens: 2048,
    temperature: 0.35,
    reasoningEffort: "none",
    signal: new AbortController().signal,
    fetchImpl: async (_url, init) => {
      offBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({ content: [{ type: "text", text: "plain" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });
  assert.equal("thinking" in (offBody ?? {}), false);
  assert.equal(offBody?.max_tokens, 2048);
  assert.equal(offBody?.temperature, 0.35);
});

test("思考耗尽只请求一次且保留失败用量", async () => {
  let calls = 0;
  const rows: any[] = [];
  setLightweightTelemetryObserver(row => rows.push(row));
  try {
    await assert.rejects(callLightweightProvider({
      provider: { id:"test", type:"openai-compatible", baseUrl:"https://test.invalid", apiKey:"dummy" } as never,
      model:"demo", instructions:"", userPrompt:"test", signal:new AbortController().signal,
      fetchImpl: async () => {
        calls++;
        return Response.json({ choices:[{finish_reason:"length",message:{content:"",reasoning_content:"hidden"}}],
          usage:{prompt_tokens:10,completion_tokens:220,total_tokens:230} });
      }
    }), /reasoning_exhausted/);
    assert.equal(calls,1);
    assert.equal(rows[0].totalTokens,230);
    assert.equal(rows[0].errorCode,"reasoning_exhausted");
  } finally { setLightweightTelemetryObserver(); }
});

import { MemoryAutoGovernor } from "./memory-bridge/memory-auto-governor.js";
test("记忆治理每轮三次失败熔断，保留未决冲突，下轮重新尝试", async () => {
  const requests: Record<string,unknown>[] = [];
  const entry = {title:"test",content:"test",pinned:true,relatedPaths:[]};
  const governor = new MemoryAutoGovernor({
    governanceStore:{
      ensureLoaded:async()=>{}, listConflicts:async()=>Array(6).fill({status:"open",incomingDraft:entry}),
      getEntryById:async()=>entry, readEntryBody:async()=>({body:"test"}),
    },
    providers:{list:()=>[{id:"test",enabled:true,type:"openai-compatible",baseUrl:"https://test.invalid",apiKey:"dummy",models:["gpt-mini"]}]},
    fetchImpl:async (_:unknown,init:RequestInit)=>{
      requests.push(JSON.parse(String(init.body)));
      return Response.json({choices:[{message:{content:""}}]});
    }
  } as never);
  for (let i=1;i<=2;i++) {
    assert.equal((await governor.adjudicateOpenConflicts()).leftOpen,6);
    assert.equal(requests.length,3*i);
  }
  assert.equal(requests[0].reasoning_effort,"none");
  assert.equal(requests[0].max_tokens,600);
});

test("Responses incomplete 保留思考用量，不再走聊天协议", async () => {
  let calls = 0;
  let used: LightweightLlmUsage | undefined;
  await assert.rejects(callLightweightProvider({
    provider:{id:"test",type:"openai-compatible",modelApi:"openai-responses",baseUrl:"https://test.invalid",apiKey:"dummy"} as never,
    model:"demo", instructions:"", userPrompt:"test", signal:new AbortController().signal,
    onUsage: usage => { used = usage; },
    fetchImpl:async()=>{
      calls++;
      return new Response('data: {"type":"response.incomplete","response":{"usage":{"input_tokens":7,"output_tokens":9,"output_tokens_details":{"reasoning_tokens":8}}}}\n\n');
    }
  }),/response_incomplete/);
  assert.equal(calls,1);
  assert.equal(used?.reasoningOutputTokens,8);
  assert.equal(used?.totalTokens,16);
});
