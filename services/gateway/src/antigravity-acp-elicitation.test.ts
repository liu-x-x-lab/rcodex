import assert from "node:assert/strict";
import { spawn as nodeSpawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { CreateElicitationRequest } from "@agentclientprotocol/sdk";
import {
  buildAntigravityElicitationResponse,
  parseAntigravityElicitation,
} from "./antigravity-acp-elicitation.js";
import { AntigravityRuntimeClient } from "./antigravity-runtime-client.js";
import { ApprovalStore } from "./approval-store.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { InputRequestStore } from "./input-request-store.js";
import { GatewayPersistence } from "./persistence.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionProviderResolver } from "./session-provider-resolver.js";
import { SessionStore } from "./session-store.js";
import { InputRequestError } from "./structured-input.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

test("parseAntigravityElicitation 与 buildAntigravityElicitationResponse 正确处理 agy 成对 _other 与 const 映射", () => {
  const request: CreateElicitationRequest = {
    sessionId: "acp-sess-1",
    toolCallId: "call_123",
    mode: "form",
    message: "The agent has 2 questions.",
    requestedSchema: {
      type: "object",
      properties: {
        q1: {
          type: "string",
          title: "选择部署方式",
          oneOf: [
            { const: "1", title: "Docker" },
            { const: "2", title: "Systemd", description: "推荐生产环境" },
          ],
        },
        q1_other: {
          type: "string",
          title: "Other",
          description: "Optional free-form answer",
        },
        q2: {
          type: "array",
          title: "需要开启的功能",
          items: {
            anyOf: [
              { const: "1", title: "日志归档" },
              { const: "2", title: "自动告警" },
            ],
          },
        },
        q2_other: {
          type: "string",
          title: "Other",
          description: "Optional free-form answer",
        },
      },
    },
  };

  const parsed = parseAntigravityElicitation(request);
  assert.ok(parsed);
  assert.equal(parsed.questions.length, 2);
  assert.equal(parsed.questions[0]!.id, "q1");
  assert.equal(parsed.questions[0]!.isOther, true);
  assert.equal(parsed.questions[0]!.multiSelect, undefined);
  assert.deepEqual(parsed.questions[0]!.options, [
    { label: "Docker", description: "" },
    { label: "Systemd", description: "推荐生产环境" },
  ]);
  assert.equal(parsed.questions[1]!.id, "q2");
  assert.equal(parsed.questions[1]!.isOther, true);
  assert.equal(parsed.questions[1]!.multiSelect, true);

  // 预设单选 + 多选混合自定义文本。
  const accepted = buildAntigravityElicitationResponse(
    parsed,
    { q1: ["Systemd"], q2: ["日志归档", "监控大盘"] },
    [],
    false,
  );
  assert.deepEqual(accepted, {
    action: "accept",
    content: {
      q1: "2",
      q2: ["1"],
      q2_other: "监控大盘",
    },
  });

  // 单选走自定义“自己填写” + 第 2 题显式跳过。
  const withOther = buildAntigravityElicitationResponse(
    parsed,
    { q1: ["Kubernetes"] },
    ["q2"],
    false,
  );
  assert.deepEqual(withOther, {
    action: "accept",
    content: {
      q1_other: "Kubernetes",
    },
  });

  // 取消提问。
  assert.deepEqual(buildAntigravityElicitationResponse(parsed, {}, [], true), { action: "cancel" });
});

test("parseAntigravityElicitation 支持布尔/数值/纯文本并拦截非法模式与错误数字", () => {
  assert.equal(
    parseAntigravityElicitation({
      sessionId: "s1",
      mode: "url",
      elicitationId: "e1",
      url: "https://example.com",
      message: "open url",
    }),
    undefined,
  );

  const parsed = parseAntigravityElicitation({
    sessionId: "s1",
    mode: "form",
    message: "补充参数",
    requestedSchema: {
      type: "object",
      properties: {
        confirm: { type: "boolean", title: "确认继续？" },
        port: { type: "integer", title: "监听端口" },
        note: { type: "string", title: "备注" },
      },
    },
  });
  assert.ok(parsed);
  assert.equal(parsed.questions.length, 3);

  assert.throws(
    () => buildAntigravityElicitationResponse(parsed, { confirm: ["是"], port: ["abc"], note: ["ok"] }, [], false),
    (err: unknown) => err instanceof InputRequestError && err.statusCode === 400,
  );

  const ok = buildAntigravityElicitationResponse(
    parsed,
    { confirm: ["是"], port: ["8787"], note: ["生产端口"] },
    [],
    false,
  );
  assert.deepEqual(ok, {
    action: "accept",
    content: { confirm: true, port: 8787, note: "生产端口" },
  });
});

test("Antigravity 会话支持 ACP elicitation/create 选择提问、回传答案与取消", async (t) => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "rcodex-agy-elic-")));
  let runtime: AntigravityRuntimeClient | undefined;
  t.after(async () => {
    try { await runtime?.shutdown(); }
    finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  });
  const workspace = path.join(dir, "workspace");
  mkdirSync(workspace, { recursive: true });
  const dataDir = path.join(dir, "data");
  const scriptPath = path.join(dir, "fake-agy-elic.mjs");

  writeFileSync(
    scriptPath,
    `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
let seenElicitationCap = false;
let pendingPromptId = null;
let sessionId = "acp-elic-sess";
let round = 0;

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\\n");
}

rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    seenElicitationCap = Boolean(msg.params?.clientCapabilities?.elicitation?.form);
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "Fake Agy", version: "1.5.20" },
        agentCapabilities: { sessionCapabilities: { resume: {}, close: {} } },
      },
    });
    return;
  }
  if (msg.method === "session/new" || msg.method === "session/resume") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId, configOptions: [] } });
    return;
  }
  if (msg.method === "session/prompt") {
    round += 1;
    pendingPromptId = msg.id;
    if (!seenElicitationCap) {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: "missing elicitation capability" } });
      return;
    }
    send({
      jsonrpc: "2.0",
      id: "elic-" + round,
      method: "elicitation/create",
      params: {
        sessionId,
        toolCallId: "call-q-" + round,
        mode: "form",
        message: "请选择方案",
        requestedSchema: {
          type: "object",
          properties: {
            q1: {
              type: "string",
              title: "目标框架",
              oneOf: [
                { const: "1", title: "React" },
                { const: "2", title: "Vue" },
              ],
            },
            q1_other: { type: "string", title: "Other" },
          },
        },
      },
    });
    return;
  }
  if (msg.id && String(msg.id).startsWith("elic-")) {
    const text = "RECEIVED:" + JSON.stringify(msg.result);
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
      },
    });
    send({ jsonrpc: "2.0", id: pendingPromptId, result: { stopReason: "end_turn" } });
  }
});
`,
    "utf8",
  );

  runtime = new AntigravityRuntimeClient({
    cwd: dir,
    command: "agy",
    spawn: (_cmd, _args, options) => nodeSpawn(process.execPath, [scriptPath], options),
  });

  const config = {
    ...loadGatewayConfig({}),
    dataDir,
    allowedFilesystemRoots: [dir],
  };
  const persistence = new GatewayPersistence(dataDir);
  const sessionStore = new SessionStore(persistence.loadSessions(), (list) => persistence.saveSessions(list));
  const approvalStore = new ApprovalStore(
    persistence.loadApprovals(),
    persistence.loadApprovalRules(),
    (id, requests) => persistence.saveApprovalsBySession(id, requests),
  );
  const historyStore = new SessionHistoryStore({
    loadSessionHistorySnapshot: (id, limit, cursor) => persistence.loadSessionHistorySnapshot(id, limit, cursor),
    flushSessionHistory: (id) => persistence.flushSessionHistory(id),
    deleteSessionHistory: (id) => persistence.deleteSessionHistory(id),
  }, (id, entry) => persistence.appendSessionHistory(id, entry));
  const providers = new UnifiedProviderConfigService(persistence);
  const agyProvider = providers.create({ type: "antigravity", displayName: "Antigravity CLI", enabled: true });

  const manager = new CodexSessionManager(
    config,
    sessionStore,
    approvalStore,
    new InputRequestStore(),
    historyStore,
    {
      onNotification() {},
      onServerRequest() {},
      respond: async () => {},
    } as never,
    undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    {
      antigravityClient: runtime,
      providerResolver: new SessionProviderResolver(providers),
    },
  );

  const outputChunks: string[] = [];
  let requestedId = "";
  const inputArrived = new Promise<void>((resolve) => {
    const unsubscribe = manager.onSessionEvent((event) => {
      if (event.type === "input-requested" && event.payload.request.status === "pending") {
        requestedId = event.payload.request.id;
        unsubscribe();
        resolve();
      }
    });
  });
  manager.onSessionEvent((event) => {
    if (event.type === "session-output" && event.payload.chunk) {
      outputChunks.push(event.payload.chunk);
    }
  });

  const session = await manager.startSession({
    workspacePath: workspace,
    prompt: "帮我选型",
    provider: "antigravity",
    providerConfigId: agyProvider.id,
  });

  await inputArrived;
  assert.ok(requestedId);
  assert.equal(manager.getSessionById(session.id)?.status, "waiting-approval");

  const resolved = await manager.resolveInputRequest(session.id, requestedId, { q1: ["Vue"] });
  assert.equal(resolved?.status, "submitted");

  const finished = await manager.waitForSessionTerminal(session.id, 10_000);
  assert.equal(finished.status, "completed");
  assert.ok(
    outputChunks.join("").includes('RECEIVED:{"action":"accept","content":{"q1":"2"}}'),
    `unexpected output: ${outputChunks.join("")}`,
  );

  // 第二轮测试“取消提问”走 { action: "cancel" }。
  outputChunks.length = 0;
  let cancelRequestId = "";
  const secondArrived = new Promise<void>((resolve) => {
    const unsubscribe = manager.onSessionEvent((event) => {
      if (event.type === "input-requested" && event.payload.request.id !== requestedId) {
        cancelRequestId = event.payload.request.id;
        unsubscribe();
        resolve();
      }
    });
  });
  await manager.continueSession({ sessionId: session.id, prompt: "再问一次" });
  await secondArrived;

  const cancelled = await manager.resolveInputRequest(session.id, cancelRequestId, {}, { cancel: true });
  assert.equal(cancelled?.status, "cancelled");
  const finishedSecond = await manager.waitForSessionTerminal(session.id, 10_000);
  assert.equal(finishedSecond.status, "completed");
  assert.ok(
    outputChunks.join("").includes('RECEIVED:{"action":"cancel"}'),
    `unexpected cancel output: ${outputChunks.join("")}`,
  );
});
