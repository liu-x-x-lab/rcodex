import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setImmediate, setTimeout as sleep } from "node:timers/promises";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import type { StartSessionRequest } from "./codex-session-manager.js";
import { InputRequestStore } from "./input-request-store.js";
import type { ServerMessage } from "./protocol.js";
import { parseScheduleInput, type ScheduleDefinition } from "./schedule.js";
import { ScheduleStore } from "./schedule-store.js";
import type { RemoteSession, SessionStatus } from "./session.js";
import { SessionHistoryStore, type SessionTimelineEntry } from "./session-history.js";
import { SessionInputService } from "./session-input-service.js";
import {
  SessionEventPublisher,
  SessionTerminalWaitTimeoutError,
  type WaitForSessionTerminalOptions,
} from "./session/session-event-publisher.js";
import {
  formatSessionWaitTimeoutError,
  waitForSessionUntilSettled,
  waitForSessionWithPolicy,
} from "./session/session-wait-policy.js";
import { TaskBotService, type TaskBotSessionManager } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";

const IDLE_MS = 15 * 60_000;
const CAP_MS = 16 * 60_000;
const APPROVAL_MS = 30 * 60_000;

class TimedSessions implements TaskBotSessionManager {
  readonly id = "timed-session";
  readonly interrupts: string[] = [];
  interruptBarrier?: Promise<void>;
  private nextWaitStarted?: () => void;
  private readonly events: SessionTimelineEntry[] = [];
  private session: RemoteSession = {
    id: this.id, title: "测试会话", workspacePath: "", status: "running", command: "", args: [], prompt: "",
    createdAt: new Date().toISOString(), lastUpdatedAt: new Date().toISOString(),
  };

  readonly publisher = new SessionEventPublisher({
    historyStore: new SessionHistoryStore(),
    sessionInputs: new SessionInputService(new InputRequestStore(), {
      getSession: () => undefined,
      respond: async () => undefined,
      sendAnswer: async () => undefined,
      onChanged: () => undefined,
      onRpcCompleted: () => undefined,
    }),
    getSessionById: (sessionId) => this.getSessionById(sessionId),
    onSessionFinishedBeforeEmit: () => undefined,
    onSessionFinishedAfterEmit: () => undefined,
  });

  async startSession(input: StartSessionRequest): Promise<RemoteSession> {
    this.session = { ...this.session, workspacePath: input.workspacePath ?? "", prompt: input.prompt };
    return this.session;
  }

  getSessionById(sessionId: string): RemoteSession | undefined {
    return sessionId === this.id ? this.session : undefined;
  }

  waitForSessionTerminal(
    sessionId: string, timeout: number | WaitForSessionTerminalOptions, options?: WaitForSessionTerminalOptions,
  ): Promise<RemoteSession> {
    const result = this.publisher.waitForSessionTerminal(sessionId, timeout, options);
    const started = this.nextWaitStarted;
    this.nextWaitStarted = undefined;
    started?.();
    return result;
  }

  nextWait(): Promise<void> {
    return new Promise((resolve) => { this.nextWaitStarted = resolve; });
  }

  onSessionEvent(listener: (message: ServerMessage) => void): () => void {
    return this.publisher.onSessionEvent(listener);
  }

  listRecentSessionEvents(): SessionTimelineEntry[] { return this.events; }

  async resolveApproval(): Promise<undefined> { return undefined; }

  async interruptSession(sessionId: string): Promise<RemoteSession> {
    this.interrupts.push(sessionId);
    await this.interruptBarrier;
    this.status("cancelled");
    return this.session;
  }

  status(status: SessionStatus): void {
    this.session = { ...this.session, status };
    this.publisher.emitSessionStatus(this.session);
  }

  activity(type: "session-output" | "session-timeline" = "session-output", sessionId = this.id): void {
    const timestamp = new Date().toISOString();
    this.publisher.emitLiveEvent(type === "session-output"
      ? { type, sessionId, timestamp, payload: { sessionId, stream: "stdout", chunk: "进度" } }
      : { type, sessionId, timestamp, payload: { sessionId, sequence: 1, items: [] } });
  }

  complete(): void {
    this.events.push({ message: {
      type: "session-output", sessionId: this.id, timestamp: new Date().toISOString(),
      payload: {
        sessionId: this.id, stream: "event", eventType: "item/completed",
        jsonPayload: { item: { type: "agentMessage", phase: "final_answer", text: "处理完成。" } },
      },
    } });
    this.status("completed");
  }
}

