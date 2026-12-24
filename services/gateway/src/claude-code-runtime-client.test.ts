import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ClaudeCodeRuntimeClient, probeClaudeCommandVersion } from "./claude-code-runtime-client.js";
import { loadGatewayConfig } from "./config.js";

test("Claude Code runtime 不直接执行同步工作目录创建", async () => {
  const source = await import("node:fs/promises").then((fs) =>
    fs.readFile(new URL("./claude-code-runtime-client.ts", import.meta.url), "utf8")
  );

  assert.doesNotMatch(source, /statSync|mkdirSync/);
});

test("Claude Code provider 未启用时诊断不阻塞 Gateway 启动", async () => {
  const client = new ClaudeCodeRuntimeClient(loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "false" }));

  const availability = await client.checkAvailability();

  assert.equal(availability.enabled, false);
  assert.equal(availability.command, "claude");
  assert.match(availability.error ?? "", /未启用/);
});

test("Claude Code runtime 优先使用会话选择的模型", async () => {
  let capturedModel: string | undefined;
  let capturedEffort: string | undefined;
  async function* messages() {
    yield {
      type: "system",
      session_id: "claude-provider-session",
      model: "claude-opus-4-6",
    };
  }
  const fakeQuery = Object.assign(messages(), {
    interrupt: async () => {},
  });
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({
      GATEWAY_ENABLE_CLAUDE_CODE: "true",
      CLAUDE_DEFAULT_MODEL: "claude-sonnet-default",
    }),
    ((input: { options: { model?: string; effort?: string } }) => {
      capturedModel = input.options.model;
      capturedEffort = input.options.effort;
      return fakeQuery as never;
    }) as never,
  );

  const started = await client.startTurn({
    sessionId: "gateway-session",
    workspacePath: "/tmp",
    prompt: "测试模型透传",
    model: "claude-opus-4-6",
    reasoningEffort: "max",
  });

  assert.equal(capturedModel, "claude-opus-4-6");
  assert.equal(capturedEffort, "max");
  assert.equal(started.providerSessionId, "claude-provider-session");
});

test("Claude 元数据探针不输入用户消息且查询后关闭 Query", async () => {
  let closed = false;
  let prompt: AsyncIterable<unknown> | undefined;
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({}),
    ((input: { prompt: AsyncIterable<unknown> }) => {
      prompt = input.prompt;
      return {
        supportedModels: async () => [{
          value: "alias", resolvedModel: "native-model", displayName: "Native",
          supportsEffort: true, supportedEffortLevels: ["max"],
        }],
        close: () => { closed = true; },
      } as never;
    }) as never,
  );
  const runtime = {
    enabled: true, command: "claude", homePath: "", defaultModel: "",
    models: [], permissionMode: "default" as const, autoApprove: false,
  };
  const models = await client.discoverModels(runtime, new AbortController().signal);
  assert.equal(closed, true);
  assert.deepEqual(models.map((model) => model.id), ["native-model"]);
  assert.equal(models[0]?.label, "native-model");
  assert.deepEqual(models[0]?.supportedReasoningEfforts, ["max"]);
  assert.equal((await prompt![Symbol.asyncIterator]().next()).done, true);
});

test("Claude 扩展探针按工作区读取用户级设置且不输入用户消息", async () => {
  let closed = false;
  let prompt: AsyncIterable<unknown> | undefined;
  let options: { cwd?: string; settingSources?: string[]; settings?: unknown } | undefined;
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({}),
    ((input: { prompt: AsyncIterable<unknown>; options: typeof options }) => {
      prompt = input.prompt;
      options = input.options;
      return {
        supportedCommands: async () => [{ name: "u-skill", description: "x (user)", argumentHint: "" }],
        supportedAgents: async () => [{ name: "u-agent", description: "x" }],
        mcpServerStatus: async () => [{ name: "github", status: "connected" }],
        close: () => { closed = true; },
      } as never;
    }) as never,
  );
  const runtime = {
    enabled: true, command: "claude", homePath: "/tmp/home", defaultModel: "",
    models: [], permissionMode: "default" as const, autoApprove: false,
  };
  const snapshot = await client.inspectExtensions(runtime, "/data/project");
  assert.equal(closed, true);
  assert.equal(options?.cwd, "/data/project");
  assert.deepEqual(options?.settingSources, ["user", "project", "local"]);
  // 未配置地址和密钥时沿用 CLI 自身登录态，不写入 flag 层。
  assert.equal(options?.settings, undefined);
  assert.deepEqual(snapshot.commands.map((item) => item.name), ["u-skill"]);
  assert.deepEqual(snapshot.agents.map((item) => item.name), ["u-agent"]);
  assert.deepEqual(snapshot.mcpServers.map((item) => item.name), ["github"]);
  assert.equal((await prompt![Symbol.asyncIterator]().next()).done, true);
});

