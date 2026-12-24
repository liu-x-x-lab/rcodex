import assert from "node:assert/strict";
import test from "node:test";
import type { ServerMessage } from "./protocol.js";
import {
  ScheduleExecutor,
  type ScheduleSessionManager,
} from "./schedule-executor.js";
import { ScheduleStore } from "./schedule-store.js";
import type {
  RemoteSession,
  SessionType,
} from "./session.js";
import type {
  ScheduleDefinition,
  ScheduleRun,
} from "./schedule.js";
import type { SessionTimelineEntry } from "./session-history.js";
import type { SessionTokenUsageSnapshot } from "./session-token-usage.js";

const NOW = new Date("2026-08-23T00:00:00.000Z");

test("同一运行并发派发和恢复共用一次执行，终态不重放", async () => {
  let calls = 0;
  const { store, run, executor } = setup(schedule("assistant", { providerConfigId: "p" }), {
    startSession: async () => { calls++; return session("only", "running"); },
  });
  await Promise.all([executor.execute(run.id), executor.execute(run.id), executor.recover(run.id)]);
  await executor.execute(run.id);
  assert.equal(calls, 1);
  assert.equal(store.listOutbox().total, 1);
});

for (const missing of [false, true]) {
  test(`普通简报${missing ? "执行会话丢失" : "被重启取消"}按当轮快照新建会话`, async () => {
    const definition = schedule("assistant", { providerConfigId: "fixed", model: "fixed-model" });
    const requests: any[] = [];
    const { store, run, executor } = setup(definition, {
      getSessionById: () => missing ? undefined : ({ ...session("old", "cancelled"), runtime: "assistant-api",
        interruptionReason: "gateway_restart", scheduleId: definition.id, scheduleRunId: run.id }),
      startSession: async (input) => { requests.push(input); return session("replacement", "running"); },
    });
    store.updateRun(run.id, (r) => ({ ...r, status: "running", sessionId: "old", startedAt: NOW.toISOString(), executionSnapshot: definition }));
    store.updateSchedule(definition.id, 1, (s) => ({ ...s, providerConfigId: "other", model: "other" }));
    const result = await executor.recover(run.id);
    assert.equal(result.status, "succeeded");
    assert.equal(result.sessionId, "replacement");
    assert.equal(result.recoveryCount, 1);
    assert.equal(result.previousSessionId, "old");
    assert.equal(requests[0].providerConfigId, "fixed");
    assert.equal(requests[0].runtimeConfig.model, "fixed-model");
    assert.equal(store.listOutbox().total, 1);
  });
}

test("用户停止不重跑；恢复次数及总时限均有界", async () => {
  for (const mode of ["user", "limit", "timeout"] as const) {
    const definition = schedule("assistant", { providerConfigId: "fixed" });
    let starts = 0;
    const { store, run, executor } = setup(definition, {
      getSessionById: () => ({ ...session("old", "cancelled"), runtime: "assistant-api",
        interruptionReason: mode === "user" ? undefined : "gateway_restart", scheduleId: definition.id, scheduleRunId: run.id }),
      startSession: async () => { starts++; return session("bad", "running"); },
      waitForSessionTerminal: async () => session("old", "cancelled"),
    });
    store.updateRun(run.id, (r) => ({ ...r, status: "running", sessionId: "old", executionSnapshot: definition,
      recoveryCount: mode === "limit" ? 1 : 0,
      startedAt: new Date(NOW.getTime() - (mode === "timeout" ? 901_000 : 0)).toISOString() }));
    const result = await executor.recover(run.id);
    assert.equal(starts, 0);
    assert.equal(result.errorCode, mode === "user" ? "schedule_session_cancelled"
      : mode === "limit" ? "schedule_recovery_limit" : "schedule_runtime_timeout");
  }
});

