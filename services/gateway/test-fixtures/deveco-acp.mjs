#!/usr/bin/env node
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import path from "node:path";

const [arg] = process.argv.slice(2);
const mode = process.argv.slice(3).find((value) => value !== "--skip-agreement") ?? "resume";
assert.equal(arg, "acp");
const cwd = process.cwd();
const trace = path.join(cwd, "acp-trace.jsonl");
let sessionId;
let waiting;
let nextPermissionId = 0;
let selectedModel = "model-a";
const hasModels = mode.startsWith("models");
const hasThought = hasModels || mode === "permissions";
const configuration = () => (hasModels || mode === "permissions") ? { configOptions: [
  { id: "model", name: "Model", category: "model", type: "select", currentValue: selectedModel,
    options: [{ group: "deveco", name: "DevEco Code", options: [
      { value: "model-a", name: "Model A" }, { value: "model-b", name: "Model B" },
    ] }] },
  ...(hasThought ? [{
    id: "thought_level", name: "Thinking Level", category: "thought_level", type: "select", currentValue: "high",
    options: [{ value: "low", name: "Low" }, { value: "high", name: "High" }, { value: "max", name: "Max" }],
  }] : []),
] } : {};
const modelsInfo = mode === "permissions" ? { availableModels: [
  { modelId: "model-a-low", name: "Model A (Low)" },
  { modelId: "model-a-high", name: "Model A (High)" },
  { modelId: "model-b-low", name: "Model B (Low)" },
  { modelId: "model-b-high", name: "Model B (High)" },
  { modelId: "model-a", name: "Model A" },
], currentModelId: "model-a-high" }
  : mode === "models-plain" ? { availableModels: [
    { modelId: "model-a", name: "Model A" },
    { modelId: "model-b", name: "Model B" },
  ], currentModelId: "model-a" } : undefined;

function record(method, params) {
  appendFileSync(trace, `${JSON.stringify({ pid: process.pid, method, params })}\n`);
}

