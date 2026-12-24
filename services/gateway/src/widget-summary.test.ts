import test from "node:test";
import assert from "node:assert/strict";
import type { ApprovalRequest } from "./approval.js";
import type { InputRequest } from "./input-request.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import { buildWidgetSummary } from "./widget-summary.js";

function session(input: Partial<RemoteSession> & { id: string; status: RemoteSession["status"] }): RemoteSession {
  return {
    id: input.id,
    title: input.title ?? `任务 ${input.id}`,
    workspacePath: input.workspacePath ?? "/data/remote_vibecoding_app",
    status: input.status,
    canResume: input.canResume,
    resumeStatus: input.resumeStatus,
    command: "codex",
    args: [],
    prompt: "test",
    createdAt: input.createdAt ?? "2026-05-22T00:00:00.000Z",
    lastUpdatedAt: input.lastUpdatedAt ?? "2026-05-22T01:00:00.000Z",
    provider: input.provider,
    modelLabel: input.modelLabel,
    latestPrompt: input.latestPrompt,
    hiddenAt: input.hiddenAt,
    finishedAt: input.finishedAt,
    lastTurnFinishedAt: input.lastTurnFinishedAt,
  };
}

function approval(sessionId: string, summary: string): ApprovalRequest {
  return {
    id: `approval-${sessionId}`,
    sessionId,
    status: "pending",
    summary,
    reason: "",
    source: "event",
    createdAt: "2026-05-22T01:20:00.000Z",
  };
}

function inputRequest(sessionId: string): InputRequest {
  return {
    id: `input-${sessionId}`,
    sessionId,
    threadId: "thread",
    turnId: "turn",
    itemId: "item",
    backendRequestId: 1,
    status: "pending",
    summary: "选择发布策略",
    questions: [],
    createdAt: "2026-05-22T01:21:00.000Z",
  };
}

function tokenEvent(sessionId: string, timestamp: string, totalTokens: number, lastTokens: number): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: "",
      format: "jsonl",
      eventType: "thread/tokenUsage/updated",
      jsonPayload: {
        tokenUsage: {
          total: {
            totalTokens,
          },
          last: {
            totalTokens: lastTokens,
          },
          modelContextWindow: 200000,
        },
      },
    },
  };
}

function detailedTokenEvent(
  sessionId: string,
  timestamp: string,
  total: { inputTokens: number; cachedInputTokens: number; outputTokens: number; totalTokens: number },
  last: { inputTokens: number; cachedInputTokens: number; outputTokens: number; totalTokens: number },
): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: "",
      format: "jsonl",
      eventType: "thread/tokenUsage/updated",
      jsonPayload: {
        tokenUsage: {
          total,
          last,
          modelContextWindow: 200000,
        },
      },
    },
  };
}

function assistantCompletedEvent(sessionId: string, timestamp: string, text: string): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: text,
      format: "jsonl",
      eventType: "item/completed",
      jsonPayload: {
        item: {
          type: "agentMessage",
          text,
        },
      },
    },
  };
}

function assistantDeltaEvent(sessionId: string, timestamp: string, text: string): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: text,
      format: "jsonl",
      eventType: "item/agentMessage/delta",
      jsonPayload: {
        itemId: "agent-1",
        delta: text,
      },
    },
  };
}

function assistantDeltaWithoutChunkEvent(sessionId: string, timestamp: string, text: string): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      format: "jsonl",
      eventType: "item/agentMessage/delta",
      jsonPayload: {
        itemId: "agent-1",
        delta: text,
      },
    },
  };
}

function commandCompletedEvent(sessionId: string, timestamp: string, command: string): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: command,
      format: "jsonl",
      eventType: "item/completed",
      jsonPayload: {
        item: {
          type: "commandExecution",
          command,
        },
      },
    },
  };
}

test("widget summary 优先展示待授权会话，并统计待处理数量", () => {
  const waiting = session({
    id: "waiting",
    status: "completed",
    title: "发布 APK",
    lastUpdatedAt: "2026-05-22T01:30:00.000Z",
  });
  const running = session({
    id: "running",
    status: "running",
    title: "后台执行",
    lastUpdatedAt: "2026-05-22T01:40:00.000Z",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.1.28",
    now: new Date("2026-05-22T02:00:00.000Z"),
    sessions: [running, waiting],
    listApprovals: (sessionId) => sessionId === "waiting" ? [approval(sessionId, "执行 ./gradlew")] : [],
    listInputRequests: (sessionId) => sessionId === "waiting" ? [inputRequest(sessionId)] : [],
    listEvents: () => [],
  });

  assert.equal(summary.primarySession?.id, "waiting");
  assert.equal(summary.primarySession?.statusLabel, "待处理");
  assert.equal(summary.primarySession?.pendingApprovalCount, 1);
  assert.equal(summary.primarySession?.pendingInputCount, 1);
  assert.equal(summary.counts.running, 1);
  assert.equal(summary.counts.waitingApproval, 1);
  assert.equal(summary.counts.pendingInput, 1);
  assert.equal(summary.counts.completed, 1);
  assert.equal(summary.counts.failed, 0);
  assert.equal(summary.counts.cancelled, 0);
});

