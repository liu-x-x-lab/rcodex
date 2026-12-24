import {
  gatewayRoutePrefix,
  gatewayWebOrigin,
  isUrlWithinGatewayScope,
} from "./gateway-url.js";

const ALLOWED_PERMISSIONS = new Set([
  "clipboard-sanitized-write",
  "clipboard-write",
]);

function parseHttpUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url;
  } catch {
    return null;
  }
}

export function isPermissionAllowed(permission, requestingOrigin, gatewayOrigin) {
  if (!ALLOWED_PERMISSIONS.has(String(permission || ""))) {
    return false;
  }
  const target = parseHttpUrl(requestingOrigin);
  if (!target) return false;
  try {
    if (target.origin !== gatewayWebOrigin(gatewayOrigin)) {
      return false;
    }
    const prefix = gatewayRoutePrefix(gatewayOrigin);
    if (!prefix || target.pathname === "/") {
      return true;
    }
    // 携带具体路径时必须严格落在当前 Gateway 代理/Relay 前缀下，防止跨空间越权。
    return isUrlWithinGatewayScope(target.href, gatewayOrigin);
  } catch {
    return false;
  }
}
