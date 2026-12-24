import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { AccountFailoverCoordinator } from "./account-failover-coordinator.js";
import { ASSISTANT_GENERIC_HIDDEN_INSTRUCTIONS } from "./assistant-session-policy.js";
import { AgentContentStore } from "./agent-content-store.js";
import { AntigravityRuntimeClient } from "./antigravity-runtime-client.js";
import { ApprovalStore } from "./approval-store.js";
import { evaluateDelegatedApproval } from "./approval-delegation-policy.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { InputRequestStore } from "./input-request-store.js";
import { GatewayPersistence } from "./persistence.js";
import type { ServerMessage } from "./protocol.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionProviderResolver } from "./session-provider-resolver.js";
import { SessionStore } from "./session-store.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

const fixture = fileURLToPath(new URL("../test-fixtures/antigravity-acp.mjs", import.meta.url));

function waitForExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => child.once("exit", () => resolve()));
}

function nextEvent<K extends ServerMessage["type"]>(manager: CodexSessionManager, type: K) {
  return new Promise<Extract<ServerMessage, { type: K }>>((resolve) => {
    const unsubscribe = manager.onSessionEvent((event) => {
      if (event.type !== type) return;
      unsubscribe();
      resolve(event as Extract<ServerMessage, { type: K }>);
    });
  });
}

test("Antigravity 日常助手：支持多轮续聊/中断/删会话清理，绕过 Codex 版本拦截与 allowedFilesystemRoots 且不触发 turnFileUndo", { timeout: 10_000 }, async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agy-assistant-"));
  const dataDir = path.join(root, "data");
  const assistantDataDir = path.join(root, "assistant-isolated");
  // allowedFilesystemRoots 故意为空，验证受管隔离目录绕过工作区白名单；
  // capability 设为不支持 Codex 日常助手，验证不得误拦截 Antigravity。
  const config = {
    ...loadGatewayConfig({}),
    dataDir,
    assistantSessionDataDir: assistantDataDir,
    allowedFilesystemRoots: [],
  };
  const disk = new GatewayPersistence(dataDir);
  const sessions = new SessionStore(disk.loadSessions(), (list) => disk.saveSessions(list));
  const approvals = new ApprovalStore(
    disk.loadApprovals(),
    disk.loadApprovalRules(),
    (id, requests) => disk.saveApprovalsBySession(id, requests),
  );
  const history = new SessionHistoryStore(
    {
      loadSessionHistorySnapshot: (id, limit, cursor) => disk.loadSessionHistorySnapshot(id, limit, cursor),
      flushSessionHistory: (id) => disk.flushSessionHistory(id),
      deleteSessionHistory: (id) => disk.deleteSessionHistory(id),
    },
    (id, entry) => disk.appendSessionHistory(id, entry),
  );
  const providers = new UnifiedProviderConfigService(disk);
  const provider = providers.create({ type: "antigravity", displayName: "AGY 日常助手", enabled: true });
  const children: ChildProcess[] = [];
  const runtime = new AntigravityRuntimeClient({
    spawn: (_command, args, options) => {
      const child = spawn(process.execPath, [fixture, ...args, "resume"], options);
      children.push(child);
      return child;
    },
  });

  const undoBeginCalls: string[] = [];
  const fakeTurnFileUndo = {
    beginRun: async (workspacePath: string) => {
      undoBeginCalls.push(workspacePath);
      return () => {};
    },
    observeOutput: () => {},
  };

  const manager = new CodexSessionManager(
    config,
    sessions,
    approvals,
    new InputRequestStore(),
    history,
    {
      onNotification() {},
      onServerRequest() {},
      listThreads: async () => assert.fail("Antigravity 日常助手不得回退 Codex"),
    } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      antigravityClient: runtime,
      providerResolver: new SessionProviderResolver(providers),
      contentStore: new AgentContentStore(path.join(dataDir, "agent-content")),
      turnFileUndo: fakeTurnFileUndo as never,
      capability: { supported: false, reason: "codex_not_installed" },
    },
  );

  t.after(async () => {
    const exits = children.map((c) => waitForExit(c));
    await runtime.shutdown();
    await Promise.all(exits);
    await Promise.all([manager.flushAgentPersistence(), disk.flushSessions(), disk.flushSessionHistory()]);
    await fs.rm(root, { recursive: true, force: true });
  });

  // 1. 创建 Antigravity 日常助手（Codex 未安装且 allowedFilesystemRoots 为空）
  let done = nextEvent(manager, "session-finished");
  const session = await manager.startSession({
    sessionType: "assistant",
    provider: "antigravity",
    providerConfigId: provider.id,
    workspacePath: "/host/secret-repo",
    prompt: "你好，帮我总结这段文案",
    runtimeConfig: {},
  });
  assert.equal(session.sessionType, "assistant");
  assert.equal(session.provider, "antigravity");
  assert.equal(session.workspacePath, "");
  assert.equal(undoBeginCalls.length, 0);

  const isolatedDir = path.join(assistantDataDir, session.id);
  const isolatedStat = await fs.stat(isolatedDir);
  assert.equal(isolatedStat.isDirectory(), true);

  await done;

  // 2. 多轮 continue 仍在隔离目录运行且不泄漏 workspacePath，不触发 turnFileUndo
  done = nextEvent(manager, "session-finished");
  await manager.continueSession({
    sessionId: session.id,
    prompt: "再精简成三句话",
  });
  await done;
  assert.equal(undoBeginCalls.length, 0);
  assert.equal(manager.getSessionById(session.id)?.workspacePath, "");

  // 3. 日常助手仍锁定 permissionMode/skillName/workspaceFileRefs
  await assert.rejects(
    () => manager.continueSession({
      sessionId: session.id,
      prompt: "改权限",
      runtimeConfig: { permissionMode: "full" },
    }),
    /assistant_permission_fixed/,
  );
  await assert.rejects(
    () => manager.updateSessionRuntimeConfig(session.id, { permissionMode: "full" }),
    (err: unknown) => err instanceof Error && "code" in err && (err as { code?: string }).code === "assistant_permission_fixed",
  );

  // 4. 支持 interrupt 中断（验证不会因为空 workspacePath 失败）
  await manager.continueSession({
    sessionId: session.id,
    prompt: "hang",
  });
  await manager.interruptSession(session.id);

  // 5. 删除日常助手同步清理隔离目录
  assert.equal(manager.deleteSession(session.id), true);
  await new Promise((resolve) => setTimeout(resolve, 40));
  await assert.rejects(() => fs.stat(isolatedDir));
});