test("widget summary 会把 token usage 聚合为最近 12 小时趋势", () => {
  const active = session({
    id: "active",
    status: "completed",
    title: "统计 token",
    lastUpdatedAt: "2026-05-22T02:10:00.000Z",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.1.28",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [active],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: (sessionId) => [
      { message: assistantCompletedEvent(sessionId, "2026-05-22T02:30:00.000Z", "已经完成小组件状态刷新优化。") },
      { message: tokenEvent(sessionId, "2026-05-22T01:10:00.000Z", 1200, 1200) },
      { message: tokenEvent(sessionId, "2026-05-22T02:20:00.000Z", 4200, 3000) },
    ],
  });

  assert.equal(summary.primarySession?.activitySummary, "最新回复：已经完成小组件状态刷新优化。");
  assert.equal(summary.primarySession?.tokenUsage?.totalTokens, 4200);
  assert.equal(summary.primarySession?.tokenUsage?.lastTokens, 3000);
  assert.equal(summary.tokenTrend.totalTokens, 4200);
  assert.equal(summary.tokenTrend.sevenDayTokens, 4200);
  assert.equal(summary.tokenTrend.peakHourlyTokens, 3000);
  assert.equal(summary.tokenTrend.todayTokens, 4200);
});

test("widget summary 活动摘要优先展示最新流式回复和命令状态", () => {
  const active = session({
    id: "active",
    status: "running",
    title: "后台守候诊断",
    lastUpdatedAt: "2026-05-22T02:10:00.000Z",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.2.17",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [active],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: (sessionId) => [
      { message: commandCompletedEvent(sessionId, "2026-05-22T02:20:00.000Z", "flutter test") },
      { message: assistantDeltaEvent(sessionId, "2026-05-22T02:30:00.000Z", "我正在检查后台守候的最新状态。") },
    ],
  });

  assert.equal(summary.primarySession?.title, "后台守候诊断");
  assert.equal(summary.primarySession?.statusLabel, "执行中");
  assert.equal(summary.primarySession?.activitySummary, "最新回复：我正在检查后台守候的最新状态。");
});

test("widget summary 流式事件缺少 chunk 时仍能读取 delta 摘要", () => {
  const active = session({
    id: "active",
    status: "running",
    title: "后台守候诊断",
    lastUpdatedAt: "2026-05-22T02:10:00.000Z",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.2.17",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [active],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: (sessionId) => [
      { message: assistantDeltaWithoutChunkEvent(sessionId, "2026-05-22T02:30:00.000Z", "缺少 chunk 也应该可读。") },
    ],
  });

  assert.equal(summary.primarySession?.activitySummary, "最新回复：缺少 chunk 也应该可读。");
});

test("widget summary 当前会话本轮用量使用原始 token 而不是扣缓存后的有效 token", () => {
  const active = session({
    id: "active",
    status: "running",
    title: "长会话 token",
    lastUpdatedAt: "2026-05-22T02:10:00.000Z",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.1.49",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [active],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: (sessionId) => [
      {
        message: detailedTokenEvent(
          sessionId,
          "2026-05-22T02:20:00.000Z",
          { inputTokens: 225000, cachedInputTokens: 219000, outputTokens: 500, totalTokens: 225500 },
          { inputTokens: 221808, cachedInputTokens: 221568, outputTokens: 237, totalTokens: 222045 },
        ),
      },
    ],
  });

  assert.equal(summary.primarySession?.tokenUsage?.totalTokens, 225500);
  assert.equal(summary.primarySession?.tokenUsage?.lastTokens, 222045);
  assert.equal(summary.tokenTrend.peakHourlyTokens, 222045);
  assert.equal(summary.tokenTrend.todayTokens, 222045);
});

test("widget summary 优先使用 usage ledger 作为小组件全局累计", () => {
  const active = session({
    id: "active",
    status: "completed",
    title: "统计 token",
    lastUpdatedAt: "2026-05-22T02:10:00.000Z",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.1.31",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [active],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: (sessionId) => [
      { message: tokenEvent(sessionId, "2026-05-22T02:20:00.000Z", 4200, 3000) },
    ],
    usageLedger: {
      totalTokens: 12000,
      sevenDayTokens: 9000,
      todayTokens: 7000,
      lastHourTokens: 2000,
      peakHourlyTokens: 5000,
      points: [{ hour: "2026-05-22T02:00:00.000Z", tokens: 2000 }],
    },
  });

  assert.equal(summary.primarySession?.tokenUsage?.totalTokens, 4200);
  assert.equal(summary.tokenTrend.totalTokens, 12000);
  assert.equal(summary.tokenTrend.sevenDayTokens, 9000);
  assert.equal(summary.tokenTrend.todayTokens, 7000);
  assert.equal(summary.tokenTrend.windowHours, 1);
});

test("widget summary 标题优先展示最近需求文案", () => {
  const active = session({
    id: "active",
    status: "running",
    title: "第一次需求标题",
    latestPrompt: "最近一轮需求文案",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.1.41",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [active],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
  });

  assert.equal(summary.primarySession?.title, "最近一轮需求文案");
});

