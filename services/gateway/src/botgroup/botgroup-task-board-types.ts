import type { TaskBotAvatarConfig } from "../taskbot-types.js";
import type { BotGroupRole } from "./botgroup-types.js";

export const BOARD_MAX_TASKS_PER_GROUP = 300;
export const BOARD_RETENTION_DAYS = 30;
export const BOARD_COLD_BACKFILL_DAYS = 7;
export const BOARD_COLD_BACKFILL_MAX_MESSAGES = 400;
export const BOARD_DONE_FOLLOWUP_MS = 15 * 60_000;
export const BOARD_AUTO_MERGE_WINDOW_MS = 30 * 60_000;
export const BOARD_UNCLAIMED_TIMEOUT_MS = 120_000;
export const BOARD_MAX_STEPS_PER_TASK = 24;
export const BOARD_MAX_MERGE_SECONDARIES = 3;
export const BOARD_SYNC_DEBOUNCE_MS = 150;
export const BOARD_DEFAULT_LIMIT_PER_COLUMN = 20;
export const BOARD_MAX_LIMIT_PER_COLUMN = 100;
export const BOARD_PROJECTOR_VERSION = 4;

export type BoardTaskColumnStatus = "attention" | "running" | "done" | "ignored";
export type BoardTaskAttentionReason = "waiting_user" | "unclaimed" | "error_interrupted";
export type BoardStepState = "queued" | "running" | "done" | "waiting" | "error" | "unclaimed";

export interface BoardTaskStep {
  id: string;
  col: number;
  botId?: string;
  name: string;
  roleLabel: string;
  avatar?: TaskBotAvatarConfig;
  state: BoardStepState;
  seq?: number;
  /** 该步骤真实执行/落盘时间（ISO 8601） */
  at?: string;
  durationMs?: number;
  startedAt?: string;
  summary: string;
  artifact?: string;
}

export interface BoardTaskEdge {
  from: string;
  to: string;
  tone: "done" | "running" | "waiting" | "error" | "pending";
}

export interface BotGroupTaskCallbackState {
  status: "pending" | "delivered" | "failed";
  mode?: "auto" | "manual";
  lastFinalSeq?: number;
  deliveredAt?: string;
  sourceMessageId?: string;
  error?: string;
  /** 有界保留最近 20 个已成功回传幂等键 `${dispatchId}:${finalSeq}` */
  deliveredKeys?: string[];
  receipts?: import("./botgroup-task-callback.js").CallbackReceipt[];
}

export interface BotGroupBoardTask {
  id: string;
  groupId: string;
  groupName: string;
  rootSeq: number;
  latestSeq: number;
  mergedMessageSeqs: number[];
  title: string;
  fullTitle: string;
  callbackState?: BotGroupTaskCallbackState;
  dispatchedFrom?: Partial<import("./botgroup-types.js").BotGroupDispatchedFromMeta> & { sourceBotName: string; dispatchId: string };
  autoStatus: Exclude<BoardTaskColumnStatus, "ignored">;
  attentionReason?: BoardTaskAttentionReason;
  manualOverride?: { status: "done" | "ignored"; at: string };
  effectiveStatus: BoardTaskColumnStatus;
  owner?: { botId?: string; name: string; avatar?: TaskBotAvatarConfig };
  summary?: string;
  artifact?: string;
  mergeGroupId?: string;
  steps: BoardTaskStep[];
  edges: BoardTaskEdge[];
  createdAt: string;
  /** 最后一步真实执行时间（无步骤时为发起时间 createdAt） */
  updatedAt: string;
  completedAt?: string;
}

export interface BotGroupBoardMergeGroup {
  id: string;
  groupId: string;
  primaryTaskId: string;
  secondaryTaskIds: string[];
  label?: string;
  summary?: string;
  mergedAt: string;
  createdAt: string;
}

export interface BotGroupTaskBoardFile {
  version: 1;
  projectorVersion?: number;
  groupId: string;
  lastProjectedSeq: number;
  tasks: BotGroupBoardTask[];
  mergeGroups: BotGroupBoardMergeGroup[];
  updatedAt: string;
}

export type BotGroupBoardTaskOverrideAction = "mark_done" | "reopen" | "ignore" | "restore";
export type BotGroupBoardQueryRange = "today" | "7d" | "open";

export interface BotGroupTaskBoardSummary {
  todayTotal: number;
  todayDone: number;
  attentionCount: number;
  runningCount: number;
  doneCount: number;
  ignoredCount: number;
}

export interface BotGroupTaskBoardGroupOption {
  groupId: string;
  name: string;
  attentionCount: number;
  runningCount: number;
  todayDone: number;
  todayTotal: number;
}

export interface BotGroupTaskBoardActiveMember {
  botId: string;
  name: string;
  avatar?: TaskBotAvatarConfig;
  taskCount: number;
}

export interface BotGroupTaskBoardResponse {
  ok: true;
  generatedAt: string;
  summary: BotGroupTaskBoardSummary;
  groups: BotGroupTaskBoardGroupOption[];
  activeMembers: BotGroupTaskBoardActiveMember[];
  tasks: BotGroupBoardTask[];
  mergeGroups: BotGroupBoardMergeGroup[];
  hasMoreByColumn: Record<BoardTaskColumnStatus, boolean>;
}

export interface BotGroupTaskBoardBadgeResponse {
  ok: true;
  attentionCount: number;
  runningCount: number;
  todayDone: number;
  todayTotal: number;
  byGroup: Record<string, { attentionCount: number; runningCount: number }>;
}

export interface BoardMemberProfile {
  botId: string;
  name: string;
  role: BotGroupRole;
  handle: string;
  avatar?: TaskBotAvatarConfig;
}
