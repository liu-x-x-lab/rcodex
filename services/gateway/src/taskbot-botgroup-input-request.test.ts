import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { InputRequest } from "./input-request.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import { InputRequestError } from "./structured-input.js";
import { handleTaskBotAdminRoute } from "./taskbot-route.js";
import { TaskBotService, type TaskBotSessionManager } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { extractInputEventFromServerMessage } from "./botgroup/botgroup-live.js";
import { summarizeGroupLiveActivities } from "./botgroup/botgroup-queue-view.js";
import { handleBotGroupRoute } from "./botgroup/botgroup-route.js";
import { BotGroupService } from "./botgroup/botgroup-service.js";

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 3000,
  intervalMs = 10,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  assert.ok(await predicate(), `waitFor timed out after ${timeoutMs}ms`);
}

function makePendingInput(id: string, sessionId: string, summary = "请确认发布环境"): InputRequest {
  return {
    id,
    sessionId,
    threadId: `thr_${sessionId}`,
    turnId: `turn_${sessionId}`,
    itemId: `item_${id}`,
    transport: "claude-tool",
    isBlocking: true,
    status: "pending",
    summary,
    questions: [
      {
        id: "q_env",
        header: "环境",
        question: summary,
        isOther: false,
        isSecret: false,
        options: [
          { label: "仅测试环境", description: "" },
          { label: "生产环境", description: "" },
        ],
      },
    ],
    createdAt: "2026-12-13T12:00:00.000Z",
  };
}

class ControllableInputSessionManager implements TaskBotSessionManager {
  readonly sessions = new Map<string, RemoteSession>();
  readonly resolveCalls: Array<{
    sessionId: string;
    requestId: string;
    answers: Record<string, string[]>;
    options?: unknown;
  }> = [];
  steerCalls = 0;
  private readonly listeners = new Set<(message: ServerMessage) => void>();
  private readonly waiters = new Map<string, (session: RemoteSession) => void>();
  private seq = 0;
  throwOnResolve?: Error;

  emit(message: ServerMessage): void {
    for (const listener of this.listeners) {
      listener(message);
    }
  }

  complete(sessionId: string, status: RemoteSession["status"] = "completed"): void {
    const existing = this.sessions.get(sessionId);
    if (!existing) return;
    const next: RemoteSession = { ...existing, status, lastUpdatedAt: new Date().toISOString() };
    this.sessions.set(sessionId, next);
    this.waiters.get(sessionId)?.(next);
    this.waiters.delete(sessionId);
    this.emit({ type: "session-finished", sessionId, payload: { status } } as unknown as ServerMessage);
  }

  async startSession(input: Parameters<TaskBotSessionManager["startSession"]>[0]): Promise<RemoteSession> {
    this.seq += 1;
    const id = `sess_in_${this.seq}`;
    const now = new Date().toISOString();
    const session: RemoteSession = {
      id,
      title: input.title ?? id,
      sessionType: "development",
      workspacePath: input.workspacePath,
      provider: input.provider ?? "codex",
      status: "running",
      canResume: true,
      resumeStatus: "ready",
      command: "mock",
      args: [],
      prompt: input.prompt,
      activeTurnId: `turn_${id}`,
      createdAt: now,
      lastUpdatedAt: now,
    };
    this.sessions.set(id, session);
    return session;
  }

  async steerSession(): Promise<RemoteSession | undefined> {
    this.steerCalls += 1;
    return undefined;
  }

  getSessionById(sessionId: string): RemoteSession | undefined {
    return this.sessions.get(sessionId);
  }

  waitForSessionTerminal(sessionId: string): Promise<RemoteSession> {
    const existing = this.sessions.get(sessionId);
    if (existing && ["completed", "failed", "interrupted"].includes(existing.status)) {
      return Promise.resolve(existing);
    }
    return new Promise((resolve) => {
      this.waiters.set(sessionId, resolve);
    });
  }

