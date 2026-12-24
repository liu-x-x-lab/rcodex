import {
  gatewayWebOrigin,
  isUrlWithinGatewayScope,
} from "./gateway-url.js";

export const NAVIGATION_ACTION = Object.freeze({
  ALLOW: "allow",
  DENY: "deny",
  EXTERNAL: "external",
});

export function classifyNavigation(targetUrl, gatewayOrigin, options = {}) {
  let target;
  try {
    target = new URL(targetUrl);
  } catch {
    return NAVIGATION_ACTION.DENY;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return NAVIGATION_ACTION.DENY;
  }
  try {
    if (isUrlWithinGatewayScope(target.href, gatewayOrigin)) {
      return NAVIGATION_ACTION.ALLOW;
    }
    // Relay 与本地 P2P 代理均通过路径隔离 Gateway；同域但越过当前路径范围时必须直接阻止。
    if (target.origin === gatewayWebOrigin(gatewayOrigin)) {
      return NAVIGATION_ACTION.DENY;
    }
    if (options.relayOrigin && target.origin === gatewayWebOrigin(options.relayOrigin)) {
      return isUrlWithinGatewayScope(target.href, options.relayOrigin)
        ? NAVIGATION_ACTION.EXTERNAL
        : NAVIGATION_ACTION.DENY;
    }
    return NAVIGATION_ACTION.EXTERNAL;
  } catch {
    return NAVIGATION_ACTION.DENY;
  }
}
