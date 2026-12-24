import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { sessionComposerAction } from "./console-assets/console-session-composer.js";
import { imageFeedbackSubmission } from "./console-assets/console-image-feedback-model.js";
import { resolveConsoleProviderCapabilities } from "./console-assets/console-provider-capabilities.js";
import { buildSessionCreatePayload } from "./console-assets/console-session-type.js";
import { createOptimisticSessionInputEntry, reconcileOptimisticSessionInput,
  mergeSessionSnapshotWithOptimisticInputs } from "./console-assets/console-session-optimistic-input.js";
import { sessionMessageView } from "./console-assets/console-utils.js";
import { parseStartSessionBody } from "./session-create-request.js";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

const prompt = "\n    第一行\n\t第二行\n\n列A    列B  \n";
const source = readConsoleCoreJs();

test("Console 新建会话需求框默认没有模板空白，表单重置后仍为空", () => {
  const html = readFileSync(new URL("./console-assets/index.html", import.meta.url), "utf8");
  // textarea 标签之间的缩进也是默认值，首次打开和 form.reset() 都会带入。
  const field = html.match(/<textarea\b[^>]*\bid="sessionCreatePrompt"[^>]*>([\s\S]*?)<\/textarea>/);
  assert.ok(field, "新建会话需求框必须存在");
  assert.equal(field[1], "");
});

function originalFunction(from: string, to: string, name: string, context: Record<string, unknown>) {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, "真实函数边界必须存在");
  return runInNewContext(`${source.slice(start, end)}\n${name}`, { ...context, ctx: context });
}

function sender(status: string, text: string) {
  const requests: { path: string; prompt: string }[] = [];
  let interrupts = 0;
  const input = { value: text };
  const noop = () => {};
  const submit = originalFunction("async function submitSessionInput(event)",
    "async function interruptSelectedSession()", "submitSessionInput", {
      elements: { sessionPromptInput: input },
      state: { sessionActionLoading: false, sessionRuntimeConfigSaving: false,
        sessionPendingAttachments: [], sessionPendingWorkspaceFileRefs: [], selectedSessionId: "sample" },
      selectedSession: () => ({ id: "sample", status }),
      sessionComposerAction,
      imageFeedbackSubmission,
      canContinueSession: () => status === "completed",
      sessionProviderCapabilities: () => resolveConsoleProviderCapabilities({ provider: "codex" }),
      closeSessionContextMenu: noop,
      interruptSelectedSession: async () => { interrupts += 1; },
      sessionTabFor: () => null,
      isAssistantSession: () => false,
      renderSessionShell: noop,
      uploadConsoleSessionAttachments: async () => [],
      consoleE2eeTransport: { fetch: async () => ({}) },
      withConsoleBasePath: (path: string) => path,
      CONSOLE_BASE_PATH: "",
      requestJson: async (path: string, options: { body: string }) => {
        requests.push({ path, prompt: JSON.parse(options.body).prompt });
        return {};
      },
      resetSessionPendingContext: noop,
      resizeSessionPromptInput: noop,
      loadSessions: async () => {},
      loadSelectedSession: async () => {},
      renderSessionWorkbench: noop,
      showSessionNotice: (message: string) => { throw new Error(message); },
    });
  return { requests, input, submit: () => submit({ preventDefault: noop }), interrupts: () => interrupts };
}

for (const status of ["completed", "running", "starting"]) {
  test(`Console ${status} 发送保留原文全部空白`, async () => {
    const fixture = sender(status, prompt);
    await fixture.submit();
    assert.equal(fixture.requests.length, 1);
    assert.equal(fixture.requests[0].prompt, prompt);
    assert.equal(fixture.requests[0].path.endsWith(status === "completed" ? "/turns" : "/steer"), true);
    assert.equal(fixture.input.value, "");
  });
}

test("纯空白输入空闲时不发送，运行时仍中断", async () => {
  for (const status of ["completed", "running", "starting"]) {
    const fixture = sender(status, " \t\n  ");
    await fixture.submit();
    assert.equal(fixture.requests.length, 0);
    assert.equal(fixture.interrupts(), status === "completed" ? 0 : 1);
  }
});

test("Console 新建 payload 到 Gateway 解析保留原文，配置字段仍去除首尾空白", () => {
  for (const sessionType of ["development", "assistant"]) {
    const payload = buildSessionCreatePayload({ sessionType, prompt,
      workspacePath: " /tmp/project ", model: " model-a ", provider: " codex " });
    assert.equal(payload.prompt, prompt);
    const parsed = parseStartSessionBody(payload);
    assert.equal(parsed.prompt, prompt);
    assert.equal(parsed.runtimeConfig?.model, "model-a");
    if (sessionType === "development") assert.equal(parsed.workspacePath, "/tmp/project");
  }
});

test("Gateway 单独解析创建正文保留 CRLF 和首尾空白", () => {
  const text = prompt.replaceAll("\n", "\r\n");
  assert.equal(parseStartSessionBody({ prompt: text, workspacePath: "/tmp/project" }).prompt, text);
});

test("Gateway 创建继续拒绝缺失、非字符串及纯空白正文", () => {
  for (const value of [undefined, null, 123, {}, "", " \n\t\r\n"]) {
    assert.throws(() => parseStartSessionBody({ prompt: value, workspacePath: "/tmp/project" }), /prompt_required/);
  }
});

test("修改后发送保留首尾空白、选区和当前 Tab 草稿", () => {
  const selection: number[][] = [];
  const input = { value: "", focus: () => {}, setSelectionRange: (...args: number[]) => selection.push(args) };
  const tab = { id: "sample", draft: "" };
  const reuse = originalFunction("function reuseSessionMessageText(value)",
    "function renderSessionMessageActions(", "reuseSessionMessageText", {
      activeSessionTab: () => tab, state: { selectedSessionId: "sample" },
      elements: { sessionPromptInput: input }, resizeSessionPromptInput() {}, renderSessionComposerAction() {},
    });
  reuse(prompt);
  assert.equal(input.value, prompt);
  assert.equal(tab.draft, prompt);
  assert.deepEqual(selection, [[prompt.length, prompt.length]]);
  reuse(" \n\t");
  assert.equal(input.value, prompt, "纯空白内容不能覆盖草稿");
});

test("乐观输入仅确认完整原文，首尾空白不同的消息不能误合并", () => {
  const entry = createOptimisticSessionInputEntry({ id: "local", sessionId: "sample", prompt });
  const real = { type: "session-user-input", sessionId: "sample", timestamp: "2026-10-19T00:00:00Z", payload: { prompt } };
  const different = { ...real, payload: { prompt: prompt.trim() } };
  assert.equal(reconcileOptimisticSessionInput([entry], different).matched, false);
  assert.equal(mergeSessionSnapshotWithOptimisticInputs([entry], [{ message: different }]).length, 2);
  assert.equal(reconcileOptimisticSessionInput([entry], real).matched, true);
  assert.equal(mergeSessionSnapshotWithOptimisticInputs([entry], [{ message: real }]).length, 1);
  assert.equal(sessionMessageView(entry)?.text, prompt);
});
