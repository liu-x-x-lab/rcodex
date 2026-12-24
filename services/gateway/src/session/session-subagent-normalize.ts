import type {
  SessionPlanStep,
  SessionPlanStepStatus,
  SessionPlanUpdatedPayload,
  SessionSubagent,
  SessionSubagentActivityType,
  SessionSubagentStatus,
  SessionSubagentsUpdatedPayload,
} from "../protocol.js";
import { isTerminalSubagentStatus } from "../session-subagent-state.js";
import {
  extractTurnId,
  firstText,
  isRecord,
  normalizeOptionalText,
  truncateText,
} from "./session-payload-helpers.js";
import { nowIso } from "./session-runtime-config.js";

export const MAX_SESSION_SUBAGENTS = 20;
export const MAX_SUBAGENT_NAME_LENGTH = 80;
export const MAX_SUBAGENT_DETAIL_LENGTH = 400;
export const SUBAGENT_ACTIVITY_PAGE_LIMIT = 12;
export const SUBAGENT_REFRESH_INTERVAL_MS = 2000;

export interface SubagentActivitySnapshot {
  activityType: SessionSubagentActivityType;
  activitySummary: string;
  turnId?: string;
  lastActivityAt?: string;
}

export interface SubagentRefreshState {
  lastStartedAt: number;
  inFlight?: Promise<void>;
  pending: boolean;
  timer?: NodeJS.Timeout;
}

// ── Plan 归一化 ────────────────────────────────────────────────────────────

function normalizePlanStepStatus(value: unknown): SessionPlanStepStatus {
  return value === "inProgress" || value === "completed" ? value : "pending";
}

export function alignSessionPlanSteps(steps: SessionPlanStep[]): SessionPlanStep[] {
  const activeStepIndex = steps.findIndex((step) => step.status === "inProgress");
  if (activeStepIndex <= 0) {
    return steps;
  }

  // Codex 原生 plan 事件有时只移动当前 inProgress 指针，
  // 但不会同步把它前面的 pending 项改成 completed。这里在 Gateway 层补成单调进度，
  // 避免 App 浮窗出现“后一步进行中，前一步仍未完成”的错位。
  return steps.map((step, index) =>
    index < activeStepIndex && step.status === "pending"
      ? { ...step, status: "completed" }
      : step,
  );
}

export function normalizeSessionPlanUpdatedPayload(
  sessionId: string,
  params: Record<string, unknown>,
): SessionPlanUpdatedPayload | undefined {
  const threadId = typeof params.threadId === "string" ? params.threadId : "";
  const turnId = typeof params.turnId === "string" ? params.turnId : "";
  const plan = Array.isArray(params.plan) ? params.plan : [];
  const steps = plan
    .map((item) => {
      if (!item || typeof item !== "object") {
        return undefined;
      }

      const current = item as Record<string, unknown>;
      const step = typeof current.step === "string" ? current.step.trim() : "";
      if (!step) {
        return undefined;
      }

      return {
        step,
        status: normalizePlanStepStatus(current.status),
      };
    })
    .filter((item): item is { step: string; status: SessionPlanStepStatus } =>
      Boolean(item),
    );

  if (!threadId || !turnId || steps.length === 0) {
    return undefined;
  }

  const explanation =
    typeof params.explanation === "string" ? params.explanation.trim() : "";

  return {
    sessionId,
    threadId,
    turnId,
    explanation: explanation.length > 0 ? explanation : null,
    steps: alignSessionPlanSteps(steps),
  };
}

export function buildCompletedSessionPlanPayload(
  payload: SessionPlanUpdatedPayload | undefined,
): SessionPlanUpdatedPayload | undefined {
  if (!payload) {
    return undefined;
  }

  const hasUnfinishedStep = payload.steps.some(
    (step) => step.status !== "completed",
  );
  if (!hasUnfinishedStep) {
    return undefined;
  }

  return {
    ...payload,
    steps: payload.steps.map((step) => ({
      ...step,
      status: "completed",
    })),
  };
}

// ── Subagent 状态与活动解析 ────────────────────────────────────────────────

