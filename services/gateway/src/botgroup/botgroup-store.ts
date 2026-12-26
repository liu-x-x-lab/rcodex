import { compactBranch } from "./botgroup-synthesis.js";
import { readPolicy } from "../storage-governance-policy.js";
import { readOverlay, replaceSegmentFile, appendOverlay, archivePattern, clearActive, readSegment as readTextOrUndefined, writeArchive } from "./botgroup-message-segments.js";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { SessionAttachment } from "../session.js";
import {
  ACTIVE_MESSAGES_FILE,
  BotGroupMessageFileReferences,
  MESSAGE_INDEX_FILE,
} from "./botgroup-message-file-references.js";
import {
  assertValidGroupId,
  BOTGROUP_DEFAULT_PAGE_LIMIT,
  BOTGROUP_MAX_GROUPS,
  BOTGROUP_MAX_MEMBERS,
  BOTGROUP_MAX_MESSAGE_BYTES,
  BOTGROUP_MAX_PAGE_LIMIT,
  BOTGROUP_MAX_PENDING_ASKS,
  BOTGROUP_MAX_SEGMENT_BYTES,
  BOTGROUP_MAX_SEGMENT_LINES,
  BOTGROUP_MAX_SUMMARY_BYTES,
  BOTGROUP_MEMBER_SESSION_HISTORY_MAX,
  BOTGROUP_REBUILD_DETAIL_MAX_CHARS,
  BOTGROUP_SESSION_REBUILD_REASONS,
  BotGroupValidationError,
  isBotGroupProgressMessage,
  mapWithConcurrency,
  normalizeMemberHandle,
  normalizeBotGroupCapabilities,
  normalizeBotGroupResourceScopes,
  normalizeBotGroupSpecialties,
  parseBotGroupCapabilityPolicyMode,
  parseBotGroupPolicyVersion,
  parseBotGroupRole,
  parseBotGroupWorktreeMode,
  parseGlobalSettings,
  parseOrchestrationConfig,
  slugifyGroupId,
  truncateUtf8,
  type BotGroupAskChangeItem,
  type BotGroupAskUserStatus,
  type BotGroupConfig,
  type BotGroupGlobalSettings,
  type BotGroupMemberBinding,
  type BotGroupMemberSessionBinding,
  type BotGroupMessage,
  type BotGroupMessageIndex,
  type BotGroupMessageUsage,
  type BotGroupPendingAskItem,
  type BotGroupSessionHistoryRecord,
  type BotGroupSessionRebuildReason,
  type CreateBotGroupInput,
  type UpdateBotGroupGlobalSettingsInput,
  type UpdateBotGroupInput,
} from "./botgroup-types.js";

const MEMBER_SESSIONS_FILE = "member-sessions.json";
const MEMBER_SESSION_HISTORY_FILE = "member-session-history.json";
const MANUAL_RESET_FILE = "manual-reset.json";
const GLOBAL_SETTINGS_FILE = "settings.json";
/** 冷启动待拍板对账最多扫描的段数（含活跃段），防止超长历史群一次性解压过多归档段。 */
const MAX_PENDING_ASK_RECONCILE_SEGMENTS = 32;

const REBUILD_REASON_SET = new Set<string>(BOTGROUP_SESSION_REBUILD_REASONS);

function parseRebuildReason(value: unknown): BotGroupSessionRebuildReason | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return REBUILD_REASON_SET.has(trimmed) ? (trimmed as BotGroupSessionRebuildReason) : undefined;
}

function clampRebuildDetail(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  const chars = [...cleaned];
  if (chars.length <= BOTGROUP_REBUILD_DETAIL_MAX_CHARS) return cleaned;
  return `${chars.slice(0, BOTGROUP_REBUILD_DETAIL_MAX_CHARS - 1).join("")}…`;
}

function mergeSessionUsage(
  prev: BotGroupMessageUsage | undefined,
  delta: BotGroupMessageUsage | undefined,
): BotGroupMessageUsage | undefined {
  if (!delta) return prev;
  if (!prev) return { ...delta };
  const inputTokens = (prev.inputTokens || 0) + (delta.inputTokens || 0);
  const outputTokens = (prev.outputTokens || 0) + (delta.outputTokens || 0);
  const cachedInputTokens = (prev.cachedInputTokens || 0) + (delta.cachedInputTokens || 0);
  const totalTokens = (prev.totalTokens || 0) + (delta.totalTokens || 0);
  const durationMs = (prev.durationMs || 0) + (delta.durationMs || 0);
  const tokensPerSecond = outputTokens > 0 && durationMs > 0
    ? Math.round((outputTokens / (durationMs / 1000)) * 10) / 10
    : delta.tokensPerSecond ?? prev.tokensPerSecond;
  return {
    inputTokens,
    outputTokens,
    ...(cachedInputTokens > 0 ? { cachedInputTokens } : {}),
    totalTokens,
    ...(durationMs > 0 ? { durationMs } : {}),
    ...(tokensPerSecond && tokensPerSecond > 0 ? { tokensPerSecond } : {}),
  };
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tmpPath, content, "utf8");
  await fs.rename(tmpPath, filePath);
}

async function readJsonFile<T>(filePath: string): Promise<T | undefined> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    throw error;
  }
}

function parseNdjsonMessages(raw: string): BotGroupMessage[] {
  const result: BotGroupMessage[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      result.push(JSON.parse(trimmed) as BotGroupMessage);
    } catch {
      // 跳过异常中断导致的残缺尾行，保证单条坏记录不影响整群历史可读性。
    }
  }
  return result;
}

const MAX_PREVIEW_CHARS = 120;

