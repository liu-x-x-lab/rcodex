import type { ApprovalDecision, ApprovalRequest } from "./approval.js";
import type { TimelineItem } from "./agent-runtime-event.js";
import type { InputRequest } from "./input-request.js";
import type { MemoryTurnCapturedEvent } from "./memory-bridge/memory-governance-types.js";
import type { PublicScheduleDraft } from "./schedule-draft-service.js";
import type { ScheduleRunStatus } from "./schedule.js";
import type { RemoteSession, SessionAttachment, SessionStatus } from "./session.js";
import type { WorkspaceFileReference } from "./workspace-file.js";

export const EXTENSION_CENTER_HTTP_ROUTES = [
  "/extensions/sources",
  "/extensions/sources/:sourceId/:category",
] as const;

export const CLIENT_MESSAGE_TYPES = ["ping"] as const;
export const SERVER_MESSAGE_TYPES = [
  "gateway-ready",
  "pong",
  "session-started",
  "session-user-input",
  "session-status",
  "session-output",
  "session-timeline",
  "session-subagent-output",
  "session-generated-image",
  "session-memory-citation",
  "session-memory-captured",
  "session-plan-updated",
  "session-subagents-updated",
  "schedule-draft",
  "schedule-draft-updated",
  "schedule-run-result",
  "approval-requested",
  "approval-resolved",
  "input-requested",
  "input-resolved",
  "session-finished",
  "botgroup-update",
  "taskbot-update",
  "plugins.changed",
  "session.usage.updated",
  "error",
] as const;

export type ClientMessageType = (typeof CLIENT_MESSAGE_TYPES)[number];
export type ServerMessageType = (typeof SERVER_MESSAGE_TYPES)[number];

export interface ClientEnvelope<TType extends ClientMessageType, TPayload = Record<string, never>> {
  type: TType;
  requestId: string;
  sessionId?: string;
  timestamp: string;
  payload: TPayload;
}

export interface PingPayload {
  note?: string;
}

export type PingMessage = ClientEnvelope<"ping", PingPayload>;

export type ClientMessage = PingMessage;

export interface ServerEnvelope<TType extends ServerMessageType, TPayload> {
  type: TType;
  requestId?: string;
  sessionId?: string;
  timestamp: string;
  payload: TPayload;
}

export interface GatewayReadyPayload {
  gatewayName: string;
  supportedMessages: ClientMessageType[];
  connectionId?: string;
}

export interface PongPayload {
  gatewayName: string;
}

export interface SessionStartedPayload {
  session: RemoteSession;
}

export interface SessionStatusPayload {
  sessionId: string;
  status: SessionStatus;
  session: RemoteSession;
}

export interface SessionUserInputPayload {
  sessionId: string;
  prompt: string;
  clientUserMessageId?: string;
  attachments?: SessionAttachment[];
  workspaceFileRefs?: WorkspaceFileReference[];
}

export interface SessionOutputPayload {
  sessionId: string;
  stream: "stdout" | "stderr" | "event";
  chunk?: string;
  format?: "text" | "jsonl";
  eventType?: string;
  jsonPayload?: Record<string, unknown>;
}

export interface SessionTimelinePayload {
  sessionId: string;
  sequence: number;
  items: TimelineItem[];
}

export interface SessionTurnFileChangePayload {
  path: string;
  status: "added" | "modified" | "deleted" | "renamed" | "unknown";
  insertions: number;
  deletions: number;
  updatedAt: string;
}

export interface SessionTurnFileChangesPayload {
  files: SessionTurnFileChangePayload[];
  totalCount: number;
  truncated: boolean;
}

export interface SessionTimelinePagePayload {
  items: TimelineItem[];
  turnFileCounts?: Record<string, number>;
  turnFileChanges?: Record<string, SessionTurnFileChangesPayload>;
  limit: number;
  hasMore: boolean;
  nextCursor?: string;
  snapshotSequence: number;
  latestSequence: number;
}