test("恢复启动失败落终态，不永久停留运行中", async () => {
  const definition = schedule("assistant", { providerConfigId: "fixed" });
  const { store, run, executor } = setup(definition, { startSession: async () => { throw new Error("schedule_provider_unavailable"); } });
  store.updateRun(run.id, (r) => ({ ...r, status: "running", sessionId: "missing", startedAt: NOW.toISOString(), executionSnapshot: definition }));
  const result = await executor.recover(run.id);
  assert.equal(result.status, "needs_attention");
  assert.equal(result.errorCode, "schedule_provider_unavailable");
});

test("运行期间切换 Provider 和通知只影响下一轮，快照恢复保持原投递", async () => {
  let started!: () => void;
  let finish!: () => void;
  const began = new Promise<void>((resolve) => { started = resolve; });
  const done = new Promise<void>((resolve) => { finish = resolve; });
  const requests: import("./codex-session-manager.js").StartSessionRequest[] = [];
  const definition = schedule("assistant", { providerConfigId: "a", providerDisplayName: "服务 A", model: "a1", sourceSessionId: "original" });
  const { store, run, executor, manager } = setup(definition, {
    startSession: async (input) => { requests.push(input); return session("isolated", "running"); },
    continueSession: async () => { throw new Error("不得修改原对话"); },
    waitForSessionTerminal: async (id) => { started(); await done; return session(id, "completed"); },
  });
  const executing = executor.execute(run.id);
  await began;
  assert.equal(store.getRun(run.id)?.executionSnapshot?.providerConfigId, "a");
  store.updateSchedule(definition.id, 1, (current) => ({ ...current, providerConfigId: "b", providerDisplayName: "服务 B", model: "b1", notificationChannelIds: ["new-channel"] }));
  const snapshot = store.getRun(run.id)!;
  const recoveredStore = new ScheduleStore({ schedules: store.listAllSchedules(), runs: [structuredClone(snapshot)] });
  finish();
  const result = await executing;
  assert.equal(requests[0]?.providerConfigId, "a");
  assert.equal(result.providerConfigId, "a");
  assert.equal(result.model, "a1");
  assert.equal(result.executionSnapshot, undefined);
  assert.equal(store.listOutbox().items[0]?.channelId, "channel-1");
  const recovering = new ScheduleExecutor(recoveredStore, { ...manager, getSessionById: (id) => session(id, "completed") });
  await recovering.recover(run.id);
  assert.equal(recoveredStore.listOutbox().items[0]?.channelId, "channel-1");
  const next = store.createRun({ scheduleId: definition.id, plannedAt: "2026-08-25T00:00:00Z" });
  const nextResult = await executor.execute(next.id);
  assert.equal(requests[1]?.providerConfigId, "b");
  assert.equal(requests[1]?.runtimeConfig?.model, "b1");
  assert.equal(nextResult.providerDisplayName, "服务 B");
});

test("旧任务缺少配置在启动前停下，不回退 Provider", async () => {
  let calls = 0;
  const { store, run, manager } = setup(schedule("assistant"), { startSession: async () => { calls++; return session("bad", "running"); } });
  const executor = new ScheduleExecutor(store, manager, { prepareExecution: async () => { throw new Error("schedule_provider_required"); } });
  const result = await executor.execute(run.id);
  assert.equal(calls, 0);
  assert.equal(result.status, "needs_attention");
  assert.equal(store.getSchedule(run.scheduleId)?.status, "paused");
});

function schedule(
  executionMode: ScheduleDefinition["executionMode"],
  overrides: Partial<ScheduleDefinition> = {},
): ScheduleDefinition {
  return {
    id: `schedule-${executionMode}`,
    version: 1,
    name: "定时任务",
    description: "",
    executionMode,
    trigger: {
      type: "cron",
      expression: "0 8 * * *",
      timezone: "Asia/Shanghai",
    },
    prompt: "执行任务",
    workspacePath: executionMode === "development" ? "/data/project" : undefined,
    targetSessionId: executionMode === "heartbeat" ? "target-session" : undefined,
    skillName: executionMode === "development" ? "systematic-debugging" : undefined,
    model: "gpt-5.6",
    reasoningEffort: "high",
    serviceTier: "fast",
    permissionMode: executionMode === "development" ? "auto" : undefined,
    notificationChannelIds: ["channel-1"],
    notifyOnFailure: true,
    notificationSummaryMaxChars: 800,
    status: "active",
    maxRuntimeSeconds: 900,
    maxHeartbeatWaitSeconds: 600,
    maxConsecutiveFailures: 3,
    consecutiveFailures: 0,
    nextRunAt: "2026-08-24T00:00:00.000Z",
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  };
}

