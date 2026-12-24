import { Cron } from "croner";
import type {
  AssistantTurnResult,
  SessionReasoningEffort,
  SessionServiceTier,
} from "./session.js";
import {
  parseSessionReasoningEffort,
  parseSessionServiceTier,
} from "./session.js";

export const SCHEDULE_EXECUTION_MODES = [
  "assistant",
  "development",
  "heartbeat",
  "taskbot",
  "botgroup",
] as const;

export type ScheduleExecutionMode =
  (typeof SCHEDULE_EXECUTION_MODES)[number];

export const SCHEDULE_DELIVERY_MODES = ["source_session", "isolated"] as const;

export type ScheduleDeliveryMode = (typeof SCHEDULE_DELIVERY_MODES)[number];

export const SCHEDULE_STATUSES = [
  "active",
  "paused",
  "expired",
  "disabled",
] as const;

export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number];

export type ScheduleTrigger =
  | {
      type: "once";
      runAt: string;
      timezone: string;
    }
  | {
      type: "cron";
      expression: string;
      timezone: string;
    }
  | {
      type: "interval";
      intervalSeconds: number;
      startsAt: string;
      timezone: string;
    };

export interface ScheduleInput {
  name: string;
  description: string;
  executionMode: ScheduleExecutionMode;
  deliveryMode?: ScheduleDeliveryMode;
  trigger: ScheduleTrigger;
  prompt: string;
  workspacePath?: string;
  targetSessionId?: string;
  /** executionMode="taskbot" 必填的目标小助手 ID。 */
  targetBotId?: string;
  /** 展示用目标小助手名称快照，由服务端校验时回填。 */
  targetBotName?: string;
  /** executionMode="botgroup" 必填的目标协作群 ID。 */
  targetGroupId?: string;
  /** 展示用目标协作群名称快照，由服务端校验时回填。 */
  targetGroupName?: string;
  /** executionMode="botgroup" 可选显式 @ 成员 botId 列表（最多 10 个）。 */
  targetMentions?: string[];
  skillName?: string;
  providerConfigId?: string;
  providerDisplayName?: string;
  model?: string;
  reasoningEffort?: SessionReasoningEffort;
  serviceTier?: SessionServiceTier;
  permissionMode?: "auto";
  notificationChannelIds: string[];
  notificationMode?: "none" | "channels";
  notificationChannels?: Array<{ id: string; name: string; type: string }>;
  notifyOnFailure: boolean;
  notificationSummaryMaxChars: number;
  maxRuntimeSeconds: number;
  maxHeartbeatWaitSeconds: number;
  maxConsecutiveFailures: number;
  expiresAt?: string;
}

