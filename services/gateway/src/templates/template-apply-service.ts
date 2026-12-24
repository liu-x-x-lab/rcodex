import path from "node:path";
import type { BotGroupService } from "../botgroup/botgroup-service.js";
import type { BotGroupStore } from "../botgroup/botgroup-store.js";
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
} from "../botgroup/botgroup-types.js";
import {
  isProviderRuntimeEnabled,
  providerTypeToSessionProvider,
  type StoredProviderConfig,
} from "../provider-config.js";
import type { SessionProvider, SessionReasoningEffort } from "../session.js";
import {
  listAvailableTaskBotSkills,
  type TaskBotAvailableSkill,
  type TaskBotSkillBinding,
} from "../taskbot-skills.js";
import type { TaskBotStore } from "../taskbot-store.js";
import {
  assertValidBotId,
  parseTaskBotProvider,
  TASKBOT_MAX_BOTS,
  TaskBotValidationError,
  type CreateTaskBotInput,
  type TaskBotAvatarConfig,
  type TaskBotPublicView,
} from "../taskbot-types.js";
import {
  buildBlueprintDraftFromGroup,
  buildRoleTemplateDraftFromBot,
  classifyBotKnowledgeOptions,
  redactTemplateSensitivity,
  scanTemplateSensitivity,
  selectKnowledgeFilesWithinBudget,
  type AvailableTemplateKnowledgeOption,
} from "./template-sanitizer.js";
import type { TemplateStore } from "./template-store.js";
import {
  assertValidTemplateId,
  TEMPLATE_APPLY_CACHE_MAX_ENTRIES,
  TEMPLATE_APPLY_IDEMPOTENCY_TTL_MS,
  TEMPLATE_MAX_KNOWLEDGE_FILES,
  TemplateValidationError,
  type OrgBlueprint,
  type OrgBlueprintInput,
  type OrgBlueprintMemberSpec,
  type RoleTemplate,
  type RoleTemplateInput,
  type SanitizationFinding,
  type TemplateKnowledgeFile,
} from "./template-types.js";

export interface TemplateModelSelectionInput {
  provider: SessionProvider;
  providerConfigId?: string;
  model?: string;
  reasoningEffort?: SessionReasoningEffort | null;
}

export interface ApplyOrgBlueprintInput {
  clientRequestId?: string;
  groupName: string;
  description?: string;
  workspacePath?: string;
  worktreeMode?: BotGroupWorktreeMode;
  reuseExistingStrategy?: "reuse" | "create_new";
  defaultModelSelection?: TemplateModelSelectionInput;
  selectedMembers?: Array<{
    memberKey: string;
    enabled?: boolean;
    reuseBotId?: string;
    role?: BotGroupRole;
    handle?: string;
    modelSelection?: TemplateModelSelectionInput;
  }>;
}

export interface ApplyOrgBlueprintResult {
  ok: true;
  group: BotGroupPublicView;
  createdBots: TaskBotPublicView[];
  reusedBotIds: string[];
  missingSkills: Array<{ skillName: string; memberHandles: string[] }>;
  warnings: string[];
}

export interface TemplateProviderAccess {
  list: () => StoredProviderConfig[];
  get: (id: string) => StoredProviderConfig | undefined;
}

export interface TemplateApplyServiceDeps {
  templateStore: TemplateStore;
  taskBotStore: TaskBotStore;
  botGroupStore: BotGroupStore;
  createGroup: (input: CreateBotGroupInput) => Promise<BotGroupPublicView>;
  providers: TemplateProviderAccess;
  listAvailableSkills?: () => Promise<TaskBotAvailableSkill[]>;
  refreshBotHeartbeat?: (botId: string) => Promise<void>;
  validateWorkspacePath?: (workspacePath: string) => void;
  now?: () => Date;
}

interface CachedApplyEntry {
  expiresAtMs: number;
  response: ApplyOrgBlueprintResult;
}

function buildSkillCatalogLookup(
  catalog: readonly TaskBotAvailableSkill[],
): Map<string, TaskBotAvailableSkill> {
  const byKey = new Map<string, TaskBotAvailableSkill>();
  for (const item of catalog) {
    const idKey = item.id.trim().toLowerCase();
    const nameKey = item.name.trim().toLowerCase();
    if (idKey && !byKey.has(idKey)) byKey.set(idKey, item);
    if (nameKey && !byKey.has(nameKey)) byKey.set(nameKey, item);
  }
  return byKey;
}

