import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  DeepSeekHarnessRemoteRuntimeClient,
  type DeepSeekHarnessRemoteRuntimeClientOptions,
} from "./deepseek-harness-remote-runtime-client.js";
import type { DeepSeekHarnessProviderConfig } from "./provider-config.js";

type FakeSocket = EventEmitter & {
  readyState: number;
  sent: Array<Record<string, unknown>>;
  close: () => void;
  send: (payload: string, callback?: (error?: Error) => void) => void;
};

function createSocketFactory(): {
  sockets: FakeSocket[];
  options: Array<Record<string, unknown>>;
  factory: NonNullable<DeepSeekHarnessRemoteRuntimeClientOptions["webSocketFactory"]>;
} {
  const sockets: FakeSocket[] = [];
  const options: Array<Record<string, unknown>> = [];
  const factory = ((url: string, socketOptions?: Record<string, unknown>) => {
    assert.match(url, /^ws:\/\/127\.0\.0\.1:3080\/api\/events\.mux$/);
    options.push(socketOptions ?? {});
    const socket = new EventEmitter() as FakeSocket;
    socket.readyState = 0;
    socket.sent = [];
    socket.send = (payload, callback) => {
      socket.sent.push(JSON.parse(payload) as Record<string, unknown>);
      callback?.();
    };
    socket.close = () => {
      socket.readyState = 3;
      socket.emit("close");
    };
    sockets.push(socket);
    queueMicrotask(() => {
      socket.readyState = 1;
      socket.emit("open");
    });
    return socket;
  }) as NonNullable<DeepSeekHarnessRemoteRuntimeClientOptions["webSocketFactory"]>;
  return { sockets, options, factory };
}

function emitHarnessSessionEvent(
  socket: FakeSocket | undefined,
  providerSessionId: string,
  event: Record<string, unknown>,
): void {
  socket?.emit("message", JSON.stringify({
    type: "server-request",
    rpcId: `event-${String(event.seq ?? "unknown")}`,
    method: "session/event",
    payload: {
      type: "session/event",
      sessionId: providerSessionId,
      event,
    },
  }));
}

function harnessProvider(
  input: Partial<DeepSeekHarnessProviderConfig> = {},
): DeepSeekHarnessProviderConfig {
  return {
    id: "deepseek-remote",
    type: "deepseek-harness",
    displayName: "DeepSeek Remote",
    baseUrl: "http://127.0.0.1:3080",
    apiKey: "remote-secret",
    models: [],
    modelsSource: "manual",
    updatedAt: "2026-09-11T00:00:00.000Z",
    order: 0,
    enabled: true,
    command: "dsh",
    defaultModel: "deepseek-v4-flash",
    ...input,
  };
}

function response(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createFetch(calls: Array<Record<string, unknown>>): typeof fetch {
  let sessionNumber = 0;
  let workspaceNumber = 0;
  const workspaceIdsByPath = new Map<string, string>();
  return (async (input, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, any>;
    calls.push({
      url: String(input),
      body,
      headers: init?.headers,
    });
    const method = body.method as string;
    const value = method === "workspace.create"
      ? (() => {
          const workspacePath = String(body.payload?.path ?? "");
          let workspaceId = workspaceIdsByPath.get(workspacePath);
          const created = !workspaceId;
          if (!workspaceId) {
            workspaceId = `workspace-${++workspaceNumber}`;
            workspaceIdsByPath.set(workspacePath, workspaceId);
          }
          return {
            workspace: {
              workspaceId,
              path: workspacePath,
              title: workspacePath.split("/").filter(Boolean).at(-1) ?? workspacePath,
              sessionIds: [],
              createdAt: "2026-09-11T00:00:00.000Z",
              updatedAt: "2026-09-11T00:00:00.000Z",
            },
            created,
          };
        })()
      : method === "session.create"
        ? {
            sessionId:
              typeof body.payload?.sessionId === "string"
                ? body.payload.sessionId
                : `harness-session-${++sessionNumber}`,
          }
      : method === "llm.models"
        ? {
            groups: [{
              id: "deepseek-official",
              models: [{ id: "deepseek-v4-flash" }, {
                id: "deepseek-v4-pro", reasoning: { efforts: ["NativeDeep"] },
              }],
            }],
            failures: [],
          }
        : method === "session.history"
          ? {
              events: [
                {
                  event: {
                    type: "assistant/chunk",
                    seq: 2,
                    time: 1,
                    data: {
                      turn: 1,
                      chunk: { type: "text-delta", text: "断线补偿" },
                    },
                  },
                },
                {
                  event: {
                    type: "turn/end",
                    seq: 3,
                    time: 2,
                    data: { reason: { kind: "aborted" } },
                  },
                },
              ],
              hasMore: false,
            }
        : { accepted: true };
    return response({
      type: "server-response",
      rpcId: body.rpcId,
      result: { ok: true, value },
    });
  }) as typeof fetch;
}

const gatewayConfig = {} as ConstructorParameters<
  typeof DeepSeekHarnessRemoteRuntimeClient
>[0];

test("Harness 能力发现解析分组原生档位且传输响应外部取消", async () => {
  const controller = new AbortController();
  let transportSignal: AbortSignal | null | undefined;
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: (async (_url, init) => {
      transportSignal = init?.signal;
      const body = JSON.parse(String(init?.body));
      return response({
        rpcId: body.rpcId,
        result: { ok: true, value: {
          groups: [{ id: "deepseek", models: [{
            id: "future-model",
            reasoning: { efforts: [{ id: "NativeDeep", name: "深度" }], defaultEffort: "NativeDeep" },
          }] }],
        } },
      });
    }) as typeof fetch,
  });
  const models = await client.discoverModels(harnessProvider(), controller.signal);
  assert.equal(models[0]?.reasoning?.defaultEffort, "NativeDeep");
  assert.deepEqual(models[0]?.supportedReasoningEfforts, ["NativeDeep"]);
  assert.equal(models[0]?.reasoning?.efforts[0]?.label, "深度");
  controller.abort();
  assert.equal(transportSignal?.aborted, true);
});

