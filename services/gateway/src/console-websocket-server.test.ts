import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import WebSocket from "ws";
import { loadGatewayConfig } from "./config.js";
import { attachConsoleWebSocketServer, type ConsoleSocketMessage } from "./console-websocket-server.js";
import type { ServerMessage } from "./protocol.js";
import { buildSessionListPage } from "./session-list-query.js";
import type { RemoteSession } from "./session.js";
import { webSocketClientRegistry } from "./websocket-client-registry.js";

const emptySessionManager = {
  onSessionEvent: () => () => undefined,
  getSessionById: () => undefined,
};

function makeSession(id: string, overrides: Partial<RemoteSession> = {}): RemoteSession {
  return {
    id,
    sessionType: "development",
    status: "running",
    title: id,
    workspacePath: "/workspace",
    command: "codex",
    args: [],
    prompt: "会话测试",
    createdAt: "2026-07-08T00:00:00.000Z",
    lastUpdatedAt: "2026-07-08T00:00:00.000Z",
    ...overrides,
  };
}

function waitForMessages(
  socket: WebSocket,
  count: number,
): Promise<ConsoleSocketMessage[]> {
  const messages: ConsoleSocketMessage[] = [];
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`只收到 ${messages.length} 条消息`));
    }, 1_000);
    socket.on("message", (data) => {
      messages.push(JSON.parse(data.toString("utf-8")) as ConsoleSocketMessage);
      if (messages.length >= count) {
        clearTimeout(timer);
        resolve(messages);
      }
    });
  });
}

function waitForMessageType(
  socket: WebSocket,
  type: ConsoleSocketMessage["type"],
): Promise<ConsoleSocketMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`未收到 ${type}`)), 1_000);
    const listener = (data: WebSocket.RawData) => {
      const message = JSON.parse(data.toString()) as ConsoleSocketMessage;
      if (message.type !== type) {
        return;
      }
      clearTimeout(timer);
      socket.off("message", listener);
      resolve(message);
    };
    socket.on("message", listener);
  });
}

test("Console WebSocket 初始快照保留用户会话和归档，不携带内部会话", async () => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  const active = makeSession("session-a");
  const archived = makeSession("archived", { hiddenAt: "2026-07-08T00:00:00.000Z" });
  const internal = makeSession("internal", { internalOrigin: "botgroup" });
  const websocketServer = attachConsoleWebSocketServer(
    server,
    config,
    emptySessionManager,
    async () => ({
      generatedAt: "2026-07-08T00:00:00.000Z",
      summary: { ok: true },
      serverHealth: { status: "ok" },
      activityFeed: { items: [] },
      sessions: [active, archived, internal],
    }),
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const socket = new WebSocket(
    `ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}`,
  );
  const messages = await waitForMessages(socket, 2);

  assert.deepEqual(messages.map((message) => message.type), [
    "console-ready",
    "console-snapshot",
  ]);
  assert.deepEqual(messages[1]?.payload.summary, { ok: true });
  assert.deepEqual(messages[1]?.payload.sessions, [active, archived]);
  assert.equal("activityFeed" in (messages[1]?.payload ?? {}), false);
  assert.equal(typeof messages[0]?.payload.connectionId, "string");
  assert.equal(webSocketClientRegistry.snapshot().byType.console, 1);

  socket.close();
  await new Promise<void>((resolve) => socket.once("close", resolve));
  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});

test("分页 Console 初始快照省略全量会话", async () => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  let includeSessions: boolean | undefined;
  let compact: boolean | undefined;
  const websocketServer = attachConsoleWebSocketServer(
    server,
    config,
    emptySessionManager,
    async (request) => {
      includeSessions = request.includeSessions;
      compact = request.compact;
      return {
        generatedAt: "2026-08-26T00:00:00.000Z",
        summary: { ok: true },
        serverHealth: { status: "ok" },
        ...(request.includeSessions
          ? { sessions: [makeSession("session-a")] }
          : {}),
      };
    },
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const socket = new WebSocket(
    `ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}&sessionListMode=paginated&view=console`,
  );
  const messages = await waitForMessages(socket, 2);

  assert.equal(includeSessions, false);
  assert.equal(compact, true);
  assert.equal(messages[1]?.type, "console-snapshot");
  assert.equal("sessions" in (messages[1]?.payload ?? {}), false);

  socket.close();
  await new Promise<void>((resolve) => socket.once("close", resolve));
  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});

