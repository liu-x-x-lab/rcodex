import { randomUUID } from "node:crypto";
import { signTaskBotWebhook, validateWebhookUrl } from "./taskbot-auth.js";
import type { TaskBotStore } from "./taskbot-store.js";
import type {
  TaskBotConfig,
  TaskBotSecrets,
  TaskBotWebhookDeliveryRecord,
  TaskBotWebhookEventType,
} from "./taskbot-types.js";

const WEBHOOK_TIMEOUT_MS = 10_000;
const WEBHOOK_MAX_ATTEMPTS = 3;
const WEBHOOK_RETRY_BASE_MS = 1_500;

export interface TaskBotWebhookDispatchInput {
  bot: TaskBotConfig;
  secrets: TaskBotSecrets;
  event: TaskBotWebhookEventType;
  payload: Record<string, unknown>;
  taskId?: string;
  overrideUrl?: string;
  force?: boolean;
}

export interface TaskBotWebhookDispatcherOptions {
  store: TaskBotStore;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  now?: () => Date;
  maxAttempts?: number;
  timeoutMs?: number;
}

function isRetryableStatus(statusCode: number): boolean {
  return statusCode === 408 || statusCode === 429 || statusCode >= 500;
}

/** 负责异步、签名、带退避重试与审计落盘的 TaskBot 出站 Webhook 投递。 */
export class TaskBotWebhookDispatcher {
  private readonly store: TaskBotStore;
  private readonly fetchImpl: typeof fetch;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly now: () => Date;
  private readonly maxAttempts: number;
  private readonly timeoutMs: number;

  constructor(options: TaskBotWebhookDispatcherOptions) {
    this.store = options.store;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleepImpl = options.sleepImpl ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? (() => new Date());
    this.maxAttempts = Math.max(1, options.maxAttempts ?? WEBHOOK_MAX_ATTEMPTS);
    this.timeoutMs = Math.max(500, options.timeoutMs ?? WEBHOOK_TIMEOUT_MS);
  }

  async deliver(input: TaskBotWebhookDispatchInput): Promise<TaskBotWebhookDeliveryRecord | undefined> {
    const rawTarget = input.overrideUrl?.trim()
      || (input.bot.webhook.enabled ? input.bot.webhook.url?.trim() : undefined);
    if (!rawTarget) return undefined;

    if (
      !input.force
      && input.event !== "taskbot.test"
      && !input.overrideUrl
      && !input.bot.webhook.events.includes(input.event)
    ) {
      return undefined;
    }

    const url = validateWebhookUrl(rawTarget);
    const deliveryId = `dlv_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const timestamp = String(Math.floor(this.now().getTime() / 1000));
    const envelope = {
      deliveryId,
      event: input.event,
      occurredAt: this.now().toISOString(),
      bot: {
        id: input.bot.id,
        name: input.bot.name,
      },
      data: input.payload,
    };
    const rawBody = JSON.stringify(envelope);

    const headers: Record<string, string> = {
      "Content-Type": "application/json; charset=utf-8",
      "X-TaskBot-Event": input.event,
      "X-TaskBot-Delivery-Id": deliveryId,
      "X-TaskBot-Timestamp": timestamp,
    };
    if (input.secrets.webhookSecret) {
      headers["X-TaskBot-Signature"] = signTaskBotWebhook(input.secrets.webhookSecret, timestamp, rawBody);
    }

    const startedAt = Date.now();
    let attempts = 0;
    let ok = false;
    let statusCode: number | undefined;
    let errorMessage: string | undefined;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      attempts = attempt;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const response = await this.fetchImpl(url, {
          method: "POST",
          headers,
          body: rawBody,
          signal: controller.signal,
        });
        statusCode = response.status;
        if (response.ok) {
          ok = true;
          errorMessage = undefined;
          break;
        }
        errorMessage = `HTTP ${response.status}`;
        if (!isRetryableStatus(response.status)) {
          break;
        }
      } catch (error) {
        statusCode = undefined;
        errorMessage = error instanceof Error ? error.message : "webhook_network_error";
      } finally {
        clearTimeout(timer);
      }

      if (attempt < this.maxAttempts) {
        await this.sleepImpl(WEBHOOK_RETRY_BASE_MS * attempt);
      }
    }

    const record: TaskBotWebhookDeliveryRecord = {
      deliveryId,
      event: input.event,
      url,
      ok,
      ...(statusCode !== undefined ? { statusCode } : {}),
      attempts,
      durationMs: Math.max(0, Date.now() - startedAt),
      ...(errorMessage ? { errorMessage } : {}),
      createdAt: this.now().toISOString(),
    };

    if (input.taskId) {
      await this.store.appendHookDelivery(input.bot.id, input.taskId, record).catch(() => undefined);
    }
    return record;
  }
}