/** 提取群消息单行纯文本缩略摘要，供群列表直接展示最新动态。 */
export function summarizeGroupMessagePreview(
  content: string,
  attachments?: Array<{ originalName?: string }>,
): string {
  const cleaned = String(content ?? "")
    .replace(/```[\s\S]*?```/g, " [代码] ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^[#>\-*+\s]+/gm, "")
    .replace(/[*_~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned) {
    return cleaned.length > MAX_PREVIEW_CHARS
      ? `${cleaned.slice(0, MAX_PREVIEW_CHARS)}…`
      : cleaned;
  }
  if (attachments && attachments.length > 0) {
    const names = attachments
      .map((a) => a.originalName?.trim())
      .filter(Boolean)
      .slice(0, 2)
      .join("、");
    return names ? `[附件] ${names}` : `[附件 ×${attachments.length}]`;
  }
  return "";
}

/** 提炼待拍板 askUser 问题单行摘要（去换行、折叠空白并按字符边界截断）。 */
export function summarizePendingAskQuestion(
  rawQuestion: unknown,
  fallbackContent?: string,
): string {
  const questionText = typeof rawQuestion === "string" ? rawQuestion : "";
  const normalizedQuestion = questionText
    .replace(/```[\s\S]*?```/g, " [代码] ")
    .replace(/\s+/g, " ")
    .trim();
  const base = normalizedQuestion || summarizeGroupMessagePreview(fallbackContent ?? "");
  if (!base) return "";
  const chars = [...base];
  if (chars.length <= MAX_PREVIEW_CHARS) return base;
  return `${chars.slice(0, MAX_PREVIEW_CHARS).join("")}…`;
}

const MAX_ASK_RESOLVED_REPLY_CHARS = 200;

export function parseBotGroupAskUserStatus(raw: unknown): BotGroupAskUserStatus | undefined {
  if (raw === "pending" || raw === "resolved" || raw === "dismissed") {
    return raw;
  }
  return undefined;
}

function sanitizeAskOptions(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const line = item.replace(/\s+/g, " ").trim();
    if (!line) continue;
    cleaned.push(line);
    if (cleaned.length >= 6) break;
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

function summarizeAskResolvedReply(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const line = raw.replace(/\s+/g, " ").trim();
  if (!line) return undefined;
  const chars = [...line];
  if (chars.length <= MAX_ASK_RESOLVED_REPLY_CHARS) return line;
  return `${chars.slice(0, MAX_ASK_RESOLVED_REPLY_CHARS - 1).join("")}…`;
}

function toPendingAskItem(msg: BotGroupMessage): BotGroupPendingAskItem {
  const question = summarizePendingAskQuestion(msg.meta?.askUserQuestion, msg.content) || "等待管理员拍板";
  const options = sanitizeAskOptions(msg.meta?.askUserOptions);
  return {
    messageId: msg.id,
    seq: msg.seq,
    botId: msg.senderBotId ?? "",
    senderName: msg.senderName || "群成员",
    question,
    ...(options ? { options } : {}),
    createdAt: msg.createdAt,
  };
}

function normalizePendingAsksList(items: readonly BotGroupPendingAskItem[]): BotGroupPendingAskItem[] {
  const bySeq = new Map<number, BotGroupPendingAskItem>();
  for (const item of items) {
    if (!item || typeof item !== "object" || !Number.isFinite(item.seq)) continue;
    bySeq.set(item.seq, item);
  }
  const sorted = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  if (sorted.length <= BOTGROUP_MAX_PENDING_ASKS) return sorted;
  return sorted.slice(-BOTGROUP_MAX_PENDING_ASKS);
}

function syncIndexPendingAskFields(
  index: BotGroupMessageIndex,
  pendingAsks: readonly BotGroupPendingAskItem[],
): BotGroupPendingAskItem[] {
  const normalized = normalizePendingAsksList(pendingAsks);
  index.pendingAsks = normalized;
  index.pendingAsk = normalized.length > 0;
  if (normalized.length > 0) {
    index.pendingAskQuestion = normalized[normalized.length - 1]!.question || "等待管理员拍板";
  } else {
    delete index.pendingAskQuestion;
  }
  return normalized;
}

interface ExplicitAskResolution {
  resolvedBySeq: number;
  resolvedAt?: string;
  resolvedReply?: string;
}

function findExplicitAskResolutionFromSubsequent(
  askSeq: number,
  subsequentMessages: readonly BotGroupMessage[],
): ExplicitAskResolution | undefined {
  for (const msg of subsequentMessages) {
    if (msg.seq <= askSeq || msg.senderType !== "user") continue;
    const resolvedSeqs = Array.isArray(msg.meta?.resolvedAskSeqs) ? msg.meta.resolvedAskSeqs : undefined;
    if (resolvedSeqs && resolvedSeqs.includes(askSeq)) {
      return {
        resolvedBySeq: msg.seq,
        resolvedAt: msg.createdAt,
        resolvedReply: msg.content,
      };
    }
  }
  return undefined;
}

function resolveLegacyAskStatusFromSubsequent(
  askSeq: number,
  subsequentMessages: readonly BotGroupMessage[],
): { status: BotGroupAskUserStatus; resolvedBySeq?: number } {
  let firstSubsequentUserSeq: number | undefined;
  for (const msg of subsequentMessages) {
    if (msg.seq <= askSeq || msg.senderType !== "user") continue;
    if (firstSubsequentUserSeq === undefined) {
      firstSubsequentUserSeq = msg.seq;
    }
    const resolvedSeqs = Array.isArray(msg.meta?.resolvedAskSeqs) ? msg.meta.resolvedAskSeqs : undefined;
    if (resolvedSeqs && resolvedSeqs.includes(askSeq)) {
      return { status: "resolved", resolvedBySeq: msg.seq };
    }
  }
  if (firstSubsequentUserSeq !== undefined) {
    return { status: "resolved", resolvedBySeq: firstSubsequentUserSeq };
  }
  return { status: "pending" };
}

/**
 * 从近期消息列表提取未决 askUser 列表（严格遵循历史老卡防复活与显式核销对账规则）：
 * - 显式携带 askUserStatus 时，普通用户消息不会误清 pending；但若后续已有管理员消息显式携带 resolvedAskSeqs 核销该卡片，视为已解决；
 * - 未携带 askUserStatus 的历史老卡若被 resolvedAskSeqs 命中或 seq < lastUserMessageSeq，视为已解决，绝不复活。
 */
export function resolvePendingAsksFromTail(
  messages: readonly BotGroupMessage[],
): BotGroupPendingAskItem[] {
  let lastUserMessageSeq = 0;
  const resolvedAskMaxUserSeq = new Map<number, number>();
  for (const msg of messages) {
    if (msg.senderType !== "user") continue;
    if (msg.seq > lastUserMessageSeq) {
      lastUserMessageSeq = msg.seq;
    }
    if (Array.isArray(msg.meta?.resolvedAskSeqs)) {
      for (const seqVal of msg.meta.resolvedAskSeqs) {
        if (typeof seqVal === "number" && Number.isFinite(seqVal)) {
          const prev = resolvedAskMaxUserSeq.get(seqVal);
          if (prev === undefined || msg.seq > prev) {
            resolvedAskMaxUserSeq.set(seqVal, msg.seq);
          }
        }
      }
    }
  }

  const pending: BotGroupPendingAskItem[] = [];
  for (const msg of messages) {
    if (msg.senderType !== "bot" || msg.meta?.askUser !== true || msg.meta?.interrupted === true) {
      continue;
    }
    const explicitStatus = parseBotGroupAskUserStatus(msg.meta.askUserStatus);
    const explicitResolvedBySeq = resolvedAskMaxUserSeq.get(msg.seq);
    if (explicitStatus !== undefined) {
      if (explicitStatus === "pending" && !(explicitResolvedBySeq !== undefined && explicitResolvedBySeq > msg.seq)) {
        pending.push(toPendingAskItem(msg));
      }
      continue;
    }
    // 历史老卡兜底：已被 resolvedAskSeqs 核销或早于最后一条用户消息，均视为已解决
    if (explicitResolvedBySeq !== undefined && explicitResolvedBySeq > msg.seq) continue;
    if (lastUserMessageSeq > 0 && msg.seq < lastUserMessageSeq) continue;
    pending.push(toPendingAskItem(msg));
  }
  return normalizePendingAsksList(pending);
}

/** 从近期消息末尾向前回溯，判定当前是否存在尚未被管理员回复的待拍板 askUser 问询。 */
export function resolvePendingAskFromMessages(
  messages: readonly BotGroupMessage[],
): { pendingAsk: boolean; pendingAskQuestion?: string; pendingAsks: BotGroupPendingAskItem[] } {
  const pendingAsks = resolvePendingAsksFromTail(messages);
  const last = pendingAsks.at(-1);
  if (last) {
    return {
      pendingAsk: true,
      pendingAskQuestion: last.question,
      pendingAsks,
    };
  }
  return { pendingAsk: false, pendingAsks: [] };
}

function defaultMessageIndex(nowIso: string): BotGroupMessageIndex {
  return {
    latestSeq: 0,
    totalCount: 0,
    rollingSummary: "",
    segments: [],
    pendingAsk: false,
    pendingAsks: [],
    updatedAt: nowIso,
  };
}

/**
 * 严格校验已落盘成员权限扩展字段：
 * 非法能力键、非数组 capabilities/resourceScopes 或非法 policyVersion 必须抛校验错拒绝生效，禁止静默降级或丢权。
 */
function normalizeStoredMember(raw: BotGroupMemberBinding): BotGroupMemberBinding {
  const specialties = normalizeBotGroupSpecialties(raw.specialties, true);
  const capabilities = normalizeBotGroupCapabilities(raw.capabilities, true);
  const resourceScopes = normalizeBotGroupResourceScopes(raw.resourceScopes, true);
  const policyVersion = parseBotGroupPolicyVersion(raw.policyVersion, true);
  return {
    botId: raw.botId,
    role: raw.role,
    handle: raw.handle,
    focus: raw.focus,
    ...(specialties ? { specialties } : {}),
    ...(capabilities !== undefined ? { capabilities } : {}),
    ...(resourceScopes !== undefined ? { resourceScopes } : {}),
    ...(policyVersion !== undefined ? { policyVersion } : {}),
  };
}

/** 兼容读取历史上曾落盘旧字段（如 deployProfile / 旧编排字段）的 group.json；策略字段非法时直接拒绝生效。 */
function normalizeStoredGroupConfig(raw: BotGroupConfig | undefined): BotGroupConfig | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const capabilityPolicyMode =
    raw.capabilityPolicyMode !== undefined
      ? parseBotGroupCapabilityPolicyMode(raw.capabilityPolicyMode)
      : undefined;
  return {
    id: raw.id,
    name: raw.name,
    description: raw.description ?? "",
    ...(raw.workspacePath
      ? {
          workspacePath: raw.workspacePath,
          ...(raw.worktreeMode !== undefined
            ? { worktreeMode: parseBotGroupWorktreeMode(raw.worktreeMode, "isolated") }
            : {}),
        }
      : {}),
    enabled: raw.enabled !== false,
    ...(typeof raw.sourceBlueprintId === "string" && raw.sourceBlueprintId.trim()
      ? { sourceBlueprintId: raw.sourceBlueprintId.trim().slice(0, 64) }
      : {}),
    ...(typeof raw.managedDataRoot === "string" && raw.managedDataRoot.trim() && path.isAbsolute(raw.managedDataRoot.trim())
      ? { managedDataRoot: path.resolve(raw.managedDataRoot.trim()) }
      : {}),
    ...(capabilityPolicyMode !== undefined ? { capabilityPolicyMode } : {}),
    members: Array.isArray(raw.members) ? raw.members.map(normalizeStoredMember) : [],
    orchestration: parseOrchestrationConfig(raw.orchestration),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function normalizeMembers(
  rawMembers: CreateBotGroupInput["members"],
  existingMembers?: readonly BotGroupMemberBinding[],
): BotGroupMemberBinding[] {
  if (!Array.isArray(rawMembers) || rawMembers.length === 0) {
    throw new BotGroupValidationError("研发群至少需要包含 1 名成员", "botgroup_members_required", 400);
  }
  if (rawMembers.length > BOTGROUP_MAX_MEMBERS) {
    throw new BotGroupValidationError(
      `单个研发群最多允许 ${BOTGROUP_MAX_MEMBERS} 名成员`,
      "botgroup_too_many_members",
      400,
    );
  }
  const existingByBotId = new Map<string, BotGroupMemberBinding>(
    (existingMembers ?? []).map((member) => [member.botId.toLowerCase(), member]),
  );
  const seenBotIds = new Set<string>();
  const usedHandles = new Set<string>();
  const members: BotGroupMemberBinding[] = [];
  let leadCount = 0;

  for (const item of rawMembers) {
    const botId = String(item?.botId ?? "").trim().toLowerCase();
    if (!botId) {
      throw new BotGroupValidationError("成员 botId 不能为空", "botgroup_invalid_member", 400);
    }
    if (seenBotIds.has(botId)) {
      throw new BotGroupValidationError(`成员 ${botId} 重复加入同一个群`, "botgroup_duplicate_member", 400);
    }
    seenBotIds.add(botId);

    const role = parseBotGroupRole(item.role);
    if (role === "lead") leadCount += 1;

    let handle = normalizeMemberHandle(item.handle, botId);
    const lowerHandle = handle.toLowerCase();
    if (usedHandles.has(lowerHandle)) {
      handle = `${handle}-${members.length + 1}`;
    }
    usedHandles.add(handle.toLowerCase());

    // 旧客户端全量更新成员列表时可能未携带新权限扩展字段，必须保留该成员既有显式授权，防止只读 dev 恢复写权限。
    const prev = existingByBotId.get(botId);
    const specialties = item.specialties !== undefined
      ? normalizeBotGroupSpecialties(item.specialties, true)
      : prev?.specialties;
    const capabilities = item.capabilities !== undefined
      ? normalizeBotGroupCapabilities(item.capabilities, true)
      : prev?.capabilities;
    const resourceScopes = item.resourceScopes !== undefined
      ? normalizeBotGroupResourceScopes(item.resourceScopes, true)
      : prev?.resourceScopes;
    const policyVersion = item.policyVersion !== undefined
      ? parseBotGroupPolicyVersion(item.policyVersion, true)
      : prev?.policyVersion;
    members.push({
      botId,
      role,
      handle,
      focus: String(item.focus ?? "").trim().slice(0, 300),
      ...(specialties ? { specialties } : {}),
      ...(capabilities !== undefined ? { capabilities } : {}),
      ...(resourceScopes !== undefined ? { resourceScopes } : {}),
      ...(policyVersion !== undefined ? { policyVersion } : {}),
    });
  }

  if (leadCount !== 1) {
    throw new BotGroupValidationError(
      "每个研发群必须且只能指定 1 名 Lead 成员",
      "botgroup_lead_required",
      400,
    );
  }
  return members;
}

export interface AppendGroupMessageInput {
  /** 消息追加后即不可重放，即使后面的分段轮转失败也需保留关联键。 */
  onAppended?: (seq: number) => void;
  senderType: "user" | "bot" | "system";
  senderBotId?: string;
  senderName: string;
  senderRole?: BotGroupMessage["senderRole"];
  senderModel?: string;
  senderReasoningEffort?: string;
  senderAvatar?: BotGroupMessage["senderAvatar"];
  kind: BotGroupMessage["kind"];
  mentions?: string[];
  content: string;
  attachments?: SessionAttachment[];
  meta?: Record<string, unknown>;
}

export interface QueryGroupMessagesOptions {
  beforeSeq?: number;
  afterSeq?: number;
  aroundSeq?: number;
  limit?: number;
}

export interface QueryGroupMessagesResult {
  messages: BotGroupMessage[];
  latestSeq: number;
  hasMore: boolean;
  targetFound?: boolean;
}

/**
 * 研发群本地原子存储：
 * - 群配置与成员会话绑定以独立文件落盘；
 * - 消息采用 NDJSON 追加 + 阈值自动分段归档 + index 锚点，避免长群聊拖慢启动与分页查询。
 */
const MAX_BACKFILLED_INDEX_CACHE = 256;

interface BackfilledIndexCacheEntry {
  latestSeq: number;
  preview?: string;
  senderName?: string;
  at?: string;
  pendingAsk: boolean;
  pendingAskQuestion?: string;
  pendingAsks: BotGroupPendingAskItem[];
}

export interface InspectAskMessageResult {
  found: boolean;
  ask?: BotGroupMessage;
  status?: BotGroupAskUserStatus;
  resolvedBySeq?: number;
}

export type SettlePendingAskInput =
  | { status: "resolved"; resolvedBySeq: number; resolvedReply?: string; resolvedAt?: string }
  | { status: "dismissed"; reason?: string; resolvedAt?: string };

export interface SettlePendingAskResult {
  found: boolean;
  settled: boolean;
  alreadySettled: boolean;
  currentStatus?: BotGroupAskUserStatus;
  resolvedBySeq?: number;
  ask?: BotGroupMessage;
  pendingAsks: BotGroupPendingAskItem[];
}

export interface ClearPendingAsksResult {
  changes: BotGroupAskChangeItem[];
  pendingAsks: BotGroupPendingAskItem[];
}

export class BotGroupStore {
  readonly rootDir: string;
  readonly worktreesDir: string;
  private readonly messageFileReferences = new BotGroupMessageFileReferences();
  private readonly appendQueues = new Map<string, Promise<unknown>>();
  /** 仅缓存历史旧索引回填的最新动态与待拍板摘要，避免每次列表查询重复读活跃分段。 */
  private readonly backfilledIndexByGroup = new Map<string, BackfilledIndexCacheEntry>();
  private readonly dirtyIndexes = new Map<string, { index: BotGroupMessageIndex; timer: NodeJS.Timeout }>();
  private readonly checked = new Set<string>();
  private readonly maxSegmentLines: number;
  private readonly maxSegmentBytes: number;
  private readonly getKnownWorkspaceRoots?: () => string[];
  private readonly getManagedWorkspaceRoot?: () => string | undefined;
  /** O(1) 缓存每个群创建时快照固化的托管根目录，保证运行时与历史换盘路由零延迟且不失联。 */
  private readonly managedDataRootByGroupId = new Map<string, string>();

  constructor(
    dataDir: string,
    options?: {
      maxSegmentLines?: number;
      maxSegmentBytes?: number;
      getKnownWorkspaceRoots?: () => string[];
      getManagedWorkspaceRoot?: () => string | undefined;
    },
  ) {
    this.rootDir = path.join(dataDir, "botgroups");
    this.worktreesDir = path.join(this.rootDir, "_worktrees");
    this.maxSegmentLines = options?.maxSegmentLines ?? BOTGROUP_MAX_SEGMENT_LINES;
    this.maxSegmentBytes = options?.maxSegmentBytes ?? BOTGROUP_MAX_SEGMENT_BYTES;
    this.getManagedWorkspaceRoot = options?.getManagedWorkspaceRoot;
    this.getKnownWorkspaceRoots = options?.getKnownWorkspaceRoots;
  }

  private rememberGroupManagedRoot(config: BotGroupConfig | undefined): void {
    if (!config) return;
    if (config.managedDataRoot) {
      this.managedDataRootByGroupId.set(config.id, config.managedDataRoot);
    } else {
      this.managedDataRootByGroupId.delete(config.id);
    }
  }

  /** O(1) 读取已缓存的群级托管根目录（未配置返回 undefined）。 */
  getGroupManagedDataRoot(groupId: string): string | undefined {
    return this.managedDataRootByGroupId.get(assertValidGroupId(groupId));
  }

  async ensureRoot(): Promise<void> {
    await fs.mkdir(this.rootDir, { recursive: true });
  }

  groupDir(groupId: string): string {
    return path.join(this.rootDir, assertValidGroupId(groupId));
  }

  private groupStorageDir(groupId: string): string {
    const id = assertValidGroupId(groupId);
    const managedRoot = this.managedDataRootByGroupId.get(id);
    return managedRoot ? path.join(managedRoot, "botgroups", id) : path.join(this.rootDir, id);
  }

  attachmentsDir(groupId: string): string {
    return path.join(this.groupStorageDir(groupId), "attachments");
  }

  /** 无绑定代码仓库的咨询/分析型群使用的独立交付与工作目录。 */
  workspaceDir(groupId: string): string {
    return path.join(this.groupStorageDir(groupId), "workspace");
  }

  /** 按群解析 Git 隔离 worktrees 根目录（老群或未自定义时回退默认 <dataDir>/botgroups/_worktrees）。 */
  worktreesDirForGroup(groupId: string): string {
    const id = assertValidGroupId(groupId);
    const managedRoot = this.managedDataRootByGroupId.get(id);
    return managedRoot ? path.join(managedRoot, "botgroups", "_worktrees") : this.worktreesDir;
  }

  /** 只采信配置中心登记的托管根，不从消息、普通白名单或群文件名推导授权。 */
  managedReadableRoots(): string[] {
    const current = this.getManagedWorkspaceRoot?.();
    return this.getKnownWorkspaceRoots?.() ?? (current ? [current] : []);
  }

  hasMessageFileReference(
    input: Omit<Parameters<BotGroupMessageFileReferences["hasReference"]>[0], "storeRoot">,
  ): Promise<boolean> {
    return this.messageFileReferences.hasReference({
      ...input,
      groupId: assertValidGroupId(input.groupId),
      storeRoot: this.rootDir,
    });
  }

  async ensureGroupWorkspace(groupId: string): Promise<string> {
    const id = assertValidGroupId(groupId);
    if (!this.managedDataRootByGroupId.has(id)) {
      await this.getGroup(id);
    }
    const dir = this.workspaceDir(id);
    await fs.mkdir(dir, { recursive: true });
    return dir;
  }

  private async enqueueGroupWrite<T>(groupId: string, task: () => Promise<T>): Promise<T> {
    const prev = this.appendQueues.get(groupId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(task);
    this.appendQueues.set(groupId, next);
    try {
      return await next;
    } finally {
      if (this.appendQueues.get(groupId) === next) {
        this.appendQueues.delete(groupId);
      }
    }
  }

  async listGroups(): Promise<BotGroupConfig[]> {
    await this.ensureRoot();
    const entries = await fs.readdir(this.rootDir, { withFileTypes: true }).catch(() => []);
    const groupDirs = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"));
    const loaded = await mapWithConcurrency(groupDirs, 16, async (entry) => {
      try {
        return normalizeStoredGroupConfig(
          await readJsonFile<BotGroupConfig>(path.join(this.rootDir, entry.name, "group.json")),
        );
      } catch (error) {
        if (error instanceof BotGroupValidationError) {
          // 策略配置非法时拒绝生效且不降级为 shadow，记录错误并跳过损坏群以免拖垮其他群。
          console.error("[botgroup-store-invalid-policy]", JSON.stringify({
            groupDir: entry.name,
            code: error.code,
            message: error.message,
          }));
          return undefined;
        }
        throw error;
      }
    });
    const groups = loaded.filter((cfg): cfg is BotGroupConfig => Boolean(cfg));
    for (const cfg of groups) {
      this.rememberGroupManagedRoot(cfg);
    }
    groups.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return groups;
  }

  async getGroup(groupId: string): Promise<BotGroupConfig | undefined> {
    const normalized = assertValidGroupId(groupId);
    const loaded = normalizeStoredGroupConfig(
      await readJsonFile<BotGroupConfig>(path.join(this.groupDir(normalized), "group.json")),
    );
    this.rememberGroupManagedRoot(loaded);
    return loaded;
  }

  async createGroup(input: CreateBotGroupInput, nowIso = new Date().toISOString()): Promise<BotGroupConfig> {
    await this.ensureRoot();
    const existing = await this.listGroups();
    if (existing.length >= BOTGROUP_MAX_GROUPS) {
      throw new BotGroupValidationError(
        `研发群数量已达上限（${BOTGROUP_MAX_GROUPS} 个）`,
        "botgroup_limit_reached",
        409,
      );
    }

    const name = String(input.name ?? "").trim();
    if (!name || name.length > 80) {
      throw new BotGroupValidationError("研发群名称必填且不能超过 80 字符", "botgroup_invalid_name", 400);
    }

    const baseId = input.id ? assertValidGroupId(input.id) : slugifyGroupId(name);
    let groupId = baseId;
    if (await this.getGroup(groupId)) {
      if (input.id) {
        throw new BotGroupValidationError(`研发群 ${groupId} 已存在`, "botgroup_already_exists", 409);
      }
      groupId = `${baseId}-${randomBytes(2).toString("hex")}`;
    }

    const resolvedWorkspace = input.workspacePath?.trim()
      ? path.resolve(input.workspacePath.trim())
      : undefined;
    const sourceBlueprintId =
      typeof input.sourceBlueprintId === "string" && input.sourceBlueprintId.trim()
        ? input.sourceBlueprintId.trim().slice(0, 64)
        : undefined;
    const rawManagedRoot = this.getManagedWorkspaceRoot?.()?.trim();
    const managedDataRoot = rawManagedRoot ? path.resolve(rawManagedRoot) : undefined;
    const config: BotGroupConfig = {
      id: groupId,
      name,
      description: String(input.description ?? "").trim().slice(0, 500),
      ...(resolvedWorkspace
        ? {
            workspacePath: resolvedWorkspace,
            worktreeMode: parseBotGroupWorktreeMode(input.worktreeMode, "isolated"),
          }
        : {}),
      enabled: input.enabled !== false,
      ...(sourceBlueprintId ? { sourceBlueprintId } : {}),
      ...(managedDataRoot ? { managedDataRoot } : {}),
      ...(input.capabilityPolicyMode !== undefined
        ? { capabilityPolicyMode: parseBotGroupCapabilityPolicyMode(input.capabilityPolicyMode) }
        : {}),
      members: normalizeMembers(input.members),
      orchestration: parseOrchestrationConfig(input.orchestration),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const dir = this.groupDir(groupId);
    await fs.mkdir(dir, { recursive: true });
    await atomicWriteFile(path.join(dir, "group.json"), JSON.stringify(config, null, 2));
    await atomicWriteFile(
      path.join(dir, MESSAGE_INDEX_FILE),
      JSON.stringify(defaultMessageIndex(nowIso)),
    );
    this.rememberGroupManagedRoot(config);
    return config;
  }

  async updateGroup(
    groupId: string,
    input: UpdateBotGroupInput,
    nowIso = new Date().toISOString(),
  ): Promise<BotGroupConfig> {
    const existing = await this.getGroup(groupId);
    if (!existing) {
      throw new BotGroupValidationError(`研发群 ${groupId} 不存在`, "botgroup_not_found", 404);
    }

    const nextName = input.name !== undefined ? String(input.name).trim() : existing.name;
    if (!nextName || nextName.length > 80) {
      throw new BotGroupValidationError("研发群名称必填且不能超过 80 字符", "botgroup_invalid_name", 400);
    }

    let workspacePath = existing.workspacePath;
    if (input.workspacePath === null) {
      workspacePath = undefined;
    } else if (typeof input.workspacePath === "string") {
      workspacePath = input.workspacePath.trim() ? path.resolve(input.workspacePath.trim()) : undefined;
    }

    const nextWorktreeMode = workspacePath
      ? parseBotGroupWorktreeMode(
          input.worktreeMode,
          existing.worktreeMode ?? "isolated",
        )
      : undefined;

    const updated: BotGroupConfig = {
      ...existing,
      name: nextName,
      description: input.description !== undefined
        ? String(input.description).trim().slice(0, 500)
        : existing.description,
      ...(workspacePath ? { workspacePath, worktreeMode: nextWorktreeMode } : { workspacePath: undefined, worktreeMode: undefined }),
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : existing.enabled,
      ...(input.capabilityPolicyMode !== undefined
        ? { capabilityPolicyMode: parseBotGroupCapabilityPolicyMode(input.capabilityPolicyMode) }
        : existing.capabilityPolicyMode !== undefined
          ? { capabilityPolicyMode: existing.capabilityPolicyMode }
          : {}),
      members: input.members !== undefined
        ? normalizeMembers(input.members, existing.members)
        : existing.members,
      orchestration: input.orchestration !== undefined
        ? parseOrchestrationConfig(input.orchestration, existing.orchestration)
        : existing.orchestration,
      updatedAt: nowIso,
    };
    if (!updated.workspacePath) {
      delete updated.workspacePath;
      delete updated.worktreeMode;
    }

    await atomicWriteFile(path.join(this.groupDir(existing.id), "group.json"), JSON.stringify(updated, null, 2));
    this.rememberGroupManagedRoot(updated);
    return updated;
  }

  async deleteGroup(groupId: string): Promise<boolean> {
    const existing = await this.getGroup(groupId);
    if (!existing) return false;
    await this.flushIndex(existing.id);
    this.checked.delete(existing.id);
    await fs.rm(this.groupDir(existing.id), { recursive: true, force: true });
    if (existing.managedDataRoot) {
      await fs.rm(path.join(existing.managedDataRoot, "botgroups", existing.id), {
        recursive: true,
        force: true,
      }).catch(() => undefined);
    }
    this.managedDataRootByGroupId.delete(existing.id);
    return true;
  }

  private setBackfilledIndexCache(groupId: string, entry: BackfilledIndexCacheEntry): void {
    this.backfilledIndexByGroup.delete(groupId);
    this.backfilledIndexByGroup.set(groupId, entry);
    if (this.backfilledIndexByGroup.size > MAX_BACKFILLED_INDEX_CACHE) {
      const oldestKey = this.backfilledIndexByGroup.keys().next().value;
      if (oldestKey) this.backfilledIndexByGroup.delete(oldestKey);
    }
  }

  private async persistIndex(dir: string, index: BotGroupMessageIndex) {
    const id = path.basename(dir);
    const dirty = this.dirtyIndexes.get(id);
    if (dirty) clearTimeout(dirty.timer);
    try {
      await replaceSegmentFile(path.join(dir, MESSAGE_INDEX_FILE), JSON.stringify(index));
      this.dirtyIndexes.delete(id);
    } catch (error) {
      this.dirtyIndexes.delete(id);
      this.checked.delete(id);
      throw error;
    }
  }

  private deferIndex(id: string, index: BotGroupMessageIndex) {
    const dirty = this.dirtyIndexes.get(id);
    if (dirty) { dirty.index = index; return; }
    const timer = setTimeout(() => {
      void this.flushIndex(id).catch(error => console.error("[botgroup] 索引落盘失败", error.code));
    }, 500);
    timer.unref();
    this.dirtyIndexes.set(id, { timer, index });
  }

  private flushIndex(id: string) {
    return this.enqueueGroupWrite(id, async () => {
      const dirty = this.dirtyIndexes.get(id);
      if (!dirty) return;
      const dir = this.groupDir(id);
      // 群目录已被回收时丢弃过期快照，不能让定时器重新创建群目录。
      try {
        await fs.access(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        clearTimeout(dirty.timer);
        this.dirtyIndexes.delete(id);
        this.checked.delete(id);
        return;
      }
      await this.persistIndex(dir, dirty.index);
    });
  }

  async flush() {
    await Promise.all([...this.appendQueues.values()]);
    await Promise.all([...this.dirtyIndexes.keys()].map(id => this.flushIndex(id)));
  }

  // 非正常退出可能只写入了正文。首次打开时只重放热段遗漏的尾部，避免序号复用。
  private async recoverTail(dir: string, index: BotGroupMessageIndex) {
    const file = path.join(dir, ACTIVE_MESSAGES_FILE);
    const raw = await readTextOrUndefined(file);
    if (!raw) return;
    const entries = parseNdjsonMessages(raw);
    const archived = index.segments.at(-1)?.maxSeq ?? 0;
    if (entries.length && entries.at(-1)!.seq <= archived) {
      const saved = await readTextOrUndefined(path.join(dir, index.segments.at(-1)!.fileName));
      if (!saved || saved !== raw) throw new Error("切段恢复时正文与归档不一致，保留原件");
      await clearActive(file);
      return;
    }
    for (const msg of entries) {
      if (msg.seq <= index.latestSeq) continue;
      index.latestSeq = msg.seq;
      index.totalCount++;
      index.updatedAt = msg.createdAt;
      if (!isBotGroupProgressMessage(msg)) {
        const preview = summarizeGroupMessagePreview(msg.content, msg.attachments);
        if (preview) {
          index.lastMessagePreview = preview;
          index.lastMessageSenderName = msg.senderName;
          index.lastMessageAt = msg.createdAt;
        }
      }
      if (msg.meta?.askUserStatus === "pending") syncIndexPendingAskFields(index, [...index.pendingAsks ?? [], toPendingAskItem(msg)]);
    }
  }

  async getMessageIndex(groupId: string): Promise<BotGroupMessageIndex> {
    // 首次恢复与消息写入共用群锁，防止旧的恢复快照覆盖新序号。
    if (!this.checked.has(groupId)) return this.enqueueGroupWrite(groupId, () => this.readIndex(groupId));
    return this.readIndex(groupId);
  }

  private async readIndex(groupId: string): Promise<BotGroupMessageIndex> {
    const dir = this.groupDir(groupId);
    const dirty = this.dirtyIndexes.get(groupId);
    if (dirty) return structuredClone(dirty.index);
    const index = await readJsonFile<BotGroupMessageIndex>(path.join(dir, MESSAGE_INDEX_FILE));
    if (!index) return defaultMessageIndex(new Date().toISOString());
    if (index.segments.some(seg => !archivePattern.test(seg.fileName))) throw new Error("归档索引无效");
    if (!this.checked.has(groupId)) {
      const before = index.latestSeq;
      await this.recoverTail(dir, index);
      // 如果上次在写完卡片状态后、索引提交前退出，按所在段的覆盖日志核销旧索引。
      const settled = new Set<string>();
      const segments = new Set<string>();
      for (const ask of index.pendingAsks ?? []) {
        segments.add(index.segments.find(seg => seg.minSeq <= ask.seq && ask.seq <= seg.maxSeq)?.fileName ?? ACTIVE_MESSAGES_FILE);
      }
      for (const name of segments) {
        for (const [id, meta] of await readOverlay(path.join(dir, name))) {
          if (meta?.askUserStatus === "resolved" || meta?.askUserStatus === "dismissed") settled.add(id);
        }
      }
      if (settled.size) syncIndexPendingAskFields(index, (index.pendingAsks ?? []).filter(ask => !settled.has(ask.messageId)));
      // 若曾写入带 resolvedAskSeqs 的管理员回复但因台账异常/中断漏写 overlay，仅扫描最早未决卡片至活跃段完成一次性自愈。
      let reconciledByUserReply = false;
      const remainingAsks = index.pendingAsks ?? [];
      if (remainingAsks.length > 0) {
        const minPendingSeq = Math.min(...remainingAsks.map((ask) => ask.seq));
        const pendingSeqSet = new Set(remainingAsks.map((ask) => ask.seq));
        const candidateArchiveFiles: string[] = [];
        for (const seg of index.segments) {
          if (seg.maxSeq >= minPendingSeq) candidateArchiveFiles.push(seg.fileName);
        }
        // 限制冷启对账最多扫描含活跃段在内的最近 32 段，防止超长历史群冷启一次性解压过多归档段。
        const maxArchiveFiles = Math.max(0, MAX_PENDING_ASK_RECONCILE_SEGMENTS - 1);
        const scanFiles = [
          ...candidateArchiveFiles.slice(-maxArchiveFiles),
          ACTIVE_MESSAGES_FILE,
        ];

        const askEntriesBySeq = new Map<number, { fileName: string; msg: BotGroupMessage }>();
        const alreadySettledSeqs = new Set<number>();
        const resolutionsByAskSeq = new Map<number, ExplicitAskResolution>();

        for (const fileName of scanFiles) {
          const raw = await readTextOrUndefined(path.join(dir, fileName));
          if (!raw) continue;
          const entries = parseNdjsonMessages(raw);
          for (const msg of entries) {
            if (msg.seq < minPendingSeq) continue;
            if (pendingSeqSet.has(msg.seq) && msg.senderType === "bot" && msg.meta?.askUser === true) {
              const status = parseBotGroupAskUserStatus(msg.meta?.askUserStatus);
              if (status === "resolved" || status === "dismissed") {
                alreadySettledSeqs.add(msg.seq);
              } else {
                askEntriesBySeq.set(msg.seq, { fileName, msg });
              }
            }
            if (msg.senderType === "user" && Array.isArray(msg.meta?.resolvedAskSeqs)) {
              for (const seqVal of msg.meta.resolvedAskSeqs) {
                if (
                  typeof seqVal === "number"
                  && Number.isFinite(seqVal)
                  && pendingSeqSet.has(seqVal)
                  && msg.seq > seqVal
                  && !resolutionsByAskSeq.has(seqVal)
                ) {
                  resolutionsByAskSeq.set(seqVal, {
                    resolvedBySeq: msg.seq,
                    resolvedAt: msg.createdAt,
                    resolvedReply: msg.content,
                  });
                }
              }
            }
          }
        }

        if (resolutionsByAskSeq.size > 0 || alreadySettledSeqs.size > 0) {
          const overlaysByFile = new Map<string, BotGroupMessage[]>();
          for (const [askSeq, resolution] of resolutionsByAskSeq) {
            if (alreadySettledSeqs.has(askSeq)) continue;
            const locatedAsk = askEntriesBySeq.get(askSeq);
            if (!locatedAsk) continue;
            const nextMeta: Record<string, unknown> = {
              ...(locatedAsk.msg.meta ?? {}),
              askUserStatus: "resolved" as BotGroupAskUserStatus,
              askResolvedBySeq: resolution.resolvedBySeq,
              askResolvedAt: resolution.resolvedAt || new Date().toISOString(),
            };
            const replySummary = summarizeAskResolvedReply(resolution.resolvedReply);
            if (replySummary) nextMeta.askResolvedReply = replySummary;
            delete nextMeta.askDismissReason;
            const bucket = overlaysByFile.get(locatedAsk.fileName) ?? [];
            bucket.push({ ...locatedAsk.msg, meta: nextMeta });
            overlaysByFile.set(locatedAsk.fileName, bucket);
          }
          for (const [fileName, changes] of overlaysByFile) {
            await appendOverlay(path.join(dir, fileName), changes);
          }
          syncIndexPendingAskFields(
            index,
            remainingAsks.filter((ask) => !resolutionsByAskSeq.has(ask.seq) && !alreadySettledSeqs.has(ask.seq)),
          );
          reconciledByUserReply = true;
        }
      }
      if (settled.size || reconciledByUserReply || index.latestSeq !== before) {
        this.backfilledIndexByGroup.delete(groupId);
        await this.persistIndex(dir, index);
      }
      if (this.checked.size < BOTGROUP_MAX_GROUPS) this.checked.add(groupId);
    }
    if (index.totalCount === 0) {
      return {
        ...index,
        pendingAsk: false,
        pendingAsks: [],
      };
    }

    const needsPreview = !index.lastMessagePreview;
    const needsPendingAsk = index.pendingAsk === undefined || !Array.isArray(index.pendingAsks);
    if (!needsPreview && !needsPendingAsk) {
      const normalized = normalizePendingAsksList(index.pendingAsks!);
      return {
        ...index,
        pendingAsk: normalized.length > 0,
        ...(normalized.length > 0 ? { pendingAskQuestion: normalized.at(-1)!.question } : {}),
        pendingAsks: normalized,
      };
    }

    const cached = this.backfilledIndexByGroup.get(groupId);
    if (cached && cached.latestSeq === index.latestSeq) {
      return {
        ...index,
        ...(needsPreview && cached.preview
          ? {
              lastMessagePreview: cached.preview,
              lastMessageSenderName: cached.senderName,
              lastMessageAt: cached.at,
            }
          : {}),
        ...(needsPendingAsk
          ? {
              pendingAsk: cached.pendingAsk,
              ...(cached.pendingAsk && cached.pendingAskQuestion
                ? { pendingAskQuestion: cached.pendingAskQuestion }
                : {}),
              pendingAsks: cached.pendingAsks,
            }
          : {}),
      };
    }

    const backfilled = await this.readBackfillFieldsFromTailFiles(dir, index);
    this.setBackfilledIndexCache(groupId, backfilled);
    return {
      ...index,
      ...(needsPreview && backfilled.preview
        ? {
            lastMessagePreview: backfilled.preview,
            lastMessageSenderName: backfilled.senderName,
            lastMessageAt: backfilled.at,
          }
        : {}),
      ...(needsPendingAsk
        ? {
            pendingAsk: backfilled.pendingAsk,
            ...(backfilled.pendingAsk && backfilled.pendingAskQuestion
              ? { pendingAskQuestion: backfilled.pendingAskQuestion }
              : {}),
            pendingAsks: backfilled.pendingAsks,
          }
        : {}),
    };
  }

  private async readBackfillFieldsFromTailFiles(
    dir: string,
    index: BotGroupMessageIndex,
  ): Promise<BackfilledIndexCacheEntry> {
    const activeRaw = await readTextOrUndefined(path.join(dir, ACTIVE_MESSAGES_FILE));
    const activeEntries = activeRaw ? parseNdjsonMessages(activeRaw) : [];

    let previewEntry: { preview: string; senderName: string; at: string } | undefined;
    for (let i = activeEntries.length - 1; i >= 0; i -= 1) {
      const msg = activeEntries[i]!;
      if (isBotGroupProgressMessage(msg)) continue;
      const preview = summarizeGroupMessagePreview(msg.content, msg.attachments);
      if (!preview) continue;
      previewEntry = {
        preview,
        senderName: msg.senderName,
        at: msg.createdAt,
      };
      break;
    }

    let lastSegEntries: BotGroupMessage[] = [];
    if (index.segments.length > 0) {
      const lastSeg = index.segments[index.segments.length - 1]!;
      const segRaw = await readTextOrUndefined(path.join(dir, lastSeg.fileName));
      if (segRaw) {
        lastSegEntries = parseNdjsonMessages(segRaw);
        if (!previewEntry) {
          for (let i = lastSegEntries.length - 1; i >= 0; i -= 1) {
            const msg = lastSegEntries[i]!;
            if (isBotGroupProgressMessage(msg)) continue;
            const preview = summarizeGroupMessagePreview(msg.content, msg.attachments);
            if (!preview) continue;
            previewEntry = {
              preview,
              senderName: msg.senderName,
              at: msg.createdAt,
            };
            break;
          }
        }
      }
    }

    const combinedTail = lastSegEntries.length > 0 ? [...lastSegEntries, ...activeEntries] : activeEntries;
    const pendingAsks = resolvePendingAsksFromTail(combinedTail);
    const lastPending = pendingAsks.at(-1);

    return {
      latestSeq: index.latestSeq,
      ...(previewEntry
        ? {
            preview: previewEntry.preview,
            senderName: previewEntry.senderName,
            at: previewEntry.at,
          }
        : {}),
      pendingAsk: pendingAsks.length > 0,
      ...(lastPending ? { pendingAskQuestion: lastPending.question } : {}),
      pendingAsks,
    };
  }

  async updateRollingSummary(groupId: string, summary: string, nowIso = new Date().toISOString()): Promise<void> {
    await this.enqueueGroupWrite(groupId, async () => {
      const dir = this.groupDir(groupId);
      const index = await this.readIndex(groupId);
      index.rollingSummary = truncateUtf8(summary.trim(), BOTGROUP_MAX_SUMMARY_BYTES).text;
      index.updatedAt = nowIso;
      await this.persistIndex(dir, index);
    });
  }

  async appendMessage(
    groupId: string,
    input: AppendGroupMessageInput,
    nowIso = new Date().toISOString(),
  ): Promise<BotGroupMessage> {
    return this.enqueueGroupWrite(groupId, async () => {
      const dir = this.groupDir(groupId);
      const index = await this.readIndex(groupId);
      const nextSeq = index.latestSeq + 1;
      const truncated = truncateUtf8(input.content, BOTGROUP_MAX_MESSAGE_BYTES);

      if (truncated.truncated && input.senderType === "bot" && input.meta?.taskId && input.meta.waveKey) {
        truncated.text = compactBranch(input.content, BOTGROUP_MAX_MESSAGE_BYTES);
      }
      const isNewAskCard =
        input.senderType === "bot"
        && input.meta?.askUser === true
        && input.meta?.interrupted !== true;
      const normalizedMeta = isNewAskCard && parseBotGroupAskUserStatus(input.meta?.askUserStatus) === undefined
        ? { ...input.meta, askUserStatus: "pending" as BotGroupAskUserStatus }
        : input.meta;

      const message: BotGroupMessage = {
        seq: nextSeq,
        id: `gm-${randomUUID().slice(0, 12)}`,
        groupId,
        senderType: input.senderType,
        ...(input.senderBotId ? { senderBotId: input.senderBotId } : {}),
        senderName: input.senderName,
        ...(input.senderRole ? { senderRole: input.senderRole } : {}),
        ...(input.senderModel ? { senderModel: input.senderModel } : {}),
        ...(input.senderReasoningEffort ? { senderReasoningEffort: input.senderReasoningEffort } : {}),
        ...(input.senderAvatar ? { senderAvatar: input.senderAvatar } : {}),
        kind: input.kind,
        mentions: input.mentions ?? [],
        content: truncated.text,
        ...(input.attachments && input.attachments.length > 0 ? { attachments: input.attachments } : {}),
        ...(truncated.truncated ? { truncated: true } : {}),
        ...(normalizedMeta ? { meta: normalizedMeta } : {}),
        createdAt: nowIso,
      };

      const activePath = path.join(dir, ACTIVE_MESSAGES_FILE);
      await fs.mkdir(dir, { recursive: true });
      await fs.appendFile(activePath, `${JSON.stringify(message)}\n`, "utf8");

      input.onAppended?.(nextSeq);
      index.latestSeq = nextSeq;
      index.totalCount += 1;
      index.updatedAt = nowIso;
      const isInternalProgress = isBotGroupProgressMessage(message);
      if (!isInternalProgress) {
        const preview = summarizeGroupMessagePreview(message.content, message.attachments);
        if (preview) {
          index.lastMessagePreview = preview;
          index.lastMessageSenderName = message.senderName;
          index.lastMessageAt = nowIso;
        }
      }
      // 写入普通 user 消息时不再清空 pendingAsks（定向核销由 settlePendingAsk / clearPendingAsks 原子完成）。
      if (isNewAskCard && parseBotGroupAskUserStatus(message.meta?.askUserStatus) === "pending") {
        syncIndexPendingAskFields(index, [
          ...(index.pendingAsks ?? []),
          toPendingAskItem(message),
        ]);
      } else if (!Array.isArray(index.pendingAsks) || index.pendingAsk === undefined) {
        syncIndexPendingAskFields(index, index.pendingAsks ?? []);
      }
      this.backfilledIndexByGroup.delete(groupId);

      // 超过热分段阈值时将活跃文件旋转为归档段，保持日常查询 O(活跃段) 复杂度。
      this.deferIndex(groupId, index);
      try {
        await this.maybeRotateActiveSegment(dir, activePath, index);
      } catch (error) {
        this.checked.delete(groupId);
        throw error;
      }
      return message;
    });
  }

  /**
   * 原子合并更新指定群消息的 `meta` 顶层字段（按 groupId 串行锁写入，保留其余已有 `meta` 字段）。
   * 若群或消息不存在（或补丁为空），静默返回 `false`。
   */
  async patchMessageMeta(
    groupId: string,
    messageId: string,
    patch: Record<string, unknown>,
  ): Promise<boolean> {
    let validGroupId: string;
    try {
      validGroupId = assertValidGroupId(groupId);
    } catch {
      return false;
    }
    const targetMsgId = messageId.trim();
    if (!targetMsgId || !patch || typeof patch !== "object") return false;
    const patchKeys = Object.keys(patch);
    if (patchKeys.length === 0) return false;

    return this.enqueueGroupWrite(validGroupId, async () => {
      const group = await this.getGroup(validGroupId);
      if (!group) return false;

      const dir = this.groupDir(validGroupId);
      const index = await this.readIndex(validGroupId);
      const candidateFiles: string[] = [ACTIVE_MESSAGES_FILE];
      for (let i = index.segments.length - 1; i >= 0; i -= 1) {
        candidateFiles.push(index.segments[i]!.fileName);
      }

      for (const fileName of candidateFiles) {
        const filePath = path.join(dir, fileName);
        const raw = await readTextOrUndefined(filePath);
        if (!raw) continue;
        const entries = parseNdjsonMessages(raw);
        let targetIndex = -1;
        for (let i = entries.length - 1; i >= 0; i -= 1) {
          if (entries[i]!.id === targetMsgId) {
            targetIndex = i;
            break;
          }
        }
        if (targetIndex < 0) continue;

        const target = entries[targetIndex]!;
        const nextMeta: Record<string, unknown> = {
          ...(target.meta ?? {}),
        };
        for (const key of patchKeys) {
          const val = patch[key];
          if (val === undefined) {
            delete nextMeta[key];
          } else {
            nextMeta[key] = val;
          }
        }
        entries[targetIndex] = {
          ...target,
          meta: Object.keys(nextMeta).length > 0 ? nextMeta : undefined,
        };

        await appendOverlay(filePath, [entries[targetIndex]!]);
        if (
          patchKeys.some((k) =>
            k === "askUser"
            || k === "askUserQuestion"
            || k === "askUserOptions"
            || k === "askUserStatus"
            || k === "askResolvedBySeq"
            || k === "askResolvedReply"
            || k === "askResolvedAt"
            || k === "askDismissReason",
          )
        ) {
          const backfilled = await this.readBackfillFieldsFromTailFiles(dir, index);
          syncIndexPendingAskFields(index, backfilled.pendingAsks);
          this.backfilledIndexByGroup.delete(validGroupId);
          await this.persistIndex(dir, index);
        }
        return true;
      }

      return false;
    });
  }

  private async locateAskMessageWithSubsequent(
    dir: string,
    index: BotGroupMessageIndex,
    target: { seq?: number; messageId?: string },
  ): Promise<{
    found: boolean;
    fileName?: string;
    entries?: BotGroupMessage[];
    targetIndex?: number;
    ask?: BotGroupMessage;
    status?: BotGroupAskUserStatus;
    resolvedBySeq?: number;
    explicitResolution?: ExplicitAskResolution;
  }> {
    const hasSeq = typeof target.seq === "number" && Number.isInteger(target.seq) && target.seq > 0;
    const targetMsgId = target.messageId?.trim() || undefined;
    if (!hasSeq && !targetMsgId) return { found: false };

    const candidateFiles: Array<{ fileName: string; minSeq?: number; maxSeq?: number }> = [
      { fileName: ACTIVE_MESSAGES_FILE },
    ];
    for (let i = index.segments.length - 1; i >= 0; i -= 1) {
      const seg = index.segments[i]!;
      candidateFiles.push({ fileName: seg.fileName, minSeq: seg.minSeq, maxSeq: seg.maxSeq });
    }

    const newerFiles: string[] = [];
    for (const fileInfo of candidateFiles) {
      if (
        hasSeq
        && fileInfo.minSeq !== undefined
        && fileInfo.maxSeq !== undefined
        && (target.seq! < fileInfo.minSeq || target.seq! > fileInfo.maxSeq)
      ) {
        if (fileInfo.minSeq > target.seq!) newerFiles.unshift(fileInfo.fileName);
        continue;
      }

      const raw = await readTextOrUndefined(path.join(dir, fileInfo.fileName));
      if (!raw) continue;
      const entries = parseNdjsonMessages(raw);
      let targetIndex = -1;
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        const entry = entries[i]!;
        if (hasSeq && entry.seq !== target.seq) continue;
        if (targetMsgId && entry.id !== targetMsgId) continue;
        targetIndex = i;
        break;
      }
      if (targetIndex < 0) {
        newerFiles.unshift(fileInfo.fileName);
        continue;
      }

      const ask = entries[targetIndex]!;
      if (ask.senderType !== "bot" || ask.meta?.askUser !== true) {
        return { found: false };
      }

      const explicitStatus = parseBotGroupAskUserStatus(ask.meta?.askUserStatus);
      if (explicitStatus !== undefined) {
        if (explicitStatus !== "pending") {
          const resolvedBySeq = typeof ask.meta?.askResolvedBySeq === "number"
            && Number.isFinite(ask.meta.askResolvedBySeq)
            ? ask.meta.askResolvedBySeq
            : undefined;
          return {
            found: true,
            fileName: fileInfo.fileName,
            entries,
            targetIndex,
            ask,
            status: explicitStatus,
            ...(resolvedBySeq !== undefined ? { resolvedBySeq } : {}),
          };
        }
        // 卡片显式为 pending 时，核查后续是否存在显式携带 resolvedAskSeqs 的管理员回复（普通聊天不触发核销）。
        let explicitResolution = findExplicitAskResolutionFromSubsequent(ask.seq, entries.slice(targetIndex + 1));
        if (!explicitResolution) {
          for (const name of newerFiles) {
            const text = await readTextOrUndefined(path.join(dir, name));
            if (!text) continue;
            explicitResolution = findExplicitAskResolutionFromSubsequent(ask.seq, parseNdjsonMessages(text));
            if (explicitResolution) break;
          }
        }
        if (explicitResolution) {
          return {
            found: true,
            fileName: fileInfo.fileName,
            entries,
            targetIndex,
            ask,
            status: "resolved",
            resolvedBySeq: explicitResolution.resolvedBySeq,
            explicitResolution,
          };
        }
        return {
          found: true,
          fileName: fileInfo.fileName,
          entries,
          targetIndex,
          ask,
          status: "pending",
        };
      }

      // 仅没有显式状态的旧卡需要跨段追溯，定向核销新卡不解压无关归档。
      const subsequent = entries.slice(targetIndex + 1);
      for (const name of newerFiles) {
        const text = await readTextOrUndefined(path.join(dir, name));
        if (text) subsequent.push(...parseNdjsonMessages(text).filter(m => m.senderType === "user"));
      }
      const legacy = resolveLegacyAskStatusFromSubsequent(ask.seq, subsequent);
      return {
        found: true,
        fileName: fileInfo.fileName,
        entries,
        targetIndex,
        ask,
        status: legacy.status,
        ...(legacy.resolvedBySeq !== undefined ? { resolvedBySeq: legacy.resolvedBySeq } : {}),
      };
    }

    return { found: false };
  }

  /** 只读核查指定 ask_user 卡片是否存在及当前权威状态（含历史老卡防复活兜底）。 */
  async inspectAskMessage(
    groupId: string,
    target: { seq?: number; messageId?: string },
  ): Promise<InspectAskMessageResult> {
    const validGroupId = assertValidGroupId(groupId);
    const dir = this.groupDir(validGroupId);
    const index = await this.getMessageIndex(validGroupId);
    const located = await this.locateAskMessageWithSubsequent(dir, index, target);
    if (!located.found || !located.ask || !located.status) {
      return { found: false };
    }
    return {
      found: true,
      ask: located.ask,
      status: located.status,
      ...(located.resolvedBySeq !== undefined ? { resolvedBySeq: located.resolvedBySeq } : {}),
    };
  }

  /**
   * 原子核销或忽略单张 ask_user 卡片（在单群写锁临界区内完成消息 meta 与 index.pendingAsks 同步落盘）。
   * 若卡片已处于 resolved/dismissed，保持幂等不覆写，并自愈清理残留索引条目。
   */
  async settlePendingAsk(
    groupId: string,
    target: { seq?: number; messageId?: string },
    settlement: SettlePendingAskInput,
  ): Promise<SettlePendingAskResult> {
    const validGroupId = assertValidGroupId(groupId);
    return this.enqueueGroupWrite(validGroupId, async () => {
      const group = await this.getGroup(validGroupId);
      if (!group) {
        return { found: false, settled: false, alreadySettled: false, pendingAsks: [] };
      }

      const dir = this.groupDir(validGroupId);
      const index = await this.readIndex(validGroupId);
      const currentPendingAsks = normalizePendingAsksList(index.pendingAsks ?? []);
      const located = await this.locateAskMessageWithSubsequent(dir, index, target);
      if (!located.found || !located.ask || !located.status || !located.fileName || !located.entries || located.targetIndex === undefined) {
        return {
          found: false,
          settled: false,
          alreadySettled: false,
          pendingAsks: currentPendingAsks,
        };
      }

      // 若底层卡片持久化状态仍为 pending，且后续显式核销命中的正是本次 settlePendingAsk 调用自身
      // （例如 sendHumanMessage 先落盘带 resolvedAskSeqs 的 userMessage 再核销卡片），须走下方正常核销路径，
      // 保留调用方传入的 resolvedReply（如纯附件 routingContent）并返回 settled: true 以触发 SSE 与看板同步。
      const isSameReplySelfSettlement =
        located.status === "resolved"
        && parseBotGroupAskUserStatus(located.ask.meta?.askUserStatus) === "pending"
        && settlement.status === "resolved"
        && located.explicitResolution !== undefined
        && located.explicitResolution.resolvedBySeq === settlement.resolvedBySeq;

      if (located.status !== "pending" && !isSameReplySelfSettlement) {
        let nextPending = currentPendingAsks;
        let healedAsk = located.ask;
        if (
          located.status === "resolved"
          && parseBotGroupAskUserStatus(located.ask.meta?.askUserStatus) === "pending"
          && located.explicitResolution
        ) {
          // 底层卡片因历史异常仍停留在 pending 时，补写 resolved 覆盖日志与索引一起完成闭环自愈。
          const healedMeta: Record<string, unknown> = {
            ...(located.ask.meta ?? {}),
            askUserStatus: "resolved" as BotGroupAskUserStatus,
            askResolvedBySeq: located.explicitResolution.resolvedBySeq,
            askResolvedAt: located.explicitResolution.resolvedAt || new Date().toISOString(),
          };
          const replySummary = summarizeAskResolvedReply(located.explicitResolution.resolvedReply);
          if (replySummary) healedMeta.askResolvedReply = replySummary;
          delete healedMeta.askDismissReason;
          healedAsk = { ...located.ask, meta: healedMeta };
          await appendOverlay(path.join(dir, located.fileName), [healedAsk]);
        }
        if (currentPendingAsks.some((item) => item.seq === located.ask!.seq)) {
          nextPending = syncIndexPendingAskFields(
            index,
            currentPendingAsks.filter((item) => item.seq !== located.ask!.seq),
          );
          index.updatedAt = new Date().toISOString();
          this.backfilledIndexByGroup.delete(validGroupId);
          await this.persistIndex(dir, index);
        }
        return {
          found: true,
          settled: false,
          alreadySettled: true,
          currentStatus: located.status,
          ...(located.resolvedBySeq !== undefined ? { resolvedBySeq: located.resolvedBySeq } : {}),
          ask: healedAsk,
          pendingAsks: nextPending,
        };
      }

      const resolvedAt = settlement.resolvedAt || new Date().toISOString();
      const nextMeta: Record<string, unknown> = {
        ...(located.ask.meta ?? {}),
        askUserStatus: settlement.status,
        askResolvedAt: resolvedAt,
      };
      if (settlement.status === "resolved") {
        nextMeta.askResolvedBySeq = settlement.resolvedBySeq;
        const replySummary = summarizeAskResolvedReply(settlement.resolvedReply);
        if (replySummary) {
          nextMeta.askResolvedReply = replySummary;
        }
        delete nextMeta.askDismissReason;
      } else {
        nextMeta.askDismissReason = settlement.reason?.trim() || "user_dismissed";
      }

      const updatedMsg: BotGroupMessage = {
        ...located.ask,
        meta: nextMeta,
      };
      await appendOverlay(path.join(dir, located.fileName), [updatedMsg]);

      const nextPending = syncIndexPendingAskFields(
        index,
        currentPendingAsks.filter((item) => item.seq !== located.ask!.seq),
      );
      index.updatedAt = resolvedAt;
      this.backfilledIndexByGroup.delete(validGroupId);
      await this.persistIndex(dir, index);

      return {
        found: true,
        settled: true,
        alreadySettled: false,
        currentStatus: settlement.status,
        ...(settlement.status === "resolved" ? { resolvedBySeq: settlement.resolvedBySeq } : {}),
        ask: updatedMsg,
        pendingAsks: nextPending,
      };
    });
  }

  /**
   * 原子清空群内全部未决待拍板卡片（如强制打断 forced_interrupt 或上下文重置 context_reset）。
   */
  async clearPendingAsks(
    groupId: string,
    reason: string,
    nowIso = new Date().toISOString(),
  ): Promise<ClearPendingAsksResult> {
    const validGroupId = assertValidGroupId(groupId);
    const normalizedReason = reason.trim() || "context_reset";
    return this.enqueueGroupWrite(validGroupId, async () => {
      const group = await this.getGroup(validGroupId);
      if (!group) {
        return { changes: [], pendingAsks: [] };
      }

      const dir = this.groupDir(validGroupId);
      const index = await this.readIndex(validGroupId);
      const pendingItems = normalizePendingAsksList(index.pendingAsks ?? []);
      const changes: BotGroupAskChangeItem[] = [];

      if (pendingItems.length > 0) {
        const remainingSeqs = new Set(pendingItems.map((item) => item.seq));
        const candidateFiles: Array<{ fileName: string; minSeq?: number; maxSeq?: number }> = [
          { fileName: ACTIVE_MESSAGES_FILE },
        ];
        for (let i = index.segments.length - 1; i >= 0; i -= 1) {
          const seg = index.segments[i]!;
          candidateFiles.push({ fileName: seg.fileName, minSeq: seg.minSeq, maxSeq: seg.maxSeq });
        }

        for (const fileInfo of candidateFiles) {
          if (remainingSeqs.size === 0) break;
          if (
            fileInfo.minSeq !== undefined
            && fileInfo.maxSeq !== undefined
            && ![...remainingSeqs].some((seq) => seq >= fileInfo.minSeq! && seq <= fileInfo.maxSeq!)
          ) {
            continue;
          }
          const filePath = path.join(dir, fileInfo.fileName);
          const raw = await readTextOrUndefined(filePath);
          if (!raw) continue;
          const entries = parseNdjsonMessages(raw);
          const changedMessages: BotGroupMessage[] = [];
          for (let i = 0; i < entries.length; i += 1) {
            const msg = entries[i]!;
            if (!remainingSeqs.has(msg.seq)) continue;
            remainingSeqs.delete(msg.seq);
            const explicitStatus = parseBotGroupAskUserStatus(msg.meta?.askUserStatus);
            if (msg.senderType === "bot" && msg.meta?.askUser === true && (explicitStatus === undefined || explicitStatus === "pending")) {
              entries[i] = {
                ...msg,
                meta: {
                  ...(msg.meta ?? {}),
                  askUserStatus: "dismissed" as BotGroupAskUserStatus,
                  askResolvedAt: nowIso,
                  askDismissReason: normalizedReason,
                },
              };
              changes.push({
                messageId: msg.id,
                seq: msg.seq,
                askUserStatus: "dismissed",
                askResolvedAt: nowIso,
              });
              changedMessages.push(entries[i]!);
            }
          }
          if (changedMessages.length) await appendOverlay(filePath, changedMessages);
        }
      }

      changes.sort((a, b) => a.seq - b.seq);
      syncIndexPendingAskFields(index, []);
      index.updatedAt = nowIso;
      this.backfilledIndexByGroup.delete(validGroupId);
      await this.persistIndex(dir, index);

      return { changes, pendingAsks: [] };
    });
  }

  private async maybeRotateActiveSegment(
    dir: string,
    activePath: string,
    index: BotGroupMessageIndex,
  ): Promise<void> {
    const stat = await fs.stat(activePath).catch(() => undefined);
    if (!stat) return;

    const lastArchivedMax = index.segments.length > 0
      ? index.segments[index.segments.length - 1]!.maxSeq
      : 0;
    const activeApproxCount = index.latestSeq - lastArchivedMax;
    if (activeApproxCount < this.maxSegmentLines && stat.size < this.maxSegmentBytes) {
      return;
    }

    const raw = await readTextOrUndefined(activePath);
    if (!raw) return;
    const entries = parseNdjsonMessages(raw);
    if (entries.length === 0) return;

    const minSeq = entries[0]!.seq;
    const maxSeq = entries[entries.length - 1]!.seq;
    let archiveName = `messages-archive-${String(minSeq).padStart(7, "0")}-${String(maxSeq).padStart(7, "0")}.ndjson`;
    try {
      if ((await readPolicy(path.dirname(this.rootDir))).compressColdArchives) archiveName += ".gz";
    } catch (error) {
      console.warn("[botgroup] 无法读取压缩策略，按明文归档", (error as NodeJS.ErrnoException).code);
    }
    // 先原子发布压实后的新段，再提交清单，最后清除热段。崩溃后可按清单识别重复热段。
    await writeArchive(path.join(dir, archiveName), raw);
    index = { ...index, segments: [...index.segments] };
    index.segments.push({
      fileName: archiveName,
      minSeq,
      maxSeq,
      count: entries.length,
    });
    await this.persistIndex(dir, index);
    await clearActive(activePath);
  }

  /** 精确批读，无需分页上下文。按升序游标定位，每个命中段只展开一次。 */
  async getMessagesBySeqs(groupId: string, seqs: Iterable<number>): Promise<Map<number, BotGroupMessage>> {
    const dir = this.groupDir(groupId);
    const result = new Map<number, BotGroupMessage>();
    const sorted = [...new Set(seqs)].filter(seq => Number.isSafeInteger(seq) && seq > 0).sort((a, b) => a - b);
    if (!sorted.length) return result;
    const index = await this.getMessageIndex(groupId);
    const files = new Map<string, Set<number>>();
    let cursor = 0;
    for (const seq of sorted) {
      if (seq > index.latestSeq) break;
      while (cursor < index.segments.length && index.segments[cursor]!.maxSeq < seq) cursor++;
      const segment = index.segments[cursor];
      if (segment && seq < segment.minSeq) continue;
      const file = segment?.fileName ?? ACTIVE_MESSAGES_FILE;
      if (!files.has(file)) files.set(file, new Set());
      files.get(file)!.add(seq);
    }
    for (const [file, wanted] of files) {
      const raw = await readTextOrUndefined(path.join(dir, file));
      if (!raw) continue;
      for (const msg of parseNdjsonMessages(raw)) {
        if (wanted.delete(msg.seq)) result.set(msg.seq, msg);
        if (!wanted.size) break;
      }
    }
    return result;
  }

  async queryMessages(
    groupId: string,
    options: QueryGroupMessagesOptions = {},
  ): Promise<QueryGroupMessagesResult> {
    const dir = this.groupDir(groupId);
    const index = await this.getMessageIndex(groupId);
    const limit = Math.max(1, Math.min(BOTGROUP_MAX_PAGE_LIMIT, options.limit ?? BOTGROUP_DEFAULT_PAGE_LIMIT));

    if (options.aroundSeq !== undefined && Number.isFinite(options.aroundSeq)) {
      const aroundSeq = Math.floor(options.aroundSeq);
      if (aroundSeq <= 0 || index.latestSeq === 0 || aroundSeq > index.latestSeq) {
        return { messages: [], latestSeq: index.latestSeq, hasMore: false, targetFound: false };
      }

      const beforeCount = options.limit === undefined
        ? 20
        : Math.floor(limit / 2);
      const afterCount = options.limit === undefined
        ? 20
        : Math.max(0, limit - 1 - beforeCount);

      const lastArchivedMax = index.segments.length > 0
        ? index.segments[index.segments.length - 1]!.maxSeq
        : 0;
      const orderedFiles = [
        ...index.segments.map((seg) => ({
          fileName: seg.fileName,
          minSeq: seg.minSeq,
          maxSeq: seg.maxSeq,
        })),
        {
          fileName: ACTIVE_MESSAGES_FILE,
          minSeq: lastArchivedMax + 1,
          maxSeq: index.latestSeq,
        },
      ];

      let segIdx = orderedFiles.findIndex(
        (seg) => aroundSeq >= seg.minSeq && aroundSeq <= seg.maxSeq,
      );
      if (segIdx < 0) {
        for (let i = orderedFiles.length - 1; i >= 0; i -= 1) {
          if (orderedFiles[i]!.minSeq <= aroundSeq) {
            segIdx = i;
            break;
          }
        }
      }
      if (segIdx < 0) {
        return { messages: [], latestSeq: index.latestSeq, hasMore: false, targetFound: false };
      }

      const centerRaw = await readTextOrUndefined(path.join(dir, orderedFiles[segIdx]!.fileName));
      const centerEntries = centerRaw ? parseNdjsonMessages(centerRaw) : [];
      const targetIdx = centerEntries.findIndex((m) => m.seq === aroundSeq);
      if (targetIdx < 0) {
        return { messages: [], latestSeq: index.latestSeq, hasMore: false, targetFound: false };
      }

      let before = centerEntries.slice(Math.max(0, targetIdx - beforeCount), targetIdx);
      let hasMore = targetIdx - beforeCount > 0;
      // 单卡只需判断前方是否有消息，避免为 hasMore 解压邻段。
      if (!beforeCount && !hasMore) {
        hasMore = index.segments.some((seg, i) => i < segIdx && seg.count > 0);
      }
      for (let j = segIdx - 1; beforeCount > 0 && j >= 0; j -= 1) {
        const segRaw = await readTextOrUndefined(path.join(dir, orderedFiles[j]!.fileName));
        if (!segRaw) continue;
        const segEntries = parseNdjsonMessages(segRaw);
        if (segEntries.length === 0) continue;
        if (before.length >= beforeCount) {
          hasMore = true;
          break;
        }
        const need = beforeCount - before.length;
        if (segEntries.length > need) hasMore = true;
        before = [...segEntries.slice(-need), ...before];
      }

      const after = centerEntries.slice(targetIdx + 1, targetIdx + 1 + afterCount);
      for (let j = segIdx + 1; j < orderedFiles.length && after.length < afterCount; j += 1) {
        const segRaw = await readTextOrUndefined(path.join(dir, orderedFiles[j]!.fileName));
        if (!segRaw) continue;
        const segEntries = parseNdjsonMessages(segRaw);
        if (segEntries.length === 0) continue;
        const need = afterCount - after.length;
        after.push(...segEntries.slice(0, need));
      }

      return {
        messages: [...before, centerEntries[targetIdx]!, ...after],
        latestSeq: index.latestSeq,
        hasMore,
        targetFound: true,
      };
    }

    if (options.afterSeq !== undefined && Number.isFinite(options.afterSeq)) {
      const afterSeq = Math.max(0, Math.floor(options.afterSeq));
      if (afterSeq >= index.latestSeq) {
        return { messages: [], latestSeq: index.latestSeq, hasMore: false };
      }
      const collected: BotGroupMessage[] = [];
      for (const seg of index.segments) {
        if (seg.maxSeq <= afterSeq) continue;
        const raw = await readTextOrUndefined(path.join(dir, seg.fileName));
        if (!raw) continue;
        for (const msg of parseNdjsonMessages(raw)) {
          if (msg.seq <= afterSeq) continue;
          collected.push(msg);
          if (collected.length > limit) {
            return {
              messages: collected.slice(0, limit),
              latestSeq: index.latestSeq,
              hasMore: true,
            };
          }
        }
      }
      const activeRaw = await readTextOrUndefined(path.join(dir, ACTIVE_MESSAGES_FILE));
      if (activeRaw) {
        for (const msg of parseNdjsonMessages(activeRaw)) {
          if (msg.seq <= afterSeq) continue;
          collected.push(msg);
          if (collected.length > limit) {
            return {
              messages: collected.slice(0, limit),
              latestSeq: index.latestSeq,
              hasMore: true,
            };
          }
        }
      }
      return { messages: collected, latestSeq: index.latestSeq, hasMore: false };
    }

    // 默认或 beforeSeq 翻页：从最新分段往前扫，凑满 limit + 1 条即停，避免读取更早的历史段。
    const beforeSeq = options.beforeSeq !== undefined && Number.isFinite(options.beforeSeq)
      ? Math.max(0, Math.floor(options.beforeSeq))
      : Number.POSITIVE_INFINITY;

    const filesDesc: string[] = [ACTIVE_MESSAGES_FILE];
    for (let i = index.segments.length - 1; i >= 0; i -= 1) {
      const seg = index.segments[i]!;
      if (seg.minSeq >= beforeSeq) continue;
      filesDesc.push(seg.fileName);
    }

    const collectedDesc: BotGroupMessage[] = [];
    let hasMore = false;

    for (const fileName of filesDesc) {
      const raw = await readTextOrUndefined(path.join(dir, fileName));
      if (!raw) continue;
      const entries = parseNdjsonMessages(raw);
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        const msg = entries[i]!;
        if (msg.seq >= beforeSeq) continue;
        if (collectedDesc.length >= limit) {
          hasMore = true;
          break;
        }
        collectedDesc.push(msg);
      }
      if (hasMore) break;
    }

    collectedDesc.reverse();
    return {
      messages: collectedDesc,
      latestSeq: index.latestSeq,
      hasMore,
    };
  }

  private memberSessionsFilePath(groupId: string): string {
    return path.join(this.groupDir(groupId), MEMBER_SESSIONS_FILE);
  }

  private memberSessionHistoryFilePath(groupId: string): string {
    return path.join(this.groupDir(groupId), MEMBER_SESSION_HISTORY_FILE);
  }

  private manualResetFilePath(groupId: string): string {
    return path.join(this.groupDir(groupId), MANUAL_RESET_FILE);
  }

  private globalSettingsFilePath(): string {
    return path.join(this.rootDir, GLOBAL_SETTINGS_FILE);
  }

  /** 读取全局群聊编排设置（例如系统级默认轻量认领模型）。 */
  async getGlobalSettings(): Promise<BotGroupGlobalSettings> {
    const raw = await readJsonFile<BotGroupGlobalSettings>(this.globalSettingsFilePath());
    return parseGlobalSettings(raw);
  }

  /** 原子持久化全局群聊编排设置。 */
  async saveGlobalSettings(
    input: UpdateBotGroupGlobalSettingsInput,
    nowIso = new Date().toISOString(),
  ): Promise<BotGroupGlobalSettings> {
    await this.ensureRoot();
    return this.enqueueGroupWrite("__global_settings__", async () => {
      const current = await this.getGlobalSettings();
      const next = parseGlobalSettings(input, current, nowIso);
      await atomicWriteFile(
        this.globalSettingsFilePath(),
        `${JSON.stringify(next, null, 2)}\n`,
      );
      return next;
    });
  }

  /** 读取群内各成员绑定的持久化原生会话映射（用于 continueSession 复用 Prompt Cache）。 */
  async getMemberSessions(groupId: string): Promise<Record<string, BotGroupMemberSessionBinding>> {
    const raw = await readJsonFile<Record<string, BotGroupMemberSessionBinding>>(
      this.memberSessionsFilePath(groupId),
    );
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  }

  /** 原子更新单个成员的持久化会话绑定。 */
  async saveMemberSession(
    groupId: string,
    binding: BotGroupMemberSessionBinding,
    stillCurrent?: (stored: BotGroupMemberSessionBinding | undefined) => boolean,
  ): Promise<void> {
    const id = assertValidGroupId(groupId);
    await this.enqueueGroupWrite(id, async () => {
      const current = await this.getMemberSessions(id);
      // 在成员绑定写队列内复核，避免旧轮次跨重置覆盖新会话。
      if (stillCurrent && !stillCurrent(current[binding.botId])) {
        throw new BotGroupValidationError("成员回合已失效","botgroup_stale_turn",409);
      }
      current[binding.botId] = binding;
      await atomicWriteFile(
        this.memberSessionsFilePath(id),
        `${JSON.stringify(current, null, 2)}\n`,
      );
    });
  }

  /** 清除指定成员或全群成员的持久化会话绑定（例如开启新话题或成员变更时）。 */
  async clearMemberSessions(groupId: string, botId?: string): Promise<void> {
    const id = assertValidGroupId(groupId);
    await this.enqueueGroupWrite(id, async () => {
      if (!botId) {
        await atomicWriteFile(this.memberSessionsFilePath(id), "{}\n");
        return;
      }
      const current = await this.getMemberSessions(id);
      if (botId in current) {
        delete current[botId];
        await atomicWriteFile(
          this.memberSessionsFilePath(id),
          `${JSON.stringify(current, null, 2)}\n`,
        );
      }
    });
  }

  /** 标记该群最近执行过手动「开启新话题」重置，供成员下次新建会话时识别 manual_reset 并跳过交接胶囊。 */
  async markManualReset(groupId: string, nowIso = new Date().toISOString()): Promise<void> {
    const id = assertValidGroupId(groupId);
    await this.enqueueGroupWrite(id, async () => {
      await atomicWriteFile(
        this.manualResetFilePath(id),
        `${JSON.stringify({ resetAt: nowIso, consumedBotIds: [] }, null, 2)}\n`,
      );
    });
  }

  /** 原子消费指定成员的手动重置标记；若近期曾执行过 reset-context 则返回 true。 */
  async consumeManualReset(groupId: string, botId: string): Promise<boolean> {
    const id = assertValidGroupId(groupId);
    const normalizedBotId = botId.trim();
    if (!normalizedBotId) return false;
    return this.enqueueGroupWrite(id, async () => {
      const raw = await readJsonFile<{ resetAt?: unknown; consumedBotIds?: unknown }>(
        this.manualResetFilePath(id),
      );
      if (!raw || typeof raw !== "object") return false;
      const consumed = Array.isArray(raw.consumedBotIds)
        ? raw.consumedBotIds.map((v) => String(v))
        : [];
      if (consumed.includes(normalizedBotId)) {
        return false;
      }
      consumed.push(normalizedBotId);
      await atomicWriteFile(
        this.manualResetFilePath(id),
        `${JSON.stringify({
          resetAt: typeof raw.resetAt === "string" ? raw.resetAt : new Date().toISOString(),
          consumedBotIds: consumed.slice(-32),
        }, null, 2)}\n`,
      );
      return true;
    });
  }

  /** 读取群内成员历史会话索引（按 updatedAt 倒序，最多 BOTGROUP_MEMBER_SESSION_HISTORY_MAX 条）。 */
  async getMemberSessionHistory(groupId: string): Promise<BotGroupSessionHistoryRecord[]> {
    const id = assertValidGroupId(groupId);
    const raw = await readJsonFile<unknown>(this.memberSessionHistoryFilePath(id));
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const valid: BotGroupSessionHistoryRecord[] = [];
    for (const item of raw) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Partial<BotGroupSessionHistoryRecord>;
      const sessionId = typeof rec.sessionId === "string" ? rec.sessionId.trim() : "";
      const botId = typeof rec.botId === "string" ? rec.botId.trim() : "";
      if (!sessionId || !botId || seen.has(sessionId)) continue;
      seen.add(sessionId);
      valid.push({
        sessionId,
        botId,
        ...(typeof rec.botName === "string" && rec.botName.trim() ? { botName: rec.botName.trim() } : {}),
        ...(typeof rec.botHandle === "string" && rec.botHandle.trim() ? { botHandle: rec.botHandle.trim() } : {}),
        ...(rec.botRole ? { botRole: rec.botRole } : {}),
        provider: rec.provider ?? "codex",
        ...(typeof rec.providerConfigId === "string" && rec.providerConfigId.trim()
          ? { providerConfigId: rec.providerConfigId.trim() }
          : {}),
        ...(typeof rec.model === "string" && rec.model.trim() ? { model: rec.model.trim() } : {}),
        ...(typeof rec.workspacePath === "string" && rec.workspacePath.trim()
          ? { workspacePath: rec.workspacePath.trim() }
          : {}),
        turnCount: typeof rec.turnCount === "number" && Number.isFinite(rec.turnCount)
          ? Math.max(0, Math.floor(rec.turnCount))
          : 0,
        ...(typeof rec.promptChars === "number" && Number.isFinite(rec.promptChars)
          ? { promptChars: Math.max(0, Math.floor(rec.promptChars)) }
          : {}),
        ...(typeof rec.estimatedPromptTokens === "number" && Number.isFinite(rec.estimatedPromptTokens)
          ? { estimatedPromptTokens: Math.max(0, Math.floor(rec.estimatedPromptTokens)) }
          : {}),
        ...(rec.usage ? { usage: rec.usage } : {}),
        ...(parseRebuildReason(rec.rebuildReason) ? { rebuildReason: parseRebuildReason(rec.rebuildReason) } : {}),
        ...(clampRebuildDetail(rec.rebuildDetail) ? { rebuildDetail: clampRebuildDetail(rec.rebuildDetail) } : {}),
        ...(typeof rec.handoverCapsuleChars === "number" && Number.isFinite(rec.handoverCapsuleChars)
          ? { handoverCapsuleChars: Math.max(0, Math.floor(rec.handoverCapsuleChars)) }
          : {}),
        ...(typeof rec.startedAt === "string" && rec.startedAt.trim() ? { startedAt: rec.startedAt } : {}),
        updatedAt: typeof rec.updatedAt === "string" && rec.updatedAt.trim()
          ? rec.updatedAt
          : (typeof rec.startedAt === "string" && rec.startedAt.trim() ? rec.startedAt : new Date(0).toISOString()),
      });
    }
    valid.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return valid.slice(0, BOTGROUP_MEMBER_SESSION_HISTORY_MAX);
  }

  /**
   * 原子写入/合并单条成员会话历史索引：
   * - 按 sessionId 去重，保留最早 startedAt，累计或更新 turnCount / promptChars / usage；
   * - 始终按 updatedAt 倒序裁剪至 BOTGROUP_MEMBER_SESSION_HISTORY_MAX（200）条，避免文件无限增长。
   */
  async recordMemberSessionHistory(
    groupId: string,
    input: BotGroupSessionHistoryRecord & {
      deltaPromptChars?: number;
      deltaEstimatedPromptTokens?: number;
      deltaUsage?: BotGroupMessageUsage;
    },
  ): Promise<void> {
    const id = assertValidGroupId(groupId);
    const sessionId = input.sessionId.trim();
    if (!sessionId) return;

    await this.enqueueGroupWrite(id, async () => {
      const list = await this.getMemberSessionHistory(id);
      const existingIdx = list.findIndex((item) => item.sessionId === sessionId);
      const existing = existingIdx >= 0 ? list[existingIdx] : undefined;

      const nextPromptChars = typeof input.deltaPromptChars === "number" && input.deltaPromptChars > 0
        ? (existing?.promptChars ?? 0) + Math.floor(input.deltaPromptChars)
        : (input.promptChars ?? existing?.promptChars);
      const nextEstimatedTokens =
        typeof input.deltaEstimatedPromptTokens === "number" && input.deltaEstimatedPromptTokens > 0
          ? (existing?.estimatedPromptTokens ?? 0) + Math.floor(input.deltaEstimatedPromptTokens)
          : (input.estimatedPromptTokens ?? existing?.estimatedPromptTokens);
      const nextUsage = input.deltaUsage
        ? mergeSessionUsage(existing?.usage, input.deltaUsage)
        : (input.usage ?? existing?.usage);
      const nextTurnCount = Math.max(existing?.turnCount ?? 0, input.turnCount ?? 0);
      const nextRebuildReason = parseRebuildReason(input.rebuildReason) ?? existing?.rebuildReason;
      const nextRebuildDetail = input.rebuildReason !== undefined
        ? clampRebuildDetail(input.rebuildDetail)
        : (clampRebuildDetail(input.rebuildDetail) ?? existing?.rebuildDetail);
      const nextCapsuleChars = typeof input.handoverCapsuleChars === "number" && Number.isFinite(input.handoverCapsuleChars)
        ? Math.max(0, Math.floor(input.handoverCapsuleChars))
        : existing?.handoverCapsuleChars;

      const merged: BotGroupSessionHistoryRecord = {
        sessionId,
        botId: input.botId || existing?.botId || "",
        ...((input.botName ?? existing?.botName) ? { botName: input.botName ?? existing?.botName } : {}),
        ...((input.botHandle ?? existing?.botHandle) ? { botHandle: input.botHandle ?? existing?.botHandle } : {}),
        ...((input.botRole ?? existing?.botRole) ? { botRole: input.botRole ?? existing?.botRole } : {}),
        provider: input.provider || existing?.provider || "codex",
        ...((input.providerConfigId ?? existing?.providerConfigId)
          ? { providerConfigId: input.providerConfigId ?? existing?.providerConfigId }
          : {}),
        ...((input.model ?? existing?.model) ? { model: input.model ?? existing?.model } : {}),
        ...((input.workspacePath ?? existing?.workspacePath)
          ? { workspacePath: input.workspacePath ?? existing?.workspacePath }
          : {}),
        turnCount: nextTurnCount,
        ...(nextPromptChars !== undefined ? { promptChars: nextPromptChars } : {}),
        ...(nextEstimatedTokens !== undefined ? { estimatedPromptTokens: nextEstimatedTokens } : {}),
        ...(nextUsage ? { usage: nextUsage } : {}),
        ...(nextRebuildReason ? { rebuildReason: nextRebuildReason } : {}),
        ...(nextRebuildDetail ? { rebuildDetail: nextRebuildDetail } : {}),
        ...(nextCapsuleChars !== undefined ? { handoverCapsuleChars: nextCapsuleChars } : {}),
        ...((existing?.startedAt ?? input.startedAt) ? { startedAt: existing?.startedAt ?? input.startedAt } : {}),
        updatedAt: input.updatedAt || existing?.updatedAt || new Date().toISOString(),
      };

      const nextList = existingIdx >= 0
        ? [merged, ...list.filter((_, idx) => idx !== existingIdx)]
        : [merged, ...list];
      nextList.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      const bounded = nextList.slice(0, BOTGROUP_MEMBER_SESSION_HISTORY_MAX);
      await atomicWriteFile(
        this.memberSessionHistoryFilePath(id),
        `${JSON.stringify(bounded, null, 2)}\n`,
      );
    });
  }
}
