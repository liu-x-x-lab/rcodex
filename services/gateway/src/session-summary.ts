import { claudeCompletedTool } from "./claude-code-session-projection.js";
import { piCompletedTool } from "./pi-agent-session-projection.js";
import type { ApprovalRequest } from "./approval.js";
import type { InputRequest } from "./input-request.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession, SessionStatus } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import { buildSessionChanges } from "./session-changes.js";

export interface SessionProgressItem {
  type: "message" | "command" | "change" | "approval" | "input" | "status";
  label: string;
  detail: string;
  timestamp: string;
}

export interface SessionSummary {
  sessionId: string;
  status: SessionStatus;
  statusLabel: string;
  nextAction: string;
  progressItems: SessionProgressItem[];
  changedFilesCount: number;
  insertions: number;
  deletions: number;
  hasLargeDiff: boolean;
  latestCommand?: string;
  latestTest?: string;
  pendingApprovalCount: number;
  pendingInputCount: number;
  updatedAt: string;
}

export interface BuildSessionSummaryInput {
  session: RemoteSession;
  approvals: ApprovalRequest[];
  inputRequests: InputRequest[];
  events: SessionTimelineEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function compactText(value: string, maxLength = 120): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 3)}...`;
}

function statusLabel(status: SessionStatus): string {
  switch (status) {
    case "idle": return "待发送";
    case "starting":
      return "启动中";
    case "running":
      return "执行中";
    case "waiting-approval":
      return "待授权";
    case "completed":
      return "已完成";
    case "failed":
      return "失败";
    case "cancelled":
      return "已取消";
  }
}

function getOutputPayload(message: ServerMessage): Record<string, unknown> | undefined {
  if (message.type !== "session-output") {
    return undefined;
  }
  return message.payload as unknown as Record<string, unknown>;
}

function getJsonPayload(message: ServerMessage): Record<string, unknown> {
  const payload = getOutputPayload(message);
  const jsonPayload = payload?.jsonPayload;
  return isRecord(jsonPayload) ? jsonPayload : {};
}

function commandFromMessage(message: ServerMessage): string | undefined {
  const payload = getOutputPayload(message);
  const piItem = claudeCompletedTool(message) ?? piCompletedTool(message);
  if (!payload || (!piItem && payload.eventType !== "item/completed")) return undefined;
  const item = piItem ?? getJsonPayload(message).item;
  if (!isRecord(item) || item.type !== "commandExecution") {
    return undefined;
  }
  return typeof item.command === "string" && item.command.trim().length > 0
    ? compactText(item.command, 160)
    : undefined;
}

function progressFromMessage(message: ServerMessage): SessionProgressItem | undefined {
  if (message.type === "approval-requested") {
    return {
      type: "approval",
      label: "授权申请",
      detail: compactText(message.payload.approval.summary || "等待处理授权"),
      timestamp: message.timestamp,
    };
  }

  if (message.type === "input-requested") {
    return {
      type: "input",
      label: "选择题请求",
      detail: compactText(message.payload.request.summary || "等待补充输入"),
      timestamp: message.timestamp,
    };
  }

  const payload = getOutputPayload(message);
  if (!payload) {
    return undefined;
  }
  const eventType = payload.eventType?.toString() ?? "";
  const jsonPayload = getJsonPayload(message);
  if (eventType === "turn/diff/updated") {
    return {
      type: "change",
      label: "代码变更",
      detail: "本轮生成了文件改动，可到文件 > 改动查看",
      timestamp: message.timestamp,
    };
  }

  const item = claudeCompletedTool(message) ?? piCompletedTool(message) ?? (eventType === 'item/completed' ? jsonPayload.item : undefined);
  if (!isRecord(item)) return undefined;
  if (item.type === "agentMessage" && typeof item.text === "string") {
    return {
      type: "message",
      label: "助手回复",
      detail: compactText(item.text),
      timestamp: message.timestamp,
    };
  }

  if (item.type === "commandExecution") {
    const command = typeof item.command === "string" ? item.command : "";
    const exitCode = item.exitCode === undefined ? "" : `，退出码 ${item.exitCode}`;
    return {
      type: "command",
      label: "命令执行",
      detail: compactText(`${command}${exitCode}`),
      timestamp: message.timestamp,
    };
  }

  if (item.type === "fileChange") {
    const count = Array.isArray(item.changes) ? item.changes.length : 0;
    return {
      type: "change",
      label: "文件变更",
      detail: count > 0 ? `更新 ${count} 个文件` : "更新了文件",
      timestamp: message.timestamp,
    };
  }

  return undefined;
}

function nextAction(input: BuildSessionSummaryInput): string {
  const pendingApprovals = input.approvals.filter((item) => item.status === "pending").length;
  // 待答计数仍包含异步问题，只有原生明确阻塞的请求才提示先回答。
  const blockingInputs = input.inputRequests.filter((item) => item.status === "pending"
    && (item.isBlocking ?? item.transport !== "async-message")).length;
  if (pendingApprovals > 0) {
    return `先处理 ${pendingApprovals} 个授权请求`;
  }
  if (blockingInputs > 0) {
    return `先回答 ${blockingInputs} 个选择项`;
  }
  if (input.session.status === "running" || input.session.status === "starting") {
    return input.session.activeTurnId ? "等待当前轮完成，必要时可插话调整" : "等待活动轮同步";
  }
  if (input.session.status === "completed") {
    return input.session.canResume ? "可继续追问或审阅改动" : "任务已完成，可回看历史";
  }
  if (input.session.status === "failed") {
    return "先查看诊断事件，再决定是否继续追问";
  }
  if (input.session.status === "cancelled") {
    return "本轮已取消，可继续追问重启任务";
  }
  return "查看最新进展";
}

export function buildSessionSummary(input: BuildSessionSummaryInput): SessionSummary {
  const changes = buildSessionChanges(input.events);
  const seen = new Set<string>();
  const events = input.events.filter(entry => {
    const tool = claudeCompletedTool(entry.message) ?? piCompletedTool(entry.message);
    if (!tool) return true;
    if (seen.has(tool.id)) return false;
    seen.add(tool.id); return true;
  });
  const progressItems = events
    .map((entry) => progressFromMessage(entry.message))
    .filter((item): item is SessionProgressItem => Boolean(item))
    .slice(-5)
    .reverse();
  const commands = events.map((entry) => commandFromMessage(entry.message)).filter((item): item is string => Boolean(item));
  const latestCommand = commands.at(-1);
  const latestTest = [...commands].reverse().find((command) => /\b(test|pytest|vitest|jest|flutter test|npm test)\b/i.test(command));

  return {
    sessionId: input.session.id,
    status: input.session.status,
    statusLabel: statusLabel(input.session.status),
    nextAction: nextAction(input),
    progressItems,
    changedFilesCount: changes.changedFilesCount,
    insertions: changes.insertions,
    deletions: changes.deletions,
    hasLargeDiff: changes.hasLargeDiff,
    latestCommand,
    latestTest,
    pendingApprovalCount: input.approvals.filter((item) => item.status === "pending").length,
    pendingInputCount: input.inputRequests.filter((item) => item.status === "pending").length,
    updatedAt: changes.updatedAt ?? input.session.lastUpdatedAt,
  };
}
