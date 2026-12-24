import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { handleTaskBotAdminRoute } from "./taskbot-route.js";
import { TaskBotService, type TaskBotSessionManager } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";
import {
  computeTaskBotLoadLevel,
  TASKBOT_MAX_WORKLOG_BYTES,
  TASKBOT_MAX_WORKLOG_DAYS,
} from "./taskbot-types.js";
import { TaskBotWorklogService } from "./taskbot-worklog.js";
import type { TaskBotWorklogEntry } from "./taskbot-types.js";

test("computeTaskBotLoadLevel: matches idle / normal / busy / heavy thresholds", () => {
  assert.equal(computeTaskBotLoadLevel(0, 0), "idle");
  assert.equal(computeTaskBotLoadLevel(1, 30_000), "normal");
  assert.equal(computeTaskBotLoadLevel(14, 45 * 60_000 - 1), "normal");
  assert.equal(computeTaskBotLoadLevel(15, 60_000), "busy");
  assert.equal(computeTaskBotLoadLevel(2, 45 * 60_000), "busy");
  assert.equal(computeTaskBotLoadLevel(39, 120 * 60_000 - 1), "busy");
  assert.equal(computeTaskBotLoadLevel(40, 10_000), "heavy");
  assert.equal(computeTaskBotLoadLevel(1, 120 * 60_000), "heavy");
});

