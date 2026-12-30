import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { type TestContext } from "node:test";
import type { AcpAgentProfile } from "./acp/acp-profile.js";
import { resolveEffectiveAcpModel } from "./acp/acp-model-catalog.js";
import { AcpRuntimeClient } from "./acp/acp-runtime-client.js";
import { openAcpSession } from "./acp/acp-session-config.js";
import { AcpSessionLifecycle } from "./acp/acp-session-lifecycle.js";
import { ANTIGRAVITY_ACP_PROFILE } from "./acp/profiles/antigravity-profile.js";
import { ApprovalStore } from "./approval-store.js";
import {
  MemoryToolPolicy,
  MemoryToolTokenRegistry,
  RCODEX_MEMORY_MCP_SERVER_NAME,
} from "./memory-bridge/memory-tool-policy.js";
import { sessionMessageViews } from "./console-assets/console-utils.js";
import { filterServerMessageForClient } from "./event-payload-filter.js";
import type { PlatformSpawn } from "./platform-command.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import { SessionStore } from "./session-store.js";

const fixture = fileURLToPath(new URL("../test-fixtures/deveco-acp.mjs", import.meta.url));
const fakeSpawn = (mode: string): PlatformSpawn => (_command, args, options) =>
  spawn(process.execPath, [fixture, ...args, mode], options);

const MOCK_ACP_PROFILE: AcpAgentProfile = {
  provider: "mock-acp",
  providerType: "mock-acp",
  displayName: "Mock ACP Agent",
  modelProvider: "Mock ACP",
  shortName: "Mock ACP",
  defaultCommand: "mock-acp",
  defaultArgs: ["acp"],
  resolveCommand: (configured) => configured ?? "mock-acp",
  buildSpawnArgs: () => ["acp"],
  permissionStrategy: { mode: "gateway-proxy" },
  approvalMethodPrefix: "mock-acp/request_permission",
  noticeEventType: "mock-acp/notice",
  errorEventType: "error/mock-acp",
  testConfigSuccessMessage: "Mock ACP CLI 连接成功；登录状态将在首次会话时验证。",
  approvalReason: "Mock ACP 请求执行此操作",
  interruptedByRestartMessage: "Gateway 已重启，无法确认 Mock ACP 上一轮是否完成。",
  permissionExpiredMessage: "Mock ACP 授权请求已过期或取消。",
  unsupportedTurnConfigMessage: "Mock ACP 不支持 Skill 或速度档。",
  steerStartFailedMessage: "Mock ACP 插话启动失败",
};

