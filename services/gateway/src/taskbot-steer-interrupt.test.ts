import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ApprovalDecision, ApprovalRequest } from "./approval.js";
import type { ContinueSessionRequest, StartSessionRequest, SteerSessionRequest } from "./codex-session-manager.js";
import type { ServerMessage } from "./protocol.js";
import { ScheduleStore } from "./schedule-store.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import { TaskBotHeartbeatScheduler } from "./taskbot-heartbeat.js";
import { handleTaskBotAdminRoute } from "./taskbot-route.js";
import { TaskBotService, type TaskBotSessionManager } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";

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

async function cleanupTaskBotTest(
  service: TaskBotService,
  tempDir: string,
  botIds: string[],
  extraCleanup?: () => void | Promise<void>,
): Promise<void> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && botIds.some((id) => service.isBotBusy(id))) {
    await new Promise((r) => setTimeout(r, 10));
  }
  await service.waitForIdle().catch(() => undefined);
  await extraCleanup?.();
  service.close();
  await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

class ControllableSessionManager implements TaskBotSessionManager {
  private seq = 0;
  private readonly sessions = new Map<string, RemoteSession>();
  private readonly events = new Map<string, SessionTimelineEntry[]>();
  private readonly listeners = new Set<(msg: ServerMessage) => void>();
  private readonly terminalResolvers = new Map<string, Array<(sess: RemoteSession) => void>>();
  readonly started: Array<StartSessionRequest & { sessionId: string }> = [];
  readonly continued: ContinueSessionRequest[] = [];
  readonly steered: SteerSessionRequest[] = [];
  readonly interrupted: string[] = [];

  async startSession(input: StartSessionRequest): Promise<RemoteSession> {
    this.seq += 1;
    const id = `ctrl-sess-${this.seq}`;
    const now = new Date().toISOString();
    const sess: RemoteSession = {
      id,
      sessionType: "development",
      title: input.title ?? "ctrl",
      workspacePath: input.workspacePath,
      provider: input.provider ?? "codex",
      providerConfigId: input.providerConfigId,
      status: "running",
      activeTurnId: `turn-${this.seq}`,
      createdAt: now,
      updatedAt: now,
      events: [],
      approvals: [],
    };
    this.sessions.set(id, sess);
    this.events.set(id, []);
    this.started.push({ ...input, sessionId: id });
    return sess;
  }

  async continueSession(input: ContinueSessionRequest): Promise<RemoteSession | undefined> {
    this.continued.push(input);
    const sess = this.sessions.get(input.sessionId);
    if (!sess) return undefined;
    sess.status = "running";
    sess.activeTurnId = `turn-cont-${this.continued.length}`;
    return sess;
  }

  async steerSession(input: SteerSessionRequest): Promise<RemoteSession | undefined> {
    this.steered.push(input);
    return this.sessions.get(input.sessionId);
  }

  completeSession(sessionId: string, answer: string): void {
    const sess = this.sessions.get(sessionId);
    if (!sess) return;
    sess.status = "completed";
    sess.activeTurnId = undefined;
    sess.updatedAt = new Date().toISOString();
    this.events.set(sessionId, [
      {
        seq: 1,
        message: {
          type: "session-output",
          sessionId,
          payload: {
            eventType: "item/completed",
            jsonPayload: {
              item: { type: "agentMessage", phase: "final_answer", text: answer },
            },
          },
        },
      } as never,
    ]);
    for (const resolve of this.terminalResolvers.get(sessionId) ?? []) {
      resolve(sess);
    }
    this.terminalResolvers.delete(sessionId);
  }

