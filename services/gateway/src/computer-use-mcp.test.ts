import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { ApprovalStore } from "./approval-store.js";
import { SessionStore } from "./session-store.js";
import type { RemoteSession } from "./session.js";
import { vmLimits, type VmRuntime } from "./vm/vm-runtime.js";
import { FixedRemoteVmLeaseProvider, RemoteVmRuntime } from "./vm/remote-vm-runtime.js";
import type { VmExecutor } from "./vm/vm-agent-client.js";
import type { ComputerAction } from "./computer-use/computer-action.js";
import { ComputerUseService } from "./computer-use/computer-use-service.js";
import { createComputerUseRoutes } from "./routes/computer-use-routes.js";
import { VmStreamService } from "./vm/vm-stream-service.js";
import { Readable } from "node:stream";
import type { GatewayHttpRequestContext } from "./routes/gateway-route-context.js";
import { parseComputerDecision } from "./computer-use/computer-use-provider-adapter.js";
import {
  BrowserToolPolicy,
  BrowserToolTokenRegistry,
  RCODEX_BROWSER_MCP_SERVER_NAME,
} from "./computer-use/browser-tool-policy.js";
import {
  BrowserInternalClient,
  createBrowserMcpServer,
  formatBrowserMcpToolContent,
} from "./computer-use/browser-mcp-server.js";
import { BrowserMcpRouteService } from "./computer-use/browser-mcp-route.js";
import { handlePublicAndAuthRoutes } from "./routes/public-and-auth-routes.js";
import type { GatewayRouteDeps } from "./routes/gateway-route-context.js";
import { CodexSessionOps } from "./session/runtimes/codex-session-ops.js";
import { ClaudeRuntimeBridge } from "./session/runtimes/claude-runtime-bridge.js";
import { AcpSessionLifecycle } from "./acp/acp-session-lifecycle.js";
import type { AcpAgentProfile } from "./acp/acp-profile.js";
import type { SessionManagerContext } from "./session/session-manager-context.js";
import { SessionTurnLock } from "./session-turn-lock.js";

function createTestDirectBrowserDeps(options: {
  available?: boolean;
  failIfModelFactoryCalled?: boolean;
} = {}) {
  const store = new SessionStore([
    { id: "taskbot-sess-1", internalOrigin: "taskbot", title: "[智能体] 助手" } as RemoteSession,
    { id: "user-sess-1", title: "普通开发会话" } as RemoteSession,
    { id: "taskbot-sess-2", internalOrigin: "taskbot", title: "[智能体] 另一助手" } as RemoteSession,
    { id: "botgroup-sess-1", internalOrigin: "botgroup", title: "[群协作] 成员" } as RemoteSession,
  ]);
  const approvals = new ApprovalStore();
  let createdVms = 0;
  let destroyedVms = 0;
  let frameSeq = 0;
  let modelFactoryCalls = 0;
  const capturedInitialUrls: Array<string | undefined> = [];
  const executedActions: ComputerAction[] = [];

  const runtime: VmRuntime = {
    capabilities: async () => ({
      available: options.available ?? true,
      backend: "remote",
      maxConcurrent: 2,
      transport: "ssh-stdio",
    }),
    create: async () => ({ id: `vm-${++createdVms}`, status: "created", persistent: false }),
    start: async (id) => ({ id, status: "running", persistent: false }),
    pause: async () => {},
    resume: async () => {},
    stop: async () => {},
    destroy: async () => { destroyedVms += 1; },
  };
  const service = new ComputerUseService({
    runtime,
    enabled: true,
    limits: vmLimits({ maxConcurrent: 2 }),
    store,
    approvals,
    canAccess: (owner, id) => {
      const s = store.getSessionById(id);
      return owner === "owner-1" && Boolean(s) && (!s?.internalOrigin || s.internalOrigin === "taskbot");
    },
    modelFactory: () => {
      modelFactoryCalls += 1;
      if (options.failIfModelFactoryCalled) {
        throw new Error("should_not_require_model_factory_in_direct_or_manual_mode");
      }
      return { complete: async () => ({ type: "completed" }) };
    },
    executorFactory: async (_vmId, sessionId, execOpts): Promise<VmExecutor> => {
      capturedInitialUrls.push(execOpts?.initialUrl);
      return {
        health: async () => true,
        execute: async (action) => { executedActions.push(action); },
        screenshot: async () => ({
          type: "screen-frame",
          sessionId,
          seq: ++frameSeq,
          width: 1280,
          height: 900,
          format: "jpeg",
          dataBase64: "YWJjZGVm",
        }),
      };
    },
    publisher: {
      emitApprovalRequested: () => {},
      emitApprovalResolved: () => {},
    },
    onCleanupFailure: () => {},
  });

  const registry = new BrowserToolTokenRegistry({ defaultOwnerId: "owner-1" });
  const policy = new BrowserToolPolicy({
    internalUrl: "http://127.0.0.1:8787/internal/computer-use/mcp",
    tokenRegistry: registry,
    defaultOwnerId: "owner-1",
    isAvailable: async () => (await service.capabilities()).available,
  });
  const route = new BrowserMcpRouteService({
    computerUseService: service,
    tokenRegistry: registry,
    progressHeartbeatMs: 200,
  });

  return {
    store,
    service,
    registry,
    policy,
    route,
    executedActions,
    capturedInitialUrls,
    counts: () => ({ createdVms, destroyedVms, frameSeq, modelFactoryCalls }),
  };
}