test("Claude 扩展探针超时后关闭 Query", async () => {
  let closed = false;
  const never = new Promise<never>(() => {});
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({}),
    (() => ({
      supportedCommands: () => never,
      supportedAgents: () => never,
      mcpServerStatus: () => never,
      close: () => { closed = true; },
    })) as never,
  );
  const runtime = {
    enabled: true, command: "claude", homePath: "", defaultModel: "",
    models: [], permissionMode: "default" as const, autoApprove: false,
  };
  await assert.rejects(
    client.inspectExtensions(runtime, "/data/project", 20),
    /claude_extensions_timeout/,
  );
  assert.equal(closed, true);
});

test("Claude Code runtime 使用 App 保存的运行时配置", async () => {
  let capturedSettings: unknown;
  let capturedOptions:
    | {
        model?: string;
        pathToClaudeCodeExecutable?: string;
        permissionMode?: string;
        allowDangerouslySkipPermissions?: boolean;
        settingSources?: string[];
        settings?: string;
        systemPrompt?: { type?: string; preset?: string; append?: string };
        env?: NodeJS.ProcessEnv;
        canUseTool?: (
          toolName: string,
          input: Record<string, unknown>,
          options: {
            toolUseID: string;
            suggestions: unknown;
          },
        ) => Promise<unknown>;
      }
    | undefined;
  async function* messages() {
    yield {
      type: "system",
      session_id: "claude-provider-session",
      model: "claude-opus-4-6",
    };
  }
  const fakeQuery = Object.assign(messages(), {
    interrupt: async () => {},
  });
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "false" }),
    ((input: { options: typeof capturedOptions }) => {
      capturedOptions = input.options;
      assert.equal(typeof input.options?.settings, "string", "SDK 只能收到设置文件路径，不能把密钥对象写入 argv");
      capturedSettings = JSON.parse(readFileSync(input.options!.settings!, "utf8"));
      return fakeQuery as never;
    }) as never,
    () => ({
      enabled: true,
      command: "/usr/local/bin/claude",
      homePath: "/tmp/app-claude",
      baseUrl: "https://api.example.com",
      apiKey: "secret-key",
      defaultModel: "claude-sonnet-app",
      models: ["claude-sonnet-app"],
      permissionMode: "bypassPermissions",
      autoApprove: true,
    }),
  );

  await client.startTurn({
    sessionId: "gateway-session",
    workspacePath: "/tmp",
    prompt: "测试运行时配置",
  });

  assert.equal(capturedOptions?.model, "claude-sonnet-app");
  assert.equal(
    capturedOptions?.pathToClaudeCodeExecutable,
    "/usr/local/bin/claude",
  );
  assert.equal(capturedOptions?.permissionMode, "bypassPermissions");
  assert.equal(capturedOptions?.allowDangerouslySkipPermissions, true);
  // 与终端 claude 一致加载用户级与工作区设置；Provider 连接信息锁在更高优先级的 flag 层。
  assert.deepEqual(capturedOptions?.settingSources, ["user", "project", "local"]);
  assert.deepEqual(capturedSettings, {
    env: {
      ANTHROPIC_BASE_URL: "https://api.example.com",
      ANTHROPIC_API_KEY: "secret-key",
      ANTHROPIC_AUTH_TOKEN: "",
    },
    apiKeyHelper: "",
  });
  assert.equal(capturedOptions?.systemPrompt?.type, "preset");
  assert.equal(capturedOptions?.systemPrompt?.preset, "claude_code");
  assert.match(capturedOptions?.systemPrompt?.append ?? "", /简体中文/);
  assert.equal(capturedOptions?.env?.CLAUDE_CONFIG_DIR, "/tmp/app-claude");
  assert.equal(capturedOptions?.env?.ANTHROPIC_API_KEY, "secret-key");
  assert.equal(
    capturedOptions?.env?.ANTHROPIC_BASE_URL,
    "https://api.example.com",
  );
  let prompted = false;
  client.onEvent((event) => {
    if (event.type === "approval-requested") {
      prompted = true;
      client.resolvePermission(event.backendRequestId, "approved");
    }
  });
  const permissionResult = await capturedOptions?.canUseTool?.(
    "Bash",
    { command: "pwd" },
    { toolUseID: "tool-1", suggestions: [] },
  );
  assert.deepEqual(permissionResult, {
    behavior: "allow",
    updatedInput: { command: "pwd" },
  });
  assert.equal(prompted, true, "autoApprove 不能吞掉 SDK 的人工确认回调");
});