function session(
  id: string,
  status: RemoteSession["status"],
  sessionType: SessionType = "assistant",
): RemoteSession {
  return {
    id,
    sessionType,
    provider: "codex",
    providerSessionId: `thread-${id}`,
    title: "执行会话",
    workspacePath: sessionType === "development" ? "/data/project" : "",
    status,
    canResume: true,
    resumeStatus: "resumable",
    command: "codex app-server",
    args: [],
    prompt: "执行任务",
    createdAt: NOW.toISOString(),
    lastUpdatedAt: NOW.toISOString(),
  };
}

function finalAnswer(sessionId: string, text = "最终摘要"): SessionTimelineEntry {
  const message: ServerMessage = {
    type: "session-output",
    sessionId,
    timestamp: NOW.toISOString(),
    payload: {
      sessionId,
      stream: "event",
      eventType: "item/completed",
      jsonPayload: {
        item: { type: "agentMessage", phase: "final_answer", text },
      },
    },
  };
  return { message };
}

function tokenUsage(): SessionTokenUsageSnapshot {
  return {
    totalTokens: 120,
    totalInputTokens: 80,
    totalCachedInputTokens: 0,
    totalOutputTokens: 40,
    totalReasoningOutputTokens: 10,
    lastTokens: 120,
    lastInputTokens: 80,
    lastCachedInputTokens: 0,
    lastOutputTokens: 40,
    lastReasoningOutputTokens: 10,
    lastEventTokens: 120,
    modelContextWindow: 200_000,
    updatedAt: NOW.toISOString(),
    isDeltaMode: false,
  };
}

function setup(
  definition: ScheduleDefinition,
  managerOverrides: Partial<ScheduleSessionManager & {
    publishSessionEvent(message: ServerMessage): void;
  }> = {},
) {
  const store = new ScheduleStore({ schedules: [definition] });
  const run = store.createRun({
    scheduleId: definition.id,
    plannedAt: NOW.toISOString(),
    now: NOW.toISOString(),
  });
  const createdSession = session("created-session", "running",
    definition.executionMode === "development" ? "development" : "assistant");
  const manager: ScheduleSessionManager & {
    publishSessionEvent(message: ServerMessage): void;
  } = {
    startSession: async () => createdSession,
    continueSession: async () => session("target-session", "running"),
    getSessionById: () => undefined,
    waitForSessionTerminal: async (sessionId) => session(sessionId, "completed"),
    listRecentSessionEvents: (sessionId) => [finalAnswer(sessionId)],
    interruptSession: async (sessionId) => session(sessionId, "cancelled"),
    publishSessionEvent: () => {},
    listSessions: () => [],
    deleteSession: () => false,
    ...managerOverrides,
  };
  const executor = new ScheduleExecutor(store, manager, {
    now: () => new Date(NOW),
    sleep: async () => {},
    tokenUsage: { getSession: () => tokenUsage() },
  });
  return { store, run, manager, executor };
}