function softResolveSkills(
  recommendedSkills: readonly string[],
  catalogLookup: ReadonlyMap<string, TaskBotAvailableSkill>,
): { bindings: TaskBotSkillBinding[]; missing: string[] } {
  const bindings: TaskBotSkillBinding[] = [];
  const missing: string[] = [];
  const seenSkillIds = new Set<string>();
  for (const rawName of recommendedSkills) {
    const key = rawName.trim().toLowerCase();
    if (!key) continue;
    const matched = catalogLookup.get(key);
    if (matched) {
      const canonicalKey = matched.id.toLowerCase();
      if (!seenSkillIds.has(canonicalKey)) {
        seenSkillIds.add(canonicalKey);
        bindings.push({
          id: matched.id,
          name: matched.name,
          ...(matched.description ? { description: matched.description } : {}),
          path: matched.path,
        });
      }
    } else {
      missing.push(rawName);
    }
  }
  return { bindings, missing };
}

function normalizeExplicitModelSelection(
  raw: unknown,
): TemplateModelSelectionInput | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.provider !== "string" || !obj.provider.trim()) return undefined;
  const provider = parseTaskBotProvider(obj.provider);
  const providerConfigId = typeof obj.providerConfigId === "string" && obj.providerConfigId.trim()
    ? obj.providerConfigId.trim().slice(0, 160)
    : undefined;
  const model = typeof obj.model === "string" && obj.model.trim()
    ? obj.model.trim().slice(0, 160)
    : undefined;
  const reasoningEffort = obj.reasoningEffort === null
    ? null
    : typeof obj.reasoningEffort === "string" && obj.reasoningEffort.trim()
      ? (obj.reasoningEffort.trim() as SessionReasoningEffort)
      : undefined;
  return {
    provider,
    ...(providerConfigId ? { providerConfigId } : {}),
    ...(model ? { model } : {}),
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
  };
}

function resolveDefaultModelFromProviders(
  providers: readonly StoredProviderConfig[],
): TemplateModelSelectionInput | undefined {
  const enabled = providers
    .filter((item) => isProviderRuntimeEnabled(item))
    .slice()
    .sort((a, b) => a.order - b.order);
  if (enabled.length === 0) return undefined;

  // 优先选择已配置 defaultModel 或 models[0] 的可用模型源，再退回其他内置免列表模型源（如 CLI 引擎）。
  const withExplicitModel = enabled.find(
    (item) => item.defaultModel.trim().length > 0 || item.models.length > 0,
  );
  const chosen = withExplicitModel ?? enabled[0]!;
  const chosenModel = chosen.defaultModel.trim() || chosen.models[0]?.trim() || undefined;
  return {
    provider: providerTypeToSessionProvider(chosen.type),
    providerConfigId: chosen.id,
    ...(chosenModel ? { model: chosenModel } : {}),
  };
}

/**
 * 模板库编排服务：
 * - 另存为角色模板 / 组织蓝图（严格白名单提取 + 脱敏预检）；
 * - 蓝图成员可复用智能体预匹配；
 * - 一键从组织蓝图原子建群（容量预检、模型自动映射、Skill 软降级、幂等缓存与孤儿回滚）；
 * - 支持 POST /taskbots 传入 roleTemplateId 兼容创建。
 */
export class TemplateApplyService {
  private readonly now: () => Date;
  private readonly listSkillsImpl: () => Promise<TaskBotAvailableSkill[]>;
  private readonly applyCache = new Map<string, CachedApplyEntry>();
  private readonly applyInFlight = new Map<string, Promise<ApplyOrgBlueprintResult>>();

  constructor(private readonly deps: TemplateApplyServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.listSkillsImpl = deps.listAvailableSkills ?? (() => listAvailableTaskBotSkills());
  }

  private async listSkillsSafe(): Promise<TaskBotAvailableSkill[]> {
    return await this.listSkillsImpl().catch(() => [] as TaskBotAvailableSkill[]);
  }

  private pruneApplyCache(nowMs: number): void {
    for (const [key, entry] of this.applyCache) {
      if (entry.expiresAtMs <= nowMs) {
        this.applyCache.delete(key);
      }
    }
    while (this.applyCache.size >= TEMPLATE_APPLY_CACHE_MAX_ENTRIES) {
      const oldestKey = this.applyCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.applyCache.delete(oldestKey);
    }
  }

