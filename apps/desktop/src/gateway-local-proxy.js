import { proxyId } from "./gateway-profiles.js";
import { relayGatewayId } from "./gateway-url.js";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { P2pTunnelClient } from "./p2p-tunnel-client.js";
import {
  isPlaintextAllowedOverRelay,
  RELAY_E2EE_HANDSHAKE_PATH,
  RELAY_E2EE_RPC_PATH,
  RELAY_E2EE_WS_PATH,
  RelayE2eeClient,
} from "./relay-e2ee-client.js";

const DEFAULT_PREFERRED_PORTS = Object.freeze([
  ...Array.from({ length: 13 }, (_, i) => 48787 + i),
  0,
]);
const GATEWAY_PREFIX_PATTERN = /^\/(gw-[a-f0-9]{16})(\/.*)?$/;
const RELAY_ORIGIN_PATH_PATTERN = /^\/(gw-[a-f0-9]{16})\/?$/;
const AUTH_SNIFF_PATHS = new Set(["/auth/login", "/auth/qr-login"]);
const MAX_AUTH_SNIFF_BYTES = 16 * 1024;
const MAX_RETRYABLE_BODY_BYTES = 64 * 1024;
const MAX_E2EE_RPC_BODY_BYTES = 16 * 1024 * 1024;
const NO_BODY_STATUSES = new Set([204, 205, 304]);
const DESKTOP_PROXY_HEADER = "x-rcodex-desktop-proxy";

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
]);

function filterRequestHeaders(headers, targetHost) {
  const out = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower) || lower === "host" || lower === DESKTOP_PROXY_HEADER) {
      continue;
    }
    if (value !== undefined) {
      out[key] = value;
    }
  }
  out.host = targetHost;
  out[DESKTOP_PROXY_HEADER] = "1";
  return out;
}

function filterResponseHeaders(headers) {
  const out = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower)) {
      continue;
    }
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

function extractBearerToken(authorizationHeader) {
  if (typeof authorizationHeader !== "string") return "";
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  return match?.[1]?.trim() || "";
}

function splitGatewayRoute(rawUrl) {
  const urlText = String(rawUrl || "/");
  const queryIdx = urlText.indexOf("?");
  const pathname = queryIdx >= 0 ? urlText.slice(0, queryIdx) : urlText;
  const search = queryIdx >= 0 ? urlText.slice(queryIdx) : "";
  const matched = GATEWAY_PREFIX_PATTERN.exec(pathname);
  if (!matched) {
    return null;
  }
  const gatewayId = matched[1];
  const restPath = matched[2] || "/";
  return {
    gatewayId,
    strippedPath: `${restPath.startsWith("/") ? restPath : `/${restPath}`}${search}`,
    relayPath: `${pathname}${search}`,
    restPathname: restPath,
  };
}

function isRetryableMethod(method) {
  const upper = String(method || "GET").toUpperCase();
  return upper === "GET" || upper === "HEAD" || upper === "OPTIONS";
}

function readBufferedBodyIfSmall(req, maxBytes, allowAllKnownLength = false) {
  const clHeader = req.headers["content-length"];
  if (clHeader !== undefined) {
    const declared = Number.parseInt(String(clHeader), 10);
    if (!Number.isFinite(declared) || declared > maxBytes) {
      return Promise.resolve(null);
    }
  } else if (isRetryableMethod(req.method)) {
    return Promise.resolve(Buffer.alloc(0));
  } else if (allowAllKnownLength && req.headers["transfer-encoding"] === undefined) {
    // 无 Content-Length 且无 chunked 编码的写入请求，按有界探测缓冲以支持 426 E2EE 无感重试。
  } else {
    return Promise.resolve(null);
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const onData = (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        req.off("data", onData);
        req.off("end", onEnd);
        req.off("error", onError);
        req.unshift(Buffer.concat(chunks));
        resolve(null);
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    };
    const onError = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
  });
}