export function normalizeSubagentStatus(value: unknown): SessionSubagentStatus {
  const rawValue = isRecord(value) ? (value.type ?? value.status) : value;
  const normalized = String(rawValue ?? "").trim().toLowerCase();

  if (
    [
      "running",
      "inprogress",
      "in_progress",
      "active",
      "started",
      "working",
      "processing",
    ].includes(normalized)
  ) {
    return "running";
  }

  if (
    ["completed", "complete", "done", "succeeded", "success", "idle"].includes(
      normalized,
    )
  ) {
    return "completed";
  }

  if (
    [
      "failed",
      "failure",
      "error",
      "systemerror",
      "system_error",
      "cancelled",
      "canceled",
    ].includes(normalized)
  ) {
    return "failed";
  }

  if (["interrupted", "interrupt", "stopped", "aborted"].includes(normalized)) {
    return "interrupted";
  }

  if (
    [
      "waitingapproval",
      "waiting_approval",
      "approval",
      "blocked",
      "needsapproval",
      "needs_approval",
    ].includes(normalized)
  ) {
    return "waitingApproval";
  }

  return "pending";
}

function normalizeSubagentActivityType(value: unknown): SessionSubagentActivityType | undefined {
  const normalized = typeof value === "string" ? value.trim() : "";
  return [
    "starting",
    "message",
    "command",
    "fileChange",
    "tool",
    "waiting",
    "approval",
    "completed",
    "interrupted",
    "failed",
  ].includes(normalized)
    ? normalized as SessionSubagentActivityType
    : undefined;
}

export function normalizeTimestamp(value: unknown): string | undefined {
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) {
      return undefined;
    }
    const timestamp = Date.parse(text);
    return Number.isNaN(timestamp) ? undefined : new Date(timestamp).toISOString();
  }

  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }

  const milliseconds = value >= 1_000_000_000_000 ? value : value * 1000;
  const date = new Date(milliseconds);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function subagentThreadStatus(
  value: unknown,
  fallback: SessionSubagentStatus,
): SessionSubagentStatus {
  const status = normalizeSubagentStatus(value);
  if (status === "pending") {
    return fallback;
  }
  if (status === "running" && fallback === "interrupted") {
    return "interrupted";
  }
  return status;
}

function subagentActivityItem(entry: unknown): {
  item: Record<string, unknown>;
  turnId?: string;
  timestamp?: string;
} | undefined {
  if (!isRecord(entry)) {
    return undefined;
  }
  const item = isRecord(entry.item) ? entry.item : entry;
  const turnId = firstText(entry, ["turnId"], 160)
    ?? firstText(item, ["turnId"], 160);
  const timestamp = normalizeTimestamp(
    entry.updatedAt
      ?? entry.completedAt
      ?? entry.createdAt
      ?? item.updatedAt
      ?? item.completedAt
      ?? item.createdAt,
  );
  return { item, ...(turnId ? { turnId } : {}), ...(timestamp ? { timestamp } : {}) };
}

function subagentToolStatus(item: Record<string, unknown>): string | undefined {
  return firstText(item, ["status", "state", "phase"], 80)?.toLowerCase();
}

export function extractSubagentActivity(
  entries: unknown,
  fallbackTimestamp: string | undefined,
): SubagentActivitySnapshot | undefined {
  if (!Array.isArray(entries)) {
    return undefined;
  }

  for (const entry of entries) {
    const normalized = subagentActivityItem(entry);
    if (!normalized) {
      continue;
    }
    const { item, turnId } = normalized;
    const timestamp = normalized.timestamp ?? fallbackTimestamp;
    const type = firstText(item, ["type"], 80);
    const status = subagentToolStatus(item);

    if (type === "agentMessage") {
      const summary = firstText(item, ["text", "message", "content"], MAX_SUBAGENT_DETAIL_LENGTH);
      if (summary) {
        return {
          activityType: "message",
          activitySummary: summary,
          ...(turnId ? { turnId } : {}),
          ...(timestamp ? { lastActivityAt: timestamp } : {}),
        };
      }
      continue;
    }

    if (type === "commandExecution") {
      const command = firstText(item, ["command"], MAX_SUBAGENT_DETAIL_LENGTH);
      const waitingApproval = Boolean(status?.includes("approval"));
      return {
        activityType: waitingApproval ? "approval" : "command",
        activitySummary: truncateText(
          waitingApproval
            ? `等待命令授权${command ? `：${command}` : ""}`
            : command
              ? `执行命令：${command}`
              : "正在执行命令",
          MAX_SUBAGENT_DETAIL_LENGTH,
        ),
        ...(turnId ? { turnId } : {}),
        ...(timestamp ? { lastActivityAt: timestamp } : {}),
      };
    }

    if (type === "fileChange") {
      const changes = Array.isArray(item.changes) ? item.changes.filter(isRecord) : [];
      const paths = changes
        .map((change) => firstText(change, ["path"], 160))
        .filter((filePath): filePath is string => Boolean(filePath))
        .slice(0, 3);
      const suffix = changes.length > paths.length ? ` 等 ${changes.length} 个文件` : "";
      return {
        activityType: "fileChange",
        activitySummary: truncateText(
          paths.length > 0
            ? `修改文件：${paths.join("、")}${suffix}`
            : changes.length > 0
              ? `修改 ${changes.length} 个文件`
              : "正在修改文件",
          MAX_SUBAGENT_DETAIL_LENGTH,
        ),
        ...(turnId ? { turnId } : {}),
        ...(timestamp ? { lastActivityAt: timestamp } : {}),
      };
    }

    if (type === "mcpToolCall" || type === "dynamicToolCall") {
      const toolName = firstText(
        item,
        ["tool", "toolName", "name", "server", "method"],
        MAX_SUBAGENT_DETAIL_LENGTH,
      );
      const waitingApproval = Boolean(status?.includes("approval"));
      return {
        activityType: waitingApproval ? "approval" : "tool",
        activitySummary: truncateText(
          waitingApproval
            ? `等待工具授权${toolName ? `：${toolName}` : ""}`
            : toolName
              ? `调用工具：${toolName}`
              : "正在调用工具",
          MAX_SUBAGENT_DETAIL_LENGTH,
        ),
        ...(turnId ? { turnId } : {}),
        ...(timestamp ? { lastActivityAt: timestamp } : {}),
      };
    }
  }

  return undefined;
}

