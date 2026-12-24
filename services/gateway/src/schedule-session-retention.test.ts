import assert from "node:assert/strict";
import test from "node:test";
import type { RemoteSession, SessionStatus } from "./session.js";
import type { ScheduleRun, ScheduleRunStatus } from "./schedule.js";
import { ScheduleStore } from "./schedule-store.js";
import { ScheduleSessionRetention } from "./schedule-session-retention.js";

const NOW = new Date("2026-08-24T12:00:00.000Z");

function run(
  index: number,
  scheduleId = "schedule-1",
  status: ScheduleRunStatus = "succeeded",
): ScheduleRun {
  const timestamp = new Date(NOW.getTime() - index * 60_000).toISOString();
  return {
    id: `run-${index}`,
    scheduleId,
    plannedAt: timestamp,
    status,
    sessionId: `session-${index}`,
    createdAt: timestamp,
    updatedAt: timestamp,
    finishedAt: status === "running" ? undefined : timestamp,
  };
}

function session(
  index: number,
  options: {
    scheduleId?: string;
    status?: SessionStatus;
    hidden?: boolean;
    marked?: boolean;
    timestamp?: string;
  } = {},
): RemoteSession {
  const timestamp = options.timestamp ??
    new Date(NOW.getTime() - index * 60_000).toISOString();
  const marked = options.marked ?? true;
  return {
    id: `session-${index}`,
    sessionType: "assistant",
    provider: "codex",
    title: `执行会话 ${index}`,
    workspacePath: "",
    status: options.status ?? "completed",
    canResume: true,
    resumeStatus: "resumable",
    command: "codex app-server",
    args: [],
    prompt: "执行任务",
    scheduleId: marked ? options.scheduleId ?? "schedule-1" : undefined,
    scheduleRunId: marked ? `run-${index}` : undefined,
    hiddenAt: options.hidden === false ? undefined : timestamp,
    createdAt: timestamp,
    lastUpdatedAt: timestamp,
    finishedAt: options.status === "running" ? undefined : timestamp,
  };
}

function setup(sessions: RemoteSession[], runs: ScheduleRun[]) {
  const deleted: string[] = [];
  const byId = new Map(sessions.map((item) => [item.id, item]));
  const retention = new ScheduleSessionRetention(
    new ScheduleStore({ runs }),
    {
      listSessions: () => [...byId.values()],
      deleteSession: (sessionId) => {
        deleted.push(sessionId);
        return byId.delete(sessionId);
      },
    },
    { now: () => new Date(NOW) },
  );
  return { retention, deleted, byId };
}

test("每个任务只保留最近十个隐藏执行会话", () => {
  const runs = Array.from({ length: 12 }, (_, index) => run(index));
  const sessions = Array.from({ length: 12 }, (_, index) => session(index));
  const { retention, deleted } = setup(sessions, runs);

  const result = retention.cleanup();

  assert.deepEqual(deleted, ["session-11", "session-10"]);
  assert.equal(result.deletedCount, 2);
});

test("超过三十天的终态隐藏调度会话会清理", () => {
  const oldTimestamp = "2026-07-20T12:00:00.000Z";
  const runs = [
    { ...run(1), updatedAt: oldTimestamp, finishedAt: oldTimestamp },
    run(2, "schedule-1", "running"),
    run(3),
    run(4),
    run(5),
    run(6),
  ];
  const sessions = [
    session(1, { timestamp: oldTimestamp }),
    session(2, { status: "running" }),
    session(3, { status: "waiting-approval" }),
    session(4, { marked: false }),
    session(5, { hidden: false }),
    session(6),
  ];
  const { retention, deleted } = setup(sessions, runs);

  retention.cleanup();

  assert.deepEqual(deleted, ["session-1"]);
});

test("全局只保留最近五百个调度执行会话", () => {
  const runs = Array.from({ length: 505 }, (_, index) =>
    run(index, `schedule-${index}`)
  );
  const sessions = Array.from({ length: 505 }, (_, index) =>
    session(index, { scheduleId: `schedule-${index}` })
  );
  const { retention, deleted } = setup(sessions, runs);

  retention.cleanup();

  assert.deepEqual(deleted, [
    "session-504",
    "session-503",
    "session-502",
    "session-501",
    "session-500",
  ]);
});

test("单次最多删除二十个并保护当前执行会话", () => {
  const oldTimestamp = "2026-07-20T12:00:00.000Z";
  const runs = Array.from({ length: 45 }, (_, index) => ({
    ...run(index, `schedule-${index}`),
    updatedAt: oldTimestamp,
    finishedAt: oldTimestamp,
  }));
  const sessions = Array.from({ length: 45 }, (_, index) =>
    session(index, {
      scheduleId: `schedule-${index}`,
      timestamp: oldTimestamp,
    })
  );
  const { retention, deleted, byId } = setup(sessions, runs);

  const result = retention.cleanup({ protectedSessionIds: ["session-44"] });

  assert.equal(deleted.length, 20);
  assert.equal(deleted.includes("session-44"), false);
  assert.equal(byId.has("session-44"), true);
  assert.equal(result.selectedCount, 20);
});

test("使用 internalOrigin=schedule 且未写 hiddenAt 的新定时任务会话仍受保留清理约束", () => {
  const oldTimestamp = "2026-07-20T12:00:00.000Z";
  const runs = [{ ...run(1), updatedAt: oldTimestamp, finishedAt: oldTimestamp }, run(2)];
  const sessions = [
    {
      ...session(1, { hidden: false, timestamp: oldTimestamp }),
      internalOrigin: "schedule" as const,
    },
    {
      ...session(2, { hidden: false }),
      internalOrigin: "schedule" as const,
    },
  ];
  const { retention, deleted } = setup(sessions, runs);

  retention.cleanup();

  assert.deepEqual(deleted, ["session-1"]);
});
