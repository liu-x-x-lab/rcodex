import { createWebSocketProxyAgent } from "../network-proxy-dispatcher.js";
import type http from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import {
  checkProtectedWebSocketUpgrade,
  type AuthRateLimiter,
} from "../auth-rate-limiter.js";
import type { RemoteNodeEndpoint, RemoteNodeManager } from "./remote-node-tunnel.js";
import { matchRemoteNodeSocketPath } from "./types.js";

const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const MAX_PROXY_SOCKETS = 64;

function rejectUpgrade(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

function frameSize(data: RawData): number {
  return Array.isArray(data) ? data.reduce((sum, chunk) => sum + chunk.length, 0) : data.byteLength;
}

function bridgeSockets(
  server: WebSocketServer,
  upstream: WebSocket,
  request: http.IncomingMessage,
  socket: Duplex,
  head: Buffer,
  endpoint: RemoteNodeEndpoint,
  onClose: () => void,
): void {
  let client: WebSocket | undefined;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    endpoint.signal.removeEventListener("abort", close);
    client?.terminate();
    upstream.terminate();
    socket.destroy();
    onClose();
  };
  const relay = (target: WebSocket) => (data: RawData, binary: boolean) => {
    if (target.readyState !== WebSocket.OPEN || target.bufferedAmount + frameSize(data) > MAX_FRAME_BYTES) {
      close();
    } else {
      target.send(data, { binary }, (error) => { if (error) close(); });
    }
  };
  endpoint.signal.addEventListener("abort", close, { once: true });
  socket.once("error", close);
  socket.once("close", close);
  upstream.once("error", close);
  upstream.once("close", close);
  upstream.once("open", () => {
    try {
      server.handleUpgrade(request, socket, head, (downstream) => {
        client = downstream;
        downstream.on("error", close);
        downstream.once("close", close);
        upstream.on("message", relay(downstream));
        downstream.on("message", relay(upstream));
      });
    } catch {
      close();
    }
  });
}

export function attachRemoteNodeWebSocketProxy(
  server: http.Server,
  manager: Pick<RemoteNodeManager, "endpoint">,
  authorizedAsUser: (request: http.IncomingMessage) => boolean,
  authRateLimiter?: AuthRateLimiter,
): void {
  let activeSockets = 0;
  const protocols = new WeakMap<http.IncomingMessage, WebSocket>();
  const proxy = new WebSocketServer({
    noServer: true, perMessageDeflate: false, maxPayload: MAX_FRAME_BYTES,
    handleProtocols: (_offered, request) => protocols.get(request)?.protocol || false,
  });
  server.on("upgrade", (request, socket, head) => {
    const raw = request.url ?? "";
    if (!raw.startsWith("/nodes/")) return;
    const match = matchRemoteNodeSocketPath(raw.split("?", 1)[0]);
    if (!match) return rejectUpgrade(socket, "404 Not Found");
    try {
      const authorized = authorizedAsUser(request);
      if (authRateLimiter) {
        if (!checkProtectedWebSocketUpgrade(request, socket, authRateLimiter, authorized)) return;
      } else if (!authorized) {
        return rejectUpgrade(socket, "401 Unauthorized");
      }
    } catch {
      return rejectUpgrade(socket, "400 Bad Request");
    }
    const endpoint = manager.endpoint(match.id);
    if (!endpoint) return rejectUpgrade(socket, "409 Conflict");
    if (activeSockets >= MAX_PROXY_SOCKETS) return rejectUpgrade(socket, "503 Service Unavailable");
    const url = new URL(raw, `ws://127.0.0.1:${endpoint.port}`);
    url.pathname = `/${match.socket}`;
    url.searchParams.delete("token");
    const offered = request.headers["sec-websocket-protocol"]?.split(",").map((value) => value.trim());
    try {
      const upstream = new WebSocket(url, offered, {
        agent: createWebSocketProxyAgent(url),
        headers: { Authorization: `Bearer ${endpoint.token}` },
        handshakeTimeout: 5_000, perMessageDeflate: false, maxPayload: MAX_FRAME_BYTES,
      });
      protocols.set(request, upstream);
      activeSockets += 1;
      bridgeSockets(proxy, upstream, request, socket, head, endpoint, () => { activeSockets -= 1; });
    } catch {
      rejectUpgrade(socket, "400 Bad Request");
    }
  });
}
