import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { AssistantApiSessionService } from "./assistant-api-session-service.js";
import { AssistantSessionRuntime } from "./assistant-session-runtime.js";
import { AssistantApiTools } from "./assistant-api-tools.js";
import { SessionStore } from "./session-store.js";
import { SessionHistoryStore } from "./session-history.js";
import type { OpenAiCompatibleProviderConfig } from "./provider-config.js";
import type { RemoteSession } from "./session.js";
import { reconciliationTarget } from "./codex-session-reconciliation.js";
import { sessionMessageViews } from "./console-assets/console-utils.js";
import { ScheduleExecutor } from "./schedule-executor.js";
import { ScheduleStore } from "./schedule-store.js";
import { parseScheduleInput } from "./schedule.js";
import type { GatewayMemoryRuntime, MemoryTurnContext, PreparedMemory } from "./gateway-memory-types.js";

const provider: OpenAiCompatibleProviderConfig = { id: "grok-test", type: "openai-compatible", providerName: "grok",
  displayName: "Grok", enabled: true, baseUrl: "https://example.invalid/v1", apiKey: "secret", models: ["grok-4.7"],
  defaultModel: "grok-4.7", modelsSource: "manual", updatedAt: "", order: 0 };
const session: RemoteSession = { id: "assistant-test", sessionType: "assistant", provider: "codex", providerConfigId: provider.id,
  title: "test", workspacePath: "", status: "completed", command: "", args: [], prompt: "hello", createdAt: "", lastUpdatedAt: "" };
function reply(text: string, output?: unknown[]): Response {
  const events = [{ type: "response.output_text.delta", delta: text }, { type: "response.completed", response: {
    status: "completed", output: output ?? [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }],
  } }];
  return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""));
}
async function settled(store: SessionStore, id = session.id): Promise<RemoteSession> {
  for (let i = 0; i < 200; i++) {
    const current = store.getSessionById(id)!;
    if (["completed", "failed", "cancelled"].includes(current.status)) return current;
    await setTimeout(5);
  }
  throw new Error("session did not settle");
}
async function fixture(t: import("node:test").TestContext, fetch: typeof globalThis.fetch, callSchedule?: ConstructorParameters<typeof AssistantApiTools>[0]["callSchedule"], search?: ConstructorParameters<typeof AssistantApiTools>[0]["search"]) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "assistant-api-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new SessionStore([session]); const history = new SessionHistoryStore();
  const files = new AssistantSessionRuntime(dir); await files.ensureWorkspace(session.id);
  const tools = new AssistantApiTools({ memoryRoot: path.join(dir, "memory"), callSchedule, search });
  const options = { sessions: store, history, files, tools, fetch,
    emit: (message: import("./protocol.js").ServerMessage) => { if (message.sessionId) history.append(message.sessionId, message); } };
  return { service: new AssistantApiSessionService(options), options, store, history, files, tools };
}

test("时效问题先检索，未检索的编造正文不对外展示；继续可复用资料", async (t) => {
  let requests = 0, searches = 0;
  const bodies: any[] = [];
  const f = await fixture(t, async (_url, init) => {
    const body = JSON.parse(String(init?.body)); bodies.push(body);
    assert.ok(body.tools.some((tool: any) => tool.name === "web_search"));
    if (++requests === 1) return reply("未查询却声称最新上涨10%");
    if (requests === 2) return reply("", [{ type: "function_call", name: "web_search", call_id: "search-1", arguments: '{"query":"yesterday market"}' }]);
    return reply("已根据资料整理。https://source.test/news");
  }, undefined, async () => { searches++; return { content: [{ type: "text", text: "Title: News\nURL: https://source.test/news\nEvidence" }] }; });
  await f.service.start(session, provider, "分析昨天的美股市场信息");
  const finished = await settled(f.store);
  assert.equal(finished.status, "completed"); assert.equal(searches, 1); assert.equal(requests, 3);
  assert.ok(!JSON.stringify(f.history.listRecentEntries(session.id, 200)).includes("未查询却声称"));
  const restored = new AssistantApiSessionService(f.options);
  await restored.start(finished, provider, "继续");
  assert.equal((await settled(f.store)).status, "completed");
  assert.equal(searches, 1); assert.match(bodies.at(-1).instructions, /source\.test\/news/);
  const evidencePath = path.join(f.files.workspacePath(session.id), "search-evidence.json");
  const saved = JSON.parse(await fs.readFile(evidencePath, "utf8"));
  saved.entries.forEach((entry: any) => { entry.searchedAt = new Date(Date.now() - 60 * 60_000).toISOString(); });
  await fs.writeFile(evidencePath, JSON.stringify(saved));
  await restored.start(f.store.getSessionById(session.id)!, provider, "继续");
  const stale = await settled(f.store);
  assert.equal(stale.status, "failed"); assert.equal(stale.assistantTurnResult?.reusedSearchCount, 0);
  await restored.start(stale, provider, "分析今天的美股市场信息");
  assert.equal((await settled(f.store)).status, "failed");
  assert.doesNotMatch(bodies.at(-1).instructions, /source\.test\/news/);
});