function mockTime(context: TestContext): void {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse("2026-12-07T00:00:00Z") });
}

test("终态等待：高频输出只续租时间戳，时间线事件也能续租", async (context) => {
  mockTime(context);
  const setTimer = context.mock.method(globalThis, "setTimeout");
  const sessions = new TimedSessions();
  const terminal = sessions.waitForSessionTerminal(sessions.id, { idleTimeoutMs: 20, maxWallClockMs: 100 });
  context.mock.timers.tick(15);
  const timerCount = setTimer.mock.callCount();
  for (let chunk = 0; chunk < 2_000; chunk++) sessions.activity();
  assert.equal(setTimer.mock.callCount(), timerCount);
  context.mock.timers.tick(15);
  sessions.activity("session-timeline");
  context.mock.timers.tick(16);
  sessions.complete();
  assert.equal((await terminal).status, "completed");
});

test("终态等待：其他会话的活动不续租，静默返回兼容错误码", async (context) => {
  mockTime(context);
  const sessions = new TimedSessions();
  const terminal = sessions.waitForSessionTerminal(sessions.id, { idleTimeoutMs: 20, maxWallClockMs: 100 });
  const rejected = assert.rejects(terminal, {
    name: "SessionTerminalWaitTimeoutError", kind: "idle", elapsedMs: 20, limitMs: 20,
    code: "session_terminal_wait_timeout", message: "session_terminal_wait_timeout",
  });
  context.mock.timers.tick(15);
  sessions.activity("session-output", "other-session");
  context.mock.timers.tick(5);
  await rejected;
});

test("终态等待：活跃也不能越过硬顶，兼容旧数字参数和第三参数", async (context) => {
  mockTime(context);
  const sessions = new TimedSessions();
  for (const options of [undefined, { idleTimeoutMs: 15 }]) {
    const terminal = sessions.waitForSessionTerminal(sessions.id, 30, options);
    const rejected = assert.rejects(terminal, {
      name: "SessionTerminalWaitTimeoutError", kind: "wall_clock", limitMs: 30,
      message: "session_terminal_wait_timeout",
    });
    for (let ticks = 0; ticks < 3; ticks++) {
      context.mock.timers.tick(10);
      sessions.activity();
    }
    await rejected;
  }
});

test("终态等待：取消立即清理事件、信号和两个定时器", async (context) => {
  mockTime(context);
  const { id, publisher } = new TimedSessions();
  const subscribe = publisher.onSessionEvent.bind(publisher);
  const unsubscribed = context.mock.fn();
  const subscribed = context.mock.method(publisher, "onSessionEvent", (listener) => {
    const unsubscribe = subscribe(listener);
    return () => { unsubscribe(); unsubscribed(); };
  });
  const controller = new AbortController();
  const { signal } = controller;
  const terminal = publisher.waitForSessionTerminal(id, { idleTimeoutMs: 20, maxWallClockMs: 100, abortSignal: signal });
  assert.equal(getEventListeners(signal, "abort").length, 1);
  controller.abort();
  assert.equal((await terminal).status, "running");
  assert.equal(getEventListeners(signal, "abort").length, 0);
  context.mock.timers.tick(100);
  assert.equal(unsubscribed.mock.callCount(), 1);
  await publisher.waitForSessionTerminal(id, { idleTimeoutMs: 20, abortSignal: signal });
  assert.equal(subscribed.mock.callCount(), 1);
});

test("共享策略：审批后累计执行预算，超时中断一次并报告完整上限", async (context) => {
  mockTime(context);
  const sessions = new TimedSessions();
  const terminal = waitForSessionWithPolicy(sessions, sessions.id, 50);
  const rejected = assert.rejects(terminal, (error: unknown) => error instanceof SessionTerminalWaitTimeoutError
    && error.kind === "wall_clock" && error.elapsedMs === 50 && error.limitMs === 50);
  context.mock.timers.tick(15);
  sessions.status("waiting-approval");
  await setImmediate();
  context.mock.timers.tick(500);
  const resumed = sessions.nextWait();
  sessions.status("running");
  await resumed;
  context.mock.timers.tick(34);
  assert.deepEqual(sessions.interrupts, []);
  context.mock.timers.tick(1);
  await rejected;
  assert.deepEqual(sessions.interrupts, [sessions.id]);
});