test("Claude Code runtime 每轮固定使用会话 Provider 配置快照", async () => {
  const capturedOptions: Array<{
    model?: string;
    pathToClaudeCodeExecutable?: string;
    env?: NodeJS.ProcessEnv;
  }> = [];
  let fallbackReads = 0;
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "false" }),
    ((input: {
      options: {
        model?: string;
        pathToClaudeCodeExecutable?: string;
        env?: NodeJS.ProcessEnv;
      };
    }) => {
      capturedOptions.push(input.options);
      const providerSessionId = `claude-session-${capturedOptions.length}`;
      async function* messages() {
        yield {
          type: "system",
          session_id: providerSessionId,
          model: input.options.model,
        };
      }
      return Object.assign(messages(), { interrupt: async () => {} }) as never;
    }) as never,
    () => {
      fallbackReads += 1;
      return {
        enabled: true,
        command: "/fallback/claude",
        homePath: "/fallback/home",
        baseUrl: "https://fallback.example.com",
        apiKey: "fallback-key",
        defaultModel: "fallback-model",
        models: ["fallback-model"],
        permissionMode: "default",
        autoApprove: false,
      };
    },
  );
  const firstProvider = {
    enabled: true,
    command: "/provider-a/claude",
    homePath: "/provider-a/home",
    baseUrl: "https://provider-a.example.com",
    apiKey: "provider-a-key",
    defaultModel: "claude-a",
    models: ["claude-a"],
    permissionMode: "acceptEdits" as const,
    autoApprove: false,
  };
  const secondProvider = {
    enabled: true,
    command: "/provider-b/claude",
    homePath: "/provider-b/home",
    baseUrl: "https://provider-b.example.com",
    apiKey: "provider-b-key",
    defaultModel: "claude-b",
    models: ["claude-b"],
    permissionMode: "bypassPermissions" as const,
    autoApprove: true,
  };

  const firstTurn = client.startTurn({
    sessionId: "gateway-session-a",
    workspacePath: "/tmp",
    prompt: "provider a",
    providerConfig: firstProvider,
  });
  firstProvider.command = "/mutated/claude";
  firstProvider.apiKey = "mutated-key";
  await firstTurn;
  await client.startTurn({
    sessionId: "gateway-session-b",
    workspacePath: "/tmp",
    prompt: "provider b",
    providerConfig: secondProvider,
  });

  assert.equal(fallbackReads, 0);
  assert.equal(capturedOptions[0]?.pathToClaudeCodeExecutable, "/provider-a/claude");
  assert.equal(capturedOptions[0]?.model, "claude-a");
  assert.equal(capturedOptions[0]?.env?.ANTHROPIC_API_KEY, "provider-a-key");
  assert.equal(
    capturedOptions[0]?.env?.ANTHROPIC_BASE_URL,
    "https://provider-a.example.com",
  );
  assert.equal(capturedOptions[1]?.pathToClaudeCodeExecutable, "/provider-b/claude");
  assert.equal(capturedOptions[1]?.model, "claude-b");
  assert.equal(capturedOptions[1]?.env?.ANTHROPIC_API_KEY, "provider-b-key");
});

test("Claude Code 未配置具体模型时交给 CLI 使用默认模型", async () => {
  let capturedModel: string | undefined;
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "false" }),
    ((input: { options: { model?: string } }) => {
      capturedModel = input.options.model;
      async function* messages() {
        yield {
          type: "system",
          session_id: "claude-runtime-default",
        };
      }
      return Object.assign(messages(), { interrupt: async () => {} }) as never;
    }) as never,
  );

  await client.startTurn({
    sessionId: "gateway-runtime-default",
    workspacePath: "/tmp",
    prompt: "use default",
    providerConfig: {
      enabled: true,
      command: "claude",
      homePath: "/tmp/claude",
      defaultModel: "",
      models: ["claude-sonnet"],
      permissionMode: "default",
      autoApprove: false,
    },
  });

  assert.equal(capturedModel, undefined);
});

