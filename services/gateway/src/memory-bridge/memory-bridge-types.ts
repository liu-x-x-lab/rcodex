import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { redactMemorySecrets } from "../gateway-memory-validation.js";
import type { MemoryP1PolicyConfig } from "./memory-policy-flags.js";
import type {
  MemoryPromptItemCategory,
  MemoryPromptRepresentation,
  MemoryRecallTrace,
  MemoryRuleApplicability,
  MemoryTraceDeliveryStatus,
  MemoryTurnCapturedEvent,
} from "./memory-governance-types.js";

const execFileAsync = promisify(execFile);

export type MemoryScope = "project" | "group" | "bot_project" | "bot_global" | "user";
export type MemoryTier = "L1_CACHE" | "L2_EXPERIENCE" | "L3_CONSTITUTION";
export type MemoryStatus = "active" | "stale" | "superseded" | "forgotten" | "pending_approval";
export type MemoryBridgeMode = "openviking" | "fallback";

export interface OpenVikingConfig {
  enabled: boolean;
  baseUrl?: string;
  apiKey?: string;
  rootApiKey?: string;
  requestTimeoutMs: number;
  circuitFailureThreshold: number;
  circuitCooldownMs: number;
}

export const OPENVIKING_CONFIG_DEFAULTS = {
  requestTimeoutMs: 3_000,
  circuitFailureThreshold: 3,
  circuitCooldownMs: 30_000,
} as const;

export type OpenVikingConfigSource = "ui" | "env" | "default";
export type OpenVikingRuntimeStatus = "healthy" | "degraded" | "disabled";

export interface OpenVikingComponentPublicConfig {
  enabled: boolean;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  hasRootApiKey: boolean;
  rootApiKeyMasked: string | null;
  requestTimeoutMs: number;
  circuitFailureThreshold: number;
  circuitCooldownMs: number;
  source: OpenVikingConfigSource;
  updatedAt: string | null;
}

export interface OpenVikingRuntimeSnapshot {
  status: OpenVikingRuntimeStatus;
  circuitState: "closed" | "open" | "half_open";
  consecutiveFailures: number;
  circuitOpenUntil: string | null;
  version: string | null;
  lastError: string | null;
  lastCheckedAt: string | null;
  studioUrl: string | null;
}

export interface OpenVikingComponentSnapshot {
  config: OpenVikingComponentPublicConfig;
  runtime: OpenVikingRuntimeSnapshot;
}

export interface UpdateOpenVikingConfigInput {
  enabled?: boolean;
  baseUrl?: string;
  apiKey?: string | null;
  clearApiKey?: boolean;
  rootApiKey?: string | null;
  clearRootApiKey?: boolean;
  requestTimeoutMs?: number;
  circuitFailureThreshold?: number;
  circuitCooldownMs?: number;
}

export interface TestOpenVikingConnectionInput {
  baseUrl?: string;
  apiKey?: string | null;
  clearApiKey?: boolean;
  requestTimeoutMs?: number;
}

export interface OpenVikingConnectionTestResult {
  ok: boolean;
  healthy: boolean;
  latencyMs: number;
  version?: string;
  code?: "auth_failed" | "timeout" | "unreachable" | "incompatible" | "invalid_url" | "unknown";
  message: string;
}

export interface MemoryScopeContext {
  projectId?: string;
  canonicalRepoRoot?: string;
  botId?: string;
  groupId?: string;
  /** 本地兜底读取 Bot MEMORY.md 时的目录路径。 */
  botHomeDir?: string;
}

export interface MemoryHit {
  id?: string;
  uri: string;
  version?: number;
  title: string;
  scope: MemoryScope;
  tier: MemoryTier;
  kind?: MemoryProposalKind;
  status: Exclude<MemoryStatus, "forgotten">;
  pinned?: boolean;
  mandatory?: boolean;
  pointerOnly?: boolean;
  applicability?: MemoryRuleApplicability;
  categoryHint?: MemoryPromptItemCategory;
  score: number;
  abstract: string;
  overview?: string;
  relatedPaths?: string[];
  sourceCommit?: string;
  staleReason?: string;
}

export type MemoryProposalKind =
  | "digest"
  | "decision"
  | "pitfall"
  | "convention"
  | "experience"
  | "rule"
  | "preference";

