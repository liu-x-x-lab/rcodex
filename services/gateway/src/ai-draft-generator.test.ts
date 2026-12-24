import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import os from "node:os";
import test from "node:test";
import type http from "node:http";
import {
  AI_DRAFT_FALLBACK_PATH_HIGH_EFFORT_TIMEOUT_MS,
  AI_DRAFT_FALLBACK_PATH_TIMEOUT_MS,
  AI_DRAFT_FAST_PATH_HIGH_EFFORT_TIMEOUT_MS,
  AI_DRAFT_FAST_PATH_TIMEOUT_MS,
  AI_DRAFT_MAX_TOKENS,
  AI_DRAFT_RATE_LIMIT_MAX_REQUESTS,
  AI_DRAFT_RATE_LIMIT_WINDOW_MS,
  AI_DRAFT_TEMPERATURE,
  AiDraftGenerationError,
  createHttpDisconnectAbortController,
  generateAiDraftJson,
  isHighReasoningEffort,
  resetAiDraftGuardsForTests,
  resolveAiDraftFallbackTimeoutMs,
  resolveAiDraftFastTimeoutMs,
  type AiDraftSessionAccess,
} from "./ai-draft-generator.js";

test.beforeEach(() => {
  resetAiDraftGuardsForTests();
});

test.afterEach(() => {
  resetAiDraftGuardsForTests();
});
import type { StartSessionRequest } from "./codex-session-manager.js";
import type { StoredProviderConfig } from "./provider-config.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import { UsageLedgerStore } from "./usage-ledger.js";

function makeHttpProvider(overrides: Partial<StoredProviderConfig> = {}): StoredProviderConfig {
  return {
    id: "http-1",
    type: "openai-compatible",
    providerName: "deepseek",
    displayName: "DeepSeek",
    enabled: true,
    baseUrl: "http://127.0.0.1:9999/v1",
    apiKey: "sk-test",
    models: ["deepseek-chat"],
    defaultModel: "deepseek-chat",
    modelsSource: "manual",
    updatedAt: "2026-12-08T00:00:00.000Z",
    order: 0,
    ...overrides,
  } as StoredProviderConfig;
}

function makeCliProvider(
  type: "antigravity" | "claude-code" | "pi-agent" | "deveco-code" = "antigravity",
  id = `${type}-1`,
): StoredProviderConfig {
  const base = {
    id,
    type,
    displayName: type,
    enabled: true,
    models: ["default-cli-model"],
    defaultModel: "default-cli-model",
    modelsSource: "manual" as const,
    updatedAt: "2026-12-08T00:00:00.000Z",
    order: 1,
  };
  if (type === "claude-code") {
    return { ...base, command: "claude", homePath: "/tmp", permissionMode: "default", autoApprove: true } as StoredProviderConfig;
  }
  if (type === "pi-agent") {
    return { ...base, modelProvider: "openai", thinkingLevel: "medium", trustMode: "auto" } as StoredProviderConfig;
  }
  return base as StoredProviderConfig;
}