test("无来源会话的日常助手 Schedule 创建新会话并记录结果、Token 和通知", async () => {
  const starts: unknown[] = [];
  const definition = schedule("assistant");
  const { store, run, executor } = setup(definition, {
    startSession: async (input) => {
      starts.push(input);
      return session("assistant-run", "running", "assistant");
    },
  });

  const result = await executor.execute(run.id);

  assert.equal((starts[0] as { sessionType?: string }).sessionType, "assistant");
  assert.equal((starts[0] as { workspacePath?: string }).workspacePath, undefined);
  assert.equal(
    (starts[0] as { scheduleToolsEnabled?: boolean }).scheduleToolsEnabled,
    false,
  );
  assert.equal((starts[0] as { scheduleId?: string }).scheduleId, definition.id);
  assert.equal((starts[0] as { scheduleRunId?: string }).scheduleRunId, run.id);
  assert.equal((starts[0] as { internalOrigin?: string }).internalOrigin, "schedule");
  assert.equal((starts[0] as { hiddenAt?: string }).hiddenAt, undefined);
  assert.equal(result.status, "succeeded");
  assert.equal(result.resultSummary, "最终摘要");
  assert.equal(result.totalTokens, 120);
  assert.equal(result.inputTokens, 80);
  assert.equal(result.outputTokens, 40);
  assert.equal(store.listOutbox().total, 1);
});

test("每次完成保存独立正文，保存故障不改写执行成功结论", async () => {
  for (const failWrite of [false, true]) {
    const content = "完整结果🙂\n".repeat(600);
    const f = setup(schedule("assistant"), { listRecentSessionEvents: (id) => [finalAnswer(id, content)] });
    const writes: Array<{ id: string; content: string }> = [];
    const executor = new ScheduleExecutor(f.store, f.manager, { now: () => new Date(NOW),
      saveRunOutput: (id, text) => { writes.push({ id, content: text }); if (failWrite) throw new Error("disk full"); } });
    const result = await executor.execute(f.run.id);
    assert.equal(result.status, "succeeded");
    assert.deepEqual(writes, [{ id: f.run.id, content: content.trim() }]);
    assert.ok(result.resultSummary!.length < content.length);
  }
});

test("未产生模型输出的运行标记为状态说明，避免详情误称正文已丢失", async () => {
  for (const status of ["completed", "failed"] as const) {
    const f = setup(schedule("assistant"), {
      listRecentSessionEvents: () => [],
      waitForSessionTerminal: async (id) => session(id, status),
    });
    const result = await f.executor.execute(f.run.id);
    assert.equal(result.resultSource, "status");
    assert.ok(result.resultSummary);
  }
});

test("定时助手按执行轮次保存具体失败和检索摘要，不混入其他轮次", async () => {
  for (const matching of [true, false]) {
    const result = { turnId: matching ? "this-turn" : "other-turn", searchRequired: true, webAllowed: true,
      searchCount: 3, searchSuccessCount: 2, reusedSearchCount: 0, modelRequests: 4, emptyRetries: 1, searchCorrections: 0,
      error: { code: "assistant_empty_response", message: "模型未返回回复内容，已尝试恢复一次。" } };
    const f = setup(schedule("assistant"), {
      getSessionById: (id) => ({ ...session(id, "running"), activeTurnId: "this-turn" }),
      waitForSessionTerminal: async (id) => ({ ...session(id, "failed"), assistantTurnResult: result }),
      listRecentSessionEvents: () => [],
    });
    const completed = await f.executor.execute(f.run.id);
    assert.equal(completed.errorCode, "schedule_session_failed");
    assert.equal(completed.assistantResult?.searchCount, matching ? 3 : undefined);
    if (matching) assert.equal(completed.resultSummary, result.error.message);
    else assert.doesNotMatch(completed.resultSummary!, /已尝试恢复/);
  }
});

test("微信通知入队完整正文，摘要预算不截断正文，超额明确失败", async () => {
  for (const content of ["新闻🙂\n".repeat(1300), "超".repeat(30000)]) {
    const { store, run, executor } = setup(schedule("assistant"), {
      listRecentSessionEvents: (sessionId) => [finalAnswer(sessionId, content)],
    });
    store.saveChannel({ id: "channel-1", type: "ilink", name: "微信", enabled: true,
      status: "connected", createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() });
    await executor.execute(run.id);
    const entry = store.listOutbox().items[0]!;
    assert.ok([...entry.summary].length <= 800);
    if (Buffer.byteLength(content) < 64 * 1024) {
      assert.equal(entry.content, content.trim());
      assert.equal(entry.preparationErrorCode, undefined);
    } else {
      assert.equal(entry.content, undefined);
      assert.equal(entry.preparationErrorCode, "ilink_message_too_long");
    }
  }
});

