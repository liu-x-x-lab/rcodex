import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import type { RemoteSession } from "./session.js";
import type { TaskBotPublicView, TaskBotTaskRecord, TaskBotTaskSummary } from "./taskbot-types.js";
import { BotAttributionService } from "./user-plugins/bot-roster-attribution.js";

test("会话归属缓存保留 30 秒，单 Bot 的近期任务并行读取且隔离失败", { timeout: 2_000 }, async (t) => {
  let now = 1_000;
  let scans = 0;
  const gate = Promise.withResolvers<void>();
  t.after(() => gate.resolve());
  const taskIds = ["task-ready", "task-missing"];
  const reads: string[] = [];
  const service = new BotAttributionService({
    now: () => now,
    taskBotStore: {
      listBots: async () => {
        scans += 1;
        return [{ id: "bot-one", name: "测试成员" } as TaskBotPublicView];
      },
      listChatThreads: async () => [],
      listTasks: async (_botId, options) => {
        assert.equal(options?.limit, 12);
        return { items: taskIds.map((id) => ({ id }) as TaskBotTaskSummary), limit: 12, offset: 0, total: 2 };
      },
      getTask: async (_botId, taskId) => {
        reads.push(taskId);
        await gate.promise;
        if (taskId === "task-missing") throw new Error("test_missing_task");
        return { id: taskId, activeSessionId: "session-one" } as TaskBotTaskRecord;
      },
    },
    taskBotService: { getActiveSessionAttributions: () => [] },
    botGroupService: {
      getActiveSessionAttributions: () => [],
      store: { listGroups: async () => [], getMemberSessions: async () => ({}), getMemberSessionHistory: async () => [] },
    },
  });

  const warm = service.ensureCacheWarm();
  await setImmediate();
  assert.deepEqual(reads, taskIds);
  gate.resolve();
  await warm;
  const session = { id: "session-one" } as RemoteSession;
  assert.equal(service.resolveSessionAttributions([session]).get(session.id)?.botId, "bot-one");

  now += 29_999;
  await service.ensureCacheWarm();
  assert.equal(scans, 1);
  now += 1;
  await service.ensureCacheWarm();
  assert.equal(scans, 2);
});