  triggerApproval(sessionId: string, approvalId: string): void {
    const sess = this.sessions.get(sessionId);
    if (!sess) return;
    sess.status = "waiting-approval";
    const approval: ApprovalRequest = {
      id: approvalId,
      sessionId,
      kind: "command",
      summary: "执行高危命令确认",
      command: "rm -rf /tmp/demo",
      createdAt: new Date().toISOString(),
    } as ApprovalRequest;
    for (const listener of this.listeners) {
      listener({
        type: "approval-requested",
        sessionId,
        payload: { sessionId, approval },
      } as ServerMessage);
    }
  }

  async resolveApproval(
    sessionId: string,
    approvalId: string,
    decision: ApprovalDecision,
    _note?: string,
  ): Promise<ApprovalRequest | undefined> {
    const sess = this.sessions.get(sessionId);
    if (!sess) return undefined;
    sess.status = "running";
    for (const listener of this.listeners) {
      listener({
        type: "approval-resolved",
        sessionId,
        payload: { sessionId, approvalId, decision },
      } as ServerMessage);
    }
    return { id: approvalId, sessionId } as ApprovalRequest;
  }

  async interruptSession(sessionId: string): Promise<RemoteSession | undefined> {
    this.interrupted.push(sessionId);
    const sess = this.sessions.get(sessionId);
    if (!sess) return undefined;
    sess.status = "cancelled";
    sess.activeTurnId = undefined;
    sess.updatedAt = new Date().toISOString();
    for (const resolve of this.terminalResolvers.get(sessionId) ?? []) {
      resolve(sess);
    }
    this.terminalResolvers.delete(sessionId);
    return sess;
  }

  getSessionById(sessionId: string): RemoteSession | undefined {
    return this.sessions.get(sessionId);
  }

  waitForSessionTerminal(sessionId: string): Promise<RemoteSession> {
    const sess = this.sessions.get(sessionId);
    if (sess && sess.status !== "running" && sess.status !== "waiting-approval") {
      return Promise.resolve(sess);
    }
    return new Promise<RemoteSession>((resolve) => {
      const list = this.terminalResolvers.get(sessionId) ?? [];
      list.push(resolve);
      this.terminalResolvers.set(sessionId, list);
    });
  }

  listRecentSessionEvents(sessionId: string): SessionTimelineEntry[] {
    return this.events.get(sessionId) ?? [];
  }

  onSessionEvent(listener: (message: ServerMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

test("TaskBot 原生 steer 引擎运行中插话走实时热注入，且透出 canSteer 能力", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-tb-steer-"));
  const store = new TaskBotStore(tempDir);
  await store.ensureRoot();
  const sessions = new ControllableSessionManager();
  const service = new TaskBotService({ store, sessions });

  try {
    const { bot } = await store.createBot({
      id: "codex-steer-bot",
      name: "Codex插话助手",
      provider: "codex",
      model: "gpt-5.4",
    });

    const botView = await service.getBotPublicViewWithRuntime(bot.id);
    assert.equal(botView?.canSteer, true);

    const chatInit = await handleTaskBotAdminRoute(
      {
        method: "GET",
        pathname: `/taskbots/${bot.id}/chat`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({}),
      },
      { service },
    );
    assert.equal((chatInit?.body as { canSteer?: boolean }).canSteer, true);

    // 1. 发起首轮运行中的会话
    const first = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: `/taskbots/${bot.id}/chat/messages`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ content: "先分析日志" }),
      },
      { service },
    );
    assert.equal(first?.status, 202);
    assert.equal((first?.body as { deliveredMode?: string }).deliveredMode, "started");

    await waitFor(() => sessions.started.length === 1);
    const activeSid = sessions.started[0]!.sessionId;