test("widget summary 只读取主会话最近动态，不扫描所有会话历史", () => {
  const waiting = session({
    id: "waiting",
    status: "completed",
    title: "等待授权",
    lastUpdatedAt: "2026-05-22T01:30:00.000Z",
  });
  const completed = session({
    id: "completed",
    status: "completed",
    title: "已完成任务",
    lastUpdatedAt: "2026-05-22T01:40:00.000Z",
  });
  const calls: string[] = [];

  const summary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.2.40",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [completed, waiting],
    listApprovals: (sessionId) => sessionId === "waiting" ? [approval(sessionId, "确认发布")] : [],
    listInputRequests: () => [],
    listEvents: (sessionId) => {
      calls.push(sessionId);
      return [
        { message: assistantCompletedEvent(sessionId, "2026-05-22T02:30:00.000Z", "这是主会话的最新动态。") },
      ];
    },
    usageLedger: {
      totalTokens: 0,
      sevenDayTokens: 0,
      todayTokens: 0,
      lastHourTokens: 0,
      peakHourlyTokens: 0,
      points: [],
    },
  });

  assert.deepEqual(calls, ["waiting"]);
  assert.equal(summary.primarySession?.id, "waiting");
  assert.equal(summary.primarySession?.activitySummary, "需要授权：确认发布");
});

test("widget summary 返回看板时钟字段且不再下发天气字段", () => {
  const summary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.3.9",
    now: new Date("2026-06-24T01:30:00.000Z"),
    sessions: [],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
    clockTimezone: "Asia/Shanghai",
  });

  assert.equal(summary.clock.timezone, "Asia/Shanghai");
  assert.equal(summary.clock.localTime, "09:30");
  assert.equal("weather" in summary, false);
});

test("widget summary 返回最多八个活跃和两小时内近期会话", () => {
  const now = new Date("2026-07-28T12:00:00.000Z");
  const summary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.4.22",
    now,
    sessions: [
      session({ id: "running-old", status: "running", lastUpdatedAt: "2026-07-27T12:00:00.000Z" }),
      session({ id: "recent", status: "completed", lastUpdatedAt: "2026-07-28T11:30:00.000Z" }),
      session({ id: "expired", status: "completed", lastUpdatedAt: "2026-07-28T08:00:00.000Z" }),
      session({ id: "waiting", status: "waiting-approval", lastUpdatedAt: "2026-07-28T11:50:00.000Z" }),
      session({ id: "starting", status: "starting", lastUpdatedAt: "2026-07-28T11:40:00.000Z" }),
      session({ id: "running", status: "running", lastUpdatedAt: "2026-07-28T11:20:00.000Z" }),
      session({ id: "failed", status: "failed", lastUpdatedAt: "2026-07-28T11:10:00.000Z" }),
      ...Array.from({ length: 10 }, (_, index) => session({
        id: `recent-${index}`,
        status: "completed",
        lastUpdatedAt: new Date(now.getTime() - (index + 1) * 60_000).toISOString(),
      })),
    ],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
  });

  assert.equal(summary.overlaySessions.length, 8);
  assert.equal(summary.overlaySessions.some((item) => item.id === "expired"), false);
  assert.equal(summary.overlaySessions.some((item) => item.id === "running-old"), true);
  assert.equal(summary.overlaySessions[0]?.id, "waiting");
});

test("widget summary 只为完成和失败会话生成单调结果标识", () => {
  const summary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.4.22",
    now: new Date("2026-07-28T12:00:00.000Z"),
    sessions: [
      session({
        id: "done",
        status: "completed",
        lastUpdatedAt: "2026-07-28T11:00:00.000Z",
        lastTurnFinishedAt: "2026-07-28T10:59:00.000Z",
      }),
      session({ id: "failed", status: "failed", lastUpdatedAt: "2026-07-28T11:10:00.000Z" }),
      session({ id: "running", status: "running", lastUpdatedAt: "2026-07-28T11:20:00.000Z" }),
    ],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
  });

  assert.equal(
    summary.overlaySessions.find((item) => item.id === "done")?.resultMarker,
    "completed:2026-07-28T10:59:00.000Z",
  );
  assert.equal(
    summary.overlaySessions.find((item) => item.id === "failed")?.resultMarker,
    "failed:2026-07-28T11:10:00.000Z",
  );
  assert.equal(summary.overlaySessions.find((item) => item.id === "running")?.resultMarker, undefined);
});

