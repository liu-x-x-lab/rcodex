import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { test } from "node:test";
import WebSocket, { WebSocketServer } from "ws";
import {
  CodexAppServerClient,
  codexPermissionSettingsForMode,
  type CodexPluginLocator,
} from "./codex-app-server-client.js";
import type { GatewayConfig } from "./config.js";

function createConfig(port: number): GatewayConfig {
  return {
    host: "127.0.0.1",
    port: 8787,
    gatewayName: "test-gateway",
    gatewayVersion: "0.0.0",
    dataDir: "/tmp/rcodex-gateway-test",
    assistantSessionDataDir: "/tmp/rcodex-assistant-test",
    updateManifestFilePath: "/tmp/rcodex-version.json",
    appReleaseDirectory: "/tmp/rcodex-releases",
    allowedFilesystemRoots: ["/tmp"],
    codexCommand: "codex",
    codexDefaultArgs: [],
    codexAvailableModels: [],
    codexConfigPath: "/tmp/codex-config.toml",
    codexAppServerPort: port,
    codexAppServerStartupTimeoutMs: 1_000,
    enableClaudeCode: false,
    claudeCommand: "claude",
    claudeHomePath: "/tmp/claude",
    claudeDefaultModel: "",
    claudeAvailableModels: [],
    claudePermissionMode: "default",
    claudeAutoApprove: false,
    authUsername: "admin",
    authPassword: "password",
    authToken: "token",
    updateManifestUrl: "http://127.0.0.1/version.json",
  };
}

test("停止自有实例必须确认进程退出，超时仍保留进程归属", async () => {
  const child = Object.assign(new EventEmitter(), {
    killed: false, exitCode: null, signalCode: null,
    kill() { this.killed = true; return true; },
  });
  const client = new CodexAppServerClient(createConfig(1), {}, { isolated: true, stopTimeoutMs: 5 });
  const state = client as unknown as { process?: ChildProcess };
  state.process = child as unknown as ChildProcess;
  await assert.rejects(client.stop(), /codex_provider_process_stop_timeout/);
  assert.equal(state.process, child);
  const stopping = client.stop();
  setTimeout(() => child.emit("exit", 0), 1);
  await stopping;
  assert.equal(state.process, undefined);
});

test("会话权限三档映射为 Codex 审批人与沙箱参数", () => {
  assert.deepEqual(codexPermissionSettingsForMode("ask", "/data/project"), {
    approvalPolicy: "on-request",
    approvalsReviewer: "user",
    sandbox: "workspace-write",
    sandboxPolicy: {
      type: "workspaceWrite",
      writableRoots: ["/data/project"],
      networkAccess: false,
      excludeTmpdirEnvVar: false,
      excludeSlashTmp: false,
    },
  });
  assert.deepEqual(codexPermissionSettingsForMode("auto", "/data/project"), {
    approvalPolicy: "on-request",
    approvalsReviewer: "auto_review",
    sandbox: "workspace-write",
    sandboxPolicy: {
      type: "workspaceWrite",
      writableRoots: ["/data/project"],
      networkAccess: false,
      excludeTmpdirEnvVar: false,
      excludeSlashTmp: false,
    },
  });
  assert.deepEqual(codexPermissionSettingsForMode("full", "/data/project"), {
    approvalPolicy: "never",
    approvalsReviewer: "user",
    sandbox: "danger-full-access",
    sandboxPolicy: { type: "dangerFullAccess" },
  });
});

