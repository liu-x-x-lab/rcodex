import { claudeCompletedTool } from "./claude-code-session-projection.js";
import { piCompletedTool } from "./pi-agent-session-projection.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession, SessionStatus } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";

const MAX_RECENT_ACTIVITIES = 20;
const MAX_VERIFICATION_ITEMS = 12;
const MAX_ARTIFACTS = 20;

export type SessionCockpitActivityType =
  | "command"
  | "change"
  | "approval"
  | "input"
  | "plan"
  | "subagent"
  | "status"
  | "artifact"
  | "warning";

export interface SessionCockpitActivity {
  id: string;
  type: SessionCockpitActivityType;
  label: string;
  detail: string;
  timestamp: string;
  tone: "neutral" | "success" | "attention" | "danger";
}

export interface SessionCockpitPlanStep {
  label: string;
  status: "pending" | "running" | "completed";
}

export interface SessionVerificationItem {
  id: string;
  type: "test" | "build" | "git" | "health" | "release";
  label: string;
  status: "passed" | "failed";
  detail?: string;
  exitCode?: number;
  timestamp: string;
}

export interface SessionArtifactSummary {
  id: string;
  label: string;
  kind: "image" | "file" | "link";
  path?: string;
  url?: string;
  timestamp: string;
}

export interface SessionCockpitSnapshot {
  version: 1;
  sessionId: string;
  completeness: "complete" | "bounded-recovery" | "partial";
  sessionType: "development" | "assistant";
  status: SessionStatus;
  counts: {
    turns: number;
    tools: number;
    subagents: number;
    activeSubagents: number;
    peakParallelSubagents: number;
    pendingApprovals: number;
    pendingInputs: number;
    warnings: number;
    failures: number;
  };
  plan: SessionCockpitPlanStep[];
  recentActivities: SessionCockpitActivity[];
  verification: SessionVerificationItem[];
  artifacts: SessionArtifactSummary[];
  startedAt: string;
  finishedAt?: string;
  updatedAt: string;
}