test("widget summary 聚合协作群与智能体摘要，并按全局优先级竞选 primaryFocus", () => {
  const now = new Date("2026-12-04T12:00:00.000Z");

  // 1) P0 群待拍板应优先于运行中的会话与 Bot
  const askSummary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.5.52",
    now,
    sessions: [
      session({ id: "s-run", status: "running", title: "运行中会话", lastUpdatedAt: "2026-12-04T11:59:00.000Z" }),
    ],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
    botGroups: [
      {
        id: "grp-ask",
        name: "产品设计群",
        enabled: true,
        activeWorkerCount: 0,
        waitingApprovalCount: 0,
        pendingAsk: true,
        pendingAskQuestion: "是否按方案1升级桌面小组件与ESP32看板？",
        lastActivityAt: "2026-12-04T11:58:00.000Z",
      },
      {
        id: "grp-active",
        name: "研发协作群",
        enabled: true,
        activeWorkerCount: 2,
        activeWorkerSummary: "主程研发、架构师 等 2 位协作中",
        waitingApprovalCount: 0,
        pendingAsk: false,
        lastActivityAt: "2026-12-04T11:59:30.000Z",
      },
      {
        id: "grp-third",
        name: "历史归档群",
        enabled: true,
        activeWorkerCount: 0,
        waitingApprovalCount: 0,
        pendingAsk: false,
        lastMessagePreview: "上次会议纪要",
        lastActivityAt: "2026-12-04T11:00:00.000Z",
      },
      {
        id: "grp-disabled",
        name: "已停用群",
        enabled: false,
        activeWorkerCount: 1,
        waitingApprovalCount: 1,
        pendingAsk: true,
        lastActivityAt: "2026-12-04T11:59:59.000Z",
      },
    ],
    taskBots: [
      {
        id: "bot-dev",
        name: "主程研发",
        enabled: true,
        running: true,
        runningAction: "群内协作中",
        todayTasks: 12,
        todayFailed: 1,
        lastActivityAt: "2026-12-04T11:59:00.000Z",
      },
      {
        id: "bot-pm",
        name: "产品经理",
        enabled: true,
        running: false,
        todayTasks: 6,
        todayFailed: 0,
        lastActivityAt: "2026-12-04T11:30:00.000Z",
      },
      {
        id: "bot-off",
        name: "停用助手",
        enabled: false,
        running: true,
        todayTasks: 99,
        todayFailed: 5,
      },
    ],
  });

  assert.equal(askSummary.primaryFocus?.kind, "botgroup");
  assert.equal(askSummary.primaryFocus?.id, "grp-ask");
  assert.equal(askSummary.primaryFocus?.status, "ask_user");
  assert.equal(askSummary.primaryFocus?.statusLabel, "待拍板");
  assert.match(askSummary.primaryFocus?.summary ?? "", /是否按方案1升级/);

  assert.equal(askSummary.groupSummary.total, 3);
  assert.equal(askSummary.groupSummary.activeGroups, 1);
  assert.equal(askSummary.groupSummary.activeWorkers, 2);
  assert.equal(askSummary.groupSummary.pendingAskCount, 1);
  assert.equal(askSummary.groupSummary.waitingApprovalCount, 0);
  // 保留三个启用群的动态 且优先排序最紧急/最活跃群
  assert.equal(askSummary.groupSummary.highlights.length, 3);
  assert.equal(askSummary.groupSummary.highlights[0]?.id, "grp-ask");
  assert.equal(askSummary.groupSummary.highlights[1]?.id, "grp-active");

  assert.deepEqual(askSummary.botSummary.activeBots, [
    {id:"bot-dev",name:"主程研发",running:true,action:"群内协作中",todayTasks:12,todayFailed:1},
    {id:"bot-pm",name:"产品经理",running:false,action:"今日已完成 6 项",todayTasks:6,todayFailed:0},
  ]);
  assert.equal(askSummary.botSummary.total, 2);
  assert.equal(askSummary.botSummary.running, 1);
  assert.equal(askSummary.botSummary.activeToday, 2);
  assert.equal(askSummary.botSummary.todayTasks, 18);
  assert.equal(askSummary.botSummary.todayFailed, 1);
  assert.equal(askSummary.botSummary.topActiveId, "bot-dev");
  assert.equal(askSummary.botSummary.topActiveName, "主程研发");
  assert.equal(askSummary.botSummary.topActiveAction, "群内协作中");

  // 2) 无阻塞时：活跃协作群 > 运行中 Bot > 运行中会话
  const workingSummary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.5.52",
    now,
    sessions: [session({ id: "s-run", status: "running", title: "普通会话" })],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
    botGroups: [],
    taskBots: [
      {
        id: "bot-ops",
        name: "运维发布",
        enabled: true,
        running: true,
        runningAction: "执行任务中",
        todayTasks: 3,
        todayFailed: 0,
        lastActivityAt: "2026-12-04T11:59:00.000Z",
      },
    ],
  });
  assert.equal(workingSummary.primaryFocus?.kind, "taskbot");
  assert.equal(workingSummary.primaryFocus?.badgeText, "智能体");
  assert.equal(workingSummary.primaryFocus?.id, "bot-ops");
  assert.equal(workingSummary.primaryFocus?.status, "running");

  // 3) P3 空闲兜底：无会话且无运行中，但今日有 Bot 产出
  const idleSummary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "1.5.52",
    now,
    sessions: [],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
    botGroups: [],
    taskBots: [
      {
        id: "bot-pm",
        name: "产品经理",
        enabled: true,
        running: false,
        todayTasks: 8,
        todayFailed: 0,
        lastActivityAt: "2026-12-04T06:00:00.000Z",
      },
    ],
  });
  assert.equal(idleSummary.primaryFocus?.kind, "taskbot");
  assert.equal(idleSummary.primaryFocus?.badgeText, "智能体");
  assert.equal(idleSummary.primaryFocus?.status, "idle");
  assert.equal(idleSummary.primaryFocus?.summary, "今日已完成 8 项工作");
});