test("日常助手 Schedule 默认续写发起会话而不创建新会话", async () => {
  const starts: unknown[] = [];
  const continues: unknown[] = [];
  const { run, executor } = setup(
    schedule("assistant", { sourceSessionId: "source-session" }),
    {
      getSessionById: (sessionId) =>
        session(sessionId, "completed", "assistant"),
      startSession: async (input) => {
        starts.push(input);
        return session("unexpected-session", "running");
      },
      continueSession: async (input) => {
        continues.push(input);
        return session("source-session", "running", "assistant");
      },
    },
  );

  const result = await executor.execute(run.id);

  assert.deepEqual(starts, []);
  assert.deepEqual(continues, [{
    sessionId: "source-session",
    prompt: "执行任务",
    scheduleToolsEnabled: false,
    runtimeConfig: {
      model: "gpt-5.6",
      reasoningEffort: "high",
      serviceTier: "fast",
    },
  }]);
  assert.equal(result.status, "succeeded");
  assert.equal(result.sessionId, "source-session");
});

test("显式隔离的日常助手 Schedule 仍创建独立会话", async () => {
  let startCalls = 0;
  let continueCalls = 0;
  const starts: unknown[] = [];
  const { run, executor } = setup(
    schedule("assistant", {
      sourceSessionId: "source-session",
      deliveryMode: "isolated",
    }),
    {
      getSessionById: (sessionId) => session(sessionId, "completed"),
      startSession: async (input) => {
        startCalls += 1;
        starts.push(input);
        return session("isolated-session", "running");
      },
      continueSession: async () => {
        continueCalls += 1;
        return session("source-session", "running");
      },
    },
  );

  const result = await executor.execute(run.id);

  assert.equal(startCalls, 1);
  assert.equal(continueCalls, 0);
  assert.equal(result.sessionId, "isolated-session");
  assert.equal((starts[0] as { scheduleRunId?: string }).scheduleRunId, run.id);
  assert.equal((starts[0] as { internalOrigin?: string }).internalOrigin, "schedule");
  assert.equal((starts[0] as { hiddenAt?: string }).hiddenAt, undefined);
});

test("隔离执行把有界完整结果回写发起会话并让通知指向发起会话", async () => {
  const published: ServerMessage[] = [];
  const longAnswer = `结果正文${"详".repeat(20_100)}`;
  const { store, run, executor } = setup(
    schedule("assistant", {
      sourceSessionId: "source-session",
      deliveryMode: "isolated",
    }),
    {
      startSession: async () => session("isolated-session", "running"),
      listRecentSessionEvents: (sessionId) => [
        finalAnswer(sessionId, longAnswer),
      ],
      publishSessionEvent: (message) => published.push(message),
    },
  );

  const result = await executor.execute(run.id);

  assert.equal(published.length, 1);
  const event = published[0];
  assert.equal(event?.type, "schedule-run-result");
  if (event?.type !== "schedule-run-result") {
    assert.fail("缺少定时任务结果事件");
  }
  assert.equal(event.sessionId, "source-session");
  assert.equal(event.payload.scheduleId, "schedule-assistant");
  assert.equal(event.payload.scheduleRunId, run.id);
  assert.equal(event.payload.scheduleName, "定时任务");
  assert.equal(event.payload.status, "succeeded");
  assert.equal(event.payload.executionSessionId, "isolated-session");
  assert.equal([...event.payload.resultSummary].length, 2_000);
  assert.equal([...event.payload.content].length, 20_000);
  assert.equal(event.payload.content.startsWith("结果正文"), true);
  assert.equal(result.resultSummary, event.payload.resultSummary);
  assert.equal(store.listOutbox().items[0]?.sessionId, "source-session");
});