    // 2. 运行中实时插话 -> 直接走 steerSession，返回 steered
    const steerResp = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: `/taskbots/${bot.id}/chat/messages`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ content: "顺便只看报错行" }),
      },
      { service },
    );
    assert.equal(steerResp?.status, 202);
    assert.equal((steerResp?.body as { deliveredMode?: string; steered?: boolean; queuedCount?: number }).deliveredMode, "steered");
    assert.equal((steerResp?.body as { steered?: boolean }).steered, true);
    assert.equal((steerResp?.body as { queuedCount?: number }).queuedCount, 0);

    assert.equal(sessions.steered.length, 1);
    assert.equal(sessions.steered[0]?.sessionId, activeSid);
    assert.equal(sessions.steered[0]?.prompt, "顺便只看报错行");
    assert.equal(sessions.steered[0]?.deliveryMode, "steer");

    // 结束当前 turn 并验证消息持久化
    sessions.completeSession(activeSid, "已合并排查报错行并给出结果。");
    await waitFor(async () => (await service.getPrimaryChatView(bot.id)).thread.status === "idle");

    const chatFinal = await service.getPrimaryChatView(bot.id);
    assert.equal(chatFinal.thread.status, "idle");
    assert.equal(chatFinal.thread.messages.length, 3);
    assert.equal(chatFinal.thread.messages[0]?.deliveryMode, "started");
    assert.equal(chatFinal.thread.messages[1]?.deliveryMode, "steered");
    assert.match(chatFinal.thread.messages[2]?.content ?? "", /已合并排查报错行/);
  } finally {
    await cleanupTaskBotTest(service, tempDir, ["codex-steer-bot"]);
  }
});

test("TaskBot 非 steer 引擎与审批等待期自动进入有界队列（上限32）并在完结后自动续跑，绝不绕过审批", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-tb-queue-"));
  const store = new TaskBotStore(tempDir);
  await store.ensureRoot();
  const sessions = new ControllableSessionManager();
  const service = new TaskBotService({ store, sessions });

  try {
    // 1. 不支持原生 steer 的 DeepSeek Harness（actions.steer=false）
    const { bot: nonSteerBot } = await store.createBot({
      id: "dsh-queue-bot",
      name: "非Steer排队助手",
      provider: "deepseek-harness",
      model: "deepseek-chat",
    });
    assert.equal((await service.getBotPublicViewWithRuntime(nonSteerBot.id))?.canSteer, false);

    await service.sendChatMessage(nonSteerBot.id, { content: "第1轮任务" });
    await new Promise((r) => setTimeout(r, 20));
    const nonSteerSid1 = sessions.started[0]!.sessionId;

    // 连续插入 32 条 -> 全部进入队列
    for (let i = 1; i <= 32; i += 1) {
      const q = await service.sendChatMessage(nonSteerBot.id, { content: `补充第${i}条` });
      assert.equal(q.deliveredMode, "queued");
      assert.equal(q.queuedCount, i);
    }

    // 第 33 条超限 -> 返回 409 taskbot_chat_queue_full
    const overflowResp = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: `/taskbots/${nonSteerBot.id}/chat/messages`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ content: "第33条超出上限" }),
      },
      { service },
    );
    assert.equal(overflowResp?.status, 409);
    assert.equal((overflowResp?.body as { error?: string }).error, "taskbot_chat_queue_full");
    assert.equal(sessions.steered.length, 0);

    // 首轮完成后自动按顺序续跑后续排队项
    sessions.completeSession(nonSteerSid1, "第1轮答复");
    await waitFor(() => sessions.continued.length === 1);
    assert.equal(sessions.continued[0]?.prompt, "补充第1条");
    for (let i = 1; i <= 31; i += 1) {
      sessions.completeSession(nonSteerSid1, `补充${i}答复`);
      await waitFor(() => sessions.continued.length >= i + 1);
      assert.equal(sessions.continued.length, i + 1);
      assert.equal(sessions.continued[i]?.prompt, `补充第${i + 1}条`);
    }
    sessions.completeSession(nonSteerSid1, "补充32答复");
    await waitFor(() => !service.isBotBusy(nonSteerBot.id));
    await service.waitForIdle();
    assert.equal((await service.getPrimaryChatView(nonSteerBot.id)).thread.status, "idle");

    // 2. 支持原生 steer 的 Codex 在 waiting_approval 期间发消息也必须排队、绝不热注入绕过审批
    const { bot: codexBot } = await store.createBot({
      id: "codex-approval-bot",
      name: "审批护栏助手",
      provider: "codex",
      model: "gpt-5.4",
    });
    await service.sendChatMessage(codexBot.id, { content: "执行敏感改动" });
    await waitFor(() => sessions.started.length === 2);
    const codexSid = sessions.started[1]!.sessionId;

    sessions.triggerApproval(codexSid, "appr-1");
    await waitFor(async () => (await service.getPrimaryChatView(codexBot.id)).thread.status === "waiting_approval");

    const duringApproval = await service.sendChatMessage(codexBot.id, { content: "审批后顺便跑测试" });
    assert.equal(duringApproval.deliveredMode, "queued");
    assert.equal(duringApproval.queuedCount, 1);
    assert.equal(sessions.steered.length, 0, "审批阻塞期间绝不可绕过审批执行 steerSession");

    // 审批通过 + 当前轮结束后，排队消息自动接棒
    await service.resolveChatApproval(codexBot.id, undefined, "appr-1", "approved");
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(sessions.continued.length, 32, "审批刚放行但当前轮未结束前，排队项仍须等待");
    sessions.completeSession(codexSid, "已执行完毕");
    await waitFor(() => sessions.continued.length === 33);
    assert.equal(sessions.continued[32]?.prompt, "审批后顺便跑测试");
    sessions.completeSession(codexSid, "测试已全部跑通");
    await waitFor(() => !service.isBotBusy(codexBot.id));
    await service.waitForIdle();
    assert.equal((await service.getPrimaryChatView(codexBot.id)).thread.status, "idle");
  } finally {
    await cleanupTaskBotTest(service, tempDir, ["dsh-queue-bot", "codex-approval-bot"]);
  }
});