test("generateAiDraftJson Fast Path 复用轻量链路、传参受控并记入 ai-draft 账本", async () => {
  const httpProvider = makeHttpProvider();
  const cliProvider = makeCliProvider("antigravity");
  const ledger = new UsageLedgerStore();
  let capturedBody: Record<string, unknown> | undefined;

  const result = await generateAiDraftJson({
    instructions: "只输出 JSON 草稿",
    userPrompt: "创建一个代码审查小助手",
    selection: {
      provider: "openai-compatible",
      providerConfigId: httpProvider.id,
      model: "deepseek-chat",
      reasoningEffort: "high",
    },
    providers: {
      list: () => [cliProvider, httpProvider],
      get: (id) => (id === httpProvider.id ? httpProvider : id === cliProvider.id ? cliProvider : undefined),
    },
    onUsage: (rec) => {
      ledger.recordLightweightUsage(rec);
    },
    fetchImpl: async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '```json\n{"name":"代码审查官","description":"严谨评审提交质量",}\n```',
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 45, total_tokens: 165 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  assert.equal(result.path, "fast");
  assert.equal(result.providerConfigId, httpProvider.id);
  assert.equal(result.model, "deepseek-chat");
  assert.deepEqual(result.data, { name: "代码审查官", description: "严谨评审提交质量" });
  assert.equal(capturedBody?.max_tokens, AI_DRAFT_MAX_TOKENS);
  assert.equal(capturedBody?.temperature, AI_DRAFT_TEMPERATURE);
  assert.equal(capturedBody?.reasoning_effort, "high");

  const ledgerSession = ledger.toSnapshot().sessions["lw:ai-draft:http-1:deepseek-chat"];
  assert.equal(ledgerSession?.meta?.channel, "ai-draft");
  assert.equal(ledgerSession?.totalTokens, 165);
  assert.match(ledgerSession?.meta?.title ?? "", /AI 创建草稿/);
});

test("generateAiDraftJson Fallback Path 兼容无 baseUrl 的本地 CLI/OAuth Provider 且隐藏会话", async () => {
  const claudeProvider = makeCliProvider("claude-code");
  const agyProvider = makeCliProvider("antigravity");
  const started: StartSessionRequest[] = [];
  const hiddenIds: string[] = [];

  const sessions: AiDraftSessionAccess = {
    async startSession(input) {
      started.push(input);
      return {
        id: `draft_sess_${started.length}`,
        status: "running",
        provider: input.provider ?? "antigravity",
        workspacePath: input.workspacePath ?? os.tmpdir(),
        createdAt: "2026-12-08T00:00:00.000Z",
        lastUpdatedAt: "2026-12-08T00:00:00.000Z",
      } as RemoteSession;
    },
    hideSession(sessionId) {
      hiddenIds.push(sessionId);
      return undefined;
    },
    async waitForSessionTerminal(sessionId) {
      return {
        id: sessionId,
        status: "completed",
      } as RemoteSession;
    },
    listRecentSessionEvents() {
      return [
        {
          seq: 1,
          message: {
            type: "session-output",
            sessionId: "draft_sess_1",
            payload: {
              eventType: "item/completed",
              jsonPayload: {
                item: {
                  type: "agentMessage",
                  phase: "final_answer",
                  text: '{"name":"发布官","role":"ops"}',
                },
              },
            },
          },
        } as unknown as SessionTimelineEntry,
      ];
    },
    async interruptSession() {
      return undefined;
    },
  };

  // 1. 显式选择 claude-code（不得传入 permissionMode，避免 runtime 抛错；reasoningEffort="default" 自动过滤）
  const claudeResult = await generateAiDraftJson({
    instructions: "输出 JSON",
    userPrompt: "创建发布小助手",
    selection: {
      provider: "claude-code",
      providerConfigId: claudeProvider.id,
      model: "claude-sonnet",
      reasoningEffort: "default",
    },
    providers: {
      list: () => [claudeProvider, agyProvider],
      get: (id) => (id === claudeProvider.id ? claudeProvider : agyProvider),
    },
    sessions,
  });

  assert.equal(claudeResult.path, "fallback");
  assert.deepEqual(claudeResult.data, { name: "发布官", role: "ops" });
  assert.equal(started[0]?.workspacePath, os.tmpdir());
  assert.equal(started[0]?.memoryMode, "disabled");
  assert.equal(started[0]?.approvalDelegationPolicy, "patrol-readonly");
  assert.equal(started[0]?.runtimeConfig?.permissionMode, undefined);
  assert.equal(started[0]?.runtimeConfig?.reasoningEffort, undefined);
  assert.deepEqual(hiddenIds, ["draft_sess_1"]);

  // 2. 未指定模型且全站无 HTTP Provider 时自动回落至首个可用 CLI Provider（antigravity 携带 ask + patrol-readonly）
  const autoFallbackResult = await generateAiDraftJson({
    instructions: "输出 JSON",
    userPrompt: "创建默认小助手",
    providers: {
      list: () => [agyProvider],
      get: () => agyProvider,
    },
    sessions,
  });
  assert.equal(autoFallbackResult.path, "fallback");
  assert.equal(autoFallbackResult.providerType, "antigravity");
  assert.equal(started[1]?.runtimeConfig?.permissionMode, "ask");
});

test("generateAiDraftJson 处理无可用 Provider、超时、非法 JSON 与断连中断会话", async () => {
  // 1. 无任何启用 Provider -> 422 ai_draft_provider_unavailable
  await assert.rejects(
    generateAiDraftJson({
      instructions: "sys",
      userPrompt: "user",
      providers: {
        list: () => [makeHttpProvider({ enabled: false })],
        get: () => undefined,
      },
    }),
    (err: unknown) =>
      err instanceof AiDraftGenerationError
      && err.statusCode === 422
      && err.code === "ai_draft_provider_unavailable",
  );

  // 2. Fast Path 超时 -> 504 ai_draft_timeout
  const httpProvider = makeHttpProvider();
  await assert.rejects(
    generateAiDraftJson({
      instructions: "sys",
      userPrompt: "user",
      providers: { list: () => [httpProvider], get: () => httpProvider },
      fastTimeoutMs: 100,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        }),
    }),
    (err: unknown) =>
      err instanceof AiDraftGenerationError
      && err.statusCode === 504
      && err.code === "ai_draft_timeout",
  );

  // 3. Fast Path 非法 JSON -> 502 ai_draft_parse_failed
  await assert.rejects(
    generateAiDraftJson({
      instructions: "sys",
      userPrompt: "user",
      providers: { list: () => [httpProvider], get: () => httpProvider },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: "抱歉，我无法生成" } }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    }),
    (err: unknown) =>
      err instanceof AiDraftGenerationError
      && err.statusCode === 502
      && err.code === "ai_draft_parse_failed",
  );

  // 4. Fallback Path 请求取消时立即 interruptSession 并返回 499 ai_draft_aborted
  const agy = makeCliProvider("antigravity");
  const interrupted: string[] = [];
  const abortController = new AbortController();
  const sessions: AiDraftSessionAccess = {
    async startSession() {
      return { id: "draft_abort_1", status: "running", provider: "antigravity" } as RemoteSession;
    },
    hideSession: () => undefined,
    waitForSessionTerminal(_id, opts) {
      const signal = typeof opts === "object" ? opts.abortSignal : undefined;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("session_terminal_wait_aborted")), { once: true });
        setTimeout(() => abortController.abort(), 20);
      });
    },
    listRecentSessionEvents: () => [],
    async interruptSession(sessionId) {
      interrupted.push(sessionId);
      return undefined;
    },
  };

  await assert.rejects(
    generateAiDraftJson({
      instructions: "sys",
      userPrompt: "user",
      signal: abortController.signal,
      providers: { list: () => [agy], get: () => agy },
      sessions,
    }),
    (err: unknown) =>
      err instanceof AiDraftGenerationError
      && err.statusCode === 499
      && err.code === "ai_draft_aborted",
  );
  assert.deepEqual(interrupted, ["draft_abort_1"]);

  // 5. HTTP 断连监听器：正常结束后触发 res.close 不误中断，未写完提前 close 触发 abort
  const req1 = new EventEmitter() as unknown as http.IncomingMessage;
  const res1 = Object.assign(new EventEmitter(), { writableFinished: true }) as unknown as http.ServerResponse;
  const hook1 = createHttpDisconnectAbortController(req1, res1);
  res1.emit("close");
  assert.equal(hook1.controller.signal.aborted, false);
  hook1.dispose();

  const req2 = new EventEmitter() as unknown as http.IncomingMessage;
  const res2 = Object.assign(new EventEmitter(), { writableFinished: false }) as unknown as http.ServerResponse;
  const hook2 = createHttpDisconnectAbortController(req2, res2);
  res2.emit("close");
  assert.equal(hook2.controller.signal.aborted, true);
  hook2.dispose();
});