test("TaskBotWorklogService: records 4 channels, isolates MEMORY.md, keeps private chat order, and resets daily bucket across days", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-worklog-"));
  let currentNow = new Date(2026, 11, 3, 10, 0, 0);
  const store = new TaskBotStore(tempDir, () => currentNow);
  const worklog = new TaskBotWorklogService(store, { now: () => currentNow });

  try {
    await store.createBot({ id: "bot-a", name: "助手A" });
    currentNow = new Date(2026, 11, 3, 10, 5, 0);
    await store.createBot({ id: "bot-b", name: "助手B" });

    // 初始按 createdAt 倒序，bot-b 在前
    let listed = await store.listBots();
    assert.deepEqual(listed.map((b) => b.id), ["bot-b", "bot-a"]);

    // bot-a 产生 4 渠道活动（包括协作群、私聊、后台任务、巡检）
    currentNow = new Date(2026, 11, 3, 10, 10, 0);
    await worklog.record("bot-a", {
      source: "group",
      sourceId: "grp-1",
      sourceTitle: "研发协作群",
      summary: "完成了工作日报前端页面开发\n```botgroup-action\n{\"action\":\"delegate\"}\n```\n秘钥 sk-" + "1234567890abcdef1234567890abcdef",
      status: "completed",
      durationMs: 120_000,
    });

    currentNow = new Date(2026, 11, 3, 10, 20, 0);
    await worklog.record("bot-a", {
      source: "chat",
      sourceTitle: "私聊对话",
      summary: "回答了网关部署方式",
      status: "completed",
      durationMs: 25_000,
    });

    currentNow = new Date(2026, 11, 3, 10, 30, 0);
    await worklog.record("bot-a", {
      source: "task",
      sourceId: "task-1",
      sourceTitle: "控制台任务",
      summary: "修复样式兼容问题",
      status: "failed",
      durationMs: 45 * 60_000, // 45 分钟 -> 应触发 busy 负荷
    });

    currentNow = new Date(2026, 11, 3, 10, 40, 0);
    await worklog.record("bot-a", {
      source: "heartbeat",
      sourceTitle: "主动巡检",
      summary: "巡检全部正常（静默）",
      status: "ok_silent",
      durationMs: 5_000,
    });

    // 即使流水来源为 chat，也只有真实写入私聊线程的消息才影响排序。
    listed = await store.listBots();
    assert.deepEqual(listed.map((b) => b.id), ["bot-b", "bot-a"]);
    const botA = listed[1]!;
    assert.equal(botA.lastMessageAt, undefined);
    assert.equal(botA.activitySummary?.lastActiveAt, botA.lastActiveAt);
    assert.equal(botA.lastActiveAt, new Date(2026, 11, 3, 10, 40, 0).toISOString());
    assert.equal(botA.activitySummary?.lastSource, "heartbeat");
    assert.equal(botA.activitySummary?.todayTotal, 4);
    assert.equal(botA.activitySummary?.todayFailed, 1);
    assert.equal(botA.activitySummary?.loadLevel, "busy");
    assert.deepEqual(botA.activitySummary?.bySource, { group: 1, chat: 1, task: 1, heartbeat: 1 });

    // 流水账与 MEMORY.md 严格隔离，且敏感内容与内部指令块被剥离
    const core = await store.readCoreFiles("bot-a");
    assert.doesNotMatch(core.memory, /研发协作群|工作日报前端页面/);
    const queried = await worklog.queryWorklogs("bot-a", { date: "2026-12-03", source: "group" });
    assert.equal(queried.entries.length, 1);
    assert.doesNotMatch(queried.entries[0]!.summary, /botgroup-action|sk-1234567890/);
    assert.match(queried.entries[0]!.summary, /完成了工作日报前端页面开发/);

    // 跨天之后：todayTotal 与 loadLevel 自动归零，但保留 lastActiveAt
    currentNow = new Date(2026, 11, 4, 8, 0, 0);
    const nextDayBotA = await store.getBotPublicView("bot-a");
    assert.equal(nextDayBotA?.activitySummary?.todayDate, "2026-12-04");
    assert.equal(nextDayBotA?.activitySummary?.todayTotal, 0);
    assert.equal(nextDayBotA?.activitySummary?.loadLevel, "idle");
    assert.equal(nextDayBotA?.lastActiveAt, new Date(2026, 11, 3, 10, 40, 0).toISOString());
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("TaskBotWorklogService: 落盘完成后回调，回调时活动摘要已可读", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-worklog-callback-"));
  const now = new Date("2026-12-21T10:00:00.000Z");
  const store = new TaskBotStore(tempDir, () => now);
  let callbackEntry: TaskBotWorklogEntry | undefined;
  let callbackSummaryPromise: ReturnType<TaskBotStore["readActivitySummary"]> | undefined;
  const worklog = new TaskBotWorklogService(store, {
    now: () => now,
    onRecorded: (entry) => {
      callbackEntry = entry;
      callbackSummaryPromise = store.readActivitySummary(entry.botId);
    },
  });

  try {
    await store.createBot({ id: "callback-bot", name: "回调测试" });
    const recorded = await worklog.record("callback-bot", {
      source: "group",
      summary: "群聊已回复",
      status: "completed",
    });
    assert.ok(recorded);
    assert.equal(callbackEntry?.id, recorded.id);
    assert.ok(callbackSummaryPromise);
    const summary = await callbackSummaryPromise;
    assert.equal(summary.lastActiveAt, recorded.createdAt);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("TaskBotService: worklog 活动落盘后广播 activity 更新", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-taskbot-activity-update-"));
  const store = new TaskBotStore(tempDir);
  const sessions = {
    onSessionEvent: () => () => {},
  } as unknown as TaskBotSessionManager;
  const service = new TaskBotService({ store, sessions });
  const notifications: Array<{ botId: string; updatedAt: string; reason: string }> = [];
  const unsubscribe = service.onBotUpdate((notice) => notifications.push(notice));

  try {
    await store.createBot({ id: "activity-bot", name: "活动通知测试" });
    service.recordWorklog("activity-bot", {
      source: "group",
      summary: "群聊已回复",
      status: "completed",
    });
    await service.waitForIdle();
    const activityNotifications = notifications.filter((notice) => notice.reason === "activity");
    assert.equal(activityNotifications.length, 1);
    assert.equal(activityNotifications[0]?.botId, "activity-bot");
    assert.ok(activityNotifications[0]?.updatedAt);
    const [bot] = await store.listBots();
    const [snapshot] = await service.getWidgetBotSnapshots();
    assert.equal(bot?.lastMessageAt, undefined);
    assert.ok(bot?.lastActiveAt);
    assert.equal(snapshot?.lastActivityAt, bot.lastActiveAt);
  } finally {
    unsubscribe();
    service.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("TaskBotWorklogService: enforces 64 KiB per-day cap and 60-day retention", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-worklog-cap-"));
  const baseDate = new Date(2026, 0, 1, 12, 0, 0);
  let currentNow = baseDate;
  const store = new TaskBotStore(tempDir, () => currentNow);
  const worklog = new TaskBotWorklogService(store, { now: () => currentNow });

  try {
    await store.createBot({ id: "cap-bot", name: "容量测试" });

    const legacy = path.join(store.worklogsDir("cap-bot"), "2026-01-01.report.json");
    await fs.mkdir(path.dirname(legacy), { recursive: true });
    await fs.writeFile(legacy, "{}");
    // 写入 65 天的历史文件验证 60 天保留上限
    for (let day = 0; day < 65; day += 1) {
      currentNow = new Date(2026, 0, 1 + day, 12, 0, 0);
      await worklog.record("cap-bot", {
        source: "chat",
        summary: `第 ${day + 1} 天日常回复`,
        status: "completed",
      });
    }
    const dates = await worklog.listAvailableDates("cap-bot");
    assert.equal(dates.length, TASKBOT_MAX_WORKLOG_DAYS);
    assert.equal(await fs.readFile(legacy, "utf8"), "{}");
    assert.ok(!dates.includes("2026-01-01"));

    // 同一天连续写入大量条目验证单日 <= 64 KiB 限制且每行依然是合法 JSON
    for (let i = 0; i < 380; i += 1) {
      await worklog.record("cap-bot", {
        source: "group",
        sourceTitle: "大流量群",
        summary: `第${i}条较长工作记录：${"核对接口契约与组件状态流".repeat(6)}`,
        status: "completed",
      });
    }
    const latestDate = dates[0]!;
    const logPath = path.join(store.worklogsDir("cap-bot"), `${latestDate}.jsonl`);
    const stat = await fs.stat(logPath);
    assert.ok(stat.size <= TASKBOT_MAX_WORKLOG_BYTES, `expected <= 64 KiB, got ${stat.size}`);
    const entries = await worklog.readEntriesForDate("cap-bot", latestDate);
    assert.ok(entries.length > 50);
    assert.match(entries.at(-1)!.summary, /第379条/);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("工作流水忽略历史日报，旧生成接口返回 404", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-worklog-route-"));
  try {
    const now = () => new Date(2026, 11, 3, 12);
    const store = new TaskBotStore(dir, now);
    const worklog = new TaskBotWorklogService(store, { now });
    await store.createBot({ id: "active-bot", name: "流水测试" });
    await worklog.record("active-bot", { source: "chat", summary: "测试", status: "completed" });
    const legacy = path.join(store.worklogsDir("active-bot"), "2026-12-03.report.json");
    await fs.writeFile(legacy, '{"summary":"历史"}');
    const deps = { service: { store, worklog } as unknown as TaskBotService };
    const request = {
      method: "GET",
      pathname: "/taskbots/active-bot/worklogs",
      searchParams: new URLSearchParams({ date: "2026-12-03", source: "chat" }),
      authorized: true,
      readBody: async () => ({}),
    };
    const result = await handleTaskBotAdminRoute(request, deps);
    assert.equal(result?.status, 200);
    const body = result?.body as { entries: unknown[]; report: unknown };
    assert.equal(body.entries.length, 1);
    assert.equal(body.report, null);
    for (const suffix of ["report", "daily-report"]) {
      const removed = await handleTaskBotAdminRoute({
        ...request, method: "POST", pathname: request.pathname + "/" + suffix,
      }, deps);
      assert.equal(removed?.status, 404);
    }
    assert.equal(await fs.readFile(legacy, "utf8"), '{"summary":"历史"}');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
