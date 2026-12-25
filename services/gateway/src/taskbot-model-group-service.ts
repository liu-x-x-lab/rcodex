import { createHash, randomBytes } from "node:crypto";
import { isProviderRuntimeEnabled, providerTypeRequiresApiKey, providerTypeToSessionProvider, type StoredProviderConfig } from "./provider-config.js";
import { resolveModelReasoning } from "./model-reasoning-policy.js";
import { resolveProviderModelForStart } from "./provider-model-resolution.js";
import { parseTaskBotProvider, TaskBotValidationError, type TaskBotConfig, type TaskBotPublicView, type UpdateTaskBotInput } from "./taskbot-types.js";
import type { TaskBotStoreChangeNotice } from "./taskbot-store.js";
import { TaskBotStore, type TaskBotModelGroupResolution } from "./taskbot-store.js";
import { TaskBotModelGroupStore } from "./taskbot-model-group-store.js";
import {
  dedupeRecentSwitches,
  modelSpecEqual,
  TASKBOT_MAX_MODEL_GROUPS,
  TASKBOT_MODEL_GROUP_BATCH_MAX_BOTS,
  TASKBOT_MODEL_GROUP_BATCH_MAX_GROUPS,
  TASKBOT_MODEL_GROUP_IDEMPOTENCY_MAX_ENTRIES,
  TASKBOT_MODEL_GROUP_IDEMPOTENCY_TTL_MS,
  TASKBOT_MODEL_GROUP_MAX_DESC_CHARS,
  TASKBOT_MODEL_GROUP_MAX_NAME_CHARS,
  type ModelGroupBatchSwitchConflict,
  type ModelGroupBatchSwitchInput,
  type ModelGroupBatchSwitchItemInput,
  type ModelGroupBatchSwitchItemResult,
  type ModelGroupBatchSwitchResponse,
  type ModelGroupCreateInput,
  type ModelGroupMemberInput,
  type ModelGroupMutationResult,
  type ModelGroupPatchInput,
  type ModelGroupProviderHealth,
  type ModelGroupSwitchInput,
  type SwitchImpactBotItem,
  type SwitchImpactSummary,
  type TaskBotModelGroup,
  type TaskBotModelGroupPublicView,
  type TaskBotModelSpec,
} from "./taskbot-model-group-types.js";

export class ModelGroupConflictError extends TaskBotValidationError {
  readonly details: Record<string, unknown>;

  constructor(message: string, code: string, statusCode: number, details: Record<string, unknown>) {
    super(message, code, statusCode);
    this.name = "ModelGroupConflictError";
    this.details = details;
  }
}

export interface TaskBotModelGroupProviderAccess {
  getStored(id: string): StoredProviderConfig | undefined;
}

export interface TaskBotModelGroupRuntimeAccess {
  isBotRunning?: (botId: string) => boolean;
  isBotGroupRunning?: (botId: string) => boolean;
}

export type TaskBotModelReasoningSupportChecker = (
  provider: TaskBotModelSpec["provider"],
  model: string | undefined,
  reasoningEffort: string,
  providerConfigId?: string,
) => boolean | Promise<boolean>;

function uniqueBotIds(ids: string[] | undefined): string[] {
  if (ids === undefined) return [];
  if (!Array.isArray(ids) || ids.some(id => typeof id !== "string" || !id.trim())) {
    throw new TaskBotValidationError("模型分组成员列表无效", "model_group_invalid_members", 400);
  }
  return [...new Set(ids.map(id => id.trim()))];
}

function modelSpecFromBot(bot: Pick<TaskBotConfig, "provider" | "providerConfigId" | "model" | "reasoningEffort">): TaskBotModelSpec {
  return {
    provider: bot.provider,
    providerConfigId: bot.providerConfigId ?? "",
    ...(bot.model ? { model: bot.model } : {}),
    reasoningEffort: bot.reasoningEffort ?? null,
  };
}

function modelSpecFromPatch(bot: TaskBotConfig, patch: Record<string, unknown>): TaskBotModelSpec {
  const provider = patch.provider === undefined
    ? bot.provider
    : parseTaskBotProvider(patch.provider, bot.provider);
  const providerConfigId = patch.providerConfigId === undefined
    ? (bot.providerConfigId ?? "")
    : (typeof patch.providerConfigId === "string" ? patch.providerConfigId.trim() : "");
  const model = patch.model === undefined
    ? bot.model
    : (typeof patch.model === "string" && patch.model.trim() ? patch.model.trim() : undefined);
  const reasoningEffort = patch.reasoningEffort === undefined
    ? (bot.reasoningEffort ?? null)
    : (patch.reasoningEffort as TaskBotModelSpec["reasoningEffort"] ?? null);
  return {
    provider,
    providerConfigId,
    ...(model ? { model } : {}),
    reasoningEffort,
  };
}

async function normalizeModelSpec(
  provider: StoredProviderConfig,
  requestedModel: unknown,
  reasoningEffort: unknown,
  options?: {
    supportsReasoningEffort?: TaskBotModelReasoningSupportChecker;
    inheritedFallbackModel?: string;
    effortInherited?: boolean;
  },
): Promise<TaskBotModelSpec> {
  if (requestedModel !== undefined && requestedModel !== null && typeof requestedModel !== "string") {
    throw new TaskBotValidationError("模型 ID 必须为字符串或 null", "model_group_invalid_model", 400);
  }
  if (reasoningEffort !== undefined && reasoningEffort !== null && typeof reasoningEffort !== "string") {
    throw new TaskBotValidationError("推理档位必须为字符串或 null", "model_group_invalid_reasoning_effort", 400);
  }
  const explicitModel = typeof requestedModel === "string" && requestedModel.trim() ? requestedModel.trim().slice(0, 160) : undefined;
  if (explicitModel && provider.models.length > 0 && !provider.models.includes(explicitModel)) {
    throw new TaskBotValidationError("目标模型不在 Provider 可用目录中", "model_group_model_not_in_provider", 400);
  }
  let resolved: ReturnType<typeof resolveProviderModelForStart>;
  try {
    resolved = resolveProviderModelForStart(provider, explicitModel);
  } catch (error) {
    if (error instanceof Error && error.message === "session_model_required") {
      throw new TaskBotValidationError("目标 Provider 未配置可用模型", "model_group_model_required", 400);
    }
    throw error;
  }
  const sessionProvider = providerTypeToSessionProvider(provider.type);
  const model = resolved.model;
  let effort = typeof reasoningEffort === "string" && reasoningEffort.trim() ? reasoningEffort.trim() : null;
  if (effort) {
    let supported: boolean;
    let checkThrew = false;
    if (options?.supportsReasoningEffort) {
      // 优先复用 modelDiscovery 融合后的能力目录（含 ACP/CLI 原生探测档位），与前端目录和单聊启动保持单一真源。
      try {
        supported = Boolean(
          await options.supportsReasoningEffort(sessionProvider, model, effort, provider.id),
        );
      } catch {
        supported = false;
        checkThrew = true;
      }
    } else if (model) {
      // 未注入 modelDiscovery（如轻量单测/独立构造场景）时回退静态策略校验。
      const capability = resolveModelReasoning(provider, model);
      supported = capability.status !== "unsupported"
        && (capability.efforts.length === 0 || capability.efforts.some((item) => item.id === effort));
    } else {
      // 无具体模型（运行时默认模型且无 defaultModel）时与 modelDiscovery.supports 语义保持一致，不允许附加推理档位。
      supported = false;
    }
    if (!supported) {
      // 仅在校验正常返回“不支持”且属于同 Provider 换模型隐式继承旧档位时清空为 null；
      // 若校验运行期抛错（checkThrew）或调用方显式传了不支持的档位，一律严格返回 400 保持零落盘。
      if (!checkThrew && options?.effortInherited && model !== options.inheritedFallbackModel) {
        effort = null;
      } else {
        throw new TaskBotValidationError("目标模型不支持该推理档位", "model_group_invalid_reasoning_effort", 400);
      }
    }
  }
  return {
    provider: sessionProvider,
    providerConfigId: provider.id,
    ...(model ? { model } : {}),
    reasoningEffort: effort,
  };
}