export interface SessionContentPagePayload {
  contentRef: string;
  text: string;
  startByte: number;
  endByte: number;
  nextOffset?: number;
  totalBytes: number;
  retainedBytes: number;
  omittedBytes: number;
  omittedRange?: { startByte: number; endByte: number };
}

export interface SessionSubagentOutputPayload extends SessionOutputPayload {
  threadId: string;
  agentId: string;
}

export interface SessionGeneratedImagePayload {
  sessionId: string;
  turnId?: string;
  imageId: string;
  sha256: string;
  mimeType: string;
  byteSize: number;
  relativePath: string;
  revisedPrompt?: string;
  base64?: string;
  historyAvailable: boolean;
}

export interface SessionMemoryCitationPayload {
  sessionId: string;
  turnId?: string;
  itemId?: string;
  entries: Array<{
    note: string;
    sourceLabel: string;
  }>;
  sourceThreadCount: number;
}

export interface SessionMemoryCapturedPayload extends MemoryTurnCapturedEvent {
  sessionId: string;
}

export type SessionPlanStepStatus = "pending" | "inProgress" | "completed";

export interface SessionPlanStep {
  step: string;
  status: SessionPlanStepStatus;
}

export interface SessionPlanUpdatedPayload {
  sessionId: string;
  threadId: string;
  turnId: string;
  explanation: string | null;
  steps: SessionPlanStep[];
}

export interface PlanSnapshot {
  /** 可选单行计划说明（≤200 字符） */
  explanation?: string;
  /** 步骤清单（1~24 条，单条 step ≤120 字符） */
  steps: SessionPlanStep[];
  /** 仅在轮次失败/中断/取消且留档时置为 true；实时态与正常完成态省略 */
  interrupted?: boolean;
  /** ISO-8601 最近更新时间 */
  updatedAt: string;
}

export type SessionSubagentStatus =
  | "pending"
  | "running"
  | "interrupted"
  | "completed"
  | "failed"
  | "waitingApproval";

export type SessionSubagentActivityType =
  | "starting"
  | "message"
  | "command"
  | "fileChange"
  | "tool"
  | "waiting"
  | "approval"
  | "completed"
  | "interrupted"
  | "failed";

export interface SessionSubagent {
  id: string;
  name: string;
  status: SessionSubagentStatus;
  /** Gateway 接受的快照序号；客户端不能用旧终态覆盖后续轮次。 */
  revision?: number;
  role?: string;
  task?: string;
  summary?: string;
  result?: string;
  error?: string;
  threadId?: string;
  turnId?: string;
  /** 父线程发起工具所在轮次，与子线程自身 turnId 独立。 */
  parentTurnId?: string;
  /** 父线程原生发起工具调用 ID，不使用展示项哈希 ID。 */
  originToolCallId?: string;
  turnStartedAt?: string;
  awaitingTurnStart?: boolean;
  activityType?: SessionSubagentActivityType;
  activitySummary?: string;
  lastActivityAt?: string;
  /** 本次运行累计工具调用快照；缺失表示未知，0 表示已知尚无调用。 */
  toolCallCount?: number;
  /** 最后一次工具调用的首次观测时间，不随进度、结果或普通活动刷新。 */
  lastToolActivityAt?: string;
  updatedAt: string;
}

export interface SessionSubagentsUpdatedPayload {
  sessionId: string;
  threadId: string;
  turnId?: string;
  parentWaiting?: boolean;
  agents: SessionSubagent[];
}

export interface ScheduleDraftPayload {
  draft: PublicScheduleDraft;
}

export interface ScheduleDraftUpdatedPayload {
  draftId: string;
  status: PublicScheduleDraft["status"];
  scheduleId?: string;
  runId?: string;
  draft?: PublicScheduleDraft;
}