test("Claude Code runtime 的流式消息和最终消息使用同一个 item id", async () => {
  async function* messages() {
    yield {
      type: "system",
      session_id: "claude-provider-session",
      model: "claude-sonnet-4-6",
    };
    yield {
      type: "stream_event",
      event: {
        delta: {
          text: "你好",
        },
      },
    };
    yield {
      type: "assistant",
      message: {
        content: [
          {
            type: "text",
            text: "你好",
          },
        ],
      },
    };
  }
  const fakeQuery = Object.assign(messages(), {
    interrupt: async () => {},
  });
  const outputEvents: Array<Record<string, unknown>> = [];
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }),
    (() => fakeQuery as never) as never,
  );
  client.onEvent((event) => {
    if (event.type === "output") {
      outputEvents.push(event.jsonPayload);
    }
  });

  await client.startTurn({
    sessionId: "gateway-session",
    workspacePath: "/tmp",
    prompt: "测试消息合并",
  });
  await new Promise((resolve) => setImmediate(resolve));

  const delta = outputEvents.find((event) => "delta" in event);
  const completed = outputEvents.find((event) => "item" in event);
  assert.equal(delta?.itemId, "claude-message-" + (delta?.turnId ?? ""));
  assert.equal(
    (completed?.item as { id?: string } | undefined)?.id,
    delta?.itemId,
  );
});

test("Claude Code runtime 将整轮消耗与当前上下文分开，并按模型解析窗口", async () => {
  async function* messages() {
    yield {
      type: "system",
      session_id: "claude-provider-session",
      model: "claude-opus-4-8",
    };
    yield { type: "assistant", message: { id: "api-1", role: "assistant", content: [], usage: {} } };
    await new Promise((resolve) => setImmediate(resolve));
    yield {
      type: "result",
      usage: {
        input_tokens: 37184,
        cache_read_input_tokens: 12000,
        output_tokens: 92,
      },
      modelUsage: {
        "claude-opus-4-8": { contextWindow: 1000000 },
      },
    };
  }
  const fakeQuery = Object.assign(messages(), {
    interrupt: async () => {},
    getContextUsage: async () => ({ totalTokens: 37184, rawMaxTokens: 1000000 }),
  });
  const outputEvents: Array<Record<string, unknown>> = [];
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }),
    (() => fakeQuery as never) as never,
  );
  client.onEvent((event) => {
    if (
      event.type === "output" &&
      event.eventType === "thread/tokenUsage/updated"
    ) {
      outputEvents.push(event.jsonPayload);
    }
  });

  await client.startTurn({
    sessionId: "gateway-session",
    workspacePath: "/tmp",
    prompt: "统计 token",
  });
  await new Promise((resolve) => setImmediate(resolve));

  const usage = outputEvents[0]?.tokenUsage as
    | {
        mode?: string;
        total?: {
          inputTokens?: number;
          cachedInputTokens?: number;
          outputTokens?: number;
          totalTokens?: number;
        };
        last?: {
          inputTokens?: number;
          cachedInputTokens?: number;
          outputTokens?: number;
          totalTokens?: number;
        };
        modelContextWindow?: number;
      }
    | undefined;
  assert.equal(outputEvents.length, 1);
  assert.equal(outputEvents[0]?.threadId, "claude-provider-session");
  assert.equal(usage?.mode, "delta");
  assert.equal(usage?.total?.inputTokens, 37184);
  assert.equal(usage?.total?.cachedInputTokens, 12000);
  assert.equal(usage?.total?.outputTokens, 92);
  assert.equal(usage?.total?.totalTokens, 37276);
  assert.equal(usage?.last?.totalTokens, 37184);
  assert.equal(usage?.modelContextWindow, 1000000);
});

