import { isGroupEvent } from "./botgroup/session-isolation.js";
import { WebSocketServer, type WebSocket } from "ws";
import { createHash } from "node:crypto";
import type http from "node:http";
import { isAuthorizedRequest } from "./auth.js";
import {
  checkProtectedWebSocketUpgrade,
  type AuthRateLimiter,
} from "./auth-rate-limiter.js";
import type { GatewayConfig } from "./config.js";
import {
  filterServerMessageForClient,
  parseIncludeRaw,
  shouldDropServerMessageForClient,
} from "./event-payload-filter.js";
import type {
  BotGroupUpdatePayload,
  PluginsChangedPayload,
  ServerMessage,
  SessionUsageUpdatedEventPayload,
  TaskBotUpdatePayload,
} from "./protocol.js";
import { createErrorMessage, createErrorPayload, parseClientMessage } from "./protocol-runtime.js";
import type { CodexSessionManager } from "./codex-session-manager.js";
import { webSocketClientRegistry, type WebSocketClientRecord } from "./websocket-client-registry.js";

export interface AttachGatewayWebSocketOptions {
  onPushPresence?: (connection:string,id?:string) => void;
  botGroupService?: {
    onGroupUpdate: (listener: (notice: BotGroupUpdatePayload) => void) => () => void;
  };
  taskBotService?: {
    onBotUpdate: (listener: (notice: TaskBotUpdatePayload) => void) => () => void;
  };
  onPluginsChanged?: (listener: (notice: PluginsChangedPayload) => void) => () => void;
  onSessionUsageUpdated?: (listener: (notice: SessionUsageUpdatedEventPayload) => void) => () => void;
  authRateLimiter?: AuthRateLimiter;
}

interface ClientSubscription {
  socket: WebSocket;
  client: WebSocketClientRecord;
  sessionId?: string;
  includeRaw: boolean;
  summaryOnly: boolean;
  sentMessageKeys: Set<string>;
  sentMessageKeyQueue: string[];
}

interface ExternalSyncLease {
  count: number;
  unsubscribe: () => void;
}

const CLIENT_DEDUPE_WINDOW = 500;

function sendMessage(socket: WebSocket, message: ServerMessage): void {
  const serialized = JSON.stringify(message);
  // 慢客户端应重连并按页对账，不能把未发送正文无限堆在服务器内存里。
  if (socket.bufferedAmount + Buffer.byteLength(serialized, "utf8") > 8 * 1024 * 1024) {
    socket.terminate();
    return;
  }
  socket.send(serialized);
}

function headerString(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value.join(" ") : value;
}

function serverMessageDedupeKey(message: ServerMessage): string {
  const explicitEventId = (message as ServerMessage & { eventId?: unknown }).eventId;
  if (typeof explicitEventId === "string" && explicitEventId.trim()) {
    return createHash("sha256").update(explicitEventId.trim()).digest("hex");
  }

  return createHash("sha256").update([
    message.type,
    message.sessionId ?? "",
    message.timestamp,
    JSON.stringify(message.payload ?? {}),
  ].join("\u0000")).digest("hex");
}

function shouldSendToClient(client: ClientSubscription, message: ServerMessage): boolean {
  const key = serverMessageDedupeKey(message);
  if (client.sentMessageKeys.has(key)) {
    return false;
  }

  client.sentMessageKeys.add(key);
  client.sentMessageKeyQueue.push(key);
  while (client.sentMessageKeyQueue.length > CLIENT_DEDUPE_WINDOW) {
    const expiredKey = client.sentMessageKeyQueue.shift();
    if (expiredKey) {
      client.sentMessageKeys.delete(expiredKey);
    }
  }
  return true;
}

function broadcastMessage(clients: Set<ClientSubscription>, message: ServerMessage): void {
  for (const client of clients) {
    if (client.socket.readyState !== client.socket.OPEN) {
      continue;
    }

    // 新客户端可在会话详情页声明 sessionId，只接收当前会话事件。
    // 老客户端未传 sessionId 时保持原来的全量广播行为。
    if (client.sessionId && message.sessionId !== client.sessionId) {
      continue;
    }

    // 列表只消费状态和通知；在正文过滤、哈希与序列化前跳过高频内容。
    // 必须显式声明，旧 App/Console 及详情连接继续使用完整事件协议。
    if (client.summaryOnly && (message.type === "session-output" || message.type === "session-timeline")) {
      continue;
    }

    if (
      shouldDropServerMessageForClient(message, {
        includeRaw: client.includeRaw,
        includeAgentTimeline: true,
      })
    ) {
      continue;
    }

    const filteredMessage = filterServerMessageForClient(message, { includeRaw: client.includeRaw });
    if (!shouldSendToClient(client, filteredMessage)) {
      continue;
    }

    sendMessage(
      client.socket,
      filteredMessage,
    );
  }
}

function createGatewayReadyMessage(config: GatewayConfig, connectionId: string): ServerMessage {
  return {
    type: "gateway-ready",
    timestamp: new Date().toISOString(),
    payload: {
      gatewayName: config.gatewayName,
      supportedMessages: ["ping"],
      connectionId,
    },
  } as ServerMessage;
}

