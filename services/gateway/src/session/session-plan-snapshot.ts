import type {
  PlanSnapshot,
  SessionPlanStep,
  SessionPlanStepStatus,
  SessionPlanUpdatedPayload,
} from "../protocol.js";
import type { SessionTimelineEntry } from "../session-history.js";

/** 单份计划保留的最大步骤数；超出后截断，避免长任务拖垮快照与长消息流。 */
export const MAX_PLAN_STEPS = 24;
/** 单条步骤标题最大字符数（按 Unicode 码点计数）。 */
export const MAX_PLAN_STEP_CHARS = 120;
/** 计划说明最大字符数（按 Unicode 码点计数）。 */
export const MAX_PLAN_EXPLANATION_CHARS = 200;

const PLAN_TOOL_NAMES = new Set(["todowrite", "update_steps", "update_plan"]);

/** 按 Unicode 码点截断超长文本，避免把 UTF-16 代理对从中间劈开。 */
function truncateByCodePoints(text: string, maxChars: number): string {
  const chars = [...text];
  if (chars.length <= maxChars) return text;
  if (maxChars <= 1) return chars.slice(0, maxChars).join("");
  return `${chars.slice(0, maxChars - 1).join("")}…`;
}

function normalizePlanStepStatus(value: unknown): SessionPlanStepStatus {
  const raw = typeof value === "string" ? value.trim() : "";
  if (raw === "inProgress" || raw === "in_progress") return "inProgress";
  if (raw === "completed") return "completed";
  return "pending";
}

function normalizePlanStepText(value: unknown): string {
  if (typeof value !== "string") return "";
  const collapsed = value.trim().replace(/\s+/g, " ");
  if (!collapsed) return "";
  return truncateByCodePoints(collapsed, MAX_PLAN_STEP_CHARS);
}

function normalizePlanExplanation(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return truncateByCodePoints(trimmed, MAX_PLAN_EXPLANATION_CHARS);
}

function normalizePlanSteps(rawSteps: unknown): SessionPlanStep[] {
  if (!Array.isArray(rawSteps)) return [];
  const normalized: SessionPlanStep[] = [];
  for (const item of rawSteps) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const step = normalizePlanStepText(record.step);
    if (!step) continue;
    normalized.push({
      step,
      status: normalizePlanStepStatus(record.status),
    });
    if (normalized.length >= MAX_PLAN_STEPS) break;
  }
  return normalized;
}

/**
 * 统一裁剪 `SessionPlanUpdatedPayload` 的 explanation 与 steps：
 * - 过滤空白步骤并截取前 24 条（空数组视为清空计划）；
 * - 单条步骤折叠连续空白并按码点裁剪至 120 字符；
 * - 说明去首尾空白并按码点裁剪至 200 字符。
 */
export function normalizeSessionPlanPayload(
  payload: SessionPlanUpdatedPayload,
): SessionPlanUpdatedPayload {
  return {
    sessionId: payload.sessionId,
    threadId: payload.threadId,
    turnId: payload.turnId,
    explanation: normalizePlanExplanation(payload.explanation),
    steps: normalizePlanSteps(payload.steps),
  };
}

/**
 * 将规范化后的计划事件转为前后端共享的 `PlanSnapshot`。
 * 当有效步骤为空数组时返回 `undefined`，供调用方立即清空/隐藏托盘。
 */
export function toPlanSnapshot(
  payload: Pick<SessionPlanUpdatedPayload, "explanation" | "steps"> | {
    explanation?: unknown;
    steps?: unknown;
  } | undefined,
  nowIso: string = new Date().toISOString(),
): PlanSnapshot | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const steps = normalizePlanSteps(payload.steps);
  if (steps.length === 0) return undefined;
  const explanation = normalizePlanExplanation(payload.explanation);
  return {
    ...(explanation ? { explanation } : {}),
    steps,
    updatedAt: nowIso,
  };
}

/**
 * 终态收口快照：
 * - `completed`：将全部未完成步骤对齐为 `completed`，且省略 `interrupted`；
 * - `interrupted`：原样保留各步骤真实状态，并标记 `interrupted: true`。
 */
export function finalizePlanSnapshot(
  plan: PlanSnapshot | undefined,
  outcome: "completed" | "interrupted",
): PlanSnapshot | undefined {
  if (!plan || plan.steps.length === 0) return undefined;
  const explanation = normalizePlanExplanation(plan.explanation);
  const steps = normalizePlanSteps(plan.steps);
  if (steps.length === 0) return undefined;

  if (outcome === "completed") {
    return {
      ...(explanation ? { explanation } : {}),
      steps: steps.map((item) => ({
        step: item.step,
        status: "completed" as const,
      })),
      updatedAt: plan.updatedAt,
    };
  }

  return {
    ...(explanation ? { explanation } : {}),
    steps,
    interrupted: true,
    updatedAt: plan.updatedAt,
  };
}

/**
 * 从会话事件流（`session-plan-updated` 与兼容回放 `turn/plan/updated`）提取最近一份有效 `PlanSnapshot`；
 * 若尾部存在空步骤清空事件则返回 `undefined`。
 */
export function extractLatestPlanFromSessionEvents(
  entries: SessionTimelineEntry[],
  fallbackIso: string = new Date().toISOString(),
): PlanSnapshot | undefined {
  let latest: PlanSnapshot | undefined;
  for (const entry of entries) {
    const msg = entry.message;
    if (!msg) continue;
    const timestamp = msg.timestamp || fallbackIso;
    if (msg.type === "session-plan-updated") {
      latest = toPlanSnapshot(msg.payload, timestamp);
      continue;
    }
    if (msg.type === "session-output" && msg.payload.eventType === "turn/plan/updated") {
      const json = msg.payload.jsonPayload;
      if (!json || typeof json !== "object") continue;
      latest = toPlanSnapshot(
        {
          explanation: json.explanation,
          steps: Array.isArray(json.plan) ? json.plan : json.steps,
        },
        timestamp,
      );
    }
  }
  return latest;
}

/** 判断工具名是否属于各引擎内部 Plan 维护元工具（应从底层工具轨迹投影中剔除）。 */
export function isPlanToolName(name: unknown): boolean {
  if (typeof name !== "string") return false;
  const normalized = name.trim().toLowerCase().replace(/^run\s+/, "");
  return PLAN_TOOL_NAMES.has(normalized);
}