export interface ScheduleRunResultPayload {
  scheduleId: string;
  scheduleRunId: string;
  scheduleName: string;
  status: ScheduleRunStatus;
  resultSummary: string;
  content: string;
  executionSessionId?: string;
  errorCode?: string;
}

export interface SessionFinishedPayload {
  sessionId: string;
  status: SessionStatus;
  exitCode: number | null;
  session: RemoteSession;
}

export interface ApprovalRequestedPayload {
  sessionId: string;
  approval: ApprovalRequest;
}

export interface ApprovalResolvedPayload {
  sessionId: string;
  approval: ApprovalRequest;
  decision: ApprovalDecision;
}

export interface InputRequestedPayload {
  sessionId: string;
  request: InputRequest;
}

export interface InputResolvedPayload {
  sessionId: string;
  request: InputRequest;
}

export type GatewayErrorCode =
  | "invalid_json"
  | "invalid_message"
  | "unknown_message_type"
  | "session_not_found"
  | "approval_not_found"
  | "input_request_not_found"
  | "invalid_request"
  | "process_spawn_failed";

export interface ErrorPayload {
  code: GatewayErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export interface BotGroupUpdatePayload {
  groupId: string;
  latestSeq: number;
  updatedAt: string;
  reason: string;
}

export interface TaskBotUpdatePayload {
  botId: string;
  updatedAt: string;
  reason: string;
}

export interface PluginsChangedPayload {
  reason: string;
  pluginId?: string;
  updatedAt: string;
}

export interface SessionUsageUpdatedEventPayload {
  sessionId: string;
  updatedAt: string;
  status?: string;
  currentTps: number;
  peakTps: number;
  avgTps: number;
  deltaOutputTokens: number;
  model?: string;
  provider?: string;
  usage: {
    total: number;
    input: number;
    cachedInput: number;
    output: number;
    reasoning: number;
  };
}

export type ServerMessage =
  | ServerEnvelope<"gateway-ready", GatewayReadyPayload>
  | ServerEnvelope<"pong", PongPayload>
  | ServerEnvelope<"session-started", SessionStartedPayload>
  | ServerEnvelope<"session-user-input", SessionUserInputPayload>
  | ServerEnvelope<"session-status", SessionStatusPayload>
  | ServerEnvelope<"session-output", SessionOutputPayload>
  | ServerEnvelope<"session-timeline", SessionTimelinePayload>
  | ServerEnvelope<"session-subagent-output", SessionSubagentOutputPayload>
  | ServerEnvelope<"session-generated-image", SessionGeneratedImagePayload>
  | ServerEnvelope<"session-memory-citation", SessionMemoryCitationPayload>
  | ServerEnvelope<"session-memory-captured", SessionMemoryCapturedPayload>
  | ServerEnvelope<"session-plan-updated", SessionPlanUpdatedPayload>
  | ServerEnvelope<"session-subagents-updated", SessionSubagentsUpdatedPayload>
  | ServerEnvelope<"schedule-draft", ScheduleDraftPayload>
  | ServerEnvelope<"schedule-draft-updated", ScheduleDraftUpdatedPayload>
  | ServerEnvelope<"schedule-run-result", ScheduleRunResultPayload>
  | ServerEnvelope<"approval-requested", ApprovalRequestedPayload>
  | ServerEnvelope<"approval-resolved", ApprovalResolvedPayload>
  | ServerEnvelope<"input-requested", InputRequestedPayload>
  | ServerEnvelope<"input-resolved", InputResolvedPayload>
  | ServerEnvelope<"session-finished", SessionFinishedPayload>
  | ServerEnvelope<"botgroup-update", BotGroupUpdatePayload>
  | ServerEnvelope<"taskbot-update", TaskBotUpdatePayload>
  | ServerEnvelope<"plugins.changed", PluginsChangedPayload>
  | ServerEnvelope<"session.usage.updated", SessionUsageUpdatedEventPayload>
  | ServerEnvelope<"error", ErrorPayload>;