test("日常助手审批保护策略：写文件与执行命令自动拒绝且不阻塞在 waiting-approval", () => {
  const assistantSession = {
    sessionType: "assistant" as const,
    approvalDelegationPolicy: undefined,
    permissionMode: "ask" as const,
  };

  const writeDecision = evaluateDelegatedApproval(assistantSession, {
    requestMethod: "antigravity/request_permission:edit",
    toolKind: "edit",
    summary: "Edit file app.ts",
  });
  assert.equal(writeDecision.action, "auto-reject");
  assert.match(writeDecision.reason ?? "", /日常助手仅支持纯对话与只读信息查询/);

  const execDecision = evaluateDelegatedApproval(assistantSession, {
    requestMethod: "antigravity/request_permission:execute",
    toolKind: "execute",
    summary: "Run shell command rm -rf /tmp/x",
    command: "rm -rf /tmp/x",
  });
  assert.equal(execDecision.action, "auto-reject");

  const readDecision = evaluateDelegatedApproval(assistantSession, {
    requestMethod: "antigravity/request_permission:read",
    toolKind: "read",
    summary: "Read safe note",
  });
  assert.equal(readDecision.action, "none");
});

test("Antigravity 日常助手启动触发额度受限时自动切号并保持隔离目录", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agy-assist-failover-"));
  const dataDir = path.join(root, "data");
  const assistantDataDir = path.join(root, "assistant-isolated");
  const config = {
    ...loadGatewayConfig({}),
    dataDir,
    assistantSessionDataDir: assistantDataDir,
    allowedFilesystemRoots: [],
  };
  const disk = new GatewayPersistence(dataDir);
  const sessions = new SessionStore(disk.loadSessions(), (list) => disk.saveSessions(list));
  const approvals = new ApprovalStore(disk.loadApprovals(), disk.loadApprovalRules(), () => {});
  const history = new SessionHistoryStore(
    {
      loadSessionHistorySnapshot: (id, limit, cursor) => disk.loadSessionHistorySnapshot(id, limit, cursor),
      flushSessionHistory: (id) => disk.flushSessionHistory(id),
      deleteSessionHistory: (id) => disk.deleteSessionHistory(id),
    },
    (id, entry) => disk.appendSessionHistory(id, entry),
  );
  const providers = new UnifiedProviderConfigService(disk);
  const provider = providers.create({ type: "antigravity", displayName: "AGY Failover", enabled: true });

  const coord = new AccountFailoverCoordinator();
  let activeAccount = "acc-1";
  coord.registerRuntime("antigravity", "antigravity", {
    getActiveAccountId: () => activeAccount,
    getCandidates: () => [
      { id: "acc-1", label: "主号", hasCredentials: true, loggedIn: true },
      { id: "acc-2", label: "备号", hasCredentials: true, loggedIn: true },
    ],
    switchToAccount: (nextId) => {
      activeAccount = nextId;
    },
  });

  const attemptedAccounts: string[] = [];
  const fakeAcpAdapter = {
    provider: "antigravity",
    protocol: "acp" as const,
    providerType: "antigravity" as const,
    displayName: "Antigravity CLI",
    modelProvider: "Antigravity",
    defaultCommand: "agy",
    defaultArgs: [],
    requiresProviderConfigBinding: true,
    supportsExternalSessionImport: true,
    assertTurnConfig() {},
    resolveModelLabel: (m?: string) => m,
    restore() {},
    deleteSession() {},
    resolvePermission: () => false,
    async interrupt() {},
    async continue() { return undefined; },
    async steer() { return { session: undefined, turnId: "" }; },
    async start(session: import("./session.js").RemoteSession) {
      attemptedAccounts.push(session.antigravityAccountId ?? "default");
      assert.equal(session.sessionType, "assistant");
      assert.equal(session.workspacePath, "");
      if (session.antigravityAccountId === "acc-1") {
        throw new Error("RESOURCE_EXHAUSTED: Quota exceeded. Retry in 10m.");
      }
      return { ...session, status: "running" as const };
    },
  };

  const manager = new CodexSessionManager(
    config,
    sessions,
    approvals,
    new InputRequestStore(),
    history,
    { onNotification() {}, onServerRequest() {} } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      providerResolver: new SessionProviderResolver(providers),
      runtimeAdapters: [fakeAcpAdapter],
      accountFailover: {
        coordinator: coord,
        resolveActiveAntigravityAccountId: () => activeAccount,
      },
      capability: { supported: false, reason: "codex_not_installed" },
    },
  );

  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const started = await manager.startSession({
    sessionType: "assistant",
    provider: "antigravity",
    providerConfigId: provider.id,
    prompt: "测试切号",
  });
  assert.deepEqual(attemptedAccounts, ["acc-1", "acc-2"]);
  assert.equal(started.antigravityAccountId, "acc-2");
  assert.equal(started.sessionType, "assistant");
  assert.equal(started.workspacePath, "");
  assert.equal((await fs.stat(path.join(assistantDataDir, started.id))).isDirectory(), true);
});