function send(fields) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...fields })}\n`);
}

function reply(id, result) { send({ id, result }); }
function fail(id, code) { send({ id, error: { code, message: "fixture error" } }); }
function update(fields) {
  send({ method: "session/update", params: { sessionId, update: fields } });
}
function text(text) {
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
}

function finishCancelled() {
  if (mode === "ignore-cancel" || !waiting?.cancelReceived || waiting.permissionId !== undefined) return;
  reply(waiting.id, { stopReason: "cancelled" });
  waiting = undefined;
}

const reader = createInterface({ input: process.stdin, crlfDelay: Infinity });
reader.on("line", (line) => {
  const { id, method, params, result } = JSON.parse(line);
  switch (method) {
    case "initialize":
      // 通用 Profile 和 DevEco 共用夹具，分别严格核对各自声明的握手能力。
      assert.deepEqual(params.clientCapabilities, process.argv.includes("--skip-agreement")
        ? { session: {}, elicitation: { form: {} } }
        : { session: {} });
      assert.equal(process.env.GATEWAY_TOKEN, undefined);
      reply(id, {
        protocolVersion: mode === "wrong-version" ? 99 : 1,
        agentInfo: { name: "fixture-deveco", version: "1.0.0" },
        agentCapabilities: mode === "load" ? { loadSession: true }
          : mode === "none" ? {} : { loadSession: true,
            sessionCapabilities: { resume: {}, ...((hasModels || mode === "permissions") ? { close: {} } : {}) },
            ...(mode === "permissions" ? { promptCapabilities: { image: true, embeddedContext: true } } : {}) },
      });
      break;
    case "session/new":
      assert.equal(params.cwd, cwd);
      assert.deepEqual(params.mcpServers, []);
      if (mode === "auth") return fail(id, -32000);
      sessionId = randomUUID();
      record(method, { ...params, sessionId });
      if (mode === "models-hang-new") break;
      reply(id, { sessionId, ...configuration(), ...(modelsInfo ? { models: modelsInfo } : {}) });
      break;
    case "session/resume":
    case "session/load": {
      record(method, params);
      assert.equal(params.cwd, cwd);
      assert.deepEqual(params.mcpServers, []);
      const prior = readFileSync(trace, "utf8").trim().split("\n").map(JSON.parse)
        .find((entry) => entry.method === "session/new" && entry.params.sessionId === params.sessionId);
      assert.ok(prior && prior.pid !== process.pid);
      if (mode === "resume-fail") return fail(id, -32601);
      sessionId = params.sessionId;
      if (method === "session/load") text("old replay must not escape");
      reply(id, { ...configuration(), ...(modelsInfo ? { models: modelsInfo } : {}) });
      break;
    }
    case "session/close":
      assert.equal(params.sessionId, sessionId);
      record(method, params);reply(id, {});break;
    case "session/set_config_option": {
      record(method, params);
      assert.equal(params.sessionId, sessionId);
      assert.ok(["model", "thought_level"].includes(params.configId));
      if (params.configId === "model") assert.ok(["model-a", "model-b"].includes(params.value));
      if (params.configId === "thought_level") assert.ok(["low", "high", "max"].includes(params.value));
      if (mode === "models-reject") return fail(id, -32602);
      if (mode !== "models-unconfirmed") selectedModel = params.value;
      const respond = () => reply(id, configuration());
      if (mode === "models-delay") setTimeout(respond, 80); else respond();
      break;
    }
    case "session/prompt": {
      assert.equal(params.sessionId, sessionId);
      record(method, params);
      const prompt = params.prompt[0].text;
      if (prompt === "model-update") {
        selectedModel = "model-b";
        update({ sessionUpdate: "config_option_update", ...configuration() });
      }
      if (prompt === "disconnect") return process.exit(2);
      if (prompt === "oversize") return text("x".repeat(33 * 1024 * 1024));
      if (prompt === "stop-max-tokens") {
        reply(id, { stopReason: "max_tokens" });
        break;
      }
      if (prompt === "context-vs-turn-usage") {
        update({ sessionUpdate: "usage_update", used: 180_000, size: 1_000_000 });
        text("上下文快照与整轮累计分离");
        reply(id, {
          stopReason: "end_turn",
          usage: {
            inputTokens: 450_000,
            outputTokens: 50_000,
            cachedReadTokens: 2_500_000,
            cachedWriteTokens: 0,
            thoughtTokens: 10_000,
            totalTokens: 3_000_000,
          },
        });
        break;
      }
      if (prompt === "rich-reply") {
        update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "思考".repeat(3000) + "THOUGHT_TAIL" } });
        update({ sessionUpdate: "plan", entries: [{ content: "修改文件并验证", priority: "high", status: "in_progress" }] });
        update({ sessionUpdate: "usage_update", used: 1234, size: 10000 });
        update({ sessionUpdate: "tool_call", toolCallId: "edit", title: "修改文件", kind: "edit", status: "in_progress",
          content: [{ type: "diff", path: "example.txt", oldText: "before\n", newText: "after\n".repeat(1500) + "DIFF_TAIL\n" }] });
        update({ sessionUpdate: "tool_call_update", toolCallId: "edit", status: "completed" });
        update({ sessionUpdate: "tool_call", toolCallId: "shell", title: "运行检查", kind: "execute", status: "in_progress",
          rawInput: { command: "npm test", token: "NEVER_EXPOSE" },
          rawOutput: { stdout: "日志😀".repeat(30000) + "OUTPUT_TAIL", exitCode: 7 } });
        update({ sessionUpdate: "tool_call_update", toolCallId: "shell", status: "failed" });
        update({ sessionUpdate: "compaction_update", compactionId: "compact", status: "in_progress" });
        update({ sessionUpdate: "compaction_summary_chunk", compactionId: "compact", content: { type: "text", text: "摘要".repeat(3000) + "SUMMARY_TAIL" } });
        update({ sessionUpdate: "compaction_update", compactionId: "compact", status: "completed" });
        update({ sessionUpdate: "notice", severity: "info", title: "检查完成", description: "请查看检查结果" });
        text("已完成检查");
        reply(id, { stopReason: "end_turn", usage: { inputTokens: 10285, outputTokens: 20, cachedReadTokens: 0,
          cachedWriteTokens: 0, thoughtTokens: 18, totalTokens: 10305 } });
        break;
      }
      if (prompt === "too-many-updates") {
        for (let n = 0; n < 8193; n++) text("x");
        break;
      }
      if (prompt === "hang") { waiting = { id }; break; }
      text("reply ");
      if (prompt.startsWith("approval")) {
        const longCommand = `git add ${Array.from({ length: 45 }, (_, i) => `services/gateway/src/very-long-module-file-${i}.ts`).join(" ")} && git commit -m "功能：验证超长命令授权截断与放行"`;
        const toolCall = prompt === "approval-long-title"
          ? { toolCallId: "tool-1", title: longCommand, kind: "execute" }
          : { toolCallId: "tool-1", title: "Print fixture", kind: "execute" };
        // 无标题用例模拟真实 CLI：请求授权的工具此前没有带标题的 tool_call 状态，
        // 客户端无法还原摘要时应直接取消授权而不是挂起等待。
        update({ sessionUpdate: "tool_call",
          ...(prompt === "approval-no-title" ? { toolCallId: toolCall.toolCallId } : toolCall), status: "pending" });
        const permissionId = nextPermissionId++;
        waiting = {
          id,
          permissionId,
          hold: prompt === "approval-hold",
          secondPermission: prompt === "approval-two-step",
        };
        send({
          id: permissionId, method: "session/request_permission",
          params: { sessionId, toolCall: prompt === "approval-no-title" ? { toolCallId: toolCall.toolCallId } : toolCall, options: [
            { kind: "allow_always", optionId: "global-allow", name: "Always allow" },
            ...(prompt === "approval-unsafe" ? [] : [{ kind: "allow_once", optionId: "local-allow", name: "Allow once" }]),
            { kind: "reject_once", optionId: "local-deny", name: "Reject once" },
          ] },
        });
        break;
      }
      text(prompt);
      reply(id, { stopReason: "end_turn" });
      break;
    }
    case "session/cancel":
      assert.equal(params.sessionId, sessionId);
      record(method, params);
      if (waiting) {
        waiting.cancelReceived = true;
        finishCancelled();
      }
      break;
    case undefined:
      if (!waiting || id !== waiting.permissionId) break;
      record("permission-result", result);
      if (waiting.hold) {
        assert.deepEqual(result, { outcome: { outcome: "cancelled" } });
        waiting.permissionId = undefined;
        finishCancelled();
        break;
      }
      if (waiting.secondPermission) {
        waiting.secondPermission = false;
        const nextId = nextPermissionId++;
        waiting.permissionId = nextId;
        const secondTool = { toolCallId: "tool-2", title: "Second step command", kind: "execute" };
        update({ sessionUpdate: "tool_call", ...secondTool, status: "pending" });
        send({
          id: nextId,
          method: "session/request_permission",
          params: {
            sessionId,
            toolCall: secondTool,
            options: [
              { kind: "allow_always", optionId: "global-allow", name: "Always allow" },
              { kind: "allow_once", optionId: "local-allow", name: "Allow once" },
              { kind: "reject_once", optionId: "local-deny", name: "Reject once" },
            ],
          },
        });
        break;
      }
      update({ sessionUpdate: "tool_call_update", toolCallId: "tool-1",
        status: "in_progress", content: [{ type: "content", content: { type: "text", text: "fixture progress" } }] });
      update({ sessionUpdate: "tool_call_update", toolCallId: "tool-1",
        status: result.outcome.optionId === "local-allow" || result.outcome.optionId === "global-allow" ? "completed" : "failed" });
      text(result.outcome.optionId === "local-allow" || result.outcome.optionId === "global-allow" ? "allowed" : "continued after denial");
      reply(waiting.id, { stopReason: "end_turn" });
      waiting = undefined;
      break;
    default:
      fail(id, -32601);
  }
});