test("Claude Code runtime 同时发射 Provider 中立的 thinking 和工具时间线", async () => {
  async function* messages() {
    yield {
      type: "system",
      subtype: "init",
      uuid: "init-1",
      session_id: "claude-provider-session",
      model: "claude-sonnet-4-6",
    };
    yield {
      type: "assistant",
      uuid: "thinking-1",
      session_id: "claude-provider-session",
      message: {
        id: "message-1",
        content: [{ type: "thinking", thinking: "检查工具参数" }],
      },
    };
    yield {
      type: "assistant",
      uuid: "tool-1-start",
      session_id: "claude-provider-session",
      message: {
        id: "message-1",
        content: [{
          type: "tool_use",
          id: "tool-1",
          name: "Bash",
          input: { command: "npm test" },
        }],
      },
    };
    yield {
      type: "user",
      uuid: "tool-1-result",
      session_id: "claude-provider-session",
      message: {
        role: "user",
        content: [{
          type: "tool_result",
          tool_use_id: "tool-1",
          content: "PASS",
        }],
      },
      tool_use_result: { stdout: "PASS", exitCode: 0 },
    };
  }
  const fakeQuery = Object.assign(messages(), {
    interrupt: async () => {},
  });
  const runtimeEvents: Array<Record<string, unknown>> = [];
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }),
    (() => fakeQuery as never) as never,
  );
  client.onEvent((event) => {
    if (event.type === "agent-runtime") {
      runtimeEvents.push(event.event as unknown as Record<string, unknown>);
    }
  });

  await client.startTurn({
    sessionId: "gateway-session",
    workspacePath: "/tmp",
    prompt: "测试统一时间线",
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.ok(runtimeEvents.some((event) => (
    event.type === "timeline"
    && (event.mutation as { item?: { kind?: string } } | undefined)?.item?.kind === "reasoning"
  )));
  assert.ok(runtimeEvents.some((event) => (
    event.type === "timeline"
    && (event.mutation as { operation?: string; patch?: { kind?: string; status?: string } } | undefined)?.operation === "complete"
    && (event.mutation as { patch?: { kind?: string; status?: string } }).patch?.kind === "tool-call"
    && (event.mutation as { patch?: { status?: string } }).patch?.status === "completed"
  )));
});

test("Claude 版本探测在命令卡住时按超时返回不可用", { skip: process.platform === "win32" }, async () => {
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "claude-probe-"));
  try {
    const script = path.join(dir, "claude");
    await fs.writeFile(script, "#!/bin/sh\nsleep 5\n", { mode: 0o755 });
    const startedAt = Date.now();
    const stuck = await probeClaudeCommandVersion(script, process.env, 200);
    assert.equal(stuck.available, false);
    assert.match(stuck.error ?? "", /超时/);
    assert.ok(Date.now() - startedAt < 3_000);

    const ok = await probeClaudeCommandVersion(process.execPath, process.env, 2_000);
    assert.equal(ok.available, true);
    assert.match(ok.version ?? "", /^v\d+/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

/**
 * 模拟 SDK 的流式输入：消费 prompt 队列，每条用户消息产出一组回复，
 * 由测试决定 result 之后是否发 idle。
 */
function createStreamingFakeQuery(
  prompt: AsyncIterable<{ message: { content: Array<{ text: string }> }; priority?: string }>,
  options: { emitIdle: boolean; holdAfterFirstResult?: Promise<void> },
) {
  const received: Array<{ text: string; priority?: string }> = [];
  const interruptCalls: unknown[] = [];
  async function* messages() {
    yield { type: "system", subtype: "init", session_id: "claude-stream-session", model: "claude-sonnet" };
    let index = 0;
    for await (const message of prompt) {
      index += 1;
      received.push({ text: message.message.content[0]?.text ?? "", priority: message.priority });
      // 与真实 CLI 一致：开启状态事件后每次开始处理输入先发 running。
      if (options.emitIdle) {
        yield { type: "system", subtype: "session_state_changed", state: "running", session_id: "claude-stream-session" };
      }
      yield {
        type: "assistant",
        session_id: "claude-stream-session",
        message: { id: `msg-${index}`, content: [{ type: "text", text: `回复 ${index}` }] },
      };
      yield { type: "result", subtype: "success", session_id: "claude-stream-session", result: `回复 ${index}` };
      if (index === 1 && options.holdAfterFirstResult) {
        await options.holdAfterFirstResult;
      }
      if (options.emitIdle) {
        yield { type: "system", subtype: "session_state_changed", state: "idle", session_id: "claude-stream-session" };
      }
    }
  }
  const query = Object.assign(messages(), {
    interrupt: async (input?: unknown) => {
      interruptCalls.push(input);
      return undefined;
    },
  });
  return { query, received, interruptCalls };
}

function waitForFinished(client: ClaudeCodeRuntimeClient) {
  return new Promise<{ status: string }>((resolve) => {
    client.onEvent((event) => {
      if (event.type === "finished") resolve(event);
    });
  });
}

test("Claude Code 使用流式输入并打开会话状态事件，空闲后自然结束", async () => {
  let fake: ReturnType<typeof createStreamingFakeQuery> | undefined;
  let capturedEnv: NodeJS.ProcessEnv | undefined;
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }),
    ((input: { prompt: never; options: { env?: NodeJS.ProcessEnv } }) => {
      capturedEnv = input.options.env;
      fake = createStreamingFakeQuery(input.prompt, { emitIdle: true });
      return fake.query as never;
    }) as never,
  );
  const finished = waitForFinished(client);

  await client.startTurn({ sessionId: "gateway-stream", workspacePath: "/tmp", prompt: "第一条" });
  assert.equal((await finished).status, "completed");
  assert.equal(capturedEnv?.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS, "1");
  assert.deepEqual(fake?.received, [{ text: "第一条", priority: undefined }]);
  assert.throws(() => client.steerSession("gateway-stream", "太晚了"), /暂时不能插话/);
});