test("generateAiDraftJson 强制单并发锁（429 ai_draft_in_progress）与 60s 滑动窗限流（429 ai_draft_rate_limited）", async () => {
  const httpProvider = makeHttpProvider();
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  // 1. 并发发起第 2 次请求立即返回 429 ai_draft_in_progress，且 finally 释放锁后可继续调用
  let nowMs = 1_000_000;
  const firstCall = generateAiDraftJson({
    instructions: "sys",
    userPrompt: "p1",
    providers: { list: () => [httpProvider], get: () => httpProvider },
    now: () => nowMs,
    fetchImpl: async () => {
      await firstGate;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"name":"ok"}' } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  await assert.rejects(
    generateAiDraftJson({
      instructions: "sys",
      userPrompt: "p2",
      providers: { list: () => [httpProvider], get: () => httpProvider },
      now: () => nowMs,
    }),
    (err: unknown) =>
      err instanceof AiDraftGenerationError
      && err.statusCode === 429
      && err.code === "ai_draft_in_progress",
  );

  releaseFirst();
  assert.deepEqual((await firstCall).data, { name: "ok" });

  // 2. 即使上次调用抛错（如 502），finally 也必须释放单并发锁；并在 60s 内第 7 次调用触发限流
  await assert.rejects(
    generateAiDraftJson({
      instructions: "sys",
      userPrompt: "bad-json",
      providers: { list: () => [httpProvider], get: () => httpProvider },
      now: () => nowMs,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: "not-json" } }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    }),
    (err: unknown) =>
      err instanceof AiDraftGenerationError
      && err.statusCode === 502
      && err.code === "ai_draft_parse_failed",
  );

  // 已消耗 2 次（firstCall + bad-json），再连续成功发起至满 6 次上限
  for (let i = 2; i < AI_DRAFT_RATE_LIMIT_MAX_REQUESTS; i += 1) {
    nowMs += 1_000;
    const res = await generateAiDraftJson({
      instructions: "sys",
      userPrompt: `p-${i}`,
      providers: { list: () => [httpProvider], get: () => httpProvider },
      now: () => nowMs,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: '{"name":"ok"}' } }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });
    assert.deepEqual(res.data, { name: "ok" });
  }

  // 第 7 次在 60s 窗口内被拦截 -> 429 ai_draft_rate_limited
  await assert.rejects(
    generateAiDraftJson({
      instructions: "sys",
      userPrompt: "overflow",
      providers: { list: () => [httpProvider], get: () => httpProvider },
      now: () => nowMs + 100,
    }),
    (err: unknown) =>
      err instanceof AiDraftGenerationError
      && err.statusCode === 429
      && err.code === "ai_draft_rate_limited",
  );

  // 推进时间超过 60s 滑动窗口后恢复配额
  nowMs += AI_DRAFT_RATE_LIMIT_WINDOW_MS + 1;
  const recovered = await generateAiDraftJson({
    instructions: "sys",
    userPrompt: "recovered",
    providers: { list: () => [httpProvider], get: () => httpProvider },
    now: () => nowMs,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: '{"name":"recovered"}' } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  assert.deepEqual(recovered.data, { name: "recovered" });
});