test("Console WebSocket 合并普通会话增量，不让内部会话占用推送配额", async () => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  let listener: ((message: ServerMessage) => void) | undefined;
  let snapshotBuilds = 0;
  const active = makeSession("session-a", { sessionType: "assistant" });
  const archived = makeSession("archived", { hiddenAt: "2026-07-08T00:00:00.000Z" });
  const internal = [
    ...Array.from({ length: 101 }, (_, index) => makeSession(`group-${index}`, { internalOrigin: "botgroup" })),
    makeSession("taskbot", { internalOrigin: "taskbot" }),
    makeSession("legacy-schedule", { scheduleRunId: "run-before-internal-origin" }),
    makeSession("legacy-hidden", { title: "[群聊] 内部会话", hiddenAt: archived.hiddenAt }),
  ];
  const byId = new Map([active, archived, ...internal].map((session) => [session.id, session]));
  const manager = {
    onSessionEvent: (nextListener: (message: ServerMessage) => void) => {
      listener = nextListener;
      return () => undefined;
    },
    getSessionById: (sessionId: string) => byId.get(sessionId),
  };
  const websocketServer = attachConsoleWebSocketServer(
    server,
    config,
    manager,
    async () => {
      snapshotBuilds += 1;
      return {
        generatedAt: "2026-07-08T00:00:00.000Z",
        summary: { builds: snapshotBuilds },
        serverHealth: { status: "ok" },
        activityFeed: { items: [] },
        sessions: [],
      };
    },
    {
      debounceMs: 120,
    },
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const socket = new WebSocket(
    `ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}`,
  );
  const messages = waitForMessages(socket, 3);
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });

  const event: ServerMessage = {
    type: "session-status",
    sessionId: "session-a",
    timestamp: "2026-07-08T00:00:01.000Z",
    payload: {
      sessionId: "session-a",
      status: "running",
    },
  };
  for (const session of [...internal, archived]) {
    listener?.({ ...event, sessionId: session.id, payload: { ...event.payload, sessionId: session.id } });
  }
  listener?.(event);
  listener?.({
    ...event,
    timestamp: "2026-07-08T00:00:02.000Z",
  });

  const received = await messages;
  assert.deepEqual(received.map((message) => message.type), [
    "console-ready",
    "console-snapshot",
    "console-sessions-update",
  ]);
  assert.equal(snapshotBuilds, 1);
  const update = received[2];
  assert.equal(update?.type, "console-sessions-update");
  if (update?.type === "console-sessions-update") {
    assert.equal(update.payload.revision, 1);
    assert.equal(update.payload.requiresReconcile, false);
    assert.deepEqual(update.payload.sessions, [
      { ...archived, visibleInSessionList: false },
      { ...active, visibleInSessionList: true },
    ]);
    const activePage = buildSessionListPage([...byId.values()], { limit: 50, visibility: "active" });
    assert.deepEqual(
      update.payload.sessions.filter((session) => session.visibleInSessionList).map((session) => session.id),
      activePage.items.map((session) => session.id),
    );
    assert.deepEqual(update.payload.events.map((notice) => [notice.sessionId, notice.visibleInSessionList]), [
      [archived.id, false],
      [active.id, true],
    ]);
    assert.equal(update.payload.events[0]?.type, "session-status");
    assert.equal("payload" in (update.payload.events[0] ?? {}), false);
  }

  socket.close();
  await new Promise<void>((resolve) => socket.once("close", resolve));
  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});

test("Console WebSocket 增量不会携带命令输出正文", async () => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  let listener: ((message: ServerMessage) => void) | undefined;
  const manager = {
    onSessionEvent: (nextListener: (message: ServerMessage) => void) => {
      listener = nextListener;
      return () => undefined;
    },
    getSessionById: (id: string) => makeSession(id),
  };
  const websocketServer = attachConsoleWebSocketServer(
    server,
    config,
    manager,
    async () => ({
      generatedAt: "2026-07-14T00:00:00.000Z",
      summary: {},
      serverHealth: {},
      activityFeed: { items: [{ detail: "旧活动数据" }] },
      sessions: [],
    }),
    {
      debounceMs: 100,
    },
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const socket = new WebSocket(`ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}`);
  const messages = waitForMessages(socket, 3);
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });

  listener?.({
    type: "session-output",
    sessionId: "session-a",
    timestamp: "2026-07-14T00:00:01.000Z",
    payload: {
      sessionId: "session-a",
      stream: "stdout",
      chunk: "SENSITIVE_OUTPUT_".repeat(2_000),
    },
  });

  const received = await messages;
  const serialized = JSON.stringify(received[2]);
  assert.equal(received[2]?.type, "console-sessions-update");
  assert.doesNotMatch(serialized, /SENSITIVE_OUTPUT/);
  assert.ok(Buffer.byteLength(serialized) < 2_000);

  socket.close();
  await new Promise<void>((resolve) => socket.once("close", resolve));
  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});