export interface ScheduleDefinition extends ScheduleInput {
  id: string;
  version: number;
  status: ScheduleStatus;
  consecutiveFailures: number;
  nextRunAt?: string;
  lastRunAt?: string;
  lastRunStatus?: ScheduleRunStatus;
  sourceSessionId?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export const SCHEDULE_RUN_STATUSES = [
  "queued",
  "waiting_session",
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "skipped_busy",
  "needs_attention",
] as const;

export type ScheduleRunStatus = (typeof SCHEDULE_RUN_STATUSES)[number];

export interface ScheduleRun {
  id: string;
  scheduleId: string;
  plannedAt: string;
  status: ScheduleRunStatus;
  sessionId?: string;
  provider?: string;
  providerConfigId?: string;
  providerDisplayName?: string;
  scheduleVersion?: number;
  /** 仅运行期间保存完整配置，终态清理，恢复不读取被编辑后的任务配置。 */
  executionSnapshot?: ScheduleDefinition;
  recoveryCount?: number;
  recoveryReason?: "gateway_restart" | "session_missing";
  previousSessionId?: string;
  recoveredAt?: string;
  /** 区分同一来源会话内不同轮次，执行详情不混入用户其他对话。 */
  executionTurnId?: string;
  /** 终态的小型检索/错误摘要，会话清理后仍能查看；不保存工具正文。 */
  assistantResult?: AssistantTurnResult;
  sessionStartedAt?: string;
  model?: string;
  skillName?: string;
  permissionMode?: "auto";
  promptSummary?: string;
  resultSummary?: string;
  /** 区分模型正文摘要与无输出时的状态说明，旧记录未标注时按摘要兼容。 */
  resultSource?: "model" | "status";
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  errorCode?: string;
  notificationResults?: NotificationRunResult[];
  startedAt?: string;
  finishedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationRunResult {
  channelId: string;
  status: "queued" | "sending" | "delivered" | "failed" | "abandoned";
  errorCode?: string;
  deliveredAt?: string;
}

export type ScheduleDraftOperation =
  | "create"
  | "update"
  | "pause"
  | "resume"
  | "delete"
  | "run_once";

export interface ScheduleDraft {
  id: string;
  operation: ScheduleDraftOperation;
  sourceSessionId: string;
  scheduleId?: string;
  expectedVersion?: number;
  input?: ScheduleInput;
  status: "pending" | "confirmed" | "cancelled" | "expired";
  confirmationTokenVersion?: "hmac-v1";
  configurationRevision?: number;
  confirmationTokenHash: string;
  resultScheduleId?: string;
  resultRunId?: string;
  createdAt: string;
  expiresAt: string;
  confirmedAt?: string;
  cancelledAt?: string;
}

const MAX_NAME_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_PROMPT_LENGTH = 20_000;
const MAX_NOTIFICATION_CHANNELS = 5;
const MAX_TARGET_MENTIONS = 10;
const MIN_INTERVAL_SECONDS = 300;
const MAX_RUNTIME_SECONDS = 3_600;
const DEFAULT_RUNTIME_SECONDS = 900;
const DEFAULT_HEARTBEAT_WAIT_SECONDS = 600;
const DEFAULT_FAILURE_LIMIT = 3;
const MAX_NOTIFICATION_SUMMARY_CHARS = 2_000;
const DEFAULT_NOTIFICATION_SUMMARY_CHARS = 800;

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("schedule_input_invalid");
  }
  return value as Record<string, unknown>;
}

function requiredString(
  value: unknown,
  errorCode: string,
  maxLength: number,
  tooLongErrorCode = `${errorCode}_too_long`,
): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(errorCode);
  }
  const normalized = value.trim();
  if (normalized.length > maxLength) {
    throw new Error(tooLongErrorCode);
  }
  return normalized;
}

function optionalString(
  value: unknown,
  errorCode: string,
  maxLength: number,
): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  return requiredString(value, errorCode, maxLength);
}

function boundedInteger(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  errorCode: string,
): number {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  if (!Number.isInteger(value) || Number(value) < min || Number(value) > max) {
    throw new Error(errorCode);
  }
  return Number(value);
}

function parseIsoTimestamp(value: unknown, errorCode: string): string {
  const normalized = requiredString(value, errorCode, 64);
  const parsed = new Date(normalized);
  if (!Number.isFinite(parsed.getTime())) {
    throw new Error(errorCode);
  }
  return parsed.toISOString();
}

function parseTimezone(value: unknown): string {
  const timezone = requiredString(
    value ?? "Asia/Shanghai",
    "schedule_timezone_required",
    100,
  );
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
  } catch {
    throw new Error("schedule_timezone_invalid");
  }
  return timezone;
}

function parseExecutionMode(value: unknown): ScheduleExecutionMode {
  if (
    value === "assistant"
    || value === "development"
    || value === "heartbeat"
    || value === "taskbot"
    || value === "botgroup"
  ) {
    return value;
  }
  throw new Error("schedule_execution_mode_unsupported");
}

function parseDeliveryMode(value: unknown): ScheduleDeliveryMode | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (value === "source_session" || value === "isolated") {
    return value;
  }
  throw new Error("schedule_delivery_mode_unsupported");
}

