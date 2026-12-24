import http from "node:http";
import { JsonBodyReadError, readJsonBody } from "../http-json-body.js";
import { NO_STORE_HEADERS, writeJson } from "../routes/gateway-http-utils.js";
import type { GatewayHttpRequestContext } from "../routes/gateway-route-context.js";
import type { RemoteNodeStore } from "./remote-node-store.js";
import type { RemoteNodeEndpoint, RemoteNodeManager } from "./remote-node-tunnel.js";
import { readSshCandidateHosts } from "./ssh-config-parser.js";
import { isRemoteNodeId, LOCAL_NODE_ID, RemoteNodeError, toRemoteNodeSummary } from "./types.js";

const MAX_CONFIG_BODY_BYTES = 8 * 1024;
const HTTP_API_METHODS = new Set(["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]);
const HOP_BY_HOP = [
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection",
  "te", "trailer", "transfer-encoding", "upgrade",
];

export function isRemoteNodeRoute(pathname: string): boolean {
  return pathname === "/nodes" || pathname.startsWith("/nodes/");
}

function forwardingHeaders(headers: http.IncomingHttpHeaders, blocked: string[]): http.OutgoingHttpHeaders {
  const skipped = new Set([...HOP_BY_HOP, ...blocked, ...(headers.connection ?? "").toLowerCase().split(",").map((name) => name.trim())]);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !skipped.has(name)));
}

function remoteApiPath(subpath: string, query: URLSearchParams): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(subpath);
  } catch {
    throw new RemoteNodeError("remote_node_invalid_path", 400);
  }
  if (/[\\\x00-\x1f\x7f]/.test(decoded) || decoded.startsWith("//") || /(?:^|\/)\.{1,2}(?:\/|$)/.test(decoded)) {
    throw new RemoteNodeError("remote_node_invalid_path", 400);
  }
  if (decoded.startsWith("/nodes")) throw new RemoteNodeError("remote_node_nested_proxy_forbidden", 400);
  if (decoded === "/auth" || decoded.startsWith("/auth/")) {
    throw new RemoteNodeError("remote_node_control_route_forbidden", 400);
  }
  const upstreamQuery = new URLSearchParams(query);
  upstreamQuery.delete("token");
  const search = upstreamQuery.toString();
  return `${subpath}${search ? `?${search}` : ""}`;
}

function proxyHttp(ctx: GatewayHttpRequestContext, endpoint: RemoteNodeEndpoint, apiPath: string): void {
  const { req, res, method } = ctx;
  const headers = forwardingHeaders(req.headers, [
    "authorization", "cookie", "expect", "host", "referer", "forwarded", "x-forwarded-for",
    "x-forwarded-host", "x-forwarded-port", "x-forwarded-prefix", "x-forwarded-proto",
  ]);
  headers.authorization = `Bearer ${endpoint.token}`;
  headers["x-rcodex-remote-node"] = "1";
  const upstreamRequest = http.request({
    hostname: "127.0.0.1", port: endpoint.port, method, path: apiPath, headers, signal: endpoint.signal,
    agent: false,
  }, (upstreamResponse) => {
    upstreamResponse.on("error", () => res.destroy());
    if (res.destroyed) {
      upstreamResponse.destroy();
      return;
    }
    const responseHeaders = forwardingHeaders(upstreamResponse.headers, [
      "clear-site-data", "location", "refresh", "service-worker-allowed", "set-cookie",
    ]);
    // 远程响应不能写入主控的 Cookie 或作为同源可执行页面打开。
    responseHeaders["content-security-policy"] = "sandbox; default-src 'none'";
    responseHeaders["x-content-type-options"] = "nosniff";
    responseHeaders["cache-control"] = "no-store";
    responseHeaders["x-rcodex-remote-response"] = "1";
    res.writeHead(upstreamResponse.statusCode ?? 502, responseHeaders);
    upstreamResponse.pipe(res);
  });
  upstreamRequest.setTimeout(120_000, () => upstreamRequest.destroy());
  upstreamRequest.on("error", () => {
    if (res.destroyed) return;
    if (res.headersSent) res.destroy();
    else writeJson(res, 502, { error: "remote_node_upstream_failed" }, NO_STORE_HEADERS);
  });
  req.on("error", () => upstreamRequest.destroy());
  res.once("close", () => upstreamRequest.destroy());
  req.pipe(upstreamRequest);
}

interface RemoteNodeRouteOptions {
  store: RemoteNodeStore;
  manager: RemoteNodeManager;
  gatewayVersion: string;
  readCandidates?: typeof readSshCandidateHosts;
}