test("真正空响应仅恢复一次，定时执行上下文明确且结果只完成一次", async (t) => {
  let requests = 0;
  const f = await fixture(t, async (_url, init) => {
    assert.match(JSON.parse(String(init?.body)).instructions, /已经安排好的定时任务/);
    return ++requests === 1 ? reply("") : reply("本次整理完成");
  });
  await f.service.start({ ...session, scheduleId: "daily", scheduleRunId: "run", scheduleToolsEnabled: false }, provider, "整理以下文字");
  assert.equal((await settled(f.store)).status, "completed"); assert.equal(requests, 2);
  const f2 = await fixture(t, async () => reply(""));
  await f2.service.start(session, provider, "你好");
  assert.equal((await settled(f2.store)).status, "failed");
  const failures = f2.history.listRecentEntries(session.id, 50).filter((e) => e.message.type === "session-output" && e.message.payload.eventType === "error");
  assert.equal(failures.length, 1); assert.match(JSON.stringify(failures[0]), /assistant_empty_response/);
});

test("不检索和无来源失败最多纠正一次，问候及禁网不触发搜索", async (t) => {
  for (const mode of ["missing", "failed", "offline", "greeting"]) {
    let requests = 0, searches = 0;
    const f = await fixture(t, async (_url, init) => {
      const body = JSON.parse(String(init?.body)); requests++;
      if (mode === "offline") assert.equal(body.tools, undefined);
      if (mode === "failed" && requests === 1) return reply("", [{ type: "function_call", name: "web_search", call_id: "search", arguments: '{"query":"today"}' }]);
      return reply("回答");
    }, undefined, async () => { searches++; return { isError: true, content: [{ type: "text", text: "搜索失败 https://error.test" }] }; });
    await f.service.start(session, provider, mode === "offline" ? "不要联网，根据以下资料总结今天新闻" : mode === "greeting" ? "你好" : "今天新闻");
    const finished = await settled(f.store);
    assert.equal(finished.status, ["offline", "greeting"].includes(mode) ? "completed" : "failed");
    assert.equal(searches, mode === "failed" ? 1 : 0);
    assert.equal(requests, mode === "failed" ? 3 : mode === "missing" ? 2 : 1);
    if (mode === "missing") assert.equal(finished.assistantTurnResult?.error?.code, "assistant_search_required");
    if (mode === "failed") assert.equal(finished.assistantTurnResult?.error?.code, "assistant_search_failed");
  }
});

test("空响应恢复复用工具输出，相同写操作换call_id也只执行一次", async (t) => {
  let requests = 0, writes = 0;
  const f = await fixture(t, async (_url, init) => {
    requests++;
    if (requests === 1 || requests === 3) return reply("", [{ type: "function_call", name: "create_schedule_draft",
      call_id: `call-${requests}`, arguments: '{"input":{"name":"提醒"}}' }]);
    if (requests === 2) return reply("");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.input.filter((m: any) => m.type === "function_call_output").length, 2);
    return reply("已创建待确认草稿");
  }, async () => { writes++; return { draftId: "draft-only-once" }; });
  await f.service.start(session, provider, "帮我创建定时提醒");
  const finished = await settled(f.store);
  assert.equal(finished.status, "completed"); assert.equal(writes, 1); assert.equal(requests, 4);
  assert.equal(finished.assistantTurnResult?.emptyRetries, 1);
});