test("generateAiDraftJson Fast Path 推理强度归一化（off->none、default 忽略）与高强度超时放宽", async () => {
  assert.equal(isHighReasoningEffort("high"), true);
  assert.equal(isHighReasoningEffort("xhigh"), true);
  assert.equal(isHighReasoningEffort("ultra"), true);
  assert.equal(isHighReasoningEffort("max"), true);
  assert.equal(isHighReasoningEffort("medium"), false);
  assert.equal(isHighReasoningEffort("low"), false);
  assert.equal(isHighReasoningEffort("off"), false);
  assert.equal(isHighReasoningEffort("default"), false);
  assert.equal(isHighReasoningEffort(undefined), false);

  assert.equal(resolveAiDraftFastTimeoutMs({ reasoningEffort: "high" }), AI_DRAFT_FAST_PATH_HIGH_EFFORT_TIMEOUT_MS);
  assert.equal(resolveAiDraftFastTimeoutMs({ reasoningEffort: "xhigh" }), AI_DRAFT_FAST_PATH_HIGH_EFFORT_TIMEOUT_MS);
  assert.equal(resolveAiDraftFastTimeoutMs({ reasoningEffort: "ultra" }), AI_DRAFT_FAST_PATH_HIGH_EFFORT_TIMEOUT_MS);
  assert.equal(resolveAiDraftFastTimeoutMs({ reasoningEffort: "max" }), AI_DRAFT_FAST_PATH_HIGH_EFFORT_TIMEOUT_MS);
  assert.equal(resolveAiDraftFastTimeoutMs({ reasoningEffort: "medium" }), AI_DRAFT_FAST_PATH_TIMEOUT_MS);
  assert.equal(resolveAiDraftFastTimeoutMs({ reasoningEffort: "high" }, 1234), 1234);

  assert.equal(
    resolveAiDraftFallbackTimeoutMs({ reasoningEffort: "high" }),
    AI_DRAFT_FALLBACK_PATH_HIGH_EFFORT_TIMEOUT_MS,
  );
  assert.equal(resolveAiDraftFallbackTimeoutMs({ reasoningEffort: "medium" }), AI_DRAFT_FALLBACK_PATH_TIMEOUT_MS);
  assert.equal(resolveAiDraftFallbackTimeoutMs({ reasoningEffort: "max" }, 2345), 2345);

  const httpProvider = makeHttpProvider();
  const capturedBodies: Array<Record<string, unknown>> = [];

  await generateAiDraftJson({
    instructions: "sys",
    userPrompt: "p-off",
    selection: {
      provider: "openai-compatible",
      providerConfigId: httpProvider.id,
      model: "deepseek-chat",
      reasoningEffort: "off",
    },
    providers: { list: () => [httpProvider], get: () => httpProvider },
    fetchImpl: async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"name":"ok-off"}' } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  await generateAiDraftJson({
    instructions: "sys",
    userPrompt: "p-default",
    selection: {
      provider: "openai-compatible",
      providerConfigId: httpProvider.id,
      model: "deepseek-chat",
      reasoningEffort: "default",
    },
    providers: { list: () => [httpProvider], get: () => httpProvider },
    fetchImpl: async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"name":"ok-default"}' } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  assert.equal(capturedBodies[0]?.reasoning_effort, "none");
  assert.equal("reasoning_effort" in (capturedBodies[1] ?? {}), false);
});