test("Console WebSocket 客户端变化只推送轻量客户端统计", async () => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  let snapshotBuilds = 0;
  const websocketServer = attachConsoleWebSocketServer(
    server,
    config,
    emptySessionManager,
    async () => {
      snapshotBuilds += 1;
      return {
        generatedAt: "2026-07-14T00:00:00.000Z",
        summary: {},
        serverHealth: {},
        sessions: [],
      };
    },
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const socketA = new WebSocket(`ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}&clientType=console&clientInstanceId=a`);
  await waitForMessages(socketA, 2);

  const clientUpdate = waitForMessageType(socketA, "console-clients-update");
  const socketB = new WebSocket(`ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}&clientType=console&clientInstanceId=b`);
  await waitForMessages(socketB, 2);
  const message = await clientUpdate;

  assert.equal(message.type, "console-clients-update");
  if (message.type === "console-clients-update") {
    assert.equal(message.payload.totalConnections, 2);
    assert.equal(message.payload.consoleConnections, 2);
  }
  assert.ok(Buffer.byteLength(JSON.stringify(message)) < 1_000);
  assert.equal(snapshotBuilds, 2);

  socketB.close();
  socketA.close();
  await Promise.all([
    new Promise<void>((resolve) => socketA.once("close", resolve)),
    new Promise<void>((resolve) => socketB.once("close", resolve)),
  ]);
  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});


test("Console WebSocket 广播 botgroup-update 与 taskbot-update 轻量通知", async () => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  let groupListener: ((notice: { groupId: string; latestSeq: number; updatedAt: string; reason: string }) => void) | undefined;
  let botListener: ((notice: { botId: string; updatedAt: string; reason: string }) => void) | undefined;
  const websocketServer = attachConsoleWebSocketServer(
    server,
    config,
    emptySessionManager,
    async () => ({
      generatedAt: "2026-12-05T14:00:00.000Z",
      summary: {},
      serverHealth: {},
      sessions: [],
    }),
    {
      botGroupService: {
        onGroupUpdate: (next) => {
          groupListener = next;
          return () => undefined;
        },
      },
      taskBotService: {
        onBotUpdate: (next) => {
          botListener = next;
          return () => undefined;
        },
      },
    },
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const socket = new WebSocket(`ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}`);
  const messages = waitForMessages(socket, 4);
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  await new Promise((resolve) => setTimeout(resolve, 20));

  groupListener?.({
    groupId: "group-9",
    latestSeq: 42,
    updatedAt: "2026-12-05T14:00:02.000Z",
    reason: "live",
  });
  botListener?.({
    botId: "bot-9",
    updatedAt: "2026-12-05T14:00:03.000Z",
    reason: "task",
  });

  const received = await messages;
  assert.deepEqual(
    received.map((m) => m.type),
    ["console-ready", "console-snapshot", "botgroup-update", "taskbot-update"],
  );
  assert.deepEqual(received[2]?.payload, {
    groupId: "group-9",
    latestSeq: 42,
    updatedAt: "2026-12-05T14:00:02.000Z",
    reason: "live",
  });
  assert.deepEqual(received[3]?.payload, {
    botId: "bot-9",
    updatedAt: "2026-12-05T14:00:03.000Z",
    reason: "task",
  });

  socket.close();
  await new Promise<void>((resolve) => socket.once("close", resolve));
  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});

test("本机 CLI 用量只发给已订阅的 Console，取消后仍接收托管会话", async () => {
  const config = loadGatewayConfig({});
  const server = http.createServer();
  let emit!: (event: import("./user-plugins/telemetry-service.js").SessionUsageUpdatedPayload) => void;
  const ws = attachConsoleWebSocketServer(server, config, {
    ...emptySessionManager,
    getSessionById: id => id === "g" ? makeSession(id, { internalOrigin: "botgroup" }) : undefined,
  },
    async () => ({ generatedAt: new Date().toISOString(), sessions: [], summary: {} } as never),
    { onSessionUsageUpdated(listener) { emit = listener; return () => {}; } });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const client = new WebSocket(`ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}`);
  const send = (sessionId: string) => emit({ sessionId, updatedAt: new Date().toISOString(),
    currentTps: 0, peakTps: 0, avgTps: 0, deltaOutputTokens: 1,
    usage: { total: 1, input: 0, cachedInput: 0, output: 1, reasoning: 0 } });
  try {
    await waitForMessages(client, 2);
    const groupNotice = waitForMessageType(client, "session.usage.updated");
    send("g");
    send("botgroup:0123456789abcdef");
    const receivedGroup = await groupNotice;
    assert.ok(receivedGroup.type === "session.usage.updated");
    assert.equal(receivedGroup.payload.sessionId, "botgroup:0123456789abcdef");
    for (const mode of ["initial", "on", "off"]) {
      if (mode !== "initial") {
        const received = new Promise<void>(resolve => [...ws.clients][0]!.once("message", () => resolve()));
        client.send("local-telemetry:" + mode);
        await received;
      }
      const message = waitForMessageType(client, "session.usage.updated");
      send("local:codex:123");
      if (mode !== "on") send("managed");
      const notice = await message;
      assert.ok(notice.type === "session.usage.updated");
      assert.equal(notice.payload.sessionId, mode === "on" ? "local:codex:123" : "managed");
    }
  } finally {
    client.terminate();
    await new Promise<void>(resolve => ws.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