test("Harness 未声明推理能力时目录明确不支持，旧档位不会发给 session.selectModel", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls), webSocketFactory: factory,
  });
  const config = harnessProvider();
  const models = await client.discoverModels(config);
  assert.equal(models[0]?.reasoning?.status, "unsupported");
  assert.deepEqual(models[0]?.supportedReasoningEfforts, []);
  await client.startTurn({ sessionId: "plain", workspacePath: "/workspace/project",
    prompt: "测试", model: "deepseek-v4-flash", reasoningEffort: "low", providerConfig: config });
  const selection = calls.find((call) => (call.body as Record<string, any>).method === "session.selectModel");
  assert.equal(Object.hasOwn((selection?.body as Record<string, any>).payload, "reasoningEffort"), false);
});

test("远程 Harness 使用 RPC 创建会话、提交 prompt 并按 sessionId 分发事件", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory, sockets, options } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
  });
  const events: Array<Record<string, unknown>> = [];
  client.onEvent((event) => events.push(event as unknown as Record<string, unknown>));

  const started = await client.startTurn({
    sessionId: "rcodex-session-1",
    workspacePath: "/workspace/project",
    prompt: "检查项目",
    model: "deepseek-v4-pro",
    reasoningEffort: "NativeDeep",
    providerConfig: harnessProvider(),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(started.providerSessionId, "harness-session-1");
  assert.deepEqual(calls.map((call) => (call.body as Record<string, unknown>).method), [
    "workspace.create",
    "session.create",
    "llm.models",
    "session.selectModel",
    "session.prompt",
  ]);
  assert.equal(calls[0]?.url, "http://127.0.0.1:3080/api/workspace.create");
  assert.equal(
    (calls[0]?.headers as Record<string, string> | undefined)?.Authorization,
    undefined,
  );
  assert.deepEqual(options[0], { handshakeTimeout: 5000, maxPayload: 8 * 1024 * 1024 });
  assert.deepEqual(
    (calls[0]?.body as Record<string, any>).payload,
    { path: "/workspace/project" },
  );
  assert.equal(calls[1]?.url, "http://127.0.0.1:3080/api/session.create");
  assert.deepEqual(
    (calls[1]?.body as Record<string, any>).payload,
    { workspaceId: "workspace-1" },
  );
  assert.deepEqual(
    (calls[3]?.body as Record<string, any>).payload,
    {
      sessionId: "harness-session-1",
      provider: "deepseek-official",
      model: "deepseek-v4-pro",
      reasoningEffort: "NativeDeep",
    },
  );
  assert.deepEqual(
    (calls[4]?.body as Record<string, any>).payload,
    {
      sessionId: "harness-session-1",
      mode: "queue",
      content: [{ type: "text", text: "检查项目" }],
    },
  );

  sockets[0]?.emit("message", JSON.stringify({
    type: "server-request",
    rpcId: "event-1",
    method: "session/event",
    payload: {
      type: "session/event",
      sessionId: "harness-session-1",
      event: {
        type: "assistant/chunk",
        seq: 1,
        data: {
          chunk: { type: "text-delta", text: "已完成" },
        },
      },
    },
  }));

  const output = events.find((event) => event.type === "output");
  assert.equal(output?.chunk, "已完成");
  assert.equal(output?.sessionId, "rcodex-session-1");
});

