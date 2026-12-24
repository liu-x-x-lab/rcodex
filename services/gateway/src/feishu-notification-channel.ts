import type {
  NotificationChannelAdapter,
  NotificationDeliveryResult,
  NotificationEvent,
} from "./notification-channel.js";
import type { NotificationChannel } from "./notification.js";

export interface FeishuNotificationHost {
  isInstalled(): boolean;
  sendNotification(
    channelId: string,
    chatId: string,
    title: string,
    summary: string,
  ): Promise<NotificationDeliveryResult>;
  sendMessage(
    channelId: string,
    chatId: string,
    text: string,
  ): Promise<NotificationDeliveryResult>;
}

// 飞书卡片/富文本单条请求体官方上限为 30 KB，预留 JSON 壳与标题余量，24 KiB 内整条直发不分段。
export const FEISHU_NOTIFICATION_MAX_BYTES = 24 * 1024;
const FEISHU_TRUNCATE_SUFFIX = "\n\n…（内容超过飞书单条上限，完整结果请在 rCodex 查看）";

/**
 * 在飞书单条安全字节预算内原样保留正文；仅在极端超长时按 grapheme 边界截断，
 * 避免触发飞书 230025 请求体超限报错或截断多字节字符。
 */
export function clampFeishuNotificationBody(
  title: string,
  body: string,
  maxBytes = FEISHU_NOTIFICATION_MAX_BYTES,
): string {
  const titleOverhead = Buffer.byteLength(`**${title}**\n\n`, "utf8");
  const availableBytes = Math.max(256, maxBytes - titleOverhead);
  if (Buffer.byteLength(body, "utf8") <= availableBytes) {
    return body;
  }
  const suffixBytes = Buffer.byteLength(FEISHU_TRUNCATE_SUFFIX, "utf8");
  const budget = Math.max(64, availableBytes - suffixBytes);
  let out = "";
  let used = 0;
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(body)) {
    const size = Buffer.byteLength(segment, "utf8");
    if (used + size > budget) break;
    out += segment;
    used += size;
  }
  return `${out.trimEnd()}${FEISHU_TRUNCATE_SUFFIX}`;
}

export class FeishuNotificationChannelAdapter
  implements NotificationChannelAdapter {
  readonly type = "feishu" as const;

  constructor(private readonly host: FeishuNotificationHost) {}

  async send(
    channel: NotificationChannel,
    event: NotificationEvent,
  ): Promise<NotificationDeliveryResult> {
    const unavailable = this.validate(channel);
    if (unavailable) return unavailable;
    const body = event.content?.trim() ? event.content : event.summary;
    return await this.host.sendNotification(
      channel.id,
      channel.recipientId!,
      event.title,
      clampFeishuNotificationBody(event.title, body),
    );
  }

  async test(channel: NotificationChannel): Promise<NotificationDeliveryResult> {
    const unavailable = this.validate(channel);
    if (unavailable) return unavailable;
    return await this.host.sendMessage(
      channel.id,
      channel.recipientId!,
      "rCodex 飞书通知渠道连接正常。",
    );
  }

  private validate(
    channel: NotificationChannel,
  ): NotificationDeliveryResult | undefined {
    if (!this.host.isInstalled()) {
      return {
        success: false,
        errorCode: "feishu_plugin_not_installed",
        retryable: false,
      };
    }
    if (channel.status !== "connected") {
      return {
        success: false,
        errorCode: "feishu_channel_offline",
        retryable: true,
      };
    }
    if (!channel.recipientId?.trim()) {
      return {
        success: false,
        errorCode: "feishu_recipient_missing",
        retryable: false,
      };
    }
    return undefined;
  }
}