test("搜索过程文字不能掩盖最终空响应，已有工具不因恢复而重放", async (t) => {
  let requests = 0, searches = 0;
  const f = await fixture(t, async () => ++requests === 1
    ? reply("正在查询", [{ type: "function_call", name: "web_search", call_id: "search", arguments: '{"query":"news"}' }]) : reply(""),
  undefined, async () => { searches++; return { content: [{ type: "text", text: "来源 https://source.test/news" }] }; });
  await f.service.start(session, provider, "帮我找新闻");
  const finished = await settled(f.store);
  assert.equal(finished.status, "failed"); assert.equal(searches, 1); assert.equal(requests, 3);
  assert.equal(finished.assistantTurnResult?.error?.code, "assistant_empty_response");
});

test("内建Skill可以按需读取，不暴露任意本机文件", async (t) => {
  let requests = 0;
  const f = await fixture(t, async (_url, init) => {
    if (++requests === 1) return reply("", [{ type: "function_call", name: "read_skill", call_id: "skill", arguments: '{"name":"web-research"}' }]);
    assert.match(JSON.parse(String(init?.body)).input.at(-1).output, /时效性信息必须实际检索/);
    return reply("已经了解研究方法");
  });
  await f.service.start(session, provider, "读取研究技能说明");
  assert.equal((await settled(f.store)).status, "completed"); assert.equal(requests, 2);
});

test("请求失败不按空响应重试，API key与结构化token不会进入诊断", async (t) => {
  let requests = 0;
  const f = await fixture(t, async () => { requests++; return new Response('{"message":"bad secret","token":"private-value"}', { status: 400 }); });
  await f.service.start(session, provider, "你好");
  const finished = await settled(f.store);
  assert.equal(requests, 1); assert.equal(finished.assistantTurnResult?.error?.code, "assistant_upstream_error");
  assert.doesNotMatch(JSON.stringify(finished.assistantTurnResult), /bad secret|private-value/);
});

test("空响应恢复服从八次总预算，单次工具超过十六个不执行", async (t) => {
  let requests = 0;
  const f = await fixture(t, async () => ++requests < 8 ? reply("", [{ type: "function_call", name: "read_skill",
    call_id: `skill-${requests}`, arguments: '{"name":"web-research"}' }]) : reply(""));
  await f.service.start(session, provider, "了解研究方法");
  const finished = await settled(f.store);
  assert.equal(finished.status, "failed"); assert.equal(requests, 8);
  assert.equal(finished.assistantTurnResult?.emptyRetries, 0);
  assert.equal(finished.assistantTurnResult?.error?.code, "assistant_request_limit");
  let writes = 0;
  const many = await fixture(t, async () => reply("", Array.from({ length: 17 }, (_, i) => ({
    type: "function_call", name: "create_schedule_draft", call_id: `write-${i}`, arguments: '{"input":{"name":"提醒"}}',
  }))), async () => { writes++; return {}; });
  await many.service.start(session, provider, "创建定时提醒");
  assert.equal((await settled(many.store)).status, "failed"); assert.equal(writes, 0);
});

test("检索期间停止立即中断，不再请求模型或触发恢复", async (t) => {
  let started!: () => void, requests = 0;
  const begun = new Promise<void>((resolve) => { started = resolve; });
  const f = await fixture(t, async () => { requests++; return reply("", [{ type: "function_call", name: "web_search",
    call_id: "search", arguments: '{"query":"news"}' }]); }, undefined,
  async (_query, signal) => { started(); return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })); });
  await f.service.start(session, provider, "今天新闻"); await begun;
  await f.service.interrupt(session.id);
  assert.equal((await settled(f.store)).status, "cancelled"); assert.equal(requests, 1);
  assert.equal(f.store.getSessionById(session.id)?.assistantTurnResult?.emptyRetries, 0);
});

