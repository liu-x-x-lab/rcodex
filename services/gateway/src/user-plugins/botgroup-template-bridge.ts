import {
  BOTGROUP_CAPABILITIES,
  BOTGROUP_DEFAULT_AUTONOMOUS_HOPS,
  BOTGROUP_DEFAULT_PINGPONG_LIMIT,
  BOTGROUP_MAX_AUTONOMOUS_HOPS,
  BOTGROUP_MAX_GROUPS,
  BOTGROUP_MAX_GUIDELINES_CHARS,
  BOTGROUP_MAX_MEMBERS,
  BOTGROUP_MAX_PINGPONG_LIMIT,
  BotGroupValidationError,
  clampInteger,
  normalizeBotGroupCapabilities,
  normalizeBotGroupResourceScopes,
  normalizeBotGroupSpecialties,
  normalizeMemberHandle,
  parseBotGroupCapabilityPolicyMode,
  parseBotGroupPolicyVersion,
  parseBotGroupRole,
  parseBotGroupWorktreeMode,
  type BotGroupCapability,
  type BotGroupCapabilityPolicyMode,
  type BotGroupConfig,
  type BotGroupPublicView,
  type BotGroupRole,
  type BotGroupWorktreeMode,
  type CreateBotGroupInput,
} from "../botgroup/botgroup-types.js";
import {
  isProviderRuntimeEnabled,
  providerTypeToSessionProvider,
  type ProviderType,
  type StoredProviderConfig,
} from "../provider-config.js";
import { resolveProviderModelOptions } from "../provider-model-options.js";
import { describeProviderDefaultModel } from "../provider-model-resolution.js";
import type { RuntimeModelOption } from "../runtime-models.js";
import type { SessionProvider, SessionReasoningEffort } from "../session.js";
import {
  listAvailableTaskBotSkills,
  type TaskBotAvailableSkill,
  type TaskBotSkillBinding,
} from "../taskbot-skills.js";
import type { TaskBotStore } from "../taskbot-store.js";
import {
  TASKBOT_MAX_BOTS,
  TaskBotValidationError,
  assertValidBotId,
  parseTaskBotProvider,
  type TaskBotPublicView,
} from "../taskbot-types.js";
import {
  redactTemplateSensitivity,
  scanTemplateSensitivity,
} from "../templates/template-sanitizer.js";
import {
  parseRecommendedSkills,
  parseTemplateAvatarSnapshot,
  type SanitizationFinding,
  type TemplateAvatarSnapshot,
} from "../templates/template-types.js";
import { PluginRpcError } from "./rpc-service.js";

export const BOTGROUP_TEMPLATE_SCHEMA_VERSION = 1 as const;
export const BOTGROUP_TEMPLATE_KIND = "rcodex.botgroup-template" as const;
export const BOTGROUP_TEMPLATE_MAX_BYTES = 128 * 1024;
export const BOTGROUP_CLONE_MAX_PROVIDERS = 64;
export const BOTGROUP_CLONE_MAX_MODELS_PER_PROVIDER = 256;
export const BOTGROUP_CLONE_MAX_EXISTING_BOTS = 100;
export const BOTGROUP_IMPORT_IDEMPOTENCY_TTL_MS = 5 * 60_000;
export const BOTGROUP_IMPORT_IDEMPOTENCY_MAX_ENTRIES = 64;
export const BOTGROUP_IMPORT_RATE_LIMIT_PER_MIN = 5;

const HIGH_RISK_CAPABILITY_SET = new Set<BotGroupCapability>([
  "git.push_feature",
  "pr.create",
  "deploy.production",
]);

const VALID_BOTGROUP_CAPABILITY_SET = new Set<string>(BOTGROUP_CAPABILITIES);
const PRIVATE_HOST_RE =
  /(?:^|[^\d.])(?:10(?:\.\d{1,3}){3}|127(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})(?=$|[^\d.])|\blocalhost\b|(?:\[::1\]|(?:^|[:\s])(?:0:0:0:0:0:0:0:1|::1)(?:$|[/:,\s]))|[a-z0-9-]+\.(?:local|lan|internal|corp)\b/i;
const DRIVE_PATH_RE = /(?:^|[:\s])[A-Za-z]:[\\/]/;
const WINDOWS_UNC_SCOPE_RE = /(?:^|:)\s*\\\\[^\\\s]+\\[^\\\s]+/;
const UNIX_ABS_SCOPE_RE = /(?:^|:)\s*(?:\/|~\/)/;

export interface BotGroupTemplateBotV1 {
  sourceBotIdHint?: string;
  name: string;
  description: string;
  avatar?: TemplateAvatarSnapshot;
  skills?: string[];
  provider?: SessionProvider;
  providerLabel?: string;
  model?: string;
  reasoningEffort?: SessionReasoningEffort | null;
}

export interface BotGroupTemplateMemberV1 {
  handle: string;
  role: BotGroupRole;
  focus: string;
  specialties?: string[];
  /** 严格区分 undefined（按 role 推导）与 []（显式零授权）。 */
  capabilities?: BotGroupCapability[];
  resourceScopes?: string[];
  policyVersion?: number;
  bot: BotGroupTemplateBotV1;
}

export interface BotGroupTemplateV1 {
  schemaVersion: 1;
  kind: "rcodex.botgroup-template";
  exportedAt: string;
  group: {
    name: string;
    description: string;
    worktreeMode?: BotGroupWorktreeMode;
    sourceBlueprintId?: string;
    capabilityPolicyMode?: BotGroupCapabilityPolicyMode;
    orchestration: {
      taskIsolationMode?: "legacy" | "shadow" | "enforced";
      autonomousEnabled?: boolean;
      maxAutonomousHops?: number;
      maxPingPongRounds?: number;
      guidelines?: string;
      autoRouteModelHint?: string;
    };
  };
  members: BotGroupTemplateMemberV1[];
}

export interface BotGroupExportTemplateResult {
  template: BotGroupTemplateV1;
  markdownText: string;
  sanitization: {
    redactedCount: number;
    findings: SanitizationFinding[];
  };
}

export interface CloneResourceModelItem {
  id: string;
  label: string;
  supportedReasoningEfforts?: SessionReasoningEffort[];
  defaultEffort?: SessionReasoningEffort;
}

export interface CloneResourceProviderItem {
  providerConfigId: string;
  provider: SessionProvider;
  type: ProviderType;
  displayName: string;
  defaultModel?: string;
  models: CloneResourceModelItem[];
}

export interface CloneResourceBotItem {
  id: string;
  name: string;
  description: string;
  avatar: TemplateAvatarSnapshot;
  provider: SessionProvider;
  providerConfigId?: string;
  model?: string;
  reasoningEffort?: string;
  enabled: boolean;
  groupCount: number;
}

export interface BotGroupCloneResourcesResult {
  providers: CloneResourceProviderItem[];
  existingBots: CloneResourceBotItem[];
  existingGroupNames: string[];
  limits: {
    maxGroups: number;
    maxMembers: number;
    maxBots: number;
    maxTemplateBytes: number;
  };
}

export interface CloneModelSelectionInput {
  provider: SessionProvider;
  providerConfigId?: string;
  model?: string;
  reasoningEffort?: SessionReasoningEffort | null;
}

export interface CloneMemberPlanInput {
  handle: string;
  mode: "reuse" | "create";
  reuseBotId?: string;
  botName?: string;
  modelSelection?: CloneModelSelectionInput;
}

export interface BotGroupImportOverridesInput {
  groupName?: string;
  description?: string;
  capabilityPolicyMode?: BotGroupCapabilityPolicyMode;
  memberPlans?: CloneMemberPlanInput[];
}

export interface BotGroupPreviewImportInput {
  template?: BotGroupTemplateV1;
  templateJson?: string;
  overrides?: BotGroupImportOverridesInput;
}