test("发起会话直接续写成功时不重复发布结果卡", async () => {
  const published: ServerMessage[] = [];
  const { run, executor } = setup(
    schedule("assistant", { sourceSessionId: "source-session" }),
    {
      getSessionById: (sessionId) => session(sessionId, "completed"),
      continueSession: async () => session("source-session", "running"),
      publishSessionEvent: (message) => published.push(message),
    },
  );

  const result = await executor.execute(run.id);

  assert.equal(result.sessionId, "source-session");
  assert.deepEqual(published, []);
});

test("来源会话持续忙碌时只做一次隔离兜底而不跳过运行", async () => {
  let startCalls = 0;
  let waitCalls = 0;
  const { run, executor } = setup(
    schedule("assistant", { sourceSessionId: "source-session" }),
    {
      getSessionById: (sessionId) => session(sessionId, "running"),
      waitForSessionTerminal: async (sessionId) => {
        waitCalls += 1;
        if (sessionId === "source-session") {
          throw new Error("session_terminal_wait_timeout");
        }
        return session(sessionId, "completed");
      },
      startSession: async () => {
        startCalls += 1;
        return session("fallback-session", "running");
      },
    },
  );

  const result = await executor.execute(run.id);

  assert.equal(startCalls, 1);
  assert.equal(waitCalls, 2);
  assert.equal(result.status, "succeeded");
  assert.equal(result.sessionId, "fallback-session");
});

for (const scenario of [
  {
    name: "缺失",
    target: undefined,
    continueResult: session("source-session", "running"),
  },
  {
    name: "等待授权",
    target: session("source-session", "waiting-approval"),
    continueResult: session("source-session", "running"),
  },
  {
    name: "不可恢复",
    target: { ...session("source-session", "completed"), canResume: false },
    continueResult: session("source-session", "running"),
  },
  {
    name: "续写时失效",
    target: session("source-session", "completed"),
    continueResult: undefined,
  },
] as const) {
  test(`来源会话${scenario.name}时转为隔离执行`, async () => {
    let startCalls = 0;
    const { run, executor } = setup(
      schedule("assistant", { sourceSessionId: "source-session" }),
      {
        getSessionById: () => scenario.target,
        continueSession: async () => scenario.continueResult,
        startSession: async () => {
          startCalls += 1;
          return session("fallback-session", "running");
        },
      },
    );

    const result = await executor.execute(run.id);

    assert.equal(startCalls, 1);
    assert.equal(result.status, "succeeded");
    assert.equal(result.sessionId, "fallback-session");
  });
}

test("研发 Schedule 固定工作区、auto 权限和一个 Skill", async () => {
  const starts: unknown[] = [];
  const { run, executor } = setup(schedule("development"), {
    startSession: async (input) => {
      starts.push(input);
      return session("development-run", "running", "development");
    },
  });

  await executor.execute(run.id);

  assert.deepEqual(starts[0], {
    sessionType: "development",
    scheduleToolsEnabled: false,
    approvalDelegationPolicy: "bot-delegated",
    workspacePath: "/data/project",
    prompt: "执行任务",
    title: "定时任务",
    provider: "codex",
    runtimeConfig: {
      model: "gpt-5.6",
      reasoningEffort: "high",
      serviceTier: "fast",
      permissionMode: "auto",
    },
    skillName: "systematic-debugging",
    scheduleId: "schedule-development",
    scheduleRunId: run.id,
    internalOrigin: "schedule",
  });
});

test("Heartbeat 等待运行中的原会话后追加一轮", async () => {
  const waits: string[] = [];
  let target = session("target-session", "running", "development");
  const continues: unknown[] = [];
  const { run, executor } = setup(schedule("heartbeat"), {
    getSessionById: () => target,
    waitForSessionTerminal: async (sessionId) => {
      waits.push(sessionId);
      target = session("target-session", "completed", "development");
      return target;
    },
    continueSession: async (input) => {
      continues.push(input);
      return session("target-session", "running", "development");
    },
  });

  const result = await executor.execute(run.id);

  assert.deepEqual(waits, ["target-session", "target-session"]);
  assert.deepEqual(continues, [{
    sessionId: "target-session",
    prompt: "执行任务",
    scheduleToolsEnabled: false,
  }]);
  assert.equal(result.sessionId, "target-session");
  assert.equal(result.status, "succeeded");
});