test("TaskBot 停止接口一并中止在途会话、自主任务、当次定时与巡检并清空队列，同时保留规则配置", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-tb-interrupt-"));
  const store = new TaskBotStore(tempDir);
  await store.ensureRoot();
  const scheduleStore = new ScheduleStore();
  const sessions = new ControllableSessionManager();
  const service = new TaskBotService({ store, sessions });

  const scheduler = new TaskBotHeartbeatScheduler({
    store,
    sessions,
    scheduleStore,
    isBotBusy: () => false,
    onAlertMessage: async () => undefined,
  });
  service.attachScheduleContext({
    store: scheduleStore,
    refreshEngine: () => undefined,
    heartbeatScheduler: scheduler,
  });

  try {
    const { bot } = await store.createBot({
      id: "stop-all-bot",
      name: "全能停止测试助手",
      provider: "claude-code",
      model: "claude-sonnet-4-6",
      heartbeat: { enabled: true, intervalMinutes: 15 },
    });
    await store.writeCoreFiles(bot.id, { heartbeat: "- 检查构建状态\n" });

    const nowIso = new Date().toISOString();
    const sched = scheduleStore.createSchedule({
      id: "sched-stop-test",
      version: 1,
      status: "active",
      consecutiveFailures: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
      name: "每小时巡检",
      description: "",
      prompt: "检查服务健康状态",
      executionMode: "taskbot",
      targetBotId: bot.id,
      trigger: {
        type: "interval",
        intervalSeconds: 3600,
        startsAt: nowIso,
        timezone: "Asia/Shanghai",
      },
      notificationChannelIds: [],
      notifyOnFailure: true,
      notificationSummaryMaxChars: 500,
      maxRuntimeSeconds: 300,
      maxHeartbeatWaitSeconds: 60,
      maxConsecutiveFailures: 3,
    });

    // 1. 同时存在：在途主对话 + 2 条待发排队项（deliveryMode=queue） + 自主任务 + 在途定时任务 + 在途主动巡检
    await service.sendChatMessage(bot.id, { content: "主对话任务" });
    await waitFor(() => sessions.started.length >= 1);
    await service.sendChatMessage(bot.id, { content: "排队消息A", deliveryMode: "queue" });
    await service.sendChatMessage(bot.id, { content: "排队消息B", deliveryMode: "queue" });

    const { task } = await service.submitTask(bot.id, {
      title: "后台自主任务",
      prompt: "执行代码检查",
      mode: "plan-then-execute",
    });

    const schedPromise = service.executeScheduledTask({
      botId: bot.id,
      schedule: sched,
      run: {
        id: "run-1",
        scheduleId: sched.id,
        plannedAt: nowIso,
        status: "running",
        startedAt: nowIso,
      },
      timeoutMs: 60_000,
    });
    const hbPromise = scheduler.runNow(bot.id);
    await waitFor(() => sessions.started.length === 4);

    // 验证 4 类会话均已启动
    assert.equal(sessions.started.length, 4);
    const viewBefore = await service.getPrimaryChatView(bot.id);
    assert.equal(viewBefore.queuedCount, 2);

    // 2. 调用停止接口
    const stopResp = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: `/taskbots/${bot.id}/chat/interrupt`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({}),
      },
      { service },
    );
    assert.equal(stopResp?.status, 200);
    const stopBody = stopResp?.body as {
      ok: boolean;
      thread: { status: string };
      interruptedCount: number;
      clearedQueueCount: number;
    };
    assert.equal(stopBody.ok, true);
    assert.equal(stopBody.thread.status, "idle");
    assert.equal(stopBody.clearedQueueCount, 2);
    assert.ok(stopBody.interruptedCount >= 4);

    const [schedOutcome, hbOutcome] = await Promise.all([schedPromise, hbPromise]);
    assert.equal(schedOutcome.status, "cancelled");
    assert.equal(hbOutcome.status, "failed");

    // 私聊、自主任务、定时任务和巡检均走 Claude 原生权限，保留各自的托管审批策略。
    for (const [index, input] of sessions.started.entries()) {
      assert.equal(input.provider, "claude-code");
      assert.equal(input.runtimeConfig?.permissionMode, undefined);
      const readOnly = input.internalOrigin === "heartbeat" || (index > 0 && input.internalOrigin === "taskbot");
      assert.equal(input.approvalDelegationPolicy, readOnly ? "patrol-readonly" : "bot-delegated");
    }

    // 3. 排队项已被清空，绝不会在中止后继续自动触发
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(sessions.continued.length, 0);
    const viewAfter = await service.getPrimaryChatView(bot.id);
    assert.equal(viewAfter.thread.status, "idle");
    assert.equal(viewAfter.queuedCount, 0);

    // 4. 自主任务已取消
    const cancelledTask = await store.getTask(bot.id, task.id);
    assert.equal(cancelledTask?.status, "cancelled");

    // 5. 严禁暂停或删除定时任务与心跳规则配置，且不计入心跳连续失败熔断
    const savedSchedule = scheduleStore.getSchedule(sched.id);
    assert.equal(savedSchedule?.status, "active");

    const latestBot = await store.getBot(bot.id);
    assert.equal(latestBot?.heartbeat.enabled, true);
    assert.equal(latestBot?.heartbeat.intervalMinutes, 15);
    const hbState = await store.readHeartbeatState(bot.id);
    assert.equal(hbState.consecutiveFailures, 0);
  } finally {
    await cleanupTaskBotTest(service, tempDir, ["stop-all-bot"], () => scheduler.stop());
  }
});

