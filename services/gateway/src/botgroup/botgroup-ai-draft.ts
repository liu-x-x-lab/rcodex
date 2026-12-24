import path from "node:path";
import {
  AiDraftGenerationError,
  generateAiDraftJson,
  type AiDraftModelSelection,
  type AiDraftSessionAccess,
} from "../ai-draft-generator.js";
import {
  buildTaskBotAiDraftInstructions,
  normalizeTaskBotAiDraft,
  validateAiDraftPrompt,
  type AiDraftResponseMeta,
  type TaskBotAiDraft,
} from "../taskbot-ai-draft.js";
import type { TaskBotCuratorProviderAccess } from "../taskbot-memory-curator.js";
import type { TaskBotStore } from "../taskbot-store.js";
import {
  defaultAvatarForBot,
  parseExecutionMode,
  parseTaskBotAvatar,
  parseTaskBotPermissionMode,
  parseTaskBotProvider,
  parseTaskBotTemplate,
  parseWorktreeMode,
  TASKBOT_MAX_BOTS,
  TASKBOT_MAX_IDENTITY_BYTES,
  TASKBOT_MAX_SOUL_BYTES,
  TaskBotValidationError,
  type CreateTaskBotInput,
  type TaskBotPublicView,
} from "../taskbot-types.js";
import type { LightweightLlmUsageRecord } from "../usage-ledger.js";
import {
  BOTGROUP_MAX_GROUPS,
  BOTGROUP_MAX_MEMBERS,
  BotGroupValidationError,
  normalizeMemberHandle,
  parseBotGroupRole,
  parseBotGroupWorktreeMode,
  type BotGroupPublicView,
  type BotGroupRole,
  type BotGroupWorktreeMode,
  type CreateBotGroupInput,
} from "./botgroup-types.js";

export const BOTGROUP_AI_MAX_NEW_BOTS = 6;
export const BOTGROUP_AI_MAX_EXISTING_BOTS_IN_PROMPT = 50;
export const BOTGROUP_AI_COMMIT_IDEMPOTENCY_TTL_MS = 5 * 60_000;
export const BOTGROUP_AI_COMMIT_CACHE_MAX_ENTRIES = 200;

export interface BotGroupAiDraftMember {
  mode: "reuse" | "create";
  existingBotId?: string;
  role: BotGroupRole;
  handle: string;
  focus: string;
  newBotDraft?: TaskBotAiDraft;
}

export interface BotGroupAiDraft {
  name: string;
  description?: string;
  worktreeMode?: BotGroupWorktreeMode;
  guidelines?: string;
  members: BotGroupAiDraftMember[];
}

export interface GenerateBotGroupAiDraftServiceInput {
  prompt: string;
  workspacePath?: string;
  preferReuseExisting?: boolean;
  maxNewBots?: number;
  selection?: AiDraftModelSelection;
  providers: TaskBotCuratorProviderAccess;
  sessions?: AiDraftSessionAccess;
  taskBotStore: TaskBotStore;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onUsage?: (record: LightweightLlmUsageRecord) => void;
  fallbackWorkspacePath?: string;
  fastTimeoutMs?: number;
  fallbackTimeoutMs?: number;
}

export interface BotGroupAiDraftResponse {
  ok: true;
  draft: BotGroupAiDraft;
  meta: AiDraftResponseMeta;
  warnings?: string[];
}

export type CommitBotGroupAiMemberInput =
  | {
      mode: "reuse";
      botId: string;
      role: string;
      handle?: string;
      focus?: string;
    }
  | {
      mode: "create";
      role: string;
      handle?: string;
      focus?: string;
      bot: CreateTaskBotInput;
    };

export interface CommitBotGroupAiInput {
  clientRequestId: string;
  group: {
    name: string;
    description?: string;
    workspacePath?: string;
    worktreeMode?: BotGroupWorktreeMode;
    orchestration?: CreateBotGroupInput["orchestration"];
  };
  members: CommitBotGroupAiMemberInput[];
}

