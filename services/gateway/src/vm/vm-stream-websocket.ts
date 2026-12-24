import type http from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { isAuthorizedRequest } from "../auth.js";
import { validComputerId } from "../computer-use/computer-action.js";
import type { GatewayConfig } from "../config.js";
import type { ComputerUseService } from "../computer-use/computer-use-service.js";
import type { VmStreamService } from "./vm-stream-service.js";
import type { VncProxyService } from "./vnc-proxy-service.js";

export function attachVmStreamWebSocket(
  server: http.Server,
  config: GatewayConfig,
  ownerId: string,
  service: ComputerUseService,
  streams: VmStreamService,
  vncProxy?: VncProxyService,
): () => Promise<void> {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
  const vncWss = new WebSocketServer({
    noServer: true,
    maxPayload: 256 * 1024,
    perMessageDeflate: false,
    handleProtocols: (protocols) => (protocols.has("binary") ? "binary" : false),
  });
  const sockets = new Set<WebSocket>();
  const vncSockets = new Set<WebSocket>();

  const upgrade = (req: http.IncomingMessage, socket: import("node:stream").Duplex, head: Buffer) => {
    let requestUrl: URL;
    try {
      requestUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    } catch {
      return;
    }
    const pathname = requestUrl.pathname;
    if (!pathname.startsWith("/computer-use/")) return;

    const vncMatch = /^\/computer-use\/sessions\/([A-Za-z0-9_-]{3,128})\/vnc$/.exec(pathname);
    if (vncMatch) {
      // 严禁通过 WS URL Query String 传递 leaseId 或鉴权凭据。
      if (requestUrl.searchParams.has("leaseId") || !isAuthorizedRequest(req, config) || !vncProxy) {
        socket.destroy();
        return;
      }
      const taskId = vncMatch[1];
      try {
        service.get(ownerId, taskId);
      } catch {
        socket.destroy();
        return;
      }
      if (!vncProxy.canOpen(taskId)) {
        socket.destroy();
        return;
      }
      const requestedId = requestUrl.searchParams.get("vncConnectionId");
      const preferredVncConnectionId = requestedId && validComputerId(requestedId) ? requestedId : undefined;
      vncWss.handleUpgrade(req, socket, head, (ws) => {
        vncSockets.add(ws);
        let connection: ReturnType<VncProxyService["open"]>;
        try {
          connection = vncProxy.open(
            ownerId,
            taskId,
            {
              send: (chunk) => ws.send(chunk, { binary: true }),
              close: (code, reason) => ws.close(code, reason),
              terminate: () => ws.terminate(),
              bufferedBytes: () => ws.bufferedAmount,
            },
            preferredVncConnectionId,
          );
        } catch {
          vncSockets.delete(ws);
          ws.close(1008, "vnc_unavailable");
          return;
        }
        ws.on("message", (raw, binary) => {
          if (!binary) {
            ws.close(1003, "binary_expected");
            return;
          }
          const chunk = Buffer.isBuffer(raw)
            ? raw
            : Array.isArray(raw)
              ? Buffer.concat(raw)
              : Buffer.from(raw);
          connection.receive(chunk);
        });
        ws.once("close", () => {
          vncSockets.delete(ws);
          connection.close();
        });
        ws.on("error", () => {
          ws.terminate();
        });
      });
      return;
    }

    const match = /^\/computer-use\/sessions\/([A-Za-z0-9_-]{3,128})\/stream$/.exec(pathname);
    if (!match || !isAuthorizedRequest(req, config) || sockets.size >= 8) {
      socket.destroy();
      return;
    }
    try {
      service.get(ownerId, match[1]);
    } catch {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      sockets.add(ws);
      const taskId = match[1];
      let connection: ReturnType<VmStreamService["open"]>;
      try {
        connection = streams.open(ownerId, taskId, {
          send: (raw) => ws.send(raw),
          close: (code, reason) => ws.close(code, reason),
          bufferedBytes: () => ws.bufferedAmount,
        });
      } catch {
        ws.close(1008, "session_unavailable");
        return;
      }
      ws.on("message", (raw, binary) => {
        if (binary) {
          ws.close(1003, "text_expected");
          return;
        }
        void connection.receive(raw.toString()).catch(() => ws.close(1011, "vm_failed"));
      });
      ws.once("close", (code) => {
        sockets.delete(ws);
        void connection.close(code).catch(() => ws.terminate());
        if (req.headers["x-rcodex-vm-relay"] === "1") {
          try {
            void service.get(ownerId, taskId).session.relayDisconnected().catch(() => ws.terminate());
          } catch {
            ws.terminate();
          }
        }
      });
      ws.on("error", () => {
        ws.terminate();
      });
    });
  };

  server.on("upgrade", upgrade);
  const timer = setInterval(() => {
    void streams.pump().catch(() => {
      for (const ws of sockets) ws.terminate();
    });
  }, 200);
  timer.unref();
  return async () => {
    clearInterval(timer);
    server.off("upgrade", upgrade);
    await Promise.allSettled([streams.shutdown(), vncProxy?.shutdown()]);
    for (const ws of sockets) ws.terminate();
    for (const ws of vncSockets) ws.terminate();
    sockets.clear();
    vncSockets.clear();
    wss.close();
    vncWss.close();
  };
}
