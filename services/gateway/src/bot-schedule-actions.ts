import { randomUUID } from "node:crypto";
import {
  computeNextRunAt,
  parseScheduleInput,
  type ScheduleDefinition,
  type ScheduleTrigger,
} from "./schedule.js";
import type { ScheduleStore } from "./schedule-store.js";
import type { TaskBotHeartbeatConfig } from "./taskbot-types.js";

const SCHEDULE_ACTION_FENCE_RE = /```rcodex-schedule-action[ \t]*\r?\n([\s\S]*?)```/gi;
const MAX_ACTIONS_PER_TURN = 5;
const DEFAULT_TIMEZONE = "Asia/Shanghai";

export type BotScheduleActionScope =
  | {
      kind: "taskbot";
      botId: string;
      botName: string;
      provider?: string;
      providerConfigId?: string;
      model?: string;
    }
  | {
      kind: "botgroup";
      groupId: string;
      groupName: string;
      memberBotIds?: string[];
    };

export interface BotScheduleActionExecutorDeps {
  scheduleStore: ScheduleStore;
  refreshEngine: () => void;
  now?: () => Date;
  updateHeartbeat?: (patch: {
    botId: string;
    enabled?: boolean;
    intervalMinutes?: number;
    checklist?: string;
  }) => Promise<{ heartbeat: TaskBotHeartbeatConfig; checklistUpdated: boolean }>;
}

export interface BotScheduleActionOutcome {
  action: string;
  ok: boolean;
  summary: string;
  scheduleId?: string;
}

export interface AppliedBotScheduleActions {
  /** 已剥离控制块并附带简洁确认摘要的展示正文。 */
  cleanContent: string;
  /** 仅剥离控制块、不附加确认脚注的原始正文。 */
  strippedContent: string;
  outcomes: BotScheduleActionOutcome[];
}

function formatTriggerLabel(trigger: ScheduleTrigger): string {
  if (trigger.type === "once") {
    return `一次性 ${trigger.runAt}`;
  }
  if (trigger.type === "cron") {
    return `Cron(${trigger.expression}, ${trigger.timezone})`;
  }
  const mins = Math.round(trigger.intervalSeconds / 60);
  return `每 ${mins} 分钟`;
}