function parseTrigger(value: unknown, now: Date): ScheduleTrigger {
  const trigger = asRecord(value);
  const timezone = parseTimezone(trigger.timezone);

  if (trigger.type === "once") {
    const runAt = parseIsoTimestamp(trigger.runAt, "schedule_once_time_invalid");
    if (new Date(runAt).getTime() <= now.getTime()) {
      throw new Error("schedule_once_must_be_future");
    }
    return { type: "once", runAt, timezone };
  }

  if (trigger.type === "interval") {
    if (!Number.isInteger(trigger.intervalSeconds)) {
      throw new Error("schedule_interval_invalid");
    }
    const intervalSeconds = Number(trigger.intervalSeconds);
    if (intervalSeconds < MIN_INTERVAL_SECONDS) {
      throw new Error("schedule_interval_too_short");
    }
    if (intervalSeconds > 31_536_000) {
      throw new Error("schedule_interval_too_long");
    }
    const startsAt = trigger.startsAt === undefined
      ? now.toISOString()
      : parseIsoTimestamp(trigger.startsAt, "schedule_interval_start_invalid");
    return { type: "interval", intervalSeconds, startsAt, timezone };
  }

  if (trigger.type === "cron") {
    const expression = requiredString(
      trigger.expression,
      "schedule_cron_expression_required",
      200,
    );
    let cron: Cron;
    try {
      cron = new Cron(expression, { timezone, paused: true });
    } catch {
      throw new Error("schedule_cron_expression_invalid");
    }
    const runs = cron.nextRuns(2, now);
    if (runs.length === 0) {
      throw new Error("schedule_cron_has_no_future_run");
    }
    if (
      runs.length > 1
      && runs[1].getTime() - runs[0].getTime() < MIN_INTERVAL_SECONDS * 1_000
    ) {
      throw new Error("schedule_interval_too_short");
    }
    return { type: "cron", expression, timezone };
  }

  throw new Error("schedule_trigger_type_unsupported");
}

function parseNotificationChannelIds(value: unknown): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error("schedule_notification_channels_invalid");
  }
  if (value.length > MAX_NOTIFICATION_CHANNELS) {
    throw new Error("schedule_notification_channel_limit_exceeded");
  }
  const channelIds = value.map((item) =>
    requiredString(item, "schedule_notification_channel_invalid", 120)
  );
  return [...new Set(channelIds)];
}

function parseTargetMentions(value: unknown): string[] | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new Error("schedule_target_mentions_invalid");
  }
  if (value.length > MAX_TARGET_MENTIONS) {
    throw new Error("schedule_target_mentions_limit_exceeded");
  }
  const normalized = value
    .map((item) => requiredString(item, "schedule_target_mentions_invalid", 120))
    .filter(Boolean);
  return normalized.length > 0 ? [...new Set(normalized)] : undefined;
}

function parseSkillName(input: Record<string, unknown>): string | undefined {
  if (input.skillNames !== undefined) {
    if (!Array.isArray(input.skillNames)) {
      throw new Error("schedule_skills_invalid");
    }
    if (input.skillNames.length > 1) {
      throw new Error("schedule_skill_limit_exceeded");
    }
    if (input.skillName !== undefined && input.skillNames.length > 0) {
      throw new Error("schedule_skill_selection_conflict");
    }
    return input.skillNames.length === 0
      ? undefined
      : requiredString(input.skillNames[0], "schedule_skill_invalid", 200);
  }
  return optionalString(input.skillName, "schedule_skill_invalid", 200);
}