test("Heartbeat 目标失效时进入 needs_attention 并暂停任务", async () => {
  const definition = schedule("heartbeat");
  const { store, run, executor } = setup(definition, {
    getSessionById: () => undefined,
  });

  const result = await executor.execute(run.id);

  assert.equal(result.status, "needs_attention");
  assert.equal(result.errorCode, "schedule_target_session_not_found");
  assert.equal(store.getSchedule(definition.id)?.status, "paused");
});

test("会话等待审批时进入 needs_attention 而不是无限等待", async () => {
  const definition = schedule("assistant");
  const { store, run, executor } = setup(definition, {
    waitForSessionTerminal: async (sessionId) =>
      session(sessionId, "waiting-approval"),
  });

  const result = await executor.execute(run.id);

  assert.equal(result.status, "needs_attention");
  assert.equal(result.errorCode, "schedule_session_requires_approval");
  assert.equal(store.getSchedule(definition.id)?.status, "paused");
});

test("运行超时会尝试中断并记录失败", async () => {
  let interrupted = false;
  const { run, executor } = setup(schedule("assistant"), {
    waitForSessionTerminal: async () => {
      throw new Error("session_terminal_wait_timeout");
    },
    interruptSession: async (sessionId) => {
      interrupted = true;
      return session(sessionId, "cancelled");
    },
  });

  const result = await executor.execute(run.id);

  assert.equal(interrupted, true);
  assert.equal(result.status, "failed");
  assert.equal(result.errorCode, "schedule_runtime_timeout");
});

test("重启恢复运行记录只等待原会话而不重复创建", async () => {
  let startCalls = 0;
  const { store, run, executor } = setup(schedule("assistant"), {
    startSession: async () => {
      startCalls += 1;
      return session("unexpected", "running");
    },
    getSessionById: (sessionId) => session(sessionId, "running", "assistant"),
    waitForSessionTerminal: async (sessionId) =>
      session(sessionId, "completed", "assistant"),
  });
  store.updateRun(run.id, (current) => ({
    ...current,
    status: "running",
    sessionId: "existing-session",
  }));

  const recovered = await executor.recover(run.id);

  assert.equal(startCalls, 0);
  assert.equal(recovered.status, "succeeded");
  assert.equal(recovered.sessionId, "existing-session");
});

test("全局最多同时执行两个 LLM 定时任务", async () => {
  const definitions = ["one", "two", "three"].map((id) =>
    schedule("assistant", { id: `schedule-${id}` })
  );
  const store = new ScheduleStore({ schedules: definitions });
  const runs = definitions.map((definition) => store.createRun({
    scheduleId: definition.id,
    plannedAt: NOW.toISOString(),
    now: NOW.toISOString(),
  }));
  let active = 0;
  let maxActive = 0;
  const releases: Array<() => void> = [];
  const manager: ScheduleSessionManager = {
    startSession: async () => session(`session-${active}`, "running"),
    continueSession: async () => undefined,
    getSessionById: () => undefined,
    waitForSessionTerminal: async (sessionId) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise<void>((resolve) => releases.push(resolve));
      active -= 1;
      return session(sessionId, "completed");
    },
    listRecentSessionEvents: (sessionId) => [finalAnswer(sessionId)],
    interruptSession: async () => undefined,
    publishSessionEvent: () => {},
    listSessions: () => [],
    deleteSession: () => false,
  };
  const executor = new ScheduleExecutor(store, manager, {
    now: () => new Date(NOW),
    tokenUsage: { getSession: () => undefined },
  });

  const pending = runs.map((item) => executor.execute(item.id));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(maxActive, 2);
  releases.splice(0).forEach((release) => release());
  await new Promise((resolve) => setImmediate(resolve));
  releases.splice(0).forEach((release) => release());
  await Promise.all(pending);
  assert.equal(maxActive, 2);
});