test("Codex 权限参数贯通线程生命周期和 turn/start", async () => {
  const client = new CodexAppServerClient(createConfig(1));
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  (client as unknown as {
    request: <T>(method: string, params: Record<string, unknown>) => Promise<T>;
  }).request = async <T>(method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    if (method.startsWith("thread/")) {
      return { thread: { id: "thread-permission" } } as T;
    }
    return { turn: { id: "turn-permission" } } as T;
  };
  const permission = codexPermissionSettingsForMode("auto", "/data/project");

  await client.startThread({
    cwd: "/data/project",
    approvalPolicy: permission.approvalPolicy,
    approvalsReviewer: permission.approvalsReviewer,
    sandbox: permission.sandbox,
  });
  await client.resumeThread("thread-permission", {
    cwd: "/data/project",
    approvalPolicy: permission.approvalPolicy,
    approvalsReviewer: permission.approvalsReviewer,
    sandbox: permission.sandbox,
  });
  await client.forkThread("thread-permission", {
    cwd: "/data/project",
    approvalPolicy: permission.approvalPolicy,
    approvalsReviewer: permission.approvalsReviewer,
    sandbox: permission.sandbox,
  });
  await client.startTurn({
    threadId: "thread-permission",
    prompt: "继续",
    cwd: "/data/project",
    approvalPolicy: permission.approvalPolicy,
    approvalsReviewer: permission.approvalsReviewer,
    sandboxPolicy: permission.sandboxPolicy,
  });

  assert.deepEqual(
    calls.map(({ method, params }) => ({
      method,
      approvalPolicy: params.approvalPolicy,
      approvalsReviewer: params.approvalsReviewer,
      sandbox: params.sandbox,
      sandboxPolicy: params.sandboxPolicy,
    })),
    [
      {
        method: "thread/start",
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        sandbox: "workspace-write",
        sandboxPolicy: undefined,
      },
      {
        method: "thread/resume",
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        sandbox: "workspace-write",
        sandboxPolicy: undefined,
      },
      {
        method: "thread/fork",
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        sandbox: "workspace-write",
        sandboxPolicy: undefined,
      },
      {
        method: "turn/start",
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        sandbox: undefined,
        sandboxPolicy: permission.sandboxPolicy,
      },
    ],
  );
});

test("命名权限与配置贯通线程生命周期且不混用旧沙箱", async () => {
  const client = new CodexAppServerClient(createConfig(1));
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  (client as unknown as {
    request: <T>(method: string, params: Record<string, unknown>) => Promise<T>;
  }).request = async <T>(method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    return method.startsWith("thread/")
      ? { thread: { id: "assistant-thread" } } as T
      : { turn: { id: "assistant-turn" } } as T;
  };
  const options = {
    cwd: "/tmp/assistant/session-a",
    permissions: "rcodex-assistant-web",
    environments: [] as [],
    runtimeWorkspaceRoots: ["/tmp/assistant/session-a"],
    baseInstructions: "纯对话助手",
    developerInstructions: "只使用网页搜索",
    config: { web_search: "live" },
  };

  await client.startThread(options);
  await client.resumeThread("assistant-thread", options);
  await client.forkThread("assistant-thread", options);
  await client.startTurn({
    threadId: "assistant-thread",
    prompt: "继续",
    cwd: options.cwd,
    permissions: options.permissions,
    environments: [],
    runtimeWorkspaceRoots: options.runtimeWorkspaceRoots,
    sandboxPolicy: { type: "dangerFullAccess" },
  });

  for (const call of calls) {
    assert.equal(call.params.permissions, "rcodex-assistant-web");
    assert.deepEqual(call.params.runtimeWorkspaceRoots, options.runtimeWorkspaceRoots);
    assert.equal("sandbox" in call.params, false);
    assert.equal("sandboxPolicy" in call.params, false);
  }
  assert.deepEqual(calls[0]?.params.config, { web_search: "live" });
  assert.equal(calls[0]?.params.developerInstructions, "只使用网页搜索");
  assert.deepEqual(calls[0]?.params.environments, []);
  assert.equal("environments" in (calls[1]?.params ?? {}), false);
  assert.equal("environments" in (calls[2]?.params ?? {}), false);
  assert.deepEqual(calls[3]?.params.environments, []);
});