test("widget summary 满载响应体积严格控制在 6 KiB 以内以适配 ESP32 8KB 缓冲", () => {
  const now = new Date("2026-12-04T12:00:00.000Z");
  const summary = buildWidgetSummary({
    gatewayName: "rCodex-Gateway-Prod",
    todayEstimatedCostUsd: 12.34567,
    gatewayVersion: "1.5.52",
    now,
    sessions: Array.from({ length: 15 }, (_, idx) => session({
      id: `sess_${idx}`,
      status: idx === 0 ? "running" : "completed",
      title: `会话标题测试非常长的内容_${idx}_${"甲乙丙丁".repeat(8)}`,
      lastUpdatedAt: new Date(now.getTime() - idx * 60_000).toISOString(),
    })),
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
    usageLedger: {
      totalTokens: 1_234_567,
      sevenDayTokens: 987_654,
      todayTokens: 123_456,
      lastHourTokens: 12_345,
      peakHourlyTokens: 45_678,
      points: Array.from({ length: 12 }, (_, i) => ({
        hour: new Date(now.getTime() - i * 3600_000).toISOString(),
        tokens: 1000 * (i + 1),
      })),
    },
    botGroups: Array.from({ length: 6 }, (_, i) => ({
      id: `grp-${i}`,
      name: `超长协作群名称_${i}_${"研发设计".repeat(8)}`,
      enabled: true,
      activeWorkerCount: 2,
      activeWorkerSummary: `${"主程研发、架构师正在高频协作处理复杂任务".repeat(4)}`,
      waitingApprovalCount: i === 0 ? 1 : 0,
      waitingApprovalSummary: `${"待审批：执行敏感发布脚本命令".repeat(5)}`,
      pendingAsk: i === 1,
      pendingAskQuestion: `${"请管理员拍板确认本轮发布窗口与兼容策略".repeat(5)}`,
      lastActivityAt: now.toISOString(),
    })),
    taskBots: Array.from({ length: 10 }, (_, i) => ({
      id: `bot-${i}`,
      name: `智能体超长名称_${i}_${"助手".repeat(8)}`,
      enabled: true,
      running: i < 3,
      runningAction: `${"正在执行长链路代码生成与验证任务".repeat(5)}`,
      todayTasks: 10 + i,
      todayFailed: 0,
      lastActivityAt: now.toISOString(),
    })),
  });

  const payloadBytes = Buffer.byteLength(JSON.stringify(summary), "utf8");
  assert.ok(payloadBytes <= 6144, `expected <= 6144 bytes, got ${payloadBytes}`);
  assert.equal(summary.groupSummary.highlights.length, 4);
  assert.ok(summary.groupSummary.highlights.every(g => g.name.length <= 24 && g.summary.length <= 48));
  assert.deepEqual(summary.botSummary.activeBots.map(b => b.id), ["bot-2","bot-1","bot-0","bot-9"]);
  assert.ok(summary.botSummary.activeBots.every(b => b.name.length <= 20 && b.action.length <= 36));
  assert.equal(summary.botSummary.topActiveId,"bot-2");
  assert.equal(summary.overlaySessions.length,8);
  assert.equal(summary.tokenTrend.points.length,12);
  assert.equal(summary.tokenTrend.todayEstimatedCostUsd,12.3457);
  assert.ok(summary.primarySession && summary.primaryFocus && summary.clock);
  console.log("看板满载 UTF-8 字节数",payloadBytes);
});

test("widget summary 淘汰超 2h 的非活跃历史会话（含 resumable），且 2h 内非活跃按时间倒序", () => {
  const now = new Date("2026-12-09T10:00:00.000Z");

  // 1) 超 2h 的 resumable / completed 不入选 primarySession 与 primaryFocus（全空态返回 null）
  const staleSummary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "2.0.7",
    now,
    sessions: [
      session({
        id: "stale-resumable",
        status: "completed",
        canResume: true,
        resumeStatus: "resumable",
        title: "三个月前的可恢复会话",
        lastUpdatedAt: "2026-09-01T08:00:00.000Z",
      }),
      session({
        id: "stale-completed",
        status: "completed",
        title: "三小时前的已完成会话",
        lastUpdatedAt: new Date(now.getTime() - 3 * 60 * 60_000).toISOString(),
      }),
    ],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
    botGroups: [],
    taskBots: [],
  });
  assert.equal(staleSummary.primarySession, null);
  assert.equal(staleSummary.primaryFocus, null);

  // 2) 2h 内非活跃态取消 resumable 高优抢占：按 lastActivityAt 倒序选最新完成的会话
  const recentOrderSummary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "2.0.7",
    now,
    sessions: [
      session({
        id: "older-resumable",
        status: "completed",
        canResume: true,
        resumeStatus: "resumable",
        title: "90 分钟前的可恢复会话",
        lastUpdatedAt: new Date(now.getTime() - 90 * 60_000).toISOString(),
      }),
      session({
        id: "newer-completed",
        status: "completed",
        title: "5 分钟前刚完成的会话",
        lastUpdatedAt: new Date(now.getTime() - 5 * 60_000).toISOString(),
      }),
    ],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
  });
  assert.equal(recentOrderSummary.primarySession?.id, "newer-completed");
  assert.equal(recentOrderSummary.primaryFocus?.kind, "session");
  assert.equal(recentOrderSummary.primaryFocus?.id, "newer-completed");

  // 3) 运行中 / 待处理即使超过 2h 仍永不过期
  const activeOldSummary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "2.0.7",
    now,
    sessions: [
      session({
        id: "old-running",
        status: "running",
        title: "长耗时后台任务",
        lastUpdatedAt: new Date(now.getTime() - 5 * 60 * 60_000).toISOString(),
      }),
    ],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
  });
  assert.equal(activeOldSummary.primarySession?.id, "old-running");
  assert.equal(activeOldSummary.primaryFocus?.id, "old-running");

  // 4) 存在 2h 内协作群动态时，陈旧普通会话被淘汰，primaryFocus 精准选中活跃协作群
  const groupOverStaleSummary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "2.0.7",
    now,
    sessions: [
      session({
        id: "stale-resumable",
        status: "completed",
        canResume: true,
        resumeStatus: "resumable",
        title: "陈旧普通会话",
        lastUpdatedAt: "2026-10-01T00:00:00.000Z",
      }),
    ],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
    botGroups: [
      {
        id: "grp-recent",
        name: "产品设计专家群",
        enabled: true,
        activeWorkerCount: 0,
        waitingApprovalCount: 0,
        pendingAsk: false,
        lastMessageSenderName: "产品经理",
        lastMessagePreview: "已完成评审结论汇总",
        lastActivityAt: new Date(now.getTime() - 10 * 60_000).toISOString(),
      },
    ],
  });
  assert.equal(groupOverStaleSummary.primarySession, null);
  assert.equal(groupOverStaleSummary.primaryFocus?.kind, "botgroup");
  assert.equal(groupOverStaleSummary.primaryFocus?.id, "grp-recent");
});