test("真实直连服务重启恢复后定时简报完成，只产生一次模型请求与通知入队", async (t) => {
  let requests = 0;
  const f = await fixture(t, async () => { requests++; return reply("简报已完成"); });
  const now = new Date().toISOString();
  const input = parseScheduleInput({ name: "每日 AI 新闻简报", description: "", executionMode: "assistant",
    trigger: { type: "cron", expression: "30 9 * * *", timezone: "Asia/Shanghai" }, prompt: "整理简报",
    providerConfigId: provider.id, model: "grok-4.7", notificationChannelIds: ["wx"] }, new Date());
  const definition = { ...input, id: "daily", version: 1, status: "active" as const, consecutiveFailures: 0, createdAt: now, updatedAt: now };
  const store = new ScheduleStore({ schedules: [definition] });
  const run = store.createRun({ scheduleId: definition.id, plannedAt: now });
  store.updateRun(run.id, (r) => ({ ...r, status: "running", startedAt: now, sessionId: session.id, executionSnapshot: definition }));
  const interrupted = { ...session, runtime: "assistant-api" as const, status: "running" as const,
    scheduleId: definition.id, scheduleRunId: run.id, activeTurnId: "lost-request", createdAt: now };
  f.store.saveSession(JSON.parse(JSON.stringify(interrupted)));
  f.service.restore(f.store.getSessionById(session.id)!);
  const executor = new ScheduleExecutor(store, {
    startSession: async (request) => {
      const next = { ...session, id: "replacement", scheduleId: request.scheduleId, scheduleRunId: request.scheduleRunId,
        modelOverride: request.runtimeConfig?.model, scheduleToolsEnabled: false, createdAt: now };
      f.store.saveSession(next);
      return f.service.start(next, provider, request.prompt);
    },
    continueSession: async () => { throw new Error("不续写原会话"); },
    getSessionById: (id) => f.store.getSessionById(id), waitForSessionTerminal: (id) => settled(f.store, id),
    listRecentSessionEvents: (id, n) => f.history.listRecentEntries(id, n),
    interruptSession: (id) => f.service.interrupt(id), publishSessionEvent: () => {}, listSessions: () => [], deleteSession: () => false,
  });
  const result = await executor.recover(run.id);
  assert.equal(result.status, "succeeded");
  assert.equal(result.resultSummary, "简报已完成");
  assert.equal(result.recoveryReason, "gateway_restart");
  assert.equal(requests, 1); assert.equal(store.listOutbox().total, 1);
  assert.equal(result.assistantResult?.modelRequests, 1);
  assert.equal(result.assistantResult?.searchCount, 0);
});

test("对话直接请求 Responses，无 CLI 工具；新运行时恢复后继续保留多轮上下文", async (t) => {
  const requests: any[] = [];
  const f = await fixture(t, async (_url, init) => { requests.push(JSON.parse(String(init?.body))); return reply("你好"); });
  await f.service.start(session, provider, "第一句"); const first = await settled(f.store);
  assert.equal(first.status, "completed"); assert.equal(first.runtime, "assistant-api");
  assert.equal(reconciliationTarget({ ...first, status: "running", activeTurnId: "turn" }), undefined);
  assert.deepEqual(requests[0].tools.map((tool: any) => tool.name), ["read_skill", "web_search"]);
  const restored = new AssistantApiSessionService(f.options); restored.restore(first);
  await restored.start(first, provider, "第二句"); await settled(f.store);
  assert.deepEqual(requests[1].input.map((m: any) => m.role), ["user", "assistant", "user"]);
  assert.equal(requests[1].input[0].content[0].text, "第一句");
  assert.equal(requests[1].input[1].content[0].text, "你好");
  const views = sessionMessageViews(f.history.listRecentConversationEntries(session.id, 40));
  assert.deepEqual(views.filter((view: any) => ["user", "assistant"].includes(view.kind))
    .map((view: any) => view.text), ["第一句", "你好", "第二句", "你好"]);
});

test("重复发送不会并发执行；中断会取消请求并允许后续继续", async (t) => {
  let called!: () => void; const started = new Promise<void>((r) => called = r);
  const f = await fixture(t, async (_url, init) => { called(); return new Promise((_resolve, reject) => {
    init!.signal!.addEventListener("abort", () => reject(new Error("abort")), { once: true });
  }); });
  await f.service.start(session, provider, "你好"); await started;
  await assert.rejects(f.service.start(session, provider, "重复"), { name: "SessionBusyError" });
  const stopped = await f.service.interrupt(session.id);
  assert.equal(stopped?.status, "cancelled"); assert.equal(stopped?.activeTurnId, undefined);
});

test("收到结束事件后立即追问不会误报会话忙", async (t) => {
  const f = await fixture(t, async () => reply("收到"));
  const emit = f.options.emit;
  let complete!: () => void;
  f.options.emit = (message) => {
    emit(message);
    if (message.type === "session-finished") complete();
  };
  const service = new AssistantApiSessionService(f.options);
  for (const prompt of ["第一句", "立即追问", "再次追问"]) {
    const terminal = new Promise<void>((resolve) => { complete = resolve; });
    await service.start(f.store.getSessionById(session.id)!, provider, prompt);
    await terminal;
    assert.equal(f.store.getSessionById(session.id)?.status, "completed");
  }
});