test("共享策略：审批中取消会立刻清理等待，不再触发超时中断", async (context) => {
  mockTime(context);
  const sessions = new TimedSessions();
  sessions.status("waiting-approval");
  const controller = new AbortController();
  const terminal = waitForSessionWithPolicy(sessions, sessions.id, 50, { abortSignal: controller.signal });
  await setImmediate();
  assert.equal(getEventListeners(controller.signal, "abort").length, 1);
  controller.abort();
  assert.equal((await terminal).status, "waiting-approval");
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  context.mock.timers.tick(APPROVAL_MS);
  assert.deepEqual(sessions.interrupts, []);
});

test("共享策略：有预算的任务仍可因等待审批过久而超时", async (context) => {
  mockTime(context);
  const sessions = new TimedSessions();
  sessions.status("waiting-approval");
  const terminal = waitForSessionWithPolicy(sessions, sessions.id, CAP_MS);
  const rejected = assert.rejects(terminal, (error: unknown) =>
    formatSessionWaitTimeoutError(error) === "等待人工审批超时，已发起中断。");
  await setImmediate();
  context.mock.timers.tick(APPROVAL_MS);
  await rejected;
  assert.deepEqual(sessions.interrupts, [sessions.id]);
});

test("共享策略：中断请求挂起时仍由超时策略结算", async (context) => {
  mockTime(context);
  const sessions = new TimedSessions();
  const warn = context.mock.method(console, "warn", () => undefined);
  sessions.interruptBarrier = new Promise<void>(() => {});
  const terminal = waitForSessionWithPolicy(sessions, sessions.id, CAP_MS);
  const rejected = assert.rejects(terminal, { kind: "idle", limitMs: IDLE_MS });
  context.mock.timers.tick(IDLE_MS);
  await setImmediate();
  assert.deepEqual(sessions.interrupts, [sessions.id]);
  context.mock.timers.tick(4_999);
  await setImmediate();
  assert.equal(warn.mock.callCount(), 0);
  context.mock.timers.tick(1);
  await rejected;
  assert.equal(warn.mock.calls[0]?.arguments[1]?.interruptRequestCompleted, false);
});

test("无时限等待：执行中和审批中取消均清理监听且不调用中断", async (context) => {
  mockTime(context);
  const setTimer = context.mock.method(globalThis, "setTimeout");
  for (const status of ["starting", "running", "waiting-approval"] as const) {
    const sessions = new TimedSessions();
    sessions.status(status);
    const subscribe = sessions.publisher.onSessionEvent.bind(sessions.publisher);
    const unsubscribed = context.mock.fn();
    context.mock.method(sessions.publisher, "onSessionEvent", (listener) => {
      const unsubscribe = subscribe(listener);
      return () => { unsubscribe(); unsubscribed(); };
    });
    const controller = new AbortController();
    const terminal = waitForSessionUntilSettled(sessions, sessions.id, { abortSignal: controller.signal });
    await setImmediate();
    assert.equal(getEventListeners(controller.signal, "abort").length, 1);
    controller.abort();
    assert.equal((await terminal).status, status);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    assert.equal(unsubscribed.mock.callCount(), 1);
    assert.deepEqual(sessions.interrupts, []);
  }
  assert.equal(setTimer.mock.callCount(), 0);
});

async function setupService(context: TestContext) {
  mockTime(context);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-session-policy-"));
  const store = new TaskBotStore(root);
  await store.ensureRoot();
  const { bot } = await store.createBot({
    id: "wait-bot", name: "测试智能体", provider: "codex", executionMode: "direct", taskTimeoutMs: CAP_MS,
  });
  return { root, store, bot, sessions: new TimedSessions() };
}

async function setupGroupService(context: TestContext, maxTurnWallClockMs?: number) {
  const { root, store, bot, sessions } = await setupService(context);
  const groupStore = new BotGroupStore(root);
  await groupStore.ensureRoot();
  const service = new BotGroupService({
    store: groupStore,
    taskBotStore: store,
    sessions,
    ...(maxTurnWallClockMs !== undefined ? { maxTurnWallClockMs } : {}),
  });
  context.after(async () => {
    service.dispose();
    // 中断后的异步写入可能与临时目录清理重叠，文件系统重试需要真实计时器。
    for (let attempt = 0; ; attempt++) {
      try {
        await fs.rm(root, { recursive: true, force: true });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOTEMPTY" || attempt >= 3) throw error;
        await sleep(25);
      }
    }
  });
  const group = await service.createGroup({
    name: "会话超时测试", workspacePath: root, members: [{ botId: bot.id, role: "lead", handle: "lead" }],
  });
  return { service, group, sessions };
}