export interface CloneMemberResolutionView {
  handle: string;
  role: BotGroupRole;
  mode: "reuse" | "create";
  botName: string;
  reuseBotId?: string;
  mappingStatus: "reused" | "matched" | "fallback" | "needs_selection";
  resolvedModel?: {
    provider: SessionProvider;
    providerConfigId?: string;
    providerLabel?: string;
    model?: string;
    reasoningEffort?: SessionReasoningEffort | null;
  };
  missingSkills: string[];
  highRiskCapabilities: BotGroupCapability[];
  warnings: string[];
}

export interface BotGroupPreviewImportResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  suggestedGroupName: string;
  groupNameConflict: boolean;
  capacity: {
    groupsCurrent: number;
    groupsLimit: number;
    botsCurrent: number;
    botsLimit: number;
    willCreateBots: number;
  };
  memberResolutions: CloneMemberResolutionView[];
  missingSkills: Array<{ skillName: string; memberHandles: string[] }>;
  hasHighRiskCapabilities: boolean;
}

export interface BotGroupImportTemplateInput extends BotGroupPreviewImportInput {
  clientRequestId: string;
  confirmedByUser: true;
}

export interface BotGroupImportTemplateResult {
  ok: true;
  group: BotGroupPublicView;
  createdBots: TaskBotPublicView[];
  reusedBotIds: string[];
  missingSkills: Array<{ skillName: string; memberHandles: string[] }>;
  warnings: string[];
}

export interface BotGroupTemplateBridgeDeps {
  botGroupStore: {
    listGroups: () => Promise<BotGroupConfig[]>;
    getGroup: (groupId: string) => Promise<BotGroupConfig | undefined>;
  };
  taskBotStore: Pick<TaskBotStore, "listBots" | "getBot" | "createBot" | "deleteBot">;
  createGroup: (input: CreateBotGroupInput) => Promise<BotGroupPublicView>;
  providers: {
    list: () => StoredProviderConfig[];
    get: (id: string) => StoredProviderConfig | undefined;
  };
  modelDiscovery?: {
    cachedModelOptions: () => Map<string, RuntimeModelOption[]>;
    supports: (
      sessionProvider: SessionProvider | undefined,
      model: string | undefined,
      effort: string,
      providerConfigId?: string,
    ) => Promise<boolean>;
    getDefaultReasoningEffort: (
      sessionProvider: SessionProvider | undefined,
      model: string | undefined,
      providerConfigId?: string,
    ) => string | undefined;
  };
  listAvailableSkills?: () => Promise<TaskBotAvailableSkill[]>;
  refreshBotHeartbeat?: (botId: string) => Promise<void>;
  now?: () => Date;
}

interface CachedImportEntry {
  expiresAtMs: number;
  result: BotGroupImportTemplateResult;
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function assertPayloadSizeLimit(payload: unknown): void {
  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload ?? {});
  const bytes = Buffer.byteLength(serialized, "utf8");
  if (bytes > BOTGROUP_TEMPLATE_MAX_BYTES) {
    throw new PluginRpcError(
      413,
      "PAYLOAD_TOO_LARGE",
      `模板请求体超过 ${BOTGROUP_TEMPLATE_MAX_BYTES / 1024} KiB 上限`,
    );
  }
}

function checkForbiddenPathFields(rawInput: unknown): void {
  const root = asObject(rawInput);
  if (!root) return;
  const overrides = asObject(root.overrides);
  let templateObj = asObject(root.template);
  if (!templateObj && typeof root.templateJson === "string") {
    try {
      templateObj = asObject(JSON.parse(root.templateJson));
    } catch {
      // JSON 语法错误留待 parseTemplateFromInput 统一报 400
    }
  }
  const templateGroup = asObject(templateObj?.group);

  const candidates: Array<Record<string, unknown> | undefined> = [
    root,
    overrides,
    templateObj,
    templateGroup,
  ];
  if (Array.isArray(overrides?.memberPlans)) {
    for (const plan of overrides.memberPlans) {
      candidates.push(asObject(plan));
    }
  }
  if (Array.isArray(templateObj?.members)) {
    for (const member of templateObj.members) {
      const mObj = asObject(member);
      candidates.push(mObj);
      candidates.push(asObject(mObj?.bot));
    }
  }

  for (const obj of candidates) {
    if (!obj) continue;
    if (
      obj.workspacePath !== undefined
      || obj.managedDataRoot !== undefined
      || obj.repoKnowledgePaths !== undefined
    ) {
      throw new PluginRpcError(
        400,
        "INVALID_PARAMS",
        "安全策略禁止通过模板导入绑定宿主机路径（workspacePath / managedDataRoot / repoKnowledgePaths）",
      );
    }
  }
}

function filterSafeResourceScopes(
  scopes: readonly string[] | undefined,
  memberIndex: number,
  findings: SanitizationFinding[],
): string[] | undefined {
  if (scopes === undefined) return undefined;
  const safe: string[] = [];
  for (const rawScope of scopes) {
    const scope = rawScope.trim();
    if (!scope) continue;
    let blockedRule: SanitizationFinding["ruleId"] | null = null;
    if (DRIVE_PATH_RE.test(scope) || WINDOWS_UNC_SCOPE_RE.test(scope)) {
      blockedRule = "abs_windows_path";
    } else if (UNIX_ABS_SCOPE_RE.test(scope) || scope.includes("..")) {
      blockedRule = "abs_unix_path";
    } else if (PRIVATE_HOST_RE.test(scope)) {
      blockedRule = "private_ip";
    } else if (/^https?:\/\/[^/\s]+@/i.test(scope)) {
      blockedRule = "secret_token";
    }
    if (blockedRule) {
      findings.push({
        ruleId: blockedRule,
        severity: "warn",
        field: `members[${memberIndex}].resourceScopes`,
        line: 1,
        matchPreview: scope.slice(0, 32),
        suggestion: "已自动剥离包含绝对路径、上级穿越或内网地址的资源作用域规则",
      });
      continue;
    }
    safe.push(scope);
  }
  return safe;
}

function sanitizeExportText(
  value: string,
  field: string,
  findings: SanitizationFinding[],
): string {
  if (!value) return value;
  const hits = scanTemplateSensitivity({ description: value });
  for (const hit of hits) {
    findings.push({ ...hit, field });
  }
  return redactTemplateSensitivity({ description: value }).description ?? value;
}