function parseExpectedSourceRevisions(value: unknown): Record<string, number> | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TaskBotValidationError("来源分组版本校验参数无效", "model_group_invalid_source_revisions", 400);
  }
  const result: Record<string, number> = {};
  for (const [groupId, rawRevision] of Object.entries(value as Record<string, unknown>)) {
    const revision = Number(rawRevision);
    if (!groupId.trim() || !Number.isInteger(revision) || revision < 1) {
      throw new TaskBotValidationError("来源分组版本号必须为正整数", "model_group_invalid_source_revisions", 400);
    }
    result[groupId.trim()] = revision;
  }
  return result;
}

function parseOptionalBotIdArray(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new TaskBotValidationError("模型分组成员列表无效", "model_group_invalid_members", 400);
  }
  return value as string[];
}

function parseBooleanFlag(value: unknown, fallback = false): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") {
    throw new TaskBotValidationError("跨组迁移授权必须为布尔值", "model_group_invalid_transfer", 400);
  }
  return value;
}

function groupId(): string {
  return `mg_${randomBytes(4).toString("hex")}`;
}

function validateName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || [...name].length > TASKBOT_MODEL_GROUP_MAX_NAME_CHARS) {
    throw new TaskBotValidationError("模型分组名称不能为空且不超过 40 个字符", "model_group_invalid_name", 400);
  }
  return name;
}

function validateDescription(value: unknown): string {
  return typeof value === "string" ? [...value.trim()].slice(0, TASKBOT_MODEL_GROUP_MAX_DESC_CHARS).join("") : "";
}

export class TaskBotModelGroupService {
  readonly store: TaskBotModelGroupStore;
  private readonly taskBots: TaskBotStore;
  private readonly providers: TaskBotModelGroupProviderAccess;
  private readonly now: () => Date;
  private readonly supportsReasoningEffort?: TaskBotModelReasoningSupportChecker;
  private syncPrimaryChatModelConfig?: (botId: string) => Promise<void>;
  private runtimeAccess?: TaskBotModelGroupRuntimeAccess;

  constructor(options: {
    taskBotStore: TaskBotStore;
    providers: TaskBotModelGroupProviderAccess;
    now?: () => Date;
    supportsReasoningEffort?: TaskBotModelReasoningSupportChecker;
    syncPrimaryChatModelConfig?: (botId: string) => Promise<void>;
    runtimeAccess?: TaskBotModelGroupRuntimeAccess;
  }) {
    this.taskBots = options.taskBotStore;
    this.store = new TaskBotModelGroupStore(options.taskBotStore.rootDir);
    this.providers = options.providers;
    this.now = options.now ?? (() => new Date());
    this.supportsReasoningEffort = options.supportsReasoningEffort;
    this.syncPrimaryChatModelConfig = options.syncPrimaryChatModelConfig;
    this.runtimeAccess = options.runtimeAccess;
    this.taskBots.setModelGroupResolver((groupId) => this.resolveModelGroup(groupId));
  }

  setRuntimeAccess(runtimeAccess: TaskBotModelGroupRuntimeAccess): void {
    this.runtimeAccess = runtimeAccess;
  }

  setPrimaryChatModelSync(sync: (botId: string) => Promise<void>): void {
    this.syncPrimaryChatModelConfig = sync;
  }

  private async syncBotRuntime(botId: string): Promise<void> {
    await this.syncPrimaryChatModelConfig?.(botId);
  }

  async resolveModelGroup(groupId: string): Promise<TaskBotModelGroupResolution | null> {
    const group = (await this.store.list()).find((item) => item.id === groupId);
    if (!group) return null;
    return {
      provider: group.provider,
      providerConfigId: group.providerConfigId,
      ...(group.model ? { model: group.model } : {}),
      reasoningEffort: group.reasoningEffort ?? null,
    };
  }

  async getBotModelGroupState(botId: string): Promise<{ bot: TaskBotConfig; group?: TaskBotModelGroup; stale: boolean }> {
    const bot = await this.taskBots.requireBot(botId);
    if (!bot.modelGroupId) return { bot, stale: false };
    const group = (await this.store.list()).find((item) => item.id === bot.modelGroupId);
    return group ? { bot, group, stale: false } : { bot, stale: true };
  }

  private async providerSpec(
    input: { provider?: unknown; providerConfigId?: unknown; model?: unknown; reasoningEffort?: unknown },
    fallback?: TaskBotModelSpec,
  ): Promise<TaskBotModelSpec> {
    const rawProviderConfigId = input.providerConfigId === undefined ? fallback?.providerConfigId : input.providerConfigId;
    const id = typeof rawProviderConfigId === "string" ? rawProviderConfigId.trim() : "";
    const provider = id ? this.providers.getStored(id) : undefined;
    if (!provider) throw new TaskBotValidationError("找不到指定 Provider", "model_group_provider_not_found", 400);
    const expectedProvider = input.provider;
    if (expectedProvider !== undefined && expectedProvider !== providerTypeToSessionProvider(provider.type)) {
      throw new TaskBotValidationError("Provider 类型与会话协议不匹配", "model_group_provider_type_mismatch", 400);
    }
    if (!isProviderRuntimeEnabled(provider)) {
      throw new TaskBotValidationError("目标 Provider 已停用", "model_group_provider_disabled", 409);
    }
    if (providerTypeRequiresApiKey(provider.type) && !provider.apiKey?.trim()) {
      throw new TaskBotValidationError("目标 Provider 尚未配置凭据", "model_group_provider_not_ready", 400);
    }
    const providerChanged = Boolean(fallback && id !== fallback.providerConfigId);
    // model === null / reasoningEffort === null 表示显式清空回默认/无档位，不得继承旧值。
    const requestedModel = input.model === null
      ? undefined
      : input.model === undefined
        ? (providerChanged ? undefined : fallback?.model)
        : input.model;
    const effortInherited = input.reasoningEffort === undefined && !providerChanged && Boolean(fallback?.reasoningEffort);
    const requestedEffort = input.reasoningEffort === null
      ? null
      : input.reasoningEffort === undefined
        ? (providerChanged ? undefined : fallback?.reasoningEffort)
        : input.reasoningEffort;
    return normalizeModelSpec(provider, requestedModel, requestedEffort, {
      supportsReasoningEffort: this.supportsReasoningEffort,
      inheritedFallbackModel: fallback?.model,
      effortInherited,
    });
  }