function collabAgentState(states: unknown, agentId: string): unknown {
  if (!isRecord(states)) {
    return undefined;
  }
  return states[agentId];
}

export function collabAgentIds(item: Record<string, unknown>): string[] {
  const receiverThreadIds = Array.isArray(item.receiverThreadIds)
    ? item.receiverThreadIds
        .map((value) => normalizeOptionalText(value, 160))
        .filter((value): value is string => Boolean(value))
    : [];
  if (receiverThreadIds.length > 0) {
    return [...new Set(receiverThreadIds)];
  }

  if (isRecord(item.agentsStates)) {
    const stateIds = Object.keys(item.agentsStates)
      .map((value) => normalizeOptionalText(value, 160))
      .filter((value): value is string => Boolean(value));
    if (stateIds.length > 0) {
      return [...new Set(stateIds)];
    }
  }

  // collabAgentToolCall.id 是工具调用 ID，不能当成子线程 ID。
  const fallbackId = firstText(item, ["agentId"], 160);
  return fallbackId ? [fallbackId] : [];
}

function collabAgentName(prompt: string | undefined, id: string): string {
  const firstLine = prompt
    ?.split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return firstLine
    ? truncateText(firstLine, MAX_SUBAGENT_NAME_LENGTH)
    : `Agent ${id.slice(0, 6)}`;
}

function subAgentActivityTask(agentPath: string | undefined): string | undefined {
  return agentPath
    ?.split(/[\\/]/)
    .map((segment) => segment.trim())
    .filter(Boolean)
    .at(-1)
    ?.slice(0, MAX_SUBAGENT_NAME_LENGTH);
}

function normalizeSubAgentActivityPayload(
  sessionId: string,
  params: Record<string, unknown>,
  fallbackThreadId: string,
  previous: SessionSubagentsUpdatedPayload | undefined,
): SessionSubagentsUpdatedPayload | undefined {
  const item = isRecord(params.item) ? params.item : undefined;
  if (item?.type !== "subAgentActivity") {
    return undefined;
  }

  const agentId = firstText(item, ["agentThreadId"], 160);
  const agentPath = firstText(item, ["agentPath"], 400);
  const kind = firstText(item, ["kind"], 40)?.toLowerCase();
  if (!agentId || !kind || !["started", "interacted", "interrupted"].includes(kind)) {
    return undefined;
  }

  const existing = previous?.agents.find((agent) => agent.id === agentId);
  const task = subAgentActivityTask(agentPath);
  const updatedAt = nowIso();
  const turnId = extractTurnId(params);
  const interrupted = kind === "interrupted";
  return {
    sessionId,
    threadId: firstText(params, ["threadId"], 160) ?? fallbackThreadId,
    ...(turnId ? { turnId } : {}),
    parentWaiting: false,
    agents: [{
      id: agentId,
      name: existing?.name ?? task ?? `Agent ${agentId.slice(0, 6)}`,
      // interrupted 的 Agent 仍可通过 followup_task 继续，不能提前锁死为失败终态。
      status: interrupted ? "interrupted" : "running",
      ...(!interrupted && existing
        && (isTerminalSubagentStatus(existing.status) || existing.status === "interrupted")
        ? { awaitingTurnStart: true } : {}),
      ...(existing?.task || task ? { task: existing?.task ?? task } : {}),
      threadId: agentId,
      // 只有启动项证明父派发位置；后续互动可能发生在另一轮。
      ...(kind === "started" && turnId ? {
        parentTurnId: turnId, originToolCallId: firstText(item, ["id"], 200),
      } : {}),
      activityType: interrupted ? "interrupted" : "starting",
      activitySummary: interrupted ? "子 Agent 已中断" : "子 Agent 正在处理任务",
      lastActivityAt: updatedAt,
      updatedAt,
    }],
  };
}

