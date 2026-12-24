import assert from "node:assert/strict";
import type http from "node:http";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import {
  allowsDesktopWorkerShutdown,
  createDesktopWorkerLifecycle,
  DESKTOP_WORKER_SHUTDOWN_PATH,
} from "./desktop-worker-lifecycle.js";
import { findDetachedWorkerGroups } from "./desktop-worker-process-groups.js";

test("Managed shutdown requires a loopback peer and the exact bearer token", () => {
  for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    assert.equal(allowsDesktopWorkerShutdown(address, "Bearer worker-test", "worker-test"), true);
  }
  assert.equal(allowsDesktopWorkerShutdown("192.0.2.19", "Bearer worker-test", "worker-test"), false);
  assert.equal(allowsDesktopWorkerShutdown("127.0.0.1", "Bearer other", "worker-test"), false);
  assert.equal(allowsDesktopWorkerShutdown("127.0.0.1", undefined, "worker-test"), false);
  assert.equal(allowsDesktopWorkerShutdown("127.0.0.1", "Bearer ", ""), false);
});

test("ordinary Gateway instances do not install the Desktop lifecycle", () => {
  assert.equal(createDesktopWorkerLifecycle({ host: "0.0.0.0", authToken: "test-token" }), null);
});

test("Managed lifecycle enforces independent control token and explicit LAN flag", () => {
  const baseEnv = {
    RCODEX_WORKER_MANAGED: "1",
    RCODEX_WORKER_WATCH_STDIN: "1",
    GATEWAY_AUTH_TOKEN: "business-token",
  };

  // 缺少 RCODEX_WORKER_CONTROL_TOKEN 时拒绝启动
  assert.throws(() =>
    createDesktopWorkerLifecycle(
      { host: "127.0.0.1", authToken: "business-token" },
      { env: baseEnv, stdin: new PassThrough(), onExit: () => {} },
    ),
  );

  // 控制密钥与业务 GATEWAY_AUTH_TOKEN 相同时拒绝启动
  assert.throws(() =>
    createDesktopWorkerLifecycle(
      { host: "127.0.0.1", authToken: "business-token" },
      {
        env: { ...baseEnv, RCODEX_WORKER_CONTROL_TOKEN: "business-token" },
        stdin: new PassThrough(),
        onExit: () => {},
      },
    ),
  );

  // 未开启 RCODEX_WORKER_ALLOW_LAN=1 时拒绝监听 0.0.0.0
  assert.throws(() =>
    createDesktopWorkerLifecycle(
      { host: "0.0.0.0", authToken: "business-token" },
      {
        env: { ...baseEnv, RCODEX_WORKER_CONTROL_TOKEN: "control-secret" },
        stdin: new PassThrough(),
        onExit: () => {},
      },
    ),
  );

  // 非法通配之外的地址仍然拒绝，即使开启了 LAN
  assert.throws(() =>
    createDesktopWorkerLifecycle(
      { host: "192.168.1.20", authToken: "business-token" },
      {
        env: {
          ...baseEnv,
          RCODEX_WORKER_ALLOW_LAN: "1",
          RCODEX_WORKER_CONTROL_TOKEN: "control-secret",
        },
        stdin: new PassThrough(),
        onExit: () => {},
      },
    ),
  );
});

test("Managed lifecycle allows 0.0.0.0 with RCODEX_WORKER_ALLOW_LAN=1 and isolates shutdown auth", async () => {
  const exitCodes: number[] = [];
  const stdin = new PassThrough();
  const lifecycle = createDesktopWorkerLifecycle(
    { host: "0.0.0.0", authToken: "business-token" },
    {
      env: {
        RCODEX_WORKER_MANAGED: "1",
        RCODEX_WORKER_WATCH_STDIN: "1",
        RCODEX_WORKER_ALLOW_LAN: "1",
        GATEWAY_AUTH_TOKEN: "business-token",
        RCODEX_WORKER_CONTROL_TOKEN: "control-secret",
      },
      stdin,
      onExit: (code) => {
        exitCodes.push(code);
      },
    },
  );
  assert.ok(lifecycle);

  const mockResponse = () => {
    let ended = false;
    return {
      statusCode: 0,
      end() {
        ended = true;
      },
      get ended() {
        return ended;
      },
    };
  };

  // 业务 token 不能触发 /internal/worker-shutdown（防止经 frp/局域网暴露）
  const businessAttempt = mockResponse();
  const handledBusiness = lifecycle.handleShutdownRoute(
    {
      method: "POST",
      socket: { remoteAddress: "127.0.0.1" },
      headers: { authorization: "Bearer business-token" },
    } as unknown as http.IncomingMessage,
    businessAttempt as unknown as http.ServerResponse,
    DESKTOP_WORKER_SHUTDOWN_PATH,
  );
  assert.equal(handledBusiness, true);
  assert.equal(businessAttempt.statusCode, 403);
  assert.deepEqual(exitCodes, []);

  // 独立控制密钥可触发退出
  const controlAttempt = mockResponse();
  const handledControl = lifecycle.handleShutdownRoute(
    {
      method: "POST",
      socket: { remoteAddress: "127.0.0.1" },
      headers: { authorization: "Bearer control-secret" },
    } as unknown as http.IncomingMessage,
    controlAttempt as unknown as http.ServerResponse,
    DESKTOP_WORKER_SHUTDOWN_PATH,
  );
  assert.equal(handledControl, true);
  assert.equal(controlAttempt.statusCode, 202);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(exitCodes, [0]);
  stdin.destroy();
});

test("macOS forced reap selects only process-group leaders descended from this worker", () => {
  const table = " 100 7 100\n101 100 100\n 102 101 102\n103 102 102\n104 102 104\n209 7 209\n210 209 210\n";
  assert.deepEqual(findDetachedWorkerGroups(table, 100), [102, 104]);
  assert.deepEqual(findDetachedWorkerGroups(table, 999), []);
});