  private async groupOrThrow(id: string): Promise<TaskBotModelGroup> {
    const group = (await this.store.list()).find((item) => item.id === id);
    if (!group) throw new TaskBotValidationError("找不到指定模型分组", "model_group_not_found", 404);
    return group;
  }

  private async memberIds(groupId: string, bots?: TaskBotConfig[]): Promise<string[]> {
    const all = bots ?? await this.taskBots.listBots();
    return all.filter((bot) => bot.modelGroupId === groupId).map((bot) => bot.id).sort();
  }

  private async loadGroupViews(): Promise<TaskBotModelGroupPublicView[]> {
    const [groups, bots] = await Promise.all([this.store.list(), this.taskBots.listBots()]);
    return this.projectGroups(groups, bots);
  }

  private projectGroups(groups: TaskBotModelGroup[], bots: TaskBotPublicView[]): TaskBotModelGroupPublicView[] {
    const members = new Map<string, TaskBotPublicView[]>();
    for (const bot of bots) {
      if (!bot.modelGroupId) continue;
      const bucket = members.get(bot.modelGroupId) ?? [];
      bucket.push(bot);
      members.set(bot.modelGroupId, bucket);
    }
    return groups.map((group) => {
      const provider = this.providers.getStored(group.providerConfigId);
      const grouped = members.get(group.id) ?? [];
      const memberBotIds = grouped.map(bot => bot.id).sort();
      const runningMemberCount = grouped.filter(bot => this.isBotRunningForModelGroup(bot)).length;
      const health: ModelGroupProviderHealth = !provider
        ? "missing"
        : !isProviderRuntimeEnabled(provider)
          ? "disabled"
          : providerTypeRequiresApiKey(provider.type) && !provider.apiKey?.trim()
            ? "missing_credentials"
            : "ready";
      const recentSwitches = dedupeRecentSwitches(group.recentSwitches);
      return {
        ...group,
        ...(recentSwitches.length > 0 ? { recentSwitches } : {}),
        ...(provider ? { providerDisplayName: provider.displayName, providerType: provider.type } : {}),
        providerHealth: health,
        ...(group.model ? { effectiveModel: group.model } : {}),
        memberBotIds,
        memberCount: memberBotIds.length,
        runningMemberCount,
      };
    });
  }

  async list(): Promise<TaskBotModelGroupPublicView[]> {
    return this.loadGroupViews();
  }

  async get(id: string): Promise<TaskBotModelGroupPublicView> {
    const view = (await this.loadGroupViews()).find((item) => item.id === id);
    if (!view) throw new TaskBotValidationError("找不到指定模型分组", "model_group_not_found", 404);
    return view;
  }

  async create(input: ModelGroupCreateInput) {
    return this.store.serialized(async () => {
      const groups = await this.store.list();
      if (groups.length >= TASKBOT_MAX_MODEL_GROUPS) {
        throw new TaskBotValidationError("模型分组数量已达上限", "model_group_limit_reached", 409);
      }
      const name = validateName(input.name);
      if (groups.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        throw new TaskBotValidationError("模型分组名称已存在", "model_group_name_conflict", 400);
      }
      const spec = await this.providerSpec(input);
      const now = this.now().toISOString();
      const group: TaskBotModelGroup = { id: groupId(), ...spec, name, description: validateDescription(input.description), revision: 1, createdAt: now, updatedAt: now };
      const result = await this.commitMembers(groups, group, {
        addBotIds: input.memberBotIds,
        allowTransfer: input.allowTransfer,
        transferFromOtherGroups: input.transferFromOtherGroups,
        expectedSourceRevisions: input.expectedSourceRevisions,
      }, true);
      return { ...result, transferredMembers: result.transferredBotIds };
    });
  }

  private isBotRunningForModelGroup(bot: TaskBotPublicView): boolean {
    return bot.stats.runningChatCount > 0
      || bot.stats.activeTasks > 0
      || (bot.stats.runningScheduleCount ?? 0) > 0
      || Boolean(bot.heartbeatState?.running)
      || Boolean(this.runtimeAccess?.isBotRunning?.(bot.id))
      || Boolean(this.runtimeAccess?.isBotGroupRunning?.(bot.id));
  }

  private deferredRunningBotIds(members: readonly TaskBotPublicView[]): string[] {
    return members.filter((bot) => this.isBotRunningForModelGroup(bot)).map((bot) => bot.id).sort();
  }

  /**
   * 统一容错写穿：按稳定 botId 顺序逐成员执行，单成员失败隔离记录，绝不中断后续成员或丢失通知。
   */
  private async materializeMembers(
    botIds: readonly string[],
    apply: (botId: string) => Promise<void>,
  ): Promise<{ updatedBotIds: string[]; materializedFailedBotIds: string[] }> {
    const updatedBotIds: string[] = [];
    const materializedFailedBotIds: string[] = [];
    for (const botId of [...new Set(botIds)].sort((a, b) => a.localeCompare(b))) {
      try {
        await apply(botId);
        updatedBotIds.push(botId);
      } catch {
        materializedFailedBotIds.push(botId);
      }
    }
    return { updatedBotIds, materializedFailedBotIds };
  }

  private buildSwitchedGroup(
    current: TaskBotModelGroup,
    target: TaskBotModelSpec,
    metadata: { name: string; description: string },
    now: string,
    affectedBotCount: number,
    runningBotCount: number,
  ): TaskBotModelGroup {
    const previous: TaskBotModelSpec = {
      provider: current.provider,
      providerConfigId: current.providerConfigId,
      ...(current.model ? { model: current.model } : {}),
      reasoningEffort: current.reasoningEffort ?? null,
    };
    const { model: _oldModel, ...currentWithoutModel } = current;
    return {
      ...currentWithoutModel,
      ...metadata,
      ...target,
      ...(target.model ? { model: target.model } : {}),
      revision: current.revision + 1,
      updatedAt: now,
      recentSwitches: dedupeRecentSwitches([
        {
          revision: current.revision,
          switchedAt: now,
          from: previous,
          to: target,
          affectedBotCount,
          runningBotCount,
        },
        ...(current.recentSwitches ?? []),
      ]),
    };
  }

