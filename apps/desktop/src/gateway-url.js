const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
const DIRECT_PATHS = new Set(["/", "/console", "/console/"]);
const LOCAL_PROXY_HOST = "127.0.0.1";
export const LOOPBACK_HOSTS = new Set([
  "127.0.0.1",
  "localhost",
  "::1",
  "[::1]",
  "[::ffff:7f00:1]",
]);

export function isLoopbackHost(hostname) {
  const normalized = String(hostname || "").trim().toLowerCase();
  if (!normalized) return false;
  if (LOOPBACK_HOSTS.has(normalized)) return true;
  return normalized.startsWith("127.");
}

export function isLoopbackUrl(rawValue) {
  const url = parseUrlInput(rawValue);
  if (!url) return false;
  return isLoopbackHost(url.hostname);
}
const RELAY_HOST = "relay.rcodex.org";
const RELAY_PATH_PATTERN = /^\/(gw-[a-f0-9]{16})(?:\/console)?\/?$/;
const SCHEME_PATTERN = /^[a-z][a-z\d+.-]*:\/\//i;

function parseUrlInput(rawValue) {
  if (rawValue instanceof URL) return rawValue;
  const text = String(rawValue ?? "").trim();
  if (!text) return null;
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

export function relayGatewayId(rawValue) {
  const url = parseUrlInput(rawValue);
  if (!url) return "";
  if (
    url.protocol !== "https:"
    || url.hostname !== RELAY_HOST
    || url.port
    || url.username
    || url.password
    || url.search
    || url.hash
  ) {
    return "";
  }
  return RELAY_PATH_PATTERN.exec(url.pathname)?.[1] || "";
}

export function parseLocalProxyGatewayOrigin(rawValue) {
  const url = parseUrlInput(rawValue);
  if (!url) return null;
  if (
    url.protocol !== "http:"
    || url.hostname !== LOCAL_PROXY_HOST
    || !url.port
    || url.username
    || url.password
    || url.search
    || url.hash
  ) {
    return null;
  }
  const port = Number(url.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    return null;
  }
  const gatewayId = RELAY_PATH_PATTERN.exec(url.pathname)?.[1] || "";
  if (!gatewayId) {
    return null;
  }
  const prefix = `/${gatewayId}`;
  return {
    gatewayId,
    origin: url.origin,
    prefix,
    baseOrigin: `${url.origin}${prefix}`,
  };
}

export function isLocalProxyGatewayOrigin(rawValue) {
  return Boolean(parseLocalProxyGatewayOrigin(rawValue));
}

export function normalizeGatewayOrigin(rawValue) {
  let value = String(rawValue ?? "").trim();
  if (!value) {
    throw new Error("请输入 Gateway 地址。");
  }
  if (!SCHEME_PATTERN.test(value)) {
    let relayCandidate;
    try {
      relayCandidate = new URL(`https://${value}`);
    } catch {
      throw new Error("Gateway 地址格式不正确。");
    }
    value = relayCandidate.hostname === RELAY_HOST
      ? `https://${value}`
      : `http://${value}`;
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Gateway 地址格式不正确。");
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new Error("Gateway 地址只支持 HTTP 或 HTTPS。");
  }
  if (url.username || url.password) {
    throw new Error("Gateway 地址不能包含用户名或密码。");
  }
  if (url.search) {
    throw new Error("Gateway 地址不能包含查询参数。");
  }
  if (url.hash) {
    throw new Error("Gateway 地址不能包含片段。");
  }

  if (url.hostname === RELAY_HOST) {
    const gatewayId = relayGatewayId(url);
    if (!gatewayId) {
      throw new Error("官方 Relay 地址必须使用 HTTPS 和有效的 Gateway ID。");
    }
    return `https://${RELAY_HOST}/${gatewayId}`;
  }

  if (!DIRECT_PATHS.has(url.pathname)) {
    throw new Error("只能填写 Gateway 根地址、Console 地址或官方 Relay 地址。");
  }
  return url.origin;
}

function resolveGatewayBase(baseUrl) {
  const localProxy = parseLocalProxyGatewayOrigin(baseUrl);
  if (localProxy) {
    return {
      webOrigin: localProxy.origin,
      routePrefix: localProxy.prefix,
      baseOrigin: localProxy.baseOrigin,
    };
  }
  const normalized = normalizeGatewayOrigin(baseUrl);
  const url = new URL(normalized);
  return {
    webOrigin: url.origin,
    routePrefix: relayGatewayId(url) ? url.pathname : "",
    baseOrigin: normalized,
  };
}

export function gatewayWebOrigin(baseUrl) {
  return resolveGatewayBase(baseUrl).webOrigin;
}

export function gatewayRoutePrefix(baseUrl) {
  return resolveGatewayBase(baseUrl).routePrefix;
}

export function gatewayStoragePartition(baseUrl) {
  const prefix = gatewayRoutePrefix(baseUrl);
  return prefix
    ? `persist:rcodex-console-relay-${prefix.slice(1)}`
    : "persist:rcodex-console";
}

export function isUrlWithinGatewayScope(targetUrl, baseUrl) {
  let target;
  try {
    target = new URL(targetUrl);
  } catch {
    return false;
  }
  if (!ALLOWED_PROTOCOLS.has(target.protocol)) {
    return false;
  }
  const scope = resolveGatewayBase(baseUrl);
  if (target.origin !== scope.webOrigin) {
    return false;
  }
  return !scope.routePrefix
    || target.pathname === scope.routePrefix
    || target.pathname.startsWith(`${scope.routePrefix}/`);
}

export function gatewayRouteUrl(baseUrl, route) {
  const normalized = resolveGatewayBase(baseUrl).baseOrigin;
  const suffix = String(route || "").startsWith("/") ? route : `/${route}`;
  return `${normalized}${suffix}`;
}

export function gatewayHealthUrl(baseUrl) {
  return gatewayRouteUrl(baseUrl, "/healthz");
}

export function gatewayConsoleUrl(baseUrl) {
  return gatewayRouteUrl(baseUrl, "/console");
}
