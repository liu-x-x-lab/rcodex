import { prepareSynthesis, synthesisProgress } from "./botgroup-synthesis.js";
import { BotGroupTodoService } from "./botgroup-todo-service.js";
import {
  BotGroupTaskLedger,
  BOTGROUP_LEDGER_MAX_RESULT_SEQS,
  canContinue,
  compactSettledHistory,
  summarizeTask,
  addWave,
  beginDelivery,
  cancelRecord,
  deliveryScope,
  settle,
  inFlight,
  type PersistedTaskRecord,
} from "./botgroup-task-ledger.js";
import {
  BotGroupActionArbiter,
  computeAllowedDelegateTargetBotIds,
  type ActionSourceKind,
  type SynthesisEvidence,
} from "./botgroup-action-arbiter.js";
import { readContinuous, type DeliveryScope } from "./botgroup-delivery.js";
import type { BotGroupTaskId } from "./botgroup-types.js";
import type { PushDetail } from "../push-text-sanitizer.js";
import { BotGroupTaskCallbacks } from "./botgroup-task-callback.js";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import {
  applyBotScheduleActions,
  buildBotSchedulePromptDirective,
} from "../bot-schedule-actions.js";
import {
  cleanupCopiedBotAttachmentPaths,
  copyLocalFileAsBotAttachment,
} from "../bot-attachment-shared.js";
import type { InputRequest } from "../input-request.js";
import type { SubmitInputOptions } from "../session-input-service.js";
import { sanitizePendingInputRequest } from "../structured-input.js";
import type { PlanSnapshot, ServerMessage } from "../protocol.js";
import {
  extractLatestPlanFromSessionEvents,
  finalizePlanSnapshot,
  toPlanSnapshot,
} from "../session/session-plan-snapshot.js";
import { DEFAULT_DEPLOY_VERIFICATION_MAX_HOPS, type DeployPendingRecord } from "../deploy-handoff.js";
import { providerCapabilitiesForSessionProvider } from "../provider-capabilities.js";
import type { ScheduleDefinition, ScheduleRun } from "../schedule.js";
import type { ScheduleExternalTargetResult } from "../schedule-executor.js";
import type { ScheduleStore } from "../schedule-store.js";
import { isExplicitRuleCommandText } from "../memory-bridge/memory-batch-distiller.js";
import {
  resolveCanonicalProjectId,
  type MemoryBridge,
  type MemoryPromptAssembleOptions,
  type MemoryScopeContext,
} from "../memory-bridge/memory-bridge-types.js";
import type { MemoryRecallTrace, MemoryToolCallTrace } from "../memory-bridge/memory-governance-types.js";
import { MEMORY_TOKEN_ESTIMATOR_ID } from "../memory-bridge/memory-context-assembler.js";
import { supportsMemoryMcpForProvider } from "../memory-bridge/memory-tool-policy.js";
import type { SessionAttachment, SessionPermissionMode, SessionProvider } from "../session.js";
import type { SessionTimelineEntry } from "../session-history.js";
import { MAX_FAILOVER_RETRIES_PER_TURN } from "../account-failover-coordinator.js";
import { finalAnswerFromSessionEvents, resolveSessionFailureReason } from "../session-final-answer.js";
import {
  evaluateBotTurnRateLimitFailover,
  preflightBotAccount,
  type BotTurnFailoverBridge,
  type BotTurnFailoverDecision,
} from "../session/bot-turn-failover.js";
import {
  extractBotTurnUsage,
  isTokenUsageTimelineEntry,
  resolveBotEffectiveReasoningEffort,
  type BotTurnUsage,
} from "../session/bot-turn-usage.js";
import { sliceReusedTurnEvents } from "../session/session-turn-events.js";
import {
  formatSessionWaitTimeoutError,
  waitForSessionUntilSettled,
  waitForSessionWithPolicy,
} from "../session/session-wait-policy.js";
import type { TaskBotCuratorProviderAccess } from "../taskbot-memory-curator.js";
import type { TaskBotSessionManager } from "../taskbot-service.js";
import { enrichTaskBotSkills, listAvailableTaskBotSkills, type TaskBotAvailableSkill } from "../taskbot-skills.js";
import type { TaskBotStore } from "../taskbot-store.js";
import type {
  TaskBotAvatarConfig,
  TaskBotConfig,
  TaskBotCoreFiles,
  TaskBotKnowledgeFileMeta,
} from "../taskbot-types.js";
import type { AiDraftModelSelection } from "../ai-draft-generator.js";
import type { TaskBotWorklogService } from "../taskbot-worklog.js";
import type { LightweightLlmUsageRecord } from "../usage-ledger.js";
import {
  BotGroupAiCommitCoordinator,
  generateBotGroupAiDraft,
  type BotGroupAiCommitResponse,
  type BotGroupAiDraftResponse,
  type CommitBotGroupAiInput,
} from "./botgroup-ai-draft.js";
import {
  BOTGROUP_MAX_ATTACHMENTS_PER_MESSAGE,
  assertValidAttachmentId,
  readBotGroupAttachmentMeta,
  readBotGroupAttachmentMultipart,
} from "./botgroup-attachment.js";
import { repairBotGroupAction, type ActionSampler } from "./botgroup-action-repair.js";
import { detectMissedBotGroupActionIntent, parseAutonomousBotOutput } from "./botgroup-autonomous.js";
import type { BotGroupAction, BotGroupActionContext, BotGroupActionToolPolicy, BotGroupActionToolRejection } from "./botgroup-action-tool-policy.js";
import {
  BotGroupConcurrencyGate,
  GroupWorkspaceWriteLock,
  WorkspaceWriteLockAbortedError,
} from "./botgroup-concurrency-lock.js";
import {
  type BotGroupAllPassedEvent,
  type BotGroupDeliveryGuardEvent,
  BotGroupDeliveryCoordinator,
  type BotGroupDeliveryItem,
} from "./botgroup-delivery.js";
import {
  applyServerMessageToLiveActivity,
  buildInitialLiveLabel,
  extractApprovalEventFromServerMessage,
  extractInputEventFromServerMessage,
} from "./botgroup-live.js";
import {
  BOTGROUP_DELTA_GENERAL_CHAR_BUDGET, BOTGROUP_DELTA_HANDOFF_CHAR_BUDGET,
  appendGroupAttachmentsToPrompt,
  buildActionReminder,
  buildBotGroupSoftConfigSnapshot,
  buildBotGroupSoftConfigUpdateNotice,
  buildGroupChatStaticInstructions,
  buildGroupChatTurnPrompt,
  computeBotGroupSoftConfigHash,
  formatBotGroupSkillsSignature,
  formatHandoverCapsuleForPrompt,
  formatInitialGroupMessagesWithBudget,
} from "./botgroup-prompt.js";
import {
  buildEffectiveLiveActivities,
  projectQueuedGroupSessions,
  summarizeGroupLiveActivities,
} from "./botgroup-queue-view.js";
import {
  evaluateAutonomousNextTurn,
  routeGroupMessage,
  type BusyBotSummary,
} from "./botgroup-router.js";
import { summarizePendingAskQuestion, type BotGroupStore } from "./botgroup-store.js";
import { BotGroupTaskBoardStore } from "./botgroup-task-board-store.js";
import type {
  BotGroupBoardQueryRange,
  BotGroupTaskBoardBadgeResponse,
  BotGroupTaskBoardResponse,
} from "./botgroup-task-board-types.js";
import {
  ensureGroupWorktree,
  inspectExistingGroupWorktree,
  refreshGroupWorktreeIfClean,
  removeGroupWorktree,
  type RefreshGroupWorktreeResult,
} from "./botgroup-worktree.js";
import {
  canMemberVerifyDeploy,
  canMemberWriteCode,
  captureGitWriteSnapshot,
  collectImplementerGitChanges,
  evaluateMemberCapabilityGate,
  evaluateMemberResourceScope,
  inspectAndGuardResourceScopeWrites,
  inspectAndGuardUnauthorizedWrites,
  resolveMemberCapabilities,
  type GitWriteSnapshot,
} from "./botgroup-write-guard.js";
import {
  buildProgressTextFingerprint,
  computeCacheHitRate,
  estimatePromptMetrics,
  extractHandoverCapsuleFromTurn,
  readWorkspaceGitAnchor,
  redactAndBoundAuditEvent,
  sanitizeProgressText,
  summarizeSessionEventsAudit,
} from "./botgroup-session-audit.js";
import {
  assertValidGroupId,
  resolveTaskIsolationMode,
  BOTGROUP_INITIAL_MESSAGES_CHAR_BUDGET,
  BOTGROUP_DEFAULT_AUTONOMOUS_HOPS,
  BOTGROUP_DEFAULT_PINGPONG_LIMIT,
  BOTGROUP_MAX_INPUT_BYTES,
  BOTGROUP_MEMBER_SESSION_MAX_TURNS,
  BOTGROUP_REBUILD_DETAIL_MAX_CHARS,
  BOTGROUP_SESSION_EVENT_DEFAULT_LIMIT,
  BOTGROUP_SESSION_EVENT_MAX_LIMIT,
  BOTGROUP_SESSION_LIST_DEFAULT_LIMIT,
  BOTGROUP_SESSION_LIST_MAX_LIMIT,
  BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY,
  BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY,
  BotGroupValidationError,
  clampInteger,
  isBotGroupProgressMessage,
  mapWithConcurrency,
  parseBotGroupAskUserStatus,
  type BotGroupAskChangeItem,
  type BotGroupAskUpdatedPayload,
  type BotGroupAskUserStatus,
  MAX_TODO_ATTACHMENTS,
  type BotGroupConfig,
  type BotGroupDispatchedFromMeta,
  type BotGroupGitChangesMeta,
  type BotGroupGlobalSettings,
  type BotGroupHandoverCapsule,
  type BotGroupLiveMemberActivity,
  type BotGroupMemberBinding,
  type BotGroupMemberPublicView,
  type BotGroupMessage,
  type BotGroupPendingAskItem,
  type BotGroupPublicView,
  type BotGroupRole,
  type BotGroupSessionAuditSummary,
  type BotGroupSessionRebuildReason,
  type BotGroupSessionStatus,
  type BotGroupSessionSummary,
  type BotGroupStreamEvent,
  type BotGroupTimelineResponse,
  type CreateBotGroupInput,
  type UpdateBotGroupGlobalSettingsInput,
  type UpdateBotGroupInput,
} from "./botgroup-types.js";