  /**
   * 在模型分组全局锁内先提交分组真源，再按稳定 ID 顺序容错写穿成员。
   * 所有 Provider/模型/推理档位校验均在此之前完成，校验失败不会落盘任何一侧。
   */
  private async applyModelChange(
    groups: TaskBotModelGroup[],
    current: TaskBotModelGroup,
    target: TaskBotModelSpec,
    metadata: { name: string; description: string },
    members: readonly TaskBotPublicView[],
  ): Promise<ModelGroupMutationResult> {
    const deferredRunningBotIds = this.deferredRunningBotIds(members);
    const now = this.now().toISOString();
    const next = this.buildSwitchedGroup(current, target, metadata, now, members.length, deferredRunningBotIds.length);

    // 先落盘分组真源；TaskBotStore.getBot() 的读时对账保证写穿期间仍使用新模型。
    await this.store.replace(groups.map((item) => item.id === current.id ? next : item));
    const { updatedBotIds, materializedFailedBotIds } = await this.materializeMembers(
      members.map((bot) => bot.id),
      async (botId) => {
        await this.taskBots.updateBot(botId, {
          provider: target.provider,
          providerConfigId: target.providerConfigId,
          model: target.model ?? null,
          reasoningEffort: target.reasoningEffort,
          modelGroupId: current.id,
        }, { suppressNotify: true });
        await this.syncBotRuntime(botId);
      },
    );
    this.taskBots.notifyModelGroupChange(current.id);
    return {
      group: await this.get(current.id),
      updatedBotIds,
      deferredRunningBotIds,
      skippedOverrideBotIds: [],
      materializedFailedBotIds,
    };
  }