test("上游返回 200 但断流时会话失败，不伪装成已完成", async (t) => {
  const f = await fixture(t, async () => new Response('data: {"type":"response.output_text.delta","delta":"半句"}\n\n'));
  await f.service.start(session, provider, "你好");
  assert.equal((await settled(f.store)).status, "failed");
});

test("定时任务复用 Gateway 草稿工具且输入 schema 不为空", async (t) => {
  const calls: unknown[] = []; let request = 0;
  const f = await fixture(t, async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.ok(body.tools.every((tool: any) => Object.keys(tool.parameters.properties).length));
    if (!request++) return reply("", [{ type: "function_call", name: "create_schedule_draft", call_id: "call", arguments: '{"input":{"name":"提醒"}}' }]);
    assert.equal(body.input.at(-1).type, "function_call_output");
    return reply("已创建待确认草稿");
  }, async (_id, operation, args) => { calls.push({ operation, args }); return { draftId: "draft-1" }; });
  await f.service.start(session, provider, "创建定时提醒");
  assert.equal((await settled(f.store)).status, "completed"); assert.equal(calls.length, 1);
});

test("图片仅从会话附件目录读取，并以 input_image 发送", async (t) => {
  let body: any;
  const f = await fixture(t, async (_url, init) => { body = JSON.parse(String(init?.body)); return reply("看到了"); });
  const dir = await f.files.ensureAttachmentDirectory(session.id);
  const file = path.join(dir, "test.png"); await fs.writeFile(file, Buffer.from([1, 2, 3]));
  await f.service.start(session, provider, "图片", [{ id: "img", kind: "image", originalName: "test.png", mimeType: "image/png",
    size: 3, relativePath: "test.png", absolutePath: file }]);
  assert.equal((await settled(f.store)).status, "completed");
  assert.equal(body.input[0].content[1].image_url, "data:image/png;base64,AQID");
});

test("记忆只有明确授权时才提供写工具，禁用调度不暴露任务工具", async (t) => {
  const f = await fixture(t, async () => reply("OK"));
  assert.deepEqual(f.tools.list({ prompt: "你好", sessionId: session.id, providerId: provider.id, scheduleEnabled: true }).map((t) => t.name), ["read_skill", "web_search"]);
  const tool = f.tools.list({ prompt: "请记住我喜欢中文", sessionId: session.id, providerId: provider.id, scheduleEnabled: false }).find((tool) => tool.name === "remember")!;
  await tool.call({ text: "用户喜欢中文" }, new AbortController().signal);
  assert.match(await f.tools.memory(provider.id), /用户喜欢中文/);
});

test("关闭记忆时既不读取已有记忆，也不向模型提供写入工具", async (t) => {
  let body: any;
  const f = await fixture(t, async (_url, init) => { body = JSON.parse(String(init?.body)); return reply("OK"); });
  f.tools.memory = async () => { throw new Error("不应读取记忆"); };
  await f.service.start({ ...session, memoryMode: "disabled" }, provider, "请记住我喜欢中文");
  assert.equal((await settled(f.store)).status, "completed");
  assert.deepEqual(body.tools.map((tool: any) => tool.name), ["read_skill", "web_search"]);
});

test("重启打断的对话变成可继续的取消状态，快速停止不发出请求", async (t) => {
  let requests = 0;
  const f = await fixture(t, async () => { requests++; return reply("OK"); });
  f.store.saveSession({ ...session, runtime: "assistant-api", status: "running", activeTurnId: "old" });
  f.service.restore(f.store.getSessionById(session.id)!);
  assert.equal(f.store.getSessionById(session.id)?.status, "cancelled");
  assert.equal(f.store.getSessionById(session.id)?.canResume, true);
  assert.equal(f.store.getSessionById(session.id)?.interruptionReason, "gateway_restart");
  await f.service.start(f.store.getSessionById(session.id)!, provider, "立刻停止");
  await f.service.interrupt(session.id);
  assert.equal((await settled(f.store)).status, "cancelled");
  assert.equal(f.store.getSessionById(session.id)?.interruptionReason, undefined);
  assert.equal(requests, 0);
});

