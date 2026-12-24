import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  applyBotScheduleActions,
  buildBotSchedulePromptDirective,
} from "./bot-schedule-actions.js";
import { parseScheduleInput } from "./schedule.js";
import { ScheduleConfigurationService } from "./schedule-configuration.js";
import { ScheduleExecutor } from "./schedule-executor.js";
import { MAX_ACTIVE_SCHEDULES_PER_TARGET, ScheduleStore } from "./schedule-store.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import {
  hasActionableHeartbeatChecklist,
  isSilentHeartbeatOk,
  isWithinHeartbeatActiveHours,
  parseHeartbeatPrecheckDirective,
  runHeartbeatPrecheckCommand,
  TaskBotHeartbeatScheduler,
} from "./taskbot-heartbeat.js";
import { TaskBotStore } from "./taskbot-store.js";
import { parseTaskBotHeartbeatConfig } from "./taskbot-types.js";

async function makeTempDir(prefix: string): Promise<string> {
  return await fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

test("parseScheduleInput 支持 taskbot 与 botgroup 目标并校验冲突字段", () => {
  const now = new Date("2026-12-02T01:00:00.000Z");

  const botSchedule = parseScheduleInput({
    name: "小助手每日巡检",
    executionMode: "taskbot",
    targetBotId: "bot-alpha",
    trigger: { type: "cron", expression: "0 9 * * *", timezone: "Asia/Shanghai" },
    prompt: "检查仓库构建状态",
  }, now);
  assert.equal(botSchedule.executionMode, "taskbot");
  assert.equal(botSchedule.targetBotId, "bot-alpha");

  const groupSchedule = parseScheduleInput({
    name: "群每日晨会",
    executionMode: "botgroup",
    targetGroupId: "grp-core",
    targetMentions: ["bot-lead", "bot-dev"],
    trigger: { type: "cron", expression: "30 9 * * *", timezone: "Asia/Shanghai" },
    prompt: "同步昨日进展与风险",
  }, now);
  assert.equal(groupSchedule.executionMode, "botgroup");
  assert.equal(groupSchedule.targetGroupId, "grp-core");
  assert.deepEqual(groupSchedule.targetMentions, ["bot-lead", "bot-dev"]);

  assert.throws(
    () => parseScheduleInput({
      name: "缺少 botId",
      executionMode: "taskbot",
      trigger: { type: "cron", expression: "0 9 * * *", timezone: "Asia/Shanghai" },
      prompt: "test",
    }, now),
    /schedule_target_bot_required/,
  );

  assert.throws(
    () => parseScheduleInput({
      name: "缺少 groupId",
      executionMode: "botgroup",
      trigger: { type: "cron", expression: "0 9 * * *", timezone: "Asia/Shanghai" },
      prompt: "test",
    }, now),
    /schedule_target_group_required/,
  );
});

test("ScheduleStore 强制单小助手最多 20 条活跃定时任务并聚合目标摘要", () => {
  const store = new ScheduleStore();
  const now = "2026-12-02T01:00:00.000Z";
  for (let i = 0; i < MAX_ACTIVE_SCHEDULES_PER_TARGET; i += 1) {
    store.createSchedule({
      id: `sched-${i}`,
      version: 1,
      name: `任务 ${i}`,
      description: "",
      executionMode: "taskbot",
      targetBotId: "bot-a",
      trigger: { type: "cron", expression: "0 9 * * *", timezone: "Asia/Shanghai" },
      prompt: "巡检",
      notificationChannelIds: [],
      notifyOnFailure: true,
      notificationSummaryMaxChars: 800,
      maxRuntimeSeconds: 900,
      maxHeartbeatWaitSeconds: 600,
      maxConsecutiveFailures: 3,
      status: "active",
      consecutiveFailures: 0,
      nextRunAt: `2026-12-03T0${String(i % 9)}:00:00.000Z`,
      createdAt: now,
      updatedAt: now,
    });
  }

  assert.throws(
    () => store.createSchedule({
      id: "sched-overflow",
      version: 1,
      name: "超限任务",
      description: "",
      executionMode: "taskbot",
      targetBotId: "bot-a",
      trigger: { type: "cron", expression: "0 10 * * *", timezone: "Asia/Shanghai" },
      prompt: "巡检",
      notificationChannelIds: [],
      notifyOnFailure: true,
      notificationSummaryMaxChars: 800,
      maxRuntimeSeconds: 900,
      maxHeartbeatWaitSeconds: 600,
      maxConsecutiveFailures: 3,
      status: "active",
      consecutiveFailures: 0,
      nextRunAt: "2026-12-03T10:00:00.000Z",
      createdAt: now,
      updatedAt: now,
    }),
    /schedule_target_active_limit_exceeded/,
  );

  store.createRun({ scheduleId: "sched-0", plannedAt: now, now });
  const summary = store.summarizeTargetSchedules({ botId: "bot-a" });
  assert.equal(summary.totalCount, MAX_ACTIVE_SCHEDULES_PER_TARGET);
  assert.equal(summary.activeCount, MAX_ACTIVE_SCHEDULES_PER_TARGET);
  assert.equal(summary.runningCount, 1);
  assert.equal(summary.nextRunAt, "2026-12-03T00:00:00.000Z");
});

test("ScheduleConfigurationService 与 ScheduleExecutor 支持非 Codex 小助手与协作群执行", async () => {
  const store = new ScheduleStore();
  const configService = new ScheduleConfigurationService({
    catalog: async () => ({ providers: [], defaultProvider: "codex" } as never),
    channels: () => [],
    session: () => undefined,
    getTaskBot: async (botId) => (
      botId === "bot-claude"
        ? { id: "bot-claude", name: "小美", enabled: true, provider: "claude-code", model: "claude-sonnet-4-6" }
        : undefined
    ),
    getBotGroup: async (groupId) => (
      groupId === "grp-ops"
        ? { id: "grp-ops", name: "运维群", enabled: true, memberCount: 3 }
        : undefined
    ),
  });

  const now = new Date("2026-12-02T01:00:00.000Z");
  const preparedBot = await configService.prepare(
    parseScheduleInput({
      name: "小美检查日志",
      executionMode: "taskbot",
      targetBotId: "bot-claude",
      trigger: { type: "cron", expression: "0 9 * * *", timezone: "Asia/Shanghai" },
      prompt: "检查错误日志",
    }, now),
  );
  assert.equal(preparedBot.targetBotName, "小美");
  assert.equal(preparedBot.model, "claude-sonnet-4-6");

  const preparedGroup = await configService.prepare(
    parseScheduleInput({
      name: "运维群例会",
      executionMode: "botgroup",
      targetGroupId: "grp-ops",
      trigger: { type: "cron", expression: "0 10 * * *", timezone: "Asia/Shanghai" },
      prompt: "巡检集群",
    }, now),
  );
  assert.equal(preparedGroup.targetGroupName, "运维群");

  store.createSchedule({
    ...preparedGroup,
    id: "sched-grp-1",
    version: 1,
    status: "active",
    consecutiveFailures: 0,
    nextRunAt: "2026-12-03T02:00:00.000Z",
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
  const run = store.createRun({
    scheduleId: "sched-grp-1",
    plannedAt: now.toISOString(),
    now: now.toISOString(),
  });

  const outputs = new Map<string, string>();
  const executor = new ScheduleExecutor(store, {
    startSession: async () => { throw new Error("unexpected"); },
    continueSession: async () => undefined,
    getSessionById: () => undefined,
    waitForSessionTerminal: async () => { throw new Error("unexpected"); },
    listRecentSessionEvents: () => [],
    interruptSession: async () => undefined,
    publishSessionEvent: () => undefined,
    listSessions: () => [],
    deleteSession: () => false,
  }, {
    saveRunOutput: (id, content) => outputs.set(id, content),
    executeBotGroupSchedule: async ({ groupId }) => ({
      status: "succeeded",
      answer: `群 ${groupId} 巡检通过，无异常。`,
    }),
  });

  const finished = await executor.execute(run.id);
  assert.equal(finished.status, "succeeded");
  assert.match(finished.resultSummary ?? "", /巡检通过/);
  assert.match(outputs.get(run.id) ?? "", /巡检通过/);
});

test("bot-schedule-actions 支持对话内直接生效创建、暂停、删除、更新 Heartbeat 且严格作用域隔离", async () => {
  const store = new ScheduleStore();
  let refreshed = 0;
  let updatedChecklist = "";
  const now = () => new Date("2026-12-02T01:00:00.000Z");

  const directive = buildBotSchedulePromptDirective({
    scope: { kind: "taskbot", botId: "bot-1", botName: "研发助手" },
    existingSchedules: [],
    now: now(),
  });
  assert.match(directive, /rcodex-schedule-action/);

  const rawReply = [
    "好的，已经为你安排好 30 分钟后复查，并开启了周期巡检。",
    "```rcodex-schedule-action",
    JSON.stringify({
      action: "create",
      name: "复查构建状态",
      prompt: "检查刚才提交的 CI 状态",
      trigger: { type: "once", delayMinutes: 30 },
    }),
    "```",
    "```rcodex-schedule-action",
    JSON.stringify({
      action: "update_heartbeat",
      enabled: true,
      intervalMinutes: 15,
      checklist: "## 巡检清单\n- 检查 CI 是否有失败",
    }),
    "```",
  ].join("\n");

  const applied = await applyBotScheduleActions(
    rawReply,
    { kind: "taskbot", botId: "bot-1", botName: "研发助手", provider: "codex", model: "gpt-5.4" },
    {
      scheduleStore: store,
      refreshEngine: () => { refreshed += 1; },
      now,
      updateHeartbeat: async (patch) => {
        updatedChecklist = patch.checklist ?? "";
        return {
          heartbeat: {
            enabled: Boolean(patch.enabled),
            intervalMinutes: patch.intervalMinutes ?? 30,
            activeHours: { enabled: true, start: "09:00", end: "22:00", timezone: "Asia/Shanghai" },
            isolatedSession: true,
            skipWhenBusy: true,
            notificationChannelIds: [],
            maxConsecutiveFailures: 3,
          },
          checklistUpdated: Boolean(patch.checklist),
        };
      },
    },
  );

  assert.equal(refreshed, 1);
  assert.equal(applied.outcomes.length, 2);
  assert.equal(applied.outcomes[0]?.ok, true);
  assert.equal(applied.outcomes[1]?.ok, true);
  assert.ok(!applied.cleanContent.includes("rcodex-schedule-action"));
  assert.match(applied.cleanContent, /已创建定时任务「复查构建状态」/);
  assert.match(updatedChecklist, /检查 CI 是否有失败/);

  const createdId = applied.outcomes[0]!.scheduleId!;
  // 跨作用域保护：bot-2 无法删除 bot-1 的任务
  const crossAttempt = await applyBotScheduleActions(
    `尝试删除\n\`\`\`rcodex-schedule-action\n${JSON.stringify({ action: "delete", scheduleId: createdId })}\n\`\`\``,
    { kind: "taskbot", botId: "bot-2", botName: "其他助手" },
    { scheduleStore: store, refreshEngine: () => undefined, now },
  );
  assert.equal(crossAttempt.outcomes[0]?.ok, false);
  assert.ok(store.getSchedule(createdId));
});

test("TaskBotHeartbeatScheduler 支持空清单零消耗跳过、HEARTBEAT_OK 静默抑制、异常上屏与连续失败熔断", async () => {
  const dir = await makeTempDir("rcodex-hb-test-");
  try {
    const store = new TaskBotStore(dir);
    const created = await store.createBot({
      name: "巡检官",
      heartbeat: {
        enabled: true,
        intervalMinutes: 15,
        activeHours: { enabled: false, start: "09:00", end: "22:00", timezone: "Asia/Shanghai" },
        maxConsecutiveFailures: 2,
      },
    });
    const botId = created.bot.id;

    assert.equal(hasActionableHeartbeatChecklist("# 巡检\n<!-- 注释 -->\n"), false);
    assert.equal(hasActionableHeartbeatChecklist("# 巡检\n- 检查服务端口"), true);
    assert.equal(isSilentHeartbeatOk("HEARTBEAT_OK"), true);
    assert.equal(isSilentHeartbeatOk("```text\nHEARTBEAT_OK\n```"), true);
    assert.equal(isSilentHeartbeatOk("发现 8787 端口响应超时，请尽快排查。"), false);
    assert.equal(
      isWithinHeartbeatActiveHours(
        { enabled: true, start: "22:00", end: "08:00", timezone: "Asia/Shanghai" },
        new Date("2026-12-02T15:00:00.000Z"), // 北京时间 23:00
      ),
      true,
    );

    let nextReply = "HEARTBEAT_OK";
    let nextStatus: RemoteSession["status"] = "completed";
    let startCalls = 0;
    const startedInputs: Array<{ internalOrigin?: string; hiddenAt?: string }> = [];
    const alerts: string[] = [];

    const scheduler = new TaskBotHeartbeatScheduler({
      store,
      isBotBusy: () => false,
      onAlertMessage: async (_botId, msg) => { alerts.push(msg.content); },
      sessions: {
        startSession: async (input) => {
          startCalls += 1;
          startedInputs.push({ internalOrigin: input.internalOrigin, hiddenAt: input.hiddenAt });
          return {
            id: `sess-${startCalls}`,
            status: nextStatus,
            provider: "codex",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          } as RemoteSession;
        },
        waitForSessionTerminal: async (id) => ({
          id,
          status: nextStatus,
          provider: "codex",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        } as RemoteSession),
        listRecentSessionEvents: () => (
          nextReply
            ? [{
                sequence: 1,
                timestamp: new Date().toISOString(),
                message: {
                  type: "session-output",
                  sessionId: `sess-${startCalls}`,
                  timestamp: new Date().toISOString(),
                  payload: {
                    eventType: "item/completed",
                    jsonPayload: {
                      item: { type: "agentMessage", text: nextReply, phase: "final_answer" },
                    },
                  },
                },
              } as unknown as SessionTimelineEntry]
            : []
        ),
        interruptSession: async () => undefined,
      },
    });

    // 1. 默认空清单：零 Token 跳过
    const r1 = await scheduler.runNow(botId);
    assert.equal(r1.status, "skipped_empty");
    assert.equal(startCalls, 0);

    // 2. 写入实质清单，模型回复 HEARTBEAT_OK：静默吞掉，不上屏
    await store.writeCoreFiles(botId, { heartbeat: "## 巡检清单\n- 检查磁盘空间是否低于 10%" });
    const r2 = await scheduler.runNow(botId);
    assert.equal(r2.status, "ok_silent");
    assert.equal(startCalls, 1);
    assert.deepEqual(startedInputs[0], { internalOrigin: "heartbeat", hiddenAt: undefined });
    assert.equal(alerts.length, 0);

    // 3. 模型回报异常：标记 alerted 并推送到主对话
    nextReply = "告警：/data 分区可用空间仅剩 6%，建议立即清理构建缓存。";
    const r3 = await scheduler.runNow(botId);
    assert.equal(r3.status, "alerted");
    assert.equal(alerts.length, 1);
    assert.match(alerts[0]!, /可用空间仅剩 6%/);

    // 4. 连续失败 2 次触发自动熔断暂停
    nextStatus = "failed";
    nextReply = "上游连接超时";
    await scheduler.runNow(botId);
    await scheduler.runNow(botId);
    const reloadedBot = await store.getBot(botId);
    const reloadedState = await store.readHeartbeatState(botId);
    assert.equal(reloadedBot?.heartbeat?.enabled, false);
    assert.equal(reloadedState.consecutiveFailures, 2);
    assert.match(reloadedState.autoPausedReason ?? "", /连续失败 2 次/);
    assert.equal(alerts.length, 2);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("[P0-2] TaskBotHeartbeatScheduler 先脚本预检后 LLM：退出码 0 零消耗跳过、非 0 注入截断输出并支持超时强杀", async () => {
  const dir = await makeTempDir("rcodex-hb-precheck-");
  try {
    assert.equal(
      parseHeartbeatPrecheckDirective("<!-- precheck: curl -fsS http://127.0.0.1:8787/healthz -->\n## 巡检"),
      "curl -fsS http://127.0.0.1:8787/healthz",
    );
    const parsedConfig = parseTaskBotHeartbeatConfig({
      enabled: true,
      precheck: { enabled: true, command: "echo ok" },
    });
    assert.equal(parsedConfig.precheck?.timeoutMs, 15_000);
    assert.throws(() =>
      parseTaskBotHeartbeatConfig({ precheck: { enabled: true, command: "x", timeoutMs: 200 } }),
    );

    const store = new TaskBotStore(dir);
    const created = await store.createBot({
      name: "运维巡检官",
      heartbeat: {
        enabled: true,
        intervalMinutes: 10,
        activeHours: { enabled: false, start: "09:00", end: "22:00", timezone: "Asia/Shanghai" },
        precheck: { enabled: true, command: "check-gateway.sh", timeoutMs: 15_000 },
      },
    });
    const botId = created.bot.id;
    await store.writeCoreFiles(botId, {
      heartbeat: "<!-- precheck: fallback-cmd.sh -->\n## 巡检清单\n- 检查 Gateway /healthz",
    });

    let startCalls = 0;
    const prompts: string[] = [];
    let precheckResult = { exitCode: 0 as number | null, output: "all green", timedOut: false };
    const precheckCalls: Array<{ command: string; timeoutMs: number }> = [];

    const scheduler = new TaskBotHeartbeatScheduler({
      store,
      isBotBusy: () => false,
      onAlertMessage: async () => {},
      runPrecheck: async (input) => {
        precheckCalls.push({ command: input.command, timeoutMs: input.timeoutMs });
        return precheckResult;
      },
      sessions: {
        startSession: async (input) => {
          startCalls += 1;
          prompts.push(input.prompt);
          return {
            id: `sess-${startCalls}`,
            status: "completed",
            provider: "codex",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          } as RemoteSession;
        },
        waitForSessionTerminal: async (id) => ({
          id,
          status: "completed",
          provider: "codex",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        } as RemoteSession),
        listRecentSessionEvents: () => [{
          sequence: 1,
          timestamp: new Date().toISOString(),
          message: {
            type: "session-output",
            sessionId: `sess-${startCalls}`,
            timestamp: new Date().toISOString(),
            payload: {
              eventType: "item/completed",
              jsonPayload: {
                item: { type: "agentMessage", text: "已定位异常：端口 8787 无响应", phase: "final_answer" },
              },
            },
          },
        } as unknown as SessionTimelineEntry],
        interruptSession: async () => undefined,
      },
    });

    // 1. 预检 exit=0：零 LLM 跳过并记录 ok_silent
    const passRun = await scheduler.runNow(botId);
    assert.equal(passRun.status, "ok_silent");
    assert.equal(passRun.totalTokens, 0);
    assert.equal(startCalls, 0);
    assert.equal(precheckCalls[0]?.command, "check-gateway.sh");

    // 2. 预检非 0：截断超长输出并注入提示词唤起 LLM 会话
    const longErr = `ERR_HEALTHZ:${"x".repeat(3_000)}`;
    precheckResult = { exitCode: 7, output: longErr, timedOut: false };
    const failRun = await scheduler.runNow(botId);
    assert.equal(failRun.status, "alerted");
    assert.equal(startCalls, 1);
    assert.match(prompts[0]!, /非零退出（exitCode=7）/);
    assert.match(prompts[0]!, /ERR_HEALTHZ:/);
    assert.ok(prompts[0]!.length < 2_600);

    // 3. 清除显式 precheck 后，自动回退读取 HEARTBEAT.md 顶部 <!-- precheck: ... -->
    await store.updateBot(botId, { heartbeat: { precheck: null as never } });
    precheckResult = { exitCode: 0, output: "ok", timedOut: false };
    const directiveRun = await scheduler.runNow(botId);
    assert.equal(directiveRun.status, "ok_silent");
    assert.equal(precheckCalls[2]?.command, "fallback-cmd.sh");
    assert.equal(startCalls, 1);

    // 4. 真实子进程预检超时保护（快速强杀）
    const timeoutRes = await runHeartbeatPrecheckCommand({
      command: "sleep 5",
      cwd: dir,
      timeoutMs: 120,
    });
    assert.equal(timeoutRes.timedOut, true);
    assert.notEqual(timeoutRes.exitCode, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
