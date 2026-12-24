import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

const consoleSource = readConsoleCoreJs();
const quickPromptsSource = readFileSync(
  new URL("./console-assets/console-quick-prompts.js", import.meta.url),
  "utf8",
);
const combinedSource = consoleSource + "\n" + quickPromptsSource;

function sourceBetween(start: string, end: string): string {
  const startIndex = combinedSource.indexOf(start);
  const endIndex = combinedSource.indexOf(end, startIndex + start.length);
  assert.notEqual(startIndex, -1, `缺少源码起点：${start}`);
  assert.notEqual(endIndex, -1, `缺少源码终点：${end}`);
  return combinedSource.slice(startIndex, endIndex);
}

test("Console 后台会话刷新不覆盖当前输入草稿", () => {
  assert.match(consoleSource, /function projectSessionTabState\(tab\)/);
  assert.match(
    consoleSource,
    /function restoreSessionTab\(tab\)[\s\S]*?projectSessionTabState\(tab\)[\s\S]*?sessionPromptInput\.value = tab\.draft/,
  );

  const listRefresh = sourceBetween(
    "async function loadSessions(options = {})",
    "async function selectSession(sessionId, options = {})",
  );
  assert.match(
    listRefresh,
    /state\.selectedSessionId !== activeTab\.id[\s\S]*?restoreSessionTab\(activeTab\)/,
  );

  const detailRefresh = sourceBetween(
    "async function loadSessionTabData(sessionId, options = {})",
    "function cancelSessionRealtimeRender()",
  );
  assert.match(detailRefresh, /projectSessionTabRefreshState\(tab\)/);
  assert.match(
    consoleSource,
    /const SESSION_TAB_REFRESH_STATE_FIELDS = \[[\s\S]*?sessionEvents[\s\S]*?sessionTokenUsage[\s\S]*?\];/,
  );
  assert.doesNotMatch(detailRefresh, /restoreSessionTab\(tab\)/);
  assert.doesNotMatch(detailRefresh, /projectSessionTabState\(tab\)/);
});

test("Console 输入和快捷指令实时同步当前 Tab 草稿", () => {
  assert.match(
    consoleSource,
    /function handleSessionPromptInput\(\) \{[\s\S]*?tab\?\.id === state\.selectedSessionId[\s\S]*?tab\.draft = elements\.sessionPromptInput\.value;[\s\S]*?resizeSessionPromptInput\(\);/,
  );
  assert.match(
    consoleSource,
    /sessionPromptInput\.addEventListener\("input", (?:ctx\.)?handleSessionPromptInput\)/,
  );
  assert.doesNotMatch(
    consoleSource,
    /sessionPromptInput\.addEventListener\("input", (?:ctx\.)?resizeSessionPromptInput\)/,
  );

  const quickPrompt = sourceBetween(
    "function applySessionQuickPrompt(prompt)",
    "function normalizeSessionQuickPrompt(value)",
  );
  assert.match(quickPrompt, /dispatchEvent\(new Event\("input", \{ bubbles: true \}\)\)/);
  assert.doesNotMatch(quickPrompt, /resizeSessionPromptInput\(\)/);
});

test("Console 发送成功只清空发起会话的草稿和上下文", () => {
  const submit = sourceBetween(
    "async function submitSessionInput(event)",
    "async function interruptSelectedSession()",
  );

  assert.match(submit, /const submittedSessionId = session\.id;/);
  assert.match(submit, /const submittedTab = (?:ctx\.)?sessionTabFor\(submittedSessionId\);/);
  assert.match(
    submit,
    /const assistant = isAssistantSession\(session\);[\s\S]*?const pendingWorkspaceFileRefs = assistant[\s\S]*?\? \[\][\s\S]*?: state\.sessionPendingWorkspaceFileRefs\.slice\(\);/,
  );
  assert.match(submit, /submittedTab\.draft = "";/);
  assert.match(
    submit,
    /state\.selectedSessionId === submittedSessionId[\s\S]*?sessionPromptInput\.value = "";[\s\S]*?(?:ctx\.)?resetSessionPendingContext\(\)/,
  );

  const successBlock = submit.slice(submit.indexOf("await ctx.requestJson") >= 0 ? submit.indexOf("await ctx.requestJson") : submit.indexOf("await requestJson"));
  assert.ok(
    successBlock.indexOf('submittedTab.draft = "";')
      < (successBlock.indexOf("await ctx.loadSessions") >= 0 ? successBlock.indexOf("await ctx.loadSessions") : successBlock.indexOf("await loadSessions")),
    "成功提交应在会话刷新前清空发起 Tab 草稿",
  );
  const catchBlock = submit.slice(submit.indexOf("} catch (error)"));
  assert.doesNotMatch(catchBlock, /\.draft = ""|sessionPromptInput\.value = ""/);
});

test("Console 提交后立即显示乐观输入并在服务端回流时去重", () => {
  assert.match(
    consoleSource,
    /createOptimisticSessionInputEntry,[\s\S]*?mergeSessionSnapshotWithOptimisticInputs,[\s\S]*?reconcileOptimisticSessionInput/,
  );

  const detailRefresh = sourceBetween(
    "async function loadSessionTabData(sessionId, options = {})",
    "function cancelSessionRealtimeRender()",
  );
  assert.match(
    detailRefresh,
    /const latestLegacyEvents = mergeSessionSnapshotWithOptimisticInputs\([\s\S]*?tab\.events,[\s\S]*?workbench\.events\?\.events \|\| \[[\s\S]*?const latestEvents = timelinePage[\s\S]*?mergeAgentTimelineEntries\(latestLegacyEvents, tab\.agentTimeline\)[\s\S]*?tab\.events = latestEvents/,
  );

  const socketApply = sourceBetween(
    "function applySessionSocketMessage(tab, message)",
    "function openSessionSocket(sessionId)",
  );
  assert.match(
    socketApply,
    /reconcileOptimisticSessionInput\([\s\S]*?tab\.events,[\s\S]*?message,[\s\S]*?\)/,
  );
  assert.match(
    socketApply,
    /reconciledInput\.matched[\s\S]*?reconciledInput\.entries[\s\S]*?mergeSessionEventEntries/,
  );

  const submit = sourceBetween(
    "async function submitSessionInput(event)",
    "async function interruptSelectedSession()",
  );
  assert.match(submit, /const optimisticInputId =/);
  assert.match(submit, /createOptimisticSessionInputEntry\(/);
  assert.match(
    submit,
    /applyLatestSessionEventWindow\([\s\S]*?submittedTab,[\s\S]*?mergeSessionEventEntries\(submittedTab\.events, \[optimisticEntry\]\)/,
  );
  assert.match(submit, /scheduleSessionRealtimeRender\(submittedSessionId\)/);
  assert.match(
    submit,
    /updateOptimisticSessionInputAttachments\([\s\S]*?uploadedAttachments/,
  );
  const catchBlock = submit.slice(submit.indexOf("} catch (error)"));
  assert.match(catchBlock, /removeOptimisticSessionInput\(/);
  assert.doesNotMatch(catchBlock, /sessionPromptInput\.value = ""/);
});