test("widget summary overlaySessions 三源融合：待处理>运行中>2h近期、8条上限、summary<=48字与超2h过滤", () => {
  const now = new Date("2026-12-09T12:00:00.000Z");
  const longAction = "正在执行超长链路自动化重构测试并校验所有跨端接口字段一致性以确保上线零回退风险";

  const summary = buildWidgetSummary({
    gatewayName: "rCodex",
    gatewayVersion: "2.0.7",
    now,
    sessions: [
      session({
        id: "sess-run",
        status: "running",
        title: "普通运行中会话",
        lastUpdatedAt: new Date(now.getTime() - 90_000).toISOString(),
      }),
      session({
        id: "sess-expired",
        status: "completed",
        title: "3小时前过期会话",
        lastUpdatedAt: new Date(now.getTime() - 3 * 3600_000).toISOString(),
      }),
      ...Array.from({ length: 5 }, (_, idx) => session({
        id: `sess-recent-${idx}`,
        status: "completed",
        title: `近期会话-${idx}`,
        lastUpdatedAt: new Date(now.getTime() - (idx + 20) * 60_000).toISOString(),
      })),
    ],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
    botGroups: [
      {
        id: "grp-ask",
        name: "产品设计群",
        enabled: true,
        activeWorkerCount: 0,
        waitingApprovalCount: 0,
        pendingAsk: true,
        pendingAskQuestion: "是否立刻合入上线并重启 Gateway？",
        lastActivityAt: new Date(now.getTime() - 120_000).toISOString(),
      },
      {
        id: "grp-msg",
        name: "研发讨论群",
        enabled: true,
        activeWorkerCount: 0,
        waitingApprovalCount: 0,
        pendingAsk: false,
        lastMessageSenderName: "前端",
        lastMessagePreview: "已完成 Android 悬浮条三源跳转改造",
        lastActivityAt: new Date(now.getTime() - 300_000).toISOString(),
      },
      {
        id: "grp-expired",
        name: "昨日归档群",
        enabled: true,
        activeWorkerCount: 0,
        waitingApprovalCount: 0,
        pendingAsk: false,
        lastMessagePreview: "昨日消息",
        lastActivityAt: new Date(now.getTime() - 4 * 3600_000).toISOString(),
      },
    ],
    taskBots: [
      {
        id: "bot-run",
        name: "后端研发助手",
        enabled: true,
        running: true,
        runningAction: longAction,
        todayTasks: 3,
        todayFailed: 0,
        lastActivityAt: new Date(now.getTime() - 30_000).toISOString(),
      },
      {
        id: "bot-fail",
        name: "巡检助手",
        enabled: true,
        running: false,
        todayTasks: 2,
        todayFailed: 1,
        lastAction: "构建校验失败",
        lastActivityAt: new Date(now.getTime() - 180_000).toISOString(),
      },
      {
        id: "bot-expired",
        name: "早间助手",
        enabled: true,
        running: false,
        todayTasks: 5,
        todayFailed: 0,
        lastAction: "早间巡检完成",
        lastActivityAt: new Date(now.getTime() - 3 * 3600_000).toISOString(),
      },
    ],
  });

  // 1. 严格限制最多 8 条且过滤全部超 2h 非活跃条目
  assert.equal(summary.overlaySessions.length, 8);
  assert.equal(summary.overlaySessions.some((i) => i.id.endsWith("expired")), false);

  // 2. 排序：Tier 3 (grp-ask) > Tier 2 (bot-run 30s前 > sess-run 90s前) > Tier 1 (bot-fail 180s前 > grp-msg 300s前 > sess-recent-*)
  assert.equal(summary.overlaySessions[0]?.id, "grp-ask");
  assert.equal(summary.overlaySessions[0]?.kind, "botgroup");
  assert.equal(summary.overlaySessions[0]?.status, "waiting-approval");

  assert.equal(summary.overlaySessions[1]?.id, "bot-run");
  assert.equal(summary.overlaySessions[1]?.kind, "taskbot");
  assert.equal(summary.overlaySessions[1]?.status, "running");
  assert.ok((summary.overlaySessions[1]?.summary?.length ?? 0) <= 48, "summary 必须截断 <= 48 字符");

  assert.equal(summary.overlaySessions[2]?.id, "sess-run");
  assert.equal(summary.overlaySessions[2]?.kind, "session");
  assert.equal(summary.overlaySessions[2]?.status, "running");

  assert.equal(summary.overlaySessions[3]?.id, "bot-fail");
  assert.equal(summary.overlaySessions[3]?.kind, "taskbot");
  assert.equal(summary.overlaySessions[3]?.status, "failed");
  assert.match(summary.overlaySessions[3]?.resultMarker ?? "", /^taskbot:/);

  assert.equal(summary.overlaySessions[4]?.id, "grp-msg");
  assert.equal(summary.overlaySessions[4]?.kind, "botgroup");
  assert.equal(summary.overlaySessions[4]?.status, "completed");
  assert.match(summary.overlaySessions[4]?.resultMarker ?? "", /^botgroup:/);
  assert.match(summary.overlaySessions[4]?.summary ?? "", /前端：/);
});