test("远程 Harness 保留 Markdown 空白并用完整消息收敛同一步骤草稿", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory, sockets } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
  });
  const events: Array<Record<string, unknown>> = [];
  client.onEvent((event) => events.push(event as unknown as Record<string, unknown>));

  const started = await client.startTurn({
    sessionId: "rcodex-markdown-integrity",
    workspacePath: "/workspace/project",
    prompt: "输出 Markdown",
    providerConfig: harnessProvider(),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  for (const [index, text] of ["### 标题", "\n\n", " "].entries()) {
    emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
      type: "assistant/chunk",
      seq: 30 + index,
      data: {
        turn: 7,
        step: 3,
        chunk: { type: "text-delta", text },
      },
    });
  }
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "assistant/message",
    seq: 33,
    data: {
      turn: 7,
      step: 3,
      message: {
        id: "harness-message-final",
        role: "assistant",
        content: [{ type: "text", text: "### 标题\n\n- 列表项" }],
      },
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "assistant/message",
    seq: 34,
    data: {
      turn: 7,
      step: 4,
      message: {
        id: "harness-message-tool",
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "call-1", name: "bash" }],
      },
    },
  });

  const assistantEvents = events.filter(
    (event) => event.type === "output"
      && (event.eventType === "item/agentMessage/delta" || event.eventType === "item/completed"),
  );
  assert.deepEqual(
    assistantEvents.map((event) => event.chunk),
    ["### 标题", "\n\n", " ", "### 标题\n\n- 列表项"],
  );
  const expectedItemId = `dsh-assistant-${started.activeTurnId}-7-3`;
  assert.deepEqual(
    assistantEvents.map((event) => (event.jsonPayload as Record<string, any>)?.itemId
      ?? (event.jsonPayload as Record<string, any>)?.item?.id),
    Array(4).fill(expectedItemId),
  );
  assert.deepEqual(assistantEvents[3]?.jsonPayload, {
    sourceProvider: "deepseek-harness",
    turnId: started.activeTurnId,
    itemId: expectedItemId,
    item: {
      id: expectedItemId,
      type: "agentMessage",
      phase: "final_answer",
      text: "### 标题\n\n- 列表项",
    },
  });
});

test("远程 Harness 按路径复用工作区并让并发解析单飞", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
  });

  await Promise.all([
    client.startTurn({
      sessionId: "rcodex-workspace-a",
      workspacePath: "/workspace/shared",
      prompt: "任务 A",
      providerConfig: harnessProvider(),
    }),
    client.startTurn({
      sessionId: "rcodex-workspace-b",
      workspacePath: "/workspace/shared",
      prompt: "任务 B",
      providerConfig: harnessProvider(),
    }),
  ]);
  await new Promise<void>((resolve) => setImmediate(resolve));

  const workspaceCalls = calls.filter(
    (call) => (call.body as Record<string, unknown>).method === "workspace.create",
  );
  const sessionCalls = calls.filter(
    (call) => (call.body as Record<string, unknown>).method === "session.create",
  );
  assert.equal(workspaceCalls.length, 1);
  assert.equal(sessionCalls.length, 2);
  assert.deepEqual(
    sessionCalls.map((call) => (call.body as Record<string, any>).payload),
    [{ workspaceId: "workspace-1" }, { workspaceId: "workspace-1" }],
  );
});

test("远程 Harness 恢复既有会话时使用 workspaceId 自动挂接", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
  });

  const started = await client.startTurn({
    sessionId: "rcodex-resume",
    providerSessionId: "harness-existing",
    workspacePath: "/workspace/existing",
    prompt: "继续处理",
    agentPreset: "cordis",
    providerConfig: harnessProvider(),
  });

  assert.equal(started.providerSessionId, "harness-existing");
  const sessionCall = calls.find(
    (call) => (call.body as Record<string, unknown>).method === "session.create",
  );
  assert.deepEqual((sessionCall?.body as Record<string, any>).payload, {
    workspaceId: "workspace-1",
    sessionId: "harness-existing",
  });
  assert.equal("cwd" in ((sessionCall?.body as Record<string, any>).payload ?? {}), false);
});

test("远程 Harness 工作区缓存失效时重新登记并只重试一次", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory } = createSocketFactory();
  let workspaceNumber = 0;
  let sessionCreateNumber = 0;
  const fetcher = (async (input, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, any>;
    calls.push({ url: String(input), body });
    const method = String(body.method ?? "");
    if (method === "workspace.create") {
      workspaceNumber += 1;
      return response({
        type: "server-response",
        rpcId: body.rpcId,
        result: {
          ok: true,
          value: {
            workspace: {
              workspaceId: `workspace-${workspaceNumber}`,
              path: body.payload.path,
            },
            created: true,
          },
        },
      });
    }
    if (method === "session.create") {
      sessionCreateNumber += 1;
      if (sessionCreateNumber === 2) {
        return response({
          type: "server-response",
          rpcId: body.rpcId,
          result: {
            ok: false,
            error: {
              code: "workspace-not-found",
              message: "workspace was deleted",
            },
          },
        });
      }
      return response({
        type: "server-response",
        rpcId: body.rpcId,
        result: {
          ok: true,
          value: { sessionId: `harness-session-${sessionCreateNumber}` },
        },
      });
    }
    const value = method === "llm.models"
      ? { groups: [{ id: "deepseek", models: [{ id: "deepseek-v4-flash" }] }] }
      : { accepted: true };
    return response({
      type: "server-response",
      rpcId: body.rpcId,
      result: { ok: true, value },
    });
  }) as typeof fetch;
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: fetcher,
    webSocketFactory: factory,
  });

  await client.startTurn({
    sessionId: "rcodex-before-delete",
    workspacePath: "/workspace/recreated",
    prompt: "首次任务",
    providerConfig: harnessProvider(),
  });
  await client.startTurn({
    sessionId: "rcodex-after-delete",
    workspacePath: "/workspace/recreated",
    prompt: "删除后任务",
    providerConfig: harnessProvider(),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(
    calls.filter((call) => (call.body as Record<string, unknown>).method === "workspace.create").length,
    2,
  );
  assert.equal(
    calls.filter((call) => (call.body as Record<string, unknown>).method === "session.create").length,
    3,
  );
  assert.deepEqual(
    calls
      .filter((call) => (call.body as Record<string, unknown>).method === "session.create")
      .map((call) => (call.body as Record<string, any>).payload.workspaceId),
    ["workspace-1", "workspace-1", "workspace-2"],
  );
});

