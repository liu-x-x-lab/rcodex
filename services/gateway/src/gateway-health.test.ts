import assert from "node:assert/strict";
import test from "node:test";
import { buildGatewayHealthResponse } from "./gateway-health.js";

test("Gateway 健康检查包含 Console 缓存使用的版本信息", () => {
  const result = buildGatewayHealthResponse(
    {
      gatewayName: "Home Gateway",
      gatewayVersion: "1.5.1",
    },
    () => new Date("2026-09-20T00:00:00.000Z"),
  );

  assert.deepEqual(result, {
    ok: true,
    gatewayName: "Home Gateway",
    gatewayVersion: "1.5.1",
    timestamp: "2026-09-20T00:00:00.000Z",
  });
});

test("Gateway 健康检查支持运行态 runningCommit 与 startedAt 印章透出", () => {
  const result = buildGatewayHealthResponse(
    {
      gatewayName: "Home Gateway",
      gatewayVersion: "1.5.52",
      runningCommit: "18ae4411",
      startedAt: "2026-12-04T04:11:00.000Z",
    },
    () => new Date("2026-12-04T04:12:00.000Z"),
  );

  assert.deepEqual(result, {
    ok: true,
    gatewayName: "Home Gateway",
    gatewayVersion: "1.5.52",
    timestamp: "2026-12-04T04:12:00.000Z",
    runningCommit: "18ae4411",
    startedAt: "2026-12-04T04:11:00.000Z",
  });
});