for (const scenario of ["静默执行超两小时", "等待审批超一小时", "管理员停止"] as const) {
  test(`协作群：${scenario}`, async (context) => {
    const { service, group, sessions } = await setupGroupService(context);
    const waiting = sessions.nextWait();
    await service.sendGroupMessage(group.id, { content: "@lead 执行测试" });
    await waiting;

    if (scenario === "等待审批超一小时") {
      sessions.status("waiting-approval");
      await setImmediate();
      context.mock.timers.tick(2 * APPROVAL_MS + 1);
      await setImmediate();
      assert.deepEqual(sessions.interrupts, []);
      const resumed = sessions.nextWait();
      sessions.status("running");
      await resumed;
    } else if (scenario === "静默执行超两小时") {
      context.mock.timers.tick(4 * APPROVAL_MS + 1);
      await setImmediate();
      assert.equal(sessions.getSessionById(sessions.id)?.status, "running");
    }
    assert.deepEqual(sessions.interrupts, []);
    if (scenario === "管理员停止") await service.interruptGroup(group.id);
    else sessions.complete();

    await service.waitForIdle();
    const timeline = await service.getTimeline(group.id);
    const content = timeline.messages.map((message) => message.content).join("\n");
    assert.doesNotMatch(content, /回复失败|session_terminal_wait_timeout/);
    if (scenario === "管理员停止") assert.doesNotMatch(content, /处理完成。/);
    else assert.match(content, /处理完成。/);
    assert.deepEqual(sessions.interrupts, scenario === "管理员停止" ? [sessions.id] : []);
  });
}

test("协作群：持续活跃输出超过 30 分钟（45 分钟）正常完成且不中断", async (context) => {
  const { service, group, sessions } = await setupGroupService(context);
  const waiting = sessions.nextWait();
  await service.sendGroupMessage(group.id, { content: "@lead 执行测试" });
  await waiting;

  // 每分钟持续输出一次活动事件，累计 45 分钟（超过原 30 分钟硬顶）仍保持运行
  for (let minute = 0; minute < 45; minute++) {
    context.mock.timers.tick(60_000);
    sessions.activity();
    await setImmediate();
  }

  assert.equal(sessions.getSessionById(sessions.id)?.status, "running");
  assert.deepEqual(sessions.interrupts, []);
  sessions.complete();

  await service.waitForIdle();
  const timeline = await service.getTimeline(group.id);
  const content = timeline.messages.map((message) => message.content).join("\n");
  assert.doesNotMatch(content, /回复失败|session_terminal_wait_timeout/);
  assert.match(content, /处理完成。/);
  assert.deepEqual(sessions.interrupts, []);
});

test("协作群：显式传入正整数 maxTurnWallClockMs 时仍按策略超时中断", async (context) => {
  const { service, group, sessions } = await setupGroupService(context, 60_000);
  const waiting = sessions.nextWait();
  await service.sendGroupMessage(group.id, { content: "@lead 执行测试" });
  await waiting;

  context.mock.timers.tick(30_000);
  sessions.activity();
  context.mock.timers.tick(30_000);
  await service.waitForIdle();

  const timeline = await service.getTimeline(group.id);
  const content = timeline.messages.map((message) => message.content).join("\n");
  assert.match(content, /回复失败：会话执行超过最长时限（1 分钟），已发起中断/);
  assert.deepEqual(sessions.interrupts, [sessions.id]);
});

test("协作群定时任务：外层运行预算仍生效", async (context) => {
  const { service, group, sessions } = await setupGroupService(context);
  const now = new Date().toISOString();
  const schedule: ScheduleDefinition = {
    ...parseScheduleInput({
      name: "协作群定时回归", executionMode: "botgroup", targetGroupId: group.id,
      trigger: { type: "cron", expression: "0 8 * * *", timezone: "Asia/Shanghai" },
      prompt: "@lead 执行测试", maxRuntimeSeconds: 60,
    }),
    id: "timed-group-schedule", version: 1, status: "active", consecutiveFailures: 0, createdAt: now, updatedAt: now,
  };
  const run = new ScheduleStore({ schedules: [schedule] }).createRun({ scheduleId: schedule.id, plannedAt: now });
  const waiting = sessions.nextWait();
  const scheduled = service.executeScheduledPrompt({ groupId: group.id, schedule, run, timeoutMs: 60_000 });
  await waiting;
  context.mock.timers.tick(60_000);
  assert.deepEqual(await scheduled, { status: "failed", errorCode: "schedule_runtime_timeout" });
  await service.waitForIdle();
  assert.deepEqual(sessions.interrupts, [sessions.id]);
});

