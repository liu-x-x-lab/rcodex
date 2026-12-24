import assert from "node:assert/strict";
import test from "node:test";
import {
  clampFeishuNotificationBody,
  FEISHU_NOTIFICATION_MAX_BYTES,
  FeishuNotificationChannelAdapter,
} from "./feishu-notification-channel.js";
import type { NotificationChannel } from "./notification.js";

function channel(overrides: Partial<NotificationChannel> = {}): NotificationChannel {
  return {
    id: "channel-1",
    type: "feishu",
    name: "飞书",
    enabled: true,
    status: "connected",
    recipientId: "chat-admin",
    createdAt: "2026-08-28T00:00:00.000Z",
    updatedAt: "2026-08-28T00:00:00.000Z",
    ...overrides,
  };
}

test("飞书通知和测试发送复用插件宿主", async () => {
  const sends: unknown[] = [];
  const adapter = new FeishuNotificationChannelAdapter({
    isInstalled: () => true,
    sendNotification: async (...args) => {
      sends.push(args);
      return { success: true, messageId: "message-1" };
    },
    sendMessage: async (...args) => {
      sends.push(args);
      return { success: true, messageId: "message-2" };
    },
  });
  const result = await adapter.send(channel(), {
    scheduleRunId: "run-1",
    scheduleId: "schedule-1",
    title: "任务完成",
    summary: "摘要",
  });
  assert.equal(result.success, true);
  assert.equal((await adapter.test(channel())).success, true);
  assert.equal(sends.length, 2);
});

test("未安装、未连接和缺少收件人返回稳定错误码", async () => {
  const unavailable = new FeishuNotificationChannelAdapter({
    isInstalled: () => false,
    sendNotification: async () => ({ success: true }),
    sendMessage: async () => ({ success: true }),
  });
  assert.deepEqual(await unavailable.test(channel()), {
    success: false,
    errorCode: "feishu_plugin_not_installed",
    retryable: false,
  });

  const adapter = new FeishuNotificationChannelAdapter({
    isInstalled: () => true,
    sendNotification: async () => ({ success: true }),
    sendMessage: async () => ({ success: true }),
  });
  assert.equal((await adapter.test(channel({ status: "offline" }))).errorCode, "feishu_channel_offline");
  assert.equal((await adapter.test(channel({ recipientId: undefined }))).errorCode, "feishu_recipient_missing");
});

test("飞书通知优先直发 event.content 全文（24 KiB 内不截断），极端超长按字素边界兜底截断", async () => {
  const sentBodies: string[] = [];
  const adapter = new FeishuNotificationChannelAdapter({
    isInstalled: () => true,
    sendNotification: async (_channelId, _chatId, _title, body) => {
      sentBodies.push(body);
      return { success: true, messageId: "msg-full" };
    },
    sendMessage: async () => ({ success: true }),
  });

  // 1) 3000 汉字（约 9 KB）远超原 800 字符截断线，但仍在 24 KiB 内，应单条完整直发
  const fullReport = "每日巡检完整报告内容。".repeat(280);
  assert.ok(fullReport.length > 2_500);
  await adapter.send(channel(), {
    scheduleRunId: "run-full",
    scheduleId: "sched-1",
    title: "巡检报告",
    summary: "被截断的短摘要…",
    content: fullReport,
  });
  assert.equal(sentBodies[0], fullReport);

  // 2) 未提供 content 时回退 summary
  await adapter.send(channel(), {
    scheduleRunId: "run-fallback",
    scheduleId: "sched-1",
    title: "巡检报告",
    summary: "仅摘要内容",
  });
  assert.equal(sentBodies[1], "仅摘要内容");

  // 3) 超过 24 KiB 的极端长文（含复杂 emoji）按 grapheme 边界截断并附提示，不产生非法 UTF-8
  const huge = `${"长报告内容👨‍👩‍👧‍👦".repeat(2000)}`;
  const clamped = clampFeishuNotificationBody("超大报告", huge, FEISHU_NOTIFICATION_MAX_BYTES);
  assert.ok(Buffer.byteLength(`**超大报告**\n\n${clamped}`, "utf8") <= FEISHU_NOTIFICATION_MAX_BYTES);
  assert.match(clamped, /内容超过飞书单条上限/);
  assert.doesNotMatch(clamped, /\uFFFD/);
});