export function parseScheduleInput(
  value: unknown,
  now = new Date(),
): ScheduleInput {
  const input = asRecord(value);
  const name = requiredString(input.name, "schedule_name_required", MAX_NAME_LENGTH);
  const description = optionalString(
    input.description,
    "schedule_description_invalid",
    MAX_DESCRIPTION_LENGTH,
  ) ?? "";
  const executionMode = parseExecutionMode(input.executionMode);
  const deliveryMode = parseDeliveryMode(input.deliveryMode);
  const trigger = parseTrigger(input.trigger, now);
  const prompt = requiredString(
    input.prompt,
    "schedule_prompt_required",
    MAX_PROMPT_LENGTH,
    "schedule_prompt_too_long",
  );
  const workspacePath = optionalString(
    input.workspacePath,
    "schedule_workspace_invalid",
    4_096,
  );
  const targetSessionId = optionalString(
    input.targetSessionId,
    "schedule_target_session_invalid",
    200,
  );
  const targetBotId = optionalString(
    input.targetBotId,
    "schedule_target_bot_invalid",
    120,
  );
  const targetBotName = optionalString(
    input.targetBotName,
    "schedule_target_bot_name_invalid",
    120,
  );
  const targetGroupId = optionalString(
    input.targetGroupId,
    "schedule_target_group_invalid",
    120,
  );
  const targetGroupName = optionalString(
    input.targetGroupName,
    "schedule_target_group_name_invalid",
    120,
  );
  const targetMentions = parseTargetMentions(input.targetMentions);
  const skillName = parseSkillName(input);
  if (input.notificationMode !== undefined && input.notificationMode !== "none" && input.notificationMode !== "channels") {
    throw new Error("schedule_notification_mode_invalid");
  }

  if (executionMode === "assistant") {
    if (workspacePath) {
      throw new Error("schedule_workspace_not_allowed");
    }
    if (targetSessionId) {
      throw new Error("schedule_target_session_not_allowed");
    }
    if (targetBotId || targetGroupId) {
      throw new Error("schedule_target_not_allowed");
    }
    if (skillName) {
      throw new Error("schedule_skill_not_allowed");
    }
    if (input.permissionMode !== undefined) {
      throw new Error("schedule_permission_mode_not_allowed");
    }
  }

  if (executionMode === "development") {
    if (deliveryMode && deliveryMode !== "isolated") {
      throw new Error("schedule_delivery_mode_not_allowed");
    }
    if (!workspacePath) {
      throw new Error("schedule_workspace_required");
    }
    if (targetSessionId) {
      throw new Error("schedule_target_session_not_allowed");
    }
    if (targetBotId || targetGroupId) {
      throw new Error("schedule_target_not_allowed");
    }
    if (
      input.permissionMode !== undefined
      && input.permissionMode !== "auto"
    ) {
      throw new Error("schedule_permission_mode_unsupported");
    }
  }

  if (executionMode === "heartbeat") {
    if (deliveryMode) {
      throw new Error("schedule_delivery_mode_not_allowed");
    }
    if (!targetSessionId) {
      throw new Error("schedule_target_session_required");
    }
    if (targetBotId || targetGroupId) {
      throw new Error("schedule_target_not_allowed");
    }
    if (workspacePath) {
      throw new Error("schedule_workspace_not_allowed");
    }
    if (skillName) {
      throw new Error("schedule_skill_not_allowed");
    }
    if (input.permissionMode !== undefined) {
      throw new Error("schedule_permission_mode_not_allowed");
    }
  }

  if (executionMode === "taskbot") {
    if (!targetBotId) {
      throw new Error("schedule_target_bot_required");
    }
    if (targetGroupId || targetSessionId) {
      throw new Error("schedule_target_conflict");
    }
    if (workspacePath) {
      throw new Error("schedule_workspace_not_allowed");
    }
    if (skillName) {
      throw new Error("schedule_skill_not_allowed");
    }
    if (input.permissionMode !== undefined) {
      throw new Error("schedule_permission_mode_not_allowed");
    }
  }

  if (executionMode === "botgroup") {
    if (deliveryMode) {
      throw new Error("schedule_delivery_mode_not_allowed");
    }
    if (!targetGroupId) {
      throw new Error("schedule_target_group_required");
    }
    if (targetBotId || targetSessionId) {
      throw new Error("schedule_target_conflict");
    }
    if (workspacePath) {
      throw new Error("schedule_workspace_not_allowed");
    }
    if (skillName) {
      throw new Error("schedule_skill_not_allowed");
    }
    if (input.permissionMode !== undefined) {
      throw new Error("schedule_permission_mode_not_allowed");
    }
  }

  const expiresAt = input.expiresAt === undefined
    ? undefined
    : parseIsoTimestamp(input.expiresAt, "schedule_expiry_invalid");
  if (expiresAt && new Date(expiresAt).getTime() <= now.getTime()) {
    throw new Error("schedule_expiry_must_be_future");
  }

  let reasoningEffort: SessionReasoningEffort | undefined;
  let serviceTier: SessionServiceTier | undefined;
  try {
    reasoningEffort = parseSessionReasoningEffort(input.reasoningEffort);
  } catch {
    throw new Error("schedule_reasoning_effort_unsupported");
  }
  try {
    serviceTier = parseSessionServiceTier(input.serviceTier);
  } catch {
    throw new Error("schedule_service_tier_unsupported");
  }

  return {
    name,
    description,
    executionMode,
    deliveryMode: executionMode === "assistant" || executionMode === "taskbot" ? deliveryMode : undefined,
    trigger,
    prompt,
    workspacePath: executionMode === "development" ? workspacePath : undefined,
    targetSessionId: executionMode === "heartbeat" ? targetSessionId : undefined,
    targetBotId: executionMode === "taskbot" ? targetBotId : undefined,
    targetBotName: executionMode === "taskbot" ? targetBotName : undefined,
    targetGroupId: executionMode === "botgroup" ? targetGroupId : undefined,
    targetGroupName: executionMode === "botgroup" ? targetGroupName : undefined,
    targetMentions: executionMode === "botgroup" ? targetMentions : undefined,
    skillName: executionMode === "development" ? skillName : undefined,
    providerConfigId: optionalString(input.providerConfigId, "schedule_provider_invalid", 160),
    providerDisplayName: optionalString(input.providerDisplayName, "schedule_provider_name_invalid", 200),
    model: optionalString(input.model, "schedule_model_invalid", 200),
    reasoningEffort,
    serviceTier,
    permissionMode: executionMode === "development" ? "auto" : undefined,
    notificationChannelIds: parseNotificationChannelIds(
      input.notificationChannelIds,
    ),
    notificationMode: input.notificationMode as ScheduleInput["notificationMode"],
    notificationChannels: Array.isArray(input.notificationChannels)
      ? input.notificationChannels.slice(0, MAX_NOTIFICATION_CHANNELS).map((value) => {
        const channel = asRecord(value);
        return { id: requiredString(channel.id, "schedule_notification_channel_invalid", 120),
          name: requiredString(channel.name, "schedule_notification_channel_name_invalid", 200),
          type: requiredString(channel.type, "schedule_notification_channel_type_invalid", 50) };
      }) : undefined,
    notifyOnFailure: input.notifyOnFailure !== false,
    notificationSummaryMaxChars: boundedInteger(
      input.notificationSummaryMaxChars,
      DEFAULT_NOTIFICATION_SUMMARY_CHARS,
      100,
      MAX_NOTIFICATION_SUMMARY_CHARS,
      "schedule_notification_summary_limit_invalid",
    ),
    maxRuntimeSeconds: boundedInteger(
      input.maxRuntimeSeconds,
      DEFAULT_RUNTIME_SECONDS,
      60,
      MAX_RUNTIME_SECONDS,
      "schedule_runtime_limit_invalid",
    ),
    maxHeartbeatWaitSeconds: boundedInteger(
      input.maxHeartbeatWaitSeconds,
      DEFAULT_HEARTBEAT_WAIT_SECONDS,
      30,
      MAX_RUNTIME_SECONDS,
      "schedule_heartbeat_wait_limit_invalid",
    ),
    maxConsecutiveFailures: boundedInteger(
      input.maxConsecutiveFailures,
      DEFAULT_FAILURE_LIMIT,
      1,
      10,
      "schedule_failure_limit_invalid",
    ),
    expiresAt,
  };
}