test("parseComputerDecision 透传 completed summary 并做凭据脱敏与 2000 字截断", () => {
  const longText = `密钥 secret=abc123token 已处理；${"A".repeat(2500)}`;
  const decision = parseComputerDecision({ type: "completed", summary: longText }, { width: 1280, height: 900 });
  assert.equal(decision.kind, "completed");
  if (decision.kind === "completed") {
    assert.ok(decision.summary);
    assert.ok(!decision.summary.includes("abc123token"));
    assert.ok(decision.summary.includes("[已隐藏凭据]"));
    assert.equal(decision.summary.length, 2000);
  }
});

test("无模型源下 direct/manual 模式免 modelFactory 创建并透传会话 initialUrl", async () => {
  const deps = createTestDirectBrowserDeps({ failIfModelFactoryCalled: true });
  try {
    // 1. RemoteVmRuntime.agent 支持按会话覆盖 initialUrl
    const remoteRuntime = new RemoteVmRuntime({
      provider: new FixedRemoteVmLeaseProvider("vm-remote-1", async () => true),
      agent: {
        host: "198.51.100.32",
        user: "browser",
        port: 22,
        identityFile: "/tmp/key",
        knownHostsFile: "/tmp/known_hosts",
        initialUrl: "https://fallback.example.com/",
      },
    });
    const leased = await remoteRuntime.create({ ownerId: "owner-1" });
    const transport = remoteRuntime.agent(leased.id, "sess-1", "https://session.example.com/path");
    assert.equal(
      (transport as unknown as { options: { initialUrl?: string } }).options.initialUrl,
      "https://session.example.com/path",
    );
    await remoteRuntime.shutdown();

    // 2. manual 模式不传 prompt/providerId/model 即可创建与启动
    const created = await deps.service.create("owner-1", {
      gatewaySessionId: "user-sess-1",
      mode: "manual",
      initialUrl: "https://example.org/portal",
      networkPolicy: { allowedHosts: [] },
      persistentBrowserSpaceId: null,
    });
    assert.equal(created.status, "created");
    assert.equal(deps.counts().modelFactoryCalls, 0);
    assert.deepEqual(deps.capturedInitialUrls, ["https://example.org/portal"]);

    const started = await deps.service.start("owner-1", created.sessionId);
    assert.equal(started.status, "agent_running");

    // 3. HTTP POST /computer-use/sessions 兼容 mode:manual 免 model/provider/prompt 启动
    await deps.service.remove("owner-1", created.sessionId);
    const streams = new VmStreamService(deps.service);
    const routes = createComputerUseRoutes(deps.service, streams, () => "owner-1");
    const req = Readable.from([JSON.stringify({
      taskBotId: "bot-a",
      mode: "manual",
      initialUrl: "https://example.org/bot-start",
      networkPolicy: { allowedHosts: [] },
      persistentBrowserSpaceId: null,
    })]) as unknown as GatewayHttpRequestContext["req"];
    req.headers = { host: "127.0.0.1" };
    let httpStatus = 0;
    let httpBody = "";
    const res = {
      setHeader: () => {},
      writeHead: (s: number) => { httpStatus = s; },
      end: (d: string) => { httpBody = d; },
    } as unknown as GatewayHttpRequestContext["res"];
    const routeDeps = new ComputerUseService({
      runtime: (deps.service as unknown as { deps: { runtime: VmRuntime } }).deps.runtime,
      enabled: true,
      limits: vmLimits({ maxConcurrent: 2 }),
      store: deps.store,
      approvals: new ApprovalStore(),
      canAccess: (o, id) => o === "owner-1" && id === "taskbot-sess-1",
      executorFactory: async (_vmId, sid, opts) => {
        deps.capturedInitialUrls.push(opts?.initialUrl);
        return {
          health: async () => true,
          execute: async () => {},
          screenshot: async () => ({ type: "screen-frame", sessionId: sid, seq: 1, width: 1280, height: 900, format: "jpeg", dataBase64: "YWJj" }),
        };
      },
      resolveTaskBotSession: async () => ({ botId: "bot-a", threadId: "primary", sessionId: "taskbot-sess-1" }),
      publisher: { emitApprovalRequested: () => {}, emitApprovalResolved: () => {} },
      onCleanupFailure: () => {},
    });
    const manualRoutes = createComputerUseRoutes(routeDeps, new VmStreamService(routeDeps), () => "owner-1");
    await manualRoutes({
      req, res, pathname: "/computer-use/sessions", method: "POST",
      authorizedAsUser: true, authorizedAsBoard: false,
      url: "/computer-use/sessions", requestUrl: new URL("http://127.0.0.1/computer-use/sessions"),
    });
    assert.ok(routes);
    assert.equal(httpStatus, 201);
    const parsedHttp = JSON.parse(httpBody) as { sessionId: string; status: string };
    assert.equal(parsedHttp.status, "created");
    assert.equal(deps.capturedInitialUrls.at(-1), "https://example.org/bot-start");
    await routeDeps.shutdown();
  } finally {
    await deps.service.shutdown();
  }
});