  async getBlueprintDetailWithReusableBots(rawId: string): Promise<{
    blueprint: OrgBlueprint;
    reusableBots: Record<string, { botId: string; name: string; avatar: TaskBotAvatarConfig }>;
  }> {
    const [blueprint, existingBots] = await Promise.all([
      this.deps.templateStore.requireBlueprint(rawId),
      this.deps.taskBotStore.listBots(),
    ]);
    const reusableBots: Record<string, { botId: string; name: string; avatar: TaskBotAvatarConfig }> = {};
    const assignedBotIds = new Set<string>();

    for (const member of blueprint.members) {
      if (!member.roleTemplateId) continue;
      const matched = existingBots.find(
        (bot) =>
          bot.enabled
          && bot.sourceTemplateId === member.roleTemplateId
          && !assignedBotIds.has(bot.id),
      );
      if (matched) {
        assignedBotIds.add(matched.id);
        reusableBots[member.memberKey] = {
          botId: matched.id,
          name: matched.name,
          avatar: matched.avatar,
        };
      }
    }

    return { blueprint, reusableBots };
  }

  async saveRoleFromBot(rawBody: unknown): Promise<{
    ok: true;
    dryRun: boolean;
    draft?: RoleTemplateInput;
    role?: RoleTemplate;
    findings: SanitizationFinding[];
    strippedFields?: string[];
    availableKnowledgeFiles?: AvailableTemplateKnowledgeOption[];
  }> {
    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
      throw new TemplateValidationError("请求体必须为 JSON 对象", "template_invalid_json", 400);
    }
    const body = rawBody as Record<string, unknown>;
    const rawBotId = typeof body.botId === "string" ? body.botId.trim() : "";
    if (!rawBotId) {
      throw new TemplateValidationError("缺少必填参数 botId", "template_invalid_request", 400);
    }
    const botId = assertValidBotId(rawBotId);
    const bot = await this.deps.taskBotStore.requireBot(botId);

    const dryRun = body.dryRun === true;
    const autoRedact = body.autoRedact === true;
    const acknowledgeWarnings = body.acknowledgeWarnings === true;
    const includeKnowledgePaths = Array.isArray(body.includeKnowledgePaths)
      ? body.includeKnowledgePaths.filter((item): item is string => typeof item === "string")
      : undefined;
    const overrides =
      body.overrides && typeof body.overrides === "object" && !Array.isArray(body.overrides)
        ? (body.overrides as Partial<RoleTemplateInput>)
        : undefined;

    const [coreFiles, knowledgeMetaList] = await Promise.all([
      this.deps.taskBotStore.readCoreFiles(bot.id),
      this.deps.taskBotStore.listKnowledgeFiles(bot.id),
    ]);
    const availableKnowledgeFiles = classifyBotKnowledgeOptions(knowledgeMetaList);

    let loadedKnowledgeFiles: TemplateKnowledgeFile[] = [];
    if (!overrides?.knowledgeFiles) {
      const selectableSet = new Set(
        availableKnowledgeFiles.filter((f) => f.selectable).map((f) => f.path),
      );
      const targetPaths = includeKnowledgePaths
        ? includeKnowledgePaths.filter((p) => selectableSet.has(p)).slice(0, TEMPLATE_MAX_KNOWLEDGE_FILES)
        : availableKnowledgeFiles
            .filter((f) => f.selectable && f.path.toLowerCase() !== "readme.md")
            .slice(0, TEMPLATE_MAX_KNOWLEDGE_FILES)
            .map((f) => f.path);

      const readResults = await Promise.all(
        targetPaths.map((relPath) =>
          this.deps.taskBotStore.readKnowledgeFile(bot.id, relPath).catch(() => undefined),
        ),
      );
      loadedKnowledgeFiles = selectKnowledgeFilesWithinBudget(
        readResults
          .filter((item): item is { path: string; content: string; sizeBytes: number } => Boolean(item))
          .map((item) => ({ path: item.path, content: item.content })),
      );
    }

    const { draft: rawDraft, strippedFields } = buildRoleTemplateDraftFromBot({
      bot,
      identity: coreFiles.identity,
      soul: coreFiles.soul,
      knowledgeFiles: loadedKnowledgeFiles,
      overrides,
    });