function normalizeCollabAgentToolCallPayload(
  sessionId: string,
  params: Record<string, unknown>,
  fallbackThreadId: string,
  previous: SessionSubagentsUpdatedPayload | undefined,
): SessionSubagentsUpdatedPayload | undefined {
  const item = isRecord(params.item) ? params.item : undefined;
  if (item?.type !== "collabAgentToolCall") {
    return undefined;
  }

  const tool = firstText(item, ["tool"], 80)?.toLowerCase();
  const ids = collabAgentIds(item);
  if (!tool || ids.length === 0) {
    return undefined;
  }

  const previousById = new Map(
    (previous?.agents ?? []).map((agent) => [agent.id, agent]),
  );
  const updatedAt = nowIso();
  const prompt = firstText(item, ["prompt"], MAX_SUBAGENT_DETAIL_LENGTH);
  const agents: SessionSubagent[] = [];

  for (const id of ids) {
    const existing = previousById.get(id);
    const rawState = collabAgentState(item.agentsStates, id);
    if (tool === "spawnagent") {
      const stateStatus = rawState === undefined
        ? "running"
        : normalizeSubagentStatus(rawState);
      agents.push({
        id,
        name: existing?.name ?? collabAgentName(prompt, id),
        status: isTerminalSubagentStatus(stateStatus) ? stateStatus : "running",
        ...(prompt ? { summary: prompt } : {}),
        threadId: id,
        parentTurnId: extractTurnId(params),
        originToolCallId: firstText(item, ["id"], 200),
        activityType: "starting",
        activitySummary: "子 Agent 正在启动",
        lastActivityAt: updatedAt,
        updatedAt,
      });
      continue;
    }

    // wait/close 只更新已经由 spawn 识别的 Agent，避免制造无法关联的占位项。
    if (!existing) {
      continue;
    }

    if (tool === "closeagent") {
      const stateStatus = normalizeSubagentStatus(rawState ?? item.status);
      agents.push({
        ...existing,
        status: stateStatus === "failed" ? "failed" : "completed",
        activityType: stateStatus === "failed" ? "failed" : "completed",
        activitySummary: stateStatus === "failed" ? "子 Agent 执行失败" : "子 Agent 已完成",
        lastActivityAt: updatedAt,
        updatedAt,
      });
      continue;
    }

    if (tool === "wait" && rawState !== undefined) {
      agents.push({
        ...existing,
        status: normalizeSubagentStatus(rawState),
        activityType: "waiting",
        activitySummary: "正在等待子 Agent",
        updatedAt,
      });
    }
  }

  if (agents.length === 0) {
    return undefined;
  }

  const threadId =
    firstText(item, ["senderThreadId"], 160) ??
    firstText(params, ["parentThreadId", "rootThreadId", "mainThreadId"], 160) ??
    fallbackThreadId;
  const turnId = extractTurnId(params);
  return {
    sessionId,
    threadId,
    ...(turnId ? { turnId } : {}),
    parentWaiting: tool === "wait",
    agents,
  };
}

function getSubagentRecordCandidates(
  method: string,
  params: Record<string, unknown>,
): Record<string, unknown>[] {
  const candidates: Record<string, unknown>[] = [];
  const arrayKeys = ["agents", "subagents", "agentThreads", "subagentThreads"];
  for (const key of arrayKeys) {
    const value = params[key];
    if (Array.isArray(value)) {
      candidates.push(...value.filter(isRecord));
    }
  }

  const objectKeys = ["agent", "subagent", "agentThread", "subagentThread"];
  for (const key of objectKeys) {
    const value = params[key];
    if (isRecord(value)) {
      candidates.push(value);
    }
  }

  const normalizedMethod = method.toLowerCase();
  const isDirectAgentMethod =
    normalizedMethod.startsWith("agent/") ||
    normalizedMethod.startsWith("agents/") ||
    normalizedMethod.includes("subagent");
  const isAgentMessageEvent = normalizedMethod.includes("agentmessage");
  if (candidates.length === 0 && isDirectAgentMethod && !isAgentMessageEvent) {
    candidates.push(params);
  }

  return candidates;
}