test("BrowserToolPolicy 对 TaskBot 与普通用户会话均自动注入，继续严格拒绝 botgroup/schedule", async () => {
  const deps = createTestDirectBrowserDeps({ available: true });
  const workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-browser-policy-"));
  try {
    const claudeCalls: Array<Record<string, unknown>> = [];
    const acpCalls: Array<Record<string, unknown>> = [];

    const mockCtx = {
      config: { allowedFilesystemRoots: [workspaceDir], claudeCommand: "claude", claudeDefaultModel: "" },
      sessionStore: deps.store,
      approvalStore: new ApprovalStore(),
      turnLock: new SessionTurnLock(),
      browserToolPolicy: deps.policy,
      claudeCodeClient: {
        startTurn: async (req: Record<string, unknown>) => {
          claudeCalls.push(req);
          return { providerSessionId: "c-1", activeTurnId: "t-1" };
        },
      },
      generatedImages: { rememberSnapshot: () => {}, captureArchiveCursor: async () => undefined },
      generatedImageCollector: { snapshot: () => [] },
      events: {
        emitSessionStarted: () => {},
        emitSessionStatus: () => {},
        emitSessionFinished: () => {},
        emitSessionUserInput: () => {},
      },
      gatewayMemory: undefined,
      recordMemoryDelivery: async () => {},
      runtimeModelCapabilities: undefined,
      getSessionById: (id: string) => deps.store.getSessionById(id),
    } as unknown as SessionManagerContext;

    // Codex: taskbot 与普通用户会话注入，botgroup 不注入
    const codexOps = new CodexSessionOps(mockCtx);
    const codexTaskBot = await codexOps.resolveExecutionContext({
      sessionType: "development",
      sessionId: "taskbot-sess-1",
      workspacePath: workspaceDir,
      prompt: "hi",
      internalOrigin: "taskbot",
      browserContext: { taskBotId: "bot-a", threadId: "primary" },
    });
    const codexUser = await codexOps.resolveExecutionContext({
      sessionType: "development",
      sessionId: "user-sess-1",
      workspacePath: workspaceDir,
      prompt: "hi",
    });
    const codexGroup = await codexOps.resolveExecutionContext({
      sessionType: "development",
      sessionId: "botgroup-sess-1",
      workspacePath: workspaceDir,
      prompt: "hi",
      internalOrigin: "botgroup",
    });
    assert.equal(
      (codexTaskBot.threadPermissionOptions.config as Record<string, Record<string, { enabled?: boolean }>>)?.mcp_servers?.[RCODEX_BROWSER_MCP_SERVER_NAME]?.enabled,
      true,
    );
    assert.equal(
      (codexUser.threadPermissionOptions.config as Record<string, Record<string, { enabled?: boolean }>>)?.mcp_servers?.[RCODEX_BROWSER_MCP_SERVER_NAME]?.enabled,
      true,
    );
    assert.equal(
      (codexGroup.threadPermissionOptions.config as Record<string, Record<string, unknown>> | undefined)?.mcp_servers?.[RCODEX_BROWSER_MCP_SERVER_NAME],
      undefined,
    );

    // Claude: taskbot 与普通会话注入，schedule 不注入
    const claudeBridge = new ClaudeRuntimeBridge(mockCtx);
    await claudeBridge.startSession({
      workspacePath: workspaceDir,
      prompt: "taskbot check",
      provider: "claude-code",
      internalOrigin: "taskbot",
    });
    await claudeBridge.startSession({
      workspacePath: workspaceDir,
      prompt: "user check",
      provider: "claude-code",
    });
    await claudeBridge.startSession({
      workspacePath: workspaceDir,
      prompt: "schedule check",
      provider: "claude-code",
      internalOrigin: "schedule",
    });
    assert.ok((claudeCalls[0]?.mcpServers as Record<string, unknown> | undefined)?.[RCODEX_BROWSER_MCP_SERVER_NAME]);
    assert.ok((claudeCalls[1]?.mcpServers as Record<string, unknown> | undefined)?.[RCODEX_BROWSER_MCP_SERVER_NAME]);
    assert.equal((claudeCalls[2]?.mcpServers as Record<string, unknown> | undefined)?.[RCODEX_BROWSER_MCP_SERVER_NAME], undefined);

    // ACP (Antigravity): 普通与 taskbot 注入，botgroup 不注入
    const acpProfile: AcpAgentProfile = {
      provider: "antigravity",
      providerType: "antigravity",
      displayName: "Antigravity",
      modelProvider: "google",
      defaultCommand: "antigravity",
      defaultArgs: [],
      approvalRequestMethodPrefix: "antigravity",
      supportsExternalSessionImport: false,
      steerStartFailedMessage: "fail",
    };
    const acp = new AcpSessionLifecycle(
      acpProfile,
      {
        onEvent: () => () => {},
        startTurn: async (req) => { acpCalls.push(req as unknown as Record<string, unknown>); return { providerSessionId: "acp-1", turnId: "t-1" }; },
        steerTurn: async () => ({ providerSessionId: "acp-1", turnId: "t-2" }),
        interruptSession: async () => {},
        deleteSession: async () => {},
        labelForModel: (m) => m,
        resolvePermission: async () => {},
        resolveElicitation: async () => {},
        updatePermissionMode: async () => {},
      },
      deps.store,
      new ApprovalStore(),
      {
        started: () => {}, status: () => {}, finished: () => {},
        input: () => {}, output: () => {}, plan: () => {},
        approval: () => {}, resolved: () => {},
      },
      [workspaceDir],
      undefined,
      undefined,
      undefined,
      undefined,
      deps.policy,
    );
    await acp.start({
      id: "user-acp-1",
      provider: "antigravity",
      providerConfigId: "ag-1",
      workspacePath: workspaceDir,
      title: "普通",
      prompt: "hello",
      status: "starting",
      command: "ag",
      args: [],
      createdAt: "",
      lastUpdatedAt: "",
    } as RemoteSession, () => {});
    await acp.start({
      id: "group-acp-1",
      provider: "antigravity",
      providerConfigId: "ag-1",
      workspacePath: workspaceDir,
      title: "group",
      prompt: "hello",
      status: "starting",
      command: "ag",
      args: [],
      createdAt: "",
      lastUpdatedAt: "",
      internalOrigin: "botgroup",
    } as RemoteSession, () => {});

    const acpUserMcps = (acpCalls[0]?.mcpServers as Array<{ name: string }> | undefined) ?? [];
    assert.ok(acpUserMcps.some((s) => s.name === RCODEX_BROWSER_MCP_SERVER_NAME));
    assert.equal(acpCalls[1]?.mcpServers, undefined);

    // Token 非 loopback 或错误 session 拒绝
    const issued = deps.registry.issue("user-sess-1", { ownerId: "owner-1", gatewaySessionId: "user-sess-1" });
    const nonLoopback = await deps.route.handleInternal({
      action: "browser_status",
      remoteAddress: "10.0.0.5",
      authorization: `Bearer ${issued}`,
      body: { sourceSessionId: "user-sess-1", arguments: {} },
    });
    assert.equal(nonLoopback.statusCode, 403);
    const wrongSession = await deps.route.handleInternal({
      action: "browser_status",
      remoteAddress: "127.0.0.1",
      authorization: `Bearer ${issued}`,
      body: { sourceSessionId: "taskbot-sess-2", arguments: {} },
    });
    assert.equal(wrongSession.statusCode, 401);
  } finally {
    await deps.service.shutdown();
    await fs.rm(workspaceDir, { recursive: true, force: true });
  }
});