/** 将脱敏后的 BotGroupTemplateV1 确定性渲染为人类可读 Markdown 文本。 */
export function renderBotGroupTemplateMarkdown(template: BotGroupTemplateV1): string {
  const lines: string[] = [];
  lines.push(`# 协作群模板：${template.group.name}`);
  lines.push("");
  if (template.group.description) {
    lines.push(template.group.description);
    lines.push("");
  }
  lines.push("## 协作编排配置");
  lines.push(`- 导出时间：${template.exportedAt}`);
  lines.push(`- 成员数量：${template.members.length}`);
  if (template.group.worktreeMode) {
    lines.push(`- 工作区隔离模式：${template.group.worktreeMode}`);
  }
  if (template.group.capabilityPolicyMode) {
    lines.push(`- 权限策略模式：${template.group.capabilityPolicyMode}`);
  }
  const orch = template.group.orchestration;
  if (orch.autonomousEnabled !== undefined) {
    lines.push(`- 自主协作：${orch.autonomousEnabled ? "开启" : "关闭"}`);
  }
  if (orch.maxAutonomousHops !== undefined) {
    lines.push(`- 最大自主接力跳数：${orch.maxAutonomousHops}`);
  }
  if (orch.maxPingPongRounds !== undefined) {
    lines.push(`- 最大往复轮数：${orch.maxPingPongRounds}`);
  }
  if (orch.autoRouteModelHint) {
    lines.push(`- 自动路由模型提示：${orch.autoRouteModelHint}`);
  }
  if (orch.guidelines) {
    lines.push("");
    lines.push("### 协作约定");
    lines.push(orch.guidelines);
  }

  lines.push("");
  lines.push("## 成员列表");
  for (const m of template.members) {
    const modelText = [m.bot.provider, m.bot.model, m.bot.reasoningEffort]
      .filter((x): x is string => typeof x === "string" && x.length > 0)
      .join(" / ");
    lines.push("");
    lines.push(`### @${m.handle}（${m.bot.name}）`);
    lines.push(`- 角色：${m.role}`);
    if (m.focus) lines.push(`- 专注领域：${m.focus}`);
    if (m.bot.description) lines.push(`- 简介：${m.bot.description}`);
    if (modelText) lines.push(`- 模型参考：${modelText}`);
    if (m.specialties && m.specialties.length > 0) {
      lines.push(`- 专长标签：${m.specialties.join("、")}`);
    }
    if (m.bot.skills && m.bot.skills.length > 0) {
      lines.push(`- 技能清单：${m.bot.skills.join("、")}`);
    }
    if (m.capabilities !== undefined) {
      lines.push(`- 显式权限：${m.capabilities.length > 0 ? m.capabilities.join(", ") : "无（显式零授权）"}`);
    }
    if (m.resourceScopes !== undefined) {
      lines.push(`- 资源作用域：${m.resourceScopes.length > 0 ? m.resourceScopes.join(", ") : "空"}`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

function parseTemplateObject(raw: unknown): BotGroupTemplateV1 {
  const obj = asObject(raw);
  if (!obj) {
    throw new PluginRpcError(400, "INVALID_PARAMS", "模板内容必须为 JSON 对象");
  }
  if (obj.schemaVersion !== BOTGROUP_TEMPLATE_SCHEMA_VERSION) {
    throw new PluginRpcError(400, "INVALID_PARAMS", "不支持的模板版本（仅支持 schemaVersion: 1）");
  }
  if (obj.kind !== BOTGROUP_TEMPLATE_KIND) {
    throw new PluginRpcError(400, "INVALID_PARAMS", `模板类型不匹配（期望 ${BOTGROUP_TEMPLATE_KIND}）`);
  }

  const groupObj = asObject(obj.group);
  if (!groupObj) {
    throw new PluginRpcError(400, "INVALID_PARAMS", "模板缺少 group 字段");
  }
  const groupName = typeof groupObj.name === "string" ? groupObj.name.replace(/\s+/g, " ").trim() : "";
  if (!groupName || groupName.length > 80) {
    throw new PluginRpcError(400, "INVALID_PARAMS", "模板群名称不能为空且不超过 80 字");
  }
  const groupDesc = typeof groupObj.description === "string" ? groupObj.description.trim().slice(0, 500) : "";

  const worktreeMode = groupObj.worktreeMode !== undefined
    ? parseBotGroupWorktreeMode(groupObj.worktreeMode, "isolated")
    : undefined;
  const sourceBlueprintId = typeof groupObj.sourceBlueprintId === "string" && groupObj.sourceBlueprintId.trim()
    ? groupObj.sourceBlueprintId.trim().slice(0, 64)
    : undefined;
  const capabilityPolicyMode = groupObj.capabilityPolicyMode !== undefined
    ? parseBotGroupCapabilityPolicyMode(groupObj.capabilityPolicyMode, "shadow")
    : undefined;

  const orchObj = asObject(groupObj.orchestration) ?? {};
  const taskIsolationMode =
    orchObj.taskIsolationMode === "legacy"
    || orchObj.taskIsolationMode === "shadow"
    || orchObj.taskIsolationMode === "enforced"
      ? orchObj.taskIsolationMode
      : undefined;
  const autonomousEnabled = typeof orchObj.autonomousEnabled === "boolean"
    ? orchObj.autonomousEnabled
    : undefined;
  const maxAutonomousHops = orchObj.maxAutonomousHops !== undefined
    ? clampInteger(orchObj.maxAutonomousHops, BOTGROUP_DEFAULT_AUTONOMOUS_HOPS, 1, BOTGROUP_MAX_AUTONOMOUS_HOPS)
    : undefined;
  const maxPingPongRounds = orchObj.maxPingPongRounds !== undefined
    ? clampInteger(orchObj.maxPingPongRounds, BOTGROUP_DEFAULT_PINGPONG_LIMIT, 1, BOTGROUP_MAX_PINGPONG_LIMIT)
    : undefined;
  const guidelines = typeof orchObj.guidelines === "string" && orchObj.guidelines.trim()
    ? orchObj.guidelines.trim().slice(0, BOTGROUP_MAX_GUIDELINES_CHARS)
    : undefined;
  const autoRouteModelHint = typeof orchObj.autoRouteModelHint === "string" && orchObj.autoRouteModelHint.trim()
    ? orchObj.autoRouteModelHint.trim().slice(0, 128)
    : undefined;

  if (!Array.isArray(obj.members) || obj.members.length === 0) {
    throw new PluginRpcError(400, "INVALID_PARAMS", "模板至少需要包含 1 名成员");
  }
  if (obj.members.length > BOTGROUP_MAX_MEMBERS) {
    throw new PluginRpcError(400, "INVALID_PARAMS", `单个协作群最多包含 ${BOTGROUP_MAX_MEMBERS} 名成员`);
  }

  const members: BotGroupTemplateMemberV1[] = [];
  const usedHandles = new Set<string>();
  let leadCount = 0;

  for (let i = 0; i < obj.members.length; i += 1) {
    const mObj = asObject(obj.members[i]);
    if (!mObj) {
      throw new PluginRpcError(400, "INVALID_PARAMS", `第 ${i + 1} 名成员格式无效`);
    }
    const role = parseBotGroupRole(mObj.role);
    if (role === "lead") leadCount += 1;

    const botObj = asObject(mObj.bot);
    if (!botObj) {
      throw new PluginRpcError(400, "INVALID_PARAMS", `第 ${i + 1} 名成员缺少 bot 定义`);
    }
    const botName = typeof botObj.name === "string" ? botObj.name.replace(/\s+/g, " ").trim().slice(0, 64) : "";
    if (!botName) {
      throw new PluginRpcError(400, "INVALID_PARAMS", `第 ${i + 1} 名成员缺少 bot.name`);
    }

    let handle = normalizeMemberHandle(
      typeof mObj.handle === "string" ? mObj.handle : undefined,
      `member-${i + 1}`,
    );
    if (usedHandles.has(handle.toLowerCase())) {
      let suffix = 2;
      while (usedHandles.has(`${handle.slice(0, 24)}-${suffix}`.toLowerCase())) {
        suffix += 1;
      }
      handle = `${handle.slice(0, 24)}-${suffix}`;
    }
    usedHandles.add(handle.toLowerCase());

    const focus = typeof mObj.focus === "string" ? mObj.focus.trim().slice(0, 300) : "";
    const specialties = normalizeBotGroupSpecialties(mObj.specialties, true);
    const capabilities = normalizeBotGroupCapabilities(mObj.capabilities, true);
    const rawScopes = normalizeBotGroupResourceScopes(mObj.resourceScopes, true);
    const dummyFindings: SanitizationFinding[] = [];
    const resourceScopes = filterSafeResourceScopes(rawScopes, i, dummyFindings);
    const policyVersion = parseBotGroupPolicyVersion(mObj.policyVersion, true);

    let botProvider: SessionProvider | undefined;
    if (typeof botObj.provider === "string" && botObj.provider.trim()) {
      botProvider = parseTaskBotProvider(botObj.provider);
    }
    const botModel = typeof botObj.model === "string" && botObj.model.trim()
      ? botObj.model.trim().slice(0, 160)
      : undefined;
    const botReasoningEffort = botObj.reasoningEffort === null
      ? null
      : typeof botObj.reasoningEffort === "string" && botObj.reasoningEffort.trim()
        ? (botObj.reasoningEffort.trim() as SessionReasoningEffort)
        : undefined;
    const botSkills = Array.isArray(botObj.skills) ? parseRecommendedSkills(botObj.skills) : undefined;

    members.push({
      handle,
      role,
      focus,
      ...(specialties !== undefined ? { specialties } : {}),
      ...(capabilities !== undefined ? { capabilities } : {}),
      ...(resourceScopes !== undefined ? { resourceScopes } : {}),
      ...(policyVersion !== undefined ? { policyVersion } : {}),
      bot: {
        ...(typeof botObj.sourceBotIdHint === "string" && botObj.sourceBotIdHint.trim()
          ? { sourceBotIdHint: botObj.sourceBotIdHint.trim().slice(0, 64) }
          : {}),
        name: botName,
        description: typeof botObj.description === "string" ? botObj.description.trim().slice(0, 500) : "",
        avatar: parseTemplateAvatarSnapshot(botObj.avatar, botName || handle),
        ...(botSkills && botSkills.length > 0 ? { skills: botSkills } : {}),
        ...(botProvider ? { provider: botProvider } : {}),
        ...(typeof botObj.providerLabel === "string" && botObj.providerLabel.trim()
          ? { providerLabel: botObj.providerLabel.trim().slice(0, 80) }
          : {}),
        ...(botModel ? { model: botModel } : {}),
        ...(botReasoningEffort !== undefined ? { reasoningEffort: botReasoningEffort } : {}),
      },
    });
  }

  if (leadCount !== 1) {
    throw new PluginRpcError(400, "INVALID_PARAMS", "协作群必须且只能包含 1 名 Lead 成员");
  }

  return {
    schemaVersion: BOTGROUP_TEMPLATE_SCHEMA_VERSION,
    kind: BOTGROUP_TEMPLATE_KIND,
    exportedAt: typeof obj.exportedAt === "string" && obj.exportedAt.trim()
      ? obj.exportedAt.trim()
      : new Date().toISOString(),
    group: {
      name: groupName,
      description: groupDesc,
      ...(worktreeMode ? { worktreeMode } : {}),
      ...(sourceBlueprintId ? { sourceBlueprintId } : {}),
      ...(capabilityPolicyMode ? { capabilityPolicyMode } : {}),
      orchestration: {
        ...(taskIsolationMode ? { taskIsolationMode } : {}),
        ...(autonomousEnabled !== undefined ? { autonomousEnabled } : {}),
        ...(maxAutonomousHops !== undefined ? { maxAutonomousHops } : {}),
        ...(maxPingPongRounds !== undefined ? { maxPingPongRounds } : {}),
        ...(guidelines ? { guidelines } : {}),
        ...(autoRouteModelHint ? { autoRouteModelHint } : {}),
      },
    },
    members,
  };
}

function parseTemplateFromInput(input: BotGroupPreviewImportInput): BotGroupTemplateV1 {
  if (input.template !== undefined) {
    return parseTemplateObject(input.template);
  }
  if (typeof input.templateJson === "string") {
    if (Buffer.byteLength(input.templateJson, "utf8") > BOTGROUP_TEMPLATE_MAX_BYTES) {
      throw new PluginRpcError(
        413,
        "PAYLOAD_TOO_LARGE",
        `模板 JSON 大小超过 ${BOTGROUP_TEMPLATE_MAX_BYTES / 1024} KiB 上限`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.templateJson);
    } catch {
      throw new PluginRpcError(400, "INVALID_PARAMS", "模板 JSON 解析失败，请检查语法");
    }
    return parseTemplateObject(parsed);
  }
  throw new PluginRpcError(400, "INVALID_PARAMS", "缺少 template 或 templateJson 参数");
}

function suggestUniqueGroupName(desiredName: string, existingNames: readonly string[]): {
  suggested: string;
  conflict: boolean;
} {
  const existingSet = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  const base = desiredName.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!existingSet.has(base.toLowerCase())) {
    return { suggested: base, conflict: false };
  }
  const firstCandidate = `${base.slice(0, 74)}（副本）`;
  if (!existingSet.has(firstCandidate.toLowerCase())) {
    return { suggested: firstCandidate, conflict: true };
  }
  for (let i = 2; i <= 99; i += 1) {
    const suffix = `（副本 ${i}）`;
    const candidate = `${base.slice(0, 80 - suffix.length)}${suffix}`;
    if (!existingSet.has(candidate.toLowerCase())) {
      return { suggested: candidate, conflict: true };
    }
  }
  return { suggested: `${base.slice(0, 70)}-${Date.now().toString(36).slice(-4)}`, conflict: true };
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
  skillNames: readonly string[],
  catalogLookup: ReadonlyMap<string, TaskBotAvailableSkill>,
): { bindings: TaskBotSkillBinding[]; missing: string[] } {
  const bindings: TaskBotSkillBinding[] = [];
  const missing: string[] = [];
  const seenIds = new Set<string>();
  for (const rawName of skillNames) {
    const key = rawName.trim().toLowerCase();
    if (!key) continue;
    const matched = catalogLookup.get(key);
    if (matched) {
      const canonical = matched.id.toLowerCase();
      if (!seenIds.has(canonical)) {
        seenIds.add(canonical);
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

function normalizeModelSelection(raw: unknown): CloneModelSelectionInput | undefined {
  const obj = asObject(raw);
  if (!obj) return undefined;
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

/**
 * 协作群脱敏导出、跨机资源快照、导入预检与原子克隆桥接服务。
 * 独立于 rpc-service.ts，便于单测隔离与严格边界控制。
 */
export class BotGroupTemplateBridge {
  private readonly now: () => Date;
  private readonly listSkillsImpl: () => Promise<TaskBotAvailableSkill[]>;
  private readonly importCache = new Map<string, CachedImportEntry>();
  private readonly importInFlight = new Map<string, Promise<BotGroupImportTemplateResult>>();

  constructor(private readonly deps: BotGroupTemplateBridgeDeps) {
    this.now = deps.now ?? (() => new Date());
    this.listSkillsImpl = deps.listAvailableSkills ?? (() => listAvailableTaskBotSkills());
  }

  private async listSkillsSafe(): Promise<TaskBotAvailableSkill[]> {
    return await this.listSkillsImpl().catch(() => [] as TaskBotAvailableSkill[]);
  }

  private pruneImportCache(nowMs: number): void {
    for (const [key, entry] of this.importCache) {
      if (entry.expiresAtMs <= nowMs) {
        this.importCache.delete(key);
      }
    }
    while (this.importCache.size >= BOTGROUP_IMPORT_IDEMPOTENCY_MAX_ENTRIES) {
      const oldest = this.importCache.keys().next().value;
      if (oldest === undefined) break;
      this.importCache.delete(oldest);
    }
  }

  private listSanitizedProviders(): CloneResourceProviderItem[] {
    const cachedMap = this.deps.modelDiscovery?.cachedModelOptions() ?? new Map<string, RuntimeModelOption[]>();
    const enabled = this.deps.providers
      .list()
      .filter((p) => isProviderRuntimeEnabled(p))
      .slice()
      .sort((a, b) => a.order - b.order)
      .slice(0, BOTGROUP_CLONE_MAX_PROVIDERS);

    return enabled.map((provider) => {
      const sessionProvider = providerTypeToSessionProvider(provider.type);
      const rawOptions = cachedMap.get(provider.id) ?? resolveProviderModelOptions(provider, []);
      const defaultDesc = describeProviderDefaultModel(provider);
      const defaultModel = defaultDesc.defaultModel || provider.defaultModel.trim() || rawOptions[0]?.id;
      const models: CloneResourceModelItem[] = rawOptions
        .slice(0, BOTGROUP_CLONE_MAX_MODELS_PER_PROVIDER)
        .map((opt) => {
          const defaultEffort = (opt.reasoning?.defaultEffort
            ?? this.deps.modelDiscovery?.getDefaultReasoningEffort(sessionProvider, opt.id, provider.id)) as
            | SessionReasoningEffort
            | undefined;
          return {
            id: opt.id,
            label: opt.label || opt.id,
            ...(opt.supportedReasoningEfforts && opt.supportedReasoningEfforts.length > 0
              ? { supportedReasoningEfforts: [...opt.supportedReasoningEfforts] }
              : {}),
            ...(defaultEffort ? { defaultEffort } : {}),
          };
        });
      return {
        providerConfigId: provider.id,
        provider: sessionProvider,
        type: provider.type,
        displayName: provider.displayName || provider.id,
        ...(defaultModel ? { defaultModel } : {}),
        models,
      };
    });
  }

  async exportTemplate(groupId: string): Promise<BotGroupExportTemplateResult> {
    const normalizedId = typeof groupId === "string" ? groupId.trim() : "";
    if (!normalizedId) {
      throw new PluginRpcError(400, "INVALID_PARAMS", "缺少 groupId 参数");
    }
    const group = await this.deps.botGroupStore.getGroup(normalizedId);
    if (!group) {
      throw new PluginRpcError(404, "NOT_FOUND", `找不到协作群: ${normalizedId}`);
    }

    const findings: SanitizationFinding[] = [];
    const safeName = sanitizeExportText(group.name, "group.name", findings);
    const safeDesc = sanitizeExportText(group.description ?? "", "group.description", findings);
    const safeGuidelines = group.orchestration.guidelines
      ? sanitizeExportText(group.orchestration.guidelines, "group.orchestration.guidelines", findings)
      : undefined;

    const members: BotGroupTemplateMemberV1[] = [];
    for (let i = 0; i < group.members.length; i += 1) {
      const member = group.members[i]!;
      const bot = await this.deps.taskBotStore.getBot(member.botId);
      const safeFocus = sanitizeExportText(member.focus ?? "", `members[${i}].focus`, findings);
      const safeSpecialties = member.specialties?.map((s, idx) =>
        sanitizeExportText(s, `members[${i}].specialties[${idx}]`, findings),
      );
      const safeResourceScopes = filterSafeResourceScopes(member.resourceScopes, i, findings);
      const safeCapabilities = member.capabilities !== undefined
        ? member.capabilities.filter((cap) => VALID_BOTGROUP_CAPABILITY_SET.has(cap))
        : undefined;

      const botName = sanitizeExportText(bot?.name ?? member.handle, `members[${i}].bot.name`, findings);
      const botDesc = sanitizeExportText(bot?.description ?? "", `members[${i}].bot.description`, findings);
      const skillNames = (bot?.skills ?? [])
        .map((s) => s.id || s.name)
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0 && !s.includes("/") && !s.includes("\\"));
      const providerCfg = bot?.providerConfigId ? this.deps.providers.get(bot.providerConfigId) : undefined;
      const safeProviderLabel = providerCfg?.displayName
        ? sanitizeExportText(providerCfg.displayName, `members[${i}].bot.providerLabel`, findings)
        : undefined;

      members.push({
        handle: member.handle,
        role: member.role,
        focus: safeFocus,
        ...(safeSpecialties && safeSpecialties.length > 0 ? { specialties: safeSpecialties } : {}),
        ...(safeCapabilities !== undefined ? { capabilities: safeCapabilities } : {}),
        ...(safeResourceScopes !== undefined ? { resourceScopes: safeResourceScopes } : {}),
        ...(member.policyVersion !== undefined ? { policyVersion: member.policyVersion } : {}),
        bot: {
          sourceBotIdHint: member.botId,
          name: botName,
          description: botDesc,
          avatar: parseTemplateAvatarSnapshot(bot?.avatar, botName || member.handle),
          ...(skillNames.length > 0 ? { skills: Array.from(new Set(skillNames)) } : {}),
          ...(bot?.provider ? { provider: bot.provider } : {}),
          ...(safeProviderLabel ? { providerLabel: safeProviderLabel } : {}),
          ...(bot?.model ? { model: bot.model } : {}),
          ...(bot?.reasoningEffort !== undefined
            ? { reasoningEffort: bot.reasoningEffort as SessionReasoningEffort | null }
            : {}),
        },
      });
    }

    const template: BotGroupTemplateV1 = {
      schemaVersion: BOTGROUP_TEMPLATE_SCHEMA_VERSION,
      kind: BOTGROUP_TEMPLATE_KIND,
      exportedAt: this.now().toISOString(),
      group: {
        name: safeName,
        description: safeDesc,
        ...(group.worktreeMode ? { worktreeMode: group.worktreeMode } : {}),
        ...(group.sourceBlueprintId ? { sourceBlueprintId: group.sourceBlueprintId } : {}),
        ...(group.capabilityPolicyMode ? { capabilityPolicyMode: group.capabilityPolicyMode } : {}),
        orchestration: {
          ...(group.orchestration.taskIsolationMode ? { taskIsolationMode: group.orchestration.taskIsolationMode } : {}),
          ...(group.orchestration.autonomousEnabled !== undefined
            ? { autonomousEnabled: group.orchestration.autonomousEnabled }
            : {}),
          ...(group.orchestration.maxAutonomousHops !== undefined
            ? { maxAutonomousHops: group.orchestration.maxAutonomousHops }
            : {}),
          ...(group.orchestration.maxPingPongRounds !== undefined
            ? { maxPingPongRounds: group.orchestration.maxPingPongRounds }
            : {}),
          ...(safeGuidelines ? { guidelines: safeGuidelines } : {}),
          ...(group.orchestration.autoRouteModel
            ? { autoRouteModelHint: group.orchestration.autoRouteModel }
            : {}),
        },
      },
      members,
    };

    return {
      template,
      markdownText: renderBotGroupTemplateMarkdown(template),
      sanitization: {
        redactedCount: findings.length,
        findings,
      },
    };
  }

  async getCloneResources(): Promise<BotGroupCloneResourcesResult> {
    const [groups, bots] = await Promise.all([
      this.deps.botGroupStore.listGroups(),
      this.deps.taskBotStore.listBots(),
    ]);

    const botGroupCounts = new Map<string, number>();
    for (const g of groups) {
      for (const m of g.members) {
        botGroupCounts.set(m.botId, (botGroupCounts.get(m.botId) ?? 0) + 1);
      }
    }

    const providers = this.listSanitizedProviders();
    const existingBots: CloneResourceBotItem[] = bots
      .slice(0, BOTGROUP_CLONE_MAX_EXISTING_BOTS)
      .map((bot) => ({
        id: bot.id,
        name: bot.name,
        description: bot.description,
        avatar: parseTemplateAvatarSnapshot(bot.avatar, bot.name || bot.id),
        provider: bot.provider,
        ...(bot.providerConfigId ? { providerConfigId: bot.providerConfigId } : {}),
        ...(bot.model ? { model: bot.model } : {}),
        ...(bot.reasoningEffort ? { reasoningEffort: bot.reasoningEffort } : {}),
        enabled: bot.enabled,
        groupCount: botGroupCounts.get(bot.id) ?? 0,
      }));

    return {
      providers,
      existingBots,
      existingGroupNames: groups.slice(0, BOTGROUP_MAX_GROUPS).map((g) => g.name),
      limits: {
        maxGroups: BOTGROUP_MAX_GROUPS,
        maxMembers: BOTGROUP_MAX_MEMBERS,
        maxBots: TASKBOT_MAX_BOTS,
        maxTemplateBytes: BOTGROUP_TEMPLATE_MAX_BYTES,
      },
    };
  }

  private async resolveModelForMember(
    member: BotGroupTemplateMemberV1,
    explicitSelection: CloneModelSelectionInput | undefined,
    providers: readonly CloneResourceProviderItem[],
  ): Promise<{
    mappingStatus: "matched" | "fallback" | "needs_selection";
    resolvedModel?: {
      provider: SessionProvider;
      providerConfigId?: string;
      providerLabel?: string;
      model?: string;
      reasoningEffort?: SessionReasoningEffort | null;
    };
    warnings: string[];
    error?: string;
  }> {
    const warnings: string[] = [];
    const desiredProvider = explicitSelection?.provider ?? member.bot.provider;
    const desiredProviderConfigId = explicitSelection?.providerConfigId;
    const desiredModel = explicitSelection ? explicitSelection.model : member.bot.model;
    const desiredEffort = explicitSelection
      ? explicitSelection.reasoningEffort
      : member.bot.reasoningEffort;

    let matchedProvider: CloneResourceProviderItem | undefined;
    if (desiredProviderConfigId) {
      matchedProvider = providers.find((p) => p.providerConfigId === desiredProviderConfigId);
    } else if (desiredProvider) {
      matchedProvider = providers.find((p) => {
        if (p.provider !== desiredProvider) return false;
        if (!desiredModel) return true;
        return p.models.length === 0 || p.models.some((m) => m.id === desiredModel);
      }) ?? providers.find((p) => p.provider === desiredProvider);
    }

    if (!matchedProvider) {
      return {
        mappingStatus: "needs_selection",
        warnings,
        error: `成员 @${member.handle} 需要的模型源（${desiredProvider || "未指定"}）在本机未启用，请手动选择可用模型`,
      };
    }

    const chosenModel = desiredModel || matchedProvider.defaultModel;
    const modelOption = chosenModel
      ? matchedProvider.models.find((m) => m.id === chosenModel)
      : undefined;

    // 若本机该 Provider 存在模型目录但目标模型不在其中，强制要求用户显式选型（避免静默落到错误模型）
    if (chosenModel && matchedProvider.models.length > 0 && !modelOption) {
      return {
        mappingStatus: "needs_selection",
        warnings,
        error: `成员 @${member.handle} 的模型「${chosenModel}」在当前模型源「${matchedProvider.displayName}」中不可用，请重新选择`,
      };
    }

    let resolvedEffort: SessionReasoningEffort | null | undefined = desiredEffort;
    let downgraded = false;

    if (typeof desiredEffort === "string" && desiredEffort.trim()) {
      let supported = false;
      if (this.deps.modelDiscovery) {
        supported = await this.deps.modelDiscovery
          .supports(matchedProvider.provider, chosenModel, desiredEffort, matchedProvider.providerConfigId)
          .catch(() => false);
      } else if (modelOption?.supportedReasoningEfforts) {
        supported = modelOption.supportedReasoningEfforts.includes(desiredEffort);
      } else {
        supported = true;
      }

      if (!supported) {
        downgraded = true;
        const candidateDefault = modelOption?.defaultEffort
          ?? (this.deps.modelDiscovery?.getDefaultReasoningEffort(
            matchedProvider.provider,
            chosenModel,
            matchedProvider.providerConfigId,
          ) as SessionReasoningEffort | undefined)
          ?? modelOption?.supportedReasoningEfforts?.[0]
          ?? null;

        if (candidateDefault && this.deps.modelDiscovery) {
          const defaultSupported = await this.deps.modelDiscovery
            .supports(matchedProvider.provider, chosenModel, candidateDefault, matchedProvider.providerConfigId)
            .catch(() => false);
          resolvedEffort = defaultSupported ? candidateDefault : null;
        } else {
          resolvedEffort = candidateDefault;
        }

        warnings.push(
          `成员 @${member.handle} 的模型「${chosenModel || matchedProvider.displayName}」不支持推理档位「${desiredEffort}」，已自动降级为${resolvedEffort ? `「${resolvedEffort}」` : "默认档位"}`,
        );
      }
    }

    return {
      mappingStatus: downgraded ? "fallback" : "matched",
      resolvedModel: {
        provider: matchedProvider.provider,
        providerConfigId: matchedProvider.providerConfigId,
        providerLabel: matchedProvider.displayName,
        ...(chosenModel ? { model: chosenModel } : {}),
        ...(resolvedEffort !== undefined ? { reasoningEffort: resolvedEffort } : {}),
      },
      warnings,
    };
  }

  private async evaluatePlan(input: BotGroupPreviewImportInput): Promise<{
    template: BotGroupTemplateV1;
    preview: BotGroupPreviewImportResult;
    effectiveGroupName: string;
    effectiveDescription: string;
    effectiveCapabilityPolicyMode: BotGroupCapabilityPolicyMode;
    plannedMembers: Array<
      | {
          mode: "reuse";
          member: BotGroupTemplateMemberV1;
          reuseBotId: string;
        }
      | {
          mode: "create";
          member: BotGroupTemplateMemberV1;
          botName: string;
          modelSelection: {
            provider: SessionProvider;
            providerConfigId?: string;
            model?: string;
            reasoningEffort?: SessionReasoningEffort | null;
          };
          skills: TaskBotSkillBinding[];
        }
    >;
    capacityExceeded: boolean;
  }> {
    assertPayloadSizeLimit(input);
    checkForbiddenPathFields(input);
    const template = parseTemplateFromInput(input);
    const overrides = asObject(input.overrides) as BotGroupImportOverridesInput | undefined;

    const [existingGroups, existingBots, skillCatalog] = await Promise.all([
      this.deps.botGroupStore.listGroups(),
      this.deps.taskBotStore.listBots(),
      this.listSkillsSafe(),
    ]);

    const providers = this.listSanitizedProviders();
    const skillLookup = buildSkillCatalogLookup(skillCatalog);
    const existingBotsById = new Map(existingBots.map((b) => [b.id.toLowerCase(), b]));

    const rawTargetName = typeof overrides?.groupName === "string" && overrides.groupName.trim()
      ? overrides.groupName.replace(/\s+/g, " ").trim().slice(0, 80)
      : template.group.name;
    const { suggested: suggestedGroupName, conflict: groupNameConflict } = suggestUniqueGroupName(
      rawTargetName,
      existingGroups.map((g) => g.name),
    );
    const effectiveDescription = typeof overrides?.description === "string"
      ? overrides.description.trim().slice(0, 500)
      : template.group.description;

    // 默认强制采用 shadow，仅当用户在导入参数显式确认 enforced 才开启
    const effectiveCapabilityPolicyMode: BotGroupCapabilityPolicyMode =
      overrides?.capabilityPolicyMode !== undefined
        ? parseBotGroupCapabilityPolicyMode(overrides.capabilityPolicyMode, "shadow")
        : "shadow";

    const plansByHandle = new Map<string, CloneMemberPlanInput>();
    if (Array.isArray(overrides?.memberPlans)) {
      for (const rawPlan of overrides.memberPlans) {
        const planObj = asObject(rawPlan);
        if (!planObj) continue;
        const handleKey = typeof planObj.handle === "string" ? planObj.handle.trim().toLowerCase() : "";
        if (!handleKey) continue;
        const mode: "reuse" | "create" = planObj.mode === "reuse" ? "reuse" : "create";
        plansByHandle.set(handleKey, {
          handle: handleKey,
          mode,
          ...(typeof planObj.reuseBotId === "string" && planObj.reuseBotId.trim()
            ? { reuseBotId: planObj.reuseBotId.trim() }
            : {}),
          ...(typeof planObj.botName === "string" && planObj.botName.trim()
            ? { botName: planObj.botName.replace(/\s+/g, " ").trim().slice(0, 64) }
            : {}),
          modelSelection: normalizeModelSelection(planObj.modelSelection),
        });
      }
    }

    const errors: string[] = [];
    const warnings: string[] = [];
    const memberResolutions: CloneMemberResolutionView[] = [];
    const missingSkillsByName = new Map<string, Set<string>>();
    const usedReuseBotIds = new Set<string>();
    const plannedMembers: Array<
      | { mode: "reuse"; member: BotGroupTemplateMemberV1; reuseBotId: string }
      | {
          mode: "create";
          member: BotGroupTemplateMemberV1;
          botName: string;
          modelSelection: {
            provider: SessionProvider;
            providerConfigId?: string;
            model?: string;
            reasoningEffort?: SessionReasoningEffort | null;
          };
          skills: TaskBotSkillBinding[];
        }
    > = [];

    let willCreateBots = 0;
    let hasHighRiskCapabilities = false;

    for (const member of template.members) {
      const plan = plansByHandle.get(member.handle.toLowerCase());
      const highRiskCaps = (member.capabilities ?? []).filter((c) => HIGH_RISK_CAPABILITY_SET.has(c));
      if (highRiskCaps.length > 0) {
        hasHighRiskCapabilities = true;
      }

      if (plan?.mode === "reuse") {
        const rawReuseId = plan.reuseBotId ?? member.bot.sourceBotIdHint ?? "";
        let reuseBot: TaskBotPublicView | undefined;
        if (rawReuseId) {
          try {
            const validId = assertValidBotId(rawReuseId);
            reuseBot = existingBotsById.get(validId.toLowerCase());
          } catch {
            reuseBot = undefined;
          }
        }
        if (!reuseBot) {
          errors.push(`成员 @${member.handle} 指定复用的智能体「${rawReuseId || "未选择"}」不存在`);
          memberResolutions.push({
            handle: member.handle,
            role: member.role,
            mode: "reuse",
            botName: member.bot.name,
            ...(rawReuseId ? { reuseBotId: rawReuseId } : {}),
            mappingStatus: "needs_selection",
            missingSkills: [],
            highRiskCapabilities: highRiskCaps,
            warnings: [],
          });
          continue;
        }
        if (usedReuseBotIds.has(reuseBot.id)) {
          errors.push(`智能体「${reuseBot.name}」（${reuseBot.id}）不能在同一群内重复复用`);
          memberResolutions.push({
            handle: member.handle,
            role: member.role,
            mode: "reuse",
            botName: reuseBot.name,
            reuseBotId: reuseBot.id,
            mappingStatus: "needs_selection",
            missingSkills: [],
            highRiskCapabilities: highRiskCaps,
            warnings: [],
          });
          continue;
        }
        usedReuseBotIds.add(reuseBot.id);
        const reuseWarnings: string[] = [];
        if (reuseBot.enabled === false) {
          const disabledWarn = `成员 @${member.handle} 复用的智能体「${reuseBot.name}」当前处于已停用状态，请确认是否启用或更换`;
          reuseWarnings.push(disabledWarn);
          warnings.push(disabledWarn);
        }
        plannedMembers.push({
          mode: "reuse",
          member,
          reuseBotId: reuseBot.id,
        });
        memberResolutions.push({
          handle: member.handle,
          role: member.role,
          mode: "reuse",
          botName: reuseBot.name,
          reuseBotId: reuseBot.id,
          mappingStatus: "reused",
          resolvedModel: {
            provider: reuseBot.provider,
            ...(reuseBot.providerConfigId ? { providerConfigId: reuseBot.providerConfigId } : {}),
            ...(reuseBot.model ? { model: reuseBot.model } : {}),
            ...(reuseBot.reasoningEffort
              ? { reasoningEffort: reuseBot.reasoningEffort as SessionReasoningEffort }
              : {}),
          },
          missingSkills: [],
          highRiskCapabilities: highRiskCaps,
          warnings: reuseWarnings,
        });
        continue;
      }

      willCreateBots += 1;
      const botName = plan?.botName || member.bot.name;
      const modelRes = await this.resolveModelForMember(member, plan?.modelSelection, providers);
      if (modelRes.error) {
        errors.push(modelRes.error);
      }
      for (const w of modelRes.warnings) {
        warnings.push(w);
      }

      const { bindings, missing } = softResolveSkills(member.bot.skills ?? [], skillLookup);
      for (const skillName of missing) {
        let handles = missingSkillsByName.get(skillName);
        if (!handles) {
          handles = new Set<string>();
          missingSkillsByName.set(skillName, handles);
        }
        handles.add(member.handle);
      }

      if (modelRes.resolvedModel) {
        plannedMembers.push({
          mode: "create",
          member,
          botName,
          modelSelection: modelRes.resolvedModel,
          skills: bindings,
        });
      }

      memberResolutions.push({
        handle: member.handle,
        role: member.role,
        mode: "create",
        botName,
        mappingStatus: modelRes.mappingStatus,
        ...(modelRes.resolvedModel ? { resolvedModel: modelRes.resolvedModel } : {}),
        missingSkills: missing,
        highRiskCapabilities: highRiskCaps,
        warnings: modelRes.warnings,
      });
    }

    let capacityExceeded = false;
    if (existingGroups.length >= BOTGROUP_MAX_GROUPS) {
      capacityExceeded = true;
      errors.push(`协作群数量已达上限（${BOTGROUP_MAX_GROUPS} 个）`);
    }
    if (existingBots.length + willCreateBots > TASKBOT_MAX_BOTS) {
      capacityExceeded = true;
      errors.push(
        `新建 ${willCreateBots} 名智能体后将超出上限（当前 ${existingBots.length}/${TASKBOT_MAX_BOTS}）`,
      );
    }

    const missingSkills = [...missingSkillsByName.entries()].map(([skillName, handles]) => ({
      skillName,
      memberHandles: [...handles],
    }));
    if (missingSkills.length > 0) {
      warnings.push(
        `以下技能在本机未安装，创建时将自动跳过：${missingSkills.map((s) => s.skillName).join("、")}`,
      );
    }
    if (hasHighRiskCapabilities) {
      warnings.push("模板包含高危权限能力（如推送分支/建 PR/生产发布），导入后默认以 shadow 模式运行。");
    }

    const preview: BotGroupPreviewImportResult = {
      valid: errors.length === 0,
      errors,
      warnings,
      suggestedGroupName,
      groupNameConflict,
      capacity: {
        groupsCurrent: existingGroups.length,
        groupsLimit: BOTGROUP_MAX_GROUPS,
        botsCurrent: existingBots.length,
        botsLimit: TASKBOT_MAX_BOTS,
        willCreateBots,
      },
      memberResolutions,
      missingSkills,
      hasHighRiskCapabilities,
    };

    return {
      template,
      preview,
      effectiveGroupName: rawTargetName,
      effectiveDescription,
      effectiveCapabilityPolicyMode,
      plannedMembers,
      capacityExceeded,
    };
  }

  async previewImport(input: BotGroupPreviewImportInput): Promise<BotGroupPreviewImportResult> {
    try {
      const { preview } = await this.evaluatePlan(input);
      return preview;
    } catch (error) {
      if (error instanceof PluginRpcError) throw error;
      if (error instanceof BotGroupValidationError || error instanceof TaskBotValidationError) {
        throw new PluginRpcError(error.statusCode, "INVALID_PARAMS", error.message);
      }
      throw error;
    }
  }

  async importTemplate(
    pluginId: string,
    rawInput: BotGroupImportTemplateInput,
  ): Promise<BotGroupImportTemplateResult> {
    assertPayloadSizeLimit(rawInput);
    checkForbiddenPathFields(rawInput);

    if (rawInput.confirmedByUser !== true) {
      throw new PluginRpcError(
        400,
        "INVALID_PARAMS",
        "导入协作群必须经用户二次确认（confirmedByUser: true）",
      );
    }

    const clientRequestId = typeof rawInput.clientRequestId === "string"
      ? rawInput.clientRequestId.trim()
      : "";
    if (!clientRequestId || clientRequestId.length > 128) {
      throw new PluginRpcError(
        400,
        "INVALID_PARAMS",
        "缺少有效的 clientRequestId（1~128 字符）",
      );
    }

    const cacheKey = `${pluginId}:${clientRequestId}`;
    const nowMs = this.now().getTime();
    this.pruneImportCache(nowMs);
    const cached = this.importCache.get(cacheKey);
    if (cached && cached.expiresAtMs > nowMs) {
      return cached.result;
    }
    const inFlight = this.importInFlight.get(cacheKey);
    if (inFlight) {
      return await inFlight;
    }

    const runPromise = this.executeImportTemplate(rawInput)
      .then((result) => {
        const settledMs = this.now().getTime();
        this.pruneImportCache(settledMs);
        this.importCache.set(cacheKey, {
          expiresAtMs: settledMs + BOTGROUP_IMPORT_IDEMPOTENCY_TTL_MS,
          result,
        });
        return result;
      })
      .finally(() => {
        this.importInFlight.delete(cacheKey);
      });

    this.importInFlight.set(cacheKey, runPromise);
    return await runPromise;
  }

  private async executeImportTemplate(
    rawInput: BotGroupImportTemplateInput,
  ): Promise<BotGroupImportTemplateResult> {
    let plan: Awaited<ReturnType<BotGroupTemplateBridge["evaluatePlan"]>>;
    try {
      plan = await this.evaluatePlan(rawInput);
    } catch (error) {
      if (error instanceof PluginRpcError) throw error;
      if (error instanceof BotGroupValidationError || error instanceof TaskBotValidationError) {
        throw new PluginRpcError(error.statusCode, "INVALID_PARAMS", error.message);
      }
      throw error;
    }

    if (plan.preview.groupNameConflict) {
      throw new PluginRpcError(
        400,
        "INVALID_PARAMS",
        `协作群「${plan.effectiveGroupName}」已存在，请先修改群名称（建议：${plan.preview.suggestedGroupName}）`,
      );
    }
    if (!plan.preview.valid) {
      throw new PluginRpcError(
        plan.capacityExceeded ? 409 : 400,
        "INVALID_PARAMS",
        plan.preview.errors[0] || "模板预检未通过，无法导入",
      );
    }

    const createdBots: TaskBotPublicView[] = [];
    const createdBotIds: string[] = [];
    const reusedBotIds: string[] = [];
    const groupMembers: CreateBotGroupInput["members"] = [];

    try {
      for (const item of plan.plannedMembers) {
        if (item.mode === "reuse") {
          reusedBotIds.push(item.reuseBotId);
          groupMembers.push({
            botId: item.reuseBotId,
            role: item.member.role,
            handle: item.member.handle,
            focus: item.member.focus,
            ...(item.member.specialties !== undefined ? { specialties: item.member.specialties } : {}),
            ...(item.member.capabilities !== undefined ? { capabilities: item.member.capabilities } : {}),
            ...(item.member.resourceScopes !== undefined ? { resourceScopes: item.member.resourceScopes } : {}),
            ...(item.member.policyVersion !== undefined ? { policyVersion: item.member.policyVersion } : {}),
          });
          continue;
        }

        // 严禁传递 workspacePath，确保克隆不绑定源机目录
        const created = await this.deps.taskBotStore.createBot({
          name: item.botName,
          description: item.member.bot.description,
          avatar: parseTemplateAvatarSnapshot(item.member.bot.avatar, item.botName || item.member.handle),
          executionMode: "direct",
          permissionMode: "ask",
          worktreeMode: "isolated",
          skills: item.skills,
          provider: item.modelSelection.provider,
          ...(item.modelSelection.providerConfigId
            ? { providerConfigId: item.modelSelection.providerConfigId }
            : {}),
          ...(item.modelSelection.model ? { model: item.modelSelection.model } : {}),
          ...(item.modelSelection.reasoningEffort !== undefined
            ? { reasoningEffort: item.modelSelection.reasoningEffort }
            : {}),
        });
        createdBots.push(created.bot);
        createdBotIds.push(created.bot.id);
        groupMembers.push({
          botId: created.bot.id,
          role: item.member.role,
          handle: item.member.handle,
          focus: item.member.focus,
          ...(item.member.specialties !== undefined ? { specialties: item.member.specialties } : {}),
          ...(item.member.capabilities !== undefined ? { capabilities: item.member.capabilities } : {}),
          ...(item.member.resourceScopes !== undefined ? { resourceScopes: item.member.resourceScopes } : {}),
          ...(item.member.policyVersion !== undefined ? { policyVersion: item.member.policyVersion } : {}),
        });
      }

      const orch = plan.template.group.orchestration;
      const group = await this.deps.createGroup({
        name: plan.effectiveGroupName,
        description: plan.effectiveDescription,
        ...(plan.template.group.sourceBlueprintId
          ? { sourceBlueprintId: plan.template.group.sourceBlueprintId }
          : {}),
        capabilityPolicyMode: plan.effectiveCapabilityPolicyMode,
        orchestration: {
          ...(orch.taskIsolationMode ? { taskIsolationMode: orch.taskIsolationMode } : {}),
          ...(orch.autonomousEnabled !== undefined ? { autonomousEnabled: orch.autonomousEnabled } : {}),
          ...(orch.maxAutonomousHops !== undefined ? { maxAutonomousHops: orch.maxAutonomousHops } : {}),
          ...(orch.maxPingPongRounds !== undefined ? { maxPingPongRounds: orch.maxPingPongRounds } : {}),
          ...(orch.guidelines ? { guidelines: orch.guidelines } : {}),
        },
        members: groupMembers,
      });

      for (const botId of createdBotIds) {
        await this.deps.refreshBotHeartbeat?.(botId).catch(() => undefined);
      }

      return {
        ok: true,
        group,
        createdBots,
        reusedBotIds,
        missingSkills: plan.preview.missingSkills,
        warnings: plan.preview.warnings,
      };
    } catch (error) {
      // 任何一步失败均逆序回滚本次新建的智能体，防止残留孤儿 Bot
      const rollbackErrors: string[] = [];
      for (let i = createdBotIds.length - 1; i >= 0; i -= 1) {
        const botId = createdBotIds[i]!;
        try {
          await this.deps.taskBotStore.deleteBot(botId);
        } catch (rollbackErr) {
          rollbackErrors.push(
            `${botId}: ${rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)}`,
          );
        }
      }

      if (error instanceof PluginRpcError) {
        throw error;
      }
      const statusCode =
        error instanceof BotGroupValidationError || error instanceof TaskBotValidationError
          ? error.statusCode
          : 500;
      const bridgeCode = statusCode >= 400 && statusCode < 500 ? "INVALID_PARAMS" : "INTERNAL_ERROR";
      const baseMsg = error instanceof Error ? error.message : "导入协作群失败";
      const rollbackNote = createdBotIds.length > 0
        ? (rollbackErrors.length === 0
            ? `（已自动回滚 ${createdBotIds.length} 名新建智能体）`
            : `（回滚部分智能体失败：${rollbackErrors.join("; ")}）`)
        : "";
      throw new PluginRpcError(statusCode, bridgeCode, `${baseMsg}${rollbackNote}`);
    }
  }
}
