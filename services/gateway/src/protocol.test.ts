import assert from "node:assert/strict";
import test from "node:test";
import { createGatewayProtocolCapabilities } from "./codex-runtime-capabilities.js";
import {
  EXTENSION_CENTER_HTTP_ROUTES,
  SERVER_MESSAGE_TYPES,
} from "./protocol.js";

test("协议公开日常助手运行能力", () => {
  assert.deepEqual(
    createGatewayProtocolCapabilities({
      supported: true,
      reason: null,
      codexVersion: "0.147.0",
    }),
    {
      assistantSessions: {
        supported: true,
        reason: null,
        codexVersion: "0.147.0",
      },
      agentTimeline: {
        version: 1,
        live: true,
        history: "session-timeline",
        content: "session-content",
        maxPageItems: 200,
        contentPageBytes: 256 * 1024,
        contentDownload: true,
      },
    },
  );
});

test("协议声明统一 Agent 时间线与 BotGroup/TaskBot 增量通知", () => {
  assert.equal(SERVER_MESSAGE_TYPES.includes("session-timeline"), true);
  assert.equal(SERVER_MESSAGE_TYPES.includes("botgroup-update"), true);
  assert.equal(SERVER_MESSAGE_TYPES.includes("taskbot-update"), true);
});

test("协议声明统一扩展中心并保留 Codex 兼容路由", () => {
  assert.deepEqual(EXTENSION_CENTER_HTTP_ROUTES, [
    "/extensions/sources",
    "/extensions/sources/:sourceId/:category",
  ]);
});