export function computeNextRunAt(
  trigger: ScheduleTrigger,
  after: Date,
): string | undefined {
  if (!Number.isFinite(after.getTime())) {
    throw new Error("schedule_after_time_invalid");
  }

  if (trigger.type === "once") {
    const runAt = new Date(trigger.runAt);
    return runAt.getTime() > after.getTime() ? runAt.toISOString() : undefined;
  }

  if (trigger.type === "interval") {
    const startsAt = new Date(trigger.startsAt).getTime();
    const afterTime = after.getTime();
    if (afterTime < startsAt) {
      return new Date(startsAt).toISOString();
    }
    const intervalMs = trigger.intervalSeconds * 1_000;
    const elapsed = afterTime - startsAt;
    const nextTime = startsAt + (Math.floor(elapsed / intervalMs) + 1) * intervalMs;
    return new Date(nextTime).toISOString();
  }

  try {
    const next = new Cron(trigger.expression, {
      timezone: trigger.timezone,
      paused: true,
    }).nextRun(after);
    return next?.toISOString();
  } catch {
    throw new Error("schedule_cron_expression_invalid");
  }
}

export function isScheduleDue(
  schedule: Pick<ScheduleDefinition, "status" | "nextRunAt" | "expiresAt">,
  now: Date,
): boolean {
  if (schedule.status !== "active" || !schedule.nextRunAt) {
    return false;
  }
  if (
    schedule.expiresAt
    && new Date(schedule.expiresAt).getTime() <= now.getTime()
  ) {
    return false;
  }
  return new Date(schedule.nextRunAt).getTime() <= now.getTime();
}