test("最多八个并发请求，文本上下文保留在预算内", async (t) => {
  const f = await fixture(t, async () => reply("OK"));
  for (let i = 0; i < 8; i++) await f.service.start({ ...session, id: `limit-${i}` }, provider, "你好");
  await assert.rejects(f.service.start({ ...session, id: "limit-9" }, provider, "你好"), /请求较多/);
  await Promise.all(Array.from({ length: 8 }, (_, i) => f.service.interrupt(`limit-${i}`)));
  for (const prompt of ["a".repeat(70_000), "b".repeat(70_000)]) {
    await f.service.start(f.store.getSessionById(session.id)!, provider, prompt);
    await settled(f.store);
  }
  let body: any;
  const restored = new AssistantApiSessionService({ ...f.options, fetch: async (_url, init) => {
    body = JSON.parse(String(init?.body)); return reply("OK");
  } });
  await restored.start(f.store.getSessionById(session.id)!, provider, "继续");
  await settled(f.store);
  assert.ok(body.input.length < 5);
  assert.ok(JSON.stringify(body.input).length < 121_000);
});

function memoryFixture() {
  const preparations: MemoryTurnContext[] = [];
  const deliveries: Array<{ context: MemoryTurnContext; prepared: PreparedMemory }> = [];
  const searches: string[] = [], writes: string[] = [];
  const prepared: PreparedMemory = { available: true, referenceText: '构建机 apple-build，目录 /build/new',
    entries: [{ id: 'host', version: 2 }], estimatedTokens: 40, projectId: null, policyRevision: 1 };
  const runtime: GatewayMemoryRuntime = {
    prepare: async (context) => { preparations.push(structuredClone(context)); return prepared; },
    delivered: async (context, reference) => { deliveries.push({ context: structuredClone(context), prepared: reference }); },
    search: async (_context, query) => { searches.push(query); return { ...prepared, referenceText: '补充经验', entries: [{ id: 'experience', version: 1 }] }; },
    remember: async (_context, text) => { writes.push(text); return { id: 'saved', version: 1 } as never; },
    forget: async () => undefined,
  };
  return { runtime, preparations, deliveries, searches, writes, prepared };
}

test('统一记忆实际发送参考，原始输入保持不变，空回复重试只登记一次送达', async (t) => {
  const memory = memoryFixture();
  const bodies: any[] = [];
  const f = await fixture(t, async (_url, init) => { bodies.push(JSON.parse(String(init?.body))); return reply(bodies.length === 1 ? '' : '已收到'); });
  f.tools.memory = async () => { throw new Error('统一路径不可读取旧摘要'); };
  const service = new AssistantApiSessionService({ ...f.options, gatewayMemory: memory.runtime });
  const original = '  构建机上的目录\n    按这个检查  ';
  await service.start(session, provider, original, [], 'client-message');
  assert.equal((await settled(f.store)).status, 'completed');
  assert.equal(memory.preparations.length, 1); assert.equal(memory.deliveries.length, 1);
  assert.equal(memory.deliveries[0]!.context.prompt, original);
  assert.equal(memory.deliveries[0]!.context.sourceId, `${session.id}:client-message`);
  assert.ok(memory.deliveries[0]!.context.turnId);
  assert.equal(bodies[0].input[0].content[0].text, original);
  assert.match(bodies[0].instructions, /gateway_memory_reference/);
  assert.match(bodies[0].instructions, /\/build\/new/);
  const saved = f.history.listRecentEntries(session.id, 100).find((event) => event.message.type === 'session-user-input')!;
  assert.equal((saved.message.payload as any).prompt, original);
});

test('统一记忆在上游拒绝或快速取消时不学习，接收后断流仍保留用户纠正', async (t) => {
  for (const scenario of ['rejected', 'cancelled', 'incomplete']) {
    const memory = memoryFixture();
    let requests = 0;
    const f = await fixture(t, async () => { requests++; return scenario === 'rejected' ? new Response('denied', { status: 403 })
      : new Response('data: {"type":"response.output_text.delta","delta":"部分回复"}\n\n'); });
    const service = new AssistantApiSessionService({ ...f.options, gatewayMemory: memory.runtime });
    await service.start(session, provider, '以后请使用新目录');
    if (scenario === 'cancelled') await service.interrupt(session.id);
    assert.equal((await settled(f.store)).status, scenario === 'cancelled' ? 'cancelled' : 'failed');
    assert.equal(memory.deliveries.length, scenario === 'incomplete' ? 1 : 0);
    assert.equal(requests, scenario === 'cancelled' ? 0 : 1);
  }
});