test("Claude Code 插话写入同一进程并在新消息中另起一段回复", async () => {
  let fake: ReturnType<typeof createStreamingFakeQuery> | undefined;
  let releaseFirst: () => void = () => {};
  const holdAfterFirstResult = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const outputs: Array<Record<string, unknown>> = [];
  const runtimeTurnIds = new Set<string>();
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }),
    ((input: { prompt: never }) => {
      fake = createStreamingFakeQuery(input.prompt, { emitIdle: true, holdAfterFirstResult });
      return fake.query as never;
    }) as never,
  );
  client.onEvent((event) => {
    if (event.type === "output" && event.eventType === "item/completed") outputs.push(event.jsonPayload);
    if (event.type === "agent-runtime") runtimeTurnIds.add(event.event.turnId);
  });
  const finished = waitForFinished(client);

  const started = await client.startTurn({ sessionId: "gateway-steer", workspacePath: "/tmp", prompt: "先做 A" });
  // 等第一条 result 到达后（idle 尚未发出）再插话。
  while (!outputs.some((payload) => (payload.item as { text?: string } | undefined)?.text === "回复 1")) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  const steer = client.steerSession("gateway-steer", "再做 B");
  releaseFirst();

  assert.equal((await finished).status, "completed");
  assert.equal(steer.activeTurnId, started.activeTurnId);
  assert.deepEqual(fake?.received, [
    { text: "先做 A", priority: undefined },
    { text: "再做 B", priority: "next" },
  ]);
  const itemIds = outputs
    .filter((payload) => (payload.item as { type?: string } | undefined)?.type === "agentMessage")
    .map((payload) => (payload.item as { id: string }).id);
  assert.deepEqual([...new Set(itemIds)], [
    `claude-message-${started.activeTurnId}`,
    `claude-message-${started.activeTurnId}-1`,
  ]);
  assert.deepEqual([...runtimeTurnIds], [started.activeTurnId]);
});

test("旧版 CLI 不发空闲事件时首个 result 即关闭输入", async () => {
  let fake: ReturnType<typeof createStreamingFakeQuery> | undefined;
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }),
    ((input: { prompt: never }) => {
      fake = createStreamingFakeQuery(input.prompt, { emitIdle: false });
      return fake.query as never;
    }) as never,
  );
  const finished = waitForFinished(client);

  await client.startTurn({ sessionId: "gateway-legacy", workspacePath: "/tmp", prompt: "只有一条" });
  assert.equal((await finished).status, "completed");
  assert.equal(fake?.received.length, 1);
});

test("Claude Code 中断会连同排队插话一起取消并关闭输入", async () => {
  let fake: ReturnType<typeof createStreamingFakeQuery> | undefined;
  let releaseFirst: () => void = () => {};
  const holdAfterFirstResult = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }),
    ((input: { prompt: never }) => {
      fake = createStreamingFakeQuery(input.prompt, { emitIdle: true, holdAfterFirstResult });
      return fake.query as never;
    }) as never,
  );
  const finished = waitForFinished(client);

  await client.startTurn({ sessionId: "gateway-stop", workspacePath: "/tmp", prompt: "长任务" });
  await client.interruptSession("gateway-stop");
  assert.deepEqual(fake?.interruptCalls, [{ cancelQueued: true }]);
  assert.throws(() => client.steerSession("gateway-stop", "停止后插话"), /暂时不能插话/);
  releaseFirst();
  await finished;
  assert.equal(fake?.received.length, 1);
});