function readBodyExact(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on("data", (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        const err = new Error("request_body_too_large");
        err.statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, total));
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function listenOnPort(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve(server.address().port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

export class GatewayLocalProxy {
  #preferredPorts;
  #relayHost;
  #onStateChange;
  #createTunnelClient;
  #relayE2eeOptions;

  #server = null;
  #port = null;
  #startPromise = null;
  #gateways = new Map();
  #relayHttpsAgent = new https.Agent({ keepAlive: true, maxSockets: 64 });
  #relayHttpAgent = new http.Agent({ keepAlive: true, maxSockets: 64 });

  /**
   * @param {{
   *   preferredPorts?: number[],
   *   relayHost?: string,
   *   onStateChange?: (gatewayId: string, snapshot: unknown) => void,
   *   createTunnelClient?: Function,
   * }} [options]
   */
  constructor(options = {}) {
    this.#preferredPorts = options.preferredPorts ?? DEFAULT_PREFERRED_PORTS;
    this.#relayHost = String(options.relayHost ?? "relay.rcodex.org").toLowerCase();
    this.#onStateChange = options.onStateChange ?? (() => {});
    this.#relayE2eeOptions = options.relayE2eeOptions ?? {};
    this.#createTunnelClient =
      options.createTunnelClient ?? ((opts) => new P2pTunnelClient(opts));
  }

  get port() {
    return this.#port;
  }

  async start() {
    if (this.#port !== null && this.#server) {
      return {
        port: this.#port,
        baseOrigin: `http://127.0.0.1:${this.#port}`,
      };
    }
    if (this.#startPromise) {
      return this.#startPromise;
    }

    this.#startPromise = (async () => {
      const server = http.createServer(
        { requestTimeout: 0, headersTimeout: 60_000 },
        (req, res) => {
          void this.#handleHttpRequest(req, res);
        },
      );
      server.on("upgrade", (req, socket, head) => {
        void this.#handleUpgradeRequest(req, socket, head);
      });

      let boundPort = null;
      let lastError = null;
      for (const candidatePort of this.#preferredPorts) {
        try {
          boundPort = await listenOnPort(server, candidatePort);
          break;
        } catch (err) {
          lastError = err;
        }
      }
      if (boundPort === null) {
        throw lastError ?? new Error("无法启动本地回环代理。");
      }

      this.#server = server;
      this.#port = boundPort;
      return {
        port: boundPort,
        baseOrigin: `http://127.0.0.1:${boundPort}`,
      };
    })().finally(() => {
      this.#startPromise = null;
    });

    return this.#startPromise;
  }

  registerRelayGateway(relayOrigin) {
    if (this.#port === null) {
      throw new Error("GatewayLocalProxy 尚未启动，请先调用 start()。");
    }
    let parsed;
    try {
      parsed = new URL(String(relayOrigin ?? "").trim());
    } catch {
      throw new Error("Relay Gateway 地址格式无效。");
    }
    if (parsed.hostname.toLowerCase() !== this.#relayHost) {
      throw new Error(`非预期的 Relay 主机名: ${parsed.hostname}`);
    }
    const matched = RELAY_ORIGIN_PATH_PATTERN.exec(parsed.pathname);
    if (!matched) {
      throw new Error("Relay Gateway 路径必须为 /gw-<16位hex>。");
    }
    const gatewayId = matched[1];
    const normalizedRelayOrigin = `${parsed.origin}/${gatewayId}`;

    const existing = this.#gateways.get(gatewayId);
    if (existing?.primary) throw new Error("空间代理地址冲突。");
    // 清空局域网地址后，同一中继注册项必须恢复原有 P2P / 中继转发。
    if (existing) existing.directUrl = null;
    if (!existing) {
      const relayE2ee = new RelayE2eeClient({
        gatewayId,
        relayOrigin: normalizedRelayOrigin,
        httpAgent: this.#relayHttpAgent,
        httpsAgent: this.#relayHttpsAgent,
        ...this.#relayE2eeOptions,
      });
      const tunnelClient = this.#createTunnelClient({
        gatewayId,
        relayOrigin: normalizedRelayOrigin,
        relayE2eeClient: relayE2ee,
        onStateChange: (snapshot) => {
          this.#onStateChange(gatewayId, snapshot);
        },
      });
      this.#gateways.set(gatewayId, {
        gatewayId,
        relayOrigin: normalizedRelayOrigin,
        upstreamUrl: new URL(normalizedRelayOrigin),
        tunnelClient,
        relayE2ee,
      });
    }

    return `http://127.0.0.1:${this.#port}/${gatewayId}`;
  }

  registerProfile(profile, viaLan) {
    const id = proxyId(profile);
    const relay = relayGatewayId(profile.origin);
    if (!id || !this.#port) throw new Error("空间代理不可用。");
    const existing = this.#gateways.get(id);
    if (existing && (existing.relayOrigin || existing.primary) !== profile.origin) {
      throw new Error("空间代理地址冲突。");
    }
    if (relay) this.registerRelayGateway(profile.origin);
    else if (!existing) this.#gateways.set(id, { primary: profile.origin });
    const entry = this.#gateways.get(id);
    // 仅替换后续请求的上游，不重放在途写入，也不向中继传递局域网登录凭据。
    const useLan = profile.connectionMode === "lan_only"
      || (viaLan && profile.connectionMode !== "primary_only");
    entry.directUrl = useLan ? new URL(profile.lanOrigin) : relay ? null : new URL(profile.origin);
    if (useLan) entry.tunnelClient?.clearAuthToken();
    return `http://127.0.0.1:${this.#port}/${id}`;
  }

  getSnapshot(gatewayId) {
    const entry = this.#gateways.get(gatewayId);
    if (!entry?.tunnelClient) {
      return {
        gatewayId,
        state: "disconnected",
        peerFamily: null,
        rttMs: null,
        activeStreams: 0,
        hasAuthToken: false,
        lastError: null,
      };
    }
    return entry.tunnelClient.getSnapshot();
  }

  getE2eeSnapshot(gatewayId) {
    const entry = this.#gateways.get(gatewayId);
    if (!entry?.tunnelClient) {
      return { enabled: false, safetyNumber: "" };
    }
    return {
      enabled: entry.relayE2ee.isEnabled(),
      safetyNumber: entry.relayE2ee.getSafetyNumber(),
    };
  }

  async reconnectP2p(gatewayId) {
    const entry = this.#gateways.get(gatewayId);
    if (!entry?.tunnelClient || entry.directUrl) return;
    await entry.tunnelClient.reconnectNow();
  }

  async disconnectGateway(gatewayId, _reason = "gateway_switched") {
    const entry = this.#gateways.get(gatewayId);
    if (!entry) return;
    if (entry.primary) {
      this.#gateways.delete(gatewayId);
      return;
    }
    entry.directUrl = null;
    entry.tunnelClient.clearAuthToken();
    entry.relayE2ee.invalidateSession();
  }

  async close() {
    const entries = [...this.#gateways.values()];
    this.#gateways.clear();
    for (const entry of entries) {
      entry.relayE2ee?.close();
    }
    await Promise.all(
      entries.map((entry) => entry.tunnelClient?.close("proxy_shutdown").catch(() => {})),
    );
    this.#relayHttpsAgent.destroy();
    this.#relayHttpAgent.destroy();
    const server = this.#server;
    this.#server = null;
    this.#port = null;
    if (server) {
      await new Promise((resolve) => {
        try {
          server.closeAllConnections?.();
          server.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
  }

  async #handleHttpRequest(req, res) {
    const route = splitGatewayRoute(req.url);
    const entry = route ? this.#gateways.get(route.gatewayId) : undefined;
    if (!route || !entry) {
      res.writeHead(403, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify({ error: "forbidden_gateway_prefix" }));
      return;
    }

    if (entry.directUrl) {
      await this.#forwardHttpOnce({
        req, res, entry, bufferedBody: null, sniffAuthLogin: false,
        target: this.#targetFor(entry.directUrl, route.strippedPath),
        deferErrorToFallback: false,
      });
      return;
    }

    const bearer = extractBearerToken(req.headers.authorization);
    if (bearer) {
      entry.tunnelClient.setAuthToken(bearer);
    }

    const sniffAuthLogin = AUTH_SNIFF_PATHS.has(route.restPathname);
    const isCallerE2eeEnvelope =
      route.restPathname === RELAY_E2EE_HANDSHAKE_PATH
      || route.restPathname === RELAY_E2EE_RPC_PATH
      || route.restPathname === RELAY_E2EE_WS_PATH;

    if (isCallerE2eeEnvelope) {
      // 调用方显式发出的 /e2ee/* 信封直通 Relay，不走 P2P 回环也不二次加密。
      await this.#forwardHttpOnce({
        req,
        res,
        entry,
        target: this.#targetFor(entry.upstreamUrl, route.relayPath),
        bufferedBody: null,
        sniffAuthLogin: false,
        deferErrorToFallback: false,
      });
      return;
    }

    const tunnelPort = entry.tunnelClient.tunnelPort;

    if (tunnelPort !== null) {
      let bufferedBody = null;
      try {
        bufferedBody = await readBufferedBodyIfSmall(req, MAX_RETRYABLE_BODY_BYTES);
      } catch {
        if (!res.headersSent) {
          res.writeHead(400);
          res.end();
        }
        return;
      }

      const p2pResult = await this.#forwardHttpOnce({
        req,
        res,
        entry,
        target: {
          isP2p: true,
          protocol: "http:",
          hostname: "127.0.0.1",
          port: tunnelPort,
          path: route.strippedPath,
          hostHeader: `127.0.0.1:${tunnelPort}`,
        },
        bufferedBody,
        sniffAuthLogin,
        deferErrorToFallback: true,
      });

      if (p2pResult.ok) {
        return;
      }
      // P2P 响应头未发出前出错：触发 1.5s 快速探活并无缝回退 Relay 重试一次。
      void entry.tunnelClient.fastProbe();
      if (!res.headersSent && p2pResult.canRetryRelay) {
        await this.#forwardHttpViaRelay({
          req,
          res,
          entry,
          route,
          bufferedBody,
          sniffAuthLogin,
        });
      }
      return;
    }

    await this.#forwardHttpViaRelay({
      req,
      res,
      entry,
      route,
      bufferedBody: null,
      sniffAuthLogin,
    });
  }

  async #forwardHttpViaRelay({ req, res, entry, route, bufferedBody, sniffAuthLogin }) {
    if (isPlaintextAllowedOverRelay(route.restPathname)) {
      await this.#forwardHttpOnce({
        req,
        res,
        entry,
        target: this.#targetFor(entry.upstreamUrl, route.relayPath),
        bufferedBody,
        sniffAuthLogin,
        deferErrorToFallback: false,
      });
      return;
    }

    if (entry.relayE2ee.isEnabled()) {
      await this.#forwardViaRelayE2ee({
        req,
        res,
        entry,
        route,
        preBufferedBody: bufferedBody,
        sniffAuthLogin,
      });
      return;
    }

    let retryBuffer = bufferedBody;
    if (retryBuffer === null) {
      try {
        retryBuffer = await readBufferedBodyIfSmall(req, MAX_RETRYABLE_BODY_BYTES, true);
      } catch {
        if (!res.headersSent) {
          res.writeHead(400);
          res.end();
        }
        return;
      }
    }

    const relayResult = await this.#forwardHttpOnce({
      req,
      res,
      entry,
      target: this.#targetFor(entry.upstreamUrl, route.relayPath),
      bufferedBody: retryBuffer,
      sniffAuthLogin,
      deferErrorToFallback: false,
      intercept426OnRelay: true,
    });

    if (relayResult.relayE2eeRequired) {
      entry.relayE2ee.markEnabled();
      if (retryBuffer !== null && !res.headersSent) {
        await this.#forwardViaRelayE2ee({
          req,
          res,
          entry,
          route,
          preBufferedBody: retryBuffer,
          sniffAuthLogin,
        });
        return;
      }
      if (!res.headersSent) {
        res.writeHead(426, {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        });
        res.end(JSON.stringify({
          error: "relay_e2ee_required",
          message: "当前 Relay 已启用端到端加密，请重试请求。",
        }));
      }
    }
  }

  async #forwardViaRelayE2ee({ req, res, entry, route, preBufferedBody, sniffAuthLogin }) {
    const acceptRaw = Array.isArray(req.headers.accept)
      ? req.headers.accept.join(",")
      : String(req.headers.accept ?? "");
    if (acceptRaw.toLowerCase().includes("text/event-stream")) {
      // 聚合型 /e2ee/rpc 不支持无限 SSE 长流，立即返回 406 以免挂死上游槽位直至超时。
      if (!res.headersSent) {
        res.writeHead(406, {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        });
        res.end(JSON.stringify({
          error: "relay_e2ee_sse_unsupported",
          message: "Relay 端到端加密 RPC 暂不支持 SSE 长流，请改用 WebSocket 或 P2P 直连。",
        }));
      }
      return;
    }

    let bodyBuf = preBufferedBody;
    if (bodyBuf === null) {
      try {
        bodyBuf = await readBodyExact(req, MAX_E2EE_RPC_BODY_BYTES);
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(err?.statusCode === 413 ? 413 : 400, {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
          });
          res.end(JSON.stringify({ error: err?.message || "invalid_request_body" }));
        }
        return;
      }
    }

    try {
      const rpcRes = await entry.relayE2ee.forwardHttpRequest({
        method: req.method,
        path: route.strippedPath,
        headers: filterRequestHeaders(req.headers, entry.upstreamUrl.host),
        body: bodyBuf,
      });
      const contentType = String(rpcRes.headers?.["content-type"] ?? "").toLowerCase();
      this.#maybeSniffAuthToken(entry, sniffAuthLogin, rpcRes.statusCode, contentType, rpcRes.body);

      if (!res.headersSent) {
        const outHeaders = filterResponseHeaders(rpcRes.headers || {});
        if (!NO_BODY_STATUSES.has(rpcRes.statusCode)) {
          outHeaders["content-length"] = String(rpcRes.body.length);
        } else {
          delete outHeaders["content-length"];
        }
        res.writeHead(rpcRes.statusCode, outHeaders);
      }
      if (!res.writableEnded) {
        res.end(NO_BODY_STATUSES.has(rpcRes.statusCode) ? undefined : rpcRes.body);
      }
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(err?.statusCode || 502, {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        });
        res.end(JSON.stringify({
          error: err?.code || "relay_e2ee_proxy_failed",
          message: err?.message || "Relay 端到端加密代理失败。",
        }));
      } else if (!res.writableEnded) {
        res.destroy();
      }
    }
  }

  #maybeSniffAuthToken(entry, sniffAuthLogin, statusCode, contentType, bodyBuffer) {
    if (!sniffAuthLogin || statusCode !== 200 || !contentType.includes("application/json")) {
      return;
    }
    if (!bodyBuffer || bodyBuffer.length === 0 || bodyBuffer.length > MAX_AUTH_SNIFF_BYTES) {
      return;
    }
    try {
      const parsed = JSON.parse(bodyBuffer.toString("utf8"));
      const token = String(parsed?.token ?? parsed?.accessToken ?? "").trim();
      if (token) {
        entry.tunnelClient.setAuthToken(token);
      }
    } catch {
      // 忽略非 JSON 登录响应
    }
  }

  #targetFor(url, relayPath) {
    const defaultPort = url.protocol === "https:" ? 443 : 80;
    const port = url.port ? Number.parseInt(url.port, 10) : defaultPort;
    return {
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ""),
      port,
      path: relayPath,
      hostHeader: url.host,
    };
  }

  #forwardHttpOnce({
    req,
    res,
    entry,
    target,
    bufferedBody,
    sniffAuthLogin,
    deferErrorToFallback,
    intercept426OnRelay = false,
  }) {
    return new Promise((resolve) => {
      const transport = target.protocol === "https:" ? https : http;
      let settled = false;
      let bodyChunkWritten = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      const agent = target.isP2p
        ? false
        : target.protocol === "https:"
          ? this.#relayHttpsAgent
          : this.#relayHttpAgent;
      const upstreamReq = transport.request(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port,
          path: target.path,
          method: req.method,
          headers: filterRequestHeaders(req.headers, target.hostHeader),
          agent,
          timeout: 0,
        },
        (upstreamRes) => {
          const statusCode = upstreamRes.statusCode ?? 502;
          const headers = filterResponseHeaders(upstreamRes.headers);

          if (intercept426OnRelay && statusCode === 426) {
            const probeChunks = [];
            let probeBytes = 0;
            let flushed = false;
            const flushAsNormal = () => {
              if (flushed) return;
              flushed = true;
              if (!res.headersSent) {
                res.writeHead(statusCode, headers);
                res.flushHeaders?.();
              }
              for (const c of probeChunks) {
                if (!res.writableEnded) res.write(c);
              }
            };

            upstreamRes.on("data", (chunk) => {
              if (flushed) {
                if (!res.writableEnded) res.write(chunk);
                return;
              }
              probeBytes += chunk.length;
              probeChunks.push(chunk);
              if (probeBytes > 4096) {
                flushAsNormal();
              }
            });
            upstreamRes.on("end", () => {
              if (!flushed) {
                const bodyBuf = Buffer.concat(probeChunks, probeBytes);
                let parsed;
                try {
                  parsed = bodyBuf.length > 0 ? JSON.parse(bodyBuf.toString("utf8")) : undefined;
                } catch {
                  parsed = undefined;
                }
                if (parsed?.error === "relay_e2ee_required") {
                  done({ ok: false, canRetryRelay: false, relayE2eeRequired: true });
                  return;
                }
                flushAsNormal();
              }
              if (!res.writableEnded) res.end();
              done({ ok: true, canRetryRelay: false });
            });
            upstreamRes.on("error", () => {
              if (!res.writableEnded) res.destroy();
              done({ ok: false, canRetryRelay: false });
            });
            return;
          }

          res.writeHead(statusCode, headers);
          res.flushHeaders?.();

          const contentType = String(upstreamRes.headers["content-type"] ?? "").toLowerCase();
          const shouldSniffBody =
            sniffAuthLogin && statusCode === 200 && contentType.includes("application/json");
          const sniffChunks = [];
          let sniffBytes = 0;

          upstreamRes.on("data", (chunk) => {
            if (shouldSniffBody && sniffBytes <= MAX_AUTH_SNIFF_BYTES) {
              sniffBytes += chunk.length;
              if (sniffBytes <= MAX_AUTH_SNIFF_BYTES) {
                sniffChunks.push(chunk);
              }
            }
            if (!res.writableEnded) {
              const writable = res.write(chunk);
              if (!writable) {
                upstreamRes.pause();
              }
            }
          });

          const onResDrain = () => {
            if (!upstreamRes.destroyed) {
              upstreamRes.resume();
            }
          };
          res.on("drain", onResDrain);

          upstreamRes.on("end", () => {
            res.off("drain", onResDrain);
            if (shouldSniffBody && sniffBytes <= MAX_AUTH_SNIFF_BYTES) {
              this.#maybeSniffAuthToken(
                entry,
                sniffAuthLogin,
                statusCode,
                contentType,
                Buffer.concat(sniffChunks),
              );
            }
            if (!res.writableEnded) {
              res.end();
            }
            done({ ok: true, canRetryRelay: false });
          });

          upstreamRes.on("error", () => {
            res.off("drain", onResDrain);
            if (!res.writableEnded) {
              res.destroy();
            }
            done({ ok: true, canRetryRelay: false });
          });
        },
      );

      upstreamReq.on("error", () => {
        if (deferErrorToFallback && !res.headersSent) {
          const canRetryRelay = bufferedBody !== null || !bodyChunkWritten;
          done({ ok: false, canRetryRelay });
          return;
        }
        if (!res.headersSent) {
          res.writeHead(502, {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
          });
          res.end(JSON.stringify({ error: "bad_gateway" }));
        } else if (!res.writableEnded) {
          res.destroy();
        }
        done({ ok: false, canRetryRelay: false });
      });

      const onClientClose = () => {
        if (!upstreamReq.destroyed && !res.writableEnded) {
          upstreamReq.destroy();
        }
      };
      res.once("close", onClientClose);

      if (bufferedBody !== null) {
        upstreamReq.end(bufferedBody.length > 0 ? bufferedBody : undefined);
      } else {
        req.on("data", (chunk) => {
          bodyChunkWritten = true;
          if (!upstreamReq.destroyed) {
            const ok = upstreamReq.write(chunk);
            if (!ok) req.pause();
          }
        });
        upstreamReq.on("drain", () => {
          if (!req.destroyed) req.resume();
        });
        req.on("end", () => {
          if (!upstreamReq.destroyed) upstreamReq.end();
        });
        req.on("error", () => {
          if (!upstreamReq.destroyed) upstreamReq.destroy();
        });
      }
    });
  }

  async #handleUpgradeRequest(req, clientSocket, head) {
    const route = splitGatewayRoute(req.url);
    const entry = route ? this.#gateways.get(route.gatewayId) : undefined;
    if (!route || !entry) {
      clientSocket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      clientSocket.destroy();
      return;
    }

    if (entry.directUrl) {
      await this.#bridgeUpgradeSocket({
        req, clientSocket, head,
        target: this.#targetFor(entry.directUrl, route.strippedPath),
        deferErrorToFallback: false,
      });
      return;
    }

    const bearer = extractBearerToken(req.headers.authorization);
    if (bearer) {
      entry.tunnelClient.setAuthToken(bearer);
    } else {
      try {
        const parsed = new URL(req.url, "http://127.0.0.1");
        const queryToken = parsed.searchParams.get("token")?.trim();
        if (queryToken) {
          entry.tunnelClient.setAuthToken(queryToken);
        }
      } catch {}
    }

    if (route.restPathname === RELAY_E2EE_WS_PATH) {
      await this.#bridgeUpgradeSocket({
        req,
        clientSocket,
        head,
        target: this.#targetFor(entry.upstreamUrl, route.relayPath),
        deferErrorToFallback: false,
      });
      return;
    }

    const tunnelPort = entry.tunnelClient.tunnelPort;
    if (tunnelPort !== null) {
      const ok = await this.#bridgeUpgradeSocket({
        req,
        clientSocket,
        head,
        target: {
          isP2p: true,
          protocol: "http:",
          hostname: "127.0.0.1",
          port: tunnelPort,
          path: route.strippedPath,
          hostHeader: `127.0.0.1:${tunnelPort}`,
        },
        deferErrorToFallback: true,
      });
      if (ok) return;
      void entry.tunnelClient.fastProbe();
    }

    if (!clientSocket.destroyed) {
      if (entry.relayE2ee.isEnabled()) {
        req.headers[DESKTOP_PROXY_HEADER] = "1";
        await entry.relayE2ee.bridgeWebSocket({
          req,
          clientSocket,
          head,
          innerPath: route.strippedPath,
        });
        return;
      }
      await this.#bridgeUpgradeSocket({
        req,
        clientSocket,
        head,
        target: this.#targetFor(entry.upstreamUrl, route.relayPath),
        deferErrorToFallback: false,
        onRelayWsCloseCode: (code) => {
          if (code === 4426) {
            entry.relayE2ee.markEnabled();
          }
        },
      });
    }
  }

  #bridgeUpgradeSocket({
    req,
    clientSocket,
    head,
    target,
    deferErrorToFallback,
    onRelayWsCloseCode,
  }) {
    return new Promise((resolve) => {
      let clientReceivedBytes = false;
      let settled = false;
      let sniffBuf = Buffer.alloc(0);
      let wsHeaderChecked = !onRelayWsCloseCode;
      let firstFrameChecked = !onRelayWsCloseCode;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      const upstreamSocket = target.protocol === "https:"
        ? tls.connect({
            host: target.hostname,
            port: target.port,
            servername: target.hostname,
          })
        : net.connect({ host: target.hostname, port: target.port });

      const connectEvent = target.protocol === "https:" ? "secureConnect" : "connect";
      upstreamSocket.once(connectEvent, () => {
        const lines = [`${req.method || "GET"} ${target.path} HTTP/1.1`];
        for (const [key, value] of Object.entries(req.headers)) {
          if (value === undefined) continue;
          const lower = key.toLowerCase();
          if (lower === "host" || lower === DESKTOP_PROXY_HEADER) continue;
          if (Array.isArray(value)) {
            for (const item of value) {
              lines.push(`${key}: ${item}`);
            }
          } else {
            lines.push(`${key}: ${value}`);
          }
        }
        lines.push(`Host: ${target.hostHeader}`);
        lines.push(`${DESKTOP_PROXY_HEADER}: 1`);
        lines.push("", "");
        upstreamSocket.write(lines.join("\r\n"));
        if (head && head.length > 0) {
          upstreamSocket.write(head);
        }
      });

      upstreamSocket.on("data", (chunk) => {
        clientReceivedBytes = true;
        if (!firstFrameChecked && onRelayWsCloseCode) {
          sniffBuf = Buffer.concat([sniffBuf, chunk]);
          if (!wsHeaderChecked) {
            const headerEnd = sniffBuf.indexOf("\r\n\r\n");
            if (headerEnd >= 0) {
              wsHeaderChecked = true;
              sniffBuf = sniffBuf.subarray(headerEnd + 4);
            } else if (sniffBuf.length > 32 * 1024) {
              firstFrameChecked = true;
              sniffBuf = Buffer.alloc(0);
            }
          }
          if (wsHeaderChecked && !firstFrameChecked && sniffBuf.length >= 4) {
            firstFrameChecked = true;
            const opcode = sniffBuf[0] & 0x0f;
            const len = sniffBuf[1] & 0x7f;
            if (opcode === 0x8 && len >= 2 && len <= 125) {
              onRelayWsCloseCode(sniffBuf.readUInt16BE(2));
            }
            sniffBuf = Buffer.alloc(0);
          }
        }
        if (!clientSocket.destroyed) {
          const ok = clientSocket.write(chunk);
          if (!ok) upstreamSocket.pause();
        }
        done(true);
      });

      clientSocket.on("drain", () => {
        if (!upstreamSocket.destroyed) upstreamSocket.resume();
      });
      clientSocket.on("data", (chunk) => {
        if (!upstreamSocket.destroyed) {
          const ok = upstreamSocket.write(chunk);
          if (!ok) clientSocket.pause();
        }
      });
      upstreamSocket.on("drain", () => {
        if (!clientSocket.destroyed) clientSocket.resume();
      });

      upstreamSocket.on("error", () => {
        if (!clientReceivedBytes && deferErrorToFallback) {
          done(false);
          return;
        }
        if (!clientSocket.destroyed) {
          clientSocket.destroy();
        }
        done(clientReceivedBytes);
      });

      upstreamSocket.on("close", () => {
        if (!clientReceivedBytes && deferErrorToFallback) {
          done(false);
          return;
        }
        if (!clientSocket.destroyed) {
          clientSocket.end();
        }
        done(clientReceivedBytes);
      });

      clientSocket.on("end", () => {
        if (!upstreamSocket.destroyed) upstreamSocket.end();
      });
      upstreamSocket.on("end", () => {
        if (!clientSocket.destroyed) clientSocket.end();
      });
      clientSocket.on("error", () => {
        if (!upstreamSocket.destroyed) upstreamSocket.destroy();
        done(clientReceivedBytes);
      });
      clientSocket.on("close", () => {
        if (!upstreamSocket.destroyed) upstreamSocket.destroy();
        done(clientReceivedBytes);
      });
    });
  }
}