test("Fallback Path 隔离隐藏会话（internalOrigin=ai-draft / disableDynamicSkills=true）并加固约束提示词", async () => {
  const agyProvider = makeCliProvider("antigravity");
  const started: StartSessionRequest[] = [];
  const sessions: AiDraftSessionAccess = {
    async startSession(input) {
      started.push(input);
      return { id: "draft_iso_1", status: "running", provider: "antigravity" } as RemoteSession;
    },
    hideSession: () => undefined,
    async waitForSessionTerminal(sessionId) {
      return { id: sessionId, status: "completed" } as RemoteSession;
    },
    listRecentSessionEvents() {
      return [
        {
          seq: 1,
          message: {
            type: "session-output",
            sessionId: "draft_iso_1",
            payload: {
              eventType: "item/completed",
              jsonPayload: { item: { type: "agentMessage", text: '{"name":"隔离草稿"}' } },
            },
          },
        } as unknown as SessionTimelineEntry,
      ];
    },
    async interruptSession() {
      return undefined;
    },
  };

  const res = await generateAiDraftJson({
    instructions: "基础字段说明",
    userPrompt: "创建架构官",
    providers: { list: () => [agyProvider], get: () => agyProvider },
    sessions,
  });
  assert.deepEqual(res.data, { name: "隔离草稿" });
  assert.equal(started[0]?.internalOrigin, "ai-draft");
  assert.equal(started[0]?.disableDynamicSkills, true);
  assert.match(started[0]?.hiddenInstructions ?? "", /仅输出单个合法 JSON 对象/);
  assert.match(started[0]?.hiddenInstructions ?? "", /严禁反问管理员/);

  // 验证 SessionStartAndBranchController 在 internalOrigin="ai-draft" 时彻底跳过动态 Skill 注入
  const { SessionStartAndBranchController } = await import("./session/session-start-and-branch.js");
  let skillAggregatorCalled = 0;
  let capturedAdapterHidden: string | undefined;
  const controller = new SessionStartAndBranchController({
    config: { allowedFilesystemRoots: [os.tmpdir()] },
    runtimeAdapters: {
      isManaged: () => true,
      get: () => ({
        provider: "antigravity",
        providerType: "antigravity",
        defaultCommand: "antigravity",
        defaultArgs: [],
        modelProvider: "antigravity",
        assertTurnConfig: () => undefined,
        resolveModelLabel: (m: string | undefined) => m,
        start: async (sessionInput: Record<string, unknown>, _check: unknown, _events: unknown, hidden?: string) => {
          capturedAdapterHidden = hidden;
          return sessionInput as unknown as RemoteSession;
        },
      }),
      getManaged: () => ({ displayName: "Antigravity CLI" }),
    },
    runtimeCapabilityAggregator: {
      buildContextSkillPromptInstructions: async () => {
        skillAggregatorCalled += 1;
        return "POLLUTED_SKILL_BRAINSTORMING";
      },
    },
    checkProviderBinding: () => undefined,
  } as never);

  await controller.startSession({
    sessionType: "development",
    workspacePath: os.tmpdir(),
    prompt: "生成 JSON",
    provider: "antigravity",
    providerConfig: agyProvider,
    internalOrigin: "ai-draft",
    disableDynamicSkills: true,
    hiddenInstructions: "ONLY_JSON_DRAFT",
  });
  assert.equal(skillAggregatorCalled, 0);
  assert.equal(capturedAdapterHidden, "ONLY_JSON_DRAFT");
});