export interface MemoryProposalInput {
  kind: MemoryProposalKind;
  title: string;
  content: string;
  relatedPaths?: string[];
  promoteToConstitution?: boolean;
  sourceCommit?: string;
  sourceRef?: string;
}

export interface MemoryProposalResult {
  id: string;
  status: "written" | "pending_approval";
  uri?: string;
}

export interface TurnDigestPayload {
  sourceType: "botgroup_turn" | "taskbot_turn" | "user_correction";
  botName?: string;
  summary: string;
  userPrompt?: string;
  changedFiles?: string[];
  relatedPaths?: string[];
  sourceCommit?: string;
  sourceRef?: string;
  sessionKey?: string;
}

export interface MemoryBatchTurnInput {
  speakerType: "user" | "bot" | "system";
  speakerName: string;
  botId?: string;
  userPrompt?: string;
  content: string;
  changedFiles?: string[];
  relatedPaths?: string[];
  sourceCommit?: string;
  sourceRef?: string;
  createdAt?: string;
}

export interface MemoryPromptAssembleOptions {
  maxChars?: number;
  hardMaxChars?: number;
  includeRepoMap?: boolean;
  /** 若提供，当本地 L0 Repo Map 当前 headCommit 与之相同时跳过重复注入。 */
  skipRepoMapIfCommit?: string;
  includeToolHint?: boolean;
  supportsMemoryTools?: boolean;
  excludeStale?: boolean;
  snippetMaxChars?: number;
  targetPaths?: string[];
  signalSignature?: string;
  /** P1-A 同会话增量去重上下文参数 */
  sessionId?: string;
  contextEpoch?: number;
  turnSeq?: number;
  isSessionReset?: boolean;
  contextCompacted?: boolean;
  hasActiveDecisionContext?: boolean;
}

export type MemoryPromptOmitReason =
  | "budget"
  | "hard_limit"
  | "duplicate"
  | "stale"
  | "superseded"
  | "inapplicable";

export interface AssembledMemoryIncludedItem {
  id?: string;
  uri: string;
  version?: number;
  title: string;
  scope: MemoryScope;
  status: Exclude<MemoryStatus, "forgotten">;
  pinned: boolean;
  category: MemoryPromptItemCategory;
  representation: MemoryPromptRepresentation;
  /** 实际写入最终提示词的摘要文本（pointer 模式为空字符串）。 */
  sentAbstract: string;
  staleReason?: string;
}

export interface AssembledMemoryOmittedItem {
  id?: string;
  uri: string;
  version?: number;
  title: string;
  scope: MemoryScope;
  category: MemoryPromptItemCategory;
  mandatory: boolean;
  reason: MemoryPromptOmitReason;
}

export interface AssembleMemoryPromptResult {
  promptText: string;
  included: AssembledMemoryIncludedItem[];
  omitted: AssembledMemoryOmittedItem[];
  repoMapIncluded: boolean;
  budgetUsed: number;
  budgetUnit: "chars";
  softBudget: number;
  hardBudget: number;
  softBudgetExceeded: boolean;
  missingMandatoryRules: AssembledMemoryOmittedItem[];
  pauseRequired: boolean;
  estimator: string;
  estimatedTokens: number;
}

export interface ConfirmMemoryDeliveryInput {
  /** 请求唯一标识（如消息/任务/定时执行 ID）。 */
  requestId: string;
  /** 上下文代次（如群代次 + sessionId 或会话 epoch）。 */
  contextGeneration: string;
  /** 最终请求中实际包含并被下游接受的记忆条目。 */
  entries: Array<{
    id?: string;
    uri: string;
    version?: number;
    representation?: MemoryPromptRepresentation;
    sentAbstract?: string;
    category?: MemoryPromptItemCategory;
    mandatory?: boolean;
  }>;
  /** P1-A 同会话增量账本归属参数（仅 accepted && !shadowReplay 且代次未过期时写入）。 */
  ctx?: MemoryScopeContext;
  scopeKey?: string;
  sessionId?: string;
  contextEpoch?: number;
  turnSeq?: number;
  /** 影子回放绝不记账。 */
  shadowReplay?: boolean;
  /** 仅当下游确认接受请求时为 true。 */
  accepted: boolean;
  channel?: "botgroup" | "taskbot_chat" | "taskbot_task" | "taskbot_schedule";
}

export interface ConfirmMemoryDeliveryResult {
  counted: number;
  deduplicated: number;
  skipped: number;
  delivery: MemoryTraceDeliveryStatus;
}