test("claude-code / pi-agent / deepseek-harness 日常助手使用固定隔离目录且注入纯对话指令", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-hosted-assist-"));
  const dataDir = path.join(root, "data");
  const assistantDataDir = path.join(root, "assistant-isolated");
  const config = {
    ...loadGatewayConfig({}),
    dataDir,
    assistantSessionDataDir: assistantDataDir,
    allowedFilesystemRoots: [],
  };
  const disk = new GatewayPersistence(dataDir);
  const sessions = new SessionStore(disk.loadSessions(), (list) => disk.saveSessions(list));
  const approvals = new ApprovalStore(disk.loadApprovals(), disk.loadApprovalRules(), () => {});
  const history = new SessionHistoryStore(
    {
      loadSessionHistorySnapshot: (id, limit, cursor) => disk.loadSessionHistorySnapshot(id, limit, cursor),
      flushSessionHistory: (id) => disk.flushSessionHistory(id),
      deleteSessionHistory: (id) => disk.deleteSessionHistory(id),
    },
    (id, entry) => disk.appendSessionHistory(id, entry),
  );
  const providers = new UnifiedProviderConfigService(disk);
  const claudeProvider = providers.create({ type: "claude-code", displayName: "Claude", enabled: true });
  const piProvider = providers.create({
    type: "pi-agent",
    displayName: "PI",
    enabled: true,
    modelProvider: "openai",
    models: ["gpt-4o-mini"],
    defaultModel: "gpt-4o-mini",
  });
  const dshProvider = providers.create({
    type: "deepseek-harness",
    displayName: "DSH",
    enabled: true,
    models: ["deepseek-chat"],
    defaultModel: "deepseek-chat",
  });

  const capturedStarts: Array<{ runtime: string; cwd: string; prompt: string }> = [];
  const manager = new CodexSessionManager(
    config,
    sessions,
    approvals,
    new InputRequestStore(),
    history,
    { onNotification() {}, onServerRequest() {} } as never,
    {
      onEvent: () => () => {},
      startTurn: async (input: { sessionId: string; workspacePath: string; prompt: string }) => {
        capturedStarts.push({ runtime: "claude-code", cwd: input.workspacePath, prompt: input.prompt });
        return { providerSessionId: "cl-1", activeTurnId: "cl-t1" };
      },
    } as never,
    {
      onEvent: () => () => {},
      startTurn: async (input: { sessionId: string; workspacePath: string; prompt: string }) => {
        capturedStarts.push({ runtime: "pi-agent", cwd: input.workspacePath, prompt: input.prompt });
        return { providerSessionId: "pi-1", activeTurnId: "pi-t1" };
      },
      canResume: async () => true,
    } as never,
    {
      onEvent: () => () => {},
      startTurn: async (input: { sessionId: string; workspacePath: string; prompt: string }) => {
        capturedStarts.push({ runtime: "deepseek-harness", cwd: input.workspacePath, prompt: input.prompt });
        return { providerSessionId: "dsh-1", activeTurnId: "dsh-t1" };
      },
    } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      providerResolver: new SessionProviderResolver(providers),
      capability: { supported: false, reason: "codex_not_installed" },
    },
  );

  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const claudeSess = await manager.startSession({
    sessionType: "assistant",
    provider: "claude-code",
    providerConfigId: claudeProvider.id,
    workspacePath: "/host/forbidden",
    prompt: "你好 Claude",
    runtimeConfig: { model: "claude-sonnet-4-5" },
  });
  const piSess = await manager.startSession({
    sessionType: "assistant",
    provider: "pi-agent",
    providerConfigId: piProvider.id,
    prompt: "你好 PI",
  });
  const dshSess = await manager.startSession({
    sessionType: "assistant",
    provider: "deepseek-harness",
    providerConfigId: dshProvider.id,
    prompt: "你好 DeepSeek",
  });

  for (const s of [claudeSess, piSess, dshSess]) {
    assert.equal(s.sessionType, "assistant");
    assert.equal(s.workspacePath, "");
    assert.equal((await fs.stat(path.join(assistantDataDir, s.id))).isDirectory(), true);
  }
  assert.equal(capturedStarts.length, 3);
  for (const call of capturedStarts) {
    assert.ok(call.cwd.startsWith(assistantDataDir));
    assert.ok(call.prompt.includes(ASSISTANT_GENERIC_HIDDEN_INSTRUCTIONS));
  }
});