test("7 个原子直控工具全链路、MCP image 内容块格式、敏感期 409 拦截与跨会话隔离", async () => {
  const deps = createTestDirectBrowserDeps({ failIfModelFactoryCalled: true });
  const token = deps.registry.issue("user-sess-1", {
    ownerId: "owner-1",
    gatewaySessionId: "user-sess-1",
  });
  const callTool = (action: string, args: Record<string, unknown> = {}) =>
    deps.route.handleInternal({
      action,
      remoteAddress: "127.0.0.1",
      authorization: `Bearer ${token}`,
      body: { sourceSessionId: "user-sess-1", arguments: args },
    });

  try {
    // 1. browser_open（direct 模式，无模型源）返回 { meta, image } 并可组装为 MCP text + image 块
    const openRes = await callTool("browser_open", { url: "https://example.com/login", waitMs: 200 });
    assert.equal(openRes.statusCode, 200);
    assert.equal(deps.capturedInitialUrls[0], "https://example.com/login");
    const openContent = formatBrowserMcpToolContent(openRes.body.result);
    assert.equal(openContent.length, 2);
    assert.equal(openContent[0].type, "text");
    assert.equal(openContent[1].type, "image");
    if (openContent[1].type === "image") {
      assert.equal(openContent[1].mimeType, "image/jpeg");
      assert.equal(openContent[1].data, "YWJjZGVm");
    }

    // 2. browser_navigate 执行 Control+l -> wait -> type -> Enter -> wait 序列
    const navRes = await callTool("browser_navigate", { url: "https://example.com/dashboard", waitMs: 200 });
    assert.equal(navRes.statusCode, 200);
    assert.deepEqual(
      deps.executedActions.slice(-5),
      [
        { type: "keypress", keys: ["Control", "l"] },
        { type: "wait", milliseconds: 80 },
        { type: "type", text: "https://example.com/dashboard" },
        { type: "keypress", keys: ["Enter"] },
        { type: "wait", milliseconds: 200 },
      ],
    );

    // 3. browser_screenshot 支持全图与 region 放大
    const shotRes = await callTool("browser_screenshot", { region: [10, 20, 200, 120] });
    assert.equal(shotRes.statusCode, 200);
    assert.deepEqual(deps.executedActions.at(-1), { type: "zoom", region: [10, 20, 200, 120] });

    // 4. browser_act 执行点击并支持 includeScreenshot=false 省略截图
    const actWithShot = await callTool("browser_act", { action: "click", x: 100, y: 200 });
    assert.equal(actWithShot.statusCode, 200);
    assert.equal(formatBrowserMcpToolContent(actWithShot.body.result).length, 2);
    assert.deepEqual(deps.executedActions.at(-1), { type: "left_click", coordinate: [100, 200] });

    const actNoShot = await callTool("browser_act", { action: "keypress", keys: ["Enter"], includeScreenshot: false });
    assert.equal(actNoShot.statusCode, 200);
    assert.equal(formatBrowserMcpToolContent(actNoShot.body.result).length, 1);

    // 5. user_control / waiting_user 敏感期间严格拦截读图与动作 (409 COMPUTER_USE_SENSITIVE_INPUT_BLOCKED)
    const active = deps.service.getActive("owner-1", "user-sess-1")!;
    const session = deps.service.get("owner-1", active.sessionId).session;
    const lease = await session.takeover("owner-1");
    const seqBeforeBlocked = deps.counts().frameSeq;
    for (const blockedAction of [
      ["browser_open", {}],
      ["browser_navigate", { url: "https://example.com" }],
      ["browser_screenshot", {}],
      ["browser_act", { action: "click", x: 10, y: 10 }],
    ] as const) {
      const blocked = await callTool(blockedAction[0], blockedAction[1]);
      assert.equal(blocked.statusCode, 409);
      assert.equal(blocked.body.error, "COMPUTER_USE_SENSITIVE_INPUT_BLOCKED");
    }
    assert.equal(deps.counts().frameSeq, seqBeforeBlocked, "敏感期内不得触发截屏");

    await session.release("owner-1", lease.leaseId);

    // 6. browser_status 不返截屏，且跨会话 ID 隔离
    const statusRes = await callTool("browser_status", {});
    assert.equal(statusRes.statusCode, 200);
    assert.equal(formatBrowserMcpToolContent(statusRes.body.result).length, 1);

    const otherToken = deps.registry.issue("taskbot-sess-2", {
      ownerId: "owner-1",
      gatewaySessionId: "taskbot-sess-2",
    });
    const crossStatus = await deps.route.handleInternal({
      action: "browser_status",
      remoteAddress: "127.0.0.1",
      authorization: `Bearer ${otherToken}`,
      body: { sourceSessionId: "taskbot-sess-2", arguments: { computerSessionId: active.sessionId } },
    });
    assert.equal(crossStatus.statusCode, 404);

    // 7. browser_close 关闭并回收 VM
    const closeRes = await callTool("browser_close", {});
    assert.equal(closeRes.statusCode, 200);
    assert.deepEqual((closeRes.body.result as { meta: unknown }).meta, {
      stopped: true,
      computerSessionId: active.sessionId,
    });
    assert.equal(deps.counts().destroyedVms, 1);
  } finally {
    await deps.service.shutdown();
  }
});

