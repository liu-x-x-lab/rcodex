import {
  NAVIGATION_ACTION,
  classifyNavigation,
} from "./navigation-policy.js";
import {
  gatewayRoutePrefix,
  gatewayWebOrigin,
} from "./gateway-url.js";
import { isPermissionAllowed } from "./security-policy.js";

function openExternalSafely(openExternal, targetUrl) {
  let target;
  try {
    target = new URL(targetUrl);
  } catch {
    return;
  }
  void Promise.resolve(openExternal(target.href)).catch(() => {});
}

export function installWebContentsSecurity(webContents, options) {
  const { openExternal } = options;
  const getGatewayOrigin = options.getGatewayOrigin
    || (() => options.gatewayOrigin || "");
  const getRelayOrigin = options.getRelayOrigin || (() => "");

  webContents.on("will-navigate", (event, targetUrl) => {
    const action = classifyNavigation(targetUrl, getGatewayOrigin(), {
      relayOrigin: getRelayOrigin(),
    });
    if (action === NAVIGATION_ACTION.ALLOW) return;

    event.preventDefault();
    if (action === NAVIGATION_ACTION.EXTERNAL) {
      openExternalSafely(openExternal, targetUrl);
    }
  });

  webContents.setWindowOpenHandler(({ url }) => {
    const action = classifyNavigation(url, getGatewayOrigin(), {
      relayOrigin: getRelayOrigin(),
    });
    // 安全的 HTTP/HTTPS 新窗口链接统一由系统浏览器承载，Electron 不创建子窗口。
    if (action !== NAVIGATION_ACTION.DENY) {
      openExternalSafely(openExternal, url);
    }
    return { action: "deny" };
  });
}

function permissionOrigin(webContents, details = {}, fallbackOrigin = "") {
  if (details.requestingUrl) return details.requestingUrl;
  if (details.requestingOrigin) return details.requestingOrigin;
  try {
    const fallbackUrl = new URL(fallbackOrigin);
    if (fallbackUrl.pathname && fallbackUrl.pathname !== "/") {
      return fallbackOrigin;
    }
    const pageUrl = webContents?.getURL?.() || "";
    if (pageUrl && new URL(pageUrl).origin === fallbackUrl.origin) {
      return pageUrl;
    }
  } catch {
    // 非法 URL 交由 isPermissionAllowed 拒绝。
  }
  return fallbackOrigin || webContents?.getURL?.() || "";
}

export function installConsoleSessionSecurity(session, options) {
  const getGatewayOrigin = options.getGatewayOrigin
    || (() => options.gatewayOrigin || "");

  session.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin, details) => (
      isPermissionAllowed(
        permission,
        permissionOrigin(webContents, details, requestingOrigin),
        getGatewayOrigin(),
      )
    ),
  );
  session.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      callback(isPermissionAllowed(
        permission,
        permissionOrigin(webContents, details),
        getGatewayOrigin(),
      ));
    },
  );
}

export function installCertificateRejection(app) {
  app.on(
    "certificate-error",
    (event, _webContents, _url, _error, _certificate, callback) => {
      event.preventDefault();
      callback(false);
    },
  );
}

export async function clearConsoleOriginStorage(session, previousOrigin) {
  if (!previousOrigin) return;
  const storages = ["cookies", "localstorage"];
  try {
    if (gatewayRoutePrefix(previousOrigin)) {
      // Relay Gateway 使用独立 Session，清理整个分区不会影响其他空间。
      await session.clearStorageData({ storages });
      return;
    }
    await session.clearStorageData({
      origin: gatewayWebOrigin(previousOrigin),
      storages,
    });
  } catch {
    // 已损坏的旧配置不应阻断空间删除，且不能退化为无范围清理。
  }
}