test("远程 Harness 工作区响应缺少 workspaceId 时不创建会话", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory } = createSocketFactory();
  const fetcher = (async (input, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, any>;
    calls.push({ url: String(input), body });
    return response({
      type: "server-response",
      rpcId: body.rpcId,
      result: {
        ok: true,
        value: { workspace: { path: "/workspace/missing-id" }, created: true },
      },
    });
  }) as typeof fetch;
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: fetcher,
    webSocketFactory: factory,
  });

  await assert.rejects(
    () => client.startTurn({
      sessionId: "rcodex-missing-workspace-id",
      workspacePath: "/workspace/missing-id",
      prompt: "不能提交",
      providerConfig: harnessProvider(),
    }),
    /workspace\.create 未返回 workspaceId/,
  );
  assert.deepEqual(
    calls.map((call) => (call.body as Record<string, unknown>).method),
    ["workspace.create"],
  );
});

test("远程 Harness 拒绝空工作区且不发送任何 RPC", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory, sockets } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
  });

  await assert.rejects(
    () => client.startTurn({
      sessionId: "rcodex-empty-workspace",
      workspacePath: "   ",
      prompt: "不能提交",
      providerConfig: harnessProvider(),
    }),
    /缺少工作区路径/,
  );
  assert.deepEqual(calls, []);
  assert.deepEqual(sockets, []);
});

test("远程 Harness 重连后按 history 的 event 包装回放并识别 aborted 终态", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory, sockets } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
    maxReconnectAttempts: 1,
  });
  const events: Array<Record<string, unknown>> = [];
  client.onEvent((event) => events.push(event as unknown as Record<string, unknown>));

  await client.startTurn({
    sessionId: "rcodex-session-history",
    workspacePath: "/workspace/project",
    prompt: "检查断线补偿",
    providerConfig: harnessProvider(),
  });
  sockets[0]?.emit("close");
  await new Promise((resolve) => setTimeout(resolve, 350));

  assert.equal(
    calls.filter((call) => call.body && (call.body as Record<string, unknown>).method === "session.history").length,
    1,
  );
  assert.equal(
    events.some((event) => event.type === "output" && event.chunk === "断线补偿"),
    true,
  );
  assert.equal(
    events.some((event) => event.type === "finished" && event.exitStatus === "cancelled"),
    true,
  );
});

test("远程 Harness 审批响应和模型刷新使用专用 envelope", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory, sockets } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
  });
  const provider = harnessProvider();
  await client.startTurn({
    sessionId: "rcodex-session-2",
    workspacePath: "/workspace/project",
    prompt: "执行检查",
    providerConfig: provider,
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  sockets[0]?.emit("message", JSON.stringify({
    type: "server-request",
    rpcId: "approval-rpc-1",
    method: "approval/requested",
    payload: {
      type: "approval/requested",
      sessionId: "harness-session-1",
      approvalId: "approval-1",
      toolName: "shell",
      reason: "需要执行命令",
    },
  }));

  assert.equal(await client.resolvePermission("approval-rpc-1", "approved"), true);
  const responseCall = calls.find((call) => call.url === "http://127.0.0.1:3080/api/respond");
  assert.deepEqual((responseCall?.body as Record<string, any>).result, {
    ok: true,
    value: { approvalId: "approval-1", outcome: "allowed-once" },
  });

  const models = await client.refreshModels(provider);
  assert.deepEqual(models, ["deepseek-v4-flash", "deepseek-v4-pro"]);
  assert.equal(
    calls.filter((call) => call.url === "http://127.0.0.1:3080/api/llm.models").length,
    2,
  );
});

test("远程 Harness 限制单 Provider 活动会话数，并在终态后释放订阅槽位", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory, sockets } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
  });

  const started: Array<{ providerSessionId: string }> = [];
  for (let index = 0; index < 256; index += 1) {
    started.push(await client.startTurn({
      sessionId: `rcodex-session-cap-${index}`,
      workspacePath: "/workspace/project",
      prompt: "保持活动",
      providerConfig: harnessProvider(),
    }));
  }

  await assert.rejects(
    () => client.startTurn({
      sessionId: "rcodex-session-cap-overflow",
      workspacePath: "/workspace/project",
      prompt: "超过上限",
      providerConfig: harnessProvider(),
    }),
    /256/,
  );

  sockets[0]?.emit("message", JSON.stringify({
    type: "server-request",
    rpcId: "cap-finish-1",
    method: "session/event",
    payload: {
      type: "session/event",
      sessionId: started[0]?.providerSessionId,
      event: {
        type: "turn/end",
        seq: 1,
        data: { reason: { kind: "completed" } },
      },
    },
  }));
  await new Promise<void>((resolve) => setImmediate(resolve));

  await assert.doesNotReject(() => client.startTurn({
    sessionId: "rcodex-session-cap-released",
    workspacePath: "/workspace/project",
    prompt: "释放后继续",
    providerConfig: harnessProvider(),
  }));
  assert.equal(
    calls.filter((call) => (call.body as Record<string, unknown>).method === "workspace.create").length,
    1,
  );
});