export interface BotGroupAiCommitResponse {
  ok: true;
  group: BotGroupPublicView;
  createdBots: TaskBotPublicView[];
  reusedBotIds: string[];
}

export class BotGroupAiCommitError extends BotGroupValidationError {
  readonly rolledBack: boolean;
  readonly partialCreatedBotIds: string[];
  readonly rollbackWarnings: string[];

  constructor(options: {
    message: string;
    code: string;
    statusCode: number;
    rolledBack: boolean;
    partialCreatedBotIds: string[];
    rollbackWarnings: string[];
  }) {
    super(options.message, options.code, options.statusCode);
    this.name = "BotGroupAiCommitError";
    this.rolledBack = options.rolledBack;
    this.partialCreatedBotIds = options.partialCreatedBotIds;
    this.rollbackWarnings = options.rollbackWarnings;
  }

  toResponseBody(): Record<string, unknown> {
    return {
      ok: false,
      error: this.code,
      code: this.code,
      message: this.message,
      rolledBack: this.rolledBack,
      partialCreatedBotIds: this.partialCreatedBotIds,
      rollbackWarnings: this.rollbackWarnings,
    };
  }
}

function normalizeDraftHandle(
  raw: string,
  usedHandles: Set<string>,
  fallbackPrefix: string,
): string {
  const sanitized = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  const candidate = sanitized && /^[a-z0-9]/.test(sanitized) ? sanitized : fallbackPrefix;
  if (!usedHandles.has(candidate)) {
    usedHandles.add(candidate);
    return candidate;
  }
  for (let i = 2; i < 99; i += 1) {
    const suffix = `-${i}`;
    const next = `${candidate.slice(0, Math.max(1, 24 - suffix.length))}${suffix}`;
    if (!usedHandles.has(next)) {
      usedHandles.add(next);
      return next;
    }
  }
  usedHandles.add(candidate);
  return candidate;
}

function normalizeDraftMemberRole(
  rawRole: string,
  hasWorkspace: boolean,
  hasLeadAlready: boolean,
): { role: BotGroupRole; hasLead: boolean } {
  const lower = rawRole.trim().toLowerCase();
  if (lower === "lead") {
    return hasLeadAlready ? { role: "specialist", hasLead: true } : { role: "lead", hasLead: true };
  }
  if (lower === "dev" || lower === "developer") {
    return { role: hasWorkspace ? "dev" : "specialist", hasLead: hasLeadAlready };
  }
  if (lower === "ops") {
    return { role: hasWorkspace ? "ops" : "specialist", hasLead: hasLeadAlready };
  }
  if (lower === "reviewer" || lower === "qa") {
    return { role: "reviewer", hasLead: hasLeadAlready };
  }
  return { role: "specialist", hasLead: hasLeadAlready };
}

function buildBotGroupAiDraftInstructions(options: {
  hasWorkspace: boolean;
  preferReuseExisting: boolean;
  maxNewBots: number;
}): string {
  const allowedRoles = options.hasWorkspace
    ? "lead | dev | ops | reviewer | specialist"
    : "lead | reviewer | specialist";
  return [
    "你是 rCodex 多智能体协作群架构师。请根据管理员需求与现有智能体名录，设计一个结构清晰、职责互补的协作群方案。",
    "严格只输出一个合法 JSON 对象，不要附加解释或 Markdown 正文。",
    "JSON 字段规范：",
    "- name: string（群名称，4~30 字）",
    "- description: string（一句话群目标简介，20~120 字）",
    `- worktreeMode: "${options.hasWorkspace ? "isolated" : "direct"}"（绑定代码仓默认 "isolated"）`,
    "- guidelines: string（团队协作约定，含分工闭环、交接要求与质量护栏，100~800 字）",
    `- members: 数组（1~${BOTGROUP_MAX_MEMBERS} 项，必须且仅 1 位 role="lead"；允许角色：${allowedRoles}）`,
    "  每项支持两种模式：",
    '  1) 复用已有智能体：{ "mode": "reuse", "existingBotId": "精确填下面名录里的id", "role": "...", "handle": "小写字母数字_-", "focus": "本群职责聚焦" }',
    '  2) 新建专属智能体：{ "mode": "create", "role": "...", "handle": "小写字母数字_-", "focus": "本群职责聚焦", "newBotDraft": { name, description, identity, soul, template, executionMode, avatar } }',
    options.preferReuseExisting
      ? "优先复用现有智能体名录中职责匹配的成员，仅在能力明显缺失时再新建；existingBotId 必须严格复制名录原文，严禁编造 ID。"
      : "可根据需求直接设计新建专属成员或搭配已有成员。",
    `新建成员（mode="create"）总数不得超过 ${options.maxNewBots} 个。`,
    "newBotDraft 字段需遵循以下规范：",
    buildTaskBotAiDraftInstructions(),
  ].join("\n");
}