test("看板按运行、任务、时间和 ID 排序，待命成员不改变旧固件首选项", () => {
  const input = { gatewayName:"g", gatewayVersion:"1", sessions:[],
    listApprovals:()=>[],listInputRequests:()=>[],listEvents:()=>[] };
  const idle = { id:"idle",name:"助手",enabled:true,running:false,todayTasks:0,todayFailed:0 };
  const empty = buildWidgetSummary({...input,taskBots:[idle]});
  assert.equal(empty.botSummary.activeBots[0].action,"待命中");
  assert.equal(empty.botSummary.topActiveId,undefined);
  const summary = buildWidgetSummary({...input,taskBots:[
    idle, {...idle,id:"x",running:true}, {...idle,id:"a",todayTasks:2,lastActivityAt:"2026-01-01"},
    ...["c","b"].map(id=>({...idle,id,todayTasks:2,lastActivityAt:"2026-01-02",lastAction:"已提交"})),
  ]});
  assert.deepEqual(summary.botSummary.activeBots.map(b=>[b.id,b.action]),[
    ["x","执行中"],["b","已提交"],["c","已提交"],["a","今日已完成 2 项"]]);
  assert.equal(summary.botSummary.topActiveAction,"执行中");
  for (const cost of [undefined,NaN,Infinity,-1,0,0.123456]) {
    const trend = buildWidgetSummary({...input,todayEstimatedCostUsd:cost}).tokenTrend;
    if (cost === 0 || cost === 0.123456) assert.equal(trend.todayEstimatedCostUsd,cost === 0 ? 0 : 0.1235);
    else assert.equal("todayEstimatedCostUsd" in trend,false);
  }
});

test("看板超限压缩保留长 ID、满载条数与有效 Unicode",()=>{
  const text = '看板📊"\n'.repeat(100);
  const now = new Date();
  const ids = Array.from({length:8},(_,i)=>String(i).padStart(36,"0"));
  const summary = buildWidgetSummary({
    gatewayName:text,gatewayVersion:"2.0",now,todayEstimatedCostUsd:0.1234,
    sessions:[session({id:"s",status:"running",title:text,workspacePath:"/"+text.repeat(5)})],
    listApprovals:()=>[],listInputRequests:()=>[],listEvents:()=>[],
    botGroups:ids.slice(0,4).map(id=>({id,name:text,enabled:true,activeWorkerCount:2,
      activeWorkerSummary:text,waitingApprovalCount:0,pendingAsk:false,lastActivityAt:now.toISOString()})),
    taskBots:ids.slice(4).map(id=>({id,name:text,enabled:true,running:true,runningAction:text,
      todayTasks:10,todayFailed:1,lastActivityAt:now.toISOString()})),
  });
  const body = JSON.stringify(summary);
  assert.ok(Buffer.byteLength(body,"utf8")<=6144);
  assert.doesNotMatch(body,/\\u[dD][89a-fA-F][0-9a-fA-F]{2}/);
  assert.equal(summary.overlaySessions.length,8);
  assert.deepEqual(summary.groupSummary.highlights.map(g=>g.id),ids.slice(0,4));
  assert.deepEqual(summary.botSummary.activeBots.map(b=>b.id),ids.slice(4));
  assert.equal(summary.botSummary.topActiveId,ids[4]);
  assert.ok(summary.primarySession && summary.primaryFocus);
});