test("Claude Code runtime 同时下发子 Agent 与明确标记的后台命令生命周期", async () => {
  async function* messages() {
    yield { type: "system", session_id: "claude-provider-session", model: "claude-opus-5-5" };
    yield {
      type: "system", subtype: "task_started", task_id: "agent-1",
      task_type: "local_agent", subagent_type: "Explore", description: "调研滚动跳动",
    };
    yield {
      type: "system", subtype: "task_started", task_id: "bash-1",
      task_type: "local_bash", description: "npm test",
    };
    yield { type: "system", subtype: "task_progress", task_id: "bash-1", description: "npm test", usage: {} };
    yield {
      type: "system", subtype: "task_notification", task_id: "agent-1",
      status: "completed", summary: "找到原因", output_file: "",
    };
    yield { type: "result", usage: { input_tokens: 1, output_tokens: 1 } };
  }
  const fakeQuery = Object.assign(messages(), { interrupt: async () => {} });
  const updates: Array<{ agentId: string; status: string }> = [];
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }),
    (() => fakeQuery as never) as never,
  );
  client.onEvent((event) => {
    if (event.type === "subagent") {
      updates.push({ agentId: event.update.agentId, status: event.update.status });
    }
  });

  await client.startTurn({ sessionId: "gateway-session", workspacePath: "/tmp", prompt: "并行调研" });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(updates, [
    { agentId: "agent-1", status: "running" },
    { agentId: "bash-1", status: "running" },
    { agentId: "bash-1", status: "running" },
    { agentId: "agent-1", status: "completed" },
    { agentId: "bash-1", status: "interrupted" },
  ]);
});

test("Claude 子消息仅进入独立详情，投影仍统计子工具且不同session消息被拒绝", async () => {
  const events: import("./claude-code-runtime-client.js").ClaudeRuntimeEvent[] = [];
  let forwardSubagentText: unknown;
  async function* messages() {
    yield { type: "system", subtype: "init", session_id: "parent-provider" };
    yield { type: "system", subtype: "task_started", task_id: "worker", tool_use_id: "spawn", task_type: "local_agent", description: "检查" };
    yield { type: "assistant", session_id: "child-provider", parent_tool_use_id: "spawn", uuid: "text", message: { content: [{ type: "text", text: "只属于子线程" }] } };
    yield { type: "assistant", session_id: "parent-provider", parent_tool_use_id: "spawn", uuid: "write", message: { content: [{ type: "tool_use", id: "write-1", name: "Write", input: { file_path: "/tmp/child.ts", content: "const child = true;\n" } }] } };
    yield { type: "user", session_id: "parent-provider", parent_tool_use_id: "spawn", message: { content: [{ type: "tool_result", tool_use_id: "write-1", content: "written" }] } };
    yield { type: "assistant", session_id: "parent-provider", parent_tool_use_id: "unknown", message: { content: [{ type: "text", text: "未知子线程" }] } };
    yield { type: "assistant", session_id: "unrelated", parent_tool_use_id: null, message: { content: [{ type: "text", text: "其他会话" }] } };
    yield { type: "assistant", session_id: "parent-provider", parent_tool_use_id: null, message: { content: [{ type: "text", text: "父线程回答" }] } };
  }
  const client = new ClaudeCodeRuntimeClient(loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }), ((input: any) => {
    forwardSubagentText = input.options.forwardSubagentText;
    return Object.assign(messages(), { interrupt: async () => {} }) as never;
  }) as never);
  client.onEvent((event) => events.push(event));
  const finished = waitForFinished(client);
  await client.startTurn({ sessionId: "gateway-isolation", workspacePath: "/tmp", prompt: "检查" });
  await finished;
  assert.equal(forwardSubagentText, true);
  const parent = JSON.stringify(events.filter((event) => event.type === "agent-runtime" || event.type === "output"));
  assert.doesNotMatch(parent, /只属于子线程|未知子线程|其他会话/);
  assert.match(parent, /父线程回答/);
  assert.ok(events.some((event) => event.type === "output" && event.eventType === "claude-code/toolSnapshot"));
  const detail = events.filter((event) => event.type === "subagent-output");
  assert.match(JSON.stringify(detail), /只属于子线程/);
  assert.ok(detail.every((event) => event.jsonPayload.itemId && event.threadId === event.jsonPayload.threadId));
});

function waitForFinishedCount(client: ClaudeCodeRuntimeClient, count: number) {
  return new Promise<Array<{ status: string }>>((resolve) => {
    const seen: Array<{ status: string }> = [];
    client.onEvent((event) => {
      if (event.type !== "finished") return;
      seen.push(event);
      if (seen.length === count) resolve(seen);
    });
  });
}