export function attachGatewayWebSocketServer(
  server: http.Server,
  config: GatewayConfig,
  sessionManager: CodexSessionManager,
  options: AttachGatewayWebSocketOptions = {},
): WebSocketServer {
  const websocketServer = new WebSocketServer({
    noServer: true,
  });
  const clients = new Set<ClientSubscription>();
  const externalSyncLeases = new Map<string, ExternalSyncLease>();

  function acquireExternalSync(sessionId: string | undefined): (() => void) | undefined {
    if (!sessionId) {
      return undefined;
    }

    const existingLease = externalSyncLeases.get(sessionId);
    if (existingLease) {
      existingLease.count += 1;
      return () => releaseExternalSync(sessionId);
    }

    const unsubscribe = sessionManager.subscribeExternalSessionSync(sessionId);
    externalSyncLeases.set(sessionId, {
      count: 1,
      unsubscribe,
    });
    return () => releaseExternalSync(sessionId);
  }

  function releaseExternalSync(sessionId: string): void {
    const lease = externalSyncLeases.get(sessionId);
    if (!lease) {
      return;
    }

    lease.count -= 1;
    if (lease.count > 0) {
      return;
    }

    externalSyncLeases.delete(sessionId);
    lease.unsubscribe();
  }

  server.on("upgrade", (request, socket, head) => {
    const requestUrl = new URL(request.url ?? "/ws", `http://${request.headers.host ?? "127.0.0.1"}`);
    if (requestUrl.pathname !== "/ws") {
      return;
    }
    if (!checkProtectedWebSocketUpgrade(
      request,
      socket,
      options.authRateLimiter,
      isAuthorizedRequest(request, config),
    )) {
      return;
    }
    websocketServer.handleUpgrade(request, socket, head, (websocket) => {
      websocketServer.emit("connection", websocket, request);
    });
  });

  const unsubscribeSessions = sessionManager.onSessionEvent((message) => {
    if (isGroupEvent(sessionManager, message)) return;
    broadcastMessage(clients, message);
  });

  const unsubscribeGroupUpdates = options.botGroupService?.onGroupUpdate((notice) => {
    broadcastMessage(clients, {
      type: "botgroup-update",
      timestamp: new Date().toISOString(),
      payload: notice,
    });
  });

  const unsubscribeBotUpdates = options.taskBotService?.onBotUpdate((notice) => {
    broadcastMessage(clients, {
      type: "taskbot-update",
      timestamp: new Date().toISOString(),
      payload: notice,
    });
  });

  const unsubscribePluginChanges = options.onPluginsChanged?.((notice) => {
    broadcastMessage(clients, {
      type: "plugins.changed",
      timestamp: new Date().toISOString(),
      payload: notice,
    });
  });

  const unsubscribeUsageUpdates = options.onSessionUsageUpdated?.((notice) => {
    if (notice.sessionId.startsWith("local:")) return;
    if (isGroupEvent(sessionManager, notice)) return;
    broadcastMessage(clients, {
      type: "session.usage.updated",
      sessionId: notice.sessionId,
      timestamp: notice.updatedAt,
      payload: notice,
    });
  });

  websocketServer.on("close", () => {
    unsubscribeSessions();
    unsubscribeGroupUpdates?.();
    unsubscribeBotUpdates?.();
    unsubscribePluginChanges?.();
    unsubscribeUsageUpdates?.();
  });

  websocketServer.on("connection", (socket, request) => {
    if (!isAuthorizedRequest(request, config)) {
      socket.close(1008, "unauthorized");
      return;
    }

    const requestUrl = new URL(request.url ?? "/ws", `http://${request.headers.host ?? "127.0.0.1"}`);
    const sessionId = requestUrl.searchParams.get("sessionId")?.trim() || undefined;
    const groupOnly = !!sessionId && isGroupEvent(sessionManager, { sessionId });
    const includeRaw = parseIncludeRaw(requestUrl.searchParams.get("includeRaw"), false);
    const clientRecord = webSocketClientRegistry.register({
      endpoint: "session",
      clientType: requestUrl.searchParams.get("clientType"),
      clientInstanceId: requestUrl.searchParams.get("clientInstanceId"),
      viewId: requestUrl.searchParams.get("viewId"),
      sessionId: groupOnly ? undefined : sessionId,
      includeRaw,
      userAgent: headerString(request.headers["user-agent"]),
      remoteAddress: request.socket.remoteAddress,
    });
    const subscription: ClientSubscription = {
      socket,
      client: clientRecord,
      sessionId,
      includeRaw,
      sentMessageKeys: new Set(),
      summaryOnly: requestUrl.searchParams.get("subscription") === "summary",
      sentMessageKeyQueue: [],
    };
    const unsubscribeExternalSync = groupOnly
      ? undefined : acquireExternalSync(sessionId);

    const touchPush = () => {
      if (clientRecord.clientType === "app") options.onPushPresence?.(clientRecord.connectionId,
        requestUrl.searchParams.get("deviceId") ?? clientRecord.clientInstanceId);
    };
    touchPush();
    clients.add(subscription);
    sendMessage(socket, createGatewayReadyMessage(config, clientRecord.connectionId));

    socket.on("close", () => {
      unsubscribeExternalSync?.();
      options.onPushPresence?.(clientRecord.connectionId);
      webSocketClientRegistry.unregister(clientRecord.connectionId);
      clients.delete(subscription);
    });

    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        sendMessage(
          socket,
          createErrorMessage(undefined, createErrorPayload("invalid_message", "暂不支持二进制消息")),
        );
        return;
      }

      const parsed = parseClientMessage(data.toString("utf-8"));

      if (!parsed.ok) {
        sendMessage(socket, createErrorMessage(undefined, parsed.error));
        return;
      }

      touchPush();
      if (parsed.message.type === "ping") {
        sendMessage(socket, {
          type: "pong",
          requestId: parsed.message.requestId,
          sessionId: parsed.message.sessionId,
          timestamp: new Date().toISOString(),
          payload: {
            gatewayName: config.gatewayName,
          },
        });
      }
    });
  });

  return websocketServer;
}
