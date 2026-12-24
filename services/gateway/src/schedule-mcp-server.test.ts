import assert from "node:assert/strict";
import test from "node:test";
import {
  loadScheduleMcpEnvironment,
  SCHEDULE_MCP_TOOLS,
  ScheduleInternalClient,
} from "./schedule-mcp-server.js";

test("rcodex_schedule 暴露十个有界结构化操作", () => {
  assert.deepEqual(
    SCHEDULE_MCP_TOOLS.map((tool) => tool.name),
    [
      "create_schedule_draft",
      "update_schedule_draft",
      "pause_schedule_draft",
      "resume_schedule_draft",
      "delete_schedule_draft",
      "run_schedule_once_draft",
      "list_schedules",
      "get_schedule",
    "list_notification_channels",
    "list_schedule_options",
    ],
  );
  for (const tool of SCHEDULE_MCP_TOOLS) {
    assert.equal(tool.inputSchema.type, "object");
    assert.equal(tool.inputSchema.additionalProperties, false);
  }
  assert.deepEqual(
    SCHEDULE_MCP_TOOLS.find((tool) => tool.name === "create_schedule_draft")
      ?.inputSchema.required,
    ["input"],
  );
  const createInput = SCHEDULE_MCP_TOOLS.find(
    (tool) => tool.name === "create_schedule_draft",
  )?.inputSchema.properties?.input as {
    properties?: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
  assert.equal(createInput.additionalProperties, false);
  assert.deepEqual(createInput.required, [
    "name",
    "executionMode",
    "trigger",
    "prompt",
  ]);
  assert.deepEqual(
    Object.keys(createInput.properties ?? {}),
    [
      "name",
      "description",
      "executionMode",
      "trigger",
      "prompt",
      "deliveryMode",
      "workspacePath",
      "targetSessionId",
      "targetBotId",
      "targetGroupId",
      "targetMentions",
      "skillName",
      "providerConfigId",
      "notificationMode",
      "model",
      "reasoningEffort",
      "serviceTier",
      "permissionMode",
      "notificationChannelIds",
      "notifyOnFailure",
      "notificationSummaryMaxChars",
      "maxRuntimeSeconds",
      "maxHeartbeatWaitSeconds",
      "maxConsecutiveFailures",
      "expiresAt",
    ],
  );
  const createProperties = createInput.properties as Record<string, {
    minimum?: number;
    maximum?: number;
  }>;
  assert.equal(createProperties.maxHeartbeatWaitSeconds?.minimum, 30);
  assert.equal(createProperties.maxHeartbeatWaitSeconds?.maximum, 3_600);
  assert.equal(createProperties.maxConsecutiveFailures?.minimum, 1);
  assert.equal(createProperties.maxConsecutiveFailures?.maximum, 10);
  assert.deepEqual(
    (createInput.properties?.deliveryMode as { enum?: string[] })?.enum,
    ["source_session", "isolated"],
  );

  for (const tool of SCHEDULE_MCP_TOOLS) {
    const readOnly = tool.name === "list_schedules"
      || tool.name === "get_schedule"
      || tool.name === "list_notification_channels"
      || tool.name === "list_schedule_options";
    assert.equal(tool.annotations?.readOnlyHint, readOnly);
    assert.equal(tool.annotations?.destructiveHint, false);
    assert.equal(tool.annotations?.openWorldHint, false);
  }
});

test("MCP 内部请求固定携带启动 token 和来源会话", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const client = new ScheduleInternalClient({
    internalUrl: "http://127.0.0.1:8787/internal/schedule-tools",
    token: "launch-token",
    sourceSessionId: "session-a",
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify({ ok: true, result: { total: 0 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  const result = await client.call("list_schedules", {
    limit: 20,
    sourceSessionId: "spoofed-session",
  });

  assert.deepEqual(result, { total: 0 });
  assert.equal(calls[0]?.url, "http://127.0.0.1:8787/internal/schedule-tools");
  assert.equal(
    new Headers(calls[0]?.init.headers).get("authorization"),
    "Bearer launch-token",
  );
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), {
    operation: "list_schedules",
    sourceSessionId: "session-a",
    arguments: {
      limit: 20,
      sourceSessionId: "spoofed-session",
    },
  });
});

test("MCP 启动环境拒绝缺少凭据和非 loopback 地址", () => {
  assert.throws(
    () => loadScheduleMcpEnvironment({
      RCODEX_SCHEDULE_INTERNAL_URL: "http://127.0.0.1:8787/internal/schedule-tools",
      RCODEX_SCHEDULE_SESSION_ID: "session-a",
    }),
    /schedule_mcp_token_required/,
  );
  assert.throws(
    () => loadScheduleMcpEnvironment({
      RCODEX_SCHEDULE_INTERNAL_URL: "https://gateway.example.com/internal/schedule-tools",
      RCODEX_SCHEDULE_INTERNAL_TOKEN: "token",
      RCODEX_SCHEDULE_SESSION_ID: "session-a",
    }),
    /schedule_mcp_loopback_required/,
  );
});