test("request 会在 socket 不可用时自动重连 app-server", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const receivedRequests: Array<{
    id: string;
    method: string;
    params?: Record<string, unknown>;
  }> = [];
  server.on("connection", (socket) => {
    socket.on("message", (buffer) => {
      const message = JSON.parse(buffer.toString()) as {
        id: string;
        method: string;
        params?: Record<string, unknown>;
      };
      receivedRequests.push(message);
      socket.send(
        JSON.stringify({
          jsonrpc: "2.0",
          id: message.id,
          result:
            message.method === "gateway/ping"
              ? { ok: true }
              : {},
        }),
      );
    });
  });

  const client = new CodexAppServerClient(createConfig(address.port));
  (client as unknown as { ensureServerProcess: () => Promise<void> }).ensureServerProcess =
    async () => {};

  try {
    const response = await client.request<{ ok: boolean }>("gateway/ping", {});
    assert.deepEqual(response, { ok: true });
    assert.deepEqual(
      receivedRequests.map((item) => item.method),
      ["initialize", "gateway/ping"],
    );
    assert.deepEqual(receivedRequests[0]?.params, {
      clientInfo: {
        name: "remote-vibecoding-gateway",
        version: "0.1.0",
      },
      capabilities: {
        experimentalApi: true,
      },
    });
  } finally {
    (client as unknown as { socket?: WebSocket }).socket?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("扩展方法使用 Codex app-server 稳定协议参数", async () => {
  const client = new CodexAppServerClient(createConfig(1));
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  (client as unknown as {
    request: <T>(method: string, params: Record<string, unknown>) => Promise<T>;
  }).request = async <T>(method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    if (method === "skills/list") {
      return { data: [] } as T;
    }
    if (method === "plugin/list") {
      return { marketplaces: [] } as T;
    }
    if (method === "plugin/read") {
      return { plugin: null } as T;
    }
    if (method === "mcpServerStatus/list") {
      return { data: [], nextCursor: null } as T;
    }
    if (method === "app/list") {
      return { data: [], nextCursor: null } as T;
    }
    if (method === "app/installed") {
      return { apps: [] } as T;
    }
    if (method === "hooks/list") {
      return { data: [] } as T;
    }
    if (method === "mcpServer/oauth/login") {
      return { authorizationUrl: "https://example.com/oauth" } as T;
    }
    if (method === "plugin/install") {
      return { authPolicy: "ON_USE", appsNeedingAuth: [] } as T;
    }
    return {} as T;
  };

  const locator: CodexPluginLocator = {
    pluginName: "example-plugin",
    remoteMarketplaceName: "official",
  };
  await client.listSkills("/data/project");
  await client.writeSkillConfig(
    "/home/test/.codex/skills/example/SKILL.md",
    false,
  );
  await client.listPlugins(["/data/project"]);
  await client.readPlugin(locator);
  await client.installPlugin(locator);
  await client.uninstallPlugin("installed-plugin-id");
  await client.listMcpServerStatuses();
  await client.listApps();
  await client.listInstalledApps();
  await client.listHooks("/data/project");
  await client.refreshMcpServers();
  await client.readAccount();
  await client.readAccount({ refreshToken: true, providerConfigId: "official", codexAccountId: "slot-1" });
  await client.readAccountRateLimits();
  await client.readAccountUsage();
  assert.equal(
    await client.startMcpOauth("example-mcp"),
    "https://example.com/oauth",
  );
  await client.setThreadMemoryMode("thread-memory", "disabled");
  await client.resetMemory();
  await client.readConfig();
  await client.writeConfigValues([
    { keyPath: "features.memories", value: true },
  ]);

  assert.deepEqual(calls, [
    {
      method: "skills/list",
      params: { cwds: ["/data/project"], forceReload: false },
    },
    {
      method: "skills/config/write",
      params: {
        path: "/home/test/.codex/skills/example/SKILL.md",
        enabled: false,
      },
    },
    {
      method: "plugin/list",
      params: { cwds: ["/data/project"], forceRefetch: false },
    },
    {
      method: "plugin/read",
      params: locator,
    },
    {
      method: "plugin/install",
      params: locator,
    },
    {
      method: "plugin/uninstall",
      params: { pluginId: "installed-plugin-id" },
    },
    {
      method: "mcpServerStatus/list",
      params: { cursor: null, detail: "toolsAndAuthOnly", limit: 200 },
    },
    {
      method: "app/list",
      params: { cursor: null, forceRefetch: false, limit: 200 },
    },
    {
      method: "app/installed",
      params: { forceRefresh: false },
    },
    {
      method: "hooks/list",
      params: { cwds: ["/data/project"] },
    },
    {
      method: "mcpServer/refresh",
      params: {},
    },
    {
      method: "account/read",
      params: { refreshToken: false },
    },
    {
      method: "account/read",
      params: { refreshToken: true, providerConfigId: "official", codexAccountId: "slot-1" },
    },
    {
      method: "account/rateLimits/read",
      params: {},
    },
    {
      method: "account/usage/read",
      params: {},
    },
    {
      method: "mcpServer/oauth/login",
      params: { name: "example-mcp", timeoutSecs: 600 },
    },
    {
      method: "thread/memoryMode/set",
      params: { threadId: "thread-memory", mode: "disabled" },
    },
    {
      method: "memory/reset",
      params: {},
    },
    {
      method: "config/read",
      params: { includeLayers: false },
    },
    {
      method: "config/batchWrite",
      params: {
        edits: [
          {
            keyPath: "features.memories",
            value: true,
            mergeStrategy: "replace",
          },
        ],
        reloadUserConfig: true,
      },
    },
  ]);
});

test("分支传指定已结束轮次且始终排除全量历史，最新轮次读取不加载正文", async () => {
  const client = new CodexAppServerClient(createConfig(1));
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  client.request = async <T>(method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    return (method === "thread/turns/list"
      ? { data: [{ id: "active", status: "inProgress" }, { id: "done", status: "completed" }] }
      : { thread: { id: "forked" } }) as T;
  };
  await client.forkThread("source", { lastTurnId: "done" });
  assert.equal(calls[0]?.params.lastTurnId, "done");
  assert.equal(calls[0]?.params.excludeTurns, true);
  assert.equal(await client.readLatestCompletedTurnId("source"), "done");
  assert.deepEqual(calls[1]?.params, { threadId: "source", limit: 2, sortDirection: "desc", itemsView: "notLoaded" });
});

test("会话 Fast 业务值在 App Server 生命周期中映射为 priority", async () => {
  const client = new CodexAppServerClient(createConfig(1));
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  (client as unknown as {
    request: <T>(method: string, params: Record<string, unknown>) => Promise<T>;
  }).request = async <T>(method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    if (method === "thread/start") {
      return { thread: { id: "thread-started" } } as T;
    }
    if (method === "thread/resume") {
      return { thread: { id: "thread-resumed" } } as T;
    }
    if (method === "thread/fork") {
      return { thread: { id: "thread-forked" } } as T;
    }
    if (method === "turn/start") {
      return { turn: { id: "turn-started" } } as T;
    }
    return {} as T;
  };

  await client.startThread({
    cwd: "/data/project",
    approvalPolicy: "untrusted",
    model: "gpt-5.6-sol",
    serviceTier: "fast",
  });
  await client.resumeThread("thread-started", {
    cwd: "/data/project",
    model: "gpt-5.6-sol",
    serviceTier: "fast",
  });
  await client.forkThread("thread-started", {
    cwd: "/data/project",
    model: "gpt-5.6-sol",
    serviceTier: "fast",
  });
  await client.startTurn({
    threadId: "thread-started",
    prompt: "继续",
    model: "gpt-5.6-sol",
    serviceTier: "fast",
  });
  await client.updateThreadSettings("thread-started", {
    model: "gpt-5.6-sol",
    reasoningEffort: "high",
    serviceTier: "fast",
  });
  await client.updateThreadSettings("thread-started", {
    serviceTier: null,
  });

  assert.deepEqual(
    calls.map(({ method, params }) => ({
      method,
      serviceTier: params.serviceTier,
    })),
    [
      { method: "thread/start", serviceTier: "priority" },
      { method: "thread/resume", serviceTier: "priority" },
      { method: "thread/fork", serviceTier: "priority" },
      { method: "turn/start", serviceTier: "priority" },
      { method: "thread/settings/update", serviceTier: "priority" },
      { method: "thread/settings/update", serviceTier: null },
    ],
  );
});


test("线程发现默认翻页超过 200，去重并遵守显式数量", async () => {
  const client = new CodexAppServerClient(createConfig(1));
  const calls: Record<string, unknown>[] = [];
  client.request = async (_method, params) => {
    calls.push(params!);
    const start = params?.cursor ? 199 : 0;
    return { data: Array.from({ length: 200 }, (_, i) => ({ id: `thread-${start + i}` })),
      nextCursor: start === 0 ? "next" : null } as never;
  };
  const threads = await client.listThreads();
  assert.equal(threads.length, 399);
  assert.equal(threads.at(-1)?.id, "thread-398");
  assert.deepEqual(calls.map(x => x.limit), [200, 200]);
  calls.length = 0;
  assert.equal((await client.listThreads(210)).length, 210);
  assert.deepEqual(calls.map(x => x.limit), [200, 10]);
});

test("线程发现重复游标明确失败，不无限请求", async () => {
  const client = new CodexAppServerClient(createConfig(1));
  let calls = 0;
  client.request = async () => { calls++; return { data: [{ id: "a" }], nextCursor: "same" } as never; };
  await assert.rejects(client.listThreads(), /codex_thread_list_cursor_repeated/);
  assert.equal(calls, 2);
});

test("stop(forceKillOnTimeout) 在 SIGTERM 超时后升级 SIGKILL 并清理进程归属", async () => {
  const signals: Array<NodeJS.Signals | number | undefined> = [];
  const child = Object.assign(new EventEmitter(), {
    pid: undefined,
    killed: false,
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    kill(signal?: NodeJS.Signals | number) {
      signals.push(signal);
      this.killed = true;
      if (signal === "SIGKILL") {
        setTimeout(() => {
          this.exitCode = 137;
          this.signalCode = "SIGKILL";
          this.emit("exit", 137);
        }, 2);
      }
      return true;
    },
  });
  const client = new CodexAppServerClient(createConfig(1), {}, { isolated: true, stopTimeoutMs: 10 });
  const state = client as unknown as { process?: ChildProcess };
  state.process = child as unknown as ChildProcess;

  await client.stop({ forceKillOnTimeout: true, forceKillGraceMs: 200 });
  assert.deepEqual(signals, ["SIGTERM", "SIGKILL"]);
  assert.equal(state.process, undefined);
});

test("普通 stop 超时进行中若收到 forceKillOnTimeout，会等待后继续强杀退出", async () => {
  const signals: Array<NodeJS.Signals | number | undefined> = [];
  const child = Object.assign(new EventEmitter(), {
    pid: undefined,
    killed: false,
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    kill(signal?: NodeJS.Signals | number) {
      signals.push(signal);
      this.killed = true;
      if (signal === "SIGKILL") {
        setTimeout(() => {
          this.exitCode = 137;
          this.signalCode = "SIGKILL";
          this.emit("exit", 137);
        }, 2);
      }
      return true;
    },
  });
  const client = new CodexAppServerClient(createConfig(1), {}, { isolated: true, stopTimeoutMs: 15 });
  const state = client as unknown as { process?: ChildProcess };
  state.process = child as unknown as ChildProcess;

  const softStop = client.stop().catch(() => undefined);
  const hardStop = client.stop({ forceKillOnTimeout: true, forceKillGraceMs: 200 });
  await Promise.all([softStop, hardStop]);
  assert.equal(signals.includes("SIGTERM"), true);
  assert.equal(signals.includes("SIGKILL"), true);
  assert.equal(state.process, undefined);
});