export function createRemoteNodeRoutes({ store, manager, gatewayVersion, readCandidates = readSshCandidateHosts }: RemoteNodeRouteOptions) {
  const mutatingNodes = new Set<string>();
  let candidateRequest: ReturnType<typeof readSshCandidateHosts> | undefined;
  return async (ctx: GatewayHttpRequestContext): Promise<boolean> => {
    const { req, res, method, pathname, requestUrl } = ctx;
    const originalPath = ctx.url.split("?", 1)[0];
    if (!isRemoteNodeRoute(pathname) && !isRemoteNodeRoute(originalPath)) return false;
    const send = (status: number, payload: unknown) => writeJson(res, status, payload, NO_STORE_HEADERS);
    if (!ctx.authorizedAsUser) {
      const status = ctx.authorizedAsBoard ? 403 : 401;
      send(status, { error: status === 403 ? "forbidden" : "unauthorized" });
      return true;
    }
    try {
      if (originalPath !== pathname) throw new RemoteNodeError("remote_node_invalid_path", 400);
      if (pathname === "/nodes" && method === "GET") {
        send(200, [
          { id: LOCAL_NODE_ID, name: "本机", status: "connected", hasRemoteToken: false, remoteVersion: gatewayVersion },
          ...store.list().map((node) => toRemoteNodeSummary(node, manager.snapshot(node.id))),
        ]);
      } else if (pathname === "/nodes/ssh-candidates" && method === "GET") {
        const imported = new Set(store.list().map((node) => node.sshHost.toLowerCase()));
        candidateRequest ??= readCandidates(undefined, imported).finally(() => { candidateRequest = undefined; });
        send(200, await candidateRequest);
      } else if (pathname === "/nodes" && method === "POST") {
        const node = store.create(await readJsonBody(req, MAX_CONFIG_BODY_BYTES));
        send(201, toRemoteNodeSummary(node, manager.snapshot(node.id)));
      } else {
        const [, , id, operation, ...rest] = pathname.split("/");
        if (!isRemoteNodeId(id)) throw new RemoteNodeError("remote_node_invalid_id", 400);
        if (operation === "api" && HTTP_API_METHODS.has(method)) {
          const apiPath = remoteApiPath(`/${rest.join("/")}`, requestUrl.searchParams);
          store.get(id);
          const endpoint = manager.endpoint(id);
          if (!endpoint) throw new RemoteNodeError("remote_node_not_connected", 409);
          if (req.headers["service-worker"] === "script" || req.headers["sec-fetch-dest"] === "serviceworker") {
            throw new RemoteNodeError("remote_node_control_route_forbidden", 400);
          }
          proxyHttp(ctx, endpoint, apiPath);
        } else if (rest.length === 0) {
          const input = !operation && method === "PUT" ? await readJsonBody(req, MAX_CONFIG_BODY_BYTES) : undefined;
          if (mutatingNodes.has(id)) throw new RemoteNodeError("remote_node_update_in_progress", 409);
          const node = store.get(id);
          if (!operation && (method === "PUT" || method === "DELETE")) {
            // 配置切换前先清理旧连接；等待期间不允许按旧配置重新连接。
            if (method === "PUT") store.prepareUpdate(id, input);
            mutatingNodes.add(id);
            try {
              await manager.disconnect(id);
              if (method === "PUT") {
                send(200, toRemoteNodeSummary(store.update(id, input), manager.snapshot(id)));
              } else {
                store.delete(id);
                manager.forget(id);
                send(200, { ok: true });
              }
            } finally {
              mutatingNodes.delete(id);
            }
          } else if (operation === "probe" && method === "POST") {
            send(200, await manager.probe(node));
          } else if (operation === "connect" && method === "POST") {
            await manager.connect(node);
            send(200, toRemoteNodeSummary(node, manager.snapshot(id)));
          } else if (operation === "disconnect" && method === "POST") {
            await manager.disconnect(id);
            send(200, toRemoteNodeSummary(node, manager.snapshot(id)));
          } else if (operation === "logs" && method === "GET") {
            send(200, manager.logs(id));
          } else {
            throw new RemoteNodeError("remote_node_route_not_found", 404);
          }
        } else {
          throw new RemoteNodeError("remote_node_route_not_found", 404);
        }
      }
    } catch (error) {
      if (res.destroyed) return true;
      if (error instanceof RemoteNodeError) send(error.statusCode, { error: error.code, ...(error.probe && { probe: error.probe }) });
      else if (error instanceof JsonBodyReadError) send(error.code === "request_body_too_large" ? 413 : 400, { error: error.code });
      else send(500, { error: "remote_node_request_failed" });
    }
    return true;
  };
}