test("远程 Harness 把上下文注入转换为不含正文的安全时间线事件", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory, sockets } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
  });
  const events: Array<Record<string, unknown>> = [];
  client.onEvent((event) => events.push(event as unknown as Record<string, unknown>));

  const started = await client.startTurn({
    sessionId: "rcodex-context-events",
    workspacePath: "/workspace/project",
    prompt: "检查上下文",
    providerConfig: harnessProvider(),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "user/message",
    seq: 10,
    data: {
      role: "user",
      source: {
        kind: "agent-instructions",
        changes: [{ path: "AGENTS.md" }],
      },
      content: [{ type: "text", text: "SECRET_AGENTS_BODY" }],
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "user/message",
    seq: 11,
    data: {
      role: "user",
      source: {
        kind: "plugin",
        plugin: "@deepseek-ai/dsh-system-prompt",
        sections: [{ text: "SECRET_PLUGIN_SECTION" }],
      },
      content: [{ type: "text", text: "SECRET_PLUGIN_BODY" }],
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "user/message",
    seq: 12,
    data: {
      role: "user",
      source: {
        kind: "skill-catalog",
        entries: [{ name: "secret-skill", description: "SECRET_SKILL_BODY" }],
      },
      content: [{ type: "text", text: "SECRET_SKILL_CATALOG" }],
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "user/message",
    seq: 13,
    data: {
      role: "user",
      source: {
        kind: "skill-invocation",
        name: "systematic-debugging",
        path: "/secret/SKILL.md",
      },
      content: [{ type: "text", text: "SECRET_SKILL_INSTRUCTIONS" }],
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "user/message",
    seq: 14,
    data: {
      role: "user",
      source: { kind: "user" },
      content: [{ type: "text", text: "不要重复用户输入" }],
    },
  });

  const contextEvents = events.filter(
    (event) => event.type === "output" && event.eventType === "provider/contextInjected",
  );
  assert.equal(contextEvents.length, 4);
  assert.deepEqual(
    contextEvents.map((event) => ({
      chunk: event.chunk,
      jsonPayload: event.jsonPayload,
    })),
    [
      {
        chunk: "AGENTS.md",
        jsonPayload: {
          sourceProvider: "deepseek-harness",
          contextType: "agent-instructions",
          label: "AGENTS.md",
          path: "AGENTS.md",
          itemId: "dsh-context-10",
          turnId: started.activeTurnId,
        },
      },
      {
        chunk: "@deepseek-ai/dsh-system-prompt",
        jsonPayload: {
          sourceProvider: "deepseek-harness",
          contextType: "plugin",
          label: "@deepseek-ai/dsh-system-prompt",
          itemId: "dsh-context-11",
          turnId: started.activeTurnId,
        },
      },
      {
        chunk: "skill-catalog",
        jsonPayload: {
          sourceProvider: "deepseek-harness",
          contextType: "skill-catalog",
          label: "skill-catalog",
          itemId: "dsh-context-12",
          turnId: started.activeTurnId,
        },
      },
      {
        chunk: "systematic-debugging",
        jsonPayload: {
          sourceProvider: "deepseek-harness",
          contextType: "skill-invocation",
          label: "systematic-debugging",
          itemId: "dsh-context-13",
          turnId: started.activeTurnId,
        },
      },
    ],
  );
  const serialized = JSON.stringify(contextEvents);
  assert.doesNotMatch(serialized, /SECRET_|不要重复用户输入|\/secret\/SKILL\.md/);
});

test("远程 Harness 合并上下文窗口并按 turn step 去重 Token Usage", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory, sockets } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
  });
  const events: Array<Record<string, unknown>> = [];
  client.onEvent((event) => events.push(event as unknown as Record<string, unknown>));

  const started = await client.startTurn({
    sessionId: "rcodex-token-usage",
    workspacePath: "/workspace/project",
    prompt: "统计用量",
    providerConfig: harnessProvider(),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "request/context",
    seq: 40,
    data: {
      provider: "deepseek-official",
      model: "deepseek-v4-flash",
      contextWindow: 262_144,
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "assistant/chunk",
    seq: 41,
    data: {
      turn: 8,
      step: 2,
      chunk: {
        type: "usage",
        usage: {
          inputTokens: 1_000,
          outputTokens: 400,
          cacheReadTokens: 16_000,
          cacheWriteTokens: 0,
        },
      },
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "assistant/message",
    seq: 42,
    data: {
      turn: 8,
      step: 2,
      message: { role: "assistant", content: [] },
      usage: {
        inputTokens: 1_180,
        outputTokens: 531,
        cacheReadTokens: 16_896,
        cacheWriteTokens: 0,
      },
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "assistant/message",
    seq: 43,
    data: {
      turn: 8,
      step: 2,
      message: { role: "assistant", content: [] },
      usage: {
        inputTokens: 9_999,
        outputTokens: 9_999,
      },
    },
  });

  const usageEvents = events.filter(
    (event) => event.type === "output"
      && event.eventType === "thread/tokenUsage/updated",
  );
  assert.equal(usageEvents.length, 1);
  assert.equal(usageEvents[0]?.chunk, "");
  assert.deepEqual(usageEvents[0]?.jsonPayload, {
    threadId: started.providerSessionId,
    turnId: started.activeTurnId,
    tokenUsage: {
      mode: "delta",
      total: {
        inputTokens: 18_076,
        cachedInputTokens: 16_896,
        outputTokens: 531,
        totalTokens: 18_607,
        reasoningOutputTokens: 0,
      },
      last: {
        inputTokens: 18_076,
        cachedInputTokens: 16_896,
        outputTokens: 531,
        totalTokens: 18_607,
        reasoningOutputTokens: 0,
      },
      modelContextWindow: 262_144,
    },
  });
});

test("远程 Harness 在终态缺失时提交 usage chunk 并在会话结束释放缓存", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory, sockets } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
  });
  const events: Array<Record<string, unknown>> = [];
  client.onEvent((event) => events.push(event as unknown as Record<string, unknown>));

  const started = await client.startTurn({
    sessionId: "rcodex-token-fallback",
    workspacePath: "/workspace/project",
    prompt: "统计兜底用量",
    providerConfig: harnessProvider(),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "assistant/chunk",
    seq: 50,
    data: {
      turn: 9,
      step: 4,
      chunk: {
        type: "usage",
        usage: { inputTokens: 100, outputTokens: 20 },
      },
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "step/end",
    seq: 51,
    data: { turn: 9, step: 4 },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "assistant/chunk",
    seq: 52,
    data: {
      turn: 9,
      step: 5,
      chunk: {
        type: "usage",
        usage: { inputTokens: 200, outputTokens: 30 },
      },
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "turn/end",
    seq: 53,
    data: { turn: 9, reason: { kind: "completed" } },
  });

  const usageEvents = events.filter(
    (event) => event.type === "output"
      && event.eventType === "thread/tokenUsage/updated",
  );
  assert.deepEqual(
    usageEvents.map((event) => event.jsonPayload?.tokenUsage?.last?.totalTokens),
    [120, 230],
  );
  assert.equal(
    events.filter((event) => event.type === "finished").length,
    1,
  );
});