const LIVE_THROTTLE_MS = 250;
const MAX_PROGRESS_MESSAGES_PER_TURN = 12;
const BOTGROUP_MAX_SELF_CONTINUE_ATTEMPTS = 2;
const SELF_CONTINUE_PREAMBLE_MAX_CHARS = 420;
const SELF_CONTINUE_DONE_RE = /完成|已搞定|已通过|全部通过|已交付|已提交|已收口|验收通过|无需继续|完毕/iu;
const SELF_CONTINUE_ASK_RE = /是否需要|要不要|请确认|请拍板|请审批|要继续吗|还有其他需要/iu;
const SELF_CONTINUE_PREAMBLE_RE = /现在(?:先)?(?:去)?(?:看|查|读|跑|执行|测|验)|先(?:去)?(?:看|查|读|跑|执行|测|验)|接下来(?:我)?(?:先|会|去|继续)?(?:看|查|读|跑|执行|测|验)|开始(?:执行|实现|编码|测试|验证)|马上(?:处理|执行|验证)/iu;
const PROGRESS_TOOL_ITEM_TYPES = new Set([
  "commandExecution",
  "fileChange",
  "dynamicToolCall",
  "mcpToolCall",
  "toolCall",
]);
const WORKTREE_PREFIX_RE = /(?:\/[^\s`"'()（）]+)?\/_worktrees\/[^/\s`"'()（）]+\//gu;
const FILE_LINK_PREFIX_RE = /file:\/\/(?:\/[^\s)]+?\/(?:services|apps|deploy|packages|docs|scripts)\/)/giu;
const PATH_OR_SYMBOL_RE = /(?:(?:services|apps|deploy|packages|docs|scripts)\/[A-Za-z0-9_./-]+|[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z0-9_]+(?:\([^)]*\))?|`[^`\n]{2,80}`)/gu;

function normalizeGroupSessionStatus(input: {
  liveStatus?: BotGroupLiveMemberActivity["status"];
  nativeStatus?: string;
  hasHistoryRecord?: boolean;
}): BotGroupSessionStatus {
  if (input.liveStatus === "queued") return "queued";
  if (input.liveStatus === "waiting_approval") return "waiting_approval";
  if (input.liveStatus === "waiting_input") return "waiting_input";
  if (input.liveStatus === "running") return "running";
  if (input.nativeStatus === "waiting-approval" || input.nativeStatus === "waiting_approval") {
    return "waiting_approval";
  }
  if (input.nativeStatus === "interrupted") return "cancelled";
  if (
    input.nativeStatus === "starting"
    || input.nativeStatus === "running"
    || input.nativeStatus === "completed"
    || input.nativeStatus === "failed"
    || input.nativeStatus === "cancelled"
  ) {
    return input.nativeStatus;
  }
  return input.hasHistoryRecord ? "completed" : "unknown";
}

function isActiveGroupSessionStatus(status: BotGroupSessionStatus): boolean {
  return (
    status === "waiting_approval"
    || status === "waiting_input"
    || status === "running"
    || status === "starting"
    || status === "queued"
  );
}

function clampRebuildDetailText(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  const chars = [...cleaned];
  if (chars.length <= BOTGROUP_REBUILD_DETAIL_MAX_CHARS) return cleaned;
  return `${chars.slice(0, BOTGROUP_REBUILD_DETAIL_MAX_CHARS - 1).join("")}…`;
}

export {
  extractBotTurnUsage,
  isTokenUsageTimelineEntry,
  resolveBotEffectiveReasoningEffort,
  type BotTurnUsage,
};

const SHORT_DECISION_HINT_RE =
  /^(?:选择\s*方案|按方案|同意方案|确认方案|方案\s*[A-Za-z0-9一二三四五六]|同意|确认|可以|行|好|好的|收到|继续|推进|开干|执行|选\s*[0-9A-Za-z一二三四])/iu;

function cleanMemoryQueryText(raw: string): string {
  return raw
    .replace(FILE_LINK_PREFIX_RE, (m) => {
      const idx = m.search(/(?:services|apps|deploy|packages|docs|scripts)\//i);
      return idx >= 0 ? m.slice(idx) : "";
    })
    .replace(WORKTREE_PREFIX_RE, "")
    .replace(/工作树[：:]\s*[^\n。；;]*?(?:\s*[（(]分支[^)）]*[)）])?[。；;\s]*/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 判断提纯后的检索 query 是否属于简短拍板/确认口令，需补带近期群议题上下文。 */
export function needsDecisionContextForMemoryQuery(cleanedQuery: string): boolean {
  const normalized = cleanedQuery.normalize("NFKC").trim();
  if (!normalized) return false;
  if (/[/.]|(?:services|apps|deploy|packages|docs|scripts)\//i.test(normalized)) {
    return false;
  }
  const chars = [...normalized];
  if (chars.length <= 32) return true;
  return SHORT_DECISION_HINT_RE.test(normalized) && chars.length <= 100;
}

function extractRecentDecisionContext(
  messages: readonly BotGroupMessage[],
  currentTaskText: string,
): string {
  const normalizedTask = cleanMemoryQueryText(currentTaskText);
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!;
    if (msg.senderType === "system" || msg.kind === "stage_event" || isBotGroupProgressMessage(msg)) {
      continue;
    }
    const rawCandidate =
      msg.senderType === "bot" && msg.meta?.askUser && typeof msg.meta.askUserQuestion === "string"
        ? `${msg.meta.askUserQuestion} ${msg.content ?? ""}`
        : msg.content;
    if (typeof rawCandidate !== "string") continue;
    const candidate = cleanMemoryQueryText(rawCandidate);
    if (!candidate || candidate === normalizedTask) continue;
    if (needsDecisionContextForMemoryQuery(candidate)) continue;
    const chars = [...candidate];
    return chars.length <= 200 ? candidate : chars.slice(0, 200).join("");
  }
  return "";
}

/** 提纯记忆检索 query：剔除工作树长前缀与样板词；短拍板自动附带近期议题上下文，优先保留相对路径、符号与核心问句后截断至 400 字。 */
export function buildMemoryQueryHint(
  batch: readonly Pick<BotGroupDeliveryItem, "task">[],
  recentMessages?: readonly BotGroupMessage[],
): string {
  const raw = batch
    .map((item) => item.task)
    .filter((t) => typeof t === "string" && t.trim().length > 0)
    .join("\n")
    .trim();
  if (!raw) return "";

  let cleaned = cleanMemoryQueryText(raw);
  if (!cleaned) return "";

  if (recentMessages && recentMessages.length > 0 && needsDecisionContextForMemoryQuery(cleaned)) {
    const decisionContext = extractRecentDecisionContext(recentMessages, cleaned);
    if (decisionContext) {
      cleaned = `${cleaned} 相关议题：${decisionContext}`;
    }
  }

  if ([...cleaned].length <= 400) return cleaned;

  const prioritized: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (part: string) => {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    prioritized.push(trimmed);
  };

  for (const match of cleaned.matchAll(PATH_OR_SYMBOL_RE)) {
    pushUnique(match[0]);
    if (prioritized.length >= 10) break;
  }

  const sentences = cleaned
    .split(/(?<=[。！？?!])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const s of sentences) {
    if (/[？?]|怎么|为何|为什么|如何|能否|是否/u.test(s)) {
      pushUnique(s);
    }
  }
  for (const s of sentences) {
    pushUnique(s);
  }

  const combined = prioritized.join(" ").trim() || cleaned;
  const chars = [...combined];
  return chars.length <= 400 ? combined : chars.slice(0, 400).join("");
}

function formatActionDropReasonZh(reason: string): string {
  const labels: Record<string, string> = {
    hop_limit: "已达最大接力步数上限",
    max_hops: "已达最大接力步数上限",
    ping_pong: "检测到连续往复交接已暂停",
    duplicate_wave_target: "本轮已派发过该成员",
    duplicate_target: "同一批委派重复目标",
    parallel_branch_active: "并行分支阶段暂不允许互派",
    scheduled_or_verify: "当前任务类型限制目标成员",
    invalid_target: "目标成员当前不可用",
    self_target: "不能委派给自己",
    empty_task: "缺少交接任务说明",
    invalid_input: "交接参数不完整",
    invalid_handoffs: "交接参数无效",
    delegate_not_allowed: "当前回合不允许派单",
    ask_user_not_allowed: "当前回合不允许发起拍板",
    invalid_scope: "请求作用域不合法",
    recovery_only: "恢复汇总轮禁止再次派单",
    plan_only: "只读规划轮禁止派单",
    uncovered: "汇总证据覆盖不完整",
    stale_wave: "波次状态已变更",
    stale_generation: "协作链已失效",
    interrupted: "本轮执行已中断",
    autonomous_disabled: "自主协作未启用",
  };
  return labels[reason] ?? "当前策略未放行";
}

export interface BotGroupServiceOptions {
  onPushStatus?: (groupId: string, status: "waiting_decision" | "waiting_approval" | "running" | "completed" | "failed",
    detail?: PushDetail) => void;
  getDeployVerificationMaxHops?: () => number;
  store: BotGroupStore;
  taskBotStore: TaskBotStore;
  worklog?: Pick<TaskBotWorklogService, "record">;
  sessions: TaskBotSessionManager;
  flushSessions?: () => Promise<void>;
  providers?: TaskBotCuratorProviderAccess;
  fetchImpl?: typeof fetch;
  validateWorkspacePath?: (workspacePath: string) => void;
  ensureWorktree?: typeof ensureGroupWorktree;
  inspectWorktree?: typeof inspectExistingGroupWorktree;
  refreshWorktreeIfClean?: typeof refreshGroupWorktreeIfClean;
  removeWorktree?: typeof removeGroupWorktree;
  maxPerBotConcurrency?: number;
  maxGlobalConcurrency?: number;
  /** 仅用于自动化测试或宿主策略覆盖；未传入时协作群单轮执行不设默认墙钟/空闲硬顶，仅响应显式中断或取消。 */
  maxTurnWallClockMs?: number;
  memoryBridge?: MemoryBridge;
  claimMemoryToolCalls?: (input: {
    groupId: string;
    botId: string;
    sinceMs: number;
    untilMs?: number;
  }) => MemoryToolCallTrace[];
  onRouterUsage?: (record: LightweightLlmUsageRecord) => void;
  aiDraftFallbackWorkspacePath?: string;
  /** 未显式传入 senderName 时，解析当前登录账号资料中的显示昵称作为群消息发送者兜底。 */
  resolveDefaultSenderName?: () => string | undefined;
  accountFailover?: BotTurnFailoverBridge;
  botGroupActionToolPolicy?: BotGroupActionToolPolicy;
  botGroupActionToolsEnabled?: boolean;
  botGroupActionRepairEnabled?: boolean;
  actionSampler?: ActionSampler;
  now?: () => Date;
}

interface ResolvedGroupBot {
  member: BotGroupMemberBinding;
  bot: TaskBotConfig;
  botHomeDir: string;
  coreFiles: TaskBotCoreFiles;
  knowledgeFiles: TaskBotKnowledgeFileMeta[];
}

interface ActiveTurnTaskScope {
  taskId: BotGroupTaskId;
  rootSeq: number;
  waveKey: string;
  intentId: string;
}

interface RunBotTurnInput {
  synthesisProgressLabel?: string;
  actionContext?: BotGroupActionContext;
  actionToolsEnabled?: boolean;
  group: BotGroupConfig;
  resolved: ResolvedGroupBot;
  stage: "chat";
  workspacePath: string;
  isCodeRepo?: boolean;
  workspaceBranch?: string;
  planOnly?: boolean;
  permissionMode: SessionPermissionMode;
  prompt: string;
  hiddenInstructions?: string;
  title: string;
  turnCountHint?: number;
  reuseSessionId?: string;
  buildFallbackPrompt?: () => Promise<string>;
  rebuildReason?: BotGroupSessionRebuildReason;
  rebuildDetail?: string;
  handoverCapsuleChars?: number;
  fallbackCapsuleChars?: number;
  isCancelled?: () => boolean;
  abortSignal?: AbortSignal;
  sourceMessageSeqs?: number[];
  taskScope?: ActiveTurnTaskScope;
  memoryToolsEnabled?: boolean;
  memoryContext?: MemoryScopeContext;
  onSessionAccepted?: (info: {
    sessionId: string;
    reusedSession: boolean;
    attempt: number;
    usedFallbackPrompt: boolean;
  }) => Promise<void> | void;
}

const MAX_CAPTURED_AGENT_MESSAGES_PER_TURN = 32;

export { sliceReusedTurnEvents } from "../session/session-turn-events.js";

function resolveGroupActivityTimestampMs(group: Pick<BotGroupPublicView, "stats" | "updatedAt" | "createdAt">): number {
  const candidates = [group.stats?.lastMessageAt, group.updatedAt, group.createdAt];
  let maxMs = 0;
  for (const raw of candidates) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && ms > maxMs) {
      maxMs = ms;
    }
  }
  return maxMs;
}

function isCandidateSelfContinuePreamble(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0
    && trimmed.length <= SELF_CONTINUE_PREAMBLE_MAX_CHARS
    && !SELF_CONTINUE_DONE_RE.test(trimmed)
    && !SELF_CONTINUE_ASK_RE.test(trimmed)
    && SELF_CONTINUE_PREAMBLE_RE.test(trimmed);
}

function normalizeSelfContinueFingerprint(text: string): string {
  return buildProgressTextFingerprint(
    text
      .replace(/\s+/gu, " ")
      .replace(/[。，,.！!？?;；]/gu, "")
      .toLowerCase(),
  );
}

interface ActiveSessionBinding {
  groupId: string;
  botId: string;
  botName: string;
  botRole?: BotGroupRole;
  botAvatar?: TaskBotAvatarConfig;
  botModel?: string;
  botReasoningEffort?: string;
  sourceMessageSeqs?: number[];
  taskScope?: ActiveTurnTaskScope;
  isCancelled?: () => boolean;
  activityKey: string;
  steeredSeqs?: number[];
  /** 本轮实时捕获到的 agentMessage 终态事件（有界最多保留 32 条），防止超长会话 500 条滑动窗口丢回复。 */
  capturedAgentMessages?: SessionTimelineEntry[];
  /** 本轮实时捕获到的 tokenUsage 事件（有界最多保留 32 条），防止超长会话丢失单轮用量。 */
  capturedTokenUsageEvents?: SessionTimelineEntry[];
  /** 工具调用间隙暂存的非 final_answer 阶段性正文，待后续工具执行启动时再上屏为 bot_progress。 */
  pendingProgressText?: string;
  pendingProgressItemId?: string;
  publishedProgressHashes?: Set<string>;
  progressCount?: number;
  progressPublishQueue?: Promise<void>;
  toolCallCount?: number;
  /** 本轮实时捕获的最新 PlanSnapshot，用于并发安全的终态收口与留档。 */
  latestPlan?: PlanSnapshot;
}

class GroupFailoverAbort extends Error {
  constructor(readonly decision: Extract<BotTurnFailoverDecision, { matched: true }>) {
    super(decision.message);
  }
}

/**
 * 协作群对外业务服务门面：
 * - 群 CRUD 与成员视图拼接（校验引用自已有 TaskBot，处理已删/禁用 Bot 容错）；
 * - 自由群聊三层路由（显式 @ -> 轻量路由 -> Lead 兜底）与成员自主接力调度；
 * - 群附件上传下载、成员实时执行状态流广播、新话题重置与全局并发限流。
 */
export class BotGroupService {
  readonly store: BotGroupStore;
  private readonly taskBotStore: TaskBotStore;
  private readonly worklog?: Pick<TaskBotWorklogService, "record">;
  private readonly sessions: TaskBotSessionManager;
  private readonly flushSessions?: () => Promise<void>;
  private readonly providers?: TaskBotCuratorProviderAccess;
  private readonly fetchImpl?: typeof fetch;
  private readonly validateWorkspacePath?: (workspacePath: string) => void;
  private readonly memoryBridge?: MemoryBridge;
  private readonly accountFailover?: BotTurnFailoverBridge;
  private readonly botGroupActionToolPolicy?: BotGroupActionToolPolicy;
  private readonly actionSampler?: ActionSampler;
  private readonly botGroupActionToolsEnabled: boolean;
  private readonly getDeployVerificationMaxHops: () => number;
  private readonly claimMemoryToolCalls?: BotGroupServiceOptions["claimMemoryToolCalls"];
  private readonly onPushStatus?: BotGroupServiceOptions["onPushStatus"];
  private readonly onRouterUsage?: (record: LightweightLlmUsageRecord) => void;
  private readonly aiDraftFallbackWorkspacePath?: string;
  private readonly resolveDefaultSenderName?: () => string | undefined;
  private readonly ensureWorktreeImpl: typeof ensureGroupWorktree;
  private readonly inspectWorktreeImpl: typeof inspectExistingGroupWorktree;
  private readonly refreshWorktreeIfCleanImpl: typeof refreshGroupWorktreeIfClean;
  private readonly removeWorktreeImpl: typeof removeGroupWorktree;
  private readonly now: () => Date;
  private readonly concurrencyGate: BotGroupConcurrencyGate;
  private readonly maxTurnWallClockMs?: number;
  private readonly deliveryCoordinator: BotGroupDeliveryCoordinator;
  private readonly aiCommitCoordinator: BotGroupAiCommitCoordinator;
  readonly taskCallbacks: BotGroupTaskCallbacks;
  private readonly taskBoardStore: BotGroupTaskBoardStore;

  private readonly activeBindingsBySessionId = new Map<string, ActiveSessionBinding>();
  private readonly liveActivitiesByGroup = new Map<string, Map<string, BotGroupLiveMemberActivity>>();
  private readonly liveThrottleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly streamListeners = new Map<string, Set<(event: BotGroupStreamEvent) => void>>();
  private readonly groupUpdateListeners = new Set<(notice: {
    groupId: string;
    latestSeq: number;
    updatedAt: string;
    reason: string;
  }) => void>();
  private readonly latestSeqByGroup = new Map<string, number>();
  private readonly interruptedChatGroups = new Set<string>();
  /** 按 `${groupId}:${botId}` 独立维护成员级取消信号，支持单成员强制打断而不影响同群其他在途成员。 */
  private readonly memberAbortControllers = new Map<string, AbortController>();
  private readonly humanRoutes = new Map<string,Promise<unknown>>();
  private readonly sendGroupQueues = new Map<string, Promise<unknown>>();
  private readonly arbiter = new BotGroupActionArbiter();
  private readonly initialized = new Map<string,Promise<BotGroupTaskId[]>>();
  private readonly owners = new Map<string,{ scope:DeliveryScope; signal:AbortSignal }>();
  readonly synthesisMetrics = { synthesisExpandedCount:0, synthesisSegmentedCount:0, synthesisRetryCount:0 };
  readonly shadowMetrics = { cursorDifferences:0, actionDifferences:0 };

  ledger(id:string) { return new BotGroupTaskLedger(this.store.groupDir(id),id); }
  initializeLedger(id:string) {
    let ready = this.initialized.get(id);
    if (!ready) {
      ready = this.restoreLedger(id);
      this.initialized.set(id,ready);
    }
    return ready;
  }

  private async restoreLedger(id: string) {
    const ledger = this.ledger(id);
    // 先读取消息索引触发待拍板自愈，再以权威活跃 pendingAsks 对账清理台账悬空 pendingAskSeqs。
    const index = await this.store.getMessageIndex(id);
    const activePendingAskSeqs = new Set((index.pendingAsks ?? []).map((item) => item.seq));
    const { pendingCallbacks, interrupted } = await ledger.recoverWithSummary(activePendingAskSeqs);
    if (!interrupted.length) return pendingCallbacks;
    // 消息和台账分开落盘。若消息刚写完即退出，按任务版本核对最近通知。
    const {tasks} = await ledger.read();
    const recoveryKey = interrupted.map(t => t.rootSeq + ":" + tasks[t.taskId]!.revision).join(",");
    const recent = await this.store.queryMessages(id, {limit: 20});
    if (!recent.messages.some(m => m.senderType === "system" && m.meta?.recoveryKey === recoveryKey)) {
      const stages = interrupted.map(t => "#" + t.rootSeq + (t.waitingSynthesis ? " 分支已齐待汇总" : " 执行中断"));
      await this.appendAndBroadcastMessage(id, {
        senderType: "system", senderName: "群聊调度", kind: "stage_event",
        content: "重启后有未完成任务：" + stages.join("、") + "。请核对后回复“继续推进 #任务编号”，系统不会自动重跑。",
        meta: { recoveryKey, interruptedTasks: interrupted, sourceMessageSeqs: interrupted.map(t => t.rootSeq) },
      });
    }
    await ledger.write(f => {
      for (const {taskId} of interrupted) {
        const t = f.tasks[taskId];
        if (t?.status === "interrupted_by_restart" && t.revision === tasks[taskId]!.revision) {
          t.recoveryNotifiedAt = this.nowIso();
          t.revision++;
        }
      }
    });
    return pendingCallbacks;
  }

  async retrySynthesis(groupId:string, taskId:string, waveKey?:string) {
    const route = (this.humanRoutes.get(groupId) ?? Promise.resolve()).then(async () => {
      const group = await this.store.getGroup(assertValidGroupId(groupId));
      if (!group || !taskId.startsWith(groupId+":") || !/^[1-9]\d*$/.test(taskId.slice(groupId.length+1)))
        throw new BotGroupValidationError("找不到任务","synthesis_task_missing",404);
      if (!group.enabled || resolveTaskIsolationMode(group)!=="enforced")
        throw new BotGroupValidationError("当前群不支持继续汇总","synthesis_superseded",409);
      await this.initializeLedger(groupId);
      const available = new Set<string>();
      for (const m of group.members) if ((await this.taskBotStore.getBot(m.botId))?.enabled) available.add(m.botId);
      const rootSeq = Number(taskId.slice(groupId.length+1));
      const root = (await this.store.getMessagesBySeqs(groupId,[rootSeq])).get(rootSeq);
      const retry = await this.ledger(groupId).retrySynthesis(taskId as BotGroupTaskId, waveKey, available);
      const ids = (status:string) => retry.branches.filter(b => b.status===status).map(b => b.botId);
      this.deliveryCoordinator.startChain({
        groupId, scope:retry.scope, senderName:"专家组汇合", content:root?.content || "请根据分支结果汇总",
        targetBotIds:[retry.botId], maxHops:group.orchestration.maxAutonomousHops,
        maxPingPongRounds:group.orchestration.maxPingPongRounds,
        synthesisRetry:{ hop:retry.hop, completedBotIds:ids("completed"), failedBotIds:ids("failed"),
          passedBotIds:ids("passed"), deferredAskUserBotIds:retry.deferredAskUserBotIds },
      });
      return {ok:true,taskId,waveKey:retry.scope.waveKey,synthesizerBotId:retry.botId};
    });
    const barrier = route.then(()=>undefined,()=>undefined);
    this.humanRoutes.set(groupId,barrier);
    try { return await route; }
    finally { if (this.humanRoutes.get(groupId)===barrier) this.humanRoutes.delete(groupId); }
  }

  async getUnsettledTasksSummary(groupId: string, excludeHandoff?: string) {
    const group = await this.store.getGroup(assertValidGroupId(groupId));
    if (!group) throw new BotGroupValidationError("群不存在", "botgroup_not_found", 404);
    const taskIsolationMode = resolveTaskIsolationMode(group);
    const ledger = this.ledger(groupId);
    const records = await ledger.exists() ? Object.values((await ledger.read()).tasks) : [];
    const tasks = records.filter(t => (canContinue(t) || t.status === "needs_attention") &&
      (!excludeHandoff || t.identity.deployHandoffId !== excludeHandoff))
      .sort((a,b) => b.updatedAt.localeCompare(a.updatedAt) || b.identity.rootSeq - a.identity.rootSeq)
      .slice(0,20).map(summarizeTask);
    return {ok:true, groupId, taskIsolationMode, tasks};
  }

  private async admission(group:BotGroupConfig, forceInterrupt = false) {
    if (resolveTaskIsolationMode(group) !== "enforced") return;
    if (!this.initialized.has(group.id) && this.deliveryCoordinator.isGroupBusy(group.id))
      throw new BotGroupValidationError("旧回合尚未排空","botgroup_busy",503);
    await this.initializeLedger(group.id);
    const l = this.ledger(group.id);
    const f = await l.read();
    if (Object.values(f.tasks).some(t => t.intents.some(i => i.status === "uncertain"))) {
      if (!forceInterrupt) {
        throw new BotGroupValidationError("存在待核对交付，请核对后强制打断或重置上下文","botgroup_ledger_unavailable",503);
      }
      // 先解除不确定交付，避免满额台账在容量检查时挡住管理员的解锁操作。
      await l.write(current => {
        for (const t of Object.values(current.tasks)) {
          if (t.intents.some(i => i.status === "uncertain") && cancelRecord(t)) t.revision++;
        }
      });
    }
    await l.ensureCapacity();
    return l;
  }

  private async admitNonPreemptiveTask<T>(group:BotGroupConfig, fn:(l?:BotGroupTaskLedger)=>Promise<T>) {
    if (this.sendGroupQueues.has(group.id) || this.humanRoutes.has(group.id)) return;
    return this.enqueueGroupSend(group.id,async()=>{
      const current = await this.store.getGroup(group.id);
      if (this.humanRoutes.has(group.id) || !current?.enabled || current.updatedAt !== group.updatedAt || this.deliveryCoordinator.isGroupBusy(group.id)) return;
      return fn(await this.admission(current));
    });
  }

  private async cancelTask(groupId:string,id:BotGroupTaskId) {
    if (!await this.ledger(groupId).update(id,undefined,cancelRecord)) return false;
    this.deliveryCoordinator.cancelTask(groupId,id);
    for (const [key,owner] of this.owners) {
      const c=this.memberAbortControllers.get(key);
      if (owner.scope.taskId===id && c?.signal===owner.signal) c.abort("schedule_timeout");
    }
    return true;
  }

  private readonly scheduledGenerationsByGroup = new Map<string, number>();
  private readonly botTurnQueues = new Map<string, Promise<unknown>>();
  private readonly workspaceWriteLock = new GroupWorkspaceWriteLock();
  /** 按群追踪研发/运维并发活跃状态与单调 epoch，供非研发越权写守卫判断是否安全自动回退。 */
  private readonly activeImplementerCountByGroup = new Map<string, number>();
  private readonly implementerEpochByGroup = new Map<string, number>();
  private readonly unsubscribeSessionEvents: () => void;
  private scheduleContext?: {
    store: ScheduleStore;
    refreshEngine: () => void;
  };

  private todoBusy(id: string) {
    return this.humanRoutes.has(id) || this.deliveryCoordinator.isGroupBusy(id)
      || this.getEffectiveLiveActivities(id).length > 0;
  }

  private async resolveTodoAttachments(groupId: string, refs: unknown, dispatch: boolean) {
    if (!Array.isArray(refs))
      throw new BotGroupValidationError("附件必须为数组", "botgroup_todo_invalid", 400);
    const ids = new Map<string, string>();
    for (const ref of refs) {
      const id = assertValidAttachmentId(typeof ref?.id === "string" ? ref.id : "");
      if (!ids.has(id)) ids.set(id, dispatch ? ref.originalName : id);
      if (ids.size > MAX_TODO_ATTACHMENTS)
        throw new BotGroupValidationError("每条待办最多添加 5 个附件", "botgroup_todo_too_many_attachments", 400);
    }
    const live: SessionAttachment[] = [];
    const missing: string[] = [];
    if (!ids.size) return { live, missing };
    const dir = this.store.attachmentsDir(groupId);
    const readable = async (file: string) => {
      try {
        if (!(await fs.lstat(file)).isFile()) return false;
        await fs.access(file, fs.constants.R_OK);
        return true;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ENOENT") console.warn("[群待办] 附件不可读", groupId, code);
        return false;
      }
    };
    for (const [id, name] of ids) {
      try {
        const meta = await readBotGroupAttachmentMeta(dir, groupId, id);
        if (!meta || (dispatch && !(await readable(meta.absolutePath)))) {
          if (!dispatch) throw new BotGroupValidationError("找不到该群附件", "botgroup_attachment_not_found", 400);
          missing.push(name);
          continue;
        }
        // 抽取文本属于可选副本，副本失效时仍保留可读的 Office 原件。
        if (dispatch && meta.extractedTextAbsolutePath && !(await readable(meta.extractedTextAbsolutePath))) {
          delete meta.extractedTextAbsolutePath;
          delete meta.extractedTextRelativePath;
          missing.push(name + "（抽取文本）");
        }
        live.push(meta);
      } catch (error) {
        if (!dispatch) throw error;
        console.warn("[群待办] 附件复检失败", groupId, id);
        missing.push(name);
      }
    }
    return { live, missing };
  }

  readonly todos = new BotGroupTodoService({
    resolveAttachments: (id, refs, dispatch) => this.resolveTodoAttachments(id, refs, dispatch),
    store: () => this.store,
    now: () => this.now(),
    busy: id => this.todoBusy(id),
    runtime: async group => {
      const member = group.members.find(m => m.role === "lead");
      const [index, bot] = await Promise.all([
        this.store.getMessageIndex(group.id),
        member && this.taskBotStore.getBot(member.botId),
      ]);
      return {
        enabled: group.enabled,
        lead: member && bot?.enabled ? { id: bot.id, name: bot.name, handle: member.handle } : undefined,
        pending: !!(index.pendingAsk || index.pendingAsks?.length)
          || this.getEffectiveLiveActivities(group.id).some(a => a.status === "waiting_approval"),
        busy: this.todoBusy(group.id),
      };
    },
    tree: g => g.worktreeMode === "direct" ? Promise.resolve(g.workspacePath) : this.getActiveGroupWorktreePath(g),
    broadcast: (id,event) => this.broadcast(id,event),
    append: (id,input) => this.appendAndBroadcastMessage(id,input),
    start: input => {
      this.interruptedChatGroups.delete(input.groupId);
      this.deliveryCoordinator.startChain(input);
    },
    manual: (id,job) => this.enqueueGroupSend(id,job),
    auto: (g,job) => this.admitNonPreemptiveTask(g,job),
    admission: g => this.admission(g),
    ledger: id => this.ledger(id),
  });

  constructor(options: BotGroupServiceOptions) {
    this.store = options.store;
    this.getDeployVerificationMaxHops = options.getDeployVerificationMaxHops ?? (() => DEFAULT_DEPLOY_VERIFICATION_MAX_HOPS);
    this.taskBotStore = options.taskBotStore;
    this.worklog = options.worklog;
    this.sessions = options.sessions;
    this.flushSessions = options.flushSessions;
    this.providers = options.providers;
    this.fetchImpl = options.fetchImpl;
    this.validateWorkspacePath = options.validateWorkspacePath;
    this.memoryBridge = options.memoryBridge;
    this.accountFailover = options.accountFailover;
    this.botGroupActionToolPolicy = options.botGroupActionToolPolicy;
    this.actionSampler = options.botGroupActionRepairEnabled === false ? undefined : options.actionSampler;
    this.botGroupActionToolsEnabled = options.botGroupActionToolsEnabled !== false;
    this.claimMemoryToolCalls = options.claimMemoryToolCalls;
    this.onPushStatus = options.onPushStatus;
    this.onRouterUsage = options.onRouterUsage;
    this.aiDraftFallbackWorkspacePath = options.aiDraftFallbackWorkspacePath;
    this.resolveDefaultSenderName = options.resolveDefaultSenderName;
    this.ensureWorktreeImpl = options.ensureWorktree ?? ensureGroupWorktree;
    this.inspectWorktreeImpl = options.inspectWorktree ?? inspectExistingGroupWorktree;
    this.refreshWorktreeIfCleanImpl = options.refreshWorktreeIfClean ?? refreshGroupWorktreeIfClean;
    this.removeWorktreeImpl = options.removeWorktree ?? removeGroupWorktree;
    this.now = options.now ?? (() => new Date());
    this.aiCommitCoordinator = new BotGroupAiCommitCoordinator(this.now);
    this.concurrencyGate = new BotGroupConcurrencyGate({
      maxPerBotConcurrency: Math.max(1, options.maxPerBotConcurrency ?? BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY),
      maxGlobalConcurrency: Math.max(1, options.maxGlobalConcurrency ?? BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY),
    });
    // 默认不设协作群单轮墙钟硬顶，仅在显式传入正整数时启用超时策略。
    this.maxTurnWallClockMs =
      typeof options.maxTurnWallClockMs === "number" &&
      Number.isInteger(options.maxTurnWallClockMs) &&
      options.maxTurnWallClockMs > 0
        ? options.maxTurnWallClockMs
        : undefined;

    this.deliveryCoordinator = new BotGroupDeliveryCoordinator(
      (ctx) => this.executeDeliveryBatch(ctx),
      this.now,
      (groupId) => {
        this.todos.scheduler.activity(groupId);
        this.taskCallbacks.schedule(groupId);
        void this.memoryBridge?.flushBatchGroup?.(groupId);
      },
      (event) => this.handleAllPassedChain(event),
      (groupId) => this.scheduleLiveBroadcast(groupId),
      (event) => this.handleDeliveryGuardBlocked(event),
    );

    this.unsubscribeSessionEvents = this.sessions.onSessionEvent((msg) => {
      this.handleSessionEvent(msg);
    });

    this.taskBoardStore = new BotGroupTaskBoardStore({
      groupStore: this.store,
      taskBotStore: this.taskBotStore,
      getLiveActivities: (gid, members) => this.getEffectiveLiveActivities(gid, members),
      onBoardChanged: (gid) => {
        this.taskCallbacks.schedule(gid);
        this.broadcast(gid, {
          type: "task_board_changed",
          groupId: gid,
          payload: { groupId: gid },
          at: this.nowIso(),
        });
      },
      now: this.now,
    });
    this.taskCallbacks = new BotGroupTaskCallbacks(this.taskBoardStore, this.store,
      id => this.deliveryCoordinator.isGroupBusy(id) || this.getEffectiveLiveActivities(id).length > 0);
  }

  /** 当本链全部被唤醒成员均输出 [PASS] 且无法继续由 Lead 兜底时，向群公屏补发清晰提示避免静默停摆。 */
  private async handleAllPassedChain(event: BotGroupAllPassedEvent): Promise<void> {
    const group = await this.store.getGroup(event.groupId).catch(() => undefined);
    if (!group) return;
    const names: string[] = [];
    for (const botId of event.passedBotIds) {
      const bot = await this.taskBotStore.getBot(botId).catch(() => undefined);
      names.push(bot?.name?.trim() || botId);
    }
    const namesText = names.length > 0 ? names.join("、") : "相关成员";
    await this.appendAndBroadcastMessage(group.id, {
      senderType: "system",
      senderName: "群聊调度",
      kind: "stage_event",
      content: `本轮接单成员（${namesText}）均已跳过（[PASS]），当前暂无成员直接回应。如需指定人选继续处理，请直接 @对应成员 或补充具体需求。`,
      meta: {
        allPassedFallback: true,
        passedBotIds: event.passedBotIds,
        ...(event.parallelWaveId ? { parallelWaveId: event.parallelWaveId } : {}),
      },
    }).catch(() => undefined);
  }

  private async handleDeliveryGuardBlocked(event: BotGroupDeliveryGuardEvent): Promise<void> {
    if (event.reason === "max_hops" && event.taskId) {
      await this.ledger(event.groupId).update(event.taskId, undefined, (t) => {
        const wave = event.parallelWaveId ? t.waves[event.parallelWaveId] : undefined;
        if (wave && wave.synthesisState !== "settled") {
          wave.synthesisState = "attention";
        }
        if (t.status === "running" || t.status === "waiting_user") {
          t.status = "needs_attention";
          t.attentionReason = "max_hops";
        }
      }).catch(() => undefined);
    }
    await this.appendAndBroadcastMessage(event.groupId, {
      senderType: "system",
      senderName: "群聊调度",
      kind: "stage_event",
      content: `${event.detail} 如需继续，可直接回复你的指示。`,
      meta: {
        autonomousGuard: event.reason,
        generation: event.generation,
        ...(event.taskId ? { taskId: event.taskId } : {}),
        ...(event.parallelWaveId ? { parallelWaveId: event.parallelWaveId } : {}),
      },
    }).catch(() => undefined);
  }

  dispose(): void {
    this.todos.scheduler.dispose();
    this.unsubscribeSessionEvents();
    this.taskBoardStore.dispose();
    for (const controller of this.memberAbortControllers.values()) controller.abort("service_destroy");
    this.memberAbortControllers.clear();
    for (const timer of this.liveThrottleTimers.values()) {
      clearTimeout(timer);
    }
    this.liveThrottleTimers.clear();
  }

  /** 绑定全局调度引擎，使协作群能够承载定时任务并支持群聊内自然语言自调度。 */
  attachScheduleContext(context: {
    store: ScheduleStore;
    refreshEngine: () => void;
  }): void {
    this.scheduleContext = context;
  }

  /** 等待群内全部异步自主协作任务空闲。 */
  async waitForIdle(): Promise<void> {
    while (this.deliveryCoordinator.isAnyBusy()) {
      await this.deliveryCoordinator.waitIdle();
    }
  }

  /**
   * 计划内自重启交接完成回调：
   * 1. 推进 opsBotId 的 lastSeenSeq >= sourceSeq，切断重启后重放旧拍板指令；
   * 2. 向群内投递 1 条结构化重启完成回执；
   * 3. 仅当校验一致、群当前空闲且存在有效运维成员时，派发 1 次带只读护栏的验收回合。
   */
  async handleDeployPendingCompleted(
    record: DeployPendingRecord,
    runtimeInfo: { commitMatched: boolean; runningCommit?: string; newPid: number },
    options?: { autoVerifyTurn?: boolean },
  ): Promise<void> {
    if (!record.groupId) return;
    const group = await this.store.getGroup(record.groupId).catch(() => undefined);
    if (!group) return;

    if (resolveTaskIsolationMode(group) !== "enforced" && record.opsBotId && typeof record.sourceSeq === "number" && record.sourceSeq > 0) {
      const memberSessions = await this.store.getMemberSessions(group.id).catch(() => undefined);
      const prev = memberSessions?.[record.opsBotId];
      if (prev) {
        await this.store.saveMemberSession(group.id, {
          ...prev,
          lastSeenSeq: Math.max(prev.lastSeenSeq, record.sourceSeq),
          updatedAt: this.nowIso(),
        }).catch(() => undefined);
      } else {
        await this.store.saveMemberSession(group.id, {
          botId: record.opsBotId,
          sessionId: "",
          provider: "codex",
          bootstrapHash: "",
          lastSeenSeq: record.sourceSeq,
          turnCount: 0,
          updatedAt: this.nowIso(),
        }).catch(() => undefined);
      }
    }

    const expectedShort = record.targetCommit.slice(0, 8);
    const actualShort = runtimeInfo.runningCommit ? runtimeInfo.runningCommit.slice(0, 8) : "unknown";
    const notice = runtimeInfo.commitMatched
      ? `计划内重启完成：目标提交 ${expectedShort} 已在新进程 PID ${runtimeInfo.newPid} 运行（runningCommit=${actualShort}）。`
      : `重启已完成但加载提交与目标不一致（期望 ${expectedShort}，实际 ${actualShort}，PID ${runtimeInfo.newPid}），已终止自动重试，请运维只读诊断。`;

    let reminder = "";
    if (resolveTaskIsolationMode(group) === "enforced") {
      await this.initializeLedger(group.id);
      const { tasks } = await this.getUnsettledTasksSummary(group.id, record.handoffId);
      const labels: Record<string,string> = {running:"执行中", waiting_user:"待拍板",
        interrupted_by_restart:"重启中断", needs_attention:"待核对"};
      if (tasks.length) reminder = "\n⚠ 其他未完成任务：" + tasks.map(t =>
        "#" + t.rootSeq + " " + (t.waitingSynthesis ? "待汇总" : labels[t.status])).join("、");
    }
    const noticeMsg = await this.appendAndBroadcastMessage(group.id, {
      senderType: "system",
      senderName: "群聊调度",
      kind: "stage_event",
      content: notice + reminder,
      meta: {
        deployHandoff: {
          handoffId: record.handoffId,
          targetCommit: expectedShort,
          ...(runtimeInfo.runningCommit ? { runningCommit: runtimeInfo.runningCommit } : {}),
          newPid: runtimeInfo.newPid,
          commitMatched: runtimeInfo.commitMatched,
        },
      },
    });

    if (
      runtimeInfo.commitMatched
      && options?.autoVerifyTurn !== false
      && record.opsBotId
      && group.enabled !== false
      && group.members.some((m) => m.botId === record.opsBotId)
      && !this.deliveryCoordinator.isGroupBusy(group.id)
    ) {
      const opsBot = await this.taskBotStore.getBot(record.opsBotId).catch(() => undefined);
      if (opsBot && opsBot.enabled !== false) {
        const verifyGuard = `[SYSTEM: DEPLOY_HANDOFF_VERIFIED] 目标提交 ${expectedShort} 已完成计划内重启并运行于 PID ${runtimeInfo.newPid}（runningCommit=${actualShort}）。本轮严禁再次执行 git merge / git push / build / restart，仅做只读运行态与接口验收。`;
        await this.admitNonPreemptiveTask(group,async l=>{
          if (l && Object.values((await l.read()).tasks).some(t=>t.identity.deployHandoffId===record.handoffId)) return;
          const task = await l?.createTask({groupId:group.id,rootSeq:noticeMsg.seq,taskId:`${group.id}:${noticeMsg.seq}`,
            origin:"deploy_verify",deployHandoffId:record.handoffId},[opsBot.id],noticeMsg.id);
          this.deliveryCoordinator.startChain({
          scope:task && deliveryScope(task),
          groupId: group.id,
          senderName: "群聊调度",
          content: `${verifyGuard}验收通过后收口或交棒 Lead。`,
          targetBotIds: [opsBot.id],
          maxHops: this.getDeployVerificationMaxHops(),
          maxPingPongRounds: group.orchestration.maxPingPongRounds ?? BOTGROUP_DEFAULT_PINGPONG_LIMIT,
          handoffInstruction: verifyGuard,
          fanInEnabled: false,
          sourceMessageSeq: noticeMsg.seq,
        });
        });
      }
    }
  }

  private nowIso(): string {
    return this.now().toISOString();
  }

  subscribe(groupId: string, listener: (event: BotGroupStreamEvent) => void): () => void {
    const id = assertValidGroupId(groupId);
    let set = this.streamListeners.get(id);
    if (!set) {
      set = new Set();
      this.streamListeners.set(id, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.streamListeners.delete(id);
      }
    };
  }

  /** 订阅全局轻量群变更通知，供 /ws 与 /console-ws 替代客户端高频全量轮询。 */
  onGroupUpdate(listener: (notice: {
    groupId: string;
    latestSeq: number;
    updatedAt: string;
    reason: string;
  }) => void): () => void {
    this.groupUpdateListeners.add(listener);
    return () => {
      this.groupUpdateListeners.delete(listener);
    };
  }

  private emitGroupUpdate(notice: {
    groupId: string;
    latestSeq: number;
    updatedAt: string;
    reason: string;
  }): void {
    for (const listener of this.groupUpdateListeners) {
      try {
        listener(notice);
      } catch {
        // 单个订阅者异常不影响其他监听者或群主流程。
      }
    }
  }

  private broadcast(groupId: string, event: BotGroupStreamEvent): void {
    if (["message", "live", "ask_updated", "group"].includes(event.type)) this.todos.scheduler.activity(groupId);
    if (event.type === "message" && typeof event.seq === "number") {
      this.latestSeqByGroup.set(groupId, event.seq);
    } else if (event.type === "group" && event.payload && typeof event.payload === "object") {
      const stats = (event.payload as { stats?: { latestSeq?: unknown } }).stats;
      if (typeof stats?.latestSeq === "number") {
        this.latestSeqByGroup.set(groupId, stats.latestSeq);
      }
    }
    const listeners = this.streamListeners.get(groupId);
    if (listeners && listeners.size > 0) {
      for (const listener of listeners) {
        try {
          listener(event);
        } catch {
          // 单个客户端断开不影响其他订阅者。
        }
      }
    }
    if (event.type !== "ping") {
      const latestSeq = typeof event.seq === "number"
        ? event.seq
        : (this.latestSeqByGroup.get(groupId) ?? 0);
      this.emitGroupUpdate({
        groupId,
        latestSeq,
        updatedAt: event.at,
        reason: event.type,
      });
    }
  }

  private readonly worktreeCleanups = new Map<string, Promise<void>>();

  async withIdleWorktree(id: string, work: () => Promise<void>): Promise<void> {
    if (this.worktreeCleanups.has(id) || this.humanRoutes.has(id) || this.sendGroupQueues.has(id) || this.getEffectiveLiveActivities(id).length
      || this.activeImplementerCountByGroup.has(id) || [...this.botTurnQueues.keys()].some(key => key.startsWith(id + ":"))) return;
    const job = Promise.resolve().then(work);
    this.worktreeCleanups.set(id, job);
    try { await job; } finally { this.worktreeCleanups.delete(id); }
  }

  private getEffectiveLiveActivities(groupId: string, members?: readonly BotGroupMemberPublicView[]) {
    return buildEffectiveLiveActivities(
      groupId,
      this.liveActivitiesByGroup.get(groupId)?.values() ?? [],
      this.deliveryCoordinator.getQueuedSummary(groupId),
      members,
    );
  }

  private pushGroupDetail(activities: readonly BotGroupLiveMemberActivity[], groupName?: string): PushDetail {
    const active = activities.filter(a => a.status !== "queued");
    const waiting = active.filter(a => a.status === "waiting_approval");
    const activity = waiting[0] ?? active.find(a => a.status === "running") ?? active[0] ?? activities[0];
    const steps = activity?.plan?.steps ?? [];
    const current = steps.find(step => step.status === "inProgress") ?? steps.find(step => step.status === "pending");
    const done = steps.filter(step => step.status === "completed").length;
    return {
      groupName,
      activeWorkers: active.length,
      pendingCount: waiting.length,
      memberName: activity?.botName,
      ...(steps.length && steps.length <= 512 ? { stepCurrent: done, stepTotal: steps.length } : {}),
      stepSummary: current ? done + "/" + steps.length + " · " + current.step : activity?.label,
    };
  }

  private scheduleLiveBroadcast(groupId: string): void {
    if (this.liveThrottleTimers.has(groupId)) return;
    const timer = setTimeout(() => {
      this.liveThrottleTimers.delete(groupId);
      const activities = this.getEffectiveLiveActivities(groupId);
      // 拍板未解决前不能用成员退场的空快照结束锁屏卡片。
      if (!this.pendingPushAsks.has(groupId)) {
        const waiting = activities.some(a => a.status === "waiting_approval");
        if (activities.length || !this.deliveryCoordinator.isGroupBusy(groupId)) {
          this.onPushStatus?.(groupId, waiting ? "waiting_approval" : activities.length ? "running" : "completed",
            this.pushGroupDetail(activities));
        }
      }
      this.broadcast(groupId, {
        type: "live",
        groupId,
        payload: { liveActivities: activities },
        at: this.nowIso(),
      });
    }, LIVE_THROTTLE_MS);
    timer.unref?.();
    this.liveThrottleTimers.set(groupId, timer);
  }

  private setLiveActivity(groupId: string, key: string, activity: BotGroupLiveMemberActivity | undefined, groupName?: string): void {
    let map = this.liveActivitiesByGroup.get(groupId);
    if (!activity) {
      map?.delete(key);
      if (map && map.size === 0) this.liveActivitiesByGroup.delete(groupId);
      this.scheduleLiveBroadcast(groupId);
      return;
    }
    if (!map) {
      map = new Map();
      this.liveActivitiesByGroup.set(groupId, map);
    }
    const starting = activity.status === "running" && map.get(key)?.status !== "running";
    map.set(key, activity);
    if (starting && !this.pendingPushAsks.has(groupId)) {
      // 短任务可能在首次节流广播前已结束，开始事件立即通知。
      const detail = this.pushGroupDetail(this.getEffectiveLiveActivities(groupId), groupName);
      this.onPushStatus?.(groupId, detail.pendingCount ? "waiting_approval" : "running", detail);
    }
    this.scheduleLiveBroadcast(groupId);
  }

  private handleSessionEvent(message: ServerMessage): void {
    const rec = message as unknown as Record<string, unknown>;
    const payload = rec.payload && typeof rec.payload === "object"
      ? (rec.payload as Record<string, unknown>)
      : undefined;
    const sessionId = typeof rec.sessionId === "string"
      ? rec.sessionId
      : typeof payload?.sessionId === "string"
        ? payload.sessionId
        : (rec.session && typeof (rec.session as Record<string, unknown>).id === "string"
          ? String((rec.session as Record<string, unknown>).id)
          : undefined);
    if (!sessionId) return;

    const binding = this.activeBindingsBySessionId.get(sessionId);
    if (!binding) return;

    const stagePendingProgress = (rawText: string, itemId?: string): void => {
      if (binding.isCancelled?.() || this.interruptedChatGroups.has(binding.groupId)) return;
      const cleaned = sanitizeProgressText(rawText);
      if (!cleaned) return;
      const fp = buildProgressTextFingerprint(cleaned);
      if (binding.publishedProgressHashes?.has(fp)) return;
      binding.pendingProgressText = cleaned;
      binding.pendingProgressItemId = itemId;
    };

    const flushPendingProgress = (): void => {
      const content = binding.pendingProgressText;
      if (!content) return;
      binding.pendingProgressText = undefined;
      binding.pendingProgressItemId = undefined;
      if (binding.isCancelled?.() || this.interruptedChatGroups.has(binding.groupId)) return;
      const count = binding.progressCount ?? 0;
      if (count >= MAX_PROGRESS_MESSAGES_PER_TURN) return;
      const fp = buildProgressTextFingerprint(content);
      const hashes = binding.publishedProgressHashes ?? (binding.publishedProgressHashes = new Set<string>());
      if (hashes.has(fp)) return;
      hashes.add(fp);
      binding.progressCount = count + 1;

      // 通过每会话串行 Promise 链保证异步 NDJSON 落盘严格有序，并在回合结束发送最终答复前排空。
      const prevQueue = binding.progressPublishQueue ?? Promise.resolve();
      binding.progressPublishQueue = prevQueue
        .catch(() => undefined)
        .then(async () => {
          if (binding.isCancelled?.() || this.interruptedChatGroups.has(binding.groupId)) return;
          await this.appendAndBroadcastMessage(binding.groupId, {
            senderType: "bot",
            senderBotId: binding.botId,
            senderName: binding.botName || binding.botId,
            ...(binding.botRole ? { senderRole: binding.botRole } : {}),
            ...(binding.botModel ? { senderModel: binding.botModel } : {}),
            ...(binding.botReasoningEffort ? { senderReasoningEffort: binding.botReasoningEffort } : {}),
            ...(binding.botAvatar ? { senderAvatar: binding.botAvatar } : {}),
            kind: "bot_progress",
            mentions: [],
            content,
            meta: {
              progress: true,
              sessionId,
              ...(binding.sourceMessageSeqs && binding.sourceMessageSeqs.length > 0
                ? { sourceMessageSeqs: binding.sourceMessageSeqs }
                : {}),
            },
          });
        })
        .catch(() => undefined);
    };

    // 实时捕获本轮产出的 agentMessage 终态事件，作为长会话续聊提取回答的第一数据源。
    if (
      message.type === "session-output"
      && message.payload.eventType === "item/completed"
      && message.payload.jsonPayload?.item
      && typeof message.payload.jsonPayload.item === "object"
      && !Array.isArray(message.payload.jsonPayload.item)
      && (message.payload.jsonPayload.item as Record<string, unknown>).type === "agentMessage"
    ) {
      const itemRecord = message.payload.jsonPayload.item as Record<string, unknown>;
      const captured = binding.capturedAgentMessages ?? (binding.capturedAgentMessages = []);
      captured.push({
        sequence: captured.length + 1,
        timestamp: message.timestamp ?? this.nowIso(),
        message,
      } as SessionTimelineEntry);
      if (captured.length > MAX_CAPTURED_AGENT_MESSAGES_PER_TURN) {
        captured.shift();
      }
      if (itemRecord.phase === "final_answer") {
        binding.pendingProgressText = undefined;
        binding.pendingProgressItemId = undefined;
      } else if (typeof itemRecord.text === "string") {
        stagePendingProgress(
          itemRecord.text,
          typeof itemRecord.id === "string" ? itemRecord.id : undefined,
        );
      }
    }

    if (
      message.type === "session-output"
      && (message.payload.eventType === "item/started"
        || message.payload.eventType === "item/updated"
        || message.payload.eventType === "item/completed")
      && (message.payload.jsonPayload?.item
        ?? message.payload.jsonPayload)
    ) {
      const itemRecord = message.payload.jsonPayload?.item as Record<string, unknown> | undefined;
      const itemType = String(
        itemRecord?.type
          ?? (message.payload.jsonPayload as Record<string, unknown> | undefined)?.itemType
          ?? "",
      );
      if (PROGRESS_TOOL_ITEM_TYPES.has(itemType)) {
        binding.toolCallCount = (binding.toolCallCount ?? 0) + 1;
        flushPendingProgress();
      }
    }

    if (message.type === "session-timeline" && Array.isArray(message.payload?.items)) {
      for (const tlItem of message.payload.items) {
        if (tlItem.kind === "assistant-message" && tlItem.status === "completed" && tlItem.text) {
          stagePendingProgress(tlItem.text, tlItem.itemId);
        } else if (tlItem.kind === "tool-call") {
          flushPendingProgress();
        }
      }
    }

    if (
      message.type === "session-output"
      && message.payload.eventType === "thread/tokenUsage/updated"
    ) {
      const capturedUsage = binding.capturedTokenUsageEvents ?? (binding.capturedTokenUsageEvents = []);
      capturedUsage.push({
        sequence: capturedUsage.length + 1,
        timestamp: message.timestamp ?? this.nowIso(),
        message,
      } as SessionTimelineEntry);
      if (capturedUsage.length > MAX_CAPTURED_AGENT_MESSAGES_PER_TURN) {
        capturedUsage.shift();
      }
    }

    if (message.type === "session-plan-updated") {
      const snapshot = toPlanSnapshot(message.payload, message.timestamp || this.nowIso());
      if (snapshot) {
        binding.latestPlan = snapshot;
      } else {
        delete binding.latestPlan;
      }
    }

    const current = this.liveActivitiesByGroup.get(binding.groupId)?.get(binding.activityKey);
    if (!current) return;

    const approvalEvent = extractApprovalEventFromServerMessage(message);
    if (approvalEvent?.kind === "requested") {
      const approval = approvalEvent.approval;
      const summary = approval.summary || approval.reason || approval.command || "需要人工审批的敏感操作";
      current.status = "waiting_approval";
      current.label = `等待人工审批：${summary}`;
      current.pendingApproval = {
        id: approval.id,
        sessionId: approval.sessionId || sessionId,
        summary,
        ...(approval.reason ? { reason: approval.reason } : {}),
        ...(Array.isArray(approval.permissionMetadata?.allowedDecisions)
          ? { allowedDecisions: approval.permissionMetadata.allowedDecisions.map(String) }
          : {}),
        ...(approval.createdAt ? { createdAt: approval.createdAt } : {}),
      };
      current.updatedAt = this.nowIso();
      this.scheduleLiveBroadcast(binding.groupId);
      return;
    }

    if (approvalEvent?.kind === "resolved") {
      delete current.pendingApproval;
      if (current.pendingInput) {
        current.status = "waiting_input";
        current.label = `等待你回答：${current.pendingInput.summary}`;
      } else {
        current.status = "running";
        current.label = "审批已处理，继续执行中…";
      }
      current.updatedAt = this.nowIso();
      this.scheduleLiveBroadcast(binding.groupId);
      return;
    }

    const inputEvent = extractInputEventFromServerMessage(message);
    if (inputEvent?.kind === "requested") {
      if (inputEvent.request.status === "pending") {
        const sanitized = sanitizePendingInputRequest(inputEvent.request);
        current.status = "waiting_input";
        current.label = `等待你回答：${sanitized.summary || "请补充确认信息"}`;
        current.pendingInput = sanitized;
        current.updatedAt = this.nowIso();
        this.scheduleLiveBroadcast(binding.groupId);
      }
      return;
    }

    if (inputEvent?.kind === "resolved") {
      if (current.pendingInput?.id === inputEvent.request.id) {
        delete current.pendingInput;
        if (current.pendingApproval) {
          current.status = "waiting_approval";
          current.label = `等待人工审批：${current.pendingApproval.summary}`;
        } else if (current.status === "waiting_input") {
          current.status = "running";
          current.label = "问题已回答，继续执行中…";
        }
        current.updatedAt = this.nowIso();
        this.scheduleLiveBroadcast(binding.groupId);
      }
      return;
    }

    if (applyServerMessageToLiveActivity(current, message, this.nowIso())) {
      this.scheduleLiveBroadcast(binding.groupId);
    }
  }

  private async resolveMemberBot(group: BotGroupConfig, botId: string): Promise<ResolvedGroupBot | undefined> {
    const member = group.members.find((m) => m.botId === botId);
    if (!member) return undefined;
    const bot = await this.taskBotStore.getBot(botId);
    if (!bot || !bot.enabled) return undefined;
    const coreFiles = await this.taskBotStore.readCoreFiles(botId);
    const knowledgeFiles = await this.taskBotStore.listKnowledgeFiles(botId);
    return {
      member,
      bot,
      botHomeDir: this.taskBotStore.botDir(botId),
      coreFiles,
      knowledgeFiles,
    };
  }

  private async buildPublicView(
    group: BotGroupConfig,
    context?: {
      skillCatalog?: TaskBotAvailableSkill[];
      botsById?: ReadonlyMap<string, TaskBotConfig | undefined>;
    },
  ): Promise<BotGroupPublicView> {
    const missingBotIds: string[] = [];
    const seenMissingBotIds = new Set<string>();
    for (const member of group.members) {
      if (context?.botsById?.has(member.botId) || seenMissingBotIds.has(member.botId)) continue;
      seenMissingBotIds.add(member.botId);
      missingBotIds.push(member.botId);
    }

    const boundWorkspace = group.workspacePath?.trim();
    const worktreeMode = group.worktreeMode ?? "isolated";

    const [skillCatalog, fetchedBots, index, inspectedWorktree] = await Promise.all([
      context?.skillCatalog !== undefined
        ? Promise.resolve(context.skillCatalog)
        : listAvailableTaskBotSkills().catch(() => [] as TaskBotAvailableSkill[]),
      missingBotIds.length > 0
        ? mapWithConcurrency(missingBotIds, 12, async (botId) => [
            botId,
            await this.taskBotStore.getBot(botId),
          ] as const)
        : Promise.resolve([] as ReadonlyArray<readonly [string, TaskBotConfig | undefined]>),
      this.store.getMessageIndex(group.id),
      boundWorkspace && worktreeMode === "isolated"
        ? this.inspectWorktreeImpl({
            groupId: group.id,
            repoWorkspacePath: boundWorkspace,
            worktreesRoot: this.store.worktreesDirForGroup(group.id),
          }).catch(() => ({ active: false as const }))
        : Promise.resolve(undefined),
    ]);

    const fetchedBotsMap = fetchedBots.length > 0 ? new Map(fetchedBots) : undefined;
    const members: BotGroupMemberPublicView[] = [];
    for (const member of group.members) {
      const bot = context?.botsById?.has(member.botId)
        ? context.botsById.get(member.botId)
        : fetchedBotsMap?.get(member.botId);
      if (!bot) {
        members.push({
          ...member,
          name: member.handle,
          description: "",
          skills: [],
          available: false,
          unavailableReason: "关联的智能体已被删除",
        });
        continue;
      }
      const effectiveReasoningEffort = resolveBotEffectiveReasoningEffort({
        botEffort: bot.reasoningEffort,
        provider: bot.provider,
        model: bot.model,
        providerConfigId: bot.providerConfigId,
      });
      members.push({
        ...member,
        name: bot.name,
        description: bot.description,
        avatar: bot.avatar,
        skills: enrichTaskBotSkills(bot.skills, skillCatalog),
        provider: bot.provider,
        providerConfigId: bot.providerConfigId,
        model: bot.model,
        ...(effectiveReasoningEffort ? { reasoningEffort: effectiveReasoningEffort } : {}),
        canSteer: providerCapabilitiesForSessionProvider(bot.provider).actions.steer,
        available: bot.enabled,
        ...(bot.enabled ? {} : { unavailableReason: "关联的智能体已停用" }),
      });
    }

    // 当 Lead 与所有可用 Dev 使用完全相同 provider+model 时给出友好建议。
    const leadView = members.find((m) => m.role === "lead" && m.available);
    const devViews = members.filter((m) => m.role === "dev" && m.available);
    let diversityHint: string | undefined;
    if (leadView && devViews.length > 0) {
      const leadSig = `${leadView.provider ?? ""}:${leadView.model ?? ""}`;
      if (devViews.every((d) => `${d.provider ?? ""}:${d.model ?? ""}` === leadSig)) {
        diversityHint = "当前 Lead 与开发成员使用同一模型，建议为开发与审计选用不同模型以提升盲区覆盖面。";
      }
    }

    const scheduleSummary = this.scheduleContext
      ? this.scheduleContext.store.summarizeTargetSchedules({ groupId: group.id })
      : undefined;

    const liveStats = summarizeGroupLiveActivities(this.getEffectiveLiveActivities(group.id, members));

    let worktreeView: BotGroupPublicView["worktree"];
    if (boundWorkspace) {
      if (worktreeMode === "isolated") {
        const inspected = inspectedWorktree ?? ({ active: false as const });
        worktreeView = {
          mode: "isolated",
          active: inspected.active,
          ...(inspected.active && inspected.workspacePath ? { path: inspected.workspacePath } : {}),
          ...(inspected.active && inspected.gitBranch ? { branch: inspected.gitBranch } : {}),
        };
      } else {
        worktreeView = { mode: "direct", active: false };
      }
    }

    const pendingAsks = index.pendingAsks ?? [];
    const pendingAsk = pendingAsks.length > 0 || Boolean(index.pendingAsk);
    const pendingAskQuestion = pendingAsk
      ? (pendingAsks.at(-1)?.question ?? index.pendingAskQuestion)
      : undefined;

    return {
      ...group,
      ...(boundWorkspace ? { worktreeMode } : {}),
      members,
      stats: {
        messageCount: index.totalCount,
        latestSeq: index.latestSeq,
        ...(index.lastMessagePreview ? { lastMessagePreview: index.lastMessagePreview } : {}),
        ...(index.lastMessageSenderName ? { lastMessageSenderName: index.lastMessageSenderName } : {}),
        ...(index.lastMessageAt ? { lastMessageAt: index.lastMessageAt } : {}),
        ...liveStats,
        pendingAsk,
        ...(pendingAskQuestion ? { pendingAskQuestion } : {}),
        pendingAskCount: pendingAsks.length,
        pendingAsks,
      },
      ...(scheduleSummary ? { scheduleSummary } : {}),
      ...(worktreeView ? { worktree: worktreeView } : {}),
      ...(diversityHint ? { diversityHint } : {}),
    };
  }

  /** 启动时按持久化绑定补标旧会话，每次只读取一个群，避免高频事件扫描磁盘。 */
  async restoreGroupOrigins(): Promise<void> {
    for (const group of await this.store.listGroups()) {
      const bindings = await this.store.getMemberSessions(group.id);
      const history = await this.store.getMemberSessionHistory(group.id);
      for (const item of [...Object.values(bindings), ...history]) {
        const session = item?.sessionId && this.sessions.getSessionById(item.sessionId);
        if (session && !session.internalOrigin) this.sessions.markSessionInternalOrigin?.(session.id, "botgroup");
      }
    }
  }

  async ownsGroupSession(groupId: string, sessionId: string): Promise<boolean> {
    if (this.sessions.getSessionById(sessionId)?.internalOrigin !== "botgroup") return false;
    const group = await this.store.getGroup(assertValidGroupId(groupId));
    if (!group) return false;
    const binding = this.activeBindingsBySessionId.get(sessionId);
    if (binding) return binding.groupId === groupId;
    const current = await this.store.getMemberSessions(groupId);
    if (Object.values(current).some(item => item?.sessionId === sessionId)) return true;
    return (await this.store.getMemberSessionHistory(groupId)).some(item => item.sessionId === sessionId);
  }

  async listGroups(): Promise<BotGroupPublicView[]> {
    const groups = await this.store.listGroups();
    if (groups.length === 0) return [];

    // 单次请求内去重预加载全部成员小助手配置与技能目录，消除跨群/跨成员的 N+1 磁盘读取。
    const uniqueBotIds: string[] = [];
    const seenBotIds = new Set<string>();
    for (const group of groups) {
      for (const member of group.members) {
        if (seenBotIds.has(member.botId)) continue;
        seenBotIds.add(member.botId);
        uniqueBotIds.push(member.botId);
      }
    }

    const botsById = new Map<string, TaskBotConfig | undefined>();
    const [skillCatalog] = await Promise.all([
      listAvailableTaskBotSkills().catch(() => [] as TaskBotAvailableSkill[]),
      mapWithConcurrency(uniqueBotIds, 16, async (botId) => {
        const bot = await this.taskBotStore.getBot(botId);
        botsById.set(botId, bot);
      }),
    ]);

    const views = await mapWithConcurrency(groups, 16, (g) =>
      this.buildPublicView(g, { skillCatalog, botsById }),
    );
    views.sort((a, b) => {
      const diff = resolveGroupActivityTimestampMs(b) - resolveGroupActivityTimestampMs(a);
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });
    return views;
  }

  async getGroup(groupId: string): Promise<BotGroupPublicView | undefined> {
    const group = await this.store.getGroup(groupId);
    if (!group) return undefined;
    return this.buildPublicView(group);
  }

  /** 返回当前内存中活跃群成员会话的只读归属快照（O(1) 无磁盘 I/O，供插件遥测关联使用）。 */
  getActiveSessionAttributions(): Array<{
    sessionId: string;
    groupId: string;
    botId: string;
    botName: string;
    botRole?: BotGroupRole;
  }> {
    const list: Array<{
      sessionId: string;
      groupId: string;
      botId: string;
      botName: string;
      botRole?: BotGroupRole;
    }> = [];
    for (const [sessionId, binding] of this.activeBindingsBySessionId.entries()) {
      list.push({
        sessionId,
        groupId: binding.groupId,
        botId: binding.botId,
        botName: binding.botName,
        ...(binding.botRole ? { botRole: binding.botRole } : {}),
      });
    }
    return list;
  }

  /**
   * 供桌面小组件与 ESP32 看板使用的轻量只读群摘要快照：
   * 仅读取内存态实时活动与消息索引（跳过 skills 目录与 git worktree 子进程），避免高频轮询带来额外开销。
   */
  async getWidgetGroupSnapshots(): Promise<Array<{
    id: string;
    name: string;
    enabled: boolean;
    activeWorkerCount: number;
    activeWorkerSummary?: string;
    waitingApprovalCount: number;
    waitingApprovalSummary?: string;
    pendingAsk: boolean;
    pendingAskQuestion?: string;
    lastMessagePreview?: string;
    lastMessageSenderName?: string;
    lastActivityAt?: string;
    activeBotIds: string[];
  }>> {
    const groups = await this.store.listGroups();
    return Promise.all(groups.map(async (group) => {
      const liveActivities = [...(this.liveActivitiesByGroup.get(group.id)?.values() ?? [])];
      const waitingApprovals = liveActivities.filter((a) => a.status === "waiting_approval");
      const waitingApprovalCount = waitingApprovals.length;
      const activeWorkerCount = liveActivities.length;
      const activeBotIds = [...new Set(liveActivities.map((a) => a.botId))];

      const waitingApprovalSummary = waitingApprovalCount > 0
        ? `待审批：${waitingApprovals[0]!.botName} 请求敏感操作`
        : undefined;
      const activeWorkerSummary = activeWorkerCount === 1
        ? `${liveActivities[0]!.botName}${liveActivities[0]!.label ? ` · ${liveActivities[0]!.label}` : " 正在处理…"}`
        : activeWorkerCount > 1
          ? `${liveActivities.slice(0, 2).map((a) => a.botName).join("、")} 等 ${activeWorkerCount} 位协作中`
          : undefined;

      const index = await this.store.getMessageIndex(group.id).catch(() => ({
        totalCount: 0,
        latestSeq: 0,
        lastMessagePreview: undefined,
        lastMessageSenderName: undefined,
        lastMessageAt: undefined,
        pendingAsk: false,
        pendingAskQuestion: undefined,
        pendingAsks: [] as BotGroupPendingAskItem[],
      }));

      const pendingAsks = index.pendingAsks ?? [];
      const pendingAsk = pendingAsks.length > 0 || Boolean(index.pendingAsk);
      const pendingAskQuestion = pendingAsk
        ? (pendingAsks.at(-1)?.question ?? index.pendingAskQuestion)
        : undefined;

      const liveLatestMs = liveActivities.reduce((max, item) => {
        const ms = Date.parse(item.updatedAt);
        return Number.isFinite(ms) ? Math.max(max, ms) : max;
      }, 0);
      const indexLatestMs = index.lastMessageAt ? Date.parse(index.lastMessageAt) : 0;
      const updatedMs = Date.parse(group.updatedAt);
      const bestMs = Math.max(
        liveLatestMs,
        Number.isFinite(indexLatestMs) ? indexLatestMs : 0,
        Number.isFinite(updatedMs) ? updatedMs : 0,
      );

      return {
        id: group.id,
        name: group.name,
        enabled: group.enabled,
        activeWorkerCount,
        ...(activeWorkerSummary ? { activeWorkerSummary } : {}),
        waitingApprovalCount,
        ...(waitingApprovalSummary ? { waitingApprovalSummary } : {}),
        pendingAsk,
        ...(pendingAskQuestion ? { pendingAskQuestion } : {}),
        ...(index.lastMessagePreview ? { lastMessagePreview: index.lastMessagePreview } : {}),
        ...(index.lastMessageSenderName ? { lastMessageSenderName: index.lastMessageSenderName } : {}),
        ...(bestMs > 0 ? { lastActivityAt: new Date(bestMs).toISOString() } : {}),
        activeBotIds,
      };
    }));
  }

  private async validateMemberBotsExist(members: CreateBotGroupInput["members"]): Promise<void> {
    for (const item of members) {
      const botId = String(item?.botId ?? "").trim().toLowerCase();
      if (!botId) continue;
      const bot = await this.taskBotStore.getBot(botId);
      if (!bot) {
        throw new BotGroupValidationError(`成员智能体 ${botId} 不存在`, "botgroup_member_bot_not_found", 404);
      }
    }
  }

  async createGroup(input: CreateBotGroupInput): Promise<BotGroupPublicView> {
    if (input.workspacePath?.trim()) {
      this.validateWorkspacePath?.(input.workspacePath.trim());
    }
    await this.validateMemberBotsExist(input.members);
    const created = await this.store.createGroup(input, this.nowIso());
    this.latestSeqByGroup.set(created.id, 0);
    const view = await this.buildPublicView(created);
    this.emitGroupUpdate({
      groupId: created.id,
      latestSeq: 0,
      updatedAt: created.updatedAt,
      reason: "group",
    });
    return view;
  }

  async generateAiDraft(input: {
    prompt: string;
    workspacePath?: string;
    preferReuseExisting?: boolean;
    maxNewBots?: number;
    selection?: AiDraftModelSelection;
    signal?: AbortSignal;
    fastTimeoutMs?: number;
    fallbackTimeoutMs?: number;
  }): Promise<BotGroupAiDraftResponse> {
    if (input.workspacePath?.trim()) {
      this.validateWorkspacePath?.(path.normalize(input.workspacePath.trim()));
    }
    return await generateBotGroupAiDraft({
      prompt: input.prompt,
      workspacePath: input.workspacePath,
      preferReuseExisting: input.preferReuseExisting,
      maxNewBots: input.maxNewBots,
      selection: input.selection,
      providers: this.providers ?? { list: () => [], get: () => undefined },
      sessions: this.sessions,
      taskBotStore: this.taskBotStore,
      signal: input.signal,
      fetchImpl: this.fetchImpl,
      onUsage: this.onRouterUsage,
      fallbackWorkspacePath: this.aiDraftFallbackWorkspacePath,
      fastTimeoutMs: input.fastTimeoutMs,
      fallbackTimeoutMs: input.fallbackTimeoutMs,
    });
  }

  async commitAiGroup(input: CommitBotGroupAiInput): Promise<BotGroupAiCommitResponse> {
    return await this.aiCommitCoordinator.commit(input, {
      taskBotStore: this.taskBotStore,
      listGroupsCount: async () => (await this.store.listGroups()).length,
      createGroup: (groupInput) => this.createGroup(groupInput),
      validateWorkspacePath: this.validateWorkspacePath,
    });
  }

  async updateGroup(groupId: string, input: UpdateBotGroupInput): Promise<BotGroupPublicView> {
    if (typeof input.workspacePath === "string" && input.workspacePath.trim()) {
      this.validateWorkspacePath?.(input.workspacePath.trim());
    }
    if (input.members) {
      await this.validateMemberBotsExist(input.members);
    }
    const previous = await this.store.getGroup(groupId);
    if (previous && input.orchestration?.taskIsolationMode && input.orchestration.taskIsolationMode !== resolveTaskIsolationMode(previous)) {
      if (this.humanRoutes.has(groupId) || this.sendGroupQueues.has(groupId) || this.deliveryCoordinator.isGroupBusy(groupId))
        throw new BotGroupValidationError("切换模式前请等待任务排空","botgroup_busy",409);
      if (resolveTaskIsolationMode(previous)==="enforced") {
        await this.initializeLedger(groupId);
        if (Object.values((await this.ledger(groupId).read()).tasks).some(t=>
          t.pendingAskSeqs.length || t.intents.some(inFlight) || t.callback?.status==="pending_delivery" ||
          ["running","interrupted_by_restart","needs_attention"].includes(t.status)))
          throw new BotGroupValidationError("存在待核对任务","botgroup_busy",409);
      }
      if (input.orchestration.taskIsolationMode==="enforced") await this.initializeLedger(groupId);
    }
    const updated = await this.store.updateGroup(groupId, input, this.nowIso());
    if (previous && previous.workspacePath !== updated.workspacePath) {
      this.memoryBridge?.notifyAuthScopeChanged?.();
    }
    const view = await this.buildPublicView(updated);
    await this.todos.refreshGroup(updated).catch(() => console.warn("待办调度更新失败", updated.id));
    this.broadcast(updated.id, { type: "group", groupId: updated.id, payload: view, at: this.nowIso() });
    return view;
  }

  async getGlobalSettings(): Promise<BotGroupGlobalSettings> {
    return this.store.getGlobalSettings();
  }

  async updateGlobalSettings(
    input: UpdateBotGroupGlobalSettingsInput,
  ): Promise<BotGroupGlobalSettings> {
    const providerId = input.autoRouteProviderConfigId?.trim();
    if (providerId && this.providers) {
      const provider = this.providers.get(providerId);
      if (!provider) {
        throw new BotGroupValidationError(
          `找不到指定的模型源配置（${providerId}）`,
          "botgroup_invalid_auto_route_provider",
          400,
        );
      }
      if (!provider.enabled) {
        throw new BotGroupValidationError(
          `所选模型源「${provider.displayName || provider.id}」未启用`,
          "botgroup_disabled_auto_route_provider",
          400,
        );
      }
    }
    const settings = await this.store.saveGlobalSettings(input, this.nowIso());
    this.concurrencyGate.setLimits({
      maxPerBotConcurrency: settings.maxPerBotConcurrency,
      maxGlobalConcurrency: settings.maxGlobalConcurrency,
    });
    return settings;
  }

  async deleteGroup(groupId: string): Promise<boolean> {
    const id = assertValidGroupId(groupId);
    const existing = await this.store.getGroup(id);
    if (!existing) return false;
    // 中断会解除内存绑定，先记录尚未来得及写入历史索引的成员与汇总会话。
    const owned = new Set<string>();
    for (const [sid, binding] of this.activeBindingsBySessionId) {
      if (binding.groupId === id) owned.add(sid);
    }
    await this.interruptGroup(id, { reason: "delete_group" });
    const sessionIds = async (groupId: string) => {
      const [current, history] = await Promise.all([
        this.store.getMemberSessions(groupId), this.store.getMemberSessionHistory(groupId),
      ]);
      return [...Object.values(current), ...history].map(item => item?.sessionId).filter(Boolean);
    };
    for (const sid of await sessionIds(id)) owned.add(sid);
    // 只在删群低频路径核对归属，异常重复绑定的会话保留。
    if (owned.size) {
      for (const other of await this.store.listGroups()) {
        if (other.id !== id) for (const sid of await sessionIds(other.id)) owned.delete(sid);
      }
    }
    await Promise.all([`group:${id}`, ...existing.members.map(m => `${id}:${m.botId}`)]
      .map(key => this.memoryBridge?.flushNativeSession?.(key)));
    if (existing?.workspacePath) {
      await this.removeWorktreeImpl({
        groupId: id,
        repoWorkspacePath: existing.workspacePath,
        worktreesRoot: this.store.worktreesDirForGroup(id),
      }).catch(() => undefined);
    }
    const deleted = await this.store.deleteGroup(id);
    if (deleted) {
      this.todos.scheduler.stop(id);
      for (const sid of owned) {
        const active = this.activeBindingsBySessionId.get(sid);
        if (active && active.groupId !== id) continue;
        if (this.sessions.getSessionById(sid)?.internalOrigin === "botgroup") {
          this.sessions.deleteSession?.(sid);
        }
      }
      if (owned.size) await this.flushSessions?.();
      this.initialized.delete(id);
      this.taskBoardStore.evictGroupCache(id);
      this.latestSeqByGroup.delete(id);
      this.emitGroupUpdate({
        groupId: id,
        latestSeq: 0,
        updatedAt: this.nowIso(),
        reason: "deleted",
      });
    }
    return deleted;
  }

  /** 纯只读获取群当前已激活的共享隔离工作树目录（未启用或未创建时返回 undefined），供群文件浏览与链接解析复用。 */
  async getActiveGroupWorktreePath(group: BotGroupConfig): Promise<string | undefined> {
    const bound = group.workspacePath?.trim();
    if (!bound || (group.worktreeMode ?? "isolated") !== "isolated") {
      return undefined;
    }
    const inspected = await this.inspectWorktreeImpl({
      groupId: group.id,
      repoWorkspacePath: bound,
      worktreesRoot: this.store.worktreesDirForGroup(group.id),
    }).catch(() => ({ active: false as const }));
    return inspected.active ? inspected.workspacePath : undefined;
  }

  async getTimeline(
    groupId: string,
    query: { beforeSeq?: number; afterSeq?: number; aroundSeq?: number; limit?: number } = {},
  ): Promise<BotGroupTimelineResponse> {
    const group = await this.store.getGroup(groupId);
    if (!group) {
      throw new BotGroupValidationError(`研发群 ${groupId} 不存在`, "botgroup_not_found", 404);
    }
    const [view, page] = await Promise.all([
      this.buildPublicView(group),
      this.store.queryMessages(group.id, query),
    ]);
    this.latestSeqByGroup.set(group.id, page.latestSeq);
    return {
      group: view,
      messages: page.messages,
      latestSeq: page.latestSeq,
      hasMore: page.hasMore,
      ...(page.targetFound !== undefined ? { targetFound: page.targetFound } : {}),
      liveActivities: this.getEffectiveLiveActivities(group.id, view.members),
    };
  }

  async getTaskBoard(query: {
    groupId?: string;
    range?: BotGroupBoardQueryRange;
    includeIgnored?: boolean;
    limitPerColumn?: number;
  } = {}): Promise<BotGroupTaskBoardResponse> {
    return this.taskBoardStore.getTaskBoard(query);
  }

  async getTaskBoardBadge(): Promise<BotGroupTaskBoardBadgeResponse> {
    return this.taskBoardStore.getBadge();
  }

  async patchTaskBoardTask(
    groupId: string,
    taskId: string,
    input: { action?: unknown; applyToMergeGroup?: boolean },
  ) {
    return this.taskBoardStore.patchTaskOverride(groupId, taskId, input);
  }

  async createTaskBoardMerge(
    groupId: string,
    input: { primaryTaskId?: unknown; secondaryTaskId?: unknown; label?: unknown; summary?: unknown },
  ) {
    return this.taskBoardStore.createMerge(groupId, input);
  }

  async deleteTaskBoardMerge(groupId: string, mergeId: string, taskId?: string) {
    return this.taskBoardStore.deleteMerge(groupId, mergeId, taskId);
  }

  private async collectGroupSessionMap(
    group: BotGroupConfig,
  ): Promise<Map<string, BotGroupSessionSummary>> {
    const [memberSessions, history] = await Promise.all([
      this.store.getMemberSessions(group.id),
      this.store.getMemberSessionHistory(group.id),
    ]);
    const liveActivities = this.getEffectiveLiveActivities(group.id);
    const memberByBotId = new Map(group.members.map((m) => [m.botId, m]));

    const botIds = new Set<string>(group.members.map((m) => m.botId));
    for (const rec of history) {
      if (rec.botId) botIds.add(rec.botId);
    }
    for (const binding of Object.values(memberSessions)) {
      if (binding?.botId) botIds.add(binding.botId);
    }
    for (const live of liveActivities) {
      if (live.botId) botIds.add(live.botId);
    }
    const botsById = new Map<string, TaskBotConfig>();
    await Promise.all(
      [...botIds].map(async (botId) => {
        const bot = await this.taskBotStore.getBot(botId).catch(() => undefined);
        if (bot) botsById.set(botId, bot);
      }),
    );

    const currentBindingSessionIds = new Set(
      Object.values(memberSessions)
        .map((b) => b?.sessionId?.trim())
        .filter((sid): sid is string => Boolean(sid)),
    );
    const liveBySessionId = new Map<string, BotGroupLiveMemberActivity>();
    for (const live of liveActivities) {
      const sid = live.sessionId?.trim();
      if (sid) liveBySessionId.set(sid, live);
    }

    const entries = new Map<string, BotGroupSessionSummary>();
    const pickNewerIso = (a?: string, b?: string): string | undefined => {
      if (!a) return b;
      if (!b) return a;
      const msA = Date.parse(a);
      const msB = Date.parse(b);
      if (Number.isFinite(msA) && Number.isFinite(msB)) {
        return msB > msA ? b : a;
      }
      return b || a;
    };

    const upsert = (seed: {
      sessionId: string;
      botId: string;
      botName?: string;
      botHandle?: string;
      botRole?: BotGroupRole;
      provider?: SessionProvider;
      model?: string;
      turnCount?: number;
      promptChars?: number;
      estimatedPromptTokens?: number;
      usage?: BotGroupSessionSummary["usage"];
      rebuildReason?: BotGroupSessionRebuildReason;
      rebuildDetail?: string;
      handoverCapsuleChars?: number;
      startedAt?: string;
      updatedAt?: string;
      hasHistory?: boolean;
    }): void => {
      const sid = seed.sessionId.trim();
      if (!sid) return;
      const prev = entries.get(sid);
      const botId = seed.botId || prev?.botId || "";
      const member = memberByBotId.get(botId);
      const bot = botsById.get(botId);
      const live = liveBySessionId.get(sid);
      const native = this.sessions.getSessionById(sid) as
        | (ReturnType<TaskBotSessionManager["getSessionById"]> & { lastUpdatedAt?: string; updatedAt?: string })
        | undefined;
      const nativeUpdatedAt = native?.lastUpdatedAt ?? native?.updatedAt;
      const nativeModel = native?.modelOverride?.trim() || native?.modelLabel?.trim();
      const status = normalizeGroupSessionStatus({
        liveStatus: live?.status,
        nativeStatus: native?.status,
        hasHistoryRecord: Boolean(seed.hasHistory || prev),
      });
      const updatedAt = pickNewerIso(
        prev?.updatedAt,
        pickNewerIso(seed.updatedAt, pickNewerIso(live?.updatedAt, nativeUpdatedAt)),
      ) ?? this.nowIso();
      const startedAt = prev?.startedAt ?? seed.startedAt ?? live?.startedAt ?? native?.startedAt ?? native?.createdAt;

      entries.set(sid, {
        sessionId: sid,
        botId,
        botName: seed.botName || prev?.botName || bot?.name || member?.handle || botId || "未知成员",
        botHandle: seed.botHandle || prev?.botHandle || member?.handle || botId || "bot",
        ...((seed.botRole ?? prev?.botRole ?? member?.role)
          ? { botRole: seed.botRole ?? prev?.botRole ?? member?.role }
          : {}),
        ...((native?.provider ?? seed.provider ?? prev?.provider ?? bot?.provider)
          ? { provider: native?.provider ?? seed.provider ?? prev?.provider ?? bot?.provider }
          : {}),
        ...((nativeModel ?? seed.model ?? prev?.model ?? live?.model ?? bot?.model)
          ? { model: nativeModel ?? seed.model ?? prev?.model ?? live?.model ?? bot?.model }
          : {}),
        status,
        isCurrentBinding: currentBindingSessionIds.has(sid),
        turnCount: Math.max(prev?.turnCount ?? 0, seed.turnCount ?? 0),
        ...((seed.promptChars ?? prev?.promptChars) !== undefined
          ? { promptChars: seed.promptChars ?? prev?.promptChars }
          : {}),
        ...((seed.estimatedPromptTokens ?? prev?.estimatedPromptTokens) !== undefined
          ? { estimatedPromptTokens: seed.estimatedPromptTokens ?? prev?.estimatedPromptTokens }
          : {}),
        ...((seed.usage ?? prev?.usage) ? { usage: seed.usage ?? prev?.usage } : {}),
        ...(() => {
          const effectiveUsage = seed.usage ?? prev?.usage;
          const rate = effectiveUsage && effectiveUsage.inputTokens > 0
            ? computeCacheHitRate(effectiveUsage.cachedInputTokens ?? 0, effectiveUsage.inputTokens)
            : undefined;
          return rate !== undefined ? { cacheHitRate: rate } : {};
        })(),
        ...((seed.rebuildReason ?? prev?.rebuildReason)
          ? { rebuildReason: seed.rebuildReason ?? prev?.rebuildReason }
          : {}),
        ...((seed.rebuildDetail ?? prev?.rebuildDetail)
          ? { rebuildDetail: seed.rebuildDetail ?? prev?.rebuildDetail }
          : {}),
        ...((seed.handoverCapsuleChars ?? prev?.handoverCapsuleChars) !== undefined
          ? { handoverCapsuleChars: seed.handoverCapsuleChars ?? prev?.handoverCapsuleChars }
          : {}),
        ...(startedAt ? { startedAt } : {}),
        updatedAt,
      });
    };

    for (const rec of history) {
      upsert({
        sessionId: rec.sessionId,
        botId: rec.botId,
        botName: rec.botName,
        botHandle: rec.botHandle,
        botRole: rec.botRole,
        provider: rec.provider,
        model: rec.model,
        turnCount: rec.turnCount,
        promptChars: rec.promptChars,
        estimatedPromptTokens: rec.estimatedPromptTokens,
        usage: rec.usage,
        rebuildReason: rec.rebuildReason,
        rebuildDetail: rec.rebuildDetail,
        handoverCapsuleChars: rec.handoverCapsuleChars,
        startedAt: rec.startedAt,
        updatedAt: rec.updatedAt,
        hasHistory: true,
      });
    }
    for (const binding of Object.values(memberSessions)) {
      if (!binding?.sessionId) continue;
      upsert({
        sessionId: binding.sessionId,
        botId: binding.botId,
        provider: binding.provider,
        model: binding.model,
        turnCount: binding.turnCount,
        rebuildReason: binding.rebuildReason,
        rebuildDetail: binding.rebuildDetail,
        handoverCapsuleChars: binding.handoverCapsuleChars,
        updatedAt: binding.updatedAt,
        hasHistory: true,
      });
    }
    for (const live of liveActivities) {
      if (!live.sessionId) continue;
      upsert({
        sessionId: live.sessionId,
        botId: live.botId,
        botName: live.botName,
        botRole: live.role,
        model: live.model,
        turnCount: 1,
        startedAt: live.startedAt,
        updatedAt: live.updatedAt,
      });
    }
    projectQueuedGroupSessions(entries, liveActivities, memberSessions, memberByBotId, botsById);
    return entries;
  }

  /** 列出本群关联的底层成员会话集合（运行中优先 + updatedAt 倒序），供群审计面板展示。 */
  async listGroupSessions(
    groupId: string,
    options?: { limit?: number },
  ): Promise<{ sessions: BotGroupSessionSummary[]; totalCount: number }> {
    const id = assertValidGroupId(groupId);
    const group = await this.store.getGroup(id);
    if (!group) {
      throw new BotGroupValidationError(`研发群 ${id} 不存在`, "botgroup_not_found", 404);
    }
    const limit = clampInteger(
      options?.limit,
      BOTGROUP_SESSION_LIST_DEFAULT_LIMIT,
      1,
      BOTGROUP_SESSION_LIST_MAX_LIMIT,
    );
    const entryMap = await this.collectGroupSessionMap(group);
    const sorted = [...entryMap.values()].sort((a, b) => {
      const activeA = isActiveGroupSessionStatus(a.status) ? 1 : 0;
      const activeB = isActiveGroupSessionStatus(b.status) ? 1 : 0;
      if (activeA !== activeB) return activeB - activeA;
      const msA = Date.parse(a.updatedAt || a.startedAt || "") || 0;
      const msB = Date.parse(b.updatedAt || b.startedAt || "") || 0;
      return msB - msA;
    });

    const page = sorted.slice(0, limit).map((item) => {
      if (item.isPendingSession) return item;
      // 仅对本页返回的有限条目轻量补充事件计数与 Prompt 估算，避免全历史索引无界扫盘。
      const recentEvents = this.sessions.listRecentSessionEvents(item.sessionId, 200);
      if (recentEvents.length === 0) return item;
      const audit = summarizeSessionEventsAudit(recentEvents, { fallbackTurnCount: item.turnCount });
      const resolvedCacheHitRate = (item.usage && item.usage.inputTokens > 0
        ? computeCacheHitRate(item.usage.cachedInputTokens ?? 0, item.usage.inputTokens)
        : undefined) ?? audit.cacheHitRate;
      return {
        ...item,
        turnCount: Math.max(item.turnCount, audit.turnCount),
        eventCount: audit.eventCount,
        ...(resolvedCacheHitRate !== undefined ? { cacheHitRate: resolvedCacheHitRate } : {}),
        ...(audit.totalPromptChars > 0
          ? {
              promptChars: Math.max(item.promptChars ?? 0, audit.totalPromptChars),
              estimatedPromptTokens: Math.max(item.estimatedPromptTokens ?? 0, audit.estimatedPromptTokens),
            }
          : {}),
      };
    });

    return {
      sessions: page,
      totalCount: sorted.length,
    };
  }

  /**
   * 查询本群指定底层会话的审计事件流与汇总指标：
   * - 强校验 sessionId 归属当前 groupId，非本群会话一律 404 防越权；
   * - 对单事件执行明文凭据脱敏与 120KB 防 OOM 截断。
   */
  async getGroupSessionEvents(
    groupId: string,
    sessionId: string,
    options?: { limit?: number },
  ): Promise<{
    session: BotGroupSessionSummary;
    events: SessionTimelineEntry[];
    auditSummary: BotGroupSessionAuditSummary;
  }> {
    const id = assertValidGroupId(groupId);
    const group = await this.store.getGroup(id);
    if (!group) {
      throw new BotGroupValidationError(`研发群 ${id} 不存在`, "botgroup_not_found", 404);
    }
    const targetSessionId = String(sessionId ?? "").trim();
    if (!targetSessionId) {
      throw new BotGroupValidationError("缺少有效的会话 ID", "botgroup_session_not_found", 404);
    }
    const entryMap = await this.collectGroupSessionMap(group);
    const baseSummary = entryMap.get(targetSessionId);
    if (!baseSummary || baseSummary.isPendingSession) {
      throw new BotGroupValidationError("找不到属于该研发群的会话记录", "botgroup_session_not_found", 404);
    }

    const limit = clampInteger(
      options?.limit,
      BOTGROUP_SESSION_EVENT_DEFAULT_LIMIT,
      1,
      BOTGROUP_SESSION_EVENT_MAX_LIMIT,
    );
    const rawEvents = this.sessions.listRecentSessionEvents(targetSessionId, limit + 1);
    const rawExceeded = rawEvents.length > limit;
    const windowEvents = rawExceeded ? rawEvents.slice(-limit) : rawEvents;

    let anyClipped = false;
    const sanitizedEvents: SessionTimelineEntry[] = [];
    for (const rawEntry of windowEvents) {
      const { entry, clipped } = redactAndBoundAuditEvent(rawEntry);
      if (clipped) anyClipped = true;
      sanitizedEvents.push(entry);
    }

    const auditSummaryFull = summarizeSessionEventsAudit(sanitizedEvents, {
      truncated: rawExceeded || anyClipped,
      fallbackTurnCount: baseSummary.turnCount,
    });
    const { eventCount, ...rawAuditSummary } = auditSummaryFull;
    const resolvedSessionCacheHitRate = (baseSummary.usage && baseSummary.usage.inputTokens > 0
      ? computeCacheHitRate(baseSummary.usage.cachedInputTokens ?? 0, baseSummary.usage.inputTokens)
      : undefined) ?? rawAuditSummary.cacheHitRate;
    const auditSummary: BotGroupSessionAuditSummary = {
      ...rawAuditSummary,
      ...(rawAuditSummary.cacheHitRate === undefined && resolvedSessionCacheHitRate !== undefined
        ? { cacheHitRate: resolvedSessionCacheHitRate }
        : {}),
    };

    const session: BotGroupSessionSummary = {
      ...baseSummary,
      turnCount: Math.max(baseSummary.turnCount, auditSummary.turnCount),
      eventCount,
      ...(resolvedSessionCacheHitRate !== undefined ? { cacheHitRate: resolvedSessionCacheHitRate } : {}),
      ...(auditSummary.totalPromptChars > 0
        ? {
            promptChars: Math.max(baseSummary.promptChars ?? 0, auditSummary.totalPromptChars),
            estimatedPromptTokens: Math.max(
              baseSummary.estimatedPromptTokens ?? 0,
              auditSummary.estimatedPromptTokens,
            ),
          }
        : {}),
    };

    return {
      session,
      events: sanitizedEvents,
      auditSummary,
    };
  }

  private readonly pendingPushAsks = new Set<string>();

  private broadcastAskUpdated(
    groupId: string,
    changes: BotGroupAskChangeItem[],
    pendingAsks: BotGroupPendingAskItem[],
    seq?: number,
  ): void {
    if (changes.some(change => change.askUserStatus === "pending")) {
      this.pendingPushAsks.add(groupId);
      if (this.pendingPushAsks.size > 256) this.pendingPushAsks.delete(this.pendingPushAsks.values().next().value!);
      const ask = pendingAsks.find(item => changes.some(change =>
        change.askUserStatus === "pending" && change.messageId === item.messageId));
      this.onPushStatus?.(groupId, "waiting_decision", {
        memberName: ask?.senderName, question: ask?.question,
        pendingCount: ask?.options?.length, optionCount: ask?.options?.length,
      });
    } else if (!pendingAsks.length && this.pendingPushAsks.delete(groupId)) {
      this.scheduleLiveBroadcast(groupId);
    }
    const pendingAskQuestion = pendingAsks.at(-1)?.question;
    const payload: BotGroupAskUpdatedPayload = {
      changes,
      pendingAsk: pendingAsks.length > 0,
      pendingAskCount: pendingAsks.length,
      ...(pendingAskQuestion ? { pendingAskQuestion } : {}),
      pendingAsks,
    };
    this.broadcast(groupId, {
      type: "ask_updated",
      groupId,
      ...(seq !== undefined ? { seq } : {}),
      payload,
      at: this.nowIso(),
    });
  }

  async appendAndBroadcastMessage(
    groupId: string,
    input: Parameters<BotGroupStore["appendMessage"]>[1],
  ): Promise<BotGroupMessage> {
    const msg = await this.store.appendMessage(groupId, input, this.nowIso());
    this.broadcast(groupId, {
      type: "message",
      groupId,
      seq: msg.seq,
      payload: msg,
      at: msg.createdAt,
    });
    if (
      msg.senderType === "bot"
      && msg.meta?.askUser === true
      && msg.meta?.interrupted !== true
      && parseBotGroupAskUserStatus(msg.meta.askUserStatus) === "pending"
    ) {
      const index = await this.store.getMessageIndex(groupId).catch(() => undefined);
      this.broadcastAskUpdated(
        groupId,
        [{ messageId: msg.id, seq: msg.seq, askUserStatus: "pending" }],
        index?.pendingAsks ?? [],
        msg.seq,
      );
    }
    if (msg.senderType === "system" && msg.meta?.handoffTerminal === "failed"
      && !this.pendingPushAsks.has(groupId) && this.getEffectiveLiveActivities(groupId).length <= 1) {
      this.onPushStatus?.(groupId,"failed");
    }
    if (!isBotGroupProgressMessage(msg)) {
      this.taskBoardStore.scheduleGroupSync(groupId);
    }
    return msg;
  }

  private async appendHandoffTerminalEvent(input: {
    groupId: string;
    botId: string;
    botName: string;
    terminal: "failed" | "skipped" | "interrupted";
    content: string;
    sourceMessageSeqs?: number[];
    parallelWaveIds?: string[];
    failureReason?: string;
  }): Promise<void> {
    await this.appendAndBroadcastMessage(input.groupId, {
      senderType: "system",
      senderName: "群聊调度",
      kind: "stage_event",
      content: input.content,
      meta: {
        botId: input.botId,
        handoffTerminal: input.terminal,
        ...(input.failureReason ? { failureReason: input.failureReason } : {}),
        ...(input.sourceMessageSeqs && input.sourceMessageSeqs.length > 0
          ? { sourceMessageSeqs: input.sourceMessageSeqs }
          : {}),
        ...(input.parallelWaveIds && input.parallelWaveIds.length > 0
          ? { parallelWaveIds: input.parallelWaveIds }
          : {}),
      },
    });
  }

  /** 流式上传群附件并落盘到群专属目录，返回权威元数据列表。 */
  async uploadAttachments(
    groupId: string,
    req: http.IncomingMessage,
  ): Promise<SessionAttachment[]> {
    const group = await this.store.getGroup(groupId);
    if (!group) {
      throw new BotGroupValidationError(`研发群 ${groupId} 不存在`, "botgroup_not_found", 404);
    }
    if (!group.enabled) {
      throw new BotGroupValidationError("该研发群已停用", "botgroup_disabled", 409);
    }
    const attachmentsDir = this.store.attachmentsDir(group.id);
    await fs.mkdir(attachmentsDir, { recursive: true });
    return readBotGroupAttachmentMultipart(req, group.id, attachmentsDir);
  }

  /** 校验群成员运行时阻塞提问归属并透传回答/跳过/取消至底层会话引擎。 */
  async resolveInputRequest(
    groupId: string,
    requestId: string,
    answers: Record<string, string[]>,
    options: SubmitInputOptions = {},
  ): Promise<InputRequest> {
    const group = await this.store.getGroup(groupId);
    if (!group) {
      throw new BotGroupValidationError(`研发群 ${groupId} 不存在`, "botgroup_not_found", 404);
    }
    const liveMap = this.liveActivitiesByGroup.get(groupId);
    let targetActivity: BotGroupLiveMemberActivity | undefined;
    if (liveMap) {
      for (const act of liveMap.values()) {
        if (act.pendingInput?.id === requestId) {
          targetActivity = act;
          break;
        }
      }
    }
    const sessionId = targetActivity?.pendingInput?.sessionId || targetActivity?.sessionId;
    if (!targetActivity || !sessionId) {
      throw new BotGroupValidationError("找不到对应的待回答提问或无权限跨群操作", "botgroup_input_request_not_found", 404);
    }
    if (typeof this.sessions.resolveInputRequest !== "function") {
      throw new BotGroupValidationError("当前会话引擎暂不支持运行时提问回调", "botgroup_input_unavailable", 503);
    }
    const resolved = await this.sessions.resolveInputRequest(sessionId, requestId, answers, options);
    if (!resolved) {
      throw new BotGroupValidationError("找不到对应的待回答提问或已处理", "botgroup_input_request_not_found", 404);
    }
    if (targetActivity.pendingInput?.id === requestId && resolved.status !== "pending") {
      delete targetActivity.pendingInput;
      if (targetActivity.pendingApproval) {
        targetActivity.status = "waiting_approval";
        targetActivity.label = `等待人工审批：${targetActivity.pendingApproval.summary}`;
      } else if (targetActivity.status === "waiting_input") {
        targetActivity.status = "running";
        targetActivity.label = "问题已回答，继续执行中…";
      }
      targetActivity.updatedAt = this.nowIso();
      this.scheduleLiveBroadcast(groupId);
    }
    return resolved;
  }

  /** 校验群归属并解析可供下载/预览的附件元数据。 */
  async resolveAttachmentForDownload(
    groupId: string,
    attachmentId: string,
  ): Promise<SessionAttachment | undefined> {
    const group = await this.store.getGroup(groupId);
    if (!group) {
      throw new BotGroupValidationError(`研发群 ${groupId} 不存在`, "botgroup_not_found", 404);
    }
    const attachmentsDir = this.store.attachmentsDir(group.id);
    return readBotGroupAttachmentMeta(attachmentsDir, group.id, attachmentId);
  }

  /** 将已通过安全校验的本地文件原子复制为指定协作群的专属附件，任一步失败回滚本批产物。 */
  async ingestLocalFilesAsAttachments(
    groupId: string,
    sourceFiles: ReadonlyArray<{
      absolutePath: string;
      originalName: string;
      mimeType?: string;
    }>,
  ): Promise<{ attachments: SessionAttachment[]; cleanup: () => Promise<void> }> {
    const group = await this.store.getGroup(groupId);
    if (!group) {
      throw new BotGroupValidationError(`研发群 ${groupId} 不存在`, "botgroup_not_found", 404);
    }
    if (!group.enabled) {
      throw new BotGroupValidationError("该研发群已停用", "botgroup_disabled", 409);
    }
    if (sourceFiles.length === 0) {
      return { attachments: [], cleanup: async () => undefined };
    }
    if (sourceFiles.length > BOTGROUP_MAX_ATTACHMENTS_PER_MESSAGE) {
      throw new BotGroupValidationError(
        `单条消息最多附带 ${BOTGROUP_MAX_ATTACHMENTS_PER_MESSAGE} 个附件`,
        "too_many_attachments",
        413,
      );
    }

    const attachmentsDir = this.store.attachmentsDir(group.id);
    const createdPaths: string[] = [];
    const attachments: SessionAttachment[] = [];
    try {
      for (const sourceFile of sourceFiles) {
        const copied = await copyLocalFileAsBotAttachment({
          sourceAbsolutePath: sourceFile.absolutePath,
          originalName: sourceFile.originalName,
          mimeType: sourceFile.mimeType,
          ownerField: "groupId",
          ownerId: group.id,
          attachmentsDir,
          relativePathSegments: [".rcodex", "attachments", group.id],
          errorPrefix: "botgroup",
          createError: (message, code, statusCode) =>
            new BotGroupValidationError(message, code, statusCode),
        });
        createdPaths.push(...copied.createdPaths);
        attachments.push(copied.attachment);
      }
      return {
        attachments,
        cleanup: () => cleanupCopiedBotAttachmentPaths(createdPaths),
      };
    } catch (error) {
      await cleanupCopiedBotAttachmentPaths(createdPaths);
      throw error;
    }
  }

  /** 按服务端已落盘元数据校验并解析消息附件，防止客户端伪造路径越权读取文件。 */
  private async resolveMessageAttachments(
    groupId: string,
    rawAttachments: unknown,
  ): Promise<SessionAttachment[]> {
    if (rawAttachments === undefined || rawAttachments === null) return [];
    if (!Array.isArray(rawAttachments)) {
      throw new BotGroupValidationError("attachments 必须为数组", "botgroup_invalid_attachments", 400);
    }
    if (rawAttachments.length > BOTGROUP_MAX_ATTACHMENTS_PER_MESSAGE) {
      throw new BotGroupValidationError(
        `单条消息最多附带 ${BOTGROUP_MAX_ATTACHMENTS_PER_MESSAGE} 个附件`,
        "too_many_attachments",
        400,
      );
    }
    const attachmentsDir = this.store.attachmentsDir(groupId);
    const resolved: SessionAttachment[] = [];
    const seen = new Set<string>();
    for (const item of rawAttachments) {
      if (!item || typeof item !== "object") {
        throw new BotGroupValidationError("附件格式不合法", "botgroup_invalid_attachment", 400);
      }
      const id = typeof (item as Record<string, unknown>).id === "string"
        ? String((item as Record<string, unknown>).id).trim()
        : "";
      if (!id) {
        throw new BotGroupValidationError("附件缺少有效 id", "botgroup_invalid_attachment", 400);
      }
      if (seen.has(id)) continue;
      const meta = await readBotGroupAttachmentMeta(attachmentsDir, groupId, id);
      if (!meta) {
        throw new BotGroupValidationError(`找不到群附件 ${id}`, "botgroup_attachment_not_found", 400);
      }
      seen.add(id);
      resolved.push(meta);
    }
    return resolved;
  }

  /**
   * 供全局 ScheduleExecutor 调用：定时唤醒协作群执行任务并等待本轮自主协作链完成，汇总回复产出。
   * 定时触发轮次自动禁用自调度指令，防止无人值守死循环派生新任务。
   */
  async executeScheduledPrompt(input: {
    groupId: string;
    schedule: ScheduleDefinition;
    run: ScheduleRun;
    timeoutMs: number;
  }): Promise<ScheduleExternalTargetResult> {
    const group = await this.store.getGroup(input.groupId);
    if (!group) {
      return { status: "needs_attention", errorCode: "schedule_target_group_not_found" };
    }
    if (!group.enabled) {
      return { status: "needs_attention", errorCode: "schedule_target_group_disabled" };
    }
    if (this.deliveryCoordinator.isGroupBusy(group.id)) {
      return { status: "skipped_busy", errorCode: "botgroup_busy" };
    }

    const availableMembers = [];
    const memberNamesByBotId = new Map<string, string>();
    const memberDescriptionsByBotId = new Map<string, string>();
    for (const member of group.members) {
      const bot = await this.taskBotStore.getBot(member.botId);
      if (bot && bot.enabled) {
        availableMembers.push(member);
        memberNamesByBotId.set(member.botId, bot.name);
        if (bot.description) memberDescriptionsByBotId.set(member.botId, bot.description);
      }
    }
    if (availableMembers.length === 0) {
      return { status: "needs_attention", errorCode: "botgroup_no_available_member" };
    }

    const beforeIndex = await this.store.getMessageIndex(group.id);
    const beforeSeq = beforeIndex.latestSeq;
    const [recent, globalSettings] = await Promise.all([
      this.store.queryMessages(group.id, { limit: 16 }),
      this.store.getGlobalSettings(),
    ]);
    const decision = await routeGroupMessage({
      group,
      availableMembers,
      memberNamesByBotId,
      memberDescriptionsByBotId,
      globalSettings,
      content: input.schedule.prompt,
      explicitMentions: input.schedule.targetMentions,
      recentMessages: recent.messages,
      pendingAsks: beforeIndex.pendingAsks ?? [],
      providers: this.providers,
      fetchImpl: this.fetchImpl,
      onUsage: this.onRouterUsage,
    });

    const senderName = `定时任务 · ${input.schedule.name}`;
    const leadMember = availableMembers.find((m) => m.role === "lead") ?? availableMembers[0];
    const admitted = await this.admitNonPreemptiveTask(group,async ledger=>{
    if (ledger && Object.values((await ledger.read()).tasks).some(t=>t.identity.scheduleRunId===input.run.id)) return;
    const scheduleUserMessage = await this.appendAndBroadcastMessage(group.id, {
      senderType: "user",
      senderName,
      kind: "chat",
      mentions: decision.matchedHandles,
      content: input.schedule.prompt,
      meta: {
        scheduleId: input.schedule.id,
        scheduleRunId: input.run.id,
        routeReason: decision.reason,
        ...(decision.claims.length > 0 ? { claims: decision.claims } : {}),
      },
    });

    this.interruptedChatGroups.delete(group.id);
    const task = await ledger?.createTask({groupId:group.id,taskId:`${group.id}:${scheduleUserMessage.seq}`,
      rootSeq:scheduleUserMessage.seq,origin:"schedule",scheduleRunId:input.run.id},decision.targetBotIds,scheduleUserMessage.id,leadMember?.botId);
    const started = this.deliveryCoordinator.startChain({
      scope:task && deliveryScope(task),
      groupId: group.id,
      senderName,
      content: input.schedule.prompt,
      targetBotIds: decision.targetBotIds,
      maxHops: group.orchestration.maxAutonomousHops ?? BOTGROUP_DEFAULT_AUTONOMOUS_HOPS,
      maxPingPongRounds: group.orchestration.maxPingPongRounds ?? BOTGROUP_DEFAULT_PINGPONG_LIMIT,
      fanInEnabled: group.orchestration.autonomousEnabled !== false,
      defaultSynthesizerBotId: leadMember?.botId,
      sourceMessageSeq: scheduleUserMessage.seq,
    });
    this.scheduledGenerationsByGroup.set(group.id, started.generation);

    return {started,task,ledger};
    });
    if (!admitted) return {status:"skipped_busy",errorCode:"botgroup_busy"};
    const {started,task,ledger} = admitted;
    if (ledger && task) {
      const id=task.identity.taskId;
      const deadline=Date.now()+Math.max(30000,input.timeoutMs);
      try {
        for (;;) {
          const current=await ledger.getTask(id);
          if (current.status!=="running") {
            if (current.status==="cancelled") return {status:"cancelled",errorCode:"schedule_cancelled"};
            const replies:string[]=[];
            for (const seq of current.resultMessageSeqs) {
              const page=await this.store.queryMessages(group.id,{aroundSeq:seq,limit:1});
              const m=page.messages.find(m=>m.seq===seq && m.meta?.taskId===id && m.senderType==="bot");
              if (!m) return {status:"needs_attention",errorCode:"schedule_no_bot_reply"};
              replies.push("【"+m.senderName+"】\n"+m.content);
            }
            await ledger.update(id,undefined,t=>{t.scheduleResultReadAt=this.nowIso()});
            if (!replies.length || current.status!=="completed") return {status:"needs_attention",errorCode:"schedule_no_bot_reply"};
            return {status:"succeeded",answer:replies.join("\n\n")};
          }
          if (Date.now()>=deadline && await this.cancelTask(group.id,id)) {
            await ledger.update(id,undefined,t=>{ t.scheduleResultReadAt=this.nowIso(); });
            return {status:"failed",errorCode:"schedule_runtime_timeout"};
          }
          await new Promise(resolve=>setTimeout(resolve,100));
        }
      } finally {this.scheduledGenerationsByGroup.delete(group.id);}
    }
    let timedOut = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.deliveryCoordinator.waitIdle(group.id),
        new Promise<void>((resolve) => {
          timeoutHandle = setTimeout(() => {
            timedOut = true;
            resolve();
          }, Math.max(30_000, input.timeoutMs));
          timeoutHandle.unref?.();
        }),
      ]);
      if (timedOut) {
        await this.interruptGroup(group.id).catch(() => undefined);
        return {
          status: "failed",
          errorCode: "schedule_runtime_timeout",
        };
      }
      const delta = await this.store.queryMessages(group.id, { afterSeq: beforeSeq, limit: 50 });
      const botReplies = delta.messages
        .filter((msg) => msg.senderType === "bot" && msg.content.trim().length > 0)
        .map((msg) => `【${msg.senderName}】\n${msg.content.trim()}`);
      return {
        status: "succeeded",
        answer: botReplies.length > 0 ? botReplies.join("\n\n") : "协作群已完成本次定时任务。",
      };
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (this.scheduledGenerationsByGroup.get(group.id) === started.generation) {
        this.scheduledGenerationsByGroup.delete(group.id);
      }
    }
  }

  /** 发送群聊消息并触发三层路由回复（显式 @ -> 轻量路由 -> Lead 兜底）。支持 replyToAskSeq/replyToAskId 定向拍板与重复点击幂等短路。 */
  async sendGroupMessage(
    groupId: string,
    input: {
      content: string;
      mentions?: string[];
      senderName?: string;
      attachments?: unknown;
      interrupt?: boolean;
      forceInterrupt?: boolean;
      deliveryMode?: "auto" | "queue";
      sourceMeta?: BotGroupDispatchedFromMeta;
      replyToAskSeq?: undefined;
      replyToAskId?: undefined;
    },
  ): Promise<{
    userMessage: BotGroupMessage;
    routedBotIds: string[];
    routeReason: string;
    steeredBotIds: string[];
    pendingAsk: boolean;
    pendingAskCount: number;
    pendingAskQuestion?: string;
    pendingAsks: BotGroupPendingAskItem[];
  }>;
  async sendGroupMessage(
    groupId: string,
    input: {
      content: string;
      mentions?: string[];
      senderName?: string;
      attachments?: unknown;
      interrupt?: boolean;
      forceInterrupt?: boolean;
      deliveryMode?: "auto" | "queue";
      sourceMeta?: BotGroupDispatchedFromMeta;
      replyToAskSeq?: number;
      replyToAskId?: string;
    },
  ): Promise<
    | {
        userMessage: BotGroupMessage;
        routedBotIds: string[];
        routeReason: string;
        steeredBotIds: string[];
        pendingAsk: boolean;
        pendingAskCount: number;
        pendingAskQuestion?: string;
        pendingAsks: BotGroupPendingAskItem[];
      }
    | {
        alreadyResolved: true;
        askStatus: BotGroupAskUserStatus;
        resolvedBySeq?: number;
        pendingAsk: boolean;
        pendingAskCount: number;
        pendingAskQuestion?: string;
        pendingAsks: BotGroupPendingAskItem[];
      }
  >;
  async sendGroupMessage(
    groupId: string,
    input: {
      content: string;
      mentions?: string[];
      senderName?: string;
      attachments?: unknown;
      /** 是否强制打断当前进行中的会话并开启新会话（默认 false，不打断在途成员）。 */
      interrupt?: boolean;
      forceInterrupt?: boolean;
      /** 投递模式：auto（显式 @ 运行中成员时优先实时追加引导）或 queue（强制排入当前轮次之后）。 */
      deliveryMode?: "auto" | "queue";
      /** 跨单聊投放来源元信息（写入 userMessage.meta.dispatchedFrom，供前端溯源展示）。 */
      sourceMeta?: BotGroupDispatchedFromMeta;
      /** 显式定向拍板目标 ask_user 卡片 seq。 */
      replyToAskSeq?: number;
      /** 显式定向拍板目标 ask_user 卡片 messageId。 */
      replyToAskId?: string;
    },
  ): Promise<
    | {
        userMessage: BotGroupMessage;
        routedBotIds: string[];
        routeReason: string;
        steeredBotIds: string[];
        pendingAsk: boolean;
        pendingAskCount: number;
        pendingAskQuestion?: string;
        pendingAsks: BotGroupPendingAskItem[];
      }
    | {
        alreadyResolved: true;
        askStatus: BotGroupAskUserStatus;
        resolvedBySeq?: number;
        pendingAsk: boolean;
        pendingAskCount: number;
        pendingAskQuestion?: string;
        pendingAsks: BotGroupPendingAskItem[];
      }
  > {
    const prevRoute=this.humanRoutes.get(groupId) ?? Promise.resolve();
    const route=prevRoute.then(async()=>{
    const group = await this.store.getGroup(groupId);
    if (!group) {
      throw new BotGroupValidationError(`研发群 ${groupId} 不存在`, "botgroup_not_found", 404);
    }
    if (!group.enabled) {
      throw new BotGroupValidationError("该研发群已停用", "botgroup_disabled", 409);
    }

    let replyToAskSeq: number | undefined;
    if (input.replyToAskSeq !== undefined) {
      if (
        typeof input.replyToAskSeq !== "number"
        || !Number.isInteger(input.replyToAskSeq)
        || input.replyToAskSeq <= 0
      ) {
        throw new BotGroupValidationError("replyToAskSeq 必须为正整数", "botgroup_invalid_ask_ref", 400);
      }
      replyToAskSeq = input.replyToAskSeq;
    }
    let replyToAskId: string | undefined;
    if (input.replyToAskId !== undefined) {
      if (typeof input.replyToAskId !== "string" || !input.replyToAskId.trim()) {
        throw new BotGroupValidationError("replyToAskId 必须为非空字符串", "botgroup_invalid_ask_ref", 400);
      }
      replyToAskId = input.replyToAskId.trim();
    }
    const hasExplicitAskTarget = replyToAskSeq !== undefined || Boolean(replyToAskId);

    const content = String(input.content ?? "").trim();
    const attachments = await this.resolveMessageAttachments(group.id, input.attachments);
    if (!content && attachments.length === 0) {
      throw new BotGroupValidationError("消息内容不能为空", "botgroup_empty_message", 400);
    }
    if (Buffer.byteLength(content, "utf8") > BOTGROUP_MAX_INPUT_BYTES) {
      throw new BotGroupValidationError("消息内容超出大小上限", "botgroup_message_too_large", 413);
    }


      const availableMembers: BotGroupMemberBinding[] = [];
      const memberBotsById = new Map<string, TaskBotConfig>();
      const memberNamesByBotId = new Map<string, string>();
      const memberDescriptionsByBotId = new Map<string, string>();
      for (const member of group.members) {
        const bot = await this.taskBotStore.getBot(member.botId);
        if (bot && bot.enabled) {
          availableMembers.push(member);
          memberBotsById.set(member.botId, bot);
          memberNamesByBotId.set(member.botId, bot.name);
          if (bot.description) memberDescriptionsByBotId.set(member.botId, bot.description);
        }
      }
      if (availableMembers.length === 0) {
        throw new BotGroupValidationError("群内暂无可用的智能体成员", "botgroup_no_available_member", 409);
      }

      const currentIndex = await this.store.getMessageIndex(group.id);
      let targetAskItem: BotGroupPendingAskItem | undefined;
      if (hasExplicitAskTarget) {
        const inspected = await this.store.inspectAskMessage(group.id, {
          seq: replyToAskSeq,
          messageId: replyToAskId,
        });
        if (!inspected.found || !inspected.ask || !inspected.status) {
          throw new BotGroupValidationError("找不到指定的待拍板卡片", "botgroup_ask_not_found", 404);
        }
        if (inspected.status !== "pending") {
          let latestPendingAsks = currentIndex.pendingAsks ?? [];
          if (latestPendingAsks.some((item) => item.seq === inspected.ask!.seq)) {
            const healed = await this.store.settlePendingAsk(
              group.id,
              { seq: inspected.ask.seq },
              { status: "dismissed" },
            );
            latestPendingAsks = healed.pendingAsks;
            if (healed.ask) {
              this.taskBoardStore.scheduleGroupSync(group.id);
              this.broadcastAskUpdated(
                group.id,
                [
                  {
                    messageId: healed.ask.id,
                    seq: healed.ask.seq,
                    askUserStatus: healed.currentStatus ?? inspected.status,
                    ...(healed.resolvedBySeq !== undefined ? { askResolvedBySeq: healed.resolvedBySeq } : {}),
                    ...(typeof healed.ask.meta?.askResolvedReply === "string"
                      ? { askResolvedReply: healed.ask.meta.askResolvedReply }
                      : {}),
                    ...(typeof healed.ask.meta?.askResolvedAt === "string"
                      ? { askResolvedAt: healed.ask.meta.askResolvedAt }
                      : {}),
                  },
                ],
                healed.pendingAsks,
                healed.ask.seq,
              );
            }
          }
          const lastQuestion = latestPendingAsks.at(-1)?.question;
          return {
            alreadyResolved: true as const,
            askStatus: inspected.status,
            ...(inspected.resolvedBySeq !== undefined ? { resolvedBySeq: inspected.resolvedBySeq } : {}),
            pendingAsk: latestPendingAsks.length > 0,
            pendingAskCount: latestPendingAsks.length,
            ...(lastQuestion ? { pendingAskQuestion: lastQuestion } : {}),
            pendingAsks: latestPendingAsks,
          };
        }
        const askOptions = Array.isArray(inspected.ask.meta?.askUserOptions)
          ? inspected.ask.meta.askUserOptions
              .map((opt) => (typeof opt === "string" ? opt.trim() : ""))
              .filter(Boolean)
              .slice(0, 6)
          : undefined;
        targetAskItem = {
          messageId: inspected.ask.id,
          seq: inspected.ask.seq,
          botId: inspected.ask.senderBotId ?? "",
          senderName: inspected.ask.senderName || "群成员",
          question:
            summarizePendingAskQuestion(inspected.ask.meta?.askUserQuestion, inspected.ask.content)
            || "等待管理员拍板",
          ...(askOptions && askOptions.length > 0 ? { options: askOptions } : {}),
          createdAt: inspected.ask.createdAt,
        };
      }

      const forceInterrupt = !hasExplicitAskTarget && !input.sourceMeta && (input.interrupt === true || input.forceInterrupt === true);
      // 同成员连续拍板并发保护：定向拍板强制走 queue 排队，严禁 steer 插话混入在途作业上下文
      const deliveryMode = hasExplicitAskTarget
        ? "queue"
        : input.deliveryMode === "queue"
          ? "queue"
          : "auto";
      const busyBotIds = this.collectActiveGroupBotIds(group.id);
      const busyBotSummaries = !forceInterrupt && busyBotIds.size > 0
        ? this.collectBusyBotSummaries(group.id, busyBotIds, memberBotsById)
        : undefined;
      const [recent, globalSettings, recentTasks] = await Promise.all([
        this.store.queryMessages(group.id, { limit: 16 }),
        this.store.getGlobalSettings(),
        forceInterrupt || input.sourceMeta || hasExplicitAskTarget || !this.providers || availableMembers.length < 2
          ? [] : this.taskBoardStore.recentRoutingTasks(group.id),
      ]);
      const currentPendingAsks = currentIndex.pendingAsks ?? [];
      const routingContent = content || `附带附件：${attachments.map((a) => a.originalName).join("、")}`;
      const decision = await routeGroupMessage({
        group,
        availableMembers,
        memberNamesByBotId,
        memberDescriptionsByBotId,
        ...(!forceInterrupt && busyBotIds.size > 0 ? { busyBotIds, busyBotSummaries } : {}),
        forceInterrupt,
        deliveryMode,
        globalSettings,
        content: routingContent,
        explicitMentions: hasExplicitAskTarget ? undefined : input.mentions,
        recentMessages: recent.messages,
        recentTasks,
        pendingAsks: currentPendingAsks,
        ...(targetAskItem ? { replyToAskSeq: targetAskItem.seq, replyToAskId: targetAskItem.messageId, targetAsk: targetAskItem } : {}),
        providers: this.providers,
        fetchImpl: this.fetchImpl,
        onUsage: this.onRouterUsage,
      });

      return this.enqueueGroupSend(group.id,async()=>{
      const latestGroup = await this.store.getGroup(group.id);
      if (!latestGroup?.enabled || latestGroup.updatedAt !== group.updatedAt)
        throw new BotGroupValidationError("群配置已变更，请重新确认","botgroup_busy",409);
      const ledger = await this.admission(group, forceInterrupt);
      if (ledger && targetAskItem) {
        const current=await this.store.inspectAskMessage(group.id,{seq:targetAskItem.seq});
        if (current.status!=="pending") throw new BotGroupValidationError("拍板状态已变化","botgroup_busy",409);
      }
      // 先完成台账读取、跨群重复幂等、待拍板核销复核与任务归属解析，再判定是否允许同任务热注入，避免先 steer 后冲突。
      const records = ledger ? Object.values((await ledger.read()).tasks) : [];
      const duplicate = input.sourceMeta && records.find(t=>t.identity.dispatchId===input.sourceMeta!.dispatchId);
      if (duplicate) {
        const seq = duplicate.identity.rootSeq;
        const old = (await this.store.queryMessages(group.id,{aroundSeq:seq,limit:1})).messages.find(m=>m.seq===seq);
        if (!old) throw new BotGroupValidationError("原投放记录缺失","botgroup_ledger_unavailable",503);
        return {userMessage:old,routedBotIds:[],routeReason:"dispatch",steeredBotIds:[],pendingAsk:!!currentPendingAsks.length,
          pendingAskCount:currentPendingAsks.length,pendingAsks:currentPendingAsks};
      }
      // 允许 enforced 模式下由路由器唯一消歧出的 matchedAskSeq（如「补充说明」回填文本发送未带 replyToAskSeq）核销对应待拍板；
      // 跨群投放（sourceMeta）与强制打断绝不触发隐式核销；锁内必须实时复核 ask 状态防并发竞态。
      let resolvedTargetSeq = hasExplicitAskTarget
        ? targetAskItem!.seq
        : (!forceInterrupt && !input.sourceMeta ? decision.matchedAskSeq : undefined);
      let matchedPendingItem = hasExplicitAskTarget
        ? targetAskItem
        : (resolvedTargetSeq !== undefined
          ? currentPendingAsks.find((a) => a.seq === resolvedTargetSeq)
          : undefined);
      if (!hasExplicitAskTarget && resolvedTargetSeq !== undefined) {
        if (!matchedPendingItem) {
          resolvedTargetSeq = undefined;
        } else {
          const liveAsk = await this.store.inspectAskMessage(group.id, { seq: resolvedTargetSeq });
          if (liveAsk.status !== "pending") {
            resolvedTargetSeq = undefined;
            matchedPendingItem = undefined;
          }
        }
      }
      const matchedParent = resolvedTargetSeq !== undefined
        ? records.find(t => t.pendingAskSeqs.includes(resolvedTargetSeq!))
        : undefined;
      // 其他分支仍在途时，台账保持 running；已登记的待拍板可独立回复。
      const canReply = (status: string) => status === "waiting_user" || status === "running";
      if (matchedParent && !canReply(matchedParent.status)) {
        if (hasExplicitAskTarget) {
          throw new BotGroupValidationError("请核对原任务状态");
        }
        resolvedTargetSeq = undefined;
        matchedPendingItem = undefined;
      }
      const parent = resolvedTargetSeq !== undefined ? matchedParent : undefined;
      // 明确的续跑指令不依赖路由模型或近期看板窗口，单成员群也能恢复。
      const explicitRoot = /^(?:@\S+\s+)?继续推进\s*#([1-9]\d*)[。！!]?$/u.exec(content.trim());
      const root = explicitRoot ? Number(explicitRoot[1]) : decision.continueTaskRootSeq;
      const continued = ledger && !forceInterrupt && !input.sourceMeta && !hasExplicitAskTarget && !parent
        ? records.find(t => t.identity.rootSeq === root && canContinue(t)) : undefined;

      const senderName =
        input.senderName?.trim()
        || this.resolveDefaultSenderName?.()?.trim()
        || "管理员";
      const steerPromptText = `[群内 ${senderName} 中途追加要求]\n${content || "请查看本条消息附带的附件并一并处理。"}`;

      const steeredBotIds: string[] = [];
      const steeredTargets: Array<{ botId: string; sessionId: string; taskScope?: ActiveTurnTaskScope }> = [];
      const steeredActiveTasks: PersistedTaskRecord[] = [];
      const queuedBusyBotIds: string[] = [];
      const steerFallbackBotIds: string[] = [];
      const queueTargetBotIds: string[] = [];

      if (forceInterrupt) {
        queueTargetBotIds.push(...decision.targetBotIds);
      } else {
        for (const targetBotId of decision.targetBotIds) {
          if (!busyBotIds.has(targetBotId)) {
            queueTargetBotIds.push(targetBotId);
            continue;
          }
          const intent = deliveryMode === "queue"
            ? "queue"
            : (decision.deliveryIntents?.[targetBotId]
              ?? (decision.reason === "mention" ? "steer" : "queue"));
          if (intent !== "steer") {
            queuedBusyBotIds.push(targetBotId);
            queueTargetBotIds.push(targetBotId);
            continue;
          }

          let activeTaskScope: ActiveTurnTaskScope | undefined;
          let activeTask: PersistedTaskRecord | undefined;
          if (ledger) {
            // 定向拍板、隐式拍板核销与跨群投放属于策略性隔离，必须走队列（不计为竞态降级）。
            if (input.sourceMeta || hasExplicitAskTarget || resolvedTargetSeq !== undefined) {
              queuedBusyBotIds.push(targetBotId);
              queueTargetBotIds.push(targetBotId);
              continue;
            }
            const activeBinding = this.findActiveSessionBinding(group.id, targetBotId);
            activeTaskScope = activeBinding?.taskScope;
            if (!activeTaskScope) {
              queuedBusyBotIds.push(targetBotId);
              queueTargetBotIds.push(targetBotId);
              continue;
            }
            activeTask = records.find((t) => t.identity.taskId === activeTaskScope!.taskId);
            if (!activeTask || (root !== undefined && root !== activeTask.identity.rootSeq)) {
              queuedBusyBotIds.push(targetBotId);
              queueTargetBotIds.push(targetBotId);
              continue;
            }
            const activeIntent = activeTask.intents.find((i) => i.intentId === activeTaskScope!.intentId);
            if (activeTask.status !== "running" || activeIntent?.status !== "dispatched") {
              // 满足同任务条件但原回合恰逢校验瞬间结算/结束，归为竞态降级排队。
              queuedBusyBotIds.push(targetBotId);
              steerFallbackBotIds.push(targetBotId);
              queueTargetBotIds.push(targetBotId);
              continue;
            }
          }

          const steerRes = await this.trySteerActiveBot({
            groupId: group.id,
            targetBotId,
            bot: memberBotsById.get(targetBotId),
            prompt: steerPromptText,
            attachments,
          });
          if (steerRes.status === "steered") {
            steeredBotIds.push(targetBotId);
            steeredTargets.push({
              botId: targetBotId,
              sessionId: steerRes.sessionId,
              ...(activeTaskScope ? { taskScope: activeTaskScope } : {}),
            });
            if (activeTask) steeredActiveTasks.push(activeTask);
          } else if (steerRes.status === "unsupported") {
            queuedBusyBotIds.push(targetBotId);
            queueTargetBotIds.push(targetBotId);
          } else {
            // 恰逢任务刚结束、处于审批/队列或底层不可插话时，无感降级排队下一轮，绝不丢失指令。
            queuedBusyBotIds.push(targetBotId);
            steerFallbackBotIds.push(targetBotId);
            queueTargetBotIds.push(targetBotId);
          }
        }
      }

      if (forceInterrupt) {
        const cleared = await this.store.clearPendingAsks(group.id, "forced_interrupt", this.nowIso());
        if (cleared.changes.length > 0) {
          this.broadcastAskUpdated(group.id, cleared.changes, cleared.pendingAsks);
        }
      }

      const userMeta: Record<string, unknown> = {
        routeReason: decision.reason,
        ...(decision.claims.length > 0 ? { claims: decision.claims } : {}),
        ...(decision.deliveryIntents && Object.keys(decision.deliveryIntents).length > 0
          ? { deliveryIntents: decision.deliveryIntents }
          : {}),
        ...(decision.deliveryDecisionSource
          ? { deliveryDecisionSource: decision.deliveryDecisionSource }
          : {}),
        ...(forceInterrupt ? { forcedInterrupt: true } : {}),
        ...(!forceInterrupt && !input.sourceMeta && decision.continueTaskRootSeq
          ? { continueTaskRootSeq: decision.continueTaskRootSeq } : {}),
        ...(steeredBotIds.length > 0 ? { steeredBotIds } : {}),
        ...(queuedBusyBotIds.length > 0 ? { busyDeferredBotIds: queuedBusyBotIds } : {}),
        ...(steerFallbackBotIds.length > 0 ? { steerFallbackBotIds } : {}),
        ...(deliveryMode === "queue" && decision.reason === "mention" ? { steerDeliveryMode: "queue" } : {}),
        ...(input.sourceMeta ? { dispatchedFrom: input.sourceMeta } : {}),
        ...(resolvedTargetSeq !== undefined && matchedPendingItem
          ? { replyToAskSeq: matchedPendingItem.seq, replyToAskId: matchedPendingItem.messageId }
          : (targetAskItem ? { replyToAskSeq: targetAskItem.seq, replyToAskId: targetAskItem.messageId } : {})),
        ...(resolvedTargetSeq !== undefined ? { resolvedAskSeqs: [resolvedTargetSeq] } : {}),
      };
      if (ledger) {
        if (continued) userMeta.continueTaskRootSeq = continued.identity.rootSeq;
        // 升级前的看板记录没有台账，仍保留看板关联，已有终态则断开关联。
        else if (records.some(t => t.identity.rootSeq === root)) delete userMeta.continueTaskRootSeq;
        // 同任务热注入命中单一活跃任务且无冲突 continued 时，回填任务根序号便于看板归组。
        const uniqueSteeredTaskRootSeqs = [
          ...new Set(steeredActiveTasks.map((t) => t.identity.rootSeq)),
        ];
        if (!forceInterrupt && !input.sourceMeta && !continued && uniqueSteeredTaskRootSeqs.length === 1) {
          userMeta.continueTaskRootSeq = uniqueSteeredTaskRootSeqs[0];
        }
      }
      const userMessage = await this.appendAndBroadcastMessage(group.id, {
        senderType: "user",
        senderName,
        kind: "chat",
        mentions: decision.reason === "mention" ? decision.matchedHandles : [],
        content,
        ...(attachments.length > 0 ? { attachments } : {}),
        meta: userMeta,
      });

      // userMessage 已携带 resolvedAskSeqs 落盘并广播，必须先原子核销待拍板卡片与消息索引，
      // 防止后续台账登记抛出 409/异常时跳过 settlePendingAsk 留下僵尸待拍板。
      let latestPendingAsks: BotGroupPendingAskItem[] | undefined;
      if (resolvedTargetSeq !== undefined) {
        const settled = await this.store.settlePendingAsk(
          group.id,
          { seq: resolvedTargetSeq },
          {
            status: "resolved",
            resolvedBySeq: userMessage.seq,
            resolvedReply: content || routingContent,
            resolvedAt: this.nowIso(),
          },
        );
        latestPendingAsks = settled.pendingAsks;
        if (settled.settled && settled.ask) {
          this.taskBoardStore.scheduleGroupSync(group.id);
          this.broadcastAskUpdated(
            group.id,
            [
              {
                messageId: settled.ask.id,
                seq: settled.ask.seq,
                askUserStatus: "resolved",
                askResolvedBySeq: userMessage.seq,
                ...(typeof settled.ask.meta?.askResolvedReply === "string"
                  ? { askResolvedReply: settled.ask.meta.askResolvedReply }
                  : {}),
                ...(typeof settled.ask.meta?.askResolvedAt === "string"
                  ? { askResolvedAt: settled.ask.meta.askResolvedAt }
                  : {}),
              },
            ],
            settled.pendingAsks,
            settled.ask.seq,
          );
        }
      }

      let scope: DeliveryScope | undefined;
      if (ledger && queueTargetBotIds.length) {
        try {
        const lead=availableMembers.find(m=>m.role==="lead")?.botId ?? availableMembers[0]?.botId;
        if (forceInterrupt) await ledger.write(f=>{for(const t of Object.values(f.tasks)) if(cancelRecord(t)) t.revision++});
        if (parent) {
          // 写入用户消息期间，其他分支可能完成并推进版本。锁内复核目标，避免误拒无关更新。
          scope=await ledger.update(parent.identity.taskId,undefined,t=>{
            if (!canReply(t.status) || !t.pendingAskSeqs.includes(resolvedTargetSeq!)) {
              throw new BotGroupValidationError("拍板状态已变化","botgroup_busy",409);
            }
            t.pendingAskSeqs=t.pendingAskSeqs.filter(seq=>seq!==resolvedTargetSeq);
            t.status="running";
            return {...deliveryScope(t,addWave(t,queueTargetBotIds,userMessage.id,"queue",1,lead,userMessage.seq)),replyToAskSeq:resolvedTargetSeq};
          },true);
        } else if (continued) {
          scope = await ledger.update(continued.identity.taskId, continued.revision, t => {
            // 旧汇总已失去执行者，保留结果证据，由人工追加波次接管收口。
            if (t.status === "interrupted_by_restart") {
              for (const w of Object.values(t.waves)) w.synthesisState = "settled";
              delete t.recoveryNotifiedAt;
            }
            t.status = "running";
            return deliveryScope(t, addWave(t, queueTargetBotIds, userMessage.id, "queue", 1, lead, userMessage.seq));
          }, true);
        } else {
          const src=input.sourceMeta;
          const task=await ledger.createTask({groupId:group.id,rootSeq:userMessage.seq,taskId:`${group.id}:${userMessage.seq}`,
            origin:src?"dispatch":"human",dispatchId:src?.dispatchId},queueTargetBotIds,userMessage.id,lead,src && {
              dispatchId:src.dispatchId,sourceBotId:src.sourceBotId,sourceThreadId:src.sourceThreadId,sourceMessageId:src.sourceMessageId,
              autoCallback:src.autoCallback===true,wakeSourceBot:src.wakeSourceBot!==false,status:"tracking",attempts:0});
          scope=deliveryScope(task);
        }
        } catch(error) {
          // 若主事务（含 addWave）失败，尽力同步清理原任务中已核销的悬空 pendingAskSeqs，不掩盖原始异常。
          if (parent && resolvedTargetSeq !== undefined) {
            await ledger.write((f) => {
              const t = f.tasks[parent.identity.taskId];
              if (!t || !t.pendingAskSeqs.includes(resolvedTargetSeq!)) return;
              t.pendingAskSeqs = t.pendingAskSeqs.filter((seq) => seq !== resolvedTargetSeq);
              if (t.status === "waiting_user" && t.pendingAskSeqs.length === 0 && !t.intents.some(inFlight)) {
                t.status = "needs_attention";
                t.attentionReason = "拍板登记中断，未启动后续执行";
              }
              t.revision++;
              t.updatedAt = this.nowIso();
            }).catch(() => undefined);
          }
          await this.appendAndBroadcastMessage(group.id,{senderType:"system",senderName:"群聊调度",kind:"stage_event",
            content:"本次任务登记中断，未启动执行，请核对原消息。",meta:{sourceMessageSeqs:[userMessage.seq]}});
          throw error;
        }
      }
      if (latestPendingAsks === undefined) {
        latestPendingAsks = (await this.store.getMessageIndex(group.id)).pendingAsks ?? [];
      }

      if (
        this.memoryBridge?.enqueueBatchTurn
        && (this.memoryBridge as { turnCaptureMode?: string }).turnCaptureMode === "batch_distill"
        && content.trim()
      ) {
        const projectInfo = group.workspacePath
          ? await resolveCanonicalProjectId(group.workspacePath).catch(() => undefined)
          : undefined;
        this.memoryBridge.enqueueBatchTurn({
          key: `group:${group.id}`,
          channel: "botgroup",
          ctx: {
            groupId: group.id,
            ...(projectInfo ? { projectId: projectInfo.projectId, canonicalRepoRoot: projectInfo.canonicalRepoRoot } : {}),
          },
          ...(isExplicitRuleCommandText(content) ? { flushImmediately: true } : {}),
          turn: {
            speakerType: "user",
            speakerName: senderName,
            content,
            sourceRef: `botgroup:${group.id}#${userMessage.seq}`,
            createdAt: userMessage.createdAt,
          },
        });
      }

      // 记录已被本轮实时引导消化的消息 seq，避免下轮续聊 delta 重复喂入同一条指令。
      if (steeredTargets.length > 0) {
        await this.recordSteeredSeq(group.id, steeredTargets, userMessage.seq);
        if (ledger) {
          for (const target of steeredTargets) {
            if (!target.taskScope) continue;
            // 原回合可能刚在消息落盘前完成结算；best-effort 回填锚点不阻断返回。
            await ledger
              .recordSteeredMessage(target.taskScope.taskId, target.taskScope.intentId, userMessage.seq)
              .catch((error) => {
                console.warn("[botgroup-steer] 写入账本热注入锚点失败:", error);
              });
          }
        }
      }

      const leadMember = availableMembers.find((m) => m.role === "lead") ?? availableMembers[0];
      this.interruptedChatGroups.delete(group.id);
      const matchedAskContext = targetAskItem
        ?? (resolvedTargetSeq !== undefined
          ? currentPendingAsks.find((item) => item.seq === resolvedTargetSeq)
          : undefined);
      const askContextPrefix = matchedAskContext
        ? `[针对待拍板问询 #${matchedAskContext.seq}「${matchedAskContext.question}」${
            matchedAskContext.options?.length ? `（选项：${matchedAskContext.options.join(" / ")}）` : ""
          }的管理员拍板]\n`
        : "";
      const deliveryContent = `${askContextPrefix}${appendGroupAttachmentsToPrompt(content, attachments)}`;

      if (forceInterrupt) {
        // 管理员显式要求强制打断：中止当前在途会话、清理续聊绑定以开启全新会话，再启动新一轮协作链。
        const interruptedBots = await this.abortActiveGroupSessionsWithBots(group.id, "forced_interrupt");
        const botsToReset = new Set<string>([...interruptedBots, ...decision.targetBotIds]);
        await Promise.all(
          [...botsToReset].map((botId) => this.store.clearMemberSessions(group.id, botId).catch(() => undefined)),
        );
        this.deliveryCoordinator.startFreshChain({
          groupId: group.id,
          scope, shadow:resolveTaskIsolationMode(group)==="shadow",
          senderName: userMessage.senderName,
          content: deliveryContent,
          targetBotIds: decision.targetBotIds,
          maxHops: group.orchestration.maxAutonomousHops ?? BOTGROUP_DEFAULT_AUTONOMOUS_HOPS,
          maxPingPongRounds: group.orchestration.maxPingPongRounds ?? BOTGROUP_DEFAULT_PINGPONG_LIMIT,
          fanInEnabled: group.orchestration.autonomousEnabled !== false,
          defaultSynthesizerBotId: leadMember?.botId,
          sourceMessageSeq: userMessage.seq,
        });
      } else if (queueTargetBotIds.length > 0) {
        // 仅对未走实时 steer 消化的目标启动/排队协作链（已实时 steer 的成员已在当前轮次内接收）。
        this.deliveryCoordinator.startChain({
          groupId: group.id, supplement: !!continued,
          scope, shadow:resolveTaskIsolationMode(group)==="shadow",
          senderName: userMessage.senderName,
          content: deliveryContent,
          targetBotIds: queueTargetBotIds,
          maxHops: group.orchestration.maxAutonomousHops ?? BOTGROUP_DEFAULT_AUTONOMOUS_HOPS,
          maxPingPongRounds: group.orchestration.maxPingPongRounds ?? BOTGROUP_DEFAULT_PINGPONG_LIMIT,
          fanInEnabled: group.orchestration.autonomousEnabled !== false,
          defaultSynthesizerBotId: leadMember?.botId,
          sourceMessageSeq: userMessage.seq,
        });
      }

      const lastPendingQuestion = latestPendingAsks.at(-1)?.question;
      return {
        userMessage,
        routedBotIds: decision.targetBotIds,
        routeReason: decision.reason,
        steeredBotIds,
        pendingAsk: latestPendingAsks.length > 0,
        pendingAskCount: latestPendingAsks.length,
        ...(lastPendingQuestion ? { pendingAskQuestion: lastPendingQuestion } : {}),
        pendingAsks: latestPendingAsks,
      };
    });
      });
    const barrier=route.then(()=>undefined,()=>undefined);
    this.humanRoutes.set(groupId,barrier);
    try { return await route; }
    finally { if (this.humanRoutes.get(groupId)===barrier) this.humanRoutes.delete(groupId); }
  }

  /** 单卡忽略接口：仅变更单张 ask_user 卡片状态为 dismissed 并广播 ask_updated，不写入聊天消息、不唤醒 bot。 */
  async dismissAskUser(
    groupId: string,
    askRef: string | number,
    reason?: string,
  ): Promise<{
    alreadySettled: boolean;
    ask: {
      messageId: string;
      seq: number;
      askUserStatus: BotGroupAskUserStatus;
      askResolvedBySeq?: number;
      askResolvedAt?: string;
    };
    pendingAsk: boolean;
    pendingAskCount: number;
    pendingAskQuestion?: string;
    pendingAsks: BotGroupPendingAskItem[];
  }> {
    const id = assertValidGroupId(groupId);
    const group = await this.store.getGroup(id);
    if (!group) {
      throw new BotGroupValidationError(`研发群 ${id} 不存在`, "botgroup_not_found", 404);
    }

    let target: { seq?: number; messageId?: string };
    if (typeof askRef === "number") {
      if (!Number.isInteger(askRef) || askRef <= 0) {
        throw new BotGroupValidationError("askRef 必须为正整数 seq 或消息 ID", "botgroup_invalid_ask_ref", 400);
      }
      target = { seq: askRef };
    } else {
      const trimmed = String(askRef ?? "").trim();
      if (!trimmed) {
        throw new BotGroupValidationError("askRef 不能为空", "botgroup_invalid_ask_ref", 400);
      }
      if (/^\d+$/.test(trimmed)) {
        const parsedSeq = Number(trimmed);
        if (!Number.isSafeInteger(parsedSeq) || parsedSeq <= 0) {
          throw new BotGroupValidationError("askRef seq 无效", "botgroup_invalid_ask_ref", 400);
        }
        target = { seq: parsedSeq };
      } else {
        target = { messageId: trimmed };
      }
    }

    const normalizedReason = typeof reason === "string" && reason.trim()
      ? reason.trim().slice(0, 64)
      : "user_dismissed";
    const settled = await this.store.settlePendingAsk(id, target, {
      status: "dismissed",
      reason: normalizedReason,
      resolvedAt: this.nowIso(),
    });
    if (!settled.found || !settled.ask || !settled.currentStatus) {
      throw new BotGroupValidationError("找不到指定的待拍板卡片", "botgroup_ask_not_found", 404);
    }

    if (settled.settled) {
      if (settled.ask.meta?.taskId) await this.ledger(id).update(settled.ask.meta.taskId,undefined,t=>{
        t.pendingAskSeqs=t.pendingAskSeqs.filter(seq=>seq!==settled.ask!.seq);
        settle(t);
      });
      if (settled.ask.meta?.taskId) void this.taskCallbacks.notifyTask(id,settled.ask.meta.taskId)
        .catch(()=>console.warn("[群回传] 卡片处理后待核对",id));
      this.taskBoardStore.scheduleGroupSync(id);
      this.broadcastAskUpdated(
        id,
        [
          {
            messageId: settled.ask.id,
            seq: settled.ask.seq,
            askUserStatus: "dismissed",
            ...(typeof settled.ask.meta?.askResolvedAt === "string"
              ? { askResolvedAt: settled.ask.meta.askResolvedAt }
              : {}),
          },
        ],
        settled.pendingAsks,
        settled.ask.seq,
      );
    }

    const lastPendingQuestion = settled.pendingAsks.at(-1)?.question;
    return {
      alreadySettled: settled.alreadySettled,
      ask: {
        messageId: settled.ask.id,
        seq: settled.ask.seq,
        askUserStatus: settled.currentStatus,
        ...(settled.resolvedBySeq !== undefined ? { askResolvedBySeq: settled.resolvedBySeq } : {}),
        ...(typeof settled.ask.meta?.askResolvedAt === "string"
          ? { askResolvedAt: settled.ask.meta.askResolvedAt }
          : {}),
      },
      pendingAsk: settled.pendingAsks.length > 0,
      pendingAskCount: settled.pendingAsks.length,
      ...(lastPendingQuestion ? { pendingAskQuestion: lastPendingQuestion } : {}),
      pendingAsks: settled.pendingAsks,
    };
  }

  private computeBootstrapHash(input: {
    provider: string;
    providerConfigId?: string;
    model?: string;
    workspacePath?: string;
    permissionMode: string;
    memberRole: string;
    capabilitiesSignature?: string;
    identity: string;
    soul: string;
    skillsSignature: string;
    worktreeWorkspacePath?: string;
    deliverablesDir?: string;
    botGroupActionToolsEnabled: boolean;
  }): string {
    return createHash("sha256")
      .update(
        JSON.stringify([
          input.provider,
          input.providerConfigId ?? "",
          input.model ?? "",
          input.workspacePath ?? "",
          input.permissionMode,
          input.memberRole,
          ...(input.capabilitiesSignature ? [input.capabilitiesSignature] : []),
          input.identity,
          input.soul,
          input.skillsSignature,
          input.worktreeWorkspacePath ?? "",
          input.deliverablesDir ?? "",
          input.botGroupActionToolsEnabled,
        ]),
      )
      .digest("hex")
      .slice(0, 16);
  }

  private async executeDeliveryBatch(ctx: {
    groupId: string;
    targetBotId: string;
    generation: number;
    batch: BotGroupDeliveryItem[];
    getActiveGenerations: () => number[];
    isCancelled: (expectedGeneration?: number) => boolean;
  }): Promise<void> {
    if (ctx.isCancelled() || this.interruptedChatGroups.has(ctx.groupId)) return;

    const group = await this.store.getGroup(ctx.groupId);
    if (!group || !group.enabled) return;

    const resolved = await this.resolveMemberBot(group, ctx.targetBotId);
    if (!resolved) {
      const scope=ctx.batch[0]?.scope;
      if (scope) await this.ledger(ctx.groupId).update(scope.taskId,undefined,t=>{
        if (t.status==="running") { t.status="needs_attention"; t.attentionReason="member_unavailable"; }
      });
      return;
    }
    const botsById = new Map<string, TaskBotConfig>();
    const nameByBotId = new Map<string, string>();
    const memberDescriptionsByBotId = new Map<string, string>();
    const availableMembers: BotGroupMemberBinding[] = [];
    const availableMemberIds = new Set<string>();
    for (const m of group.members) {
      const bot = await this.taskBotStore.getBot(m.botId);
      if (bot) {
        botsById.set(m.botId, bot);
        nameByBotId.set(m.botId, bot.name);
        if (bot.description) memberDescriptionsByBotId.set(m.botId, bot.description);
        if (bot.enabled) {
          availableMembers.push(m);
          availableMemberIds.add(m.botId);
        }
      }
    }

    const primaryGeneration = ctx.getActiveGenerations().find((g) => !ctx.isCancelled(g)) ?? ctx.generation;
    const primaryBatchItems = ctx.batch.filter((item) => item.generation === primaryGeneration);
    const primarySourceItems = (primaryBatchItems.length > 0 ? primaryBatchItems : ctx.batch).map((item) => ({
      hop: item.hop,
      // 显式汇总轮开启的是新波次，不携带旧波次 parallelWaveId 参与同波防重。
      ...(item.isSynthesis ? { isSynthesis: true } : { parallelWaveId: item.parallelWaveId }),
      ...(item.scope?.waveKey ? { waveKey: item.scope.waveKey } : {}),
    }));
    const sourceMessageSeqs = [
      ...new Set(
        ctx.batch
          .map((item) => item.sourceMessageSeq)
          .filter((seq): seq is number => typeof seq === "number" && Number.isFinite(seq)),
      ),
    ];
    const parallelWaveIds = [
      ...new Set(
        ctx.batch
          .map((item) => item.parallelWaveId)
          .filter((waveId): waveId is string => Boolean(waveId)),
      ),
    ];
    const isAutonomousBatch = ctx.batch.some((item) => item.fromType === "bot");
    const effectiveHop = Math.max(...ctx.batch.map((item) => item.hop));
    const primaryEffectiveHop = primaryBatchItems.length > 0
      ? Math.max(...primaryBatchItems.map((item) => item.hop))
      : effectiveHop;
    const abortSignal = this.resetMemberAbortSignal(group.id, resolved.bot.id);
    const item = ctx.batch[0]!;
    const scope = item.scope;
    const ledger = scope && this.ledger(group.id);
    if (scope && resolveTaskIsolationMode(group)!=="enforced") return;
    const ownerKey = this.memberAbortKey(group.id,resolved.bot.id);
    const delivery = ledger && scope && await beginDelivery(ledger,scope.taskId,scope.waveKey,ctx.targetBotId,
      scope.intents[ctx.targetBotId],!!item.isSynthesis,item.hop);
    if (scope) this.owners.set(ownerKey,{scope,signal:abortSignal});
    const outcome = async (status:"failed"|"completed"|"passed",resultSeq?:number,ask=false)=>{
      if (delivery && ledger && scope) await ledger.recordOutcome(scope.taskId,undefined,{
        botId:ctx.targetBotId,intentId:delivery.intentId,status,resultSeq},ask,item.waitForLeadOnPass);
    };
    const isTurnCancelled = () => abortSignal.aborted || ctx.isCancelled() || this.interruptedChatGroups.has(group.id);
    const shouldEmitInterruptedTerminal = (): boolean => {
      if (!isAutonomousBatch) return false;
      const reason = abortSignal.aborted ? abortSignal.reason : undefined;
      return (
        reason !== "reset_context"
        && reason !== "delete_group"
        && reason !== "forced_interrupt"
        && reason !== "service_destroy"
      );
    };

    let currentTurnId: string | undefined;
    const turnStartedAtMs = this.now().getTime();
    try {
      const boundWorkspace = group.workspacePath?.trim() || undefined;
      const worktreeMode = group.worktreeMode ?? "isolated";
      const deliverablesDir = await this.store.ensureGroupWorkspace(group.id);
      let effectiveWorkspace: string;
      let worktreeInfo: { workspacePath: string; branch?: string; sourceRepoPath: string } | undefined;

      if (boundWorkspace) {
        if (worktreeMode === "isolated") {
          // 绑定代码仓的群默认按群共享 1 个隔离 Git worktree，同群成员互通改动且零污染主仓库工作区。
          const prepared = await this.ensureWorktreeImpl({
            groupId: group.id,
            repoWorkspacePath: boundWorkspace,
            worktreesRoot: this.store.worktreesDirForGroup(group.id),
          });
          effectiveWorkspace = prepared.workspacePath;
          if (prepared.usedWorktree) {
            worktreeInfo = {
              workspacePath: prepared.workspacePath,
              branch: prepared.gitBranch,
              sourceRepoPath: boundWorkspace,
            };
          }
        } else {
          effectiveWorkspace = boundWorkspace;
        }
      } else {
        // 未绑定代码仓库的咨询/分析型群自动使用该群独立交付目录，避免底层 Provider 因空目录报错或误绑代码仓。
        effectiveWorkspace = deliverablesDir;
      }

      const projectInfo = boundWorkspace && this.memoryBridge
        ? await resolveCanonicalProjectId(effectiveWorkspace).catch(() => undefined)
        : undefined;
      if (projectInfo && this.memoryBridge) {
        this.memoryBridge.syncRepoMapAsync(projectInfo.canonicalRepoRoot, "startup");
      }
      const memoryScopeCtx: MemoryScopeContext = {
        botId: resolved.bot.id,
        groupId: group.id,
        botHomeDir: resolved.botHomeDir,
        ...(projectInfo
          ? { projectId: projectInfo.projectId, canonicalRepoRoot: projectInfo.canonicalRepoRoot }
          : {}),
      };
      const supportsMemoryMcp = supportsMemoryMcpForProvider(resolved.bot.provider);
      const autonomousEnabled = group.orchestration.autonomousEnabled !== false;
      const isSynthesisTurn = ctx.batch.some((item) => item.isSynthesis);
      const maxAutonomousHops = this.deliveryCoordinator.getChainMaxHops(group.id, primaryGeneration) ?? 0;

      const isScheduledGeneration = scope ? scope.origin === "schedule" : this.scheduledGenerationsByGroup.get(group.id) === primaryGeneration;
      const collaborationEnabled = !!item.todo?.planOnly || (autonomousEnabled && !isScheduledGeneration && availableMembers.length > 1);
      const toolsEnabled = collaborationEnabled && supportsMemoryMcp && this.botGroupActionToolsEnabled && !!this.botGroupActionToolPolicy;
      const parallel = (!!delivery && !isSynthesisTurn && delivery.w.participantBotIds.length>1) || this.deliveryCoordinator.hasOtherActiveBranches(group.id, primaryGeneration, resolved.bot.id);
      const remainingHopsAtStart = this.deliveryCoordinator.getRemainingHops(group.id, primaryGeneration)
        ?? Math.max(0, maxAutonomousHops - primaryEffectiveHop);
      const allowedVerifyTargets = new Set(
        availableMembers
          .filter((m) => canMemberVerifyDeploy(m, group.capabilityPolicyMode))
          .map((m) => m.botId),
      );
      const waveEligibility = delivery && scope ? {
        participantBotIds: delivery.w.participantBotIds,
        isExplicitSynthesisTurn: isSynthesisTurn,
        alreadyDispatchedTargets: new Set(delivery.w.dispatchedTargets),
      } : undefined;
      const allowedTargetBotIds = computeAllowedDelegateTargetBotIds({
        senderBotId: resolved.bot.id,
        availableMemberIds,
        origin: scope?.origin ?? (isScheduledGeneration ? "schedule" : "human"),
        allowedVerifyTargets,
        wave: waveEligibility,
      });
      const delegateCapGate = evaluateMemberCapabilityGate(
        resolved.member,
        "orchestrate.delegate",
        group.capabilityPolicyMode,
      );
      const askUserCapGate = evaluateMemberCapabilityGate(
        resolved.member,
        "approval.request",
        group.capabilityPolicyMode,
      );
      if (delegateCapGate.shadowDenied || askUserCapGate.shadowDenied) {
        console.warn("[botgroup-capability-shadow-diff]", JSON.stringify({
          groupId: group.id,
          botId: resolved.bot.id,
          role: resolved.member.role,
          policyMode: "shadow",
          wouldDenyCapabilities: [
            ...(delegateCapGate.shadowDenied ? ["orchestrate.delegate"] : []),
            ...(askUserCapGate.shadowDenied ? ["approval.request"] : []),
          ],
        }));
      }
      const actionContext: BotGroupActionContext = {
        groupId: group.id,
        botId: resolved.bot.id,
        members: availableMembers,
        nameByBotId,
        allowDelegate: delegateCapGate.allowed && !item.recoveryOnly && !item.todo?.planOnly && !parallel && remainingHopsAtStart > 0 && allowedTargetBotIds.size > 0,
        allowAskUser: askUserCapGate.allowed && !parallel && !this.deliveryCoordinator.shouldDeferAskUserToFanIn(
          group.id, primaryGeneration, resolved.bot.id, primaryEffectiveHop, primarySourceItems,
        ),
        ...(!delegateCapGate.allowed ? { delegateCapabilityDenied: true } : {}),
        ...(!askUserCapGate.allowed ? { askUserCapabilityDenied: true } : {}),
        allowedTargetBotIds,
        maxDelegateCount: Math.min(3, Math.max(0, remainingHopsAtStart)),
        origin: scope?.origin ?? (isScheduledGeneration ? "schedule" : "human"),
        allowedVerifyTargets,
        ...(waveEligibility ? { wave: waveEligibility } : {}),
      };
      const resolvedMemberCapsForBootstrap = resolveMemberCapabilities(
        resolved.member,
        group.capabilityPolicyMode,
      );
      const capabilitiesSignature =
        resolvedMemberCapsForBootstrap.policyMode === "enforced"
          ? JSON.stringify({
              mode: resolvedMemberCapsForBootstrap.policyMode,
              caps: Array.from(resolvedMemberCapsForBootstrap.effectiveCapabilities).sort(),
              scopes: resolved.member.resourceScopes ?? null,
            })
          : undefined;
      const staticInstructions = (item.todo?.planOnly ? "[TODO_AUTO_PLAN_ONLY] 只读分析并提请拍板，禁止写入、派发、推送或重启。\n" : "") + buildGroupChatStaticInstructions({
        group,
        member: resolved.member,
        bot: resolved.bot,
        botHomeDir: resolved.botHomeDir,
        coreFiles: resolved.coreFiles,
        knowledgeFiles: resolved.knowledgeFiles,
        nameByBotId,
        deliverablesDir,
        ...(worktreeInfo ? { worktreeInfo } : {}),
        ...(this.memoryBridge ? { compactMemory: true, supportsMemoryTools: supportsMemoryMcp } : {}),
        botGroupActionToolsEnabled: toolsEnabled,
      });
      const bootstrapHash = this.computeBootstrapHash({
        provider: resolved.bot.provider,
        providerConfigId: resolved.bot.providerConfigId,
        model: resolved.bot.model,
        workspacePath: effectiveWorkspace,
        permissionMode: item.todo?.planOnly ? "ask" : resolved.bot.permissionMode,
        memberRole: resolved.member.role,
        ...(capabilitiesSignature ? { capabilitiesSignature } : {}),
        identity: resolved.coreFiles.identity.trim(),
        soul: resolved.coreFiles.soul.trim(),
        skillsSignature: formatBotGroupSkillsSignature(resolved.bot.skills),
        worktreeWorkspacePath: worktreeInfo?.workspacePath,
        deliverablesDir,
        botGroupActionToolsEnabled: toolsEnabled,
      });
      const softConfigSnapshot = buildBotGroupSoftConfigSnapshot({
        group,
        member: resolved.member,
        bot: resolved.bot,
        botHomeDir: resolved.botHomeDir,
        coreFiles: resolved.coreFiles,
        knowledgeFiles: resolved.knowledgeFiles,
        nameByBotId,
      });
      const softConfigHash = computeBotGroupSoftConfigHash(softConfigSnapshot);
      // 定时触发轮与 planOnly 只读规划轮作为临时隔离轮次运行，不复用也不覆盖主会话绑定以保护长缓存。
      const ephemeralTurn = Boolean(isScheduledGeneration || item.todo?.planOnly);

      const memberSessions = ephemeralTurn ? {} : await this.store.getMemberSessions(group.id);
      const prevBinding = ephemeralTurn ? undefined : memberSessions[resolved.bot.id];
      let expectedSession = prevBinding?.sessionId;
      let expectedVersion = prevBinding?.updatedAt;
      const existingNative = prevBinding?.sessionId
        ? this.sessions.getSessionById(prevBinding.sessionId)
        : undefined;
      const isNativeResumable = Boolean(
        existingNative
        && (
          existingNative.status === "completed"
          || (
            (existingNative.status === "failed" || existingNative.status === "cancelled")
            && existingNative.canResume !== false
            && Boolean(existingNative.providerSessionId?.trim())
          )
        ),
      );
      const canContinue = Boolean(
        !ephemeralTurn
        && prevBinding
        && this.sessions.continueSession
        && prevBinding.bootstrapHash === bootstrapHash
        && prevBinding.provider === resolved.bot.provider
        && (prevBinding.providerConfigId ?? undefined) === (resolved.bot.providerConfigId ?? undefined)
        && (prevBinding.workspacePath ?? undefined) === effectiveWorkspace
        && prevBinding.turnCount < BOTGROUP_MEMBER_SESSION_MAX_TURNS
        && existingNative
        && existingNative.provider === resolved.bot.provider
        && (existingNative.providerConfigId ?? undefined) === (resolved.bot.providerConfigId ?? undefined)
        && isNativeResumable,
      );
      const softConfigUpdateNotice = canContinue && prevBinding
        ? buildBotGroupSoftConfigUpdateNotice(prevBinding.softConfigHash, softConfigHash, softConfigSnapshot)
        : "";

      let plannedRebuildReason: BotGroupSessionRebuildReason | undefined;
      let plannedRebuildDetail: string | undefined;
      if (!canContinue) {
        if (ephemeralTurn) {
          plannedRebuildReason = "initial";
          plannedRebuildDetail = item.todo?.planOnly
            ? "只读规划临时隔离会话"
            : "定时任务临时隔离会话";
        } else if (!prevBinding || !prevBinding.sessionId) {
          const wasManualReset = await this.store
            .consumeManualReset(group.id, resolved.bot.id)
            .catch(() => false);
          if (wasManualReset) {
            plannedRebuildReason = "manual_reset";
            plannedRebuildDetail = "管理员手动开启新话题重置上下文";
          } else if (prevBinding && !prevBinding.sessionId) {
            plannedRebuildReason = "session_missing";
            plannedRebuildDetail = "历史绑定会话 ID 缺失，已重建会话";
          } else {
            plannedRebuildReason = "initial";
            plannedRebuildDetail = "成员首次创建协作会话";
          }
        } else if (
          prevBinding.provider !== resolved.bot.provider
          || (prevBinding.providerConfigId ?? undefined) !== (resolved.bot.providerConfigId ?? undefined)
        ) {
          plannedRebuildReason = "provider_changed";
          plannedRebuildDetail = `模型源变更为 ${resolved.bot.provider}`;
        } else if ((prevBinding.workspacePath ?? undefined) !== effectiveWorkspace) {
          plannedRebuildReason = "workspace_changed";
          plannedRebuildDetail = "群工作区路径变更";
        } else if (prevBinding.bootstrapHash !== bootstrapHash) {
          plannedRebuildReason = "bootstrap_changed";
          plannedRebuildDetail = "人设、群配置或模型参数变更";
        } else if (prevBinding.turnCount >= BOTGROUP_MEMBER_SESSION_MAX_TURNS) {
          plannedRebuildReason = "max_turns";
          plannedRebuildDetail = `已达连续 ${BOTGROUP_MEMBER_SESSION_MAX_TURNS} 轮上限，开启轻量新会话`;
        } else if (!existingNative) {
          plannedRebuildReason = "session_missing";
          plannedRebuildDetail = "底层原生会话已不在运行或已清理";
        } else if (
          existingNative.provider !== resolved.bot.provider
          || (existingNative.providerConfigId ?? undefined) !== (resolved.bot.providerConfigId ?? undefined)
        ) {
          plannedRebuildReason = "provider_changed";
          plannedRebuildDetail = `底层会话模型源不一致（${existingNative.provider}）`;
        } else if (!this.sessions.continueSession) {
          plannedRebuildReason = "continue_failed";
          plannedRebuildDetail = "当前运行时不支持续聊，已新建会话";
        } else {
          plannedRebuildReason = "continue_failed";
          plannedRebuildDetail = `原底层会话状态为 ${existingNative.status}，无法续聊`;
        }
      }

      const fallbackHandoverCapsule = prevBinding?.handoverCapsule;
      const fallbackCapsuleChars = fallbackHandoverCapsule
        ? (formatHandoverCapsuleForPrompt(fallbackHandoverCapsule).length || undefined)
        : undefined;
      const plannedHandoverCapsule = !canContinue && plannedRebuildReason !== "manual_reset"
        ? prevBinding?.handoverCapsule
        : undefined;
      const plannedCapsuleChars = plannedHandoverCapsule
        ? (formatHandoverCapsuleForPrompt(plannedHandoverCapsule).length || undefined)
        : undefined;

      const baseMemoryQueryHint = buildMemoryQueryHint(ctx.batch);
      const decisionContextMessages = needsDecisionContextForMemoryQuery(baseMemoryQueryHint)
        ? (await this.store.queryMessages(group.id, { limit: 12 }).catch(() => undefined))?.messages
        : undefined;
      const hasActiveDecisionContext =
        Boolean(decisionContextMessages && decisionContextMessages.length > 0)
        || needsDecisionContextForMemoryQuery(baseMemoryQueryHint);
      const memoryQueryHint = decisionContextMessages
        ? buildMemoryQueryHint(ctx.batch, decisionContextMessages)
        : baseMemoryQueryHint;
      const assembleMemory = async (includeRepoMapForce?: boolean) => {
        if (!this.memoryBridge) return undefined;
        const isRebuildOrReset = includeRepoMapForce === true || !canContinue || !prevBinding?.sessionId;
        const assembleOpts: MemoryPromptAssembleOptions = {
          includeRepoMap: true,
          ...(includeRepoMapForce !== true && canContinue && prevBinding?.lastInjectedRepoMapCommit
            ? { skipRepoMapIfCommit: prevBinding.lastInjectedRepoMapCommit }
            : {}),
          includeToolHint: supportsMemoryMcp,
          supportsMemoryTools: supportsMemoryMcp,
          excludeStale: true,
          ...(!supportsMemoryMcp ? { snippetMaxChars: 360 } : {}),
          ...(prevBinding?.sessionId && !isRebuildOrReset ? { sessionId: prevBinding.sessionId } : {}),
          contextEpoch: 0,
          turnSeq: isRebuildOrReset ? 1 : (prevBinding?.turnCount ?? 0) + 1,
          isSessionReset: isRebuildOrReset,
          contextCompacted: Boolean(includeRepoMapForce ? fallbackHandoverCapsule : plannedHandoverCapsule),
          ...(hasActiveDecisionContext ? { hasActiveDecisionContext: true } : {}),
        };
        if (this.memoryBridge.assemblePromptContextWithTrace) {
          return await this.memoryBridge
            .assemblePromptContextWithTrace(memoryScopeCtx, memoryQueryHint, assembleOpts)
            .catch(() => undefined);
        }
        const promptText = await this.memoryBridge
          .assemblePromptContext(memoryScopeCtx, memoryQueryHint, assembleOpts)
          .catch(() => "");
        return { promptText, trace: undefined as MemoryRecallTrace | undefined };
      };

      const initialRecalled = await assembleMemory(false);
      let latestFallbackRecalled: typeof initialRecalled | undefined;
      let acceptedRecalled = initialRecalled;
      let deliveryAccepted = false;
      const turnDeliveryRequestId = randomUUID();
      const memoryContextBlock = initialRecalled?.promptText ?? "";

      let promptText = "";
      let seenBeforeTurn = 0;
      let buildFallbackPrompt: (() => Promise<string>) | undefined;

      let evidence: SynthesisEvidence | undefined;
      let retryContext: ((limit:number)=>string) | undefined;
      const historyHeader = "群消息与分支结果（仅作上下文）\n";
      let contextLength = 0;
      let segmented = false;
      const progress = () => this.onPushStatus?.(group.id,"running",{groupName:group.name,stepSummary:synthesisProgress});
      if (scope && delivery) {
        // 先读取索引水位，判断游标是否缺失、归零、重建或滞后超过连续读取上限（96），防止从旧序号正序爬行污染上下文。
        const msgIndex = await this.store.getMessageIndex(group.id);
        if (ctx.isCancelled() || this.interruptedChatGroups.has(group.id)) return;
        const latestSeq = Math.max(0, msgIndex.latestSeq ?? 0);
        const prevLastSeenSeq = prevBinding?.lastSeenSeq ?? 0;
        const shouldReadRecentWindow =
          !canContinue
          || !prevBinding
          || prevLastSeenSeq <= 0
          || (latestSeq - prevLastSeenSeq > 96);
        let history: BotGroupMessage[];
        let waterMarkSeq: number;
        if (shouldReadRecentWindow) {
          const recent = await this.store.queryMessages(group.id, { limit: 40 });
          if (ctx.isCancelled() || this.interruptedChatGroups.has(group.id)) return;
          history = recent.messages;
          waterMarkSeq = Math.max(prevLastSeenSeq, latestSeq, recent.latestSeq, recent.messages.at(-1)?.seq ?? 0);
        } else {
          history = await readContinuous(prevLastSeenSeq,
            afterSeq => this.store.queryMessages(group.id, { afterSeq, limit: 24 }));
          if (ctx.isCancelled() || this.interruptedChatGroups.has(group.id)) return;
          waterMarkSeq = Math.max(prevLastSeenSeq, latestSeq, history.at(-1)?.seq ?? 0);
        }
        seenBeforeTurn = waterMarkSeq;
        const budget = !canContinue ? BOTGROUP_INITIAL_MESSAGES_CHAR_BUDGET :
          isAutonomousBatch ? BOTGROUP_DELTA_HANDOFF_CHAR_BUDGET : BOTGROUP_DELTA_GENERAL_CHAR_BUDGET;
        let context = "";
        const w = delivery.w;
        if (isSynthesisTurn) {
          const prepared = await prepareSynthesis(scope.taskId, w, delivery.anchors, history,
            seqs => this.store.getMessagesBySeqs(group.id, seqs));
          const { included } = prepared;
          if (prepared.size > 8000) this.synthesisMetrics.synthesisExpandedCount++;
          if (prepared.size > 16000) { segmented = true; this.synthesisMetrics.synthesisSegmentedCount++; progress(); }
          context = prepared.render(16000);
          contextLength = context.length;
          retryContext = prepared.render;
          evidence = {
            taskId: scope.taskId, waveKey: w.waveKey, revision: w.revision, turnId: delivery.intentId,
            senderBotId: ctx.targetBotId, consumedThroughSeq: seenBeforeTurn, included,
            handledSuggestionIds: w.suggestions.map(s => s.id),
          };
        } else {
          // 倒序按字符预算保留最新消息，避免超预算时卡死在老消息上并确保游标推进至最新水位。
          const steeredSet = new Set(prevBinding?.steeredSeqs ?? []);
          if (!canContinue) {
            // 首轮背景过滤自身、steered、源用户原话、bot_progress 与 stage_event，
            // 并折叠超长 file:// 链接后按 4000 字梯度衰减填充（最近 4 条 ≤600 字头尾保留，更早 ≤150 字单行）。
            const filtered = history.filter((m) => {
              if (m.senderBotId === ctx.targetBotId || steeredSet.has(m.seq)) return false;
              if (m.senderType !== "bot" && sourceMessageSeqs.includes(m.seq)) return false;
              if (m.kind === "bot_progress" || m.kind === "stage_event") return false;
              return true;
            });
            const formatted = formatInitialGroupMessagesWithBudget(filtered, budget);
            context = formatted ? `${formatted}\n` : "";
          } else {
            const keptLines: string[] = [];
            let usedChars = 0;
            const maxLineChars = 320;
            const maxItems = budget === BOTGROUP_DELTA_HANDOFF_CHAR_BUDGET ? 3 : Number.POSITIVE_INFINITY;
            for (let i = history.length - 1; i >= 0; i -= 1) {
              const m = history[i]!;
              if (m.senderBotId === ctx.targetBotId || steeredSet.has(m.seq)) continue;
              if (m.senderType !== "bot" && sourceMessageSeqs.includes(m.seq)) continue;
              if (m.kind === "bot_progress" || m.kind === "stage_event") continue;
              if (keptLines.length >= maxItems) break;
              const line = "#" + m.seq + " " + m.senderName + " " + m.content.slice(0, maxLineChars) + "\n";
              if (usedChars + line.length > budget) {
                // 若单条最新消息超出预算且尚未保留任何消息，截断到预算内保留最新一条。
                if (keptLines.length === 0 && budget > 0) {
                  keptLines.push(budget > 1 ? line.slice(0, budget - 1) + "\n" : line.slice(0, budget));
                }
                break;
              }
              keptLines.push(line);
              usedChars += line.length;
            }
            keptLines.reverse();
            context = keptLines.join("");
          }
        }
        if (evidence) evidence.consumedThroughSeq = seenBeforeTurn;
        // 历史证据置于任务之前，重建时同步带回现场摘要，避免任务正文被上下文淹没。
        const build = (mode: "initial" | "delta") => (context ? historyHeader + context + "\n" : "")
          + buildGroupChatTurnPrompt({
            mode,
            currentBotId: resolved.bot.id,
            deliveries: ctx.batch,
            messages: [],
            nameByBotId,
            memoryContextBlock,
            handoverCapsule: mode === "initial" ? (canContinue ? fallbackHandoverCapsule : plannedHandoverCapsule) : undefined,
          });
        promptText = build(canContinue ? "delta" : "initial");
        buildFallbackPrompt = async () => {
          // 续聊失败重建新会话时恢复 L0 Repo Map 注入，并拉取最新 40 条消息组装完整 initial 上下文。
          let draftRecalled = latestFallbackRecalled ?? initialRecalled;
          if (this.memoryBridge && draftRecalled?.trace && !draftRecalled.trace.repoMapIncluded) {
            const restored = await assembleMemory(true);
            if (restored) draftRecalled = restored;
          }
          latestFallbackRecalled = draftRecalled;
          const fallbackMemoryBlock = draftRecalled?.promptText ?? "";
          const [index, recent] = await Promise.all([
            this.store.getMessageIndex(group.id),
            this.store.queryMessages(group.id, { limit: 40 }),
          ]);
          seenBeforeTurn = Math.max(seenBeforeTurn, index.latestSeq ?? 0, recent.latestSeq, recent.messages.at(-1)?.seq ?? 0);
          if (evidence) evidence.consumedThroughSeq = seenBeforeTurn;
          const basePrompt = buildGroupChatTurnPrompt({
            mode: "initial",
            currentBotId: resolved.bot.id,
            deliveries: ctx.batch,
            messages: recent.messages,
            rollingSummary: index.rollingSummary,
            nameByBotId,
            ...(fallbackMemoryBlock ? { memoryContextBlock: fallbackMemoryBlock } : {}),
            ...(fallbackHandoverCapsule ? { handoverCapsule: fallbackHandoverCapsule } : {}),
          });
          return isSynthesisTurn && context ? `${historyHeader}${context}\n${basePrompt}` : basePrompt;
        };
      } else if (canContinue && prevBinding) {
        const delta = await this.store.queryMessages(group.id, {
          afterSeq: prevBinding.lastSeenSeq,
          limit: 24,
        });
        if (ctx.isCancelled() || this.interruptedChatGroups.has(group.id)) return;
        seenBeforeTurn = Math.max(
          prevBinding.lastSeenSeq,
          delta.latestSeq,
          delta.messages.at(-1)?.seq ?? 0,
        );
        if (item.shadow && seenBeforeTurn > (delta.messages.at(-1)?.seq ?? prevBinding.lastSeenSeq)) this.shadowMetrics.cursorDifferences++;
        const steeredSet = new Set(prevBinding.steeredSeqs ?? []);
        const deltaMessages = steeredSet.size > 0
          ? delta.messages.filter((m) => !steeredSet.has(m.seq))
          : delta.messages;
        promptText = buildGroupChatTurnPrompt({
          mode: "delta",
          currentBotId: resolved.bot.id,
          deliveries: ctx.batch,
          messages: deltaMessages,
          nameByBotId,
          ...(memoryContextBlock ? { memoryContextBlock } : {}),
        });
        buildFallbackPrompt = async () => {
          // 续聊失败重建新会话时恢复 L0 Repo Map 注入；仅保存重建草稿，待下游接受后再确认归属与记账。
          let draftRecalled = latestFallbackRecalled ?? initialRecalled;
          if (this.memoryBridge && draftRecalled?.trace && !draftRecalled.trace.repoMapIncluded) {
            const restored = await assembleMemory(true);
            if (restored) draftRecalled = restored;
          }
          latestFallbackRecalled = draftRecalled;
          const fallbackMemoryBlock = draftRecalled?.promptText ?? "";
          const [index, recent] = await Promise.all([
            this.store.getMessageIndex(group.id),
            this.store.queryMessages(group.id, { limit: 40 }),
          ]);
          seenBeforeTurn = Math.max(seenBeforeTurn, recent.latestSeq, recent.messages.at(-1)?.seq ?? 0);
          return buildGroupChatTurnPrompt({
            mode: "initial",
            currentBotId: resolved.bot.id,
            deliveries: ctx.batch,
            messages: recent.messages,
            rollingSummary: index.rollingSummary,
            nameByBotId,
            ...(fallbackMemoryBlock ? { memoryContextBlock: fallbackMemoryBlock } : {}),
            ...(fallbackHandoverCapsule ? { handoverCapsule: fallbackHandoverCapsule } : {}),
          });
        };
      } else {
        const [index, recent] = await Promise.all([
          this.store.getMessageIndex(group.id),
          this.store.queryMessages(group.id, { limit: 40 }),
        ]);
        if (ctx.isCancelled() || this.interruptedChatGroups.has(group.id)) return;
        seenBeforeTurn = Math.max(recent.latestSeq, recent.messages.at(-1)?.seq ?? 0);
        promptText = buildGroupChatTurnPrompt({
          mode: "initial",
          currentBotId: resolved.bot.id,
          deliveries: ctx.batch,
          messages: recent.messages,
          rollingSummary: index.rollingSummary,
          nameByBotId,
          ...(memoryContextBlock ? { memoryContextBlock } : {}),
          ...(plannedHandoverCapsule ? { handoverCapsule: plannedHandoverCapsule } : {}),
        });
      }

      if (canContinue && softConfigUpdateNotice) {
        promptText = `${softConfigUpdateNotice}\n\n${promptText}`;
      }
      if (item.recoveryOnly) promptText += "\n本轮仅根据已有分支结果汇总，禁止重新执行任务、修改文件或再次派单。";
      const batchText = ctx.batch.map((item) => item.task).join("\n");
      const mentionsScheduleIntent = !item.recoveryOnly && scope?.origin !== "deploy_verify" && !isScheduledGeneration
        && Boolean(this.scheduleContext)
        && /定时|提醒|计划任务|巡检|周期|每天|每周|每月|小时后|分钟后|点帮我|schedule|cron|remind/iu.test(batchText);

      if (mentionsScheduleIntent && this.scheduleContext) {
        const scheduleDirective = buildBotSchedulePromptDirective({
          scope: {
            kind: "botgroup",
            groupId: group.id,
            groupName: group.name,
            memberBotIds: group.members.map((m) => m.botId),
          },
          existingSchedules: this.scheduleContext.store.listSchedules({
            executionMode: "botgroup",
            targetGroupId: group.id,
            limit: 20,
          }).items,
          now: this.now(),
        });
        promptText = `${promptText}\n\n${scheduleDirective}`;
      }

      let claimedToolCalls: MemoryToolCallTrace[] = [];
      let turn: Awaited<ReturnType<BotGroupService["runBotTurn"]>>;
      try {
        const invoke = (attempt:number) => this.runBotTurn({
          synthesisProgressLabel: segmented || attempt ? synthesisProgress : undefined,
          group,
          resolved,
          stage: "chat",
          workspacePath: effectiveWorkspace,
          isCodeRepo: Boolean(boundWorkspace),
          ...(worktreeInfo?.branch ? { workspaceBranch: worktreeInfo.branch } : {}),
          planOnly: item.todo?.planOnly,
          permissionMode: item.todo?.planOnly ? "ask" : resolved.bot.permissionMode,
          prompt: promptText,
          hiddenInstructions: staticInstructions,
          title: `[群协作] ${group.name} · ${resolved.bot.name}`,
          isCancelled: isTurnCancelled,
          abortSignal,
          sourceMessageSeqs,
          ...(scope && delivery
            ? {
                taskScope: {
                  taskId: scope.taskId,
                  rootSeq: Number(scope.taskId.slice(scope.taskId.lastIndexOf(":") + 1)),
                  waveKey: delivery.w.waveKey,
                  intentId: delivery.intentId,
                },
              }
            : {}),
          turnCountHint: canContinue && prevBinding ? prevBinding.turnCount + 1 : 1,
          ...(plannedRebuildReason ? { rebuildReason: plannedRebuildReason } : {}),
          ...(plannedRebuildDetail ? { rebuildDetail: plannedRebuildDetail } : {}),
          ...(plannedCapsuleChars !== undefined ? { handoverCapsuleChars: plannedCapsuleChars } : {}),
          ...(fallbackCapsuleChars !== undefined ? { fallbackCapsuleChars } : {}),
          ...(this.memoryBridge && supportsMemoryMcp ? { memoryToolsEnabled: true, memoryContext: memoryScopeCtx } : {}),
          ...(collaborationEnabled ? { actionContext, actionToolsEnabled: toolsEnabled } : {}),
          ...(!attempt && canContinue && prevBinding ? { reuseSessionId: prevBinding.sessionId, buildFallbackPrompt } : {}),
          onSessionAccepted: async ({ sessionId: acceptedSessionId, reusedSession, attempt, usedFallbackPrompt }) => {
            const chosen = usedFallbackPrompt && latestFallbackRecalled
              ? latestFallbackRecalled
              : initialRecalled;
            deliveryAccepted = true;
            if (chosen?.trace) {
              acceptedRecalled = {
                ...chosen,
                trace: {
                  ...chosen.trace,
                  delivery: "accepted",
                },
              };
              if (this.memoryBridge?.confirmMemoryDelivery && chosen.trace.recalledEntries.length > 0) {
                await this.memoryBridge
                  .confirmMemoryDelivery({
                    requestId: turnDeliveryRequestId,
                    contextGeneration: `${primaryGeneration}:${acceptedSessionId}:${reusedSession ? "continue" : "start"}:${attempt}`,
                    ctx: memoryScopeCtx,
                    sessionId: acceptedSessionId,
                    contextEpoch: 0,
                    turnSeq: usedFallbackPrompt || !reusedSession ? 1 : (prevBinding?.turnCount ?? 0) + 1,
                    entries: chosen.trace.recalledEntries.map((entry) => ({
                      ...(entry.id ? { id: entry.id } : {}),
                      uri: entry.uri,
                      ...(entry.version !== undefined ? { version: entry.version } : {}),
                      ...(entry.representation ? { representation: entry.representation } : {}),
                      sentAbstract: entry.abstract,
                      ...(entry.category ? { category: entry.category } : {}),
                      ...(entry.mandatory !== undefined ? { mandatory: entry.mandatory } : {}),
                    })),
                    accepted: true,
                    channel: "botgroup",
                  })
                  .catch(() => undefined);
              }
            } else {
              acceptedRecalled = chosen;
            }
          },
        });
        let limit = 16000;
        for (let attempt=0; ; attempt++) {
          try {
            turn = await invoke(attempt);
            if (retryContext && turn.failureReason) {
              if (turn.terminalStatus === "cancelled") throw new BotGroupValidationError("汇总已中断","synthesis_interrupted",409);
              throw new Error(turn.failureReason);
            }
            break;
          } catch (error) {
            if (!retryContext || isTurnCancelled() || attempt>=2 || error instanceof BotGroupValidationError || error instanceof GroupFailoverAbort) throw error;
            progress();
            this.synthesisMetrics.synthesisRetryCount++;
            await new Promise(resolve => setTimeout(resolve, 250 * 2 ** attempt));
            if (isTurnCancelled()) throw error;
            // 只替换证据段，保留原始任务、调度约束和工具协议。重试使用新会话。
            limit = Math.floor(limit/2);
            const reduced = retryContext(limit);
            const headerIdx = promptText.indexOf(historyHeader);
            const offset = headerIdx >= 0 ? headerIdx + historyHeader.length : historyHeader.length;
            promptText = promptText.slice(0,offset)+reduced+promptText.slice(offset+contextLength);
            contextLength = reduced.length;
          }
        }
      } finally {
        // 在回合结束/取消/异常路径统一消费本窗口内的记忆工具轨迹，防止取消轮次泄漏到下一轮。
        claimedToolCalls =
          this.claimMemoryToolCalls?.({
            groupId: group.id,
            botId: resolved.bot.id,
            sinceMs: turnStartedAtMs,
            untilMs: this.now().getTime(),
          }) ?? [];
      }

      if (turn.cancelled || isTurnCancelled()) {
        for (const gen of ctx.getActiveGenerations()) {
          if (ctx.isCancelled(gen)) continue;
          const genItems = ctx.batch.filter((item) => item.generation === gen);
          this.deliveryCoordinator.recordTurnOutcome(group.id, gen, resolved.bot.id, {
            failed: true,
            hop: genItems.length > 0 ? Math.max(...genItems.map((item) => item.hop)) : effectiveHop,
            parallelWaveIds: genItems
              .map((item) => item.parallelWaveId)
              .filter((waveId): waveId is string => Boolean(waveId)),
          });
        }
        if (shouldEmitInterruptedTerminal()) {
          await this.appendHandoffTerminalEvent({
            groupId: group.id,
            botId: resolved.bot.id,
            botName: resolved.bot.name,
            terminal: "interrupted",
            content: `${resolved.bot.name} 本轮交接已中断，未产出回复。`,
            sourceMessageSeqs,
            parallelWaveIds,
          }).catch(() => undefined);
        }
        return;
      }

      const retainedSteeredSeqs = [
        ...new Set([
          ...(prevBinding?.steeredSeqs ?? []).filter((seq) => seq > seenBeforeTurn),
          ...(turn.steeredSeqs ?? []),
        ]),
      ].slice(-24);

      const nextRepoMapCommit = turn.reusedSession
        ? (acceptedRecalled?.trace?.repoMapIncluded && acceptedRecalled.trace.repoMapCommit
            ? acceptedRecalled.trace.repoMapCommit
            : prevBinding?.lastInjectedRepoMapCommit)
        : (acceptedRecalled?.trace?.repoMapIncluded ? acceptedRecalled.trace.repoMapCommit : undefined);

      const persistTurnSession = async (
        targetTurn: typeof turn,
        turnCount: number,
      ): Promise<void> => {
        if (ephemeralTurn) return;
        const parsedForCapsule = parseAutonomousBotOutput({
          rawText: targetTurn.text,
          toolAction: targetTurn.toolAction,
          members: group.members,
          senderBotId: resolved.bot.id,
          nameByBotId,
        });
        const bindingRebuildReason = targetTurn.reusedSession
          ? prevBinding?.rebuildReason
          : (targetTurn.rebuildReason ?? plannedRebuildReason);
        const bindingRebuildDetail = targetTurn.reusedSession
          ? prevBinding?.rebuildDetail
          : (targetTurn.rebuildDetail ?? plannedRebuildDetail);
        const bindingCapsuleChars = targetTurn.reusedSession
          ? prevBinding?.handoverCapsuleChars
          : (targetTurn.handoverCapsuleChars ?? plannedCapsuleChars);
        let nextHandoverCapsule: BotGroupHandoverCapsule | undefined;
        if (parsedForCapsule.passed && targetTurn.reusedSession && prevBinding?.handoverCapsule) {
          nextHandoverCapsule = prevBinding.handoverCapsule;
        } else if (targetTurn.handoverCapsule) {
          const mergedFiles =
            targetTurn.handoverCapsule.recentFiles.length > 0
              ? targetTurn.handoverCapsule.recentFiles
              : (targetTurn.reusedSession ? (prevBinding?.handoverCapsule?.recentFiles ?? []) : []);
          nextHandoverCapsule = {
            ...targetTurn.handoverCapsule,
            recentFiles: mergedFiles,
          };
        }

        // 仅在新建会话（已内置最新 staticInstructions）或续聊完整成功时推进 softConfigHash，避免中断回合永久漏推软变更提示。
        const turnCompleted = !targetTurn.cancelled
          && !targetTurn.failureReason
          && (!targetTurn.terminalStatus || targetTurn.terminalStatus === "completed");
        const nextSoftConfigHash = (!targetTurn.reusedSession || turnCompleted)
          ? softConfigHash
          : prevBinding?.softConfigHash;

        // 仅将 lastSeenSeq 推进到本轮开始前已读到的序号，防止并发期间其他队友刚发的消息在下一轮被跳过。
        if (scope && (isTurnCancelled() || targetTurn.cancelled)) return;
        const bindingVersion=this.nowIso();
        await this.store.saveMemberSession(group.id, {
          botId: resolved.bot.id,
          sessionId: targetTurn.sessionId,
          provider: resolved.bot.provider,
          ...(resolved.bot.providerConfigId ? { providerConfigId: resolved.bot.providerConfigId } : {}),
          ...(resolved.bot.model ? { model: resolved.bot.model } : {}),
          workspacePath: effectiveWorkspace,
          bootstrapHash,
          ...(nextSoftConfigHash ? { softConfigHash: nextSoftConfigHash } : {}),
          lastSeenSeq: Math.max(prevBinding?.lastSeenSeq ?? 0, seenBeforeTurn),
          ...(retainedSteeredSeqs.length > 0 ? { steeredSeqs: retainedSteeredSeqs } : {}),
          ...(nextRepoMapCommit ? { lastInjectedRepoMapCommit: nextRepoMapCommit } : {}),
          turnCount,
          ...(bindingRebuildReason ? { rebuildReason: bindingRebuildReason } : {}),
          ...(bindingRebuildDetail ? { rebuildDetail: bindingRebuildDetail } : {}),
          ...(nextHandoverCapsule ? { handoverCapsule: nextHandoverCapsule } : {}),
          ...(bindingCapsuleChars !== undefined ? { handoverCapsuleChars: bindingCapsuleChars } : {}),
          updatedAt: bindingVersion,
        }, scope ? stored => !isTurnCancelled() && stored?.sessionId===expectedSession &&
          stored?.updatedAt===expectedVersion : undefined);
        expectedSession=targetTurn.sessionId;
        expectedVersion=bindingVersion;
      };

      const resolveTurnOutcome = async (targetTurn: typeof turn) => {
        const nextParsed = parseAutonomousBotOutput({
          rawText: targetTurn.text,
          toolAction: targetTurn.toolAction,
          members: group.members,
          senderBotId: resolved.bot.id,
          nameByBotId,
        });
        const interrupted = Boolean(targetTurn.failureReason);
        if (interrupted) {
          const interruptNotice = `\n\n> ⚠️ 本轮底层执行已中断（status=${targetTurn.terminalStatus}）：${targetTurn.failureReason}。请管理员确认状态后重试。`;
          nextParsed.cleanContent = `${nextParsed.cleanContent}${interruptNotice}`;
        }
        // 普通人工群聊中允许群成员创建/管理属于本群的定时任务，定时触发轮次或中断轮次仅剥离不执行以防递归或半截副作用。
        const appliedSchedule = await applyBotScheduleActions(
          nextParsed.cleanContent,
          {
            kind: "botgroup",
            groupId: group.id,
            groupName: group.name,
            memberBotIds: group.members.map((m) => m.botId),
          },
          !item.recoveryOnly && !item.todo?.planOnly && !interrupted && !isScheduledGeneration && scope?.origin !== "deploy_verify" && this.scheduleContext
            ? {
                scheduleStore: this.scheduleContext.store,
                refreshEngine: this.scheduleContext.refreshEngine,
                now: this.now,
              }
            : undefined,
        );
        if (!interrupted && nextParsed.actionParseError) {
          console.warn("[botgroup-autonomous] 解析 botgroup-action 异常:", {
            groupId: group.id,
            botId: resolved.bot.id,
            botName: resolved.bot.name,
            reason: nextParsed.actionParseError.reason,
            rawLength: nextParsed.actionParseError.rawLength,
            ...(nextParsed.actionParseError.unresolvedTargets
              ? { unresolvedTargets: nextParsed.actionParseError.unresolvedTargets }
              : {}),
          });
        }
        return {
          passed: nextParsed.passed && !interrupted,
          turnInterrupted: interrupted,
          finalContent: appliedSchedule.cleanContent || "（无回复内容）",
          candidateHandoffs:
            !interrupted && autonomousEnabled && nextParsed.action === "delegate"
              ? nextParsed.handoffs.filter((h) => availableMemberIds.has(h.botId))
              : [],
          effectiveAction: interrupted ? ("reply" as const) : nextParsed.action,
          effectiveQuestion: interrupted ? undefined : nextParsed.question,
          effectiveAskUserOptions: interrupted ? undefined : nextParsed.askUserOptions,
          actionParseError: interrupted ? undefined : nextParsed.actionParseError,
        };
      };

      let turnCountCurrent = turn.reusedSession && prevBinding ? prevBinding.turnCount + 1 : 1;
      currentTurnId = turn.turnId;
      await persistTurnSession(turn, turnCountCurrent);

      const initialOutcome = await resolveTurnOutcome(turn);
      let resourceScopeDenied = turn.resourceScopeDenied;
      if (initialOutcome.passed && !resourceScopeDenied) {
        await outcome("passed");
        for (const gen of ctx.getActiveGenerations()) {
          if (ctx.isCancelled(gen)) continue;
          const genItems = ctx.batch.filter((item) => item.generation === gen);
          this.deliveryCoordinator.recordTurnOutcome(group.id, gen, resolved.bot.id, {
            passed: true,
            hop: genItems.length > 0 ? Math.max(...genItems.map((item) => item.hop)) : effectiveHop,
            parallelWaveIds: genItems
              .map((item) => item.parallelWaveId)
              .filter((waveId): waveId is string => Boolean(waveId)),
          });
        }
        if (isAutonomousBatch) {
          await this.appendHandoffTerminalEvent({
            groupId: group.id,
            botId: resolved.bot.id,
            botName: resolved.bot.name,
            terminal: "skipped",
            content: `${resolved.bot.name} 已跳过本轮交接（[PASS]）。`,
            sourceMessageSeqs,
            parallelWaveIds,
          }).catch(() => undefined);
        }
        return;
      }

      let turnInterrupted = initialOutcome.turnInterrupted;
      let finalContent = initialOutcome.finalContent;
      let candidateHandoffs = initialOutcome.candidateHandoffs;
      let effectiveAction = initialOutcome.effectiveAction;
      let effectiveQuestion = initialOutcome.effectiveQuestion;
      let effectiveAskUserOptions = initialOutcome.effectiveAskUserOptions;
      let actionParseError = initialOutcome.actionParseError;
      let autoOrchestrated = false;
      let autoAskUserRecovered = false;
      const repairableToolRejection = turn.toolRejection === "invalid_handoffs" || turn.toolRejection === "invalid_ask_user";
      if (turn.toolRejected) {
        // 工具调用已经明确失败时，正文中的动作块不能成为旁路；只有后面的受限 actionRepair 成功才可恢复动作。
        candidateHandoffs = [];
        effectiveAction = "reply";
        effectiveQuestion = undefined;
        effectiveAskUserOptions = undefined;
        if (!repairableToolRejection) actionParseError = undefined;
      }
      let selfContinueCount = 0;
      let selfContinueBreaker: "max_attempts" | "duplicate_output" | undefined;
      const selfContinueFingerprints = new Set<string>([normalizeSelfContinueFingerprint(turn.text)]);
      const selfContinueToolCallCounts = [turn.toolCallCount ?? 0];

      const isHardToolRejected = Boolean(
        turn.toolRejected
        && !turn.toolAction
        && !repairableToolRejection,
      );
      if (isHardToolRejected || resourceScopeDenied) {
        // 无论是否 enforced 模式，工具层硬拒绝或 resourceScopes 越权（403）一律禁止正文块回落与继续交棒。
        candidateHandoffs = [];
        effectiveAction = "reply";
        effectiveQuestion = undefined;
        effectiveAskUserOptions = undefined;
      }

      const canSelfContinue =
        autonomousEnabled
        && !resourceScopeDenied
        && !isScheduledGeneration
        && !isSynthesisTurn
        && !turn.toolRejected
        && !turnInterrupted
        && effectiveAction === "reply"
        && candidateHandoffs.length === 0
        && isCandidateSelfContinuePreamble(finalContent);

      // 当成员未显式输出 botgroup-action 块、非定时轮次且同链无其他活跃并行分支时，
      // 由轻量编排裁判判断是否需要自然接力下一棒，或补充漏写的管理员拍板 ask_user 兜底（含汇总收口轮次）。
      const hasOtherActiveBranches =
        candidateHandoffs.length === 0
        && autonomousEnabled
        && effectiveAction === "reply"
        && !isScheduledGeneration
        && this.deliveryCoordinator.hasOtherActiveBranches(group.id, primaryGeneration, resolved.bot.id);
      const wouldDeferToFanIn =
        candidateHandoffs.length === 0
        && autonomousEnabled
        && effectiveAction === "reply"
        && !isScheduledGeneration
        && this.deliveryCoordinator.shouldDeferAskUserToFanIn(
          group.id,
          primaryGeneration,
          resolved.bot.id,
          primaryEffectiveHop,
          primarySourceItems,
        );
      const remainingHopsBeforeDecision = this.deliveryCoordinator.getRemainingHops(group.id, primaryGeneration)
        ?? Math.max(0, maxAutonomousHops - primaryEffectiveHop);
      const allowAutoHandoffs =
        !resourceScopeDenied
        && delegateCapGate.allowed
        && !item.recoveryOnly && !item.todo?.planOnly && !isSynthesisTurn
        && availableMembers.length > 1
        && remainingHopsBeforeDecision > 0
        && !hasOtherActiveBranches;
      const allowAutoAskUserFallback =
        !resourceScopeDenied
        && askUserCapGate.allowed
        && availableMembers.length > 1
        && !hasOtherActiveBranches
        && !wouldDeferToFanIn
        && finalContent !== "（无回复内容）";
      // 汇总轮继续禁用 auto_infer，但对显式工具参数错误 invalid_handoffs 允许按 allowDelegate 执行一次安全参数补偿。
      const allowSynthesisInvalidHandoffsRepair =
        isSynthesisTurn
        && !item.recoveryOnly
        && !item.todo?.planOnly
        && actionContext.allowDelegate
        && turn.toolRejection === "invalid_handoffs";

      let repairAudit: { kind: string; attempts: number; recovered: boolean } | undefined;
      const repairAllowDelegate = allowSynthesisInvalidHandoffsRepair
        ? true
        : turn.toolRejection === "invalid_ask_user"
          ? false
          : allowAutoHandoffs;
      const repairAllowAskUser = allowSynthesisInvalidHandoffsRepair
        ? false
        : turn.toolRejection === "invalid_handoffs"
          ? false
          : allowAutoAskUserFallback;
      const canAttemptActionRepair = allowSynthesisInvalidHandoffsRepair || !turn.toolRejected || repairableToolRejection;
      if (
        !isHardToolRejected
        && canAttemptActionRepair
        && (allowSynthesisInvalidHandoffsRepair || !scope || (!actionParseError && !turn.text.includes("botgroup-action")))
        && (!turn.toolRejected || !turn.text.includes("botgroup-action"))
        && this.actionSampler && collaborationEnabled && !turnInterrupted && !turn.toolAction
        && effectiveAction === "reply" && !hasOtherActiveBranches && !isTurnCancelled()
        && turn.sessionId && (repairAllowDelegate || repairAllowAskUser)
      ) {
        const intent = allowSynthesisInvalidHandoffsRepair
          ? { kind: "parse_error" as const, reason: "botgroup_delegate 参数无效，请按当前可用成员与要求修正", mentionedHandles: [] }
          : detectMissedBotGroupActionIntent({
              cleanContent: finalContent, members: availableMembers, senderBotId: resolved.bot.id,
              nameByBotId, actionParseError, allowHandoffs: repairAllowDelegate, allowAskUser: repairAllowAskUser,
            });
        const source = intent && this.sessions.getSessionById(turn.sessionId);
        if (intent && source) {
          const repairContext = {
            ...actionContext,
            allowDelegate: repairAllowDelegate,
            allowAskUser: repairAllowAskUser,
          };
          const repaired = await repairBotGroupAction(this.actionSampler, source, turn.text, intent, repairContext, abortSignal);
          if (isTurnCancelled()) return;
          if (repaired !== null) repairAudit = { kind: intent.kind, attempts: 1, recovered: !!repaired };
          if (repaired) {
            effectiveAction = repaired.action;
            candidateHandoffs = repaired.handoffs;
            effectiveQuestion = repaired.question;
            effectiveAskUserOptions = repaired.askUserOptions;
            actionParseError = undefined;
          }
        }
      }

      if (
        candidateHandoffs.length === 0
        && autonomousEnabled
        && effectiveAction === "reply"
        && !isScheduledGeneration
        && this.providers
        && !turn.toolRejected
        && (!scope || (!actionParseError && !turn.toolAction && !turn.text.includes("botgroup-action")))
        && !turnInterrupted
        && (allowAutoHandoffs || allowAutoAskUserFallback || canSelfContinue)
      ) {
        const [recentForAuto, globalSettings] = await Promise.all([
          this.store.queryMessages(group.id, { limit: 6 }),
          this.store.getGlobalSettings(),
        ]);
        if (isTurnCancelled()) return;
        const autoDecision = await evaluateAutonomousNextTurn({
          group,
          speakerBotId: resolved.bot.id,
          speakerName: resolved.bot.name,
          speakerRole: resolved.member.role,
          speakerContent: finalContent,
          availableMembers,
          memberNamesByBotId: nameByBotId,
          memberDescriptionsByBotId,
          busyBotIds: this.collectActiveGroupBotIds(group.id),
          globalSettings,
          recentMessages: recentForAuto.messages,
          currentHop: primaryEffectiveHop,
          maxHops: maxAutonomousHops,
          providers: this.providers,
          fetchImpl: this.fetchImpl,
          onUsage: this.onRouterUsage,
          allowHandoffs: allowAutoHandoffs,
          allowAskUserFallback: allowAutoAskUserFallback,
          allowSelfContinue: canSelfContinue,
        });
        if (isTurnCancelled()) return;
        const filteredAuto = allowAutoHandoffs
          ? autoDecision.handoffs.filter(
              (h) => h.botId !== resolved.bot.id && availableMemberIds.has(h.botId),
            )
          : [];
        if (filteredAuto.length > 0) {
          candidateHandoffs = filteredAuto;
          autoOrchestrated = true;
        } else if (allowAutoAskUserFallback && autoDecision.askUser) {
          effectiveAction = "ask_user";
          effectiveQuestion = autoDecision.askUser.question;
          effectiveAskUserOptions = autoDecision.askUser.options;
          autoAskUserRecovered = true;
        } else if (canSelfContinue && autoDecision.selfContinue?.needed) {
          const initialTurnRef = turn;
          while (selfContinueCount < BOTGROUP_MAX_SELF_CONTINUE_ATTEMPTS) {
            const followUpPrompt = [
              "你上一条回复只是“预告将要执行动作”但尚未执行，未满足同回合工具执行铁律。",
              "请立即在当前会话中直接调用所需工具完成读取/修改/测试/验证，并基于真实结果输出最终汇报；不要再输出过渡旁白。",
            ].join("\n");
            const selfContinueTurn = await this.runBotTurn({
              group,
              resolved,
              stage: "chat",
              workspacePath: effectiveWorkspace,
              isCodeRepo: Boolean(boundWorkspace),
              ...(worktreeInfo?.branch ? { workspaceBranch: worktreeInfo.branch } : {}),
              planOnly: item.todo?.planOnly,
              permissionMode: item.todo?.planOnly ? "ask" : resolved.bot.permissionMode,
              prompt: followUpPrompt,
              ...(collaborationEnabled ? { actionContext, actionToolsEnabled: toolsEnabled } : {}),
              hiddenInstructions: staticInstructions,
              title: `[群协作] ${group.name} · ${resolved.bot.name}`,
              isCancelled: isTurnCancelled,
              abortSignal,
              sourceMessageSeqs,
              ...(scope && delivery
                ? {
                    taskScope: {
                      taskId: scope.taskId,
                      rootSeq: Number(scope.taskId.slice(scope.taskId.lastIndexOf(":") + 1)),
                      waveKey: delivery.w.waveKey,
                      intentId: delivery.intentId,
                    },
                  }
                : {}),
              turnCountHint: turnCountCurrent + 1,
              ...(turn.sessionId ? { reuseSessionId: turn.sessionId } : {}),
            });
            if (selfContinueTurn.cancelled || isTurnCancelled()) return;
            selfContinueCount += 1;
            const nextOutcome = await resolveTurnOutcome(selfContinueTurn);
            if (selfContinueTurn.resourceScopeDenied) {
              // 自我续跑触发 resourceScopes 越权（403）时，必须在去重/PASS/再次续跑前立即锁定拒绝态并转失败落账
              turn = selfContinueTurn;
              resourceScopeDenied = selfContinueTurn.resourceScopeDenied;
              turnCountCurrent = selfContinueTurn.reusedSession ? turnCountCurrent + 1 : 1;
              finalContent = nextOutcome.finalContent;
              candidateHandoffs = [];
              effectiveAction = "reply";
              effectiveQuestion = undefined;
              effectiveAskUserOptions = undefined;
              actionParseError = undefined;
              autoOrchestrated = false;
              autoAskUserRecovered = false;
              break;
            }
            if (selfContinueTurn.failureReason) {
              turn = selfContinueTurn;
              turnCountCurrent = selfContinueTurn.reusedSession ? turnCountCurrent + 1 : 1;
              turnInterrupted = true;
              finalContent = nextOutcome.finalContent;
              candidateHandoffs = [];
              effectiveAction = "reply";
              effectiveQuestion = undefined;
              effectiveAskUserOptions = undefined;
              actionParseError = undefined;
              autoOrchestrated = false;
              autoAskUserRecovered = false;
              selfContinueBreaker = "max_attempts";
              break;
            }
            const nextFingerprint = normalizeSelfContinueFingerprint(selfContinueTurn.text);
            const nextToolCalls = selfContinueTurn.toolCallCount ?? 0;
            const nextIsPreamble =
              !nextOutcome.passed
              && nextOutcome.effectiveAction === "reply"
              && nextOutcome.candidateHandoffs.length === 0
              && isCandidateSelfContinuePreamble(nextOutcome.finalContent);
            if (
              selfContinueFingerprints.has(nextFingerprint)
              || (nextIsPreamble && nextToolCalls === 0 && selfContinueToolCallCounts.includes(nextToolCalls))
            ) {
              selfContinueBreaker = "duplicate_output";
              break;
            }
            selfContinueFingerprints.add(nextFingerprint);
            selfContinueToolCallCounts.push(nextToolCalls);
            turn = selfContinueTurn;
            turnCountCurrent = selfContinueTurn.reusedSession ? turnCountCurrent + 1 : 1;
            if (nextOutcome.passed) {
              await outcome("passed");
              await persistTurnSession(turn, turnCountCurrent);
              for (const gen of ctx.getActiveGenerations()) {
                if (ctx.isCancelled(gen)) continue;
                const genItems = ctx.batch.filter((item) => item.generation === gen);
                this.deliveryCoordinator.recordTurnOutcome(group.id, gen, resolved.bot.id, {
                  passed: true,
                  hop: genItems.length > 0 ? Math.max(...genItems.map((item) => item.hop)) : effectiveHop,
                  parallelWaveIds: genItems
                    .map((item) => item.parallelWaveId)
                    .filter((waveId): waveId is string => Boolean(waveId)),
                });
              }
              if (isAutonomousBatch) {
                await this.appendHandoffTerminalEvent({
                  groupId: group.id,
                  botId: resolved.bot.id,
                  botName: resolved.bot.name,
                  terminal: "skipped",
                  content: `${resolved.bot.name} 已跳过本轮交接（[PASS]）。`,
                  sourceMessageSeqs,
                  parallelWaveIds,
                }).catch(() => undefined);
              }
              return;
            }
            finalContent = nextOutcome.finalContent;
            candidateHandoffs = nextOutcome.candidateHandoffs;
            effectiveAction = nextOutcome.effectiveAction;
            effectiveQuestion = nextOutcome.effectiveQuestion;
            effectiveAskUserOptions = nextOutcome.effectiveAskUserOptions;
            actionParseError = nextOutcome.actionParseError;
            autoOrchestrated = false;
            autoAskUserRecovered = false;
            if (!nextIsPreamble) break;
            if (selfContinueCount >= BOTGROUP_MAX_SELF_CONTINUE_ATTEMPTS) {
              selfContinueBreaker = "max_attempts";
              break;
            }
          }
          if (turn !== initialTurnRef) {
            await persistTurnSession(turn, turnCountCurrent);
          }
        }
      }

      let deferred: "ask_user"|"delegate"|undefined;
      const actionSource: ActionSourceKind = turn.toolAction
        ? "mcp_tool"
        : repairAudit
          ? "action_repair"
          : autoOrchestrated || autoAskUserRecovered
            ? "auto_infer"
            : "text_block";
      const droppedTargets: Array<{ botId: string; reason: string }> = [];
      let downgradedReason: string | undefined;
      const hadToolDelegateAction = turn.toolAction?.action === "delegate";
      const hadRejectedToolDelegate = Boolean(
        turn.toolRejected
        && !turn.toolAction
        && !repairAudit?.recovered
        && turn.toolRejectedOperation === "botgroup_delegate",
      );
      const initialAction = autoOrchestrated && candidateHandoffs.length ? "delegate" : effectiveAction;
      const hadDelegateIntent =
        (initialAction === "delegate" && candidateHandoffs.length > 0)
        || hadToolDelegateAction
        || hadRejectedToolDelegate;
      if (hadRejectedToolDelegate) {
        downgradedReason ??= turn.toolRejection ?? "delegate_not_allowed";
        for (const target of turn.toolRejectedTargets ?? []) {
          if (!droppedTargets.some((d) => d.botId === target.botId && d.reason === target.reason)) {
            droppedTargets.push(target);
          }
        }
      }
      const remainingHopsForArbiter = this.deliveryCoordinator.getRemainingHops(group.id, primaryGeneration)
        ?? Math.max(0, maxAutonomousHops - primaryEffectiveHop);
      if (scope || item.shadow) {
        const w = delivery?.w;
        const rejectByTool = Boolean(turn.toolRejected && !repairAudit?.recovered);
        const decision = this.arbiter.arbitrate({
          source: actionSource,
          action: actionParseError || rejectByTool ? "reply" : initialAction,
          handoffs: candidateHandoffs,
          question: effectiveQuestion,
          options: effectiveAskUserOptions,
        }, {
          taskId: scope?.taskId ?? `${group.id}:0`,
          origin: scope?.origin ?? (isScheduledGeneration ? "schedule" : "human"),
          senderBotId: ctx.targetBotId,
          autonomousEnabled,
          availableMemberIds,
          currentHop: primaryEffectiveHop,
          maxHops: maxAutonomousHops,
          remainingHops: remainingHopsForArbiter,
          turnInterrupted: turnInterrupted || isTurnCancelled(),
          recoveryOnly: Boolean(item.recoveryOnly),
          planOnly: Boolean(item.todo?.planOnly),
          allowedVerifyTargets,
          senderConsumedThroughSeq: seenBeforeTurn,
          synthesis: evidence,
          wave: w && scope ? {
            taskId: scope.taskId,
            waveKey: w.waveKey,
            revision: w.revision,
            participantBotIds: w.participantBotIds,
            synthesizerBotId: w.synthesizerBotId,
            isExplicitSynthesisTurn: isSynthesisTurn,
            fanInEnabled: autonomousEnabled,
            pendingSuggestionIds: w.suggestions.map((s) => s.id),
            alreadyDispatchedTargets: new Set(w.dispatchedTargets),
            otherActiveBranchBotIds: w.participantBotIds.filter((b) => b !== ctx.targetBotId && !w.branchResults[b]),
            branchOutcomes: new Map(Object.entries(w.branchResults)),
          } : undefined,
        });
        if (scope) {
          if (decision.audit.downgradedReason) downgradedReason = decision.audit.downgradedReason;
          if (decision.audit.droppedTargets.length > 0) droppedTargets.push(...decision.audit.droppedTargets);
          if (isSynthesisTurn && ["uncovered", "stale_wave"].includes(decision.audit.downgradedReason ?? "")) {
            throw new Error("汇总证据不完整，请核对");
          }
          if (decision.deferAskUserToFanIn || decision.deferredHandoffSuggestions.length) {
            deferred = decision.deferAskUserToFanIn ? "ask_user" : "delegate";
            finalContent += decision.deferAskUserToFanIn
              ? "\n待收口汇总确认：" + effectiveQuestion
              : "\n待汇总建议：" + decision.deferredHandoffSuggestions.map((h) => h.botId + " " + h.task).join("；");
          }
          effectiveAction = decision.effectiveAction;
          candidateHandoffs = candidateHandoffs.filter((h) => decision.approvedHandoffs.some((a) => a.botId === h.botId));
        } else if (decision.effectiveAction !== initialAction) {
          this.shadowMetrics.actionDifferences++;
        }
      }
      let capabilityDeniedAction = false;
      if (!delegateCapGate.allowed && (candidateHandoffs.length > 0 || effectiveAction === "delegate")) {
        capabilityDeniedAction = true;
        downgradedReason = "capability_denied";
        for (const h of candidateHandoffs) {
          droppedTargets.push({ botId: h.botId, reason: "capability_denied" });
        }
        candidateHandoffs = [];
        if (effectiveAction === "delegate") effectiveAction = "reply";
        console.warn("[botgroup-capability-denied]", JSON.stringify({
          groupId: group.id,
          botId: resolved.bot.id,
          role: resolved.member.role,
          capability: "orchestrate.delegate",
          statusCode: delegateCapGate.statusCode,
          source: actionSource,
        }));
      } else if (delegateCapGate.shadowDenied && candidateHandoffs.length > 0) {
        console.warn("[botgroup-capability-shadow-diff]", JSON.stringify({
          groupId: group.id,
          botId: resolved.bot.id,
          role: resolved.member.role,
          policyMode: "shadow",
          action: "delegate",
          capability: "orchestrate.delegate",
          wouldDeny: true,
          targetCount: candidateHandoffs.length,
        }));
      }
      if (!askUserCapGate.allowed && effectiveAction === "ask_user") {
        capabilityDeniedAction = true;
        downgradedReason = "capability_denied";
        effectiveAction = "reply";
        effectiveQuestion = undefined;
        effectiveAskUserOptions = undefined;
        console.warn("[botgroup-capability-denied]", JSON.stringify({
          groupId: group.id,
          botId: resolved.bot.id,
          role: resolved.member.role,
          capability: "approval.request",
          statusCode: askUserCapGate.statusCode,
          source: actionSource,
        }));
      } else if (askUserCapGate.shadowDenied && effectiveAction === "ask_user") {
        console.warn("[botgroup-capability-shadow-diff]", JSON.stringify({
          groupId: group.id,
          botId: resolved.bot.id,
          role: resolved.member.role,
          policyMode: "shadow",
          action: "ask_user",
          capability: "approval.request",
          wouldDeny: true,
        }));
      }
      if (turn.toolRejected && turn.toolRejection === "capability_denied") {
        capabilityDeniedAction = true;
        downgradedReason = "capability_denied";
      }
      if (turn.resourceScopeDenied) {
        // 越权写入（403）必须阻断交付状态机，严禁继续向下游交棒或发起拍板
        capabilityDeniedAction = true;
        downgradedReason = "capability_denied";
        for (const h of initialOutcome.candidateHandoffs) {
          if (!droppedTargets.some((d) => d.botId === h.botId && d.reason === "capability_denied")) {
            droppedTargets.push({ botId: h.botId, reason: "capability_denied" });
          }
        }
        for (const h of candidateHandoffs) {
          if (!droppedTargets.some((d) => d.botId === h.botId && d.reason === "capability_denied")) {
            droppedTargets.push({ botId: h.botId, reason: "capability_denied" });
          }
        }
        candidateHandoffs = [];
        effectiveAction = "reply";
        effectiveQuestion = undefined;
        effectiveAskUserOptions = undefined;
      }
      if (item.recoveryOnly || item.todo?.planOnly) {
        if (candidateHandoffs.length > 0) {
          const reason = item.recoveryOnly ? "recovery_only" : "plan_only";
          downgradedReason ??= reason;
          for (const h of candidateHandoffs) droppedTargets.push({ botId: h.botId, reason });
        }
        candidateHandoffs = [];
        if (effectiveAction === "delegate") effectiveAction = "reply";
      }
      // 先同步预留名额与校验 max_hops/ping_pong/波次防重，再落盘广播，彻底杜绝幽灵委派卡。
      let handoffReservation = candidateHandoffs.length > 0
        ? this.deliveryCoordinator.prepareHandoffs(
            group.id,
            primaryGeneration,
            candidateHandoffs.map((h) => ({
              fromBotId: resolved.bot.id,
              fromName: resolved.bot.name,
              fromHandle: resolved.member.handle,
              targetBotId: h.botId,
              task: h.task,
              parentHop: primaryEffectiveHop,
              sourceItems: primarySourceItems,
            })),
          )
        : undefined;
      const acceptedTargets = new Set(
        (handoffReservation?.accepted ?? []).map((item) => item.targetBotId),
      );
      if (handoffReservation) {
        const skippedSet = new Set(handoffReservation.skippedDuplicateTargets);
        for (const botId of handoffReservation.skippedDuplicateTargets) {
          droppedTargets.push({ botId, reason: "duplicate_wave_target" });
        }
        if (handoffReservation.blockedReason) {
          downgradedReason ??= handoffReservation.blockedReason;
          for (const h of candidateHandoffs) {
            if (!acceptedTargets.has(h.botId) && !skippedSet.has(h.botId)) {
              droppedTargets.push({ botId: h.botId, reason: handoffReservation.blockedReason });
            }
          }
        } else if (handoffReservation.skippedDuplicateTargets.length > 0 && acceptedTargets.size === 0) {
          downgradedReason ??= "duplicate_wave_target";
        }
      }
      let validHandoffs = candidateHandoffs.filter((h) => acceptedTargets.has(h.botId));

      if (isTurnCancelled()) {
        if (handoffReservation) {
          this.deliveryCoordinator.rollbackPreparedHandoffs(handoffReservation);
        }
        return;
      }

      let createdDispatchIntentIds: string[] = [];
      let dispatchCommittedToLedger = false;
      const cancelPreparedDispatchIntents = async (recordCurrentOutcome: boolean) => {
        if (!dispatchCommittedToLedger || !ledger || !scope || createdDispatchIntentIds.length === 0) return;
        const createdSet = new Set(createdDispatchIntentIds);
        await ledger.update(scope.taskId, undefined, (t) => {
          const affectedWaveKeys = new Set<string>();
          for (const i of t.intents) {
            if (createdSet.has(i.intentId) && i.status === "prepared") {
              i.status = "cancelled";
              i.updatedAt = new Date().toISOString();
              affectedWaveKeys.add(i.waveKey);
            }
          }
          // 新波次的全部意图已取消且无任何分支结果时，同步置 settled，避免永久停留在 waiting 僵尸 running。
          for (const waveKey of affectedWaveKeys) {
            const wave = t.waves[waveKey];
            if (!wave || wave.synthesisState === "settled") continue;
            const waveIntents = t.intents.filter((i) => i.waveKey === waveKey);
            if (
              waveIntents.length > 0
              && waveIntents.every((i) => i.status === "cancelled")
              && Object.keys(wave.branchResults).length === 0
            ) {
              wave.synthesisState = "settled";
            }
          }
          settle(t);
        }).catch(() => undefined);
        if (recordCurrentOutcome) {
          await outcome("failed").catch(() => undefined);
        }
      };

      let ledgerFullDispatchPaused = false;
      let ledgerFullReason: string | undefined;
      if (ledger && scope && delivery && handoffReservation?.accepted.length) {
        try {
          if (isTurnCancelled() || !turn.turnId) {
            throw new Error("派单回合已失效");
          }
          const created = await ledger.recordDispatchIntentsAtomic(
            scope.taskId,
            turn.turnId,
            handoffReservation.accepted.map((h) => h.targetBotId),
            primaryEffectiveHop + 1,
            ctx.targetBotId,
            { waveKey: scope.waveKey, revision: delivery.w.revision },
          );
          createdDispatchIntentIds = created.intents.map((i) => i.intentId);
          dispatchCommittedToLedger = true;
          for (const h of handoffReservation.accepted) h.scope = created.scope;
        } catch (error) {
          this.deliveryCoordinator.rollbackPreparedHandoffs(handoffReservation);
          if (error instanceof BotGroupValidationError && error.code === "botgroup_ledger_full") {
            // 台账容量已满时严禁吞掉成员已生成的正式回复（如汇总终审报告）：
            // 回滚未落盘的下一跳派单，保留正文发出并在文末附带明确暂停提示。
            ledgerFullDispatchPaused = true;
            ledgerFullReason = error.message;
            handoffReservation = undefined;
            validHandoffs = [];
          } else {
            throw error;
          }
        }
      }

      const synthesisDelegateUnapproved =
        Boolean(scope && delivery && isSynthesisTurn && !item.recoveryOnly)
        && hadDelegateIntent
        && !turnInterrupted
        && validHandoffs.length === 0
        && !ledgerFullDispatchPaused;
      const shouldRecordActionArbitration =
        capabilityDeniedAction
        || (turnInterrupted && Boolean(turn.toolAction))
        || (!deferred && (droppedTargets.length > 0 || (Boolean(downgradedReason) && hadDelegateIntent)));
      const actionArbitrationMeta = shouldRecordActionArbitration
        ? {
            source: actionSource,
            ...(turnInterrupted && turn.toolAction
              ? { downgradedReason: "interrupted" }
              : downgradedReason
                ? { downgradedReason }
                : {}),
            ...(droppedTargets.length > 0 ? { droppedTargets } : {}),
            ...(validHandoffs.length > 0 ? { approvedBotIds: validHandoffs.map((h) => h.botId) } : {}),
          }
        : undefined;
      // 对忙碌且支持 steer 的交棒目标在消息落盘前尝试实时追加，以便将实际投递态原生写入 meta。
      const handoffSteeredBotIds: string[] = [];
      const handoffSteeredTargets: Array<{ botId: string; sessionId: string }> = [];
      const handoffBusyDeferredBotIds: string[] = [];
      const handoffSteerFallbackBotIds: string[] = [];
      const steeredBotIdSet = new Set<string>();
      if (handoffReservation && handoffReservation.accepted.length > 0) {
        const busyBotIds = this.collectActiveGroupBotIds(group.id);
        for (const item of handoffReservation.accepted) {
          if (!busyBotIds.has(item.targetBotId)) continue;
          // 新波次是独立执行，不能把它注入另一波次正在运行的会话。
          if (scope) { handoffBusyDeferredBotIds.push(item.targetBotId); continue; }
          const steerPromptText = `[群内 ${resolved.bot.name} 中途追加协作任务]\n${item.task || "请查看群内最新协作消息并一并处理。"}`;
          const steerRes = await this.trySteerActiveBot({
            groupId: group.id,
            targetBotId: item.targetBotId,
            bot: botsById.get(item.targetBotId),
            prompt: steerPromptText,
          });
          if (steerRes.status === "steered") {
            handoffSteeredBotIds.push(item.targetBotId);
            handoffSteeredTargets.push({ botId: item.targetBotId, sessionId: steerRes.sessionId });
            steeredBotIdSet.add(item.targetBotId);
          } else if (steerRes.status === "unsupported") {
            handoffBusyDeferredBotIds.push(item.targetBotId);
          } else {
            handoffBusyDeferredBotIds.push(item.targetBotId);
            handoffSteerFallbackBotIds.push(item.targetBotId);
          }
        }
      }

      const deferAskUserToFanIn =
        effectiveAction === "ask_user"
        && this.deliveryCoordinator.shouldDeferAskUserToFanIn(
          group.id,
          primaryGeneration,
          resolved.bot.id,
          primaryEffectiveHop,
          primarySourceItems,
        );
      let messageContent = finalContent;
      if (
        deferAskUserToFanIn
        && effectiveQuestion
        && !messageContent.includes(effectiveQuestion.slice(0, 24))
      ) {
        // 并行专家的待拍板点保留进正文供 Fan-in Lead 统一汇总，避免丢失信息也避免公屏弹出多张冲突拍板卡。
        messageContent = `${messageContent}\n\n> 待收口汇总确认：${effectiveQuestion}`;
      }
      if (ledgerFullDispatchPaused) {
        const pauseHint = ledgerFullReason || "任务台账容量已满，请新起一条消息继续";
        messageContent = `${messageContent}\n\n> ⚠️ ${pauseHint}（本轮回复已保留，后续自动交棒已暂停）。`;
      }

      const responseSourceMessageSeqs = [
        ...new Set([
          ...sourceMessageSeqs,
          ...(turn.sourceMessageSeqs ?? []),
        ]),
      ];
      const meta: Record<string, unknown> = {
        liveTurnId: turn.turnId,
        ...(scope ? {taskId:scope.taskId,waveKey:scope.waveKey}:{}),
        autonomousHop: effectiveHop,
        ...(repairAudit ? { actionRepair: repairAudit } : {}),
        ...(actionArbitrationMeta ? { actionArbitration: actionArbitrationMeta } : {}),
        reusedSession: Boolean(turn.reusedSession),
      };
      if (responseSourceMessageSeqs.length > 0) {
        meta.sourceMessageSeqs = responseSourceMessageSeqs;
      }
      if (isSynthesisTurn) {
        meta.synthesis = true;
      }
      if (ledgerFullDispatchPaused) {
        meta.dispatchPausedReason = "botgroup_ledger_full";
        if (ledgerFullReason) meta.dispatchPausedDetail = ledgerFullReason;
      }
      if (turnInterrupted) {
        meta.interrupted = true;
        if (turn.terminalStatus) meta.terminalStatus = turn.terminalStatus;
        if (turn.failureReason) meta.failureReason = turn.failureReason;
      }
      if (selfContinueCount > 0) {
        meta.selfContinueCount = selfContinueCount;
      }
      if (selfContinueBreaker) {
        meta.selfContinueBreaker = selfContinueBreaker;
      }
      if (actionParseError) {
        meta.actionParseError = actionParseError;
      }
      if (turn.toolRejected) {
        meta.toolRejected = true;
        if (turn.toolRejection) meta.toolRejection = turn.toolRejection;
      }
      if (validHandoffs.length > 0) {
        meta.handoffs = validHandoffs;
        if (autoOrchestrated) {
          meta.autoOrchestrated = true;
        }
      }
      if (handoffSteeredBotIds.length > 0) {
        meta.steeredBotIds = handoffSteeredBotIds;
      }
      if (handoffBusyDeferredBotIds.length > 0) {
        meta.busyDeferredBotIds = handoffBusyDeferredBotIds;
      }
      if (handoffSteerFallbackBotIds.length > 0) {
        meta.steerFallbackBotIds = handoffSteerFallbackBotIds;
      }
      if (effectiveAction === "ask_user" && !deferAskUserToFanIn) {
        meta.askUser = true;
        meta.askUserStatus = "pending";
        if (effectiveQuestion) meta.askUserQuestion = effectiveQuestion;
        if (effectiveAskUserOptions && effectiveAskUserOptions.length > 0) {
          meta.askUserOptions = effectiveAskUserOptions;
        }
        if (autoAskUserRecovered) {
          meta.autoOrchestrated = true;
        }
      }
      const limitedToolCalls = claimedToolCalls.slice(0, 20);
      const baseTrace = acceptedRecalled?.trace;
      if (
        (baseTrace &&
          (baseTrace.recalledEntries.length > 0 ||
            baseTrace.repoMapIncluded ||
            baseTrace.pauseRequired ||
            limitedToolCalls.length > 0)) ||
        limitedToolCalls.length > 0
      ) {
        meta.memoryTrace = baseTrace
          ? {
              ...baseTrace,
              delivery: deliveryAccepted ? "accepted" : (baseTrace.delivery ?? "failed"),
              ...(limitedToolCalls.length > 0 ? { toolCalls: limitedToolCalls } : {}),
            }
          : {
              schemaVersion: 2,
              mode: this.memoryBridge?.mode() ?? "fallback",
              repoMapIncluded: false,
              estimatedTokens: 0,
              estimator: MEMORY_TOKEN_ESTIMATOR_ID,
              budgetUsed: 0,
              budgetUnit: "chars",
              candidateCount: 0,
              omittedCounts: {
                budget: 0,
                duplicate: 0,
                stale: 0,
                superseded: 0,
                inapplicable: 0,
              },
              delivery: deliveryAccepted ? "accepted" : "unknown",
              latencyMs: 0,
              recalledEntries: [],
              toolCalls: limitedToolCalls,
            };
      }
      if (turn.usage) {
        meta.usage = turn.usage;
      }

      if (isTurnCancelled()) {
        if (handoffReservation) {
          this.deliveryCoordinator.rollbackPreparedHandoffs(handoffReservation);
        }
        await cancelPreparedDispatchIntents(true);
        return;
      }

      if (turn.gitChanges) {
        meta.gitChanges = turn.gitChanges;
      }
      if (turn.resourceScopeDenied) {
        meta.resourceScopeDenied = turn.resourceScopeDenied;
      }
      if (turn.plan) {
        meta.plan = turn.plan;
      }

      const resolvedSenderModel = turn.effectiveModel || resolved.bot.model || resolved.bot.provider;
      const resolvedSenderReasoningEffort =
        turn.effectiveReasoningEffort
        ?? resolveBotEffectiveReasoningEffort({
          botEffort: resolved.bot.reasoningEffort,
          provider: resolved.bot.provider,
          model: resolvedSenderModel,
          providerConfigId: resolved.bot.providerConfigId,
        });

      let botMessage: BotGroupMessage;
      try {
        botMessage = await this.appendAndBroadcastMessage(group.id, {
          senderType: "bot",
          senderBotId: resolved.bot.id,
          senderName: resolved.bot.name,
          senderRole: resolved.member.role,
          senderModel: resolvedSenderModel,
          ...(resolvedSenderReasoningEffort ? { senderReasoningEffort: resolvedSenderReasoningEffort } : {}),
          senderAvatar: resolved.bot.avatar,
          kind: "chat",
          mentions: validHandoffs.map((h) => h.handle),
          content: messageContent,
          meta,
        });
      } catch (appendError) {
        if (handoffReservation) {
          this.deliveryCoordinator.rollbackPreparedHandoffs(handoffReservation);
        }
        await cancelPreparedDispatchIntents(false);
        throw appendError;
      }

      if (ledger && scope && delivery) {
        try {
          await ledger.update(scope.taskId, undefined, (t) => {
            const w = t.waves[scope.waveKey]!;
            // 公屏消息已落盘广播，此处不再因晚到取消信号中止绑定与入队，防止制造幽灵委派卡。
            if (t.status !== "running" || (evidence && w.revision !== evidence.revision)) {
              throw new Error("任务状态已变化");
            }
            if (deferred) w.suggestions.push({ id: delivery.intentId, kind: deferred, sourceSeq: botMessage.seq });
            if (evidence && !turnInterrupted && !synthesisDelegateUnapproved && !turn.resourceScopeDenied) {
              w.evidence = { ...evidence, turnId: turn.turnId!, completedAtSeq: botMessage.seq };
              for (const suggestion of w.suggestions) suggestion.handledAtSeq = botMessage.seq;
            }
            for (const i of t.intents) {
              if (i.sourceTurnId === turn.turnId && i.status === "prepared") {
                i.sourceMessageSeq = botMessage.seq;
                if (!w.dispatchedTargets.includes(i.targetBotId)) {
                  w.dispatchedTargets.push(i.targetBotId);
                }
              }
            }
            if (turn.resourceScopeDenied) {
              // 同步原子结案当前意图为 failed 并置任务 needs_attention，防止后续 outcome 因 status!=="running" 跳过导致孤儿 dispatched
              const deniedIntent = t.intents.find((i) => i.intentId === delivery.intentId);
              if (deniedIntent && inFlight(deniedIntent)) {
                deniedIntent.status = "failed";
                deniedIntent.resultMessageSeq = botMessage.seq;
                deniedIntent.updatedAt = new Date().toISOString();
                if (deniedIntent.delivery === "synthesis") {
                  w.synthesisResultSeq = botMessage.seq;
                  w.synthesisState = "attention";
                } else {
                  w.branchResults[ctx.targetBotId] = {
                    botId: ctx.targetBotId,
                    intentId: delivery.intentId,
                    status: "failed",
                    resultSeq: botMessage.seq,
                  };
                  w.revision++;
                }
              }
              t.status = "needs_attention";
              t.attentionReason = "capability_denied";
              if (!t.resultMessageSeqs.includes(botMessage.seq)) {
                compactSettledHistory(t, 0, scope.waveKey);
                if (t.resultMessageSeqs.length < BOTGROUP_LEDGER_MAX_RESULT_SEQS) {
                  t.resultMessageSeqs.push(botMessage.seq);
                }
              }
            }
            if (synthesisDelegateUnapproved) {
              // 同步结案本轮汇总意图，杜绝永久停留在 dispatched（inFlight）孤儿态。
              const synthesisIntent = t.intents.find((i) => i.intentId === delivery.intentId);
              if (synthesisIntent && inFlight(synthesisIntent)) {
                synthesisIntent.status = "failed";
                synthesisIntent.resultMessageSeq = botMessage.seq;
                synthesisIntent.updatedAt = new Date().toISOString();
              }
              w.synthesisResultSeq = botMessage.seq;
              w.synthesisState = "attention";
              t.status = "needs_attention";
              t.attentionReason = downgradedReason ?? "delegate_dropped";
              if (!t.resultMessageSeqs.includes(botMessage.seq)) {
                compactSettledHistory(t, 0, scope.waveKey);
                if (t.resultMessageSeqs.length < BOTGROUP_LEDGER_MAX_RESULT_SEQS) {
                  t.resultMessageSeqs.push(botMessage.seq);
                }
              }
            }
            if (ledgerFullDispatchPaused && !turn.resourceScopeDenied && !synthesisDelegateUnapproved) {
              // 公屏正文已广播，但下一跳自动派单因台账容量已满暂停：
              // 显式结案当前意图为 completed、汇总波次为 settled（保留正文结果不重跑汇总），
              // 并置任务 needs_attention（attentionReason="botgroup_ledger_full"），
              // 防止无其他在途意图时被 settle(t) 误标为 completed 或误发 autoCallback 成功回传。
              const pausedIntent = t.intents.find((i) => i.intentId === delivery.intentId);
              if (pausedIntent && inFlight(pausedIntent)) {
                pausedIntent.status = "completed";
                pausedIntent.resultMessageSeq = botMessage.seq;
                pausedIntent.updatedAt = new Date().toISOString();
                if (pausedIntent.delivery === "synthesis") {
                  w.synthesisResultSeq = botMessage.seq;
                  w.synthesisState = "settled";
                } else {
                  w.branchResults[ctx.targetBotId] = {
                    botId: ctx.targetBotId,
                    intentId: delivery.intentId,
                    status: "completed",
                    resultSeq: botMessage.seq,
                  };
                  w.revision++;
                }
              }
              t.status = "needs_attention";
              t.attentionReason = "botgroup_ledger_full";
              if (!t.resultMessageSeqs.includes(botMessage.seq)) {
                compactSettledHistory(t, 0, scope.waveKey);
                if (t.resultMessageSeqs.length < BOTGROUP_LEDGER_MAX_RESULT_SEQS) {
                  t.resultMessageSeqs.push(botMessage.seq);
                }
              }
            }
          });
          if (!synthesisDelegateUnapproved && !turn.resourceScopeDenied && !ledgerFullDispatchPaused) {
            await outcome(
              turnInterrupted ? "failed" : "completed",
              botMessage.seq,
              meta.askUser === true,
            );
          }
        } catch (error) {
          if (handoffReservation) this.deliveryCoordinator.rollbackPreparedHandoffs(handoffReservation);
          if (
            ledgerFullDispatchPaused
            && error instanceof BotGroupValidationError
            && error.code === "botgroup_ledger_full"
          ) {
            // 公屏正文已成功广播；若 post-append 落账本身因台账逼近字节上限再遇 botgroup_ledger_full，
            // 仅告警并安全收口，严禁落入外层 catch 追加矛盾的幽灵 synthesis_failed 卡片。
            console.warn("[botgroup-ledger] 正文已发出，台账满容量结案写入跳过:", error.message);
          } else {
            throw error;
          }
        }
      }
      if (handoffReservation) {
        // 公屏消息已经成功落盘后，无论当前取消信号是否随后到达，都必须提交对应队列，避免出现“有交接卡但永远不执行”。
        this.deliveryCoordinator.commitPreparedHandoffs(
          handoffReservation,
          botMessage.seq,
          steeredBotIdSet.size > 0 ? steeredBotIdSet : undefined,
        );
      }
      if (handoffSteeredTargets.length > 0) {
        void this.recordSteeredSeq(group.id, handoffSteeredTargets, botMessage.seq).catch((error) => {
          console.warn(
            "[botgroup-steer] 记录实时交接序号失败:",
            error instanceof Error ? error.message : String(error),
          );
        });
      }

      // 汇报本轮发言结果给协作调度器（含同批合并及运行中跨链追加的全部未取消代次），用于并行分支收敛后触发 Fan-in 收口。
      for (const gen of ctx.getActiveGenerations()) {
        if (ctx.isCancelled(gen)) continue;
        const genItems = ctx.batch.filter((item) => item.generation === gen);
        const genHop = genItems.length > 0
          ? Math.max(...genItems.map((item) => item.hop))
          : 1;
        const genWaveIds = genItems
          .map((item) => item.parallelWaveId)
          .filter((w): w is string => Boolean(w));
        this.deliveryCoordinator.recordTurnOutcome(group.id, gen, resolved.bot.id, {
          responded: !turnInterrupted,
          failed: turnInterrupted,
          askedUser: effectiveAction === "ask_user" || deferred === "ask_user",
          delegatedTargets: gen === primaryGeneration ? validHandoffs.map((h) => h.botId) : [],
          hop: genHop,
          parallelWaveIds: genWaveIds,
        });
      }

      if (this.worklog) {
        const handoffHint = validHandoffs.length > 0
          ? `（交棒 ${validHandoffs.map((h) => h.name).join("、")}）`
          : "";
        void this.worklog.record(resolved.bot.id, {
          source: "group",
          sourceId: group.id,
          sourceTitle: group.name,
          summary: `${messageContent}${handoffHint}`,
          status: turnInterrupted ? "failed" : "completed",
          durationMs: Math.max(0, this.now().getTime() - turnStartedAtMs),
          model: resolved.bot.model || resolved.bot.provider,
        }).catch(() => undefined);
      }

      if (this.memoryBridge) {
        const turnPayload = {
          sourceType: "botgroup_turn" as const,
          botName: resolved.bot.name,
          userPrompt: ctx.batch.map((item) => item.task).join("\n"),
          summary: messageContent,
          sourceRef: `botgroup:${group.id}#${botMessage.seq}`,
          sessionKey: `${group.id}:${resolved.bot.id}`,
        };
        if (this.memoryBridge.recordTurnWithResult) {
          void this.memoryBridge
            .recordTurnWithResult(memoryScopeCtx, turnPayload, {
              turnId: botMessage.id,
              channel: "botgroup",
              groupId: group.id,
            })
            .then(async (captured) => {
              if (!captured) return;
              if (captured.capturedEntries.length > 0 || captured.pendingProposals.length > 0) {
                await this.store
                  .patchMessageMeta(group.id, botMessage.id, { memoryCapture: captured })
                  .catch((error) => {
                    console.warn(
                      "[botgroup-memory] 持久化消息 meta.memoryCapture 失败:",
                      error instanceof Error ? error.message : String(error),
                    );
                  });
              }
              this.broadcast(group.id, {
                type: "memory",
                groupId: group.id,
                payload: captured,
                at: this.now().toISOString(),
              });
            })
            .catch(() => undefined);
        } else {
          this.memoryBridge.recordTurnAsync(memoryScopeCtx, turnPayload);
        }
        if (canMemberWriteCode(resolved.member, group.capabilityPolicyMode) && projectInfo) {
          this.memoryBridge.syncRepoMapAsync(projectInfo.canonicalRepoRoot, "git_change");
        }
      }

      const hasVisibleDropNotice =
        !turnInterrupted
        && !deferred
        && (droppedTargets.length > 0 || (Boolean(downgradedReason) && hadDelegateIntent));
      const arbiterMaxHopsBlocked = Boolean(
        !turnInterrupted
        && !deferred
        && !handoffReservation?.blockedReason
        && downgradedReason === "hop_limit",
      );
      const arbiterMaxHopsLimit = arbiterMaxHopsBlocked
        ? (this.deliveryCoordinator.getChainMaxHops(group.id, primaryGeneration) ?? maxAutonomousHops)
        : undefined;
      const hasGuardBlockedNotice = Boolean(
        (handoffReservation?.blockedReason
          && handoffReservation.blockedReason !== "stale_generation"
          && handoffReservation.blockedDetail)
        || arbiterMaxHopsBlocked,
      );
      if (hasVisibleDropNotice || hasGuardBlockedNotice) {
        const droppedSummary = droppedTargets
          .map((item) => `${nameByBotId.get(item.botId) ?? item.botId}（${formatActionDropReasonZh(item.reason)}）`)
          .join("、");
        const guardBlockedReason = handoffReservation?.blockedReason && handoffReservation.blockedReason !== "stale_generation"
          ? handoffReservation.blockedReason
          : arbiterMaxHopsBlocked
            ? "max_hops"
            : undefined;
        const guardBlockedDetail = handoffReservation?.blockedDetail
          ?? (arbiterMaxHopsBlocked
            ? `本轮自主协作已达最大接力步数上限（${arbiterMaxHopsLimit} 步），已自动收敛暂停。`
            : undefined);
        let noticeText: string;
        if (hasGuardBlockedNotice && guardBlockedDetail) {
          noticeText = droppedSummary
            ? `${guardBlockedDetail} 未能投递：${droppedSummary}。如需继续，可直接回复你的指示。`
            : `${guardBlockedDetail} 如需继续，可直接回复你的指示。`;
        } else if (droppedSummary) {
          noticeText = validHandoffs.length > 0
            ? `本轮部分委派未能投递：${droppedSummary}。`
            : `本轮委派未能投递：${droppedSummary}。`;
        } else {
          noticeText = `本轮委派未能投递：${formatActionDropReasonZh(downgradedReason ?? "delegate_not_allowed")}。`;
        }
        await this.appendAndBroadcastMessage(group.id, {
          senderType: "system",
          senderName: "群聊调度",
          kind: "stage_event",
          content: noticeText,
          meta: {
            ...(scope ? { taskId: scope.taskId, waveKey: scope.waveKey } : {}),
            turnId: turn.turnId,
            reason: downgradedReason ?? handoffReservation?.blockedReason ?? droppedTargets[0]?.reason ?? "delegate_dropped",
            ...(hasGuardBlockedNotice && guardBlockedReason ? { autonomousGuard: guardBlockedReason } : {}),
            ...(droppedTargets.length > 0 ? { rejectedTargets: droppedTargets } : {}),
            ...(validHandoffs.length > 0 ? { approvedBotIds: validHandoffs.map((h) => h.botId) } : {}),
          },
        });
      }
    } catch (error) {
      const failure = formatSessionWaitTimeoutError(error)
        || (error instanceof Error ? error.message : String(error));
      // 显式登记失败分支，避免 Fan-in 仍误以为“全部专家已齐备”。
      for (const gen of ctx.getActiveGenerations()) {
        if (ctx.isCancelled(gen)) continue;
        const genItems = ctx.batch.filter((item) => item.generation === gen);
        const genHop = genItems.length > 0
          ? Math.max(...genItems.map((item) => item.hop))
          : effectiveHop;
        this.deliveryCoordinator.recordTurnOutcome(group.id, gen, resolved.bot.id, {
          failed: true,
          hop: genHop,
          parallelWaveIds: genItems
            .map((item) => item.parallelWaveId)
            .filter((waveId): waveId is string => Boolean(waveId)),
        });
      }
      if (isTurnCancelled()) {
        if (shouldEmitInterruptedTerminal()) {
          await this.appendHandoffTerminalEvent({
            groupId: group.id,
            botId: resolved.bot.id,
            botName: resolved.bot.name,
            terminal: "interrupted",
            content: `${resolved.bot.name} 本轮交接已中断，未产出回复。`,
            sourceMessageSeqs,
            parallelWaveIds,
            failureReason: failure,
          }).catch(() => undefined);
        }
        return;
      }
      if (this.worklog) {
        void this.worklog.record(resolved.bot.id, {
          source: "group",
          sourceId: group.id,
          sourceTitle: group.name,
          summary: `群内处理失败：${failure}`,
          status: "failed",
          durationMs: Math.max(0, this.now().getTime() - turnStartedAtMs),
          model: resolved.bot.model || resolved.bot.provider,
        }).catch(() => undefined);
      }
      const branches = item.isSynthesis && scope && delivery
        ? Object.values(delivery.w.branchResults).filter(b=>b.status==="completed") : undefined;
      const recovery = branches && scope ? {taskId:scope.taskId,waveKey:scope.waveKey,
        branchSeqs:branches.flatMap(b=>b.resultSeq ? [b.resultSeq] : [])} : undefined;
      const failureReason = recovery && failure !== "synthesis_branch_missing" ? "synthesis_failed" : failure;
      const normalizedFailure = failure.replace(/\s+/g, " ").trim();
      const failureDetail = failureReason === "synthesis_failed" && normalizedFailure && normalizedFailure !== "synthesis_failed"
        ? normalizedFailure.slice(0, 240)
        : undefined;
      const failureMessage=await this.appendAndBroadcastMessage(group.id, {
        senderType: "system",
        senderName: "群聊调度",
        kind: "stage_event",
        content: branches
          ? (failureDetail
              ? `${branches.length} 位专家已完成任务，汇总暂未完成（${failureDetail}），执行结果已保留。`
              : `${branches.length} 位专家已完成任务，汇总暂未完成，执行结果已保留。`)
          : error instanceof GroupFailoverAbort ? failure : `${resolved.bot.name} 回复失败：${failure}`,
        meta: {
          botId: resolved.bot.id,
          ...(scope?{taskId:scope.taskId,waveKey:scope.waveKey}:{}),
          ...(recovery ? {synthesisRecovery:recovery} : {}),
          handoffTerminal: "failed",
          ...(error instanceof GroupFailoverAbort ? { failover: error.decision.failoverPayload } : {}),
          ...(sourceMessageSeqs.length > 0 ? { sourceMessageSeqs } : {}),
          ...(parallelWaveIds.length > 0 ? { parallelWaveIds } : {}),
          failureReason,
          ...(failureDetail ? { failureDetail } : {}),
        },
      });
      if (scope && ledger && currentTurnId) await ledger.update(scope.taskId, undefined, (t) => {
        // 仅将当前失败回合自己创建的 prepared 意图标记为 uncertain，严禁连坐并发分支的合法意图。
        let marked = false;
        for (const i of t.intents) {
          if (i.sourceTurnId === currentTurnId && i.status === "prepared" && !i.sourceMessageSeq && i.delivery === "queue") {
            i.status = "uncertain";
            marked = true;
          }
        }
        if (marked) t.status = "needs_attention";
      });
      await outcome("failed",failureMessage.seq);
    } finally {
      if (this.owners.get(ownerKey)?.signal===abortSignal) this.owners.delete(ownerKey);
      if (scope?.origin==="dispatch") void this.taskCallbacks.notifyTask(group.id,scope.taskId)
        .catch(()=>console.warn("[群回传] 待核对",group.id));
    }
  }

  private beginImplementerWindow(groupId: string): void {
    this.activeImplementerCountByGroup.set(
      groupId,
      (this.activeImplementerCountByGroup.get(groupId) ?? 0) + 1,
    );
    this.implementerEpochByGroup.set(groupId, (this.implementerEpochByGroup.get(groupId) ?? 0) + 1);
  }

  private endImplementerWindow(groupId: string): void {
    const next = Math.max(0, (this.activeImplementerCountByGroup.get(groupId) ?? 1) - 1);
    if (next === 0) this.activeImplementerCountByGroup.delete(groupId);
    else this.activeImplementerCountByGroup.set(groupId, next);
    this.implementerEpochByGroup.set(groupId, (this.implementerEpochByGroup.get(groupId) ?? 0) + 1);
  }

  private async runNonDevWriteGuard(input: {
    groupId: string;
    botId: string;
    botName: string;
    role: BotGroupConfig["members"][number]["role"];
    policyMode: BotGroupConfig["capabilityPolicyMode"];
    capabilitySource: "explicit" | "legacy_role";
    workspacePath: string;
    before: GitWriteSnapshot;
    hadDevAtStart: boolean;
    devEpochAtStart: number;
  }): Promise<void> {
    const hadConcurrentImplementer =
      input.hadDevAtStart
      || (this.activeImplementerCountByGroup.get(input.groupId) ?? 0) > 0
      || (this.implementerEpochByGroup.get(input.groupId) ?? 0) !== input.devEpochAtStart;

    const result = await inspectAndGuardUnauthorizedWrites({
      workspacePath: input.workspacePath,
      before: input.before,
      allowRevert: !hadConcurrentImplementer,
    });
    if (!result.detected) return;

    const formatFiles = (paths: string[]) => {
      const shown = paths.slice(0, 6).map((p) => `\`${p}\``).join("、");
      return paths.length > 6 ? `${shown} 等 ${paths.length} 个文件` : shown;
    };

    const noticeParts: string[] = [];
    if (result.reverted && result.revertedPaths.length > 0) {
      noticeParts.push(
        `已拦截并自动回退非研发成员「${input.botName}」对代码仓工作树的越权修改（${formatFiles(result.revertedPaths)}）。请给出修改要点并交由群内研发成员在工作树落地，交互稿或原型请写入独立交付目录。`,
      );
    }
    if (result.unrevertedPaths.length > 0) {
      if (hadConcurrentImplementer) {
        console.warn("[botgroup-write-guard-concurrent]", JSON.stringify({
          groupId: input.groupId,
          botId: input.botId,
          role: input.role,
          policyMode: input.policyMode ?? "shadow",
          capabilitySource: input.capabilitySource,
          unrevertedCount: result.unrevertedPaths.length,
          headChanged: result.headChanged,
        }));
      }
      noticeParts.push(
        hadConcurrentImplementer
          ? `检测到非研发成员「${input.botName}」回合期间代码仓工作树存在新增改动（${formatFiles(result.unrevertedPaths)}），因期间有研发/运维并发作业未自动回退（防误伤），请研发与管理员核对确认。`
          : `检测到非研发成员「${input.botName}」回合期间对已有未提交文件进行了修改或未完全回退（${formatFiles(result.unrevertedPaths)}），请研发核对确认。`,
      );
    }
    if (result.headChanged) {
      noticeParts.push(`检测到代码仓提交指针（HEAD）在非研发回合期间发生变化，请及时核查。`);
    }

    if (noticeParts.length === 0) return;
    await this.appendAndBroadcastMessage(input.groupId, {
      senderType: "system",
      senderName: "群聊调度",
      kind: "stage_event",
      content: noticeParts.join(" "),
      meta: {
        writeGuard: {
          botId: input.botId,
          role: input.role,
          policyMode: input.policyMode ?? "shadow",
          capabilitySource: input.capabilitySource,
          reverted: result.reverted,
          hadConcurrentImplementer,
          revertedPaths: result.revertedPaths.slice(0, 20),
          unrevertedPaths: result.unrevertedPaths.slice(0, 20),
          headChanged: result.headChanged,
        },
      },
    });
  }

  private memberAbortKey(groupId: string, botId: string): string {
    return `${groupId}:${botId}`;
  }

  /** 提供模型分组预览使用的只读运行态，不改变协作群调度状态。 */
  isBotRunningForModelGroup(botId: string): boolean {
    const suffix = `:${botId}`;
    for (const binding of this.activeBindingsBySessionId.values()) {
      if (binding.botId === botId) return true;
    }
    for (const key of this.botTurnQueues.keys()) {
      if (key.endsWith(suffix)) return true;
    }
    for (const key of this.memberAbortControllers.keys()) {
      if (key.endsWith(suffix)) return true;
    }
    return false;
  }

  private findActiveSessionBinding(
    groupId: string,
    botId: string,
  ): (ActiveSessionBinding & { sessionId: string }) | undefined {
    for (const [sessionId, binding] of this.activeBindingsBySessionId.entries()) {
      if (binding.groupId === groupId && binding.botId === botId) {
        return { sessionId, ...binding };
      }
    }
    return undefined;
  }

  private collectActiveGroupBotIds(groupId: string): Set<string> {
    const active = this.deliveryCoordinator.getActiveBotIds(groupId);
    for (const binding of this.activeBindingsBySessionId.values()) {
      if (binding.groupId === groupId) {
        active.add(binding.botId);
      }
    }
    return active;
  }

  private canBotSteer(bot: TaskBotConfig | undefined): boolean {
    return Boolean(
      bot
      && providerCapabilitiesForSessionProvider(bot.provider).actions.steer
      && this.sessions.steerSession,
    );
  }

  private collectBusyBotSummaries(
    groupId: string,
    busyBotIds: ReadonlySet<string>,
    memberBotsById: ReadonlyMap<string, TaskBotConfig>,
  ): Map<string, BusyBotSummary> {
    const taskSummaries = this.deliveryCoordinator.getActiveBotTaskSummaries(groupId);
    const liveMap = this.liveActivitiesByGroup.get(groupId);
    const liveByBotId = new Map<string, BotGroupLiveMemberActivity>();
    if (liveMap) {
      for (const activity of liveMap.values()) {
        liveByBotId.set(activity.botId, activity);
      }
    }
    const result = new Map<string, BusyBotSummary>();
    for (const botId of busyBotIds) {
      const live = liveByBotId.get(botId);
      const rawSummary =
        taskSummaries.get(botId)
        || live?.preview
        || live?.label
        || "正在执行当前任务";
      const taskSummary = rawSummary.replace(/\s+/g, " ").trim().slice(0, 120) || "正在执行当前任务";
      result.set(botId, {
        taskSummary,
        canSteer: this.canBotSteer(memberBotsById.get(botId)),
      });
    }
    return result;
  }

  /** 对正在运行且支持 steer 的群成员会话尝试中途实时注入指令，失败或未运行则降级排队。 */
  private async trySteerActiveBot(input: {
    groupId: string;
    targetBotId: string;
    bot?: TaskBotConfig;
    prompt: string;
    attachments?: SessionAttachment[];
  }): Promise<{ status: "steered"; sessionId: string } | { status: "unsupported" | "fallback" }> {
    const bot = input.bot ?? (await this.taskBotStore.getBot(input.targetBotId));
    if (!this.canBotSteer(bot)) {
      return { status: "unsupported" };
    }

    const activeBinding = this.findActiveSessionBinding(input.groupId, input.targetBotId);
    const liveSession = activeBinding
      ? this.sessions.getSessionById(activeBinding.sessionId)
      : undefined;
    if (
      activeBinding
      && liveSession
      && liveSession.status === "running"
      && Boolean(liveSession.activeTurnId)
      && this.sessions.steerSession
    ) {
      try {
        const result = await this.sessions.steerSession({
          sessionId: activeBinding.sessionId,
          prompt: input.prompt,
          ...(input.attachments && input.attachments.length > 0 ? { attachments: input.attachments } : {}),
          deliveryMode: "steer",
        });
        if (result) {
          return { status: "steered", sessionId: activeBinding.sessionId };
        }
      } catch {
        // 恰逢任务刚结束或底层暂不可插话时，返回 fallback 交由调用方无感降级排队。
      }
    }
    return { status: "fallback" };
  }

  /** 记录已被实时 steer 消化的消息 seq，防止下轮 delta 续聊重复喂入同一条通知。 */
  private async recordSteeredSeq(
    groupId: string,
    steeredTargets: Array<{ botId: string; sessionId: string }>,
    seq: number,
  ): Promise<void> {
    for (const target of steeredTargets) {
      const binding = this.activeBindingsBySessionId.get(target.sessionId);
      if (binding && binding.groupId === groupId && binding.botId === target.botId) {
        binding.steeredSeqs = [...(binding.steeredSeqs ?? []), seq];
        binding.sourceMessageSeqs = [...new Set([...(binding.sourceMessageSeqs ?? []), seq])].slice(-24);
        const live = this.liveActivitiesByGroup.get(groupId)?.get(binding.activityKey);
        if (live) {
          live.sourceMessageSeqs = [...new Set([...(live.sourceMessageSeqs ?? []), seq])].slice(-24);
          live.updatedAt = this.nowIso();
          this.scheduleLiveBroadcast(groupId);
        }
      } else {
        const memberSessions = await this.store.getMemberSessions(groupId).catch(() => undefined);
        const saved = memberSessions?.[target.botId];
        if (saved && saved.sessionId === target.sessionId) {
          const merged = [...new Set([...(saved.steeredSeqs ?? []), seq])].slice(-24);
          await this.store.saveMemberSession(groupId, {
            ...saved,
            steeredSeqs: merged,
          }).catch(() => undefined);
        }
      }
    }
  }

  private resetMemberAbortSignal(groupId: string, botId: string): AbortSignal {
    const key = this.memberAbortKey(groupId, botId);
    const prev = this.memberAbortControllers.get(key);
    if (prev && !prev.signal.aborted) {
      prev.abort();
    }
    const next = new AbortController();
    this.memberAbortControllers.set(key, next);
    return next.signal;
  }

  private async abortActiveBotSession(groupId: string, botId: string): Promise<number> {
    const key = this.memberAbortKey(groupId, botId);
    const controller = this.memberAbortControllers.get(key);
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }
    this.memberAbortControllers.delete(key);
    this.deliveryCoordinator.interruptBot(groupId, botId);
    let interrupted = 0;
    for (const [sessionId, binding] of this.activeBindingsBySessionId.entries()) {
      if (binding.groupId === groupId && binding.botId === botId) {
        await this.sessions.interruptSession(sessionId).catch(() => undefined);
        interrupted += 1;
      }
    }
    const liveMap = this.liveActivitiesByGroup.get(groupId);
    if (liveMap) {
      let removed = false;
      for (const [activityKey, act] of liveMap.entries()) {
        if (act.botId === botId) {
          liveMap.delete(activityKey);
          removed = true;
        }
      }
      if (liveMap.size === 0) this.liveActivitiesByGroup.delete(groupId);
      if (removed) this.scheduleLiveBroadcast(groupId);
    }
    return interrupted;
  }

  private async abortActiveGroupSessionsWithBots(
    groupId: string,
    reason: "interrupt" | "reset_context" | "delete_group" | "forced_interrupt" | "service_destroy" = "interrupt",
  ): Promise<Set<string>> {
    const prefix = `${groupId}:`;
    const interruptedBots = new Set<string>();
    for (const [key, controller] of this.memberAbortControllers.entries()) {
      if (key.startsWith(prefix)) {
        if (!controller.signal.aborted) controller.abort(reason);
        this.memberAbortControllers.delete(key);
        interruptedBots.add(key.slice(prefix.length));
      }
    }
    for (const botId of this.deliveryCoordinator.getActiveBotIds(groupId)) {
      interruptedBots.add(botId);
    }
    this.deliveryCoordinator.interruptGroup(groupId);
    // 中止等待后，回合可能在第一个中断请求返回前清理绑定，先取快照避免漏掉其他会话。
    for (const [sessionId, binding] of [...this.activeBindingsBySessionId]) {
      if (binding.groupId === groupId) {
        interruptedBots.add(binding.botId);
        await this.sessions.interruptSession(sessionId).catch(() => undefined);
      }
    }
    if (this.liveActivitiesByGroup.delete(groupId)) {
      this.scheduleLiveBroadcast(groupId);
    }
    return interruptedBots;
  }

  private async abortActiveGroupSessions(
    groupId: string,
    reason: "interrupt" | "reset_context" | "delete_group" | "forced_interrupt" | "service_destroy" = "interrupt",
  ): Promise<number> {
    const bots = await this.abortActiveGroupSessionsWithBots(groupId, reason);
    return bots.size;
  }

  /**
   * 强制打断群协作：
   * - 传入 `options.botId` 时仅精确打断该成员（默认清理其续聊绑定以便下次开启新会话），不影响群内其他正在执行的队友；
   * - 不传 `botId` 时打断整群全部在途协作（`resetSession` 为 true 时一并清理被中止成员的续聊绑定）。
   */
  async interruptGroup(
    groupId: string,
    options?: {
      botId?: string;
      resetSession?: boolean;
      reason?: "interrupt" | "reset_context" | "delete_group" | "forced_interrupt" | "service_destroy";
    },
  ): Promise<number> {
    const id = assertValidGroupId(groupId);
    const targetBotId = options?.botId?.trim();
    if (this.initialized.has(id) && options?.reason !== "service_destroy") {
      await this.ledger(id).write(f=>{
        for(const t of Object.values(f.tasks)) {
          if (!targetBotId) { if(cancelRecord(t)) t.revision++; }
          else if (t.intents.some(i=>i.targetBotId===targetBotId && inFlight(i))) {
            t.status="needs_attention"; t.revision++;
            for(const i of t.intents) if(i.targetBotId===targetBotId && inFlight(i)) i.status="cancelled";
          }
        }
      });
    }
    if (targetBotId) {
      const count = await this.abortActiveBotSession(id, targetBotId);
      if (options?.resetSession !== false) {
        await this.store.clearMemberSessions(id, targetBotId).catch(() => undefined);
      }
      return count;
    }
    this.interruptedChatGroups.add(id);
    const interruptedBots = await this.abortActiveGroupSessionsWithBots(id, options?.reason ?? "interrupt");
    if (options?.resetSession) {
      await Promise.all(
        [...interruptedBots].map((botId) => this.store.clearMemberSessions(id, botId).catch(() => undefined)),
      );
    }
    return interruptedBots.size;
  }

  /** 同一个群的消息路由与发车按到达顺序串行化，防止并发发消息导致旧路由覆盖新代次。 */
  private async enqueueGroupSend<T>(groupId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.sendGroupQueues.get(groupId) ?? this.worktreeCleanups.get(groupId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.sendGroupQueues.set(groupId, next);
    try {
      return await next;
    } finally {
      if (this.sendGroupQueues.get(groupId) === next) {
        this.sendGroupQueues.delete(groupId);
      }
    }
  }

  /** 按 `${groupId}:${botId}` 串行执行同一成员在同群内的回合，保障原生会话续聊安全且不阻塞跨群并行。 */
  private async enqueueBotTurn<T>(sessionQueueKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.botTurnQueues.get(sessionQueueKey) ?? this.worktreeCleanups.get(sessionQueueKey.split(":")[0]) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.botTurnQueues.set(sessionQueueKey, next);
    try {
      return await next;
    } finally {
      if (this.botTurnQueues.get(sessionQueueKey) === next) {
        this.botTurnQueues.delete(sessionQueueKey);
      }
    }
  }

  /** 开启新话题：清空群内全部成员的持久化原生会话绑定，保留群聊历史，后续回复从轻装新会话开始。 */
  async resetGroupContext(groupId: string): Promise<{ ok: true }> {
    const id = assertValidGroupId(groupId);
    const group = await this.store.getGroup(id);
    if (!group) {
      throw new BotGroupValidationError(`研发群 ${id} 不存在`, "botgroup_not_found", 404);
    }
    if (resolveTaskIsolationMode(group)==="enforced") {
      await this.initializeLedger(id);
      await this.ledger(id).write(f=>{
        for(const t of Object.values(f.tasks)) if(cancelRecord(t)) { t.revision++; t.pendingAskSeqs=[]; }
      });
    }
    await this.abortActiveGroupSessions(id, "reset_context");
    await this.store.clearMemberSessions(id);
    const clearedAsks = await this.store.clearPendingAsks(id, "context_reset", this.nowIso());
    if (clearedAsks.changes.length > 0) {
      this.broadcastAskUpdated(id, clearedAsks.changes, clearedAsks.pendingAsks);
    }
    await this.store.markManualReset(id, this.nowIso());
    let worktreeNote = "";
    if (group.workspacePath?.trim() && (group.worktreeMode ?? "isolated") === "isolated") {
      const refreshed = await this.refreshWorktreeIfCleanImpl({
        groupId: id,
        repoWorkspacePath: group.workspacePath,
        worktreesRoot: this.store.worktreesDirForGroup(id),
      }).catch((): RefreshGroupWorktreeResult => ({ refreshed: false, reason: "reset_failed" }));
      if (refreshed.refreshed) {
        worktreeNote = refreshed.gitBranch
          ? ` 群隔离工作树（${refreshed.gitBranch}）已同步至主仓最新提交。`
          : " 群隔离工作树已同步至主仓最新提交。";
      } else if (refreshed.reason === "dirty_worktree" || refreshed.reason === "unmerged_commits") {
        worktreeNote = ` 群隔离工作树（${refreshed.gitBranch ?? `botgroup/${id}`}）仍有未合入改动，已保留现场。`;
      }
    }
    await this.appendAndBroadcastMessage(id, {
      senderType: "system",
      senderName: "群聊调度",
      kind: "stage_event",
      content: `已开启新话题，群成员上下文已重置。${worktreeNote}`,
      meta: { action: "reset_context" },
    });
    return { ok: true };
  }

  /**
   * 按严格三层防死锁顺序执行一次 Bot 回合：
   * 1. `${groupId}:${botId}` 会话锁（同群同成员串行续聊，跨群彻底并行）；
   * 2. 按规范物理目录的群归属写互斥锁（仅对研发/运维成员生效；同 groupId 共享放行，不同 groupId 按 FIFO 互斥）；
   * 3. 抓取 `captureGitWriteSnapshot`（写锁内、全局信号量前）-> 全局 `semaphore.acquire()`（默认 4）。
   */
  private async runBotTurn(
    input: RunBotTurnInput,
  ): Promise<{
    turnId?: string;
    sessionId: string;
    text: string;
    toolAction?: BotGroupAction;
    toolRejected?: boolean;
    toolRejection?: BotGroupActionToolRejection;
    toolRejectedOperation?: string;
    toolRejectedTargets?: Array<{ botId: string; reason: string }>;
    reusedSession?: boolean;
    cancelled?: boolean;
    sourceMessageSeqs?: number[];
    steeredSeqs?: number[];
    usage?: import("./botgroup-types.js").BotGroupMessageUsage;
    effectiveModel?: string;
    effectiveReasoningEffort?: string;
    rebuildReason?: BotGroupSessionRebuildReason;
    rebuildDetail?: string;
    handoverCapsuleChars?: number;
    handoverCapsule?: BotGroupHandoverCapsule;
    gitChanges?: BotGroupGitChangesMeta;
    resourceScopeDenied?: {
      code: "capability_denied";
      statusCode: 403;
      violatedPaths: string[];
      committedViolatedPaths: string[];
      revertedPaths: string[];
      unrevertedPaths: string[];
      headChanged: boolean;
      reason: string | null;
    };
    terminalStatus?: string;
    failureReason?: string;
    toolCallCount?: number;
    plan?: PlanSnapshot;
  }> {
    const isCancelled = () => Boolean(input.isCancelled?.() || input.abortSignal?.aborted);
    if (isCancelled()) {
      return { sessionId: "", text: "", cancelled: true };
    }
    const { group, resolved, stage } = input;
    const activityKey = `chat:${resolved.bot.id}:${randomUUID()}`;

    const queuedAt = this.nowIso();
    this.setLiveActivity(group.id, activityKey, {
      turnId: activityKey,
      groupId: group.id,
      botId: resolved.bot.id,
      botName: resolved.bot.name,
      ...(resolved.bot.avatar ? { botAvatar: resolved.bot.avatar } : {}),
      role: resolved.member.role,
      model: resolved.bot.model || resolved.bot.provider,
      stage,
      status: "queued",
      label: "排队等待执行…",
      ...(input.sourceMessageSeqs ? { sourceMessageSeqs: input.sourceMessageSeqs } : {}),
      startedAt: queuedAt,
      updatedAt: queuedAt,
    });
    try {
      const sessionQueueKey = this.memberAbortKey(group.id, resolved.bot.id);
      return await this.enqueueBotTurn(sessionQueueKey, async () => {
        if (isCancelled()) {
          return { sessionId: "", text: "", cancelled: true };
        }

        const resolvedCaps = resolveMemberCapabilities(
          resolved.member,
          group.capabilityPolicyMode,
        );
        if (resolvedCaps.policyMode === "shadow" && resolvedCaps.shadowDiff) {
          console.warn("[botgroup-capability-shadow-diff]", JSON.stringify({
            groupId: group.id,
            botId: resolved.bot.id,
            role: resolved.member.role,
            policyMode: resolvedCaps.policyMode,
            added: resolvedCaps.shadowDiff.added,
            removed: resolvedCaps.shadowDiff.removed,
          }));
        }
        const scopeRepo = group.workspacePath ? path.basename(group.workspacePath) : path.basename(input.workspacePath);
        const scopeBranch = input.isCodeRepo && resolved.member.resourceScopes !== undefined
          ? (input.workspaceBranch ?? (await readWorkspaceGitAnchor(input.workspacePath)).workspaceBranch)
          : input.workspaceBranch;
        const preTurnScopeCheck = input.isCodeRepo && resolved.member.resourceScopes !== undefined
          ? evaluateMemberResourceScope(
              resolved.member.resourceScopes,
              { repo: scopeRepo, ...(scopeBranch ? { branch: scopeBranch } : {}) },
              { checkPathsOnlyWhenProvided: true },
            )
          : null;
        if (preTurnScopeCheck && !preTurnScopeCheck.allowed) {
          if (resolvedCaps.policyMode === "enforced") {
            console.warn("[botgroup-resource-scope-denied]", JSON.stringify({
              groupId: group.id,
              botId: resolved.bot.id,
              role: resolved.member.role,
              code: preTurnScopeCheck.code,
              statusCode: preTurnScopeCheck.statusCode,
              violatedTargets: preTurnScopeCheck.violatedTargets,
            }));
          } else {
            console.warn("[botgroup-capability-shadow-diff]", JSON.stringify({
              groupId: group.id,
              botId: resolved.bot.id,
              role: resolved.member.role,
              policyMode: "shadow",
              scopeWouldDeny: true,
              violatedTargets: preTurnScopeCheck.violatedTargets,
            }));
          }
        }
        const scopeBlockedBeforeTurn = Boolean(
          resolvedCaps.policyMode === "enforced"
          && preTurnScopeCheck
          && !preTurnScopeCheck.allowed,
        );
        const isImplementer =
          resolvedCaps.effectiveCapabilities.has("code.write") && !scopeBlockedBeforeTurn;
        let releaseWorkspaceLock: (() => void) | undefined;
        if (isImplementer) {
          try {
            releaseWorkspaceLock = await this.workspaceWriteLock.acquire({
              workspacePath: input.workspacePath,
              groupId: group.id,
              abortSignal: input.abortSignal,
            });
          } catch (error) {
            if (error instanceof WorkspaceWriteLockAbortedError || isCancelled()) {
              return { sessionId: "", text: "", cancelled: true };
            }
            throw error;
          }
        }

        try {
          if (isCancelled()) {
            return { sessionId: "", text: "", cancelled: true };
          }

          const shouldGuardWrites = Boolean(input.isCodeRepo && !isImplementer);
          let implementerSnapshotBefore: GitWriteSnapshot | null = null;
          let writeSnapshotBefore: GitWriteSnapshot | null = null;
          let devEpochAtStart = 0;
          let hadDevAtStart = false;
          let hadOtherImplementerAtStart = false;
          let implementerEpochAtStart = 0;

          if (isImplementer) {
            this.beginImplementerWindow(group.id);
            hadOtherImplementerAtStart = (this.activeImplementerCountByGroup.get(group.id) ?? 0) > 1;
            implementerEpochAtStart = this.implementerEpochByGroup.get(group.id) ?? 0;
            if (input.isCodeRepo) {
              implementerSnapshotBefore = await captureGitWriteSnapshot(input.workspacePath);
            }
          } else if (shouldGuardWrites) {
            devEpochAtStart = this.implementerEpochByGroup.get(group.id) ?? 0;
            hadDevAtStart = (this.activeImplementerCountByGroup.get(group.id) ?? 0) > 0;
            writeSnapshotBefore = await captureGitWriteSnapshot(input.workspacePath);
          }

          try {
            const { actionContext, buildFallbackPrompt } = input;
            const execute = (turnId?: string) => {
              const reminder = actionContext ? buildActionReminder(actionContext, turnId) : "";
              if (!reminder) return this.executeBotTurn(input, activityKey);
              return this.executeBotTurn({
                ...input, prompt: input.prompt + reminder,
                ...(buildFallbackPrompt ? { buildFallbackPrompt: async () => (await buildFallbackPrompt()) + reminder } : {}),
              }, activityKey);
            };
            // 并行回合仍允许创建可复用的 MCP 进程，本轮权限由策略校验。
            const turn = actionContext && input.actionToolsEnabled && this.botGroupActionToolPolicy
              ? await this.botGroupActionToolPolicy.run(actionContext, input.reuseSessionId, execute, input.abortSignal)
              : await execute();
            let gitChanges: BotGroupGitChangesMeta | undefined;
            let resourceScopeDenied: {
              code: "capability_denied";
              statusCode: 403;
              violatedPaths: string[];
              committedViolatedPaths: string[];
              revertedPaths: string[];
              unrevertedPaths: string[];
              headChanged: boolean;
              reason: string | null;
            } | undefined;
            if (isImplementer && input.isCodeRepo && !turn.cancelled && !isCancelled()) {
              if (
                resolvedCaps.policyMode === "enforced"
                && resolved.member.resourceScopes !== undefined
              ) {
                // 共享工作树存在其他并发研发时严禁自动回退，防止误删并行队友的合法改动。
                const hadConcurrentImplementerPeer =
                  hadOtherImplementerAtStart
                  || (this.activeImplementerCountByGroup.get(group.id) ?? 0) > 1
                  || (this.implementerEpochByGroup.get(group.id) ?? 0) !== implementerEpochAtStart;
                let scopeGuard: Awaited<ReturnType<typeof inspectAndGuardResourceScopeWrites>> | null = null;
                try {
                  scopeGuard = await inspectAndGuardResourceScopeWrites({
                    workspacePath: input.workspacePath,
                    before: implementerSnapshotBefore,
                    resourceScopes: resolved.member.resourceScopes,
                    repo: scopeRepo,
                    allowRevert: !hadConcurrentImplementerPeer,
                  });
                } catch (error) {
                  // 核验异常不得静默放行，按 fail-closed 记录审计告警并阻断交付
                  scopeGuard = {
                    detected: true,
                    code: "capability_denied",
                    statusCode: 403,
                    violatedPaths: [],
                    committedViolatedPaths: [],
                    revertedPaths: [],
                    unrevertedPaths: [],
                    headChanged: false,
                    reason: `resourceScopes 核验异常（${error instanceof Error ? error.message : String(error)}），拒绝静默放行。`,
                  };
                }
                if (scopeGuard?.detected) {
                  resourceScopeDenied = {
                    code: "capability_denied",
                    statusCode: 403,
                    violatedPaths: scopeGuard.violatedPaths.slice(0, 20),
                    committedViolatedPaths: scopeGuard.committedViolatedPaths.slice(0, 20),
                    revertedPaths: scopeGuard.revertedPaths.slice(0, 20),
                    unrevertedPaths: scopeGuard.unrevertedPaths.slice(0, 20),
                    headChanged: scopeGuard.headChanged,
                    reason: scopeGuard.reason,
                  };
                  console.warn("[botgroup-resource-scope-denied]", JSON.stringify({
                    groupId: group.id,
                    botId: resolved.bot.id,
                    role: resolved.member.role,
                    code: scopeGuard.code,
                    statusCode: scopeGuard.statusCode,
                    hadConcurrentImplementerPeer,
                    headChanged: scopeGuard.headChanged,
                    violatedPaths: scopeGuard.violatedPaths.slice(0, 20),
                    committedViolatedPaths: scopeGuard.committedViolatedPaths.slice(0, 20),
                    revertedPaths: scopeGuard.revertedPaths.slice(0, 20),
                    unrevertedPaths: scopeGuard.unrevertedPaths.slice(0, 20),
                    reason: scopeGuard.reason,
                  }));
                  const detailText = scopeGuard.violatedPaths.length > 0
                    ? `（${scopeGuard.violatedPaths.slice(0, 6).map((p) => `\`${p}\``).join("、")}）`
                    : scopeGuard.reason
                      ? `（${scopeGuard.reason}）`
                      : "";
                  const peerNote = hadConcurrentImplementerPeer
                    ? " 因期间存在同群并发研发作业未自动回退（防误伤），请人工核对确认。"
                    : scopeGuard.committedViolatedPaths.length > 0
                      ? " 其中部分越界改动已本地提交未自动回退，请人工核查提交历史。"
                      : "";
                  await this.appendAndBroadcastMessage(group.id, {
                    senderType: "system",
                    senderName: "群聊调度",
                    kind: "stage_event",
                    content: `已拦截成员「${resolved.bot.name}」越出 resourceScopes 范围的代码改动${detailText}。${peerNote}`.trim(),
                    meta: {
                      resourceScopeGuard: {
                        botId: resolved.bot.id,
                        role: resolved.member.role,
                        code: scopeGuard.code,
                        statusCode: scopeGuard.statusCode,
                        hadConcurrentImplementerPeer,
                        headChanged: scopeGuard.headChanged,
                        violatedPaths: scopeGuard.violatedPaths.slice(0, 20),
                        committedViolatedPaths: scopeGuard.committedViolatedPaths.slice(0, 20),
                        revertedPaths: scopeGuard.revertedPaths.slice(0, 20),
                        unrevertedPaths: scopeGuard.unrevertedPaths.slice(0, 20),
                      },
                    },
                  }).catch(() => undefined);
                }
              }
              if (implementerSnapshotBefore) {
                gitChanges = (await collectImplementerGitChanges({
                  workspacePath: input.workspacePath,
                  before: implementerSnapshotBefore,
                }).catch(() => null)) ?? undefined;
              }
            }
            if (
              scopeBlockedBeforeTurn
              && !turn.cancelled
              && !isCancelled()
              && preTurnScopeCheck
              && !preTurnScopeCheck.allowed
            ) {
              // 回合前已判定仓库/分支/空作用域越界时，将 403 阻断状态透传至交付状态机，禁止继续交棒
              resourceScopeDenied = {
                code: "capability_denied",
                statusCode: 403,
                violatedPaths: [],
                committedViolatedPaths: [],
                revertedPaths: [],
                unrevertedPaths: [],
                headChanged: false,
                reason: preTurnScopeCheck.reason,
              };
            }
            return {
              ...turn,
              turnId: activityKey,
              ...(gitChanges ? { gitChanges } : {}),
              ...(resourceScopeDenied ? { resourceScopeDenied } : {}),
            };
          } finally {
            if (isImplementer) {
              this.endImplementerWindow(group.id);
            } else if (shouldGuardWrites && writeSnapshotBefore) {
              await this.runNonDevWriteGuard({
                groupId: group.id,
                botId: resolved.bot.id,
                botName: resolved.bot.name,
                role: resolved.member.role,
                policyMode: resolvedCaps.policyMode,
                capabilitySource: resolvedCaps.source,
                workspacePath: input.workspacePath,
                before: writeSnapshotBefore,
                hadDevAtStart,
                devEpochAtStart,
              }).catch(() => undefined);
            }
          }
        } finally {
          releaseWorkspaceLock?.();
        }
      });
    } finally {
      this.setLiveActivity(group.id, activityKey, undefined);
    }
  }

  private async executeBotTurn(input: RunBotTurnInput, activityKey: string) {
    const isCancelled = () => Boolean(input.isCancelled?.() || input.abortSignal?.aborted);
    if (isCancelled()) {
      return { sessionId: "", text: "", cancelled: true };
    }
    const { group, resolved, stage } = input;
    const acquired = await this.concurrencyGate.acquire(resolved.bot.id, input.abortSignal);
    if (!acquired) {
      return { sessionId: "", text: "", cancelled: true };
    }
    let sessionId: string | undefined;
    try {
      if (isCancelled()) {
        return { sessionId: "", text: "", cancelled: true };
      }

      const startedAt = this.nowIso();
      this.setLiveActivity(group.id, activityKey, {
        turnId: activityKey,
        groupId: group.id,
        botId: resolved.bot.id,
        botName: resolved.bot.name,
        ...(resolved.bot.avatar ? { botAvatar: resolved.bot.avatar } : {}),
        role: resolved.member.role,
        model: resolved.bot.model || resolved.bot.provider,
        stage,
        status: "running",
        label: input.synthesisProgressLabel ?? buildInitialLiveLabel(stage, input.title),
        ...(input.sourceMessageSeqs ? { sourceMessageSeqs: input.sourceMessageSeqs } : {}),
        startedAt,
        updatedAt: startedAt,
      }, group.name);

      let session: Awaited<ReturnType<TaskBotSessionManager["startSession"]>> | undefined;
      let reusedSession = false;
      let actualPromptUsed = input.prompt;
      let continueFailDetail: string | undefined;
      let priorEventsSnapshot: SessionTimelineEntry[] = [];
      let priorTailEntry: ReturnType<TaskBotSessionManager["listRecentSessionEvents"]>[number] | undefined;
      let priorEventCount = 0;
      const turnStartedAtMs = Date.parse(startedAt);
      const initialEffectiveEffort = resolveBotEffectiveReasoningEffort({
        botEffort: resolved.bot.reasoningEffort,
        provider: resolved.bot.provider,
        model: resolved.bot.model,
        providerConfigId: resolved.bot.providerConfigId,
      });
      const baseBinding: ActiveSessionBinding = {
        groupId: group.id,
        botId: resolved.bot.id,
        botName: resolved.bot.name,
        botRole: resolved.member.role,
        ...(resolved.bot.avatar ? { botAvatar: resolved.bot.avatar } : {}),
        botModel: resolved.bot.model || resolved.bot.provider,
        ...(initialEffectiveEffort ? { botReasoningEffort: initialEffectiveEffort } : {}),
        ...(input.sourceMessageSeqs ? { sourceMessageSeqs: input.sourceMessageSeqs } : {}),
        ...(input.taskScope ? { taskScope: input.taskScope } : {}),
        isCancelled,
        activityKey,
      };

      let forceFreshSession = false;
      let checkpoint = "";
      for (let attempt = 0; attempt <= MAX_FAILOVER_RETRIES_PER_TURN; attempt += 1) {
        if (isCancelled()) {
          return { sessionId: "", text: "", cancelled: true };
        }
        let session: Awaited<ReturnType<TaskBotSessionManager["startSession"]>> | undefined;
        let reusedSession = false;
        let actualPromptUsed = input.prompt;
        let priorEventsSnapshot: SessionTimelineEntry[] = [];
        let priorTailEntry: ReturnType<TaskBotSessionManager["listRecentSessionEvents"]>[number] | undefined;
        let priorEventCount = 0;
        let attemptUsedFallbackPrompt = false;

        if (attempt === 0 && this.accountFailover) {
          const target = await preflightBotAccount(this.accountFailover, resolved.bot.provider,
            resolved.bot.providerConfigId ? this.providers?.get?.(resolved.bot.providerConfigId)?.type : undefined,
            resolved.bot.providerConfigId, resolved.bot.model, input.reuseSessionId ? this.sessions.getSessionById(input.reuseSessionId) : undefined);
          if (target) {
            forceFreshSession = true;
            continueFailDetail = "账号额度受限，已自动切号新建会话";
          }
          if (isCancelled()) return { sessionId: "", text: "", cancelled: true };
        }
        if (!forceFreshSession && input.reuseSessionId && this.sessions.continueSession) {
          const priorEvents = this.sessions.listRecentSessionEvents(input.reuseSessionId, 500);
          priorEventsSnapshot = priorEvents;
          priorTailEntry = priorEvents.at(-1);
          priorEventCount = priorEvents.length;
          // 先绑定事件路由，确保 continueSession 刚启动的流式事件也能实时同步进群面板。
          this.activeBindingsBySessionId.set(input.reuseSessionId, { ...baseBinding });
          try {
            session = await this.sessions.continueSession({
              sessionId: input.reuseSessionId,
              prompt: input.prompt,
              internalOrigin: "botgroup",
              approvalDelegationPolicy: input.planOnly ? "patrol-readonly" : "bot-delegated",
              ...(input.memoryToolsEnabled !== undefined ? { memoryToolsEnabled: input.memoryToolsEnabled } : {}),
              ...(input.memoryContext ? { memoryContext: input.memoryContext } : {}),
              runtimeConfig: {
                ...(resolved.bot.model ? { model: resolved.bot.model } : {}),
                ...(resolved.bot.reasoningEffort !== undefined
                  ? { reasoningEffort: resolved.bot.reasoningEffort }
                  : {}),
                ...(resolved.bot.provider !== "pi-agent" ? { permissionMode: input.permissionMode } : {}),
              },
            });
            if (session) {
              reusedSession = true;
            } else {
              continueFailDetail = "原底层会话续聊返回空（可能已过期），回落重建";
              this.activeBindingsBySessionId.delete(input.reuseSessionId);
              priorTailEntry = undefined;
              priorEventCount = 0;
            }
          } catch (err) {
            this.activeBindingsBySessionId.delete(input.reuseSessionId);
            const failoverDecision = await evaluateBotTurnRateLimitFailover({
              bridge: this.accountFailover,
              provider: resolved.bot.provider,
              providerType: resolved.bot.providerConfigId
                ? this.providers?.get?.(resolved.bot.providerConfigId)?.type
                : undefined,
              providerConfigId: resolved.bot.providerConfigId,
              model: resolved.bot.model,
              session: this.sessions.getSessionById(input.reuseSessionId),
              turnEvents: [],
              errorText: err instanceof Error ? err.message : String(err ?? ""),
              attempt,
            });
            if (failoverDecision.matched) {
              if (failoverDecision.action === "abort") throw new GroupFailoverAbort(failoverDecision);
              forceFreshSession = true;
              continueFailDetail = "账号额度受限自动切号重建";
              continue;
            }
            // 原底层会话失效或不可续聊时，无缝回落到带完整近期背景的 startSession。
            continueFailDetail = err instanceof Error && err.message.trim()
              ? `续聊失败回落：${err.message.trim()}`
              : "原底层会话续聊异常，回落重建";
            session = undefined;
            priorTailEntry = undefined;
            priorEventCount = 0;
          }
        }

        if (!session) {
          if (input.actionToolsEnabled) this.botGroupActionToolPolicy?.prepareFreshSession();
          let startPrompt: string;
          if (input.reuseSessionId && input.buildFallbackPrompt) {
            attemptUsedFallbackPrompt = true;
            startPrompt = await input.buildFallbackPrompt();
          } else {
            startPrompt = input.prompt;
          }
          if (checkpoint) startPrompt += "\n\n" + checkpoint;
          actualPromptUsed = startPrompt;
          if (isCancelled()) {
            return { sessionId: "", text: "", cancelled: true };
          }
          try {
            session = await this.sessions.startSession({
              sessionType: "development",
              workspacePath: input.workspacePath,
              prompt: startPrompt,
              title: input.title,
              provider: resolved.bot.provider,
              providerConfigId: resolved.bot.providerConfigId,
              runtimeConfig: {
                model: resolved.bot.model,
                reasoningEffort: resolved.bot.reasoningEffort,
                ...(resolved.bot.provider !== "pi-agent" ? { permissionMode: input.permissionMode } : {}),
              },
              memoryMode: "disabled",
              scheduleToolsEnabled: false,
              ...(input.memoryToolsEnabled ? { memoryToolsEnabled: true } : {}),
              ...(input.memoryContext ? { memoryContext: input.memoryContext } : {}),
              skillContext: {
                botId: resolved.bot.id,
                groupId: group.id,
                ...(resolved.bot.skills?.length
                  ? { excludeSkillIds: resolved.bot.skills.map((s) => s.id) }
                  : {}),
              },
              approvalDelegationPolicy: input.planOnly ? "patrol-readonly" : "bot-delegated",
              internalOrigin: "botgroup",
              hiddenInstructions: input.hiddenInstructions,
            });
          } catch (startErr) {
            const failoverDecision = await evaluateBotTurnRateLimitFailover({
              bridge: this.accountFailover,
              provider: resolved.bot.provider,
              providerType: resolved.bot.providerConfigId
                ? this.providers?.get?.(resolved.bot.providerConfigId)?.type
                : undefined,
              providerConfigId: resolved.bot.providerConfigId,
              model: resolved.bot.model,
              turnEvents: [],
              errorText: startErr instanceof Error ? startErr.message : String(startErr ?? ""),
              attempt,
            });
            if (failoverDecision.matched) {
              if (failoverDecision.action === "abort") throw new GroupFailoverAbort(failoverDecision);
              forceFreshSession = true;
              continueFailDetail = "账号额度受限自动切号重建";
              continue;
            }
            throw startErr;
          }
        }
        sessionId = session.id;
        if (isCancelled()) {
          await this.sessions.interruptSession(session.id).catch(() => undefined);
          return { sessionId: session.id, text: "", cancelled: true };
        }
        await input.onSessionAccepted?.({
          sessionId: session.id,
          reusedSession,
          attempt,
          usedFallbackPrompt: attemptUsedFallbackPrompt,
        });

        // 若为 continueSession 且已在异步建连期间捕获到早期事件，合并保留已捕获状态，防止覆盖丢失。
        const existingActiveBinding = this.activeBindingsBySessionId.get(session.id);
        this.activeBindingsBySessionId.set(session.id, {
          ...baseBinding,
          ...(existingActiveBinding?.steeredSeqs ? { steeredSeqs: existingActiveBinding.steeredSeqs } : {}),
          ...(existingActiveBinding?.sourceMessageSeqs
            ? { sourceMessageSeqs: [...new Set([
                ...(baseBinding.sourceMessageSeqs ?? []),
                ...existingActiveBinding.sourceMessageSeqs,
              ])].slice(-24) }
            : {}),
          ...(existingActiveBinding?.capturedAgentMessages
            ? { capturedAgentMessages: existingActiveBinding.capturedAgentMessages }
            : {}),
          ...(existingActiveBinding?.capturedTokenUsageEvents
            ? { capturedTokenUsageEvents: existingActiveBinding.capturedTokenUsageEvents }
            : {}),
          ...(existingActiveBinding?.pendingProgressText
            ? { pendingProgressText: existingActiveBinding.pendingProgressText }
            : {}),
          ...(existingActiveBinding?.pendingProgressItemId
            ? { pendingProgressItemId: existingActiveBinding.pendingProgressItemId }
            : {}),
          ...(existingActiveBinding?.publishedProgressHashes
            ? { publishedProgressHashes: existingActiveBinding.publishedProgressHashes }
            : {}),
          ...(existingActiveBinding?.progressCount !== undefined
            ? { progressCount: existingActiveBinding.progressCount }
            : {}),
          ...(existingActiveBinding?.progressPublishQueue
            ? { progressPublishQueue: existingActiveBinding.progressPublishQueue }
            : {}),
          ...(existingActiveBinding?.toolCallCount !== undefined
            ? { toolCallCount: existingActiveBinding.toolCallCount }
            : {}),
          ...(existingActiveBinding?.latestPlan
            ? { latestPlan: existingActiveBinding.latestPlan }
            : {}),
        });

        const currentTurnCount = reusedSession ? (input.turnCountHint ?? 1) : 1;
        const effectiveRebuildReason: BotGroupSessionRebuildReason | undefined = reusedSession
          ? undefined
          : input.reuseSessionId
            ? "continue_failed"
            : input.rebuildReason;
        const effectiveRebuildDetail = reusedSession
          ? undefined
          : clampRebuildDetailText(
              input.reuseSessionId
                ? (continueFailDetail || "原底层会话续聊失败，回落重建")
                : input.rebuildDetail,
            );
        const effectiveCapsuleChars = reusedSession
          ? undefined
          : input.reuseSessionId
            ? input.fallbackCapsuleChars
            : input.handoverCapsuleChars;
        const promptMetrics = estimatePromptMetrics(actualPromptUsed);
        await this.store.recordMemberSessionHistory(group.id, {
          sessionId: session.id,
          botId: resolved.bot.id,
          botName: resolved.bot.name,
          botHandle: resolved.member.handle,
          botRole: resolved.member.role,
          provider: resolved.bot.provider,
          ...(resolved.bot.providerConfigId ? { providerConfigId: resolved.bot.providerConfigId } : {}),
          ...(resolved.bot.model ? { model: resolved.bot.model } : {}),
          workspacePath: input.workspacePath,
          turnCount: currentTurnCount,
          deltaPromptChars: promptMetrics.promptChars,
          deltaEstimatedPromptTokens: promptMetrics.estimatedPromptTokens,
          ...(effectiveRebuildReason ? { rebuildReason: effectiveRebuildReason } : {}),
          ...(effectiveRebuildDetail ? { rebuildDetail: effectiveRebuildDetail } : {}),
          ...(effectiveCapsuleChars !== undefined ? { handoverCapsuleChars: effectiveCapsuleChars } : {}),
          startedAt,
          updatedAt: startedAt,
        }).catch(() => undefined);

        const live = this.liveActivitiesByGroup.get(group.id)?.get(activityKey);
        if (live) {
          live.sessionId = session.id;
          live.updatedAt = this.nowIso();
          this.scheduleLiveBroadcast(group.id);
        }

        const terminal = this.maxTurnWallClockMs !== undefined
          ? await waitForSessionWithPolicy(this.sessions, session.id, this.maxTurnWallClockMs, {
              abortSignal: input.abortSignal,
            })
          : await waitForSessionUntilSettled(this.sessions, session.id, {
              abortSignal: input.abortSignal,
            });
        const bindingSnapshot = sessionId ? this.activeBindingsBySessionId.get(sessionId) : undefined;
        if (bindingSnapshot) {
          // 回合结束时丢弃未被工具调用触发的尾部暂存正文，并等待已触发过程消息落盘完成，防止与最终回复乱序。
          bindingSnapshot.pendingProgressText = undefined;
          bindingSnapshot.pendingProgressItemId = undefined;
          await bindingSnapshot.progressPublishQueue;
        }
        if (isCancelled()) {
          // 仅对定时任务外层超时（cancelTask 未提前调 interruptSession）补发中断，避免与管理员停止重复中断。
          if (input.abortSignal?.aborted && input.abortSignal.reason === "schedule_timeout") {
            await this.sessions.interruptSession(session.id).catch(() => undefined);
          }
          return { sessionId: session.id, text: "", cancelled: true };
        }
        const events = this.sessions.listRecentSessionEvents(session.id, 500);
        // 优先使用实时流中捕获到的本轮 agentMessage 终态事件；未捕获到（如纯离线历史回放或测试桩）时走值锚点+边界切片。
        const capturedEvents = bindingSnapshot?.capturedAgentMessages ?? [];
        const capturedUsageEvents = bindingSnapshot?.capturedTokenUsageEvents ?? [];
        const turnEvents = reusedSession && priorEventCount > 0
          ? sliceReusedTurnEvents({
              events,
              priorTailEntry,
              priorEventCount,
              turnStartedAtMs,
            })
          : events;
        const text =
          finalAnswerFromSessionEvents(capturedEvents, { allowLegacyFallback: true })
          || finalAnswerFromSessionEvents(turnEvents, { allowLegacyFallback: true })
          || "";

        const terminalStatus = terminal.status;
        const failureReason = (terminal.status === "failed" || terminal.status === "cancelled")
          ? (resolveSessionFailureReason(terminal, turnEvents)
            || (terminal.status === "cancelled"
              ? `${resolved.bot.name} 本轮执行被中断且未产出回复`
              : `${resolved.bot.name} 执行失败（status=${terminal.status}）`))
          : undefined;
        if (terminal.status === "failed") {
          const failoverDecision = await evaluateBotTurnRateLimitFailover({
            bridge: this.accountFailover,
            provider: resolved.bot.provider,
            providerType: resolved.bot.providerConfigId
              ? this.providers?.get?.(resolved.bot.providerConfigId)?.type
              : undefined,
            providerConfigId: resolved.bot.providerConfigId,
            model: resolved.bot.model,
            session: terminal,
            turnEvents,
            partialText: text,
            errorText: terminal.resumeFailureReason,
            attempt,
          });
          if (failoverDecision.matched) {
            this.sessions.publishSessionEvent?.({
              type: "session-output", sessionId: session.id, timestamp: this.now().toISOString(),
              payload: { sessionId: session.id, stream: "event", eventType: "account/failover",
                chunk: failoverDecision.message, format: "jsonl", jsonPayload: { ...failoverDecision.failoverPayload } },
            });
            if (failoverDecision.action === "abort") throw new GroupFailoverAbort(failoverDecision);
            checkpoint = failoverDecision.checkpoint ?? checkpoint;
            this.activeBindingsBySessionId.delete(session.id);
            sessionId = undefined;
            forceFreshSession = true;
            continueFailDetail = "账号额度受限，已自动切号新建会话";
            continue;
          }
        }
        if (failureReason && !text) {
          throw new Error(failureReason);
        }

        const activeSteeredSeqs = sessionId
          ? [...(bindingSnapshot?.steeredSeqs ?? [])]
          : [];
        const activeSourceMessageSeqs = sessionId
          ? [...(bindingSnapshot?.sourceMessageSeqs ?? input.sourceMessageSeqs ?? [])]
          : [...(input.sourceMessageSeqs ?? [])];
        const usage = extractBotTurnUsage({
          sessionId: session.id,
          reusedSession,
          priorEvents: priorEventsSnapshot,
          turnEvents,
          capturedUsageEvents,
          turnDurationMs: Math.max(0, this.now().getTime() - turnStartedAtMs),
        });
        const effectiveModel =
          terminal.modelOverride?.trim()
          || terminal.modelLabel?.trim()
          || resolved.bot.model
          || resolved.bot.provider;
        const effectiveReasoningEffort = resolveBotEffectiveReasoningEffort({
          sessionEffort: terminal.reasoningEffort,
          botEffort: resolved.bot.reasoningEffort,
          provider: terminal.provider ?? resolved.bot.provider,
          model: terminal.modelOverride?.trim() || terminal.modelLabel?.trim() || resolved.bot.model,
          providerConfigId: terminal.providerConfigId ?? resolved.bot.providerConfigId,
        });
        const finishIso = this.nowIso();
        const rawPlan =
          bindingSnapshot?.latestPlan
          ?? extractLatestPlanFromSessionEvents(turnEvents, finishIso);
        const finalizedPlan = finalizePlanSnapshot(
          rawPlan,
          terminalStatus === "completed" ? "completed" : "interrupted",
        );
        const gitAnchor = input.isCodeRepo
          ? await readWorkspaceGitAnchor(input.workspacePath)
          : {};
        const handoverCapsule = extractHandoverCapsuleFromTurn({
          turnEvents: turnEvents.length > 0 ? turnEvents : events.slice(-40),
          finalReplyText: text,
          workspacePath: input.workspacePath,
          workspaceBranch: input.workspaceBranch ?? gitAnchor.workspaceBranch,
          headCommit: gitAnchor.headCommit,
          updatedAt: finishIso,
        });

        await this.store.recordMemberSessionHistory(group.id, {
          sessionId: session.id,
          botId: resolved.bot.id,
          botName: resolved.bot.name,
          botHandle: resolved.member.handle,
          botRole: resolved.member.role,
          provider: resolved.bot.provider,
          ...(resolved.bot.providerConfigId ? { providerConfigId: resolved.bot.providerConfigId } : {}),
          ...(effectiveModel ? { model: effectiveModel } : {}),
          workspacePath: input.workspacePath,
          turnCount: currentTurnCount,
          ...(usage ? { deltaUsage: usage } : {}),
          ...(effectiveRebuildReason ? { rebuildReason: effectiveRebuildReason } : {}),
          ...(effectiveRebuildDetail ? { rebuildDetail: effectiveRebuildDetail } : {}),
          ...(effectiveCapsuleChars !== undefined ? { handoverCapsuleChars: effectiveCapsuleChars } : {}),
          updatedAt: finishIso,
        }).catch(() => undefined);
        return {
          sessionId: session.id,
          text,
          reusedSession,
          effectiveModel,
          ...(effectiveReasoningEffort ? { effectiveReasoningEffort } : {}),
          ...(activeSourceMessageSeqs.length > 0 ? { sourceMessageSeqs: activeSourceMessageSeqs } : {}),
          ...(activeSteeredSeqs.length > 0 ? { steeredSeqs: activeSteeredSeqs } : {}),
          ...(usage ? { usage } : {}),
          ...(effectiveRebuildReason ? { rebuildReason: effectiveRebuildReason } : {}),
          ...(effectiveRebuildDetail ? { rebuildDetail: effectiveRebuildDetail } : {}),
          ...(effectiveCapsuleChars !== undefined ? { handoverCapsuleChars: effectiveCapsuleChars } : {}),
          handoverCapsule,
          terminalStatus,
          ...(failureReason ? { failureReason } : {}),
          toolCallCount: bindingSnapshot?.toolCallCount ?? 0,
          ...(finalizedPlan ? { plan: finalizedPlan } : {}),
        };
      }
      throw new Error(`${resolved.bot.name} 自动切号重试次数已达上限`);
    } finally {
      if (sessionId) {
        const finalBinding = this.activeBindingsBySessionId.get(sessionId);
        if (finalBinding) {
          finalBinding.pendingProgressText = undefined;
          finalBinding.pendingProgressItemId = undefined;
          await finalBinding.progressPublishQueue?.catch(() => undefined);
        }
        this.activeBindingsBySessionId.delete(sessionId);
      }
      this.concurrencyGate.release(resolved.bot.id);
    }
  }

}