  async update(id: string, input: ModelGroupPatchInput): Promise<ModelGroupMutationResult> {
    return this.store.serialized(async () => {
      const groups = await this.store.list();
      const current = groups.find((item) => item.id === id);
      if (!current) throw new TaskBotValidationError("找不到指定模型分组", "model_group_not_found", 404);
      if (input.expectedRevision !== undefined && Number(input.expectedRevision) !== current.revision) {
        throw new TaskBotValidationError("模型分组已被其他请求修改", "model_group_revision_conflict", 409);
      }

      const name = input.name === undefined ? current.name : validateName(input.name);
      const description = input.description === undefined ? current.description : validateDescription(input.description);
      if (groups.some((item) => item.id !== id && item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        throw new TaskBotValidationError("模型分组名称已存在", "model_group_name_conflict", 400);
      }

      const hasModelFields = ["provider", "providerConfigId", "model", "reasoningEffort"]
        .some((key) => input[key as keyof ModelGroupPatchInput] !== undefined);
      const hasMemberFields = input.addBotIds !== undefined || input.removeBotIds !== undefined;
      const target = hasModelFields ? await this.providerSpec(input, current) : undefined;
      const modelChanged = Boolean(target && !modelSpecEqual(current, target));
      const metadataChanged = name !== current.name || description !== current.description;

      if (hasMemberFields) {
        const memberResult = await this.commitMembers(
          groups,
          current,
          {
            addBotIds: parseOptionalBotIdArray(input.addBotIds),
            removeBotIds: parseOptionalBotIdArray(input.removeBotIds),
            allowTransfer: parseBooleanFlag(input.allowTransfer),
            transferFromOtherGroups: parseBooleanFlag(input.transferFromOtherGroups),
            expectedSourceRevisions: input.expectedSourceRevisions as Record<string, number> | undefined,
          },
          false,
          {
            name,
            description,
            targetSpec: modelChanged ? target : undefined,
            forceBump: metadataChanged || modelChanged,
          },
        );
        return {
          ...memberResult,
          skippedOverrideBotIds: [],
        };
      }

      if (target && modelChanged) {
        const bots = await this.taskBots.listBots();
        const members = bots.filter((bot) => bot.modelGroupId === id);
        return this.applyModelChange(groups, current, target, { name, description }, members);
      }

      const next: TaskBotModelGroup = {
        ...current,
        name,
        description,
        revision: current.revision + 1,
        updatedAt: this.now().toISOString(),
      };
      await this.store.replace(groups.map((item) => item.id === id ? next : item));
      this.taskBots.notifyModelGroupChange(id);
      return {
        group: await this.get(id),
        updatedBotIds: [],
        deferredRunningBotIds: [],
        skippedOverrideBotIds: [],
        materializedFailedBotIds: [],
      };
    });
  }

  async delete(id: string): Promise<{ detachedBotIds: string[]; materializedFailedBotIds: string[] }> {
    return this.store.serialized(async () => {
      const groups = await this.store.list();
      if (!groups.some((item) => item.id === id)) throw new TaskBotValidationError("找不到指定模型分组", "model_group_not_found", 404);
      const detachedBotIds = await this.memberIds(id);
      // 先容错写穿清除成员 modelGroupId（否则分组先删除后 getBot 会读时剥离，updateBot 会误判无变化而不改 bot.json）。
      const { materializedFailedBotIds } = await this.materializeMembers(
        detachedBotIds,
        async (botId) => {
          await this.taskBots.updateBot(botId, { modelGroupId: null }, { suppressNotify: true });
          await this.syncBotRuntime(botId);
        },
      );
      await this.store.replace(groups.filter((item) => item.id !== id));
      this.taskBots.notifyModelGroupChange(id);
      return { detachedBotIds, materializedFailedBotIds };
    });
  }

  async updateMembers(id: string, input: ModelGroupMemberInput) {
    return this.store.serialized(async () => {
      const groups = await this.store.list();
      const group = groups.find((item) => item.id === id);
      if (!group) throw new TaskBotValidationError("找不到指定模型分组", "model_group_not_found", 404);
      if (input.expectedRevision !== undefined && Number(input.expectedRevision) !== group.revision) throw new TaskBotValidationError("模型分组已被其他请求修改", "model_group_revision_conflict", 409);
      return this.commitMembers(groups, group, input, false);
    });
  }

  // 统一处理创建、成员调整及 PATCH 增量成员+模型原子提交；全程在全局锁内执行。
  private async commitMembers(
    previous: TaskBotModelGroup[],
    target: TaskBotModelGroup,
    input: ModelGroupMemberInput,
    creating: boolean,
    patchOptions?: { name: string; description: string; targetSpec?: TaskBotModelSpec; forceBump?: boolean },
  ) {
    const bots = await this.taskBots.listBots();
    const byId = new Map(bots.map(bot => [bot.id, bot]));
    const requested = input.botIds === undefined ? undefined : new Set(uniqueBotIds(input.botIds));
    const add = requested ? [...requested] : uniqueBotIds(input.addBotIds);
    const remove = requested
      ? bots.filter(bot => bot.modelGroupId === target.id && !requested.has(bot.id)).map(bot => bot.id)
      : uniqueBotIds(input.removeBotIds);
    for (const id of [...add, ...remove]) {
      if (!byId.has(id)) throw new TaskBotValidationError("模型分组成员不存在", "taskbot_not_found", 404);
    }
    const addedBotIds = add.filter(id => byId.get(id)!.modelGroupId !== target.id);
    // 增量移除只对本组成员生效，不能借此解除其他组的绑定。
    const removedBotIds = remove.filter(id => byId.get(id)!.modelGroupId === target.id);
    const joining = addedBotIds.map(id => byId.get(id)!);
    const transfers = joining.filter(bot => bot.modelGroupId);
    if (transfers.length && input.allowTransfer !== true && input.transferFromOtherGroups !== true) {
      throw new TaskBotValidationError("智能体已加入其他模型分组", "model_group_member_already_grouped", 409);
    }
    const expectedSourceRevisions = parseExpectedSourceRevisions(input.expectedSourceRevisions);
    if (expectedSourceRevisions !== undefined) {
      const groupsById = new Map(previous.map((group) => [group.id, group]));
      for (const [sourceGroupId, expectedRev] of Object.entries(expectedSourceRevisions)) {
        const sourceGroup = groupsById.get(sourceGroupId);
        if (!sourceGroup || sourceGroup.revision !== expectedRev) {
          throw new TaskBotValidationError("来源模型分组版本已变更，请刷新后重试", "model_group_source_revision_conflict", 409);
        }
      }
      for (const bot of transfers) {
        const originGroupId = bot.modelGroupId!;
        if (!(originGroupId in expectedSourceRevisions)) {
          throw new TaskBotValidationError(`智能体「${bot.name}」的来源分组已变更，请刷新后重试`, "model_group_source_revision_conflict", 409);
        }
      }
    }
    const effectiveSpec: TaskBotModelSpec = patchOptions?.targetSpec ?? {
      provider: target.provider,
      providerConfigId: target.providerConfigId,
      ...(target.model ? { model: target.model } : {}),
      reasoningEffort: target.reasoningEffort ?? null,
    };
    if (!creating && joining.length && !patchOptions?.targetSpec) await this.providerSpec(effectiveSpec);

    const sources = new Set(transfers.map(bot => bot.modelGroupId!));
    const removedSet = new Set(removedBotIds);
    const stayingMembers = patchOptions?.targetSpec
      ? bots.filter((bot) => bot.modelGroupId === target.id && !removedSet.has(bot.id))
      : [];
    const deferredRunningBotIds = this.deferredRunningBotIds(
      patchOptions?.targetSpec ? [...stayingMembers, ...joining] : joining,
    );
    const memberChanges = [...addedBotIds, ...removedBotIds].sort();
    const writeThroughIds = patchOptions?.targetSpec
      ? [...new Set([...memberChanges, ...stayingMembers.map((bot) => bot.id)])].sort()
      : memberChanges;
    const now = creating ? target.createdAt : this.now().toISOString();
    const shouldUpdateTarget = Boolean(creating || memberChanges.length || patchOptions?.forceBump);

    const next = previous.map((group) => {
      if (group.id === target.id && shouldUpdateTarget) {
        const metadata = {
          name: patchOptions?.name ?? group.name,
          description: patchOptions?.description ?? group.description,
        };
        if (patchOptions?.targetSpec) {
          const affectedCount = stayingMembers.length + joining.length;
          return this.buildSwitchedGroup(
            group,
            patchOptions.targetSpec,
            metadata,
            now,
            affectedCount,
            deferredRunningBotIds.length,
          );
        }
        return { ...group, ...metadata, updatedAt: now, revision: group.revision + 1 };
      }
      if (sources.has(group.id)) {
        return { ...group, updatedAt: now, revision: group.revision + 1 };
      }
      return group;
    });
    if (creating) next.push(target);

    let updatedBotIds: string[] = [];
    let materializedFailedBotIds: string[] = [];
    if (creating || writeThroughIds.length || shouldUpdateTarget) {
      await this.store.replace(next);
      const materialized = await this.materializeMembers(
        writeThroughIds,
        async (id) => {
          const bot = byId.get(id)!;
          const patch = removedSet.has(id)
            ? { modelGroupId: null }
            : {
                modelGroupId: target.id,
                provider: effectiveSpec.provider,
                providerConfigId: effectiveSpec.providerConfigId,
                model: effectiveSpec.model ?? null,
                reasoningEffort: effectiveSpec.reasoningEffort ?? null,
              };
          byId.set(id, await this.taskBots.updateBot(id, patch, { suppressNotify: true }));
          await this.syncBotRuntime(id);
        },
      );
      updatedBotIds = materialized.updatedBotIds;
      materializedFailedBotIds = materialized.materializedFailedBotIds;
      this.taskBots.notifyModelGroupChange(target.id);
      for (const id of sources) this.taskBots.notifyModelGroupChange(id);
    }

    const groups = this.projectGroups(next, [...byId.values()]);
    return {
      group: groups.find(group => group.id === target.id)!,
      groups,
      addedBotIds,
      removedBotIds,
      transferredBotIds: transfers.map(bot => bot.id),
      transferredFrom: [...sources],
      affectedGroups: groups.filter(group => sources.has(group.id)),
      updatedBotIds,
      deferredRunningBotIds,
      materializedFailedBotIds,
    };
  }

  /**
   * 原子批量换源：幂等校验 → 全量预检零落盘 → 单次 replace() 原子提交 → 单次加载按稳定 ID 容错写穿 → 单条聚合通知。
   */
  async batchSwitch(rawInput: ModelGroupBatchSwitchInput): Promise<ModelGroupBatchSwitchResponse> {
    const clientRequestId = typeof rawInput?.clientRequestId === "string" ? rawInput.clientRequestId.trim() : "";
    if (!clientRequestId || clientRequestId.length > 128) {
      throw new TaskBotValidationError("clientRequestId 不能为空且不超过 128 个字符", "model_group_invalid_client_request_id", 400);
    }
    const sourceProviderConfigId = typeof rawInput.sourceProviderConfigId === "string" ? rawInput.sourceProviderConfigId.trim() : "";
    if (!sourceProviderConfigId) {
      throw new TaskBotValidationError("缺少源 Provider 配置 ID", "model_group_invalid_source_provider", 400);
    }
    const targetProviderConfigId = typeof rawInput.targetProviderConfigId === "string" ? rawInput.targetProviderConfigId.trim() : "";
    if (!targetProviderConfigId) {
      throw new TaskBotValidationError("缺少目标 Provider 配置 ID", "model_group_invalid_target_provider", 400);
    }
    if (sourceProviderConfigId === targetProviderConfigId) {
      throw new TaskBotValidationError("批量换源的源 Provider 与目标 Provider 不能相同", "model_group_same_provider", 400);
    }
    if (!Array.isArray(rawInput.items) || rawInput.items.length === 0) {
      throw new TaskBotValidationError("批量换源分组列表不能为空", "model_group_invalid_batch_items", 400);
    }
    if (rawInput.items.length > TASKBOT_MODEL_GROUP_BATCH_MAX_GROUPS) {
      throw new TaskBotValidationError(`单次批量换源最多支持 ${TASKBOT_MODEL_GROUP_BATCH_MAX_GROUPS} 个分组`, "model_group_batch_limit_exceeded", 413);
    }

    const seenGroupIds = new Set<string>();
    const normalizedItems: ModelGroupBatchSwitchItemInput[] = [];
    for (const rawItem of rawInput.items) {
      if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
        throw new TaskBotValidationError("批量换源项必须为对象", "model_group_invalid_batch_items", 400);
      }
      const groupId = typeof rawItem.groupId === "string" ? rawItem.groupId.trim() : "";
      if (!groupId) {
        throw new TaskBotValidationError("批量换源项缺少有效的 groupId", "model_group_invalid_batch_items", 400);
      }
      if (seenGroupIds.has(groupId)) {
        throw new TaskBotValidationError(`批量换源包含重复分组：${groupId}`, "model_group_duplicate_group_id", 400);
      }
      seenGroupIds.add(groupId);
      const expectedRevision = Number(rawItem.expectedRevision);
      if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
        throw new TaskBotValidationError("期望分组版本号必须为正整数", "model_group_invalid_revision", 400);
      }
      if (rawItem.model !== undefined && rawItem.model !== null && typeof rawItem.model !== "string") {
        throw new TaskBotValidationError("模型 ID 必须为字符串或 null", "model_group_invalid_model", 400);
      }
      if (rawItem.reasoningEffort !== undefined && rawItem.reasoningEffort !== null && typeof rawItem.reasoningEffort !== "string") {
        throw new TaskBotValidationError("推理档位必须为字符串或 null", "model_group_invalid_reasoning_effort", 400);
      }
      normalizedItems.push({
        groupId,
        expectedRevision,
        ...(rawItem.model !== undefined ? { model: rawItem.model } : {}),
        ...(rawItem.reasoningEffort !== undefined ? { reasoningEffort: rawItem.reasoningEffort } : {}),
      });
    }