test("远程 Harness 规范化 Bash 和 Read 调用并隐藏 Read 正文", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory, sockets } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
  });
  const events: Array<Record<string, unknown>> = [];
  client.onEvent((event) => events.push(event as unknown as Record<string, unknown>));

  const started = await client.startTurn({
    sessionId: "rcodex-tool-events",
    workspacePath: "/workspace/project",
    prompt: "检查工具",
    providerConfig: harnessProvider(),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "tool/call",
    seq: 20,
    data: {
      turn: 1,
      step: 1,
      callId: "call-bash",
      name: "bash",
      arguments: JSON.stringify({
        command: "pwd",
        description: "确认当前工作目录",
      }),
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "tool/result",
    seq: 21,
    data: {
      turn: 1,
      step: 1,
      message: {
        content: [{
          type: "tool-result",
          toolCallId: "call-bash",
          isError: false,
          content: [{ type: "text", text: "/workspace/project\n" }],
        }],
      },
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "tool/call",
    seq: 22,
    data: {
      turn: 1,
      step: 2,
      callId: "call-read",
      name: "read",
      arguments: JSON.stringify({ file_path: "AGENTS.md", limit: 400 }),
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "tool/result",
    seq: 23,
    data: {
      turn: 1,
      step: 2,
      message: {
        content: [{
          type: "tool-result",
          toolCallId: "call-read",
          isError: false,
          content: [{ type: "text", text: `SECRET_FILE_BODY${"x".repeat(9_000)}` }],
        }],
      },
      meta: {
        path: "/workspace/project/AGENTS.md",
        totalLines: 160,
      },
    },
  });

  const outputs = events.filter((event) => event.type === "output");
  const startedEvents = outputs.filter((event) => event.eventType === "item/started");
  assert.deepEqual(
    startedEvents.map((event) => event.jsonPayload),
    [
      {
        sourceProvider: "deepseek-harness",
        turnId: started.activeTurnId,
        itemId: "call-bash",
        itemType: "commandExecution",
        toolName: "Bash",
        summary: "确认当前工作目录",
        command: "pwd",
        item: {
          id: "call-bash",
          type: "commandExecution",
          status: "in_progress",
          title: "确认当前工作目录",
          toolName: "Bash",
          turnId: started.activeTurnId,
          command: "pwd",
        },
      },
      {
        sourceProvider: "deepseek-harness",
        turnId: started.activeTurnId,
        itemId: "call-read",
        itemType: "dynamicToolCall",
        toolName: "Read",
        summary: "AGENTS.md",
        path: "AGENTS.md",
        item: {
          id: "call-read",
          type: "dynamicToolCall",
          status: "in_progress",
          title: "AGENTS.md",
          toolName: "Read",
          turnId: started.activeTurnId,
          path: "AGENTS.md",
        },
      },
    ],
  );

  const resultEvents = outputs.filter(
    (event) => event.eventType === "item/commandExecution/outputDelta",
  );
  assert.equal(resultEvents.length, 2);
  assert.equal(resultEvents[0]?.chunk, "/workspace/project\n");
  assert.equal(resultEvents[0]?.jsonPayload.itemId, "call-bash");
  assert.equal(resultEvents[0]?.jsonPayload.toolName, "Bash");
  assert.equal(resultEvents[1]?.chunk, "已读取 AGENTS.md（160 行）");
  assert.equal(resultEvents[1]?.jsonPayload.itemId, "call-read");
  assert.equal(resultEvents[1]?.jsonPayload.toolName, "Read");
  assert.doesNotMatch(JSON.stringify(resultEvents[1]), /SECRET_FILE_BODY/);
});

test("远程 Harness 工具参数降级安全且结果和调用状态保持有界", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory, sockets } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
  });
  const events: Array<Record<string, unknown>> = [];
  client.onEvent((event) => events.push(event as unknown as Record<string, unknown>));

  const started = await client.startTurn({
    sessionId: "rcodex-bounded-tool-events",
    workspacePath: "/workspace/project",
    prompt: "检查边界",
    providerConfig: harnessProvider(),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  for (let index = 0; index < 257; index += 1) {
    emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
      type: "tool/call",
      seq: 100 + index,
      data: {
        callId: `call-${index}`,
        name: index === 0 ? "bash" : "custom_tool",
        arguments: index === 0 ? "{not-json" : "{}",
      },
    });
  }
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "tool/result",
    seq: 400,
    data: {
      message: {
        content: [{
          type: "tool-result",
          toolCallId: "call-0",
          isError: false,
          content: [{ type: "text", text: "y".repeat(20_000) }],
        }],
      },
    },
  });

  const result = events.find(
    (event) => event.type === "output"
      && event.eventType === "item/commandExecution/outputDelta"
      && event.jsonPayload?.itemId === "call-0",
  );
  assert.ok(result);
  assert.equal(result.jsonPayload.toolName, "Tool");
  assert.ok(String(result.chunk).length < 12_100);
  assert.match(String(result.chunk), /输出已截断/);
});