export interface MemoryBridge {
  mode(): MemoryBridgeMode;
  assemblePromptContext(
    ctx: MemoryScopeContext,
    query: string,
    maxCharsOrOpts?: number | MemoryPromptAssembleOptions,
  ): Promise<string>;
  assemblePromptContextWithTrace?(
    ctx: MemoryScopeContext,
    query: string,
    maxCharsOrOpts?: number | MemoryPromptAssembleOptions,
  ): Promise<{ promptText: string; trace: MemoryRecallTrace }>;
  assemblePromptContextStructured?(
    ctx: MemoryScopeContext,
    query: string,
    maxCharsOrOpts?: number | MemoryPromptAssembleOptions,
  ): Promise<AssembleMemoryPromptResult & { trace: MemoryRecallTrace }>;
  confirmMemoryDelivery?(
    input: ConfirmMemoryDeliveryInput,
  ): Promise<ConfirmMemoryDeliveryResult>;
  search(
    ctx: MemoryScopeContext,
    query: string,
    opts?: { scope?: MemoryScope; limit?: number; scoreThreshold?: number; signalSignature?: string },
  ): Promise<MemoryHit[]>;
  notifyAuthScopeChanged?(): void;
  notifyContextEpochChanged?(ctx: MemoryScopeContext, sessionId: string | undefined, contextEpoch: number): void;
  resetP1RuntimeState?(projectId?: string): void;
  getP1Policy?(projectId?: string): Promise<MemoryP1PolicyConfig>;
  updateP1Policy?(input: {
    projectId?: string;
    patch: Partial<MemoryP1PolicyConfig>;
    persist?: boolean;
  }): Promise<MemoryP1PolicyConfig>;
  listAuthorizedProjects?(): Promise<
    Array<{
      projectId: string;
      name: string;
      canonicalRepoRoot: string;
      activeCount: number;
    }>
  >;
  read(
    ctx: MemoryScopeContext,
    uri: string,
    level?: "abstract" | "overview" | "full",
    opts?: { recordRead?: boolean },
  ): Promise<string>;
  repoMap(
    ctx: MemoryScopeContext,
    opts?: { focusPath?: string; query?: string },
  ): Promise<string>;
  propose(ctx: MemoryScopeContext, input: MemoryProposalInput): Promise<MemoryProposalResult>;
  /** 按 URI 查询记忆条目标题（供只读工具审计轨迹补充可读标题）。 */
  getEntryTitle?(uri: string): Promise<string | undefined>;
  recordTurnAsync(ctx: MemoryScopeContext, payload: TurnDigestPayload): void;
  recordTurnWithResult?(
    ctx: MemoryScopeContext,
    payload: TurnDigestPayload,
    eventMeta?: { turnId?: string; channel?: "botgroup" | "session"; groupId?: string; sessionId?: string },
  ): Promise<MemoryTurnCapturedEvent | null>;
  enqueueBatchTurn?(input: {
    key: string;
    channel: "botgroup" | "session";
    ctx: MemoryScopeContext;
    turn: MemoryBatchTurnInput;
    flushImmediately?: boolean;
  }): void;
  flushBatchGroup?(groupId: string): Promise<void>;
  flushNativeSession?(key: string): Promise<void>;
  flushBatchBuffers?(): Promise<void>;
  syncRepoMapAsync(
    canonicalRepoRoot: string,
    reason: "startup" | "git_change" | "manual",
  ): void;
  /** 仅用于诊断与单测查看待审 L3 提案收件箱。 */
  listPendingProposals?(): Promise<PendingConstitutionProposal[]>;
}

export interface PendingConstitutionProposal {
  id: string;
  title: string;
  kind: MemoryProposalKind;
  content: string;
  scopeContext: {
    projectId?: string;
    botId?: string;
    groupId?: string;
  };
  relatedPaths?: string[];
  sourceRef?: string;
  status: "pending_approval";
  createdAt: string;
}