    const canonicalPayload = {
      sourceProviderConfigId,
      targetProviderConfigId,
      items: [...normalizedItems]
        .sort((a, b) => a.groupId.localeCompare(b.groupId))
        .map((item) => ({
          groupId: item.groupId,
          expectedRevision: item.expectedRevision,
          model: item.model === undefined ? "__undefined__" : item.model,
          reasoningEffort: item.reasoningEffort === undefined ? "__undefined__" : item.reasoningEffort,
        })),
    };
    const requestHash = createHash("sha256").update(JSON.stringify(canonicalPayload)).digest("hex");

    return this.store.serialized(async () => {
      const snapshot = await this.store.readSnapshot();
      const nowDate = this.now();
      const nowIso = nowDate.toISOString();
      const nowMs = nowDate.getTime();
      const prunedIdempotency = snapshot.idempotency.filter((entry) => {
        const createdMs = Date.parse(entry.createdAt);
        return Number.isFinite(createdMs) && nowMs - createdMs <= TASKBOT_MODEL_GROUP_IDEMPOTENCY_TTL_MS;
      });
      const existing = prunedIdempotency.find((entry) => entry.clientRequestId === clientRequestId);
      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw new TaskBotValidationError("幂等请求键已绑定不同参数", "model_group_idempotency_conflict", 409);
        }
        return structuredClone(existing.response);
      }

      const groupsById = new Map(snapshot.groups.map((group) => [group.id, group]));
      const missingGroupIds = normalizedItems.filter((item) => !groupsById.has(item.groupId)).map((item) => item.groupId);
      if (missingGroupIds.length > 0) {
        throw new ModelGroupConflictError(
          `找不到指定的模型分组：${missingGroupIds.join("、")}`,
          "model_group_not_found",
          404,
          { missingGroupIds },
        );
      }

      const conflicts: ModelGroupBatchSwitchConflict[] = [];
      for (const item of normalizedItems) {
        const current = groupsById.get(item.groupId)!;
        if (current.revision !== item.expectedRevision) {
          conflicts.push({
            groupId: item.groupId,
            reason: "revision_conflict",
            expectedRevision: item.expectedRevision,
            actualRevision: current.revision,
            actualSourceProviderConfigId: current.providerConfigId,
          });
        } else if (current.providerConfigId !== sourceProviderConfigId) {
          conflicts.push({
            groupId: item.groupId,
            reason: "source_provider_mismatch",
            actualRevision: current.revision,
            expectedSourceProviderConfigId: sourceProviderConfigId,
            actualSourceProviderConfigId: current.providerConfigId,
          });
        }
      }
      if (conflicts.length > 0) {
        throw new ModelGroupConflictError(
          "部分模型分组版本或来源已变更，整批未提交",
          "model_group_batch_conflict",
          409,
          { conflicts },
        );
      }

      const plannedByGroupId = new Map<string, { current: TaskBotModelGroup; target: TaskBotModelSpec; changed: boolean }>();
      for (const item of normalizedItems) {
        const current = groupsById.get(item.groupId)!;
        const target = await this.providerSpec(
          {
            providerConfigId: targetProviderConfigId,
            model: item.model,
            reasoningEffort: item.reasoningEffort,
          },
          current,
        );
        plannedByGroupId.set(item.groupId, { current, target, changed: !modelSpecEqual(current, target) });
      }

      // 单次加载全部智能体，O(B) 预分组并校验总成员容量上限。
      const allBots = await this.taskBots.listBots();
      const botById = new Map(allBots.map((bot) => [bot.id, bot]));
      const membersByGroupId = new Map<string, TaskBotPublicView[]>();
      const uniqueAffectedBotIds = new Set<string>();
      for (const bot of allBots) {
        if (!bot.modelGroupId || !plannedByGroupId.has(bot.modelGroupId)) continue;
        const bucket = membersByGroupId.get(bot.modelGroupId) ?? [];
        bucket.push(bot);
        membersByGroupId.set(bot.modelGroupId, bucket);
        uniqueAffectedBotIds.add(bot.id);
      }
      if (uniqueAffectedBotIds.size > TASKBOT_MODEL_GROUP_BATCH_MAX_BOTS) {
        throw new TaskBotValidationError(
          `单次批量换源最多影响 ${TASKBOT_MODEL_GROUP_BATCH_MAX_BOTS} 个智能体`,
          "model_group_batch_limit_exceeded",
          413,
        );
      }