test("远程 Harness Agent Preset 查询按 Provider 单飞并缓存 30 秒", async () => {
  const calls: Array<Record<string, unknown>> = [];
  let now = 1_000;
  const fetcher = (async (input, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, any>;
    calls.push({ url: String(input), body, headers: init?.headers });
    return response({
      type: "server-response",
      rpcId: body.rpcId,
      result: {
        ok: true,
        value: {
          presets: [{
            id: "cordis",
            name: "创造模式",
            description: "创建自定义 Agent preset",
            trust: "system",
            isDefault: false,
          }],
          authorable: true,
        },
      },
    });
  }) as typeof fetch;
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: fetcher,
    now: () => now,
  });
  const provider = harnessProvider();

  const [first, second] = await Promise.all([
    client.listAgentPresets(provider),
    client.listAgentPresets(provider),
  ]);
  const cached = await client.listAgentPresets(provider);

  assert.deepEqual(first, second);
  assert.deepEqual(cached, first);
  assert.equal(calls.length, 1);
  assert.equal((calls[0]?.body as Record<string, unknown>).method, "agentPreset.list");

  now += 30_001;
  await client.listAgentPresets(provider);
  assert.equal(calls.length, 2);

  await client.listAgentPresets(provider, true);
  assert.equal(calls.length, 3);
});

test("远程 Harness Skill 查询只复用指定的现有 sessionId", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const fetcher = (async (input, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, any>;
    calls.push({ url: String(input), body });
    return response({
      type: "server-response",
      rpcId: body.rpcId,
      result: {
        ok: true,
        value: {
          skills: [{
            name: "systematic-debugging",
            description: "系统化调试",
            modelInvocable: true,
          }],
        },
      },
    });
  }) as typeof fetch;
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: fetcher,
  });

  const value = await client.listSkills(harnessProvider(), "harness-existing");

  assert.deepEqual(value, {
    skills: [{
      name: "systematic-debugging",
      description: "系统化调试",
      modelInvocable: true,
    }],
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, "http://127.0.0.1:3080/api/skill.list");
  assert.deepEqual((calls[0]?.body as Record<string, any>).payload, {
    sessionId: "harness-existing",
  });
  await assert.rejects(
    client.listSkills(harnessProvider(), " "),
    /sessionId/,
  );
  assert.equal(calls.length, 1);
});