test("browser_request_human 经回环 NDJSON 保活等待，用户接管交还返回新帧，中止仅退等待不误杀 VM", async () => {
  const deps = createTestDirectBrowserDeps({ failIfModelFactoryCalled: true });
  const token = deps.registry.issue("taskbot-sess-1", {
    ownerId: "owner-1",
    gatewaySessionId: "taskbot-sess-1",
    taskBotId: "bot-a",
    threadId: "primary",
  });

  const server = http.createServer(async (req, res) => {
    const url = req.url ?? "/";
    const requestUrl = new URL(url, "http://127.0.0.1");
    const handled = await handlePublicAndAuthRoutes(
      {
        req,
        res,
        url,
        requestUrl,
        pathname: requestUrl.pathname,
        method: req.method ?? "GET",
        authorizedAsUser: false,
        authorizedAsBoard: false,
      },
      { browserMcpRouteService: deps.route } as GatewayRouteDeps,
    );
    if (!handled) {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const client = new BrowserInternalClient({
      internalUrl: `http://127.0.0.1:${address.port}/internal/computer-use/mcp`,
      token,
      sourceSessionId: "taskbot-sess-1",
    });
    const mcpServer = createBrowserMcpServer(client, { keepaliveIntervalMs: 200 });
    assert.ok(mcpServer);

    const openResult = await client.call("browser_open", { url: "https://example.com/auth", waitMs: 200 }) as {
      meta: { computerSessionId: string };
    };
    const computerSessionId = openResult.meta.computerSessionId;

    let enteredWaiting!: () => void;
    const waitingPromise = new Promise<void>((resolve) => { enteredWaiting = resolve; });
    const progressUpdates: Array<{ progress: number; message?: string }> = [];

    const humanPromise = client.call(
      "browser_request_human",
      { risk: "captcha", reason: "请完成图形验证码", timeoutSeconds: 60 },
      {
        onProgress: (evt) => {
          progressUpdates.push(evt);
          if (evt.message?.includes("等待人工接管确认")) enteredWaiting();
        },
      },
    );

    await waitingPromise;
    const session = deps.service.get("owner-1", computerSessionId).session;
    const lease = await session.takeover("owner-1");
    await session.release("owner-1", lease.leaseId);

    const resumedResult = await humanPromise as { meta: { status: string }; image?: { dataBase64: string } };
    assert.equal(resumedResult.meta.status, "resumed");
    assert.ok(resumedResult.image?.dataBase64);
    assert.ok(progressUpdates.length >= 1);

    // 验证 AbortSignal 中止 browser_request_human 仅退出挂起等待，不销毁仍在等待人工操作中的 VM
    const ac = new AbortController();
    let enteredSecondWait!: () => void;
    const secondWaiting = new Promise<void>((resolve) => { enteredSecondWait = resolve; });
    const abortedWait = deps.route.handleInternal({
      action: "browser_request_human",
      remoteAddress: "127.0.0.1",
      authorization: `Bearer ${token}`,
      signal: ac.signal,
      body: { sourceSessionId: "taskbot-sess-1", arguments: { risk: "login", timeoutSeconds: 60 } },
      onProgress: (evt) => {
        if (evt.status === "waiting_user") enteredSecondWait();
      },
    });
    await secondWaiting;
    ac.abort();
    const cancelRes = await abortedWait;
    assert.equal(cancelRes.statusCode, 400);
    assert.equal(cancelRes.body.error, "browser_human_wait_cancelled");
    assert.equal(deps.counts().destroyedVms, 0, "中止等待不应误杀等待人工处理的 VM");
    assert.ok(deps.service.getActive("owner-1", "taskbot-sess-1"));

    await client.call("browser_close", {});
    assert.equal(deps.counts().destroyedVms, 1);
  } finally {
    await deps.service.shutdown();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