      const deferredByGroupId = new Map<string, string[]>();
      const nextGroups = snapshot.groups.map((group) => {
        const planned = plannedByGroupId.get(group.id);
        if (!planned || !planned.changed) return group;
        const members = membersByGroupId.get(group.id) ?? [];
        const deferred = this.deferredRunningBotIds(members);
        deferredByGroupId.set(group.id, deferred);
        return this.buildSwitchedGroup(
          group,
          planned.target,
          { name: group.name, description: group.description },
          nowIso,
          members.length,
          deferred.length,
        );
      });
      const nextGroupById = new Map(nextGroups.map((group) => [group.id, group]));

      const initialResults: ModelGroupBatchSwitchItemResult[] = normalizedItems.map((item) => {
        const planned = plannedByGroupId.get(item.groupId)!;
        const nextGroup = nextGroupById.get(item.groupId)!;
        const members = membersByGroupId.get(item.groupId) ?? [];
        return {
          groupId: item.groupId,
          revision: nextGroup.revision,
          updatedBotIds: planned.changed ? members.map((bot) => bot.id).sort((a, b) => a.localeCompare(b)) : [],
          deferredRunningBotIds: deferredByGroupId.get(item.groupId) ?? [],
          materializedFailedBotIds: [],
        };
      });
      const initialResponse: ModelGroupBatchSwitchResponse = {
        ok: true,
        committed: true,
        groups: this.projectGroups(nextGroups, [...botById.values()]),
        results: initialResults,
      };
      const nextIdempotency = [
        ...prunedIdempotency,
        { clientRequestId, requestHash, createdAt: nowIso, response: initialResponse },
      ].slice(-TASKBOT_MODEL_GROUP_IDEMPOTENCY_MAX_ENTRIES);

      // 先原子提交分组快照与初始幂等记录（保崩溃原子性）；写穿若出现部分失败再仅刷新该幂等响应。
      await this.store.replace(nextGroups, nextIdempotency);

      const writeTargets = new Map<string, { groupId: string; target: TaskBotModelSpec }>();
      for (const item of normalizedItems) {
        const planned = plannedByGroupId.get(item.groupId)!;
        if (!planned.changed) continue;
        for (const bot of membersByGroupId.get(item.groupId) ?? []) {
          writeTargets.set(bot.id, { groupId: item.groupId, target: planned.target });
        }
      }

      const updatedByGroupId = new Map<string, string[]>();
      const failedByGroupId = new Map<string, string[]>();
      await this.materializeMembers([...writeTargets.keys()], async (botId) => {
        const entry = writeTargets.get(botId)!;
        try {
          const updated = await this.taskBots.updateBot(botId, {
            provider: entry.target.provider,
            providerConfigId: entry.target.providerConfigId,
            model: entry.target.model ?? null,
            reasoningEffort: entry.target.reasoningEffort,
            modelGroupId: entry.groupId,
          }, { suppressNotify: true });
          botById.set(botId, updated);
          await this.syncBotRuntime(botId);
          const list = updatedByGroupId.get(entry.groupId) ?? [];
          list.push(botId);
          updatedByGroupId.set(entry.groupId, list);
        } catch (error) {
          const list = failedByGroupId.get(entry.groupId) ?? [];
          list.push(botId);
          failedByGroupId.set(entry.groupId, list);
          throw error;
        }
      });

      const results: ModelGroupBatchSwitchItemResult[] = normalizedItems.map((item) => ({
        groupId: item.groupId,
        revision: nextGroupById.get(item.groupId)!.revision,
        updatedBotIds: updatedByGroupId.get(item.groupId) ?? [],
        deferredRunningBotIds: deferredByGroupId.get(item.groupId) ?? [],
        materializedFailedBotIds: failedByGroupId.get(item.groupId) ?? [],
      }));
      const finalResponse: ModelGroupBatchSwitchResponse = {
        ok: true,
        committed: true,
        groups: this.projectGroups(nextGroups, [...botById.values()]),
        results,
      };
      const resultsDiffer = failedByGroupId.size > 0
        || results.some((item, idx) => {
          const initial = initialResults[idx]!;
          return JSON.stringify(item.updatedBotIds) !== JSON.stringify(initial.updatedBotIds)
            || JSON.stringify(item.materializedFailedBotIds) !== JSON.stringify(initial.materializedFailedBotIds);
        });
      if (resultsDiffer) {
        // 仅刷新该 clientRequestId 的幂等响应以保存真实写穿结果，绝不改动 nextGroups 与 revision。
        const refreshedIdempotency = nextIdempotency.map((entry) =>
          entry.clientRequestId === clientRequestId
            ? { ...entry, response: finalResponse }
            : entry,
        );
        await this.store.replace(nextGroups, refreshedIdempotency).catch(() => undefined);
      }