  listRecentSessionEvents(): ReturnType<TaskBotSessionManager["listRecentSessionEvents"]> {
    return [];
  }

  async interruptSession(sessionId: string): Promise<RemoteSession | undefined> {
    const existing = this.sessions.get(sessionId);
    if (!existing) return undefined;
    const next: RemoteSession = { ...existing, status: "interrupted", lastUpdatedAt: new Date().toISOString() };
    this.sessions.set(sessionId, next);
    this.waiters.get(sessionId)?.(next);
    this.waiters.delete(sessionId);
    return next;
  }

  async resolveApproval(): Promise<undefined> {
    return undefined;
  }

  async resolveInputRequest(
    sessionId: string,
    requestId: string,
    answers: Record<string, string[]>,
    options?: unknown,
  ): Promise<InputRequest | undefined> {
    if (this.throwOnResolve) throw this.throwOnResolve;
    this.resolveCalls.push({ sessionId, requestId, answers, options });
    const req = makePendingInput(requestId, sessionId);
    const resolved: InputRequest = {
      ...req,
      status: (options as { cancel?: boolean } | undefined)?.cancel ? "cancelled" : "submitted",
      answers,
      resolvedAt: new Date().toISOString(),
    };
    this.emit({ type: "input-resolved", sessionId, payload: { sessionId, request: resolved } });
    return resolved;
  }

