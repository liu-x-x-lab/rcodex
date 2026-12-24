import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import {
  clearConsoleOriginStorage,
  installCertificateRejection,
  installConsoleSessionSecurity,
  installWebContentsSecurity,
} from "../src/electron-security.js";

function navigationEvent() {
  return {
    prevented: false,
    preventDefault() {
      this.prevented = true;
    },
  };
}

test("外部导航交给系统浏览器，危险协议只阻止", async () => {
  const webContents = new EventEmitter();
  let windowOpenHandler;
  webContents.setWindowOpenHandler = (handler) => {
    windowOpenHandler = handler;
  };
  const opened = [];

  installWebContentsSecurity(webContents, {
    gatewayOrigin: "https://code.example.com",
    openExternal: async (url) => opened.push(url),
  });

  const externalEvent = navigationEvent();
  webContents.emit("will-navigate", externalEvent, "https://docs.example.com/help");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(externalEvent.prevented, true);
  assert.deepEqual(opened, ["https://docs.example.com/help"]);

  const dangerousEvent = navigationEvent();
  webContents.emit("will-navigate", dangerousEvent, "javascript:alert(1)");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(dangerousEvent.prevented, true);
  assert.equal(opened.length, 1);

  assert.deepEqual(windowOpenHandler({
    url: "https://code.example.com/console/downloads/tool.zip",
  }), {
    action: "deny",
  });
  assert.deepEqual(windowOpenHandler({ url: "https://outside.example.com" }), {
    action: "deny",
  });
  assert.deepEqual(windowOpenHandler({ url: "file:///tmp/secret.txt" }), {
    action: "deny",
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(opened, [
    "https://docs.example.com/help",
    "https://code.example.com/console/downloads/tool.zip",
    "https://outside.example.com/",
  ]);
});

test("主窗口导航策略跟随当前活动 Gateway", () => {
  const webContents = new EventEmitter();
  webContents.setWindowOpenHandler = () => {};
  let activeOrigin = "https://code.example.com";
  installWebContentsSecurity(webContents, {
    getGatewayOrigin: () => activeOrigin,
    openExternal: async () => {},
  });

  const first = navigationEvent();
  webContents.emit("will-navigate", first, "https://code.example.com/console/sessions");
  assert.equal(first.prevented, false);

  activeOrigin = "https://home.example.com";
  const second = navigationEvent();
  webContents.emit("will-navigate", second, "https://home.example.com/console/sessions");
  assert.equal(second.prevented, false);

  const stale = navigationEvent();
  webContents.emit("will-navigate", stale, "https://code.example.com/console/sessions");
  assert.equal(stale.prevented, true);

  activeOrigin = "https://relay.rcodex.org/gw-1234567890abcdef";
  const relayCurrent = navigationEvent();
  webContents.emit(
    "will-navigate",
    relayCurrent,
    "https://relay.rcodex.org/gw-1234567890abcdef/console/sessions",
  );
  assert.equal(relayCurrent.prevented, false);

  const relayOther = navigationEvent();
  webContents.emit(
    "will-navigate",
    relayOther,
    "https://relay.rcodex.org/gw-fedcba0987654321/console",
  );
  assert.equal(relayOther.prevented, true);
});

test("Console session 只允许当前活动 Gateway 同源剪贴板写入", () => {
  const handlers = {};
  const session = {
    setPermissionCheckHandler(handler) {
      handlers.check = handler;
    },
    setPermissionRequestHandler(handler) {
      handlers.request = handler;
    },
  };

  let activeOrigin = "https://code.example.com";
  installConsoleSessionSecurity(session, { getGatewayOrigin: () => activeOrigin });

  assert.equal(
    handlers.check(null, "clipboard-sanitized-write", "https://code.example.com"),
    true,
  );
  assert.equal(handlers.check(null, "media", "https://code.example.com"), false);

  let allowed;
  handlers.request(
    { getURL: () => "https://code.example.com/console" },
    "clipboard-write",
    (value) => {
      allowed = value;
    },
    { requestingUrl: "https://code.example.com/console" },
  );
  assert.equal(allowed, true);

  handlers.request(
    { getURL: () => "https://evil.example.com" },
    "clipboard-write",
    (value) => {
      allowed = value;
    },
    { requestingUrl: "https://evil.example.com" },
  );
  assert.equal(allowed, false);

  activeOrigin = "https://home.example.com";
  assert.equal(
    handlers.check(null, "clipboard-sanitized-write", "https://home.example.com"),
    true,
  );
  assert.equal(
    handlers.check(null, "clipboard-sanitized-write", "https://code.example.com"),
    false,
  );

  activeOrigin = "https://relay.rcodex.org/gw-1234567890abcdef";
  assert.equal(
    handlers.check(null, "clipboard-sanitized-write", "https://relay.rcodex.org"),
    true,
  );

  activeOrigin = "http://127.0.0.1:48787/gw-1234567890abcdef";
  assert.equal(
    handlers.check(
      { getURL: () => "http://127.0.0.1:48787/gw-1234567890abcdef/console" },
      "clipboard-sanitized-write",
      "http://127.0.0.1:48787/",
    ),
    true,
  );
  assert.equal(
    handlers.check(
      { getURL: () => "http://127.0.0.1:48787/gw-fedcba0987654321/console" },
      "clipboard-sanitized-write",
      "http://127.0.0.1:48787/",
    ),
    false,
  );
});

test("证书错误始终拒绝", () => {
  const app = new EventEmitter();
  installCertificateRejection(app);
  const event = navigationEvent();
  let result = true;

  app.emit(
    "certificate-error",
    event,
    {},
    "https://code.example.com",
    "ERR_CERT_DATE_INVALID",
    {},
    (value) => {
      result = value;
    },
  );

  assert.equal(event.prevented, true);
  assert.equal(result, false);
});

test("删除 Gateway 时按直连 origin 或 Relay 独立分区清理 Console 存储", async () => {
  const calls = [];
  const session = {
    async clearStorageData(options) {
      calls.push(options);
    },
  };

  await clearConsoleOriginStorage(session, "https://old.example.com");
  await clearConsoleOriginStorage(
    session,
    "https://relay.rcodex.org/gw-1234567890abcdef",
  );
  await clearConsoleOriginStorage(session, "");

  assert.deepEqual(calls, [
    {
      origin: "https://old.example.com",
      storages: ["cookies", "localstorage"],
    },
    {
      storages: ["cookies", "localstorage"],
    },
  ]);
});