test("看板与 Console 今日用量共用完整缓存，直接透传金额，缺失时不按 Token 另算", async () => {
  const { handleConsoleApiRoutes } = await import("./routes/console-api-routes.js");
  const { ConsoleTtlCache } = await import("./console-cache.js");
  const cache = new ConsoleTtlCache<unknown>(15_000);
  let loads = 0;
  const deps = {
    config:{gatewayName:"test",gatewayVersion:"1"}, sessionManager:{listSessions:()=>[]},
    botGroupService:{getWidgetGroupSnapshots:async()=>[]},taskBotService:{getWidgetBotSnapshots:async()=>[]},
    unifiedProviderService:{getAllProviders:()=>[]},sessionTokenUsageStore:{toSnapshot:()=>({sessions:{}})},
    usageLedgerStore:{
      summarize:()=>({todayTokens:2_000_000,points:[]}),
      toSnapshot:()=>{
        loads++;
        const hour = new Date();
        hour.setMinutes(0,0,0);
        return {version:3,sessions:{},hourlyBuckets:{[hour.toISOString()]:1_000_000}};
      },
    },
    consoleDashboard:{consoleUsageCacheFor:(period:string,compact:boolean)=>{
      assert.equal(period,"today");
      assert.equal(compact,false);
      return cache;
    }},
  };
  async function get(url:string) {
    let body = "";
    const requestUrl = new URL(url,"http://localhost");
    const handled = await handleConsoleApiRoutes({
      pathname:requestUrl.pathname,url,requestUrl,method:"GET",req:{method:"GET",headers:{}},
      res:{getHeader:()=>undefined,writeHead:(code:number)=>assert.equal(code,200),end:(buf:Buffer)=>{body=buf.toString();}},
    } as never,deps as never);
    assert.ok(handled);
    return JSON.parse(body);
  }
  const widget = async () => (await get("/widget/summary")).tokenTrend;
  const [trend,analytics] = await Promise.all([widget(),get("/console-api/usage-analytics?period=today")]);
  assert.equal(trend.todayEstimatedCostUsd,analytics.estimatedCost.amount);
  assert.equal(loads,1);
  for (const amount of [42.37,0,undefined]) {
    cache.clear();
    await cache.get(new Date(),async()=>({period:"today",generatedAt:new Date().toISOString(),estimatedCost:{amount}}));
    assert.equal((await widget()).todayEstimatedCostUsd,amount);
  }
  cache.clear();
  await cache.get(new Date(),async()=>({period:"today",generatedAt:new Date(0).toISOString(),estimatedCost:{amount:77}}));
  assert.equal((await widget()).todayEstimatedCostUsd,undefined);
  assert.equal(loads,1);
  cache.clear();
  deps.usageLedgerStore.toSnapshot = () => { throw new Error("unavailable"); };
  const fallback = await widget();
  assert.equal(fallback.todayTokens,2_000_000);
  assert.equal("todayEstimatedCostUsd" in fallback,false);
});

test("仅群内协作的成员只计入看板，不重复展示运行或近期动态", () => {
  const now = new Date();
  const bot = {
    id: "member", name: "助手", enabled: true, running: true, groupOnly: true,
    runningAction: "群内协作中", todayTasks: 2, todayFailed: 0, lastActivityAt: now.toISOString(),
  };
  const input = {
    gatewayName: "g", gatewayVersion: "1", now, sessions: [], taskBots: [bot],
    listApprovals: () => [], listInputRequests: () => [], listEvents: () => [],
  };
  const summary = buildWidgetSummary({ ...input, botGroups: [{
    id: "group", name: "协作群", enabled: true, activeWorkerCount: 1,
    waitingApprovalCount: 0, pendingAsk: false, activeBotIds: [bot.id],
  }] });
  assert.deepEqual(summary.overlaySessions.map(item => item.id), ["group"]);
  assert.equal(summary.primaryFocus?.kind, "botgroup");
  assert.equal(summary.botSummary.running, 1);
  assert.equal(summary.botSummary.todayTasks, 2);
  assert.equal(summary.botSummary.topActiveAction, "群内协作中");
  assert.equal(JSON.stringify(summary).includes("groupOnly"), false);
  // 去掉更高优先级的群候选，单独验证成员不会抢占焦点。
  for (const running of [true, false]) {
    const alone = buildWidgetSummary({ ...input, taskBots: [{ ...bot, running }] });
    assert.deepEqual(alone.overlaySessions, []);
    assert.equal(alone.primaryFocus, null);
  }
});

test("群成员同时执行独立任务或巡检时优先显示独立动态", async () => {
  const { TaskBotService } = await import("./taskbot-service.js");
  const bot = { id: "member", name: "助手", enabled: true };
  const service = Object.assign(Object.create(TaskBotService.prototype), {
    store: { listBots: async () => [bot] },
    isBotBusy: () => busy,
    scheduleContext: { heartbeatScheduler: { isRunning: () => heartbeat } },
  }) as TaskBotService;
  let busy = false;
  let heartbeat = false;
  const snapshots = () => service.getWidgetBotSnapshots(new Set([bot.id]));
  assert.equal((await snapshots())[0].groupOnly, true);
  busy = true;
  for (const action of ["执行任务中", "主动巡检中"]) {
    heartbeat = action === "主动巡检中";
    const taskBots = await snapshots();
    assert.equal(taskBots[0].groupOnly, undefined);
    const summary = buildWidgetSummary({
      gatewayName: "g", gatewayVersion: "1", sessions: [], taskBots,
      listApprovals: () => [], listInputRequests: () => [], listEvents: () => [],
    });
    assert.equal(summary.overlaySessions[0].summary, action);
    assert.equal(summary.primaryFocus?.kind, "taskbot");
    assert.equal(summary.primaryFocus?.id, bot.id);
  }
});