function normalizeSubagentRecord(
  record: Record<string, unknown>,
  fallbackUpdatedAt: string,
): SessionSubagent | undefined {
  const threadId = firstText(record, [
    "agentThreadId",
    "subagentThreadId",
    "childThreadId",
    "threadId",
  ]);
  const rawId = firstText(record, [
    "id",
    "agentId",
    "subagentId",
    "jobId",
    "taskId",
    "name",
    "nickname",
    "role",
  ]);
  const id = rawId ?? threadId;
  if (!id) {
    return undefined;
  }

  const role = firstText(record, ["role", "agentRole", "type"], 80);
  const name =
    firstText(record, ["name", "nickname", "displayName", "title", "label"], 80) ??
    role ??
    `子智能体 ${id.slice(0, 6)}`;
  const updatedAt =
    firstText(record, ["updatedAt", "timestamp", "completedAt"], 80) ??
    fallbackUpdatedAt;
  const activityType = normalizeSubagentActivityType(record.activityType);
  const activitySummary = firstText(
    record,
    ["activitySummary"],
    MAX_SUBAGENT_DETAIL_LENGTH,
  );
  const lastActivityAt = normalizeTimestamp(record.lastActivityAt);

  return {
    id,
    name,
    status: normalizeSubagentStatus(
      record.status ?? record.state ?? record.phase,
    ),
    ...(role ? { role } : {}),
    ...(firstText(record, ["task", "taskName", "currentTask"], 80) ? {
      task: firstText(record, ["task", "taskName", "currentTask"], 80),
    } : {}),
    ...(firstText(record, ["summary", "message", "currentTask", "description", "prompt"]) ? {
      summary: firstText(record, [
        "summary",
        "message",
        "currentTask",
        "description",
        "prompt",
      ]),
    } : {}),
    ...(firstText(record, ["result", "final", "conclusion", "output"]) ? {
      result: firstText(record, ["result", "final", "conclusion", "output"]),
    } : {}),
    ...(normalizeOptionalText(record.error) ? {
      error: normalizeOptionalText(record.error),
    } : {}),
    ...(threadId ? { threadId } : {}),
    ...(firstText(record, ["turnId"], 160) ? {
      turnId: firstText(record, ["turnId"], 160),
    } : {}),
    ...(firstText(record, ["parentTurnId"], 160) ? {
      parentTurnId: firstText(record, ["parentTurnId"], 160),
    } : {}),
    ...(firstText(record, ["originToolCallId"], 200) ? {
      originToolCallId: firstText(record, ["originToolCallId"], 200),
    } : {}),
    ...(activityType ? { activityType } : {}),
    ...(activitySummary ? { activitySummary } : {}),
    ...(lastActivityAt ? { lastActivityAt } : {}),
    updatedAt,
  };
}

export function normalizeSessionSubagentsUpdatedPayload(
  sessionId: string,
  method: string,
  params: Record<string, unknown>,
  fallbackThreadId: string,
  previous?: SessionSubagentsUpdatedPayload,
): SessionSubagentsUpdatedPayload | undefined {
  const activityPayload = normalizeSubAgentActivityPayload(
    sessionId,
    params,
    fallbackThreadId,
    previous,
  );
  if (activityPayload) {
    return activityPayload;
  }

  const collabPayload = normalizeCollabAgentToolCallPayload(
    sessionId,
    params,
    fallbackThreadId,
    previous,
  );
  if (collabPayload) {
    return collabPayload;
  }

  const updatedAt = nowIso();
  const agents = getSubagentRecordCandidates(method, params)
    .map((record) => normalizeSubagentRecord(record, updatedAt))
    .filter((agent): agent is SessionSubagent => Boolean(agent));

  if (agents.length === 0) {
    return undefined;
  }

  const threadId =
    firstText(params, ["parentThreadId", "rootThreadId", "mainThreadId"]) ??
    fallbackThreadId;
  const turnId = extractTurnId(params);

  return {
    sessionId,
    threadId,
    ...(turnId ? { turnId } : {}),
    agents,
  };
}