test('关闭统一会话记忆不读不写，定时请求可以召回但不能形成新证据', async (t) => {
  for (const disabled of [true, false]) {
    const memory = memoryFixture();
    let body: any;
    const f = await fixture(t, async (_url, init) => { body = JSON.parse(String(init?.body)); return reply('收到'); });
    const service = new AssistantApiSessionService({ ...f.options, gatewayMemory: memory.runtime });
    await service.start({ ...session, ...(disabled ? { memoryMode: 'disabled' as const } : { scheduleId: 'daily' }) }, provider, '请记住使用中文');
    assert.equal((await settled(f.store)).status, 'completed');
    assert.equal(memory.preparations.length, disabled ? 0 : 1);
    if (disabled) {
      assert.ok(!body.tools?.some((tool: any) => ['remember', 'memory_search', 'forget_memory'].includes(tool.name)));
      assert.doesNotMatch(body.instructions, /\/build\/new/);
    } else assert.equal(memory.deliveries[0]!.context.learningDisabled, true);
  }
});

test('查询记忆在工具结果送达下一请求后计使用，关闭后的写工具重新检查会话状态', async (t) => {
  const memory = memoryFixture();
  let requests = 0;
  const f = await fixture(t, async () => ++requests === 1
    ? reply('', [{ type: 'function_call', name: 'memory_search', call_id: 'memory-query', arguments: '{"query":"构建机"}' }]) : reply('已经参考资料'));
  const service = new AssistantApiSessionService({ ...f.options, gatewayMemory: memory.runtime });
  await service.start(session, provider, '构建机的资料');
  assert.equal((await settled(f.store)).status, 'completed');
  assert.deepEqual(memory.searches, ['构建机']);
  assert.deepEqual(memory.deliveries.map((value) => value.prepared.entries[0]!.id), ['host', 'experience']);
  assert.equal(new Set(memory.deliveries.map((value) => value.context.sourceId)).size, 1);
  const late = memoryFixture(); let lateRequests = 0;
  const g = await fixture(t, async (_url, init) => {
    if (++lateRequests === 1) {
      g.store.updateSession(session.id, (current) => ({ ...current, memoryMode: 'disabled' }));
      return reply('', [{ type: 'function_call', name: 'remember', call_id: 'remember', arguments: '{"text":"请记住中文"}' }]);
    }
    const body = JSON.parse(String(init?.body));
    assert.doesNotMatch(body.instructions, /\/build\/new/);
    assert.ok(!body.tools?.some((tool: any) => ['remember', 'memory_search'].includes(tool.name)));
    return reply('当前记忆已关闭');
  });
  const lateService = new AssistantApiSessionService({ ...g.options, gatewayMemory: late.runtime });
  await lateService.start(session, provider, '请记住中文');
  assert.equal((await settled(g.store)).status, 'completed'); assert.equal(late.writes.length, 0);
});

test('关键事实无法更新时助手不发请求并提示开启新会话', async (t) => {
  const memory = memoryFixture(); memory.runtime.prepare = async () => ({ ...memory.prepared, needsNewSession: true });
  let requests = 0;
  const f = await fixture(t, async () => { requests++; return reply('不应发送'); });
  const service = new AssistantApiSessionService({ ...f.options, gatewayMemory: memory.runtime });
  await service.start(session, provider, '继续使用构建机');
  const finished = await settled(f.store);
  assert.equal(finished.status, 'failed'); assert.equal(requests, 0);
  assert.match(finished.assistantTurnResult?.error?.message ?? '', /开启新会话/);
});

test('在途遗忘或全局策略变化后，不再发送上一请求取得的记忆参考', async (t) => {
  const memory = memoryFixture();
  let revisionCurrent = true, requests = 0;
  memory.runtime.validatePrepared = async () => revisionCurrent;
  const f = await fixture(t, async () => {
    requests++;
    revisionCurrent = false;
    return reply('', [{ type: 'function_call', name: 'read_skill', call_id: 'skill', arguments: '{"name":"web-research"}' }]);
  });
  const service = new AssistantApiSessionService({ ...f.options, gatewayMemory: memory.runtime });
  await service.start(session, provider, '继续检查目录');
  const finished = await settled(f.store);
  assert.equal(finished.status, 'failed'); assert.equal(requests, 1);
  assert.match(finished.assistantTurnResult?.error?.message ?? '', /开启新会话/);
});