test("Fallback Path 兼容多段 ACP 输出、delta 流式回退与空输出明确报错", async () => {
  const agyProvider = makeCliProvider("antigravity");
  let currentEvents: SessionTimelineEntry[] = [];
  const sessions: AiDraftSessionAccess = {
    async startSession() {
      return { id: "draft_acp_1", status: "running", provider: "antigravity" } as RemoteSession;
    },
    hideSession: () => undefined,
    async waitForSessionTerminal(sessionId) {
      return { id: sessionId, status: "completed" } as RemoteSession;
    },
    listRecentSessionEvents: () => currentEvents,
    async interruptSession() {
      return undefined;
    },
  };

  // 1. 多段 ACP item/completed（无 phase）：首段含 JSON，末段是总结废话 -> 倒序遍历提取出首段 JSON
  currentEvents = [
    {
      seq: 1,
      message: {
        type: "session-output",
        sessionId: "draft_acp_1",
        payload: {
          eventType: "item/completed",
          jsonPayload: { item: { type: "agentMessage", phase: "commentary", text: '{"ignored":true}' } },
        },
      },
    } as unknown as SessionTimelineEntry,
    {
      seq: 2,
      message: {
        type: "session-output",
        sessionId: "draft_acp_1",
        payload: {
          eventType: "item/completed",
          jsonPayload: {
            item: {
              id: "m0",
              type: "agentMessage",
              text: '```json\n{"name":"ACP多段助手","description":"来自前段有效JSON"}\n```',
            },
          },
        },
      },
    } as unknown as SessionTimelineEntry,
    {
      seq: 3,
      message: {
        type: "session-output",
        sessionId: "draft_acp_1",
        payload: {
          eventType: "item/completed",
          jsonPayload: { item: { id: "m1", type: "agentMessage", text: "以上草稿已生成完毕，请查看。" } },
        },
      },
    } as unknown as SessionTimelineEntry,
  ];
  const multiSegRes = await generateAiDraftJson({
    instructions: "sys",
    userPrompt: "p1",
    providers: { list: () => [agyProvider], get: () => agyProvider },
    sessions,
  });
  assert.deepEqual(multiSegRes.data, { name: "ACP多段助手", description: "来自前段有效JSON" });

  // 2. 缺少 item/completed 或末段非 JSON 时，通过 item/agentMessage/delta 拼接回退提取完整 JSON
  currentEvents = [
    {
      seq: 1,
      message: {
        type: "session-output",
        sessionId: "draft_acp_1",
        payload: {
          eventType: "item/agentMessage/delta",
          chunk: '{"name":"流式拼接助手",',
          jsonPayload: { itemId: "turn:message:0" },
        },
      },
    } as unknown as SessionTimelineEntry,
    {
      seq: 2,
      message: {
        type: "session-output",
        sessionId: "draft_acp_1",
        payload: {
          eventType: "item/agentMessage/delta",
          chunk: '"description":"delta恢复成功"}',
          jsonPayload: { itemId: "turn:message:0" },
        },
      },
    } as unknown as SessionTimelineEntry,
  ];
  const deltaRes = await generateAiDraftJson({
    instructions: "sys",
    userPrompt: "p2",
    providers: { list: () => [agyProvider], get: () => agyProvider },
    sessions,
  });
  assert.deepEqual(deltaRes.data, { name: "流式拼接助手", description: "delta恢复成功" });

  // 3. 模型仅输出 commentary 或完全空输出 -> 抛出明确空输出错误（ai_draft_empty_output）而非误报非合法 JSON
  currentEvents = [
    {
      seq: 1,
      message: {
        type: "session-output",
        sessionId: "draft_acp_1",
        payload: {
          eventType: "item/completed",
          jsonPayload: { item: { type: "agentMessage", phase: "commentary", text: "正在思考..." } },
        },
      },
    } as unknown as SessionTimelineEntry,
  ];
  await assert.rejects(
    generateAiDraftJson({
      instructions: "sys",
      userPrompt: "p3",
      providers: { list: () => [agyProvider], get: () => agyProvider },
      sessions,
    }),
    (err: unknown) =>
      err instanceof AiDraftGenerationError
      && err.statusCode === 502
      && err.code === "ai_draft_empty_output"
      && /为空/.test(err.message),
  );
});