interface SessionCockpitRuntimeState {
  snapshot: SessionCockpitSnapshot;
  seenToolKeys: Set<string>;
  agentIds: Set<string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function compactText(value: unknown, maxLength = 160): string {
  const normalized = typeof value === "string"
    ? value.replace(/\s+/g, " ").trim()
    : "";
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 3)}...`;
}

function createSnapshot(session: RemoteSession): SessionCockpitSnapshot {
  return {
    version: 1,
    sessionId: session.id,
    completeness: "complete",
    sessionType: session.sessionType === "assistant" ? "assistant" : "development",
    status: session.status,
    counts: {
      turns: 0,
      tools: 0,
      subagents: 0,
      activeSubagents: 0,
      peakParallelSubagents: 0,
      pendingApprovals: 0,
      pendingInputs: 0,
      warnings: 0,
      failures: 0,
    },
    plan: [],
    recentActivities: [],
    verification: [],
    artifacts: [],
    startedAt: session.startedAt ?? session.createdAt,
    finishedAt: session.finishedAt,
    updatedAt: session.lastUpdatedAt,
  };
}

function activityId(message: ServerMessage, suffix: string): string {
  return `${message.type}:${message.timestamp}:${suffix}`;
}

function commandVerificationType(command: string): SessionVerificationItem["type"] | undefined {
  if (/\b(npm|pnpm|yarn)\s+(run\s+)?test\b|\bnode\s+--(?:import\s+\S+\s+)?test\b|\b(pytest|vitest|jest|flutter\s+test|cargo\s+test|go\s+test)\b/i.test(command)) {
    return "test";
  }
  if (/\b(npm|pnpm|yarn)\s+(run\s+)?build\b|\bflutter\s+build\b|\b(tsc|xcodebuild|gradle|cargo\s+build|go\s+build)\b/i.test(command)) {
    return "build";
  }
  if (/\bgit\s+(commit|push|pull|status|diff|log)\b/i.test(command)) {
    return "git";
  }
  if (/\b(healthz|readyz|curl\s+[^\n]*(health|ready))\b/i.test(command)) {
    return "health";
  }
  if (/^(npm\s+publish\b|[^\n]*(?:package_gateway_npm|release_android_app|release_ios_app)\b)/i.test(command.trim())) {
    return "release";
  }
  return undefined;
}

function verificationLabel(type: SessionVerificationItem["type"]): string {
  switch (type) {
    case "test": return "测试";
    case "build": return "构建";
    case "git": return "Git 操作";
    case "health": return "健康检查";
    case "release": return "发布操作";
  }
}

function isToolItem(type: string): boolean {
  return ![
    "",
    "agentMessage",
    "reasoning",
    "contextCompaction",
  ].includes(type);
}

export class SessionCockpitStore {
  private readonly sessions = new Map<string, SessionCockpitRuntimeState>();

  record(session: RemoteSession, entry: SessionTimelineEntry): boolean {
    const state = this.ensure(session);
    const message = entry.message;
    let changed = this.applyMessage(state, message);
    const observedStatus = message.type === "session-status" || message.type === "session-finished"
      ? message.payload.status
      : session.status;
    const sessionType = session.sessionType === "assistant" ? "assistant" : "development";
    const startedAt = session.startedAt ?? state.snapshot.startedAt ?? session.createdAt;
    const finishedAt = session.finishedAt ?? state.snapshot.finishedAt;
    if (
      state.snapshot.status !== observedStatus
      || state.snapshot.sessionType !== sessionType
      || state.snapshot.startedAt !== startedAt
      || state.snapshot.finishedAt !== finishedAt
    ) {
      changed = true;
    }
    state.snapshot.status = observedStatus;
    state.snapshot.sessionType = sessionType;
    state.snapshot.startedAt = startedAt;
    state.snapshot.finishedAt = finishedAt;
    if (changed) {
      state.snapshot.updatedAt = message.timestamp || session.lastUpdatedAt;
    }
    return changed;
  }

  syncSession(session: RemoteSession): SessionCockpitSnapshot {
    const state = this.ensure(session);
    state.snapshot.status = session.status;
    state.snapshot.sessionType = session.sessionType === "assistant" ? "assistant" : "development";
    state.snapshot.startedAt = session.startedAt ?? session.createdAt;
    state.snapshot.finishedAt = session.finishedAt;
    state.snapshot.updatedAt = session.lastUpdatedAt;
    return state.snapshot;
  }

  get(sessionId: string): SessionCockpitSnapshot | undefined {
    return this.sessions.get(sessionId)?.snapshot;
  }

  seed(snapshot: SessionCockpitSnapshot): void {
    this.sessions.set(snapshot.sessionId, {
      snapshot: structuredClone(snapshot),
      seenToolKeys: new Set(),
      agentIds: new Set(),
    });
  }

  snapshot(sessionId: string): SessionCockpitSnapshot | undefined {
    const snapshot = this.get(sessionId);
    return snapshot ? structuredClone(snapshot) : undefined;
  }

  has(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  delete(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  private ensure(session: RemoteSession): SessionCockpitRuntimeState {
    const existing = this.sessions.get(session.id);
    if (existing) {
      return existing;
    }
    const created: SessionCockpitRuntimeState = {
      snapshot: createSnapshot(session),
      seenToolKeys: new Set(),
      agentIds: new Set(),
    };
    this.sessions.set(session.id, created);
    return created;
  }

  private addActivity(
    state: SessionCockpitRuntimeState,
    activity: SessionCockpitActivity,
  ): void {
    if (state.snapshot.recentActivities.some((item) => item.id === activity.id)) {
      return;
    }
    state.snapshot.recentActivities.push(activity);
    state.snapshot.recentActivities = state.snapshot.recentActivities.slice(-MAX_RECENT_ACTIVITIES);
  }

  private addVerification(
    state: SessionCockpitRuntimeState,
    item: SessionVerificationItem,
  ): void {
    const existing = state.snapshot.verification.findIndex((entry) => entry.id === item.id);
    if (existing >= 0) {
      state.snapshot.verification[existing] = item;
    } else {
      state.snapshot.verification.push(item);
      state.snapshot.verification = state.snapshot.verification.slice(-MAX_VERIFICATION_ITEMS);
    }
  }

  private applyMessage(state: SessionCockpitRuntimeState, message: ServerMessage): boolean {
    if (message.type === "session-user-input") {
      state.snapshot.counts.turns += 1;
      return true;
    }

    if (message.type === "approval-requested") {
      state.snapshot.counts.pendingApprovals += 1;
      this.addActivity(state, {
        id: activityId(message, message.payload.approval.id),
        type: "approval",
        label: "等待授权",
        detail: compactText(message.payload.approval.summary || message.payload.approval.command || "需要确认操作"),
        timestamp: message.timestamp,
        tone: "attention",
      });
      return true;
    }

    if (message.type === "approval-resolved") {
      state.snapshot.counts.pendingApprovals = Math.max(0, state.snapshot.counts.pendingApprovals - 1);
      return true;
    }

    if (message.type === "input-requested") {
      state.snapshot.counts.pendingInputs += 1;
      this.addActivity(state, {
        id: activityId(message, message.payload.request.id),
        type: "input",
        label: "等待补充信息",
        detail: compactText(message.payload.request.summary || "需要用户输入"),
        timestamp: message.timestamp,
        tone: "attention",
      });
      return true;
    }

    if (message.type === "input-resolved") {
      state.snapshot.counts.pendingInputs = Math.max(0, state.snapshot.counts.pendingInputs - 1);
      return true;
    }

    if (message.type === "session-plan-updated") {
      state.snapshot.plan = message.payload.steps.map((step) => ({
        label: compactText(step.step, 120),
        status: step.status === "inProgress" ? "running" : step.status,
      }));
      this.addActivity(state, {
        id: activityId(message, message.payload.turnId),
        type: "plan",
        label: "任务计划已更新",
        detail: `${message.payload.steps.filter((step) => step.status === "completed").length}/${message.payload.steps.length} 已完成`,
        timestamp: message.timestamp,
        tone: "neutral",
      });
      return true;
    }

    if (message.type === "session-subagents-updated") {
      for (const agent of message.payload.agents) {
        state.agentIds.add(agent.id);
      }
      const active = message.payload.agents.filter((agent) =>
        ["pending", "running", "waitingApproval"].includes(agent.status),
      ).length;
      state.snapshot.counts.subagents = Math.max(state.snapshot.counts.subagents, state.agentIds.size);
      state.snapshot.counts.activeSubagents = active;
      state.snapshot.counts.peakParallelSubagents = Math.max(
        state.snapshot.counts.peakParallelSubagents,
        active,
      );
      const failed = message.payload.agents.filter((agent) => agent.status === "failed").length;
      state.snapshot.counts.failures = Math.max(state.snapshot.counts.failures, failed);
      return true;
    }

    if (message.type === "session-generated-image") {
      const artifact: SessionArtifactSummary = {
        id: message.payload.imageId,
        label: pathLabel(message.payload.relativePath, "生成图片"),
        kind: "image",
        path: message.payload.relativePath,
        timestamp: message.timestamp,
      };
      if (!state.snapshot.artifacts.some((item) => item.id === artifact.id)) {
        state.snapshot.artifacts.push(artifact);
        state.snapshot.artifacts = state.snapshot.artifacts.slice(-MAX_ARTIFACTS);
      }
      this.addActivity(state, {
        id: activityId(message, message.payload.imageId),
        type: "artifact",
        label: "生成图片",
        detail: artifact.label,
        timestamp: message.timestamp,
        tone: "success",
      });
      return true;
    }

    if (message.type === "session-status" || message.type === "session-finished") {
      const status = message.payload.status;
      state.snapshot.status = status;
      if (message.type === "session-finished") {
        state.snapshot.finishedAt = message.payload.session.finishedAt ?? message.timestamp;
      }
      if (status === "failed") {
        state.snapshot.counts.failures += 1;
      }
      this.addActivity(state, {
        id: activityId(message, status),
        type: "status",
        label: statusLabel(status),
        detail: status === "failed" ? "会话执行失败" : "会话状态已更新",
        timestamp: message.timestamp,
        tone: status === "failed" ? "danger" : status === "completed" ? "success" : "neutral",
      });
      return true;
    }

    if (message.type === "error") {
      state.snapshot.counts.failures += 1;
      this.addActivity(state, {
        id: activityId(message, message.payload.code),
        type: "warning",
        label: "执行错误",
        detail: compactText(message.payload.message),
        timestamp: message.timestamp,
        tone: "danger",
      });
      return true;
    }

    if (message.type !== "session-output") {
      return false;
    }
    const payload = message.payload;
    if (payload.eventType === "turn/diff/updated") {
      this.addActivity(state, {
        id: activityId(message, "diff"),
        type: "change",
        label: "代码改动",
        detail: "文件差异已更新",
        timestamp: message.timestamp,
        tone: "neutral",
      });
      return true;
    }
    const piItem = claudeCompletedTool(message) ?? piCompletedTool(message);
    if (!piItem && payload.eventType !== 'item/completed') return false;
    const item = piItem ?? (isRecord(payload.jsonPayload?.item) ? payload.jsonPayload.item : undefined);
    if (!item) {
      return false;
    }
    const itemType = typeof item.type === "string" ? item.type : "";
    const itemKey = typeof item.id === "string"
      ? item.id
      : `${message.timestamp}:${itemType}:${compactText(item.command, 60)}`;
    if (piItem && state.seenToolKeys.has(itemKey)) return false;
    if (isToolItem(itemType) && !state.seenToolKeys.has(itemKey)) {
      state.seenToolKeys.add(itemKey);
      state.snapshot.counts.tools += 1;
    }
    if (itemType === "fileChange") {
      this.addActivity(state, {
        id: activityId(message, itemKey),
        type: "change",
        label: "文件改动",
        detail: Array.isArray(item.changes) ? `更新 ${item.changes.length} 个文件` : "文件已更新",
        timestamp: message.timestamp,
        tone: "neutral",
      });
      return true;
    }
    if (itemType !== 'commandExecution') {
      if (!piItem) return false;
      const failed = item.status === 'failed';
      if (failed) state.snapshot.counts.failures++;
      this.addActivity(state, { id: activityId(message, itemKey), type: 'command',
        label: failed ? '工具执行失败' : item.status === 'cancelled' ? '工具已取消' : '工具已完成',
        detail: compactText(item.path || item.toolName), timestamp: message.timestamp,
        tone: failed ? 'danger' : 'neutral' });
      return true;
    }
    const command = compactText(item.command, 160);
    const exitCode = typeof item.exitCode === "number" && Number.isFinite(item.exitCode) ? item.exitCode : undefined;
    const passed = exitCode === 0 && item.status !== "failed" && item.status !== "cancelled";
    if ((exitCode !== undefined && !passed && item.status !== "cancelled") || item.status === "failed") {
      state.snapshot.counts.failures += 1;
    }
    this.addActivity(state, {
      id: activityId(message, itemKey),
      type: "command",
      label: passed ? "命令已完成" : item.status === "cancelled" ? "命令已取消" : exitCode === undefined && item.status !== "failed" ? "命令已结束" : "命令执行失败",
      detail: command || "命令执行",
      timestamp: message.timestamp,
      tone: passed ? "success" : item.status === "failed" ? "danger" : exitCode === undefined || item.status === "cancelled" ? "neutral" : "danger",
    });
    const verificationType = commandVerificationType(command);
    if (verificationType && exitCode !== undefined && item.status !== "cancelled") {
      this.addVerification(state, {
        id: itemKey,
        type: verificationType,
        label: verificationLabel(verificationType),
        status: passed ? "passed" : "failed",
        // 驾驶舱只保留短摘要和退出码，避免把完整命令输出复制进轻量快照。
        detail: compactText(command, 160),
        exitCode,
        timestamp: message.timestamp,
      });
    }
    return true;
  }
}

function pathLabel(value: string | undefined, fallback: string): string {
  const normalized = value?.replace(/\\/g, "/").split("/").filter(Boolean).at(-1);
  return normalized || fallback;
}

function statusLabel(status: SessionStatus): string {
  switch (status) {
    case "idle": return "待发送";
    case "starting": return "会话正在启动";
    case "running": return "会话执行中";
    case "waiting-approval": return "等待授权";
    case "completed": return "会话已完成";
    case "failed": return "会话失败";
    case "cancelled": return "会话已取消";
  }
}