    const draft = autoRedact ? redactTemplateSensitivity(rawDraft) : rawDraft;
    const findings = scanTemplateSensitivity(draft);

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        draft,
        findings,
        strippedFields,
        availableKnowledgeFiles,
      };
    }

    const saved = await this.deps.templateStore.createRole(draft, { acknowledgeWarnings });
    return {
      ok: true,
      dryRun: false,
      role: saved.role,
      findings: saved.findings,
    };
  }

  async saveBlueprintFromGroup(rawBody: unknown): Promise<{
    ok: true;
    dryRun: boolean;
    draft?: OrgBlueprintInput;
    blueprint?: OrgBlueprint;
    findings: SanitizationFinding[];
    strippedFields?: string[];
  }> {
    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
      throw new TemplateValidationError("请求体必须为 JSON 对象", "template_invalid_json", 400);
    }
    const body = rawBody as Record<string, unknown>;
    const rawGroupId = typeof body.groupId === "string" ? body.groupId.trim() : "";
    if (!rawGroupId) {
      throw new TemplateValidationError("缺少必填参数 groupId", "template_invalid_request", 400);
    }
    const group = await this.deps.botGroupStore.getGroup(rawGroupId);
    if (!group) {
      throw new BotGroupValidationError("找不到指定的协作群", "botgroup_not_found", 404);
    }

    const dryRun = body.dryRun === true;
    const autoRedact = body.autoRedact === true;
    const acknowledgeWarnings = body.acknowledgeWarnings === true;
    const includeKnowledge = body.includeKnowledge === true;
    const overrides =
      body.overrides && typeof body.overrides === "object" && !Array.isArray(body.overrides)
        ? (body.overrides as Partial<OrgBlueprintInput>)
        : undefined;

    const memberEntries: Array<{
      bot: NonNullable<Awaited<ReturnType<TaskBotStore["getBot"]>>>;
      role: BotGroupRole;
      handle: string;
      focus: string;
      identity: string;
      soul: string;
      knowledgeFiles: TemplateKnowledgeFile[];
    }> = [];

    for (const member of group.members) {
      const bot = await this.deps.taskBotStore.getBot(member.botId);
      if (!bot) continue;
      const coreFiles = await this.deps.taskBotStore.readCoreFiles(bot.id);
      let knowledgeFiles: TemplateKnowledgeFile[] = [];
      if (includeKnowledge) {
        const metaList = await this.deps.taskBotStore.listKnowledgeFiles(bot.id);
        const options = classifyBotKnowledgeOptions(metaList)
          .filter((f) => f.selectable && f.path.toLowerCase() !== "readme.md")
          .slice(0, TEMPLATE_MAX_KNOWLEDGE_FILES);
        const loaded = await Promise.all(
          options.map((f) => this.deps.taskBotStore.readKnowledgeFile(bot.id, f.path).catch(() => undefined)),
        );
        knowledgeFiles = selectKnowledgeFilesWithinBudget(
          loaded
            .filter((item): item is { path: string; content: string; sizeBytes: number } => Boolean(item))
            .map((item) => ({ path: item.path, content: item.content })),
        );
      }
      memberEntries.push({
        bot,
        role: member.role,
        handle: member.handle,
        focus: member.focus,
        identity: coreFiles.identity,
        soul: coreFiles.soul,
        knowledgeFiles,
      });
    }

    if (memberEntries.length === 0) {
      throw new TemplateValidationError(
        "该协作群没有可用的有效成员，无法另存为蓝图",
        "template_members_required",
        400,
      );
    }

    const { draft: rawDraft, strippedFields } = buildBlueprintDraftFromGroup({
      group,
      members: memberEntries,
      overrides,
    });

    const draft = autoRedact ? redactTemplateSensitivity(rawDraft) : rawDraft;
    const findings = scanTemplateSensitivity(draft);

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        draft,
        findings,
        strippedFields,
      };
    }

    const saved = await this.deps.templateStore.createBlueprint(draft, { acknowledgeWarnings });
    return {
      ok: true,
      dryRun: false,
      blueprint: saved.blueprint,
      findings: saved.findings,
    };
  }

  async prepareTaskBotInputFromRoleTemplate(
    rawInput: CreateTaskBotInput,
  ): Promise<{ input: CreateTaskBotInput; missingSkills: string[] }> {
    const rawId = typeof rawInput.roleTemplateId === "string" ? rawInput.roleTemplateId.trim() : "";
    const role = await this.deps.templateStore.requireRole(assertValidTemplateId(rawId));
    const catalog = await this.listSkillsSafe();
    const lookup = buildSkillCatalogLookup(catalog);
    const { bindings, missing } = softResolveSkills(role.recommendedSkills, lookup);

    const resolvedInput: CreateTaskBotInput = {
      ...rawInput,
      sourceTemplateId: role.id,
      description: rawInput.description !== undefined ? rawInput.description : role.description,
      avatar: rawInput.avatar !== undefined ? rawInput.avatar : role.avatar,
      executionMode: rawInput.executionMode ?? role.executionMode,
      permissionMode: rawInput.permissionMode ?? role.permissionMode,
      worktreeMode: rawInput.worktreeMode ?? role.worktreeMode,
      identity: typeof rawInput.identity === "string" && rawInput.identity.trim() ? rawInput.identity : role.identity,
      soul: typeof rawInput.soul === "string" && rawInput.soul.trim() ? rawInput.soul : role.soul,
      skills: rawInput.skills !== undefined ? rawInput.skills : bindings,
      knowledgeFiles: rawInput.knowledgeFiles !== undefined ? rawInput.knowledgeFiles : role.knowledgeFiles,
    };

    return {
      input: resolvedInput,
      missingSkills: rawInput.skills !== undefined ? [] : missing,
    };
  }

  // 社区角色只接收本机显式指定的工作区与模型，远端不能授予全权限。
  async applyMarketRole(role: Omit<RoleTemplate, "source" | "readonly" | "schemaVersion" | "createdAt" | "updatedAt" | "knowledgeFileCount">, body: Record<string, unknown>) {
    const { bindings, missing } = softResolveSkills(role.recommendedSkills, buildSkillCatalogLookup(await this.listSkillsSafe()));
    const selection = normalizeExplicitModelSelection(body.defaultModelSelection ?? body);
    const created = await this.deps.taskBotStore.createBot({
      name: typeof body.name === "string" ? body.name : role.name,
      sourceTemplateId: role.id, description: role.description, avatar: role.avatar,
      identity: role.identity, soul: role.soul, knowledgeFiles: role.knowledgeFiles,
      executionMode: role.executionMode, permissionMode: "ask", worktreeMode: "isolated",
      skills: bindings, ...selection,
      ...(typeof body.workspacePath === "string" ? { workspacePath: body.workspacePath } : {}),
    }, { validateWorkspacePath: this.deps.validateWorkspacePath });
    // 创建已提交，心跳刷新失败不能让调用方误判为未创建并重试。
    await this.deps.refreshBotHeartbeat?.(created.bot.id).catch(() => console.warn("社区角色已创建，心跳刷新失败"));
    return { ok: true, bot: created.bot, missingSkills: missing };
  }

  async applyBlueprint(
    rawBlueprintId: string,
    rawBody: unknown,
    snapshot?: Pick<OrgBlueprint, "id" | "description" | "members" | "orchestration" | "requiresWorkspace" | "defaultWorktreeMode">,
  ): Promise<ApplyOrgBlueprintResult> {
    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
      throw new TemplateValidationError("请求体必须为 JSON 对象", "template_invalid_json", 400);
    }
    const body = rawBody as Record<string, unknown>;
    const clientRequestId = typeof body.clientRequestId === "string" ? body.clientRequestId.trim() : "";
    if (clientRequestId.length > 128) {
      throw new TemplateValidationError("clientRequestId 长度不能超过 128 字符", "template_invalid_request", 400);
    }

    const blueprintId = assertValidTemplateId(rawBlueprintId);
    const cacheKey = clientRequestId ? `${snapshot ? "market:" : ""}${blueprintId}:${clientRequestId}` : "";

    if (cacheKey) {
      const nowMs = this.now().getTime();
      this.pruneApplyCache(nowMs);
      const cached = this.applyCache.get(cacheKey);
      if (cached && cached.expiresAtMs > nowMs) {
        return cached.response;
      }
      const inFlight = this.applyInFlight.get(cacheKey);
      if (inFlight) {
        return await inFlight;
      }
    }

    const execPromise = this.executeApplyBlueprint(blueprintId, body, snapshot);
    if (!cacheKey) {
      return await execPromise;
    }

    const wrapped = execPromise
      .then((result) => {
        const settledMs = this.now().getTime();
        this.pruneApplyCache(settledMs);
        this.applyCache.set(cacheKey, {
          expiresAtMs: settledMs + TEMPLATE_APPLY_IDEMPOTENCY_TTL_MS,
          response: result,
        });
        return result;
      })
      .finally(() => {
        this.applyInFlight.delete(cacheKey);
      });
    this.applyInFlight.set(cacheKey, wrapped);
    return await wrapped;
  }

  private async executeApplyBlueprint(
    blueprintId: string,
    body: Record<string, unknown>,
    snapshot?: Parameters<TemplateApplyService["applyBlueprint"]>[2],
  ): Promise<ApplyOrgBlueprintResult> {
    const blueprint = snapshot ?? await this.deps.templateStore.requireBlueprint(blueprintId);

    const groupName = typeof body.groupName === "string" ? body.groupName.replace(/\s+/g, " ").trim() : "";
    if (!groupName || groupName.length > 80) {
      throw new TemplateValidationError("协作群名称不能为空且不超过 80 字", "template_invalid_name", 400);
    }

    const description = typeof body.description === "string"
      ? body.description.trim().slice(0, 500)
      : blueprint.description;

    const rawWorkspace = typeof body.workspacePath === "string" ? body.workspacePath.trim() : "";
    const workspacePath = rawWorkspace ? path.normalize(rawWorkspace) : undefined;
    if (workspacePath) {
      this.deps.validateWorkspacePath?.(workspacePath);
    }
    const worktreeMode = workspacePath
      ? parseBotGroupWorktreeMode(body.worktreeMode, blueprint.defaultWorktreeMode)
      : undefined;

    const reuseExistingStrategy: "reuse" | "create_new" =
      body.reuseExistingStrategy === "create_new" ? "create_new" : "reuse";
    const defaultModelSelection = normalizeExplicitModelSelection(body.defaultModelSelection);

    const selectedByKey = new Map<
      string,
      {
        enabled: boolean;
        reuseBotId?: string;
        role?: BotGroupRole;
        handle?: string;
        modelSelection?: TemplateModelSelectionInput;
      }
    >();
    if (Array.isArray(body.selectedMembers)) {
      for (const item of body.selectedMembers) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const rec = item as Record<string, unknown>;
        const key = typeof rec.memberKey === "string" ? rec.memberKey.trim().toLowerCase() : "";
        if (!key) continue;
        selectedByKey.set(key, {
          enabled: rec.enabled !== false,
          ...(typeof rec.reuseBotId === "string" && rec.reuseBotId.trim()
            ? { reuseBotId: assertValidBotId(rec.reuseBotId) }
            : {}),
          ...(rec.role !== undefined ? { role: parseBotGroupRole(rec.role) } : {}),
          ...(typeof rec.handle === "string" && rec.handle.trim() ? { handle: rec.handle.trim() } : {}),
          modelSelection: normalizeExplicitModelSelection(rec.modelSelection),
        });
      }
    }

    type PlannedMember =
      | {
          mode: "reuse";
          botId: string;
          role: BotGroupRole;
          handle: string;
          focus: string;
        }
      | {
          mode: "create";
          spec: OrgBlueprintMemberSpec;
          role: BotGroupRole;
          handle: string;
          focus: string;
          modelSelection: TemplateModelSelectionInput;
          skills: TaskBotSkillBinding[];
        };

    const [existingGroups, existingBots, skillCatalog] = await Promise.all([
      this.deps.botGroupStore.listGroups(),
      this.deps.taskBotStore.listBots(),
      this.listSkillsSafe(),
    ]);

    if (existingGroups.length >= BOTGROUP_MAX_GROUPS) {
      throw new BotGroupValidationError(
        `研发群数量已达上限（${BOTGROUP_MAX_GROUPS} 个）`,
        "botgroup_limit_reached",
        409,
      );
    }

    const existingBotsById = new Map(existingBots.map((b) => [b.id.toLowerCase(), b]));
    const skillLookup = buildSkillCatalogLookup(skillCatalog);
    const providerFallbackModel = resolveDefaultModelFromProviders(this.deps.providers.list());

    const activeSpecEntries: Array<{
      spec: OrgBlueprintMemberSpec;
      override?: {
        enabled: boolean;
        reuseBotId?: string;
        role?: BotGroupRole;
        handle?: string;
        modelSelection?: TemplateModelSelectionInput;
      };
    }> = [];

    for (const member of blueprint.members) {
      const override = selectedByKey.get(member.memberKey.toLowerCase());
      if (selectedByKey.size > 0 && override && !override.enabled) {
        continue;
      }
      if (selectedByKey.size > 0 && !override) {
        // 如果前端明确传入了 selectedMembers 清单但未列出该成员，则按未启用处理。
        continue;
      }
      activeSpecEntries.push({ spec: member, override });
    }

    if (activeSpecEntries.length === 0) {
      throw new TemplateValidationError("至少需要启用 1 名成员才能创建协作群", "template_members_required", 400);
    }
    if (activeSpecEntries.length > BOTGROUP_MAX_MEMBERS) {
      throw new TemplateValidationError(
        `单个协作群最多包含 ${BOTGROUP_MAX_MEMBERS} 名成员`,
        "template_too_many_members",
        400,
      );
    }

    const plannedMembers: PlannedMember[] = [];
    const usedReuseBotIds = new Set<string>();
    const usedHandles = new Set<string>();
    const missingSkillsByName = new Map<string, Set<string>>();
    let leadCount = 0;
    let createCount = 0;

    for (const { spec, override } of activeSpecEntries) {
      const role = override?.role ?? spec.role;
      if (role === "lead") leadCount += 1;

      let handle = normalizeMemberHandle(override?.handle ?? spec.handle, spec.memberKey);
      if (usedHandles.has(handle.toLowerCase())) {
        let suffix = 2;
        while (usedHandles.has(`${handle.slice(0, 20)}-${suffix}`.toLowerCase())) {
          suffix += 1;
        }
        handle = `${handle.slice(0, 20)}-${suffix}`;
      }
      usedHandles.add(handle.toLowerCase());

      let matchedReuseBot: TaskBotPublicView | undefined;
      if (override?.reuseBotId) {
        const candidate = existingBotsById.get(override.reuseBotId.toLowerCase());
        if (!candidate) {
          throw new BotGroupValidationError(
            `找不到指定复用的智能体：${override.reuseBotId}`,
            "botgroup_member_not_found",
            404,
          );
        }
        if (usedReuseBotIds.has(candidate.id)) {
          throw new BotGroupValidationError(
            `智能体 ${candidate.id} 不能在同一个群重复复用`,
            "botgroup_duplicate_member",
            400,
          );
        }
        matchedReuseBot = candidate;
      } else if (reuseExistingStrategy === "reuse" && spec.roleTemplateId) {
        matchedReuseBot = existingBots.find(
          (bot) =>
            bot.enabled
            && bot.sourceTemplateId === spec.roleTemplateId
            && !usedReuseBotIds.has(bot.id),
        );
      }

      if (matchedReuseBot) {
        usedReuseBotIds.add(matchedReuseBot.id);
        plannedMembers.push({
          mode: "reuse",
          botId: matchedReuseBot.id,
          role,
          handle,
          focus: spec.focus,
        });
        continue;
      }

      createCount += 1;
      const modelSelection =
        override?.modelSelection
        ?? defaultModelSelection
        ?? providerFallbackModel;
      if (!modelSelection) {
        throw new TemplateValidationError(
          "当前没有可用的模型引擎配置，请先前往模型设置页启用至少一个模型源",
          "template_no_available_provider",
          409,
        );
      }

      const { bindings, missing } = softResolveSkills(spec.recommendedSkills, skillLookup);
      for (const missingSkill of missing) {
        let set = missingSkillsByName.get(missingSkill);
        if (!set) {
          set = new Set<string>();
          missingSkillsByName.set(missingSkill, set);
        }
        set.add(handle);
      }

      plannedMembers.push({
        mode: "create",
        spec,
        role,
        handle,
        focus: spec.focus,
        modelSelection,
        skills: bindings,
      });
    }

    if (leadCount !== 1) {
      throw new TemplateValidationError(
        "每个协作群必须且只能指定 1 名 Lead 成员",
        "template_lead_required",
        400,
      );
    }

    if (existingBots.length + createCount > TASKBOT_MAX_BOTS) {
      throw new TaskBotValidationError(
        `智能体数量将超出上限（${TASKBOT_MAX_BOTS}）`,
        "taskbot_capacity_reached",
        409,
      );
    }

    const createdBots: TaskBotPublicView[] = [];
    const createdBotIds: string[] = [];
    const reusedBotIds: string[] = [];
    const groupMembers: CreateBotGroupInput["members"] = [];

    try {
      for (const item of plannedMembers) {
        if (item.mode === "reuse") {
          reusedBotIds.push(item.botId);
          groupMembers.push({
            botId: item.botId,
            role: item.role,
            handle: item.handle,
            focus: item.focus,
          });
          continue;
        }

        const created = await this.deps.taskBotStore.createBot(
          {
            name: item.spec.name,
            description: item.spec.description,
            avatar: item.spec.avatar,
            ...(item.spec.roleTemplateId ? { sourceTemplateId: item.spec.roleTemplateId } : {}),
            executionMode: item.spec.executionMode,
            permissionMode: item.spec.permissionMode,
            worktreeMode: item.spec.worktreeMode,
            ...(workspacePath ? { workspacePath } : {}),
            skills: item.skills,
            provider: item.modelSelection.provider,
            ...(item.modelSelection.providerConfigId ? { providerConfigId: item.modelSelection.providerConfigId } : {}),
            ...(item.modelSelection.model ? { model: item.modelSelection.model } : {}),
            ...(item.modelSelection.reasoningEffort !== undefined
              ? { reasoningEffort: item.modelSelection.reasoningEffort }
              : {}),
            identity: item.spec.identity,
            soul: item.spec.soul,
            knowledgeFiles: item.spec.knowledgeFiles,
          },
          { validateWorkspacePath: this.deps.validateWorkspacePath },
        );
        createdBots.push(created.bot);
        createdBotIds.push(created.bot.id);
        groupMembers.push({
          botId: created.bot.id,
          role: item.role,
          handle: item.handle,
          focus: item.focus,
        });
      }

      const group = await this.deps.createGroup({
        name: groupName,
        description,
        sourceBlueprintId: blueprint.id,
        ...(workspacePath ? { workspacePath, worktreeMode } : {}),
        orchestration: {
          autonomousEnabled: blueprint.orchestration.autonomousEnabled,
          maxAutonomousHops: blueprint.orchestration.maxAutonomousHops,
          ...(blueprint.orchestration.guidelines ? { guidelines: blueprint.orchestration.guidelines } : {}),
        },
        members: groupMembers,
      });

      for (const botId of createdBotIds) {
        await this.deps.refreshBotHeartbeat?.(botId).catch(() => undefined);
      }

      const missingSkills = [...missingSkillsByName.entries()].map(([skillName, handles]) => ({
        skillName,
        memberHandles: [...handles],
      }));

      const warnings: string[] = [];
      if (!workspacePath && blueprint.requiresWorkspace) {
        warnings.push("未绑定代码仓库目录，已按非代码目录协作模式建群，后续可在群设置中补充工作目录。");
      }
      if (missingSkills.length > 0) {
        warnings.push(
          `部分成员推荐技能在本机未安装，已自动降级跳过：${missingSkills.map((s) => s.skillName).join("、")}`,
        );
      }

      return {
        ok: true,
        group,
        createdBots,
        reusedBotIds,
        missingSkills,
        warnings,
      };
    } catch (error) {
      if (createdBotIds.length === 0) {
        throw error;
      }
      const rollbackWarnings: string[] = [];
      for (let i = createdBotIds.length - 1; i >= 0; i -= 1) {
        const botId = createdBotIds[i]!;
        try {
          await this.deps.taskBotStore.deleteBot(botId);
        } catch (rollbackError) {
          rollbackWarnings.push(
            `${botId}: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`,
          );
        }
      }

      const code =
        error instanceof TemplateValidationError
        || error instanceof BotGroupValidationError
        || error instanceof TaskBotValidationError
          ? error.code
          : "template_apply_failed";
      const statusCode =
        error instanceof TemplateValidationError
        || error instanceof BotGroupValidationError
        || error instanceof TaskBotValidationError
          ? error.statusCode
          : 500;
      const message = error instanceof Error ? error.message : "从蓝图一键建群失败";

      throw new TemplateValidationError(message, code, statusCode, {
        rolledBack: rollbackWarnings.length === 0,
        partialCreatedBotIds: [...createdBotIds],
        rollbackWarnings,
      });
    }
  }
}
