import type http from "node:http";
import type net from "node:net";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const FORWARDING_HEADERS = new Set([
  "forwarded", "via", "x-real-ip", "cf-connecting-ip", "true-client-ip", "x-original-forwarded-for",
  "x-original-host", "x-rcodex-desktop-proxy", "proxy-connection", "proxy-authorization",
]);
const tunneledPorts = new Set<number>();

/** P2P 透传原始 TCP，无法注入 HTTP 头，改为按本进程发起的回环连接辨别来源。 */
export function markTunneledLoopbackSocket(socket: net.Socket): void {
  socket.once("connect", () => {
    const port = socket.localPort;
    if (port === undefined) return;
    tunneledPorts.add(port);
    socket.once("close", () => tunneledPorts.delete(port));
  });
}

export function isStrictDirectLoopback(req: Pick<http.IncomingMessage, "headers" | "socket">): boolean {
  return LOOPBACK.has(req.socket.remoteAddress ?? "")
    && !tunneledPorts.has(req.socket.remotePort ?? 0)
    && !Object.keys(req.headers).some((header) => {
      const name = header.toLowerCase();
      return FORWARDING_HEADERS.has(name) || /^x-(?:forwarded-|rcodex-(?:relay|remote-|p2p|tunnel))/.test(name);
    });
}