export function redactWithSecretCount(raw: string): {
  text: string;
  redactedSecretCount: number;
  meaningfulChars: number;
} {
  const text = redactMemorySecrets(raw);
  const matches = text.match(/\[已隐藏(?:私钥|凭据)\]/g);
  const redactedSecretCount = matches ? matches.length : 0;
  const withoutLabels = redactedSecretCount > 0
    ? text
        .replace(/\[已隐藏(?:私钥|凭据)\]/g, "")
        .replace(
          /(?:^|\s)(?:[A-Z0-9_]+(?:PASSWORD|TOKEN|SECRET|API_KEY|PRIVATE_KEY)|(?:api[_ -]?key|password|token|secret|密码|口令|令牌|密钥))\s*[:=：]\s*(?=$|\s)/g,
          " ",
        )
        .replace(
          /(?:^|\s)(?:api[_ -]?key|password|token|secret)\s*[:=：]\s*(?=$|\s)|(?:^|\s)(?:Bearer|sshpass\s+-p)\s*(?=$|\s)/gi,
          " ",
        )
    : text;
  const meaningfulChars = withoutLabels
    .replace(/[^a-zA-Z0-9\p{Script=Han}]+/gu, "")
    .length;
  return { text, redactedSecretCount, meaningfulChars };
}

export function sanitizeSlug(raw: string, fallback = "item"): string {
  const cleaned = raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "");
  return cleaned.slice(0, 64) || fallback;
}

export function buildCanonicalProjectId(canonicalRepoRoot: string): string {
  const normalized = path.resolve(canonicalRepoRoot);
  const baseName = sanitizeSlug(path.basename(normalized), "repo");
  const digest = createHash("sha1").update(normalized).digest("hex").slice(0, 8);
  return `${baseName}-${digest}`;
}

/**
 * 将工作区或协作群隔离 worktree 路径归一化为主仓库根路径与稳定 projectId，
 * 确保绑定同一仓库的所有 Bot 与协作群共享同一份项目记忆与 Repo Map。
 */
export async function resolveCanonicalProjectId(
  workspacePath: string,
): Promise<{ projectId: string; canonicalRepoRoot: string }> {
  const resolvedInput = path.resolve(workspacePath);
  let canonicalRepoRoot = resolvedInput;
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["-C", resolvedInput, "rev-parse", "--path-format=absolute", "--git-common-dir"],
      { timeout: 3_000, maxBuffer: 64 * 1024 },
    );
    const commonDir = stdout.trim();
    if (commonDir) {
      const candidateRoot = path.basename(commonDir) === ".git"
        ? path.dirname(commonDir)
        : commonDir;
      canonicalRepoRoot = await fs.realpath(candidateRoot).catch(() => path.resolve(candidateRoot));
    }
  } catch {
    canonicalRepoRoot = await fs.realpath(resolvedInput).catch(() => resolvedInput);
  }
  return {
    projectId: buildCanonicalProjectId(canonicalRepoRoot),
    canonicalRepoRoot,
  };
}