  onSessionEvent(listener: (message: ServerMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

test("TaskBot 对话与任务支持 waiting_input、防错 ID 误清、三套 resolve 路由与中断/重启僵尸清理", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-tb-input-"));
  const store = new TaskBotStore(tempDir);
  await store.ensureRoot();
  const sessions = new ControllableInputSessionManager();
  const service = new TaskBotService({ store, sessions });

  try {
    await store.createBot({
      id: "input-bot",
      name: "提问助手",
      provider: "codex",
      workspacePath: tempDir,
    });

    // 1. 主对话发起回合后触发 input-requested（带额外 answers 时也应被剥离/脱敏）
    const started = await service.sendChatMessage("input-bot", { content: "帮我检查部署选项" });
    assert.equal(started.deliveredMode, "started");
    await waitFor(async () => Boolean((await service.getPrimaryChatView("input-bot")).thread.sessionId));
    const chatSessionId = (await service.getPrimaryChatView("input-bot")).thread.sessionId!;

    const req1 = makePendingInput("in_chat_1", chatSessionId, "请选择目标环境");
    req1.questions[0]!.isSecret = true;
    req1.answers = { q_env: ["super-secret-password"] };
    sessions.emit({
      type: "input-requested",
      sessionId: chatSessionId,
      payload: { sessionId: chatSessionId, request: req1 },
    });
    await waitFor(
      async () =>
        (await service.getBotPublicViewWithRuntime("input-bot"))?.stats.pendingInputCount === 1 &&
        (await service.getPrimaryChatView("input-bot")).thread.status === "waiting_input",
    );

    const botWaiting = await service.getBotPublicViewWithRuntime("input-bot");
    assert.equal(botWaiting?.stats.pendingInputCount, 1);
    const viewWaiting = await service.getPrimaryChatView("input-bot");
    assert.equal(viewWaiting.thread.status, "waiting_input");
    assert.equal(viewWaiting.thread.pendingInput?.id, "in_chat_1");
    assert.deepEqual(viewWaiting.thread.pendingInput?.answers, { q_env: ["••••"] });

    // 2. waiting_input 期间发新消息进入队列而非 steer 绕过
    const queuedMsg = await service.sendChatMessage("input-bot", { content: "补充一句" });
    assert.equal(queuedMsg.deliveredMode, "queued");
    assert.equal(sessions.steerCalls, 0);

    // 3. 错 ID 的 input-resolved 不能误清当前 pendingInput
    sessions.emit({
      type: "input-resolved",
      sessionId: chatSessionId,
      payload: {
        sessionId: chatSessionId,
        request: { ...req1, id: "in_other_stale", status: "expired" },
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal((await service.getPrimaryChatView("input-bot")).thread.pendingInput?.id, "in_chat_1");

    // 4. InputRequestError 400 透传，随后经 /chat/inputs/:id/resolve 与 /chats/:threadId/inputs/:id/resolve 成功提交
    sessions.throwOnResolve = new InputRequestError("invalid_input_answers", "请回答每个问题", 400);
    const badRes = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: "/taskbots/input-bot/chat/inputs/in_chat_1/resolve",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ answers: {} }),
      },
      { service },
    );
    assert.equal(badRes?.status, 400);
    assert.equal((badRes?.body as { error: string }).error, "invalid_input_answers");

    sessions.throwOnResolve = undefined;
    const okChatRes = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: "/taskbots/input-bot/chats/primary/inputs/in_chat_1/resolve",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ answers: { q_env: ["仅测试环境"] }, submissionId: "sub-1" }),
      },
      { service },
    );
    assert.equal(okChatRes?.status, 200);
    assert.equal((okChatRes?.body as { ok: boolean; request: InputRequest }).ok, true);
    assert.equal((okChatRes?.body as { request: InputRequest }).request.status, "submitted");

    await waitFor(
      async () =>
        (await service.getPrimaryChatView("input-bot")).thread.pendingInput === undefined &&
        (await service.getBotPublicViewWithRuntime("input-bot"))?.stats.pendingInputCount === 0,
    );
    const afterResolveView = await service.getPrimaryChatView("input-bot");
    assert.equal(afterResolveView.thread.pendingInput, undefined);
    assert.equal(afterResolveView.thread.status, "running");
    assert.equal((await service.getBotPublicViewWithRuntime("input-bot"))?.stats.pendingInputCount, 0);

    // 5. 再次触发 pendingInput 后调用 /interrupt 必须清空僵尸 pendingInput 并回到 idle
    const req2 = makePendingInput("in_chat_2", chatSessionId, "确认中断清理");
    sessions.emit({
      type: "input-requested",
      sessionId: chatSessionId,
      payload: { sessionId: chatSessionId, request: req2 },
    });
    await waitFor(async () => (await service.getPrimaryChatView("input-bot")).thread.pendingInput?.id === "in_chat_2");
    await service.interruptChatThread("input-bot");
    const afterInterrupt = await service.getPrimaryChatView("input-bot");
    assert.equal(afterInterrupt.thread.status, "idle");
    assert.equal(afterInterrupt.thread.pendingInput, undefined);
    assert.equal((await service.getBotPublicViewWithRuntime("input-bot"))?.stats.pendingInputCount, 0);

    // 6. TaskBot 任务通道 waiting_input + /tasks/:taskId/inputs/:requestId/resolve + 重启恢复清零
    const createdTask = await service.submitTask("input-bot", {
      prompt: "执行带交互的任务",
      mode: "direct",
      trigger: "console",
    });
    await waitFor(async () => Boolean((await store.getTask("input-bot", createdTask.task.id))?.activeSessionId));
    const taskSessionId = (await store.getTask("input-bot", createdTask.task.id))!.activeSessionId!;
    const taskReq = makePendingInput("in_task_1", taskSessionId, "请选择任务模式");
    sessions.emit({
      type: "input-requested",
      sessionId: taskSessionId,
      payload: { sessionId: taskSessionId, request: taskReq },
    });
    await waitFor(async () => (await store.getTask("input-bot", createdTask.task.id))?.status === "waiting_input");

    const waitingTask = await store.getTask("input-bot", createdTask.task.id);
    assert.equal(waitingTask?.status, "waiting_input");
    assert.equal(waitingTask?.pendingInput?.id, "in_task_1");
    assert.equal((await service.getBotPublicViewWithRuntime("input-bot"))?.stats.pendingInputCount, 1);

    const taskResolveRes = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: `/taskbots/input-bot/tasks/${createdTask.task.id}/inputs/in_task_1/resolve`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ cancel: true }),
      },
      { service },
    );
    assert.equal(taskResolveRes?.status, 200);
    assert.equal((taskResolveRes?.body as { request: InputRequest }).request.status, "cancelled");

    const resumedTask = await store.getTask("input-bot", createdTask.task.id);
    assert.equal(resumedTask?.status, "running");
    assert.equal(resumedTask?.pendingInput, undefined);

    // 7. 模拟重启前遗留 waiting_input 僵尸态：recoverInterruptedTasks 必须全部清零
    sessions.emit({
      type: "input-requested",
      sessionId: taskSessionId,
      payload: { sessionId: taskSessionId, request: makePendingInput("in_task_zombie", taskSessionId) },
    });
    await waitFor(
      async () => (await store.getTask("input-bot", createdTask.task.id))?.pendingInput?.id === "in_task_zombie",
    );
    await store.updateChatThread("input-bot", "primary", (t) => ({
      ...t,
      status: "waiting_input",
      pendingInput: makePendingInput("in_chat_zombie", chatSessionId),
    }));

    await store.recoverInterruptedTasks();
    const recoveredTask = await store.getTask("input-bot", createdTask.task.id);
    const recoveredChat = await store.getChatThread("input-bot", "primary");
    assert.equal(recoveredTask?.status, "failed");
    assert.equal(recoveredTask?.pendingInput, undefined);
    assert.equal(recoveredChat?.status, "idle");
    assert.equal(recoveredChat?.pendingInput, undefined);
    assert.equal((await store.getBotPublicView("input-bot"))?.stats.pendingInputCount, 0);

    sessions.complete(taskSessionId, "completed");
    await service.waitForIdle();
  } finally {
    await service.interruptChatThread("input-bot").catch(() => undefined);
    await waitFor(() => !service.isBotBusy("input-bot")).catch(() => undefined);
    await service.waitForIdle().catch(() => undefined);
    service.close();
    await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("BotGroup 运行时 waiting_input/pendingInputCount、与 ask_user 隔离、跨群越权拒绝与回合清理", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-input-"));
  const taskBotStore = new TaskBotStore(tempDir);
  await taskBotStore.ensureRoot();
  const groupStore = new BotGroupStore(tempDir);
  await groupStore.ensureRoot();
  const sessions = new ControllableInputSessionManager();
  const service = new BotGroupService({
    store: groupStore,
    taskBotStore,
    sessions,
    validateWorkspacePath: () => {},
  });
  let groupAId: string | undefined;

  try {
    await taskBotStore.createBot({ id: "lead-bot", name: "产品经理", workspacePath: tempDir });
    const groupA = await service.createGroup({
      name: "群A",
      workspacePath: tempDir,
      members: [{ botId: "lead-bot", role: "lead", handle: "pm" }],
    });
    groupAId = groupA.id;
    const groupB = await service.createGroup({
      name: "群B",
      workspacePath: tempDir,
      members: [{ botId: "lead-bot", role: "lead", handle: "pm" }],
    });

    // extractInputEventFromServerMessage 单元检查
    const sampleReq = makePendingInput("in_extract", "sess_x", "选方案");
    assert.equal(
      extractInputEventFromServerMessage({
        type: "input-requested",
        sessionId: "sess_x",
        payload: { sessionId: "sess_x", request: sampleReq },
      })?.kind,
      "requested",
    );

    // 预置群A历史 pendingAsk，验证运行时 input-requested 与 ask_user 完全分层不覆盖
    await service.sendGroupMessage(groupA.id, { content: "@pm 请开始分析" });
    await waitFor(async () => (await service.getTimeline(groupA.id)).liveActivities.some((a) => Boolean(a.sessionId)));
    const groupSessionId = (await service.getTimeline(groupA.id)).liveActivities[0]!.sessionId!;

    const groupReq = makePendingInput("in_group_1", groupSessionId, "需要确认测试范围");
    sessions.emit({
      type: "input-requested",
      sessionId: groupSessionId,
      payload: { sessionId: groupSessionId, request: groupReq },
    });
    await waitFor(
      async () => (await service.getTimeline(groupA.id)).liveActivities[0]?.status === "waiting_input",
    );

    const timeline = await service.getTimeline(groupA.id);
    assert.equal(timeline.liveActivities.length, 1);
    assert.equal(timeline.liveActivities[0]?.status, "waiting_input");
    assert.equal(timeline.liveActivities[0]?.pendingInput?.id, "in_group_1");

    const viewA = await service.getGroup(groupA.id);
    assert.equal(viewA?.stats.pendingInputCount, 1);
    assert.equal(viewA?.stats.pendingAsk, false);

    // summarizeGroupLiveActivities 汇总检查
    const summary = summarizeGroupLiveActivities(timeline.liveActivities);
    assert.equal(summary.pendingInputCount, 1);
    assert.match(summary.activeWorkerSummary ?? "", /待你回答：产品经理/);

    // 跨群越权回答必须被 404 拦截，绝不能调用 sessions.resolveInputRequest
    const crossGroupRes = await handleBotGroupRoute(
      {
        method: "POST",
        pathname: `/botgroups/${groupB.id}/inputs/in_group_1/resolve`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ answers: { q_env: ["仅测试环境"] } }),
      },
      service,
    );
    assert.equal(crossGroupRes?.status, 404);
    assert.equal((crossGroupRes?.body as { error: string }).error, "botgroup_input_request_not_found");
    assert.equal(sessions.resolveCalls.length, 0);

    // 不匹配的 input-resolved 不会误清当前问题
    sessions.emit({
      type: "input-resolved",
      sessionId: groupSessionId,
      payload: { sessionId: groupSessionId, request: { ...groupReq, id: "in_other", status: "submitted" } },
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal((await service.getGroup(groupA.id))?.stats.pendingInputCount, 1);

    // 本群正确回答后恢复 running 且 pendingInputCount 归 0
    const okRes = await handleBotGroupRoute(
      {
        method: "POST",
        pathname: `/botgroups/${groupA.id}/inputs/in_group_1/resolve`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ answers: { q_env: ["仅测试环境"] } }),
      },
      service,
    );
    assert.equal(okRes?.status, 200);
    assert.equal((okRes?.body as { ok: boolean; request: InputRequest }).ok, true);
    assert.equal(sessions.resolveCalls.length, 1);

    const viewAfterResolve = await service.getGroup(groupA.id);
    assert.equal(viewAfterResolve?.stats.pendingInputCount, 0);
    const tlAfterResolve = await service.getTimeline(groupA.id);
    assert.equal(tlAfterResolve.liveActivities[0]?.status, "running");
    assert.equal(tlAfterResolve.liveActivities[0]?.pendingInput, undefined);

    // 再次进入 waiting_input 后通过 interruptGroup 立即清空 liveActivities 与 pendingInput
    sessions.emit({
      type: "input-requested",
      sessionId: groupSessionId,
      payload: {
        sessionId: groupSessionId,
        request: makePendingInput("in_group_2", groupSessionId, "中断清理测试"),
      },
    });
    await waitFor(async () => (await service.getGroup(groupA.id))?.stats.pendingInputCount === 1);
    assert.equal((await service.getGroup(groupA.id))?.stats.pendingInputCount, 1);
    await service.interruptGroup(groupA.id);
    assert.equal((await service.getGroup(groupA.id))?.stats.pendingInputCount, 0);
    assert.equal((await service.getTimeline(groupA.id)).liveActivities.length, 0);
  } finally {
    if (groupAId) {
      await service.interruptGroup(groupAId).catch(() => undefined);
    }
    service.dispose();
    await new Promise((r) => setTimeout(r, 30));
    await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