export async function generateBotGroupAiDraft(
  input: GenerateBotGroupAiDraftServiceInput,
): Promise<BotGroupAiDraftResponse> {
  const prompt = validateAiDraftPrompt(input.prompt);
  const startedAt = Date.now();
  const hasWorkspace = Boolean(input.workspacePath?.trim());
  const preferReuseExisting = input.preferReuseExisting !== false;
  const maxNewBots = Math.max(
    0,
    Math.min(
      BOTGROUP_AI_MAX_NEW_BOTS,
      Number.isFinite(input.maxNewBots) ? Math.floor(input.maxNewBots!) : BOTGROUP_AI_MAX_NEW_BOTS,
    ),
  );

  const existingBots = (await input.taskBotStore.listBots())
    .slice(0, BOTGROUP_AI_MAX_EXISTING_BOTS_IN_PROMPT);
  const existingBotsById = new Map(existingBots.map((bot) => [bot.id, bot]));
  const rosterSummary = existingBots.length > 0
    ? existingBots
        .map((bot) => `- id=${bot.id} | name=${bot.name} | desc=${(bot.description || "无").replace(/\s+/g, " ").slice(0, 100)}`)
        .join("\n")
    : "（当前暂无已有智能体，请使用 mode=\"create\" 创建所需成员）";

  const userPrompt = [
    `管理员建群需求：${prompt}`,
    hasWorkspace
      ? `绑定代码仓库工作区：${input.workspacePath!.trim()}`
      : "未绑定代码仓库（属于纯咨询/分析/内容/运营协作群，请勿使用 dev/ops 写代码角色）",
    `现有智能体名录（最多 ${existingBots.length} 条）：\n${rosterSummary}`,
  ].join("\n\n");

  const generated = await generateAiDraftJson({
    instructions: buildBotGroupAiDraftInstructions({
      hasWorkspace,
      preferReuseExisting,
      maxNewBots,
    }),
    userPrompt,
    title: "[AI 创建协作群]",
    selection: input.selection,
    providers: input.providers,
    sessions: input.sessions,
    signal: input.signal,
    fetchImpl: input.fetchImpl,
    onUsage: input.onUsage,
    fallbackWorkspacePath: input.fallbackWorkspacePath,
    fastTimeoutMs: input.fastTimeoutMs,
    fallbackTimeoutMs: input.fallbackTimeoutMs,
  });

  const warnings: string[] = [];
  const raw = generated.data;
  const rawName = typeof raw.name === "string" ? raw.name.replace(/\s+/g, " ").trim() : "";
  const groupName = rawName.slice(0, 80) || prompt.replace(/\s+/g, " ").slice(0, 24) || "协作专家群";
  if (!rawName) {
    warnings.push("AI 未提供有效群名称，已按需求摘要填充默认名称");
  }
  const description = typeof raw.description === "string"
    ? raw.description.replace(/\s+/g, " ").trim().slice(0, 300)
    : undefined;
  const guidelines = typeof raw.guidelines === "string"
    ? raw.guidelines.trim().slice(0, 6_000)
    : undefined;
  const worktreeMode: BotGroupWorktreeMode =
    raw.worktreeMode === "direct" ? "direct" : "isolated";

  const rawMembers = Array.isArray(raw.members) ? raw.members : [];
  const members: BotGroupAiDraftMember[] = [];
  const usedBotIds = new Set<string>();
  const usedHandles = new Set<string>();
  let hasLead = false;
  let newBotCount = 0;

  for (let idx = 0; idx < rawMembers.length; idx += 1) {
    if (members.length >= BOTGROUP_MAX_MEMBERS) {
      warnings.push(`群成员数量超过 ${BOTGROUP_MAX_MEMBERS} 位上限，已裁剪多余成员`);
      break;
    }
    const entry = rawMembers[idx];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const rawMode = String(rec.mode ?? "").trim().toLowerCase();
    const rawRole = typeof rec.role === "string" ? rec.role : "specialist";

    if (rawMode === "reuse" || (typeof rec.existingBotId === "string" && rec.existingBotId.trim())) {
      const botId = String(rec.existingBotId ?? rec.botId ?? "").trim();
      const matched = existingBotsById.get(botId);
      if (!matched) {
        if (botId) warnings.push(`已过滤不存在的智能体标识：${botId}`);
        continue;
      }
      if (usedBotIds.has(botId)) continue;
      usedBotIds.add(botId);
      const roleNormalized = normalizeDraftMemberRole(rawRole, hasWorkspace, hasLead);
      hasLead = roleNormalized.hasLead;
      const handle = normalizeDraftHandle(
        typeof rec.handle === "string" ? rec.handle : botId,
        usedHandles,
        `member-${members.length + 1}`,
      );
      const focus = typeof rec.focus === "string" && rec.focus.trim()
        ? rec.focus.replace(/\s+/g, " ").trim().slice(0, 300)
        : (matched.description || matched.name).slice(0, 300);
      members.push({
        mode: "reuse",
        existingBotId: botId,
        role: roleNormalized.role,
        handle,
        focus,
      });
      continue;
    }

    const rawNewBot =
      rec.newBotDraft && typeof rec.newBotDraft === "object" && !Array.isArray(rec.newBotDraft)
        ? (rec.newBotDraft as Record<string, unknown>)
        : undefined;
    if (!rawNewBot) continue;
    if (newBotCount >= maxNewBots) {
      warnings.push(`新建成员数量超过上限（${maxNewBots} 个），已略过多余新建成员`);
      continue;
    }
    newBotCount += 1;
    const roleNormalized = normalizeDraftMemberRole(rawRole, hasWorkspace, hasLead);
    hasLead = roleNormalized.hasLead;
    const handle = normalizeDraftHandle(
      typeof rec.handle === "string" ? rec.handle : `agent-${members.length + 1}`,
      usedHandles,
      `agent-${members.length + 1}`,
    );
    const newBotDraft = normalizeTaskBotAiDraft(
      rawNewBot,
      handle,
      warnings,
      hasWorkspace,
    );
    const focus = typeof rec.focus === "string" && rec.focus.trim()
      ? rec.focus.replace(/\s+/g, " ").trim().slice(0, 300)
      : (newBotDraft.description || newBotDraft.name).slice(0, 300);
    members.push({
      mode: "create",
      role: roleNormalized.role,
      handle,
      focus,
      newBotDraft,
    });
  }

  if (members.length === 0) {
    throw new AiDraftGenerationError(
      "AI 未能生成有效群成员结构，请补充描述后重试。",
      "ai_draft_parse_failed",
      502,
    );
  }
  if (!hasLead) {
    members[0] = { ...members[0]!, role: "lead" };
  }

  return {
    ok: true,
    draft: {
      name: groupName,
      ...(description ? { description } : {}),
      ...(hasWorkspace ? { worktreeMode } : {}),
      ...(guidelines ? { guidelines } : {}),
      members,
    },
    meta: {
      providerConfigId: generated.providerConfigId,
      provider: generated.providerType,
      ...(generated.model ? { model: generated.model } : {}),
      channel: generated.path === "fast" ? "lightweight" : "session",
      durationMs: Math.max(1, Date.now() - startedAt),
      ...(generated.usage ? { usage: generated.usage } : {}),
    },
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

interface CachedCommitEntry {
  expiresAtMs: number;
  response: BotGroupAiCommitResponse;
}

/**
 * 协作群联动创建编排器（Saga 事务 + 5 分钟幂等键）：
 * 1. 前置全量校验（成员上限、Lead 唯一性、工作区合法性、待新建 Bot 字段合规性），尽量避免半途落盘；
 * 2. 依次创建待新建智能体并落盘建群；任意步失败即逆序删除已创建智能体并返回回滚详情；
 * 3. 基于 clientRequestId 实现 5 分钟有界幂等缓存与并发去重，防止弱网重试重复建群或重复建 Bot。
 */
export class BotGroupAiCommitCoordinator {
  private readonly cache = new Map<string, CachedCommitEntry>();
  private readonly inFlight = new Map<string, Promise<BotGroupAiCommitResponse>>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  private pruneExpired(nowMs: number): void {
    for (const [key, entry] of this.cache) {
      if (entry.expiresAtMs <= nowMs) {
        this.cache.delete(key);
      }
    }
    while (this.cache.size >= BOTGROUP_AI_COMMIT_CACHE_MAX_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
    }
  }

  async commit(
    input: CommitBotGroupAiInput,
    deps: {
      taskBotStore: TaskBotStore;
      listGroupsCount: () => Promise<number>;
      createGroup: (groupInput: CreateBotGroupInput) => Promise<BotGroupPublicView>;
      validateWorkspacePath?: (workspacePath: string) => void;
    },
  ): Promise<BotGroupAiCommitResponse> {
    const clientRequestId = typeof input?.clientRequestId === "string"
      ? input.clientRequestId.trim()
      : "";
    if (!clientRequestId || clientRequestId.length > 128) {
      throw new BotGroupValidationError(
        "缺少有效的幂等请求标识 clientRequestId",
        "botgroup_ai_commit_invalid_request",
        400,
      );
    }

    const nowMs = this.now().getTime();
    this.pruneExpired(nowMs);
    const cached = this.cache.get(clientRequestId);
    if (cached && cached.expiresAtMs > nowMs) {
      return cached.response;
    }

    const pending = this.inFlight.get(clientRequestId);
    if (pending) {
      return await pending;
    }

    const execution = this.executeSagaCommit(input, deps)
      .then((response) => {
        const settledAt = this.now().getTime();
        this.pruneExpired(settledAt);
        this.cache.set(clientRequestId, {
          expiresAtMs: settledAt + BOTGROUP_AI_COMMIT_IDEMPOTENCY_TTL_MS,
          response,
        });
        return response;
      })
      .finally(() => {
        this.inFlight.delete(clientRequestId);
      });

    this.inFlight.set(clientRequestId, execution);
    return await execution;
  }

  private async executeSagaCommit(
    input: CommitBotGroupAiInput,
    deps: {
      taskBotStore: TaskBotStore;
      listGroupsCount: () => Promise<number>;
      createGroup: (groupInput: CreateBotGroupInput) => Promise<BotGroupPublicView>;
      validateWorkspacePath?: (workspacePath: string) => void;
    },
  ): Promise<BotGroupAiCommitResponse> {
    const groupRaw = input?.group;
    if (!groupRaw || typeof groupRaw !== "object" || Array.isArray(groupRaw)) {
      throw new BotGroupValidationError("group 字段必填", "botgroup_invalid_json", 400);
    }
    const groupName = typeof groupRaw.name === "string" ? groupRaw.name.trim() : "";
    if (!groupName || groupName.length > 80) {
      throw new BotGroupValidationError("研发群名称必填且不能超过 80 字符", "botgroup_invalid_name", 400);
    }
    const groupWorkspace = typeof groupRaw.workspacePath === "string" && groupRaw.workspacePath.trim()
      ? path.normalize(groupRaw.workspacePath.trim())
      : undefined;
    if (groupWorkspace) {
      deps.validateWorkspacePath?.(groupWorkspace);
    }
    if (groupWorkspace) {
      parseBotGroupWorktreeMode(groupRaw.worktreeMode, "isolated");
    }

    const rawMembers = input?.members;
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

    const createItems = rawMembers.filter((m) => m && m.mode === "create");
    if (createItems.length > BOTGROUP_AI_MAX_NEW_BOTS) {
      throw new BotGroupValidationError(
        `单次最多新建 ${BOTGROUP_AI_MAX_NEW_BOTS} 个智能体`,
        "botgroup_ai_too_many_new_bots",
        400,
      );
    }

    const [groupsCount, existingBots] = await Promise.all([
      deps.listGroupsCount(),
      deps.taskBotStore.listBots(),
    ]);
    if (groupsCount >= BOTGROUP_MAX_GROUPS) {
      throw new BotGroupValidationError(
        `研发群数量已达上限（${BOTGROUP_MAX_GROUPS} 个）`,
        "botgroup_limit_reached",
        409,
      );
    }
    if (existingBots.length + createItems.length > TASKBOT_MAX_BOTS) {
      throw new TaskBotValidationError(
        `智能体数量将超出上限（${TASKBOT_MAX_BOTS}）`,
        "taskbot_capacity_reached",
        409,
      );
    }

    const existingBotsById = new Map(existingBots.map((b) => [b.id.toLowerCase(), b]));
    const seenReuseIds = new Set<string>();
    const seenHandles = new Set<string>();
    let leadCount = 0;

    for (const member of rawMembers) {
      if (!member || (member.mode !== "reuse" && member.mode !== "create")) {
        throw new BotGroupValidationError("成员 mode 仅支持 reuse 或 create", "botgroup_invalid_member", 400);
      }
      const role = parseBotGroupRole(member.role);
      if (role === "lead") leadCount += 1;

      const rawHandle = typeof member.handle === "string" ? member.handle.trim() : "";
      const effectiveHandle = rawHandle
        ? normalizeMemberHandle(rawHandle, "")
        : member.mode === "reuse"
          ? normalizeMemberHandle(undefined, String(member.botId ?? ""))
          : "";
      if (effectiveHandle) {
        const handleKey = effectiveHandle.toLowerCase();
        if (seenHandles.has(handleKey)) {
          throw new BotGroupValidationError(
            `成员 handle "${effectiveHandle}" 重复`,
            "botgroup_duplicate_handle",
            400,
          );
        }
        seenHandles.add(handleKey);
      }

      if (member.mode === "reuse") {
        const botId = String(member.botId ?? "").trim().toLowerCase();
        if (!botId || !existingBotsById.has(botId)) {
          throw new BotGroupValidationError(`找不到要复用的智能体：${member.botId}`, "botgroup_member_not_found", 400);
        }
        if (seenReuseIds.has(botId)) {
          throw new BotGroupValidationError(`成员 ${botId} 重复加入同一个群`, "botgroup_duplicate_member", 400);
        }
        seenReuseIds.add(botId);
      } else {
        const bot = member.bot;
        if (!bot || typeof bot !== "object" || Array.isArray(bot)) {
          throw new BotGroupValidationError("新建成员缺少 bot 配置对象", "botgroup_invalid_member", 400);
        }
        const botName = typeof bot.name === "string" ? bot.name.trim() : "";
        if (!botName || botName.length > 80) {
          throw new TaskBotValidationError("智能体名称不能为空且不超过 80 个字符", "taskbot_invalid_name", 400);
        }
        if (typeof bot.workspacePath === "string" && bot.workspacePath.trim()) {
          deps.validateWorkspacePath?.(path.normalize(bot.workspacePath.trim()));
        }
        parseTaskBotProvider(bot.provider, "codex");
        parseExecutionMode(bot.executionMode, "plan-then-execute");
        parseTaskBotPermissionMode(bot.permissionMode, "auto");
        parseWorktreeMode(bot.worktreeMode, "isolated");
        parseTaskBotTemplate(bot.template, "dev-assistant");
        if (bot.avatar !== undefined) {
          parseTaskBotAvatar(
            bot.avatar,
            defaultAvatarForBot("preview", parseTaskBotTemplate(bot.template, "dev-assistant")),
          );
        }
        if (typeof bot.identity === "string" && Buffer.byteLength(bot.identity, "utf8") > TASKBOT_MAX_IDENTITY_BYTES) {
          throw new TaskBotValidationError("IDENTITY.md 超出大小上限", "taskbot_file_too_large", 400);
        }
        if (typeof bot.soul === "string" && Buffer.byteLength(bot.soul, "utf8") > TASKBOT_MAX_SOUL_BYTES) {
          throw new TaskBotValidationError("SOUL.md 超出大小上限", "taskbot_file_too_large", 400);
        }
      }
    }

    if (leadCount !== 1) {
      throw new BotGroupValidationError(
        "每个研发群必须且只能指定 1 名 Lead 成员",
        "botgroup_lead_required",
        400,
      );
    }

    const createdBots: TaskBotPublicView[] = [];
    const createdBotIds: string[] = [];
    const reusedBotIds: string[] = [];
    const groupMembers: CreateBotGroupInput["members"] = [];

    try {
      for (const member of rawMembers) {
        if (member.mode === "reuse") {
          const canonicalBot = existingBotsById.get(member.botId.trim().toLowerCase())!;
          reusedBotIds.push(canonicalBot.id);
          groupMembers.push({
            botId: canonicalBot.id,
            role: parseBotGroupRole(member.role),
            handle: member.handle ?? canonicalBot.id,
            focus: String(member.focus ?? "").trim().slice(0, 300),
          });
        } else {
          const created = await deps.taskBotStore.createBot(
            {
              ...member.bot,
              ...(member.bot.workspacePath?.trim()
                ? { workspacePath: member.bot.workspacePath.trim() }
                : groupWorkspace
                  ? { workspacePath: groupWorkspace }
                  : {}),
            },
            { validateWorkspacePath: deps.validateWorkspacePath },
          );
          createdBots.push(created.bot);
          createdBotIds.push(created.bot.id);
          groupMembers.push({
            botId: created.bot.id,
            role: parseBotGroupRole(member.role),
            handle: member.handle ?? created.bot.id,
            focus: String(member.focus ?? "").trim().slice(0, 300),
          });
        }
      }

      const group = await deps.createGroup({
        name: groupName,
        description: typeof groupRaw.description === "string" ? groupRaw.description : "",
        ...(groupWorkspace ? { workspacePath: groupWorkspace } : {}),
        ...(groupWorkspace && groupRaw.worktreeMode
          ? { worktreeMode: parseBotGroupWorktreeMode(groupRaw.worktreeMode, "isolated") }
          : {}),
        ...(groupRaw.orchestration ? { orchestration: groupRaw.orchestration } : {}),
        members: groupMembers,
      });

      return {
        ok: true,
        group,
        createdBots,
        reusedBotIds,
      };
    } catch (error) {
      if (createdBotIds.length === 0) {
        throw error;
      }
      const rollbackWarnings: string[] = [];
      for (let i = createdBotIds.length - 1; i >= 0; i -= 1) {
        const botId = createdBotIds[i]!;
        try {
          await deps.taskBotStore.deleteBot(botId);
        } catch (rollbackErr) {
          rollbackWarnings.push(
            `${botId}: ${rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)}`,
          );
        }
      }

      const code =
        error instanceof BotGroupValidationError || error instanceof TaskBotValidationError
          ? error.code
          : "botgroup_ai_commit_failed";
      const statusCode =
        error instanceof BotGroupValidationError || error instanceof TaskBotValidationError
          ? error.statusCode
          : 500;
      const message = error instanceof Error ? error.message : "联动建群失败";

      throw new BotGroupAiCommitError({
        message,
        code,
        statusCode,
        rolledBack: rollbackWarnings.length === 0,
        partialCreatedBotIds: [...createdBotIds],
        rollbackWarnings,
      });
    }
  }
}
