import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {readConsoleBaseCss, readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";
import {
  applyScheduleDraftUpdate,
  createScheduleDraftActionRunner,
  scheduleDraftViewFromEvent,
} from "./console-assets/console-schedule-drafts.js";
import {
  scheduleRunResultViewFromEvent,
} from "./console-assets/console-schedule-run-results.js";

const draftEvent = {
  type: "schedule-draft",
  sessionId: "session-1",
  timestamp: "2026-08-23T08:00:00.000Z",
  payload: {
    draft: {
      id: "draft-1",
      operation: "create",
      sourceSessionId: "session-1",
      status: "pending",
      confirmationToken: "confirm-token",
      createdAt: "2026-08-23T08:00:00.000Z",
      expiresAt: "2026-08-23T08:30:00.000Z",
      input: {
        name: "每日新闻",
        description: "工作日早报",
        executionMode: "assistant",
        trigger: {
          type: "cron",
          expression: "0 9 * * 1-5",
          timezone: "Asia/Shanghai",
        },
        prompt: "搜索并总结今天的重要新闻",
        notificationChannelIds: ["channel-1"],
        permissionMode: "auto",
      },
    },
  },
};

test("配置更新事件替换模型和确认令牌，不保留旧卡授权", () => {
  const view = scheduleDraftViewFromEvent(draftEvent);
  const draft = { ...draftEvent.payload.draft, confirmationToken: "new-token",
    input: { ...draftEvent.payload.draft.input, providerConfigId: "grok", model: "grok-model" } };
  const updated = applyScheduleDraftUpdate(view, { type: "schedule-draft-updated", payload: { draftId: draft.id, status: "pending", draft } });
  assert.equal(updated.draft.confirmationToken, "new-token");
  assert.equal(updated.draft.input.providerConfigId, "grok");
  assert.equal(updated.draft.input.model, "grok-model");
});

test("Console 将定时任务草稿事件规范化为独立确认卡片", () => {
  const view = scheduleDraftViewFromEvent(draftEvent);
  assert.equal(view?.kind, "schedule-draft");
  assert.equal(view?.draft.input.name, "每日新闻");
  assert.equal(view?.draft.confirmationToken, "confirm-token");
  assert.equal(view?.draft.input.notificationChannelIds.length, 1);
});

test("Console 将确认结果合并回原草稿并保留展示字段", () => {
  const view = scheduleDraftViewFromEvent(draftEvent);
  assert.ok(view);
  const updated = applyScheduleDraftUpdate(view, {
    type: "schedule-draft-updated",
    sessionId: "session-1",
    timestamp: "2026-08-23T08:01:00.000Z",
    payload: {
      draftId: "draft-1",
      status: "confirmed",
      scheduleId: "schedule-1",
    },
  });
  assert.equal(updated.draft.status, "confirmed");
  assert.equal(updated.draft.scheduleId, "schedule-1");
  assert.equal(updated.draft.input.name, "每日新闻");
  assert.equal(updated.draft.confirmationToken, undefined);
});

test("Console 草稿确认操作使用单飞锁防止连击", async () => {
  let requests = 0;
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const runner = createScheduleDraftActionRunner({
    requestJson: async () => {
      requests += 1;
      await pending;
      return { draft: { status: "confirmed", scheduleId: "schedule-1" } };
    },
  });
  const view = scheduleDraftViewFromEvent(draftEvent);
  assert.ok(view);

  const first = runner.run(view.draft, "confirm");
  const second = runner.run(view.draft, "confirm");
  assert.equal(requests, 1);
  assert.equal(await second, null);
  release();
  assert.equal((await first)?.status, "confirmed");
});

test("Console 会话流水装配定时任务卡片及独立样式", () => {
  const consoleSource = readConsoleCoreJs();
  const stageSource = readFileSync(
    new URL("./console-assets/console-session-stages.js", import.meta.url),
    "utf8",
  );
  const css = readConsoleBaseCss();
  assert.match(consoleSource, /renderScheduleDraftCard/);
  assert.match(stageSource, /kind === "schedule-draft"/);
  assert.match(css, /\.session-schedule-draft-card/);
});

test("Console 将隔离执行结果规范化为独立结果卡片", () => {
  const view = scheduleRunResultViewFromEvent({
    type: "schedule-run-result",
    sessionId: "source-session",
    timestamp: "2026-08-24T08:05:00.000Z",
    payload: {
      scheduleId: "schedule-1",
      scheduleRunId: "run-1",
      scheduleName: "每日新闻",
      status: "succeeded",
      resultSummary: "今日重点新闻摘要",
      content: "# 今日新闻\n\n完整正文",
      executionSessionId: "execution-session",
    },
  });

  assert.equal(view?.kind, "schedule-run-result");
  assert.equal(view?.result.scheduleName, "每日新闻");
  assert.equal(view?.result.content, "# 今日新闻\n\n完整正文");
  assert.equal(view?.result.executionSessionId, "execution-session");
});

test("Console 会话流水把结果卡从处理过程剥离并提供完整结果入口", () => {
  const consoleSource = readConsoleCoreJs();
  const stageSource = readFileSync(
    new URL("./console-assets/console-session-stages.js", import.meta.url),
    "utf8",
  );
  const css = readConsoleBaseCss();
  assert.match(consoleSource, /renderScheduleRunResultCard/);
  assert.match(stageSource, /kind === "schedule-run-result"/);
  assert.match(css, /\.session-schedule-run-result-card/);
});