      this.taskBots.notifyModelGroupChange("*");
      return finalResponse;
    });
  }

  private async impact(id: string, target: TaskBotModelSpec): Promise<{ items: SwitchImpactBotItem[]; summary: SwitchImpactSummary }> {
    const group = await this.groupOrThrow(id);
    const bots = await this.taskBots.listBots();
    const members = bots.filter((bot) => bot.modelGroupId === group.id);
    const items: SwitchImpactBotItem[] = members.map((bot) => {
      const current = modelSpecFromBot(bot);
      const runningChat = bot.stats.runningChatCount > 0;
      const runningTask = bot.stats.activeTasks > 0 || (bot.stats.runningScheduleCount ?? 0) > 0;
      const runningHeartbeat = Boolean(bot.heartbeatState?.running);
      const runningGroup = Boolean(this.runtimeAccess?.isBotGroupRunning?.(bot.id));
      const runningService = Boolean(this.runtimeAccess?.isBotRunning?.(bot.id));
      const running = runningChat || runningTask || runningHeartbeat || runningGroup || runningService;
      const status: SwitchImpactBotItem["status"] = runningChat
        ? "running_chat"
        : runningTask || runningService
          ? "running_task"
          : runningHeartbeat
            ? "running_heartbeat"
            : runningGroup
              ? "running_group"
              : "idle";
      return { botId: bot.id, name: bot.name, current, status, effectTiming: (modelSpecEqual(current, target) ? "unchanged" : running ? "next_turn" : "immediate"), hasIndependentPatrolModel: Boolean(bot.heartbeat?.patrolModel || bot.heartbeat?.patrolProvider) };
    });
    return { items, summary: { totalMembers: items.length, willUpdateCount: items.filter((item) => item.effectTiming !== "unchanged").length, unchangedCount: items.filter((item) => item.effectTiming === "unchanged").length, skippedOverrideCount: 0, runningNowCount: items.filter((item) => item.status !== "idle").length, independentPatrolCount: items.filter((item) => item.hasIndependentPatrolModel).length } };
  }

  async switchPreview(id: string, input: ModelGroupSwitchInput): Promise<{ valid: true; target: TaskBotModelSpec; summary: SwitchImpactSummary; affectedBots: SwitchImpactBotItem[] }> {
    const current = await this.groupOrThrow(id);
    const target = await this.providerSpec(input, current);
    const impact = await this.impact(id, target);
    return { valid: true, target, summary: impact.summary, affectedBots: impact.items };
  }

  async switch(id: string, input: ModelGroupSwitchInput): Promise<ModelGroupMutationResult> {
    return this.update(id, input);
  }

  async detachBot(
    botId: string,
    options?: {
      patch?: UpdateTaskBotInput;
      validateWorkspacePath?: (workspacePath: string) => void;
      expectedGroupId?: string;
      expectedRevision?: number;
      syncRuntime?: boolean;
    },
  ): Promise<{ bot: TaskBotPublicView; detached: boolean; sourceGroupId?: string }> {
    return this.store.serialized(async () => {
      const bot = await this.taskBots.requireBot(botId);
      const groups = await this.store.list();
      const sourceGroup = bot.modelGroupId ? groups.find((item) => item.id === bot.modelGroupId) : undefined;
      if (options?.expectedGroupId !== undefined && bot.modelGroupId !== options.expectedGroupId) {
        throw new TaskBotValidationError("智能体所属模型分组已变更，请刷新后重试", "model_group_membership_conflict", 409);
      }
      if (options?.expectedRevision !== undefined) {
        if (!Number.isInteger(options.expectedRevision) || options.expectedRevision < 1) {
          throw new TaskBotValidationError("期望分组版本号必须为正整数", "model_group_invalid_revision", 400);
        }
        if (sourceGroup && sourceGroup.revision !== options.expectedRevision) {
          throw new TaskBotValidationError("模型分组已被其他请求修改", "model_group_revision_conflict", 409);
        }
      }

      const patch: UpdateTaskBotInput = options?.patch ? { ...options.patch } : {};
      if (sourceGroup || patch.modelGroupId === null || patch.modelGroupId === "") {
        patch.modelGroupId = null;
      }
      // 先写 bot（同步校验 patch 内字段），通过后再递增原分组版本；分组写盘失败则回滚 bot。
      const updated = await this.taskBots.updateBot(botId, patch, {
        validateWorkspacePath: options?.validateWorkspacePath,
        suppressNotify: Boolean(sourceGroup),
      });
      if (sourceGroup) {
        const now = this.now().toISOString();
        const nextGroups = groups.map((group) =>
          group.id === sourceGroup.id
            ? { ...group, revision: group.revision + 1, updatedAt: now }
            : group,
        );
        try {
          await this.store.replace(nextGroups);
        } catch (error) {
          await this.taskBots.updateBot(botId, {
            modelGroupId: bot.modelGroupId ?? null,
            provider: bot.provider,
            providerConfigId: bot.providerConfigId ?? null,
            model: bot.model ?? null,
            reasoningEffort: bot.reasoningEffort ?? null,
          }, { suppressNotify: true }).catch(() => undefined);
          throw error;
        }
      }
      if (options?.syncRuntime === true || (options?.syncRuntime !== false && Boolean(sourceGroup))) {
        await this.syncBotRuntime(botId);
      }
      if (sourceGroup) {
        this.taskBots.notifyModelGroupChange(sourceGroup.id);
      }
      return { bot: updated, detached: Boolean(sourceGroup), ...(sourceGroup ? { sourceGroupId: sourceGroup.id } : {}) };
    });
  }

  /** 在分组全局锁内执行模型字段策略校验与成员更新，避免与并发归组竞态。 */
  async updateBotWithPolicy(
    botId: string,
    patch: UpdateTaskBotInput,
    options?: { validateWorkspacePath?: (workspacePath: string) => void },
  ): Promise<TaskBotPublicView> {
    return this.store.serialized(async () => {
      const nextPatch: UpdateTaskBotInput = { ...patch };
      const policy = await this.assertBotModelPatchAllowed(botId, false, nextPatch as unknown as Record<string, unknown>);
      if (policy.staleGroup) nextPatch.modelGroupId = null;
      return this.taskBots.updateBot(botId, nextPatch, {
        validateWorkspacePath: options?.validateWorkspacePath,
      });
    });
  }

  async assertBotModelPatchAllowed(
    botId: string,
    detach: boolean,
    patch: Record<string, unknown> = {},
  ): Promise<{ modelChanged: boolean; staleGroup: boolean }> {
    const state = await this.getBotModelGroupState(botId);
    if (state.stale) return { modelChanged: false, staleGroup: true };
    if (!state.group) return { modelChanged: false, staleGroup: false };
    const hasModelFields = ["provider", "providerConfigId", "model", "reasoningEffort"].some((key) => patch[key] !== undefined);
    const modelChanged = hasModelFields && !modelSpecEqual(modelSpecFromBot(state.bot), modelSpecFromPatch(state.bot, patch));
    if (modelChanged && !detach) {
      throw new TaskBotValidationError(`智能体正在跟随模型分组「${state.group.name}」，请先移出分组`, "taskbot_managed_by_model_group", 409);
    }
    return { modelChanged, staleGroup: false };
  }

  async decorateBotViews<T extends TaskBotPublicView>(bots: readonly T[]): Promise<T[]> {
    const groups = await this.store.list();
    const byId = new Map(groups.map((group) => [group.id, group]));
    return bots.map((bot) => {
      if (!bot.modelGroupId) return { ...bot, modelConfigSource: "independent" };
      const group = byId.get(bot.modelGroupId);
      if (!group) return { ...bot, modelConfigSource: "independent" };
      return { ...bot, modelGroupName: group.name, modelGroupRevision: group.revision, modelConfigSource: "group" };
    });
  }

  async decorateBotView<T extends TaskBotPublicView>(bot: T): Promise<T> {
    return (await this.decorateBotViews([bot]))[0]!;
  }

  async providerReferences(providerId: string): Promise<Array<{ id: string; name: string; memberCount: number }>> {
    return (await this.loadGroupViews()).filter((group) => group.providerConfigId === providerId).map((group) => ({ id: group.id, name: group.name, memberCount: group.memberCount }));
  }

  onBotChange(_notice: TaskBotStoreChangeNotice): void {
    // 保留扩展点，后续可在此增加聚合广播而不改变路由契约。
  }
}