test("JSON 提取加固（跳过前后说明花括号 + 字符串内裸英文双引号线性修复）与失败可观测告警", async (context) => {
  const warnings: unknown[][] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };
  context.after(() => {
    console.warn = originalWarn;
  });

  const httpProvider = makeHttpProvider();
  const agyProvider = makeCliProvider("antigravity");

  // 1. 前后含 {占位符} 干扰 + 字符串内偶发未转义裸英文双引号
  const messyResponse = [
    "下面是草稿（字段模板参见 {name, identity}）：",
    "",
    "```json",
    "{",
    '  "name": "严谨代码官",',
    '  "description": "负责审查 "核心" 链路，绝不说 "好的", 直接给结论",',
    '  "identity": "# 身份\\n严禁输出 "收到我来看看" 等空话。"',
    "}",
    "```",
    "",
    "尾注：{请勿手动修改占位符}",
  ].join("\n");

  const fencedRes = await generateAiDraftJson({
    instructions: "sys",
    userPrompt: "p-messy-fenced",
    providers: { list: () => [httpProvider], get: () => httpProvider },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: messyResponse } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  assert.equal(fencedRes.data.name, "严谨代码官");
  assert.match(String(fencedRes.data.description), /核心/);
  assert.match(String(fencedRes.data.identity), /收到我来看看/);

  // 2. 无代码块但前后均有 {干扰花括号} -> 括号配对扫描跳过无效占位符并提取真实对象
  const bareWithBraces = '格式参考 {format}：\n{"name":"括号配对官","soul":"不要说 "随便" 就好"}\n结束 {end}';
  const bareRes = await generateAiDraftJson({
    instructions: "sys",
    userPrompt: "p-messy-bare",
    providers: { list: () => [httpProvider], get: () => httpProvider },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: bareWithBraces } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  assert.equal(bareRes.data.name, "括号配对官");

  // 3. 解析失败时输出脱敏 console.warn（channel/providerType/model/sessionId/rawLength/首尾200字预览）
  const longBadText = `前缀说明 sk-secret1234567890 ${"甲".repeat(260)} 末尾提问：请问你需要哪一种？`;
  const failSessions: AiDraftSessionAccess = {
    async startSession() {
      return { id: "draft_fail_obs_1", status: "running", provider: "antigravity" } as RemoteSession;
    },
    hideSession: () => undefined,
    async waitForSessionTerminal(sessionId) {
      return { id: sessionId, status: "completed" } as RemoteSession;
    },
    listRecentSessionEvents: () => [
      {
        seq: 1,
        message: {
          type: "session-output",
          sessionId: "draft_fail_obs_1",
          payload: {
            eventType: "item/completed",
            jsonPayload: { item: { type: "agentMessage", text: longBadText } },
          },
        },
      } as unknown as SessionTimelineEntry,
    ],
    async interruptSession() {
      return undefined;
    },
  };

  await assert.rejects(
    generateAiDraftJson({
      instructions: "sys",
      userPrompt: "p-fail-obs",
      selection: { provider: "antigravity", providerConfigId: agyProvider.id, model: "gemini-4-neon" },
      providers: { list: () => [agyProvider], get: () => agyProvider },
      sessions: failSessions,
    }),
    (err: unknown) => err instanceof AiDraftGenerationError && err.code === "ai_draft_parse_failed",
  );

  const warnCall = warnings.find(
    (args) => typeof args[0] === "string" && args[0].includes("[ai-draft] 结构化 JSON 解析失败:"),
  );
  assert.ok(warnCall);
  const warnMeta = warnCall[1] as Record<string, unknown>;
  assert.equal(warnMeta.channel, "fallback");
  assert.equal(warnMeta.providerType, "antigravity");
  assert.equal(warnMeta.model, "gemini-4-neon");
  assert.equal(warnMeta.sessionId, "draft_fail_obs_1");
  assert.equal(warnMeta.rawLength, longBadText.length);
  assert.equal(typeof warnMeta.headPreview, "string");
  assert.equal(typeof warnMeta.tailPreview, "string");
  assert.equal((warnMeta.headPreview as string).includes("sk-secret1234567890"), false);
  assert.ok([...(warnMeta.headPreview as string)].length <= 200);
  assert.ok([...(warnMeta.tailPreview as string)].length <= 200);
});