test("远程 Harness 按原生顺序应用 Agent 模式、权限、Skill 和图片", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory } = createSocketFactory();
  const fetcher = (async (input, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, any>;
    calls.push({ url: String(input), body });
    const method = String(body.method ?? "");
    const value = method === "workspace.create"
      ? { workspace: { workspaceId: "workspace-native", path: body.payload.path } }
      : method === "session.create"
        ? { sessionId: "harness-native", agentPreset: body.payload.agentPreset }
        : method === "llm.models"
          ? { groups: [{ id: "deepseek-official", models: [{ id: "deepseek-v4-flash" }] }] }
          : method === "skill.list"
            ? { skills: [{ name: "systematic-debugging", description: "调试", modelInvocable: true }] }
            : method === "commands/execute"
              ? {
                  commandId: "command-permission",
                  result: { kind: "success", text: "preset danger-full-access" },
                }
              : { accepted: true };
    return response({
      type: "server-response",
      rpcId: body.rpcId,
      result: { ok: true, value },
    });
  }) as typeof fetch;
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: fetcher,
    webSocketFactory: factory,
  });

  const started = await client.startTurn({
    sessionId: "rcodex-native",
    workspacePath: "/workspace/native",
    prompt: "检查截图",
    model: "deepseek-v4-flash",
    agentPreset: "cordis",
    permissionMode: "full",
    skillName: "systematic-debugging",
    content: [
      { type: "text", text: "检查截图" },
      { type: "image", mediaType: "image/png", data: "iVBORw==", name: "screen.png" },
    ],
    providerConfig: harnessProvider(),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(started.agentPreset, "cordis");
  assert.deepEqual(calls.map((call) => (call.body as Record<string, unknown>).method), [
    "workspace.create",
    "session.create",
    "llm.models",
    "session.selectModel",
    "commands/execute",
    "skill.list",
    "session.prompt",
  ]);
  assert.deepEqual((calls[1]?.body as Record<string, any>).payload, {
    workspaceId: "workspace-native",
    agentPreset: "cordis",
  });
  assert.equal(calls[4]?.url, "http://127.0.0.1:3080/api/commands/execute");
  assert.deepEqual((calls[4]?.body as Record<string, any>).payload, {
    args: {
      agentId: "harness-native",
      line: "/permission danger-full-access",
      images: [],
    },
  });
  assert.deepEqual((calls[6]?.body as Record<string, any>).payload.content, [
    { type: "text", text: "/systematic-debugging\n\n检查截图" },
    { type: "image", mediaType: "image/png", data: "iVBORw==", name: "screen.png" },
  ]);
});

test("远程 Harness 权限命令失败后不提交正式 Prompt", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory } = createSocketFactory();
  const fetcher = (async (input, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, any>;
    calls.push({ url: String(input), body });
    const method = String(body.method ?? "");
    if (method === "workspace.create") {
      return response({
        rpcId: body.rpcId,
        result: { ok: true, value: { workspace: { workspaceId: "workspace-denied" } } },
      });
    }
    if (method === "session.create") {
      return response({ rpcId: body.rpcId, result: { ok: true, value: { sessionId: "harness-denied" } } });
    }
    if (method === "commands/execute") {
      return response({
        rpcId: body.rpcId,
        result: {
          ok: true,
          value: {
            commandId: "command-permission-denied",
            result: { kind: "error", text: "权限命令失败" },
          },
        },
      });
    }
    return response({
      rpcId: body.rpcId,
      result: {
        ok: false,
        error: { code: "permission-invalid", message: "权限命令失败" },
      },
    });
  }) as typeof fetch;
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: fetcher,
    webSocketFactory: factory,
  });
  const events: Array<Record<string, unknown>> = [];
  client.onEvent((event) => events.push(event as unknown as Record<string, unknown>));

  await client.startTurn({
    sessionId: "rcodex-denied",
    workspacePath: "/workspace/denied",
    prompt: "不能执行",
    permissionMode: "full",
    providerConfig: harnessProvider({ defaultModel: "" }),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.deepEqual(calls.map((call) => (call.body as Record<string, unknown>).method), [
    "workspace.create",
    "session.create",
    "commands/execute",
  ]);
  assert.equal(
    events.some((event) => event.type === "finished" && event.exitStatus === "error"),
    true,
  );
});

test("远程 Harness 按是否含工具调用区分 assistant/message 的 commentary 与 final_answer phase", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const { factory, sockets } = createSocketFactory();
  const client = new DeepSeekHarnessRemoteRuntimeClient(gatewayConfig, {
    fetch: createFetch(calls),
    webSocketFactory: factory,
  });
  const events: Array<Record<string, unknown>> = [];
  client.onEvent((event) => events.push(event as unknown as Record<string, unknown>));

  const started = await client.startTurn({
    sessionId: "rcodex-phase-check",
    workspacePath: "/workspace/project",
    prompt: "检查 phase 区分",
    providerConfig: harnessProvider(),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "assistant/message",
    seq: 1,
    data: {
      turn: 1,
      step: 1,
      message: {
        id: "msg-tool-preamble",
        role: "assistant",
        finishReason: "tool-calls",
        content: [
          { type: "text", text: "我先读取配置文件看看。" },
          { type: "tool-call", toolCallId: "call-1", toolName: "Read" },
        ],
      },
    },
  });
  emitHarnessSessionEvent(sockets[0], started.providerSessionId, {
    type: "assistant/message",
    seq: 2,
    data: {
      turn: 1,
      step: 2,
      message: {
        id: "msg-final",
        role: "assistant",
        finishReason: "stop",
        content: [{ type: "text", text: "配置核对完成，一切正常。" }],
      },
    },
  });

  const completedItems = events
    .filter((event) => event.type === "output" && event.eventType === "item/completed")
    .map((event) => (event.jsonPayload as { item?: Record<string, unknown> })?.item);

  assert.equal(completedItems.length, 2);
  assert.equal(completedItems[0]?.phase, "commentary");
  assert.equal(completedItems[0]?.text, "我先读取配置文件看看。");
  assert.equal(completedItems[1]?.phase, "final_answer");
  assert.equal(completedItems[1]?.text, "配置核对完成，一切正常。");
});