test("TaskBot 对话运行态 stats.runningChatCount 去重统计、pendingApprovalCount 汇总与及时 emitBotUpdate", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-tb-chat-runtime-"));
  const store = new TaskBotStore(tempDir);
  await store.ensureRoot();
  const sessions = new ControllableSessionManager();
  const service = new TaskBotService({ store, sessions });
  const observedSnapshots: Array<{
    reason: string;
    runningChatCount: number;
    pendingApprovalCount: number;
  }> = [];
  const pendingReads = new Set<Promise<void>>();
  const unsubscribe = service.onBotUpdate((notice) => {
    if (notice.botId !== "runtime-chat-bot") return;
    const p = service
      .getBotPublicViewWithRuntime(notice.botId)
      .then((view) => {
        if (!view) return;
        observedSnapshots.push({
          reason: notice.reason,
          runningChatCount: view.stats.runningChatCount,
          pendingApprovalCount: view.stats.pendingApprovalCount,
        });
      })
      .catch(() => undefined)
      .finally(() => {
        pendingReads.delete(p);
      });
    pendingReads.add(p);
  });

  try {
    await store.createBot({
      id: "runtime-chat-bot",
      name: "对话状态感知助手",
      provider: "codex",
      model: "gpt-5.4",
    });

    const initial = await service.getBotPublicViewWithRuntime("runtime-chat-bot");
    assert.equal(initial?.stats.runningChatCount, 0);
    assert.equal(initial?.stats.pendingApprovalCount, 0);

    // 1. 发起对话：runningChatTurns + activeChatBySessionId + primarySummary.status=running 必须去重为 1 且立即推送
    await service.sendChatMessage("runtime-chat-bot", { content: "帮我检查接口延迟" });
    await waitFor(
      () =>
        sessions.started.length === 1 &&
        observedSnapshots.some((snap) => snap.runningChatCount === 1 && snap.pendingApprovalCount === 0),
    );
    const sessionId = sessions.started[0]?.sessionId;
    assert.ok(sessionId);

    const runningView = await service.getBotPublicViewWithRuntime("runtime-chat-bot");
    const runningList = await service.listBotsWithRuntime();
    assert.equal(runningView?.stats.runningChatCount, 1);
    assert.equal(runningView?.stats.pendingApprovalCount, 0);
    assert.equal(runningList[0]?.stats.runningChatCount, 1);
    assert.ok(
      observedSnapshots.some((snap) => snap.runningChatCount === 1 && snap.pendingApprovalCount === 0),
      "发起 LLM 对话后应立即触发 emitBotUpdate 并感知 runningChatCount=1",
    );

    // 2. 对话中请求权限审批：pendingApprovalCount=1
    sessions.triggerApproval(sessionId, "appr-chat-1");
    await waitFor(
      async () => (await service.getBotPublicViewWithRuntime("runtime-chat-bot"))?.stats.pendingApprovalCount === 1,
    );
    const approvalView = await service.getBotPublicViewWithRuntime("runtime-chat-bot");
    assert.equal(approvalView?.stats.pendingApprovalCount, 1);

    // 3. 审批通过并完成对话：退出时 emitBotUpdate 后，runningChatCount 与 pendingApprovalCount 必须归 0
    await service.resolveChatApproval("runtime-chat-bot", undefined, "appr-chat-1", "allow");
    sessions.completeSession(sessionId, "已完成排查。");
    await waitFor(async () => {
      const v = await service.getBotPublicViewWithRuntime("runtime-chat-bot");
      const last = observedSnapshots.at(-1);
      return (
        v?.stats.runningChatCount === 0 &&
        v?.stats.pendingApprovalCount === 0 &&
        last?.runningChatCount === 0 &&
        last?.pendingApprovalCount === 0
      );
    });

    const finishedView = await service.getBotPublicViewWithRuntime("runtime-chat-bot");
    assert.equal(finishedView?.stats.runningChatCount, 0);
    assert.equal(finishedView?.stats.pendingApprovalCount, 0);
    const lastAfterFinish = observedSnapshots.at(-1);
    assert.equal(lastAfterFinish?.runningChatCount, 0);
    assert.equal(lastAfterFinish?.pendingApprovalCount, 0);

    // 4. 运行中手动停止：interruptChatThread 立即清理内存运行态并推送归 0
    observedSnapshots.length = 0;
    await service.sendChatMessage("runtime-chat-bot", { content: "开始第二轮长耗时分析" });
    await waitFor(
      async () => (await service.getBotPublicViewWithRuntime("runtime-chat-bot"))?.stats.runningChatCount === 1,
    );
    await service.interruptChatThread("runtime-chat-bot");
    await waitFor(async () => {
      const v = await service.getBotPublicViewWithRuntime("runtime-chat-bot");
      return v?.stats.runningChatCount === 0 && observedSnapshots.at(-1)?.runningChatCount === 0;
    });

    const stoppedView = await service.getBotPublicViewWithRuntime("runtime-chat-bot");
    assert.equal(stoppedView?.stats.runningChatCount, 0);
    assert.equal(stoppedView?.stats.pendingApprovalCount, 0);
    assert.equal(observedSnapshots.at(-1)?.runningChatCount, 0);
  } finally {
    unsubscribe();
    await Promise.allSettled([...pendingReads]);
    await cleanupTaskBotTest(service, tempDir, ["runtime-chat-bot"]);
  }
});