test('直连对话收到上游 usage 时发出标准 tokenUsage 事件并可记入账本', async (t) => {
  const f = await fixture(t, async () => {
    const events = [
      { type: 'response.output_text.delta', delta: '你好，已收到。' },
      {
        type: 'response.completed',
        response: {
          status: 'completed',
          output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '你好，已收到。' }] }],
          usage: {
            input_tokens: 1_200,
            output_tokens: 300,
            input_tokens_details: { cached_tokens: 800 },
          },
        },
      },
    ];
    return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''));
  });
  await f.service.start(session, provider, '你好');
  const finished = await settled(f.store);
  assert.equal(finished.status, 'completed');
  const usageEntries = f.history
    .listRecentEntries(session.id, 50)
    .filter((e) => e.message.type === 'session-output' && e.message.payload.eventType === 'thread/tokenUsage/updated');
  assert.equal(usageEntries.length, 1);
  const tokenUsage = (usageEntries[0]!.message.payload as any).jsonPayload.tokenUsage;
  assert.equal(tokenUsage.mode, 'delta');
  assert.equal(tokenUsage.total.totalTokens, 1_500);
  assert.equal(tokenUsage.total.inputTokens, 1_200);
  assert.equal(tokenUsage.total.cachedInputTokens, 800);
  assert.equal(tokenUsage.total.outputTokens, 300);
});

test("助手通用文件：直连读取提取文本，二进制和失效历史仅发提示", async t => {
  let body: any;
  const f = await fixture(t, async (_, init) => { body = JSON.parse(String(init?.body)); return reply("收到"); });
  const dir = await f.files.ensureAttachmentDirectory(session.id);
  const file = (name: string) => ({ id: name, originalName: name, kind: "file" as const, size: 7,
    mimeType: "application/octet-stream", absolutePath: path.join(dir, name), relativePath: name });
  const office = file("att_" + "a".repeat(32) + "-工作 表.xlsx");
  const extractedTextAbsolutePath = office.absolutePath + ".extracted.txt";
  await fs.writeFile(extractedTextAbsolutePath, "单价 123");
  await fs.writeFile(file("data.bin").absolutePath, "secret\0");
  await fs.writeFile(file("bad.txt").absolutePath, Buffer.from([255, 254]));
  await f.service.start(session, provider, "", [{ ...office, extractedTextAbsolutePath },
    file("data.bin"), file("bad.txt"), file("gone.txt")]);
  assert.equal((await settled(f.store)).status, "completed");
  const content = body.input[0].content;
  assert.equal(content[1].type, "input_text");
  assert.match(content[1].text, /工作 表.xlsx.*7 字节.*octet-stream[\s\S]*单价 123/);
  assert.match(content[2].text, /二进制/);
  assert.doesNotMatch(content[2].text, /secret/);
  assert.match(content[3].text, /二进制/);
  assert.match(content[4].text, /不可读/);
});

test("助手通用文件：64 KiB 不拆 UTF-8，单文件四万、整轮十二万，优先新消息", async t => {
  let body: any;
  const f = await fixture(t, async (_, init) => { body = JSON.parse(String(init?.body)); return reply("收到"); });
  const dir = await f.files.ensureAttachmentDirectory(session.id);
  const file = {id:"txt", originalName:"notes.txt", kind:"file" as const, mimeType:"text/plain",
    absolutePath:path.join(dir,"notes.txt"), relativePath:"notes.txt", size:90000};
  await fs.writeFile(file.absolutePath, "文".repeat(30000));
  await f.service.start(session, provider, "分析", [file]);
  const current = await settled(f.store);
  assert.equal(current.status, "completed");
  assert.equal(body.input[0].content[1].text.match(/文+/g).find((s: string) => s.length > 1).length, Math.floor(65536 / 3));
  assert.doesNotMatch(body.input[0].content[1].text, /�/);
  const next = {...file, absolutePath:path.join(dir,"code.txt")};
  await fs.writeFile(next.absolutePath, "Z".repeat(90000));
  await f.service.start(current, provider, "继续", [next,next,next,next]);
  assert.equal((await settled(f.store)).status, "completed");
  const content = body.input.at(-1).content;
  assert.equal(content[1].text.match(/Z/g).length, 40000);
  assert.equal(JSON.stringify(body.input).match(/Z/g).length, 120000);
  assert.match(content[4].text, /已截断/);
  assert.match(body.input[0].content[1].text, /已截断/);
});