test("Claude Code 轮次结束后进程常驻，下一轮直接写入同一进程不再 resume", async () => {
  const fakes: Array<ReturnType<typeof createStreamingFakeQuery>> = [];
  const resumes: Array<string | undefined> = [];
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }),
    ((input: { prompt: never; options: { resume?: string } }) => {
      resumes.push(input.options.resume);
      const fake = createStreamingFakeQuery(input.prompt, { emitIdle: true });
      fakes.push(fake);
      return fake.query as never;
    }) as never,
  );
  const twoFinished = waitForFinishedCount(client, 2);
  const firstFinished = waitForFinished(client);

  const first = await client.startTurn({ sessionId: "gateway-warm", workspacePath: "/tmp", prompt: "第一轮" });
  await firstFinished;
  const second = await client.startTurn({
    sessionId: "gateway-warm", workspacePath: "/tmp", prompt: "第二轮",
    providerSessionId: first.providerSessionId,
  });

  assert.deepEqual((await twoFinished).map((event) => event.status), ["completed", "completed"]);
  assert.equal(fakes.length, 1);
  assert.deepEqual(resumes, [undefined]);
  assert.notEqual(second.activeTurnId, first.activeTurnId);
  assert.equal(second.providerSessionId, "claude-stream-session");
  assert.deepEqual(fakes[0]?.received.map((item) => item.text), ["第一轮", "第二轮"]);
  client.closeWarmSessions();
});

test("Claude Code 换模型时结束常驻进程并按新参数 resume", async () => {
  const fakes: Array<ReturnType<typeof createStreamingFakeQuery>> = [];
  const calls: Array<{ resume?: string; model?: string }> = [];
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }),
    ((input: { prompt: never; options: { resume?: string; model?: string } }) => {
      calls.push({ resume: input.options.resume, model: input.options.model });
      const fake = createStreamingFakeQuery(input.prompt, { emitIdle: true });
      fakes.push(fake);
      return fake.query as never;
    }) as never,
  );
  const firstFinished = waitForFinished(client);
  const first = await client.startTurn({ sessionId: "gateway-switch", workspacePath: "/tmp", prompt: "A", model: "opus" });
  await firstFinished;
  await client.startTurn({
    sessionId: "gateway-switch", workspacePath: "/tmp", prompt: "B", model: "sonnet",
    providerSessionId: first.providerSessionId,
  });

  assert.equal(fakes.length, 2);
  assert.deepEqual(calls, [
    { resume: undefined, model: "opus" },
    { resume: "claude-stream-session", model: "sonnet" },
  ]);
  assert.deepEqual(fakes[0]?.received.map((item) => item.text), ["A"]);
  client.closeWarmSessions();
});

test("Claude Code 常驻进程超过上限时淘汰最久未用的进程，关闭常驻后每轮都新起进程", async () => {
  const fakes: Array<ReturnType<typeof createStreamingFakeQuery>> = [];
  const client = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true", CLAUDE_WARM_SESSION_MAX: "1" }),
    ((input: { prompt: never }) => {
      const fake = createStreamingFakeQuery(input.prompt, { emitIdle: true });
      fakes.push(fake);
      return fake.query as never;
    }) as never,
  );
  const bothFinished = waitForFinishedCount(client, 2);
  await client.startTurn({ sessionId: "warm-a", workspacePath: "/tmp", prompt: "A" });
  await client.startTurn({ sessionId: "warm-b", workspacePath: "/tmp", prompt: "B" });
  await bothFinished;
  // A 被淘汰后输入关闭，再开一轮必须新起进程；B 仍常驻可直接复用。
  const secondRound = waitForFinishedCount(client, 2);
  await client.startTurn({ sessionId: "warm-a", workspacePath: "/tmp", prompt: "A2", providerSessionId: "claude-stream-session" });
  await client.startTurn({ sessionId: "warm-b", workspacePath: "/tmp", prompt: "B2", providerSessionId: "claude-stream-session" });
  await secondRound;
  assert.equal(fakes.length, 3);
  assert.deepEqual(fakes[1]?.received.map((item) => item.text), ["B", "B2"]);
  client.closeWarmSessions();

  const coldFakes: unknown[] = [];
  const cold = new ClaudeCodeRuntimeClient(
    loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true", CLAUDE_WARM_SESSION_MAX: "0" }),
    ((input: { prompt: never }) => {
      const fake = createStreamingFakeQuery(input.prompt, { emitIdle: true });
      coldFakes.push(fake);
      return fake.query as never;
    }) as never,
  );
  const coldFinished = waitForFinished(cold);
  await cold.startTurn({ sessionId: "cold", workspacePath: "/tmp", prompt: "A" });
  await coldFinished;
  await cold.startTurn({ sessionId: "cold", workspacePath: "/tmp", prompt: "B", providerSessionId: "claude-stream-session" });
  assert.equal(coldFakes.length, 2);
});