test("任务智能体：后台任务不限时（超过 15m 无输出、30m 墙钟与 30m 审批等待均不中断）", async (context) => {
  const { root, store, bot, sessions } = await setupService(context);
  const service = new TaskBotService({ store, sessions });
  context.after(async () => { service.close(); await fs.rm(root, { recursive: true, force: true }); });
  const waiting = sessions.nextWait();
  const { task } = await service.submitTask(bot.id, { prompt: "执行长任务", source: { platform: "test" } });
  await waiting;

  // 超过 15 分钟无输出且超过原 30 分钟墙钟上限仍不被强杀。
  context.mock.timers.tick(IDLE_MS + 1);
  context.mock.timers.tick(CAP_MS + 1);
  sessions.status("waiting-approval");
  await setImmediate();
  // 等待人工审批超过 30 分钟仍不被强杀。
  context.mock.timers.tick(31 * 60_000);
  const resumed = sessions.nextWait();
  sessions.status("running");
  await resumed;
  sessions.complete();

  await service.waitForIdle();
  const detail = await store.getTask(bot.id, task.id);
  assert.equal(detail?.status, "completed");
  assert.deepEqual(sessions.interrupts, []);
});

test("任务智能体：私聊对话不限时（超过 15m 无输出、30m 墙钟与 30m 审批等待均不中断）", async (context) => {
  const { root, store, bot, sessions } = await setupService(context);
  const service = new TaskBotService({ store, sessions });
  context.after(async () => {
    service.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const waiting = sessions.nextWait();
  const sent = await service.sendChatMessage(bot.id, { content: "执行长私聊分析" });
  await waiting;

  context.mock.timers.tick(IDLE_MS + 1);
  context.mock.timers.tick(CAP_MS + 1);
  sessions.status("waiting-approval");
  await setImmediate();
  context.mock.timers.tick(31 * 60_000);
  const resumed = sessions.nextWait();
  sessions.status("running");
  await resumed;
  sessions.complete();

  const runningTurns = (service as unknown as { runningChatTurns: Map<string, unknown> }).runningChatTurns;
  let detail = await store.getChatThread(bot.id, sent.thread.id);
  for (let i = 0; i < 60 && ((detail?.messages.length ?? 0) < 2 || runningTurns.size > 0); i += 1) {
    await setImmediate();
    await service.waitForIdle();
    detail = await store.getChatThread(bot.id, sent.thread.id);
  }
  await service.waitForIdle();
  const content = (detail?.messages ?? []).map((m) => m.content).join("\n");
  assert.doesNotMatch(content, /超过最长时限|无输出|审批超时|session_terminal_wait_timeout/);
  assert.ok((detail?.messages ?? []).length >= 2, JSON.stringify(detail?.messages));
  assert.equal(detail?.messages.at(-1)?.role, "assistant");
  assert.deepEqual(sessions.interrupts, []);
});

test("定时任务：保留超时码和中文结果，只发起一次中断", async (context) => {
  const { root, store, bot, sessions } = await setupService(context);
  const service = new TaskBotService({ store, sessions });
  context.after(async () => { service.close(); await fs.rm(root, { recursive: true, force: true }); });
  const now = new Date().toISOString();
  const schedule: ScheduleDefinition = {
    ...parseScheduleInput({
      name: "定时回归", executionMode: "taskbot", deliveryMode: "isolated", targetBotId: bot.id,
      trigger: { type: "cron", expression: "0 8 * * *", timezone: "Asia/Shanghai" },
      prompt: "执行测试", maxRuntimeSeconds: 60,
    }),
    id: "timed-schedule", version: 1, status: "active", consecutiveFailures: 0, createdAt: now, updatedAt: now,
  };
  const schedules = new ScheduleStore({ schedules: [schedule] });
  const run = schedules.createRun({ scheduleId: schedule.id, plannedAt: now });
  const waiting = sessions.nextWait();
  const scheduled = service.executeScheduledTask({ botId: bot.id, schedule, run, timeoutMs: 60_000 });
  await waiting;
  context.mock.timers.tick(60_000);
  const result = await scheduled;
  assert.equal(result.status, "failed");
  assert.equal(result.errorCode, "schedule_runtime_timeout");
  assert.match(result.answer ?? "", /超过最长时限（1 分钟）/);
  assert.deepEqual(sessions.interrupts, [sessions.id]);
});