async function createTempDir(t: TestContext, createRuntime?: (cwd: string) => AcpRuntimeClient) {
  const cwd = await realpath(await mkdtemp(path.join(os.tmpdir(), "generic-acp-")));
  let runtime: AcpRuntimeClient | undefined;
  t.after(async () => {
    try { await runtime?.shutdown(); }
    finally { await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  });
  runtime = createRuntime?.(cwd);
  return { cwd, runtime };
}

test("通用 ACP 引擎支持全新声明式 Profile 跑通完整会话流与 sourceProtocol 标记", { timeout: 8000 }, async (t) => {
  const { cwd, runtime } = await createTempDir(t, cwd =>
    new AcpRuntimeClient(MOCK_ACP_PROFILE, { cwd, spawn: fakeSpawn("models-plain") }));
  assert.ok(runtime);

  const testResult = await runtime.testConfig();
  assert.equal(testResult.ok, true);
  assert.match(testResult.message ?? "", /Mock ACP CLI 连接成功/);

  const models = await runtime.modelOptions();
  assert.equal(models.length, 2);
  assert.equal(models[0]?.id, "model-a");

  const sessions = new SessionStore([]);
  const approvals = new ApprovalStore([]);
  const outputs: Array<Record<string, unknown>> = [];
  const plans: Array<Record<string, unknown>> = [];
  let finishedResolve!: (session: RemoteSession) => void;
  let finishedPromise = new Promise<RemoteSession>((resolve) => {
    finishedResolve = resolve;
  });

  const lifecycle = new AcpSessionLifecycle(
    MOCK_ACP_PROFILE,
    runtime,
    sessions,
    approvals,
    {
      started: () => {},
      status: () => {},
      finished: (session) => finishedResolve(session),
      input: () => {},
      output: (payload) => outputs.push(payload as unknown as Record<string, unknown>),
      plan: (plan) => plans.push(plan as unknown as Record<string, unknown>),
      approval: () => {},
      resolved: () => {},
    },
    [cwd],
  );

  assert.equal(lifecycle.provider, "mock-acp");
  assert.equal(lifecycle.protocol, "acp");
  assert.throws(
    () => lifecycle.assertTurnConfig({ skillName: "demo" }),
    /Mock ACP 不支持 Skill/,
  );

  const at = new Date().toISOString();
  const started = await lifecycle.start(
    {
      id: "sess-generic-1",
      provider: "mock-acp" as RemoteSession["provider"],
      providerConfigId: "provider-mock-1",
      providerDisplayName: "Mock ACP Agent",
      sessionType: "development",
      workspacePath: cwd,
      title: "Mock ACP",
      prompt: "rich-reply",
      status: "starting",
      command: "mock-acp",
      args: ["acp"],
      createdAt: at,
      lastUpdatedAt: at,
      modelProvider: "Mock ACP",
      permissionMode: "ask",
    },
    () => {},
  );
  assert.equal(started.status, "running");
  assert.equal(started.modelOverride, "model-a");
  assert.equal(started.modelLabel, "Model A");

  const done1 = await finishedPromise;
  assert.equal(done1.status, "completed");
  assert.ok(done1.providerSessionId);
  assert.equal(plans.length, 1);

  // 所有经通用 ACP 引擎产生的事件均统一附带 sourceProtocol: "acp" 与各自 sourceProvider，且完整保留丰富输出。
  const eventPayloads = outputs
    .map((entry) => entry.jsonPayload as Record<string, unknown> | undefined)
    .filter((entry): entry is Record<string, unknown> => Boolean(entry));
  assert.ok(eventPayloads.length > 0);
  for (const payload of eventPayloads) {
    assert.equal(payload.sourceProtocol, "acp");
    assert.equal(payload.sourceProvider, "mock-acp");
  }
  assert.ok(outputs.some((o) => o.eventType === "item/reasoning/completed"));
  assert.ok(outputs.some((o) => o.eventType === "mock-acp/notice"));
  assert.ok(outputs.some((o) => o.eventType === "thread/tokenUsage/updated"));
  assert.ok(outputs.some((o) => o.eventType === "thread/contextUsage/updated"));

  // 冷恢复一条旧会话，先补齐默认模型，再处理本轮 CLI 动态换模。
  runtime.resetIdleState();
  finishedPromise = new Promise<RemoteSession>((resolve) => {
    finishedResolve = resolve;
  });
  sessions.updateSession(done1.id, (current) => ({ ...current, status: "starting", modelOverride: undefined, modelLabel: undefined }));
  const resumed = await lifecycle.continue(
    sessions.getSessionById(done1.id)!,
    { sessionId: done1.id, prompt: "model-update" },
    () => {},
  );
  assert.equal(resumed?.modelOverride, "model-a");
  assert.equal(resumed?.modelLabel, "Model A");
  const done2 = await finishedPromise;
  assert.equal(done2.status, "completed");
  assert.equal(done2.modelOverride, "model-b");
  assert.equal(done2.modelLabel, "Model B");

  // 验证重启恢复会将运行中会话收尾并标为可恢复
  sessions.updateSession(done2.id, (current) => ({ ...current, status: "running", activeTurnId: "turn-lost" }));
  lifecycle.restore(sessions.getSessionById(done2.id)!);
  const restored = sessions.getSessionById(done2.id)!;
  assert.equal(restored.status, "failed");
  assert.equal(restored.canResume, true);
  assert.ok(outputs.some((o) => o.eventType === "error/mock-acp"));
  const _: ServerMessage | undefined = undefined;
  void _;
});

test("ACP 旧协议可从 models.currentModelId 与 availableModels 识别生效模型", () => {
  assert.deepEqual(resolveEffectiveAcpModel(undefined, {
    currentModelId: " model-a ", availableModels: [{ modelId: "model-a", name: " Model A " }],
  }), { id: "model-a", label: "Model A" });
  assert.equal(resolveEffectiveAcpModel(undefined, { availableModels: [{ modelId: "model-a", name: "Model A" }] }), undefined);
});

test("通用 ACP 引擎支持 gateway-proxy 权限审批与运行中切换模式", { timeout: 8000 }, async (t) => {
  const { cwd, runtime } = await createTempDir(t, () =>
    new AcpRuntimeClient(MOCK_ACP_PROFILE, { spawn: fakeSpawn("resume") }));
  assert.ok(runtime);

  const sessions = new SessionStore([]);
  const approvals = new ApprovalStore([]);
  let approvalResolve!: (approvalId: string) => void;
  const approvalArrived = new Promise<string>((resolve) => {
    approvalResolve = resolve;
  });
  let finishedResolve!: (session: RemoteSession) => void;
  const finishedPromise = new Promise<RemoteSession>((resolve) => {
    finishedResolve = resolve;
  });

  const lifecycle = new AcpSessionLifecycle(
    MOCK_ACP_PROFILE,
    runtime,
    sessions,
    approvals,
    {
      started: () => {},
      status: () => {},
      finished: (session) => finishedResolve(session),
      input: () => {},
      output: () => {},
      plan: () => {},
      approval: (_sid, approval) => approvalResolve(approval.id),
      resolved: () => {},
    },
    [cwd],
  );

  const at = new Date().toISOString();
  await lifecycle.start(
    {
      id: "sess-generic-perm",
      provider: "mock-acp" as RemoteSession["provider"],
      providerConfigId: "provider-mock-1",
      sessionType: "development",
      workspacePath: cwd,
      title: "Mock Perm",
      prompt: "approval",
      status: "starting",
      command: "mock-acp",
      args: ["acp"],
      createdAt: at,
      lastUpdatedAt: at,
      permissionMode: "ask",
    },
    () => {},
  );

  const approvalId = await approvalArrived;
  const session = sessions.getSessionById("sess-generic-perm")!;
  const approval = approvals.getApprovalById(approvalId)!;
  assert.match(approval.requestMethod, /^mock-acp\/request_permission/);

  const resolved = lifecycle.resolveApproval(session, approval, "approved");
  assert.equal(resolved?.status, "approved");

  const done = await finishedPromise;
  assert.equal(done.status, "completed");
});

test("Console 与事件过滤通过 sourceProtocol: acp 自动识别未枚举的新 ACP Provider", () => {
  const toolMessage: ServerMessage = {
    type: "session-output",
    sessionId: "sess-mock",
    timestamp: "2026-12-01T00:00:00.000Z",
    payload: {
      sessionId: "sess-mock",
      stream: "event",
      eventType: "item/completed",
      chunk: "",
      jsonPayload: {
        sourceProtocol: "acp",
        sourceProvider: "mock-acp",
        turnId: "turn-1",
        item: {
          id: "turn-1:tool:1",
          type: "commandExecution",
          kind: "execute",
          toolType: "shell",
          title: "运行单测",
          status: "completed",
          command: "npm test",
          exitCode: 0,
          details: [{ key: "command", title: "命令", body: "npm test" }],
        },
      },
    },
  };
  const noticeMessage: ServerMessage = {
    type: "session-output",
    sessionId: "sess-mock",
    timestamp: "2026-12-01T00:00:01.000Z",
    payload: {
      sessionId: "sess-mock",
      stream: "event",
      eventType: "mock-acp/notice",
      chunk: "",
      jsonPayload: {
        sourceProtocol: "acp",
        sourceProvider: "mock-acp",
        turnId: "turn-1",
        noticeKind: "focus",
        message: "正在检查模块边界",
      },
    },
  };

  const compactTool = filterServerMessageForClient(toolMessage, { includeRaw: false });
  const compactNotice = filterServerMessageForClient(noticeMessage, { includeRaw: false });
  assert.equal(compactTool.type, "session-output");
  assert.equal((compactTool.payload.jsonPayload as Record<string, unknown>).sourceProtocol, "acp");
  assert.equal(compactNotice.type, "session-output");
  assert.equal((compactNotice.payload.jsonPayload as Record<string, unknown>).message, "正在检查模块边界");

  const views = sessionMessageViews([compactTool, compactNotice]);
  assert.equal(views.length, 2);
  assert.equal(views[0]?.eventType, "tool-call");
  assert.equal(views[0]?.label, "命令");
  assert.equal(views[1]?.eventType, "focus");
  assert.equal(views[1]?.text, "正在检查模块边界");
});

test("ACP 生命周期按 memoryToolsEnabled 与 Provider 能力在 session/new 与 session/load 注入 rcodex_memory MCP", async (t) => {
  const { cwd } = await createTempDir(t);
  const policy = new MemoryToolPolicy({
    internalUrl: "http://127.0.0.1:8787/internal/memory-tools",
    tokenRegistry: new MemoryToolTokenRegistry(),
    entrypointPath: "/tmp/memory-mcp-server.js",
  });

  // 1. 验证 openAcpSession 在 session/new 与 session/load 时透传 mcpServers，未开启保持 []
  const sentRequests: Array<{ method: string; params: Record<string, unknown> }> = [];
  const fakeAgent = {
    request: async (method: string, params: Record<string, unknown>) => {
      sentRequests.push({ method, params });
      if (method === "session/new") return { sessionId: "native-acp-1" };
      return {};
    },
  };
  const fakeProcess = {
    alive: true,
    setHandlers: () => {},
    initialize: async () => ({ agentCapabilities: { loadSession: true } }),
    call: async (fn: (agent: typeof fakeAgent) => Promise<unknown>) => await fn(fakeAgent),
  };
  const baseDeps = {
    profile: ANTIGRAVITY_ACP_PROFILE,
    handlers: {} as never,
    takeWarmStandby: () => undefined,
    spawnProcess: () => fakeProcess as never,
    syncConfigOptions: () => {},
    scheduleWarmStandby: () => {},
  };
  const acpMcps = policy.acpMcpServers("sess-acp-1", { projectId: "proj-1", botId: "bot-a" });
  assert.equal(acpMcps.length, 1);
  assert.equal(acpMcps[0]!.name, RCODEX_MEMORY_MCP_SERVER_NAME);
  assert.ok(Array.isArray(acpMcps[0]!.env) && acpMcps[0]!.env.some((e) => e.name === "RCODEX_MEMORY_INTERNAL_TOKEN"));

  await openAcpSession(baseDeps, { sessionId: "sess-acp-1", providerConfigId: "p1", cwd }, undefined, undefined, "ask", undefined, acpMcps);
  await openAcpSession(baseDeps, { sessionId: "sess-acp-1", providerConfigId: "p1", cwd }, "native-acp-1", undefined, "ask", undefined, acpMcps);
  await openAcpSession(baseDeps, { sessionId: "sess-acp-2", providerConfigId: "p1", cwd }, undefined, undefined, "ask");

  assert.equal(sentRequests[0]?.method, "session/new");
  assert.equal((sentRequests[0]?.params.mcpServers as Array<{ name: string }>).length, 1);
  assert.equal((sentRequests[0]?.params.mcpServers as Array<{ name: string }>)[0]!.name, RCODEX_MEMORY_MCP_SERVER_NAME);
  assert.equal(sentRequests[1]?.method, "session/load");
  assert.equal((sentRequests[1]?.params.mcpServers as Array<{ name: string }>)[0]!.name, RCODEX_MEMORY_MCP_SERVER_NAME);
  assert.equal(sentRequests[2]?.method, "session/new");
  assert.deepEqual(sentRequests[2]?.params.mcpServers, []);

  // 2. 验证 AcpSessionLifecycle 在 antigravity(支持) 与 mock-acp(不支持) 间的按能力开关接线
  const startCalls: Array<{ sessionId: string; mcpCount: number }> = [];
  const makeLifecycle = (profile: typeof ANTIGRAVITY_ACP_PROFILE, sessions: SessionStore) =>
    new AcpSessionLifecycle(
      profile,
      {
        onEvent: () => {},
        startTurn: async (input) => {
          startCalls.push({ sessionId: input.sessionId, mcpCount: input.mcpServers?.length ?? 0 });
          await input.onBind?.({ sessionId: input.sessionId, turnId: "t1", providerSessionId: "nat-1" });
          input.onReady({ sessionId: input.sessionId, turnId: "t1", providerSessionId: "nat-1" });
        },
        steerTurn: async () => {},
        interruptSession: async () => {},
        deleteSession: () => {},
        labelForModel: () => undefined,
        resolvePermission: () => false,
        resolveElicitation: () => false,
        updatePermissionMode: () => {},
      },
      sessions,
      new ApprovalStore([]),
      {
        started: () => {},
        status: () => {},
        finished: () => {},
        input: () => {},
        output: () => {},
        plan: () => {},
        approval: () => {},
        resolved: () => {},
      },
      [cwd],
      undefined,
      undefined,
      policy,
    );

  const sessions = new SessionStore([]);
  const agLifecycle = makeLifecycle(ANTIGRAVITY_ACP_PROFILE, sessions);
  const now = new Date().toISOString();
  await agLifecycle.start(
    {
      id: "ag-mem-on",
      provider: "antigravity",
      providerConfigId: "ag-1",
      sessionType: "development",
      workspacePath: cwd,
      title: "AG Memory On",
      prompt: "hello",
      status: "starting",
      command: "antigravity",
      args: ["acp"],
      createdAt: now,
      lastUpdatedAt: now,
      memoryToolsEnabled: true,
    },
    () => {},
  );
  const savedAg = sessions.getSessionById("ag-mem-on")!;
  sessions.saveSession({ ...savedAg, status: "starting" });
  await agLifecycle.continue(sessions.getSessionById("ag-mem-on")!, { sessionId: "ag-mem-on", prompt: "next" }, () => {});

  const unsupportedLifecycle = makeLifecycle(MOCK_ACP_PROFILE, sessions);
  await unsupportedLifecycle.start(
    {
      id: "mock-mem-ignored",
      provider: "mock-acp" as RemoteSession["provider"],
      providerConfigId: "m-1",
      sessionType: "development",
      workspacePath: cwd,
      title: "Mock Ignored",
      prompt: "hello",
      status: "starting",
      command: "mock-acp",
      args: ["acp"],
      createdAt: now,
      lastUpdatedAt: now,
      memoryToolsEnabled: true,
    },
    () => {},
  );

  assert.deepEqual(startCalls, [
    { sessionId: "ag-mem-on", mcpCount: 1 },
    { sessionId: "ag-mem-on", mcpCount: 1 },
    { sessionId: "mock-mem-ignored", mcpCount: 0 },
  ]);
});