test("手机保存巡检周期后回读与下次调度一致，兼容 Console 字段", async t => {
  const root = await fs.mkdtemp(path.join(process.cwd(), ".heartbeat-test-"));
  const store = new TaskBotStore(root);
  await store.ensureRoot();
  const sessions = new ControllableSessionManager();
  const service = new TaskBotService({ store, sessions });
  const scheduler = new TaskBotHeartbeatScheduler({
    store, sessions, now: () => new Date("2026-12-22T11:00:00Z"),
    isBotBusy: () => false, onAlertMessage: async () => undefined,
  });
  t.after(() => cleanupTaskBotTest(service, root, [], () => scheduler.stop()));
  service.attachScheduleContext({ store: new ScheduleStore(), refreshEngine: () => undefined, heartbeatScheduler: scheduler });
  const { bot } = await store.createBot({ name: "Ops", heartbeat: { enabled: true, intervalMinutes: 60 } });
  const request = (method: string, suffix: string, heartbeat?: unknown) =>
    handleTaskBotAdminRoute({
      authorized: true, method, pathname: "/taskbots/" + bot.id + suffix,
      searchParams: new URLSearchParams(), readBody: async () => ({ heartbeat }),
    }, { service });
  const saved = await request("PUT", "", { everyMinutes: 15, activeHours: { start: "08:15", end: "21:30" } });
  assert.equal(saved?.status, 200);
  assert.equal((saved?.body as any).bot.heartbeat.intervalMinutes, 15);
  assert.equal((saved?.body as any).bot.heartbeat.everyMinutes, 15);
  assert.equal((await request("PUT", "/files", "- 查看服务状态"))?.status, 200);
  const view = (await request("GET", "/heartbeat"))?.body as any;
  assert.equal(view.heartbeat.everyMinutes, 15);
  assert.equal(view.heartbeat.activeHours.start, "08:15");
  assert.equal(view.heartbeat.activeHours.end, "21:30");
  assert.equal(view.state.nextRunAt, "2026-12-22T11:15:00.000Z");
  assert.equal((await new TaskBotStore(root).requireBot(bot.id)).heartbeat?.intervalMinutes, 15);
  assert.equal((await request("PUT", "", { everyMinutes: 4 }))?.status, 400);
  assert.equal((await request("PUT", "", { intervalMinutes: 120, everyMinutes: 15 }))?.status, 200);
  assert.equal((await request("PUT", "", { skipWhenBusy: false }))?.status, 200);
  const updated = (await request("GET", "/heartbeat"))?.body as any;
  assert.equal(updated.heartbeat.everyMinutes, 120);
  assert.equal(updated.state.nextRunAt, "2026-12-22T13:00:00.000Z");
});