function formatReadableTime(iso?: string): string {
  if (!iso) return "待定";
  try {
    return new Date(iso).toLocaleString("zh-CN", {
      timeZone: DEFAULT_TIMEZONE,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return iso;
  }
}

/**
 * 构造对话内定时任务与 Heartbeat 自调度能力说明（跨全部 Provider 通用）：
 * 仅在人工对话轮次注入，定时任务与 Heartbeat 自动巡检轮次严禁注入，防止递归死循环。
 */
export function buildBotSchedulePromptDirective(input: {
  scope: BotScheduleActionScope;
  existingSchedules: ScheduleDefinition[];
  now?: Date;
  heartbeatConfig?: TaskBotHeartbeatConfig;
  heartbeatChecklistSummary?: string;
}): string {
  const now = input.now ?? new Date();
  const localNow = (() => {
    try {
      return new Intl.DateTimeFormat("sv-SE", {
        timeZone: DEFAULT_TIMEZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).format(now).replace(" ", "T") + "+08:00";
    } catch {
      return now.toISOString();
    }
  })();

  const targetDesc = input.scope.kind === "taskbot"
    ? `当前小助手「${input.scope.botName}」`
    : `当前协作群「${input.scope.groupName}」`;

  const scheduleLines = input.existingSchedules.length === 0
    ? "- （当前暂无关联的定时任务）"
    : input.existingSchedules.slice(0, 20).map((item) => {
      const next = item.nextRunAt ? `，下次 ${formatReadableTime(item.nextRunAt)}` : "";
      return `- \`${item.id}\` | ${item.name} | ${item.status} | ${formatTriggerLabel(item.trigger)}${next}`;
    }).join("\n");

  const heartbeatSection = input.scope.kind === "taskbot" && input.heartbeatConfig
    ? [
      `当前主动巡检（Heartbeat）：${input.heartbeatConfig.enabled ? `已开启（每 ${input.heartbeatConfig.intervalMinutes} 分钟）` : "未开启"}`,
      "- 若用户要求开启/关闭周期巡检或修改巡检关注项，可用 `update_heartbeat` 动作直接更新 `HEARTBEAT.md` 清单与开关。",
    ].join("\n")
    : "";

  const actionsExample = input.scope.kind === "taskbot"
    ? [
      "```rcodex-schedule-action",
      '{"action":"create","name":"每日构建巡检","prompt":"检查最近提交与测试状态并汇报异常","trigger":{"type":"cron","expression":"0 9 * * *","timezone":"Asia/Shanghai"}}',
      "```",
      "```rcodex-schedule-action",
      '{"action":"create","name":"30分钟后复查发布","prompt":"检查刚才的部署是否正常运行","trigger":{"type":"once","delayMinutes":30}}',
      "```",
      "```rcodex-schedule-action",
      '{"action":"pause","scheduleId":"schedule-xxx"}',
      "```",
      "```rcodex-schedule-action",
      '{"action":"update_heartbeat","enabled":true,"intervalMinutes":30,"checklist":"# 巡检清单\\n- 检查构建和日志异常"}',
      "```",
    ].join("\n")
    : [
      "```rcodex-schedule-action",
      '{"action":"create","name":"每日晨会巡检","prompt":"请各位按职能汇总昨日进展与阻塞项","trigger":{"type":"cron","expression":"0 9 * * *","timezone":"Asia/Shanghai"}}',
      "```",
      "```rcodex-schedule-action",
      '{"action":"create","name":"30分钟后复查结果","prompt":"复查刚才任务的产出与状态","trigger":{"type":"once","delayMinutes":30}}',
      "```",
      "```rcodex-schedule-action",
      '{"action":"pause","scheduleId":"schedule-xxx"}',
      "```",
    ].join("\n");

  return [
    "## 定时任务与主动巡检自调度能力",
    `当前服务端时间：${localNow}（UTC: ${now.toISOString()}，默认时区 ${DEFAULT_TIMEZONE}）`,
    `当用户在对话中明确要求创建、暂停、恢复或删除属于${targetDesc}的定时任务/延迟提醒时，请在回复**末尾**附加 \`rcodex-schedule-action\` JSON 代码块，服务端会自动校验并立即生效（用户无需二次填写表单，也可随时在控制台暂停或删除）。`,
    "- 严禁使用系统 crontab、sleep 脚本或口头答应代替真实调度块；仅在用户明确交代定时/提醒/巡检任务时才输出此块。",
    "- `trigger` 支持三种方式：`once`（填 `delayMinutes` 相对分钟数，或未来 ISO `runAt`）、`cron`（5 位表达式，最短间隔 ≥ 5 分钟）、`interval`（`intervalSeconds` ≥ 300）。",
    "- 支持的 `action`：`create`、`pause`、`resume`、`delete`" + (input.scope.kind === "taskbot" ? "、`update_heartbeat`" : "") + "；修改已有任务状态时填写下方列表中的 `scheduleId`。",
    heartbeatSection,
    "当前已关联的定时任务：",
    scheduleLines,
    "控制块示例：",
    actionsExample,
  ].filter(Boolean).join("\n");
}

function parseJsonObject(rawBlock: string): Record<string, unknown> | undefined {
  const trimmed = rawBlock.trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function humanizeError(code: string): string {
  switch (code) {
    case "schedule_interval_too_short":
      return "触发间隔不能小于 5 分钟";
    case "schedule_once_must_be_future":
      return "一次性任务的执行时间必须在未来";
    case "schedule_target_active_limit_exceeded":
      return "当前活跃定时任务数已达上限（20 条）";
    case "schedule_active_limit_exceeded":
      return "全局活跃定时任务数已达上限";
    case "schedule_cron_expression_invalid":
      return "Cron 表达式格式不合法";
    case "schedule_not_found":
      return "找不到指定的定时任务";
    default:
      return code;
  }
}

function normalizeTriggerFromAction(rawTrigger: unknown, now: Date): Record<string, unknown> {
  if (!rawTrigger || typeof rawTrigger !== "object" || Array.isArray(rawTrigger)) {
    throw new Error("schedule_trigger_type_unsupported");
  }
  const trigger = { ...(rawTrigger as Record<string, unknown>) };
  if (!trigger.timezone) {
    trigger.timezone = DEFAULT_TIMEZONE;
  }
  if (trigger.type === "once" && !trigger.runAt) {
    const delayMinutes = Number(trigger.delayMinutes ?? trigger.inMinutes ?? 0);
    const delaySeconds = Number(trigger.delaySeconds ?? 0);
    const offsetMs = Number.isFinite(delayMinutes) && delayMinutes > 0
      ? Math.round(delayMinutes * 60_000)
      : Number.isFinite(delaySeconds) && delaySeconds > 0
        ? Math.round(delaySeconds * 1_000)
        : 0;
    if (offsetMs > 0) {
      trigger.runAt = new Date(now.getTime() + offsetMs).toISOString();
    }
  }
  if (trigger.type === "interval" && trigger.intervalSeconds === undefined && trigger.intervalMinutes !== undefined) {
    const mins = Number(trigger.intervalMinutes);
    if (Number.isFinite(mins)) {
      trigger.intervalSeconds = Math.round(mins * 60);
    }
  }
  delete trigger.delayMinutes;
  delete trigger.inMinutes;
  delete trigger.delaySeconds;
  delete trigger.intervalMinutes;
  return trigger;
}

function findScopedSchedule(
  store: ScheduleStore,
  scope: BotScheduleActionScope,
  payload: Record<string, unknown>,
): ScheduleDefinition | undefined {
  const candidates = store.listSchedules(
    scope.kind === "taskbot"
      ? { executionMode: "taskbot", targetBotId: scope.botId, limit: 100 }
      : { executionMode: "botgroup", targetGroupId: scope.groupId, limit: 100 },
  ).items;
  const id = typeof payload.scheduleId === "string" ? payload.scheduleId.trim() : "";
  if (id) {
    return candidates.find((item) => item.id === id);
  }
  const name = typeof payload.name === "string" ? payload.name.trim().toLowerCase() : "";
  if (name) {
    return candidates.find((item) => item.name.trim().toLowerCase() === name);
  }
  return undefined;
}

/**
 * 剥离 Bot 回复中的 `rcodex-schedule-action` 控制块，并在作用域隔离下安全执行（策略 A：直接生效）。
 */
export async function applyBotScheduleActions(
  rawText: string,
  scope: BotScheduleActionScope,
  deps?: BotScheduleActionExecutorDeps,
): Promise<AppliedBotScheduleActions> {
  const raw = String(rawText ?? "");
  const matches = [...raw.matchAll(SCHEDULE_ACTION_FENCE_RE)];
  if (matches.length === 0) {
    return {
      cleanContent: raw.trim(),
      strippedContent: raw.trim(),
      outcomes: [],
    };
  }

  const strippedContent = raw.replace(SCHEDULE_ACTION_FENCE_RE, "").replace(/\n{3,}/g, "\n\n").trim();
  if (!deps) {
    return {
      cleanContent: strippedContent,
      strippedContent,
      outcomes: [],
    };
  }

  const now = deps.now?.() ?? new Date();
  const outcomes: BotScheduleActionOutcome[] = [];
  let touchedEngine = false;

  for (const match of matches.slice(0, MAX_ACTIONS_PER_TURN)) {
    const payload = parseJsonObject(match[1] ?? "");
    if (!payload) continue;
    const action = String(payload.action ?? "").trim().toLowerCase();
    try {
      if (action === "create") {
        const trigger = normalizeTriggerFromAction(payload.trigger, now);
        const rawInput: Record<string, unknown> = {
          name: payload.name,
          description: payload.description ?? "",
          executionMode: scope.kind === "taskbot" ? "taskbot" : "botgroup",
          trigger,
          prompt: payload.prompt,
          ...(scope.kind === "taskbot"
            ? {
                targetBotId: scope.botId,
                targetBotName: scope.botName,
                deliveryMode: payload.deliveryMode === "isolated" ? "isolated" : "source_session",
                providerConfigId: scope.providerConfigId,
                providerDisplayName: scope.provider,
                model: scope.model,
              }
            : {
                targetGroupId: scope.groupId,
                targetGroupName: scope.groupName,
                ...(Array.isArray(payload.targetMentions)
                  ? { targetMentions: payload.targetMentions }
                  : {}),
              }),
          notificationMode: "none",
          notificationChannelIds: [],
        };
        const parsed = parseScheduleInput(rawInput, now);
        const nextRunAt = computeNextRunAt(parsed.trigger, now);
        const created: ScheduleDefinition = {
          id: `schedule-${randomUUID()}`,
          version: 1,
          ...parsed,
          status: "active",
          consecutiveFailures: 0,
          nextRunAt,
          createdBy: scope.kind === "taskbot" ? `bot:${scope.botId}` : `botgroup:${scope.groupId}`,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        };
        deps.scheduleStore.createSchedule(created);
        touchedEngine = true;
        outcomes.push({
          action: "create",
          ok: true,
          scheduleId: created.id,
          summary: `已创建定时任务「${created.name}」（下次执行：${formatReadableTime(created.nextRunAt)}）`,
        });
        continue;
      }

      if (action === "pause" || action === "resume" || action === "delete") {
        const target = findScopedSchedule(deps.scheduleStore, scope, payload);
        if (!target) {
          throw new Error("schedule_not_found");
        }
        if (action === "delete") {
          deps.scheduleStore.deleteSchedule(target.id, target.version);
          touchedEngine = true;
          outcomes.push({
            action,
            ok: true,
            scheduleId: target.id,
            summary: `已删除定时任务「${target.name}」`,
          });
        } else if (action === "pause") {
          deps.scheduleStore.updateSchedule(target.id, target.version, (cur) => ({
            ...cur,
            status: "paused",
          }));
          touchedEngine = true;
          outcomes.push({
            action,
            ok: true,
            scheduleId: target.id,
            summary: `已暂停定时任务「${target.name}」`,
          });
        } else {
          const nextRunAt = computeNextRunAt(target.trigger, now);
          deps.scheduleStore.updateSchedule(target.id, target.version, (cur) => ({
            ...cur,
            status: "active",
            consecutiveFailures: 0,
            nextRunAt,
          }));
          touchedEngine = true;
          outcomes.push({
            action,
            ok: true,
            scheduleId: target.id,
            summary: `已恢复定时任务「${target.name}」（下次执行：${formatReadableTime(nextRunAt)}）`,
          });
        }
        continue;
      }

      if (action === "update_heartbeat" && scope.kind === "taskbot" && deps.updateHeartbeat) {
        const result = await deps.updateHeartbeat({
          botId: scope.botId,
          ...(payload.enabled !== undefined ? { enabled: Boolean(payload.enabled) } : {}),
          ...(payload.intervalMinutes !== undefined ? { intervalMinutes: Number(payload.intervalMinutes) } : {}),
          ...(typeof payload.checklist === "string" ? { checklist: payload.checklist } : {}),
        });
        const statusText = result.heartbeat.enabled
          ? `已开启（每 ${result.heartbeat.intervalMinutes} 分钟）`
          : "已关闭";
        outcomes.push({
          action: "update_heartbeat",
          ok: true,
          summary: `主动巡检已更新：${statusText}${result.checklistUpdated ? "，巡检清单已同步" : ""}`,
        });
        continue;
      }
    } catch (error) {
      const code = error instanceof Error ? error.message : "schedule_action_failed";
      outcomes.push({
        action: action || "unknown",
        ok: false,
        summary: `调度操作未生效：${humanizeError(code)}`,
      });
    }
  }

  if (touchedEngine) {
    deps.refreshEngine();
  }

  if (outcomes.length === 0) {
    return {
      cleanContent: strippedContent,
      strippedContent,
      outcomes,
    };
  }

  const noticeBlock = outcomes
    .map((item) => `> ${item.ok ? "✓" : "!"} ${item.summary}`)
    .join("\n");
  const cleanContent = strippedContent ? `${strippedContent}\n\n${noticeBlock}` : noticeBlock;
  return {
    cleanContent,
    strippedContent,
    outcomes,
  };
}