export function normalizeVikingUri(uri: string): string {
  const trimmed = uri.trim();
  if (!trimmed.startsWith("viking://")) {
    throw new Error("memory_uri_invalid");
  }
  if (trimmed.includes("\\") || /[\u0000-\u001f\u007f?#]/u.test(trimmed)) {
    throw new Error("memory_uri_invalid");
  }
  const rest = trimmed.slice("viking://".length);
  const segments = rest.split("/").filter((s) => s.length > 0);
  if (segments.length === 0 || segments.some((s) => s === "." || s === "..")) {
    throw new Error("memory_uri_invalid");
  }
  return `viking://${segments.join("/")}`;
}

export function buildProjectRepoMapIndexUri(projectId: string): string {
  return `viking://resources/projects/${sanitizeSlug(projectId, "project")}/repo-map/_index.md`;
}

export function buildProjectRepoMapModuleUri(projectId: string, moduleSlug: string): string {
  return `viking://resources/projects/${sanitizeSlug(projectId, "project")}/repo-map/modules/${sanitizeSlug(moduleSlug, "root")}.md`;
}

export function buildProjectEntryUri(
  projectId: string,
  category: "digests" | "decisions" | "pitfalls",
  entryId: string,
): string {
  return `viking://resources/projects/${sanitizeSlug(projectId, "project")}/${category}/${sanitizeSlug(entryId, "entry")}.md`;
}

export function buildGroupEntryUri(groupId: string, entryId: string): string {
  return `viking://resources/groups/${sanitizeSlug(groupId, "group")}/conventions/${sanitizeSlug(entryId, "entry")}.md`;
}

export function buildBotProjectEntryUri(
  botId: string,
  projectId: string,
  category: "experiences" | "rules",
  entryId: string,
): string {
  return `viking://agent/bots/${sanitizeSlug(botId, "bot")}/projects/${sanitizeSlug(projectId, "project")}/${category}/${sanitizeSlug(entryId, "entry")}.md`;
}

export function buildBotGlobalRuleUri(botId: string, entryId: string): string {
  return `viking://agent/bots/${sanitizeSlug(botId, "bot")}/global/rules/${sanitizeSlug(entryId, "rule")}.md`;
}

export function buildUserPreferenceUri(entryId: string, userNamespace = "admin"): string {
  return `viking://user/${sanitizeSlug(userNamespace, "admin")}/preferences/${sanitizeSlug(entryId, "pref")}.md`;
}

export function allowedUriPrefixesForScope(
  ctx: MemoryScopeContext,
  scopeFilter?: MemoryScope,
  opts?: { userNamespace?: string; remote?: boolean },
): string[] {
  const prefixes: string[] = [];
  const pId = ctx.projectId ? sanitizeSlug(ctx.projectId, "project") : undefined;
  const gId = ctx.groupId ? sanitizeSlug(ctx.groupId, "group") : undefined;
  const bId = ctx.botId ? sanitizeSlug(ctx.botId, "bot") : undefined;

  const include = (scope: MemoryScope) => !scopeFilter || scopeFilter === scope;

  if (pId && include("project")) {
    prefixes.push(`viking://resources/projects/${pId}/`);
  }
  if (gId && include("group")) {
    prefixes.push(`viking://resources/groups/${gId}/`);
  }
  if (bId && pId && include("bot_project")) {
    prefixes.push(`viking://agent/bots/${bId}/projects/${pId}/`);
  }
  if (bId && include("bot_global")) {
    prefixes.push(`viking://agent/bots/${bId}/global/`);
  }
  if (include("user")) {
    const user = opts?.userNamespace ? sanitizeSlug(opts.userNamespace, "default") : undefined;
    if (opts?.remote) {
      prefixes.push(user ? `viking://user/${user}/` : "viking://user/");
    } else {
      // 旧身份下的本地偏好仍可读取，但不作为新身份的远端检索目标。
      for (const namespace of new Set(["admin", "default", ...(user ? [user] : [])])) {
        prefixes.push(`viking://user/${namespace}/`);
      }
    }
  }
  return prefixes;
}

export function isUriAllowedForScope(uri: string, ctx: MemoryScopeContext, opts?: { userNamespace?: string }): boolean {
  let normalized: string;
  try {
    normalized = normalizeVikingUri(uri);
  } catch {
    return false;
  }
  const prefixes = allowedUriPrefixesForScope(ctx, undefined, opts);
  return prefixes.some((prefix) => {
    const bare = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
    return normalized === bare || normalized.startsWith(prefix);
  });
}

export function inferScopeFromUri(uri: string): MemoryScope {
  if (uri.startsWith("viking://resources/projects/")) return "project";
  if (uri.startsWith("viking://resources/groups/")) return "group";
  if (uri.includes("/global/")) return "bot_global";
  if (uri.startsWith("viking://agent/bots/")) return "bot_project";
  return "user";
}

export interface MemoryFrontmatterMeta {
  id: string;
  version?: number;
  kind?: MemoryProposalKind;
  scope: MemoryScope;
  tier: MemoryTier;
  status: MemoryStatus;
  pinned?: boolean;
  applicability?: MemoryRuleApplicability;
  projectId?: string;
  botId?: string;
  groupId?: string;
  sourceBotId?: string;
  sourceCommit?: string;
  relatedPaths?: string[];
  staleChangedFiles?: string[];
  staleVerifiedCommit?: string;
  staleVerifiedAt?: string;
  sourceRef?: string;
  hitCount?: number;
  lastHitAt?: string;
  injectedCount?: number;
  lastInjectedAt?: string;
  readCount?: number;
  lastReadAt?: string;
  createdAt?: string;
  updatedAt: string;
  forgottenAt?: string;
  purgeAt?: string;
  supersededById?: string;
  promotedToUri?: string;
  legacySourceKey?: string;
  staleReason?: string;
}

export function formatMemoryMarkdownWithFrontmatter(
  meta: MemoryFrontmatterMeta,
  title: string,
  body: string,
): string {
  const lines = [
    "---",
    `id: ${meta.id}`,
    ...(meta.version !== undefined ? [`version: ${meta.version}`] : []),
    ...(meta.kind ? [`kind: ${meta.kind}`] : []),
    `scope: ${meta.scope}`,
    `tier: ${meta.tier}`,
    `status: ${meta.status}`,
    ...(meta.pinned ? [`pinned: true`] : []),
    ...(meta.applicability ? [`applicability: ${JSON.stringify(meta.applicability)}`] : []),
    ...(meta.projectId ? [`projectId: ${meta.projectId}`] : []),
    ...(meta.botId ? [`botId: ${meta.botId}`] : []),
    ...(meta.groupId ? [`groupId: ${meta.groupId}`] : []),
    ...(meta.sourceBotId ? [`sourceBotId: ${meta.sourceBotId}`] : []),
    ...(meta.sourceCommit ? [`sourceCommit: ${meta.sourceCommit}`] : []),
    ...(meta.staleVerifiedCommit ? [`staleVerifiedCommit: ${JSON.stringify(meta.staleVerifiedCommit)}`] : []),
    ...(meta.staleVerifiedAt ? [`staleVerifiedAt: ${JSON.stringify(meta.staleVerifiedAt)}`] : []),
    ...(meta.staleReason ? [`staleReason: ${JSON.stringify(meta.staleReason)}`] : []),
    ...(meta.relatedPaths && meta.relatedPaths.length > 0
      ? ["relatedPaths:", ...meta.relatedPaths.map((p) => `  - ${p}`)]
      : []),
    ...(meta.staleChangedFiles && meta.staleChangedFiles.length > 0
      ? ["staleChangedFiles:", ...meta.staleChangedFiles.map((p) => `  - ${p}`)]
      : []),
    ...(meta.sourceRef ? [`sourceRef: ${JSON.stringify(meta.sourceRef)}`] : []),
    ...(meta.hitCount !== undefined ? [`hitCount: ${meta.hitCount}`] : []),
    ...(meta.lastHitAt ? [`lastHitAt: ${JSON.stringify(meta.lastHitAt)}`] : []),
    ...(meta.injectedCount !== undefined ? [`injectedCount: ${meta.injectedCount}`] : []),
    ...(meta.lastInjectedAt ? [`lastInjectedAt: ${JSON.stringify(meta.lastInjectedAt)}`] : []),
    ...(meta.readCount !== undefined ? [`readCount: ${meta.readCount}`] : []),
    ...(meta.lastReadAt ? [`lastReadAt: ${JSON.stringify(meta.lastReadAt)}`] : []),
    ...(meta.createdAt ? [`createdAt: ${JSON.stringify(meta.createdAt)}`] : []),
    `updatedAt: ${JSON.stringify(meta.updatedAt)}`,
    ...(meta.forgottenAt ? [`forgottenAt: ${JSON.stringify(meta.forgottenAt)}`] : []),
    ...(meta.purgeAt ? [`purgeAt: ${JSON.stringify(meta.purgeAt)}`] : []),
    ...(meta.supersededById ? [`supersededById: ${meta.supersededById}`] : []),
    ...(meta.promotedToUri ? [`promotedToUri: ${JSON.stringify(meta.promotedToUri)}`] : []),
    ...(meta.legacySourceKey ? [`legacySourceKey: ${JSON.stringify(meta.legacySourceKey)}`] : []),
    "---",
    "",
    `# ${title.trim()}`,
    "",
    body.trim(),
    "",
  ];
  return lines.join("\n");
}

export function buildMemoryTags(meta: MemoryFrontmatterMeta): string[] {
  const tags = [
    `scope=${meta.scope}`,
    `tier=${meta.tier}`,
    `status=${meta.status}`,
  ];
  if (meta.pinned) tags.push("pinned=true");
  if (meta.projectId) tags.push(`project=${meta.projectId}`);
  if (meta.botId) tags.push(`bot=${meta.botId}`);
  if (meta.groupId) tags.push(`group=${meta.groupId}`);
  if (meta.sourceCommit) tags.push(`commit=${meta.sourceCommit}`);
  for (const rel of (meta.relatedPaths ?? []).slice(0, 8)) {
    tags.push(`path=${rel}`);
  }
  return tags;
}

export function parseMemoryFrontmatter(raw: string): {
  meta: Partial<MemoryFrontmatterMeta>;
  title?: string;
  body: string;
} {
  const normalized = raw.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { meta: {}, body: normalized };
  }
  const endIdx = normalized.indexOf("\n---\n", 4);
  if (endIdx < 0) {
    return { meta: {}, body: normalized };
  }
  const header = normalized.slice(4, endIdx);
  const content = normalized.slice(endIdx + 5).trim();
  const meta: Partial<MemoryFrontmatterMeta> = {};
  const relatedPaths: string[] = [];
  const staleChangedFiles: string[] = [];
  let listTarget: "relatedPaths" | "staleChangedFiles" | null = null;

  for (const line of header.split("\n")) {
    if (listTarget) {
      const itemMatch = /^\s+-\s+(.+)$/.exec(line);
      if (itemMatch) {
        if (listTarget === "relatedPaths") relatedPaths.push(itemMatch[1]!.trim());
        else staleChangedFiles.push(itemMatch[1]!.trim());
        continue;
      }
      listTarget = null;
    }
    const kv = /^([a-zA-Z0-9_]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1]!;
    const val = kv[2]!.trim().replace(/^"(.*)"$/, "$1");
    if (key === "relatedPaths") {
      listTarget = "relatedPaths";
      continue;
    }
    if (key === "staleChangedFiles") {
      listTarget = "staleChangedFiles";
      continue;
    }
    if (key === "id") meta.id = val;
    else if (key === "version") {
      const num = Number(val);
      if (Number.isFinite(num) && num >= 1) meta.version = Math.trunc(num);
    }
    else if (key === "kind") meta.kind = val as MemoryProposalKind;
    else if (key === "scope") meta.scope = val as MemoryScope;
    else if (key === "tier") meta.tier = val as MemoryTier;
    else if (key === "status") meta.status = val as MemoryStatus;
    else if (key === "pinned") meta.pinned = val === "true";
    else if (key === "applicability") {
      try {
        const parsedApp = JSON.parse(kv[2]!.trim()) as MemoryRuleApplicability;
        if (parsedApp && (parsedApp.mode === "always" || parsedApp.mode === "conditional")) {
          meta.applicability = parsedApp;
        }
      } catch {
        // 忽略损坏的 applicability JSON，按历史未分类保守回退
      }
    }
    else if (key === "projectId") meta.projectId = val;
    else if (key === "botId") meta.botId = val;
    else if (key === "groupId") meta.groupId = val;
    else if (key === "sourceBotId") meta.sourceBotId = val;
    else if (key === "sourceCommit") meta.sourceCommit = val;
    else if (key === "staleVerifiedCommit") meta.staleVerifiedCommit = val;
    else if (key === "staleVerifiedAt") meta.staleVerifiedAt = val;
    else if (key === "staleReason") meta.staleReason = val;
    else if (key === "sourceRef") meta.sourceRef = val;
    else if (key === "hitCount") {
      const num = Number(val);
      if (Number.isFinite(num) && num >= 0) meta.hitCount = Math.trunc(num);
    }
    else if (key === "lastHitAt") meta.lastHitAt = val;
    else if (key === "injectedCount") {
      const num = Number(val);
      if (Number.isFinite(num) && num >= 0) meta.injectedCount = Math.trunc(num);
    }
    else if (key === "lastInjectedAt") meta.lastInjectedAt = val;
    else if (key === "readCount") {
      const num = Number(val);
      if (Number.isFinite(num) && num >= 0) meta.readCount = Math.trunc(num);
    }
    else if (key === "lastReadAt") meta.lastReadAt = val;
    else if (key === "createdAt") meta.createdAt = val;
    else if (key === "updatedAt") meta.updatedAt = val;
    else if (key === "forgottenAt") meta.forgottenAt = val;
    else if (key === "purgeAt") meta.purgeAt = val;
    else if (key === "supersededById") meta.supersededById = val;
    else if (key === "promotedToUri") meta.promotedToUri = val;
    else if (key === "legacySourceKey") meta.legacySourceKey = val;
  }
  if (relatedPaths.length > 0) meta.relatedPaths = relatedPaths;
  if (staleChangedFiles.length > 0) meta.staleChangedFiles = staleChangedFiles;

  const lines = content.split("\n");
  let title: string | undefined;
  let body = content;
  if (lines[0]?.startsWith("# ")) {
    title = lines[0].slice(2).trim();
    body = lines.slice(1).join("\n").trim();
  }
  return { meta, title, body };
}
