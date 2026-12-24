import type { BotGroupConfig } from "../botgroup/botgroup-types.js";
import type { TaskBotConfig, TaskBotKnowledgeFileMeta } from "../taskbot-types.js";
import {
  normalizeTemplateHandle,
  parseTemplateAvatarSnapshot,
  TEMPLATE_MAX_KNOWLEDGE_FILE_BYTES,
  TEMPLATE_MAX_KNOWLEDGE_FILES,
  TEMPLATE_MAX_KNOWLEDGE_TOTAL_BYTES,
  type OrgBlueprintInput,
  type OrgBlueprintMemberInput,
  type RoleTemplateInput,
  type SanitizationFinding,
  type SanitizationRuleId,
  type TemplateCategory,
  type TemplateKnowledgeFile,
} from "./template-types.js";

interface SensitivityRule {
  ruleId: SanitizationRuleId;
  severity: "block" | "warn";
  pattern: RegExp;
  replacement: string;
  suggestion: string;
}

const SENSITIVITY_RULES: readonly SensitivityRule[] = [
  {
    ruleId: "secret_token",
    severity: "block",
    pattern: /(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|Bearer\s+[A-Za-z0-9._-]{16,}|-----BEGIN [A-Z ]+PRIVATE KEY-----)/g,
    replacement: "<密钥已移除>",
    suggestion: "检测到疑似密钥或令牌，保存前必须清除或脱敏。",
  },
  {
    ruleId: "private_url",
    severity: "warn",
    pattern: /(?:git@[^:\s]+:[^\s"'`<>|\])]+|https?:\/\/(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|127\.0\.0\.1|localhost|[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:internal|local|lan)|[A-Za-z0-9-]+(?::\d{1,5}))(?::\d{1,5})?(?:\/[^\s"'`<>|\])]*)?)/g,
    replacement: "<私有地址已脱敏>",
    suggestion: "检测到内网或私有仓库地址，建议脱敏为通用描述。",
  },
  {
    ruleId: "private_ip",
    severity: "warn",
    pattern: /(?:\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|127\.0\.0\.1)(?::\d{1,5})?\b|\blocalhost:\d{1,5}\b|\b[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:internal|local|lan)\b(?::\d{1,5})?)/g,
    replacement: "<内网地址已脱敏>",
    suggestion: "检测到内网 IP 或本地域名，建议替换为占位符。",
  },
  {
    ruleId: "abs_unix_path",
    severity: "warn",
    pattern: /(?<![\w:/])\/(?:Users|home|data|root|var|opt|srv|mnt|etc|tmp)\/[^\s"'`<>|)\]]+/g,
    replacement: "<工作目录路径>",
    suggestion: "检测到本机绝对路径，建议脱敏为相对路径或占位符。",
  },
  {
    ruleId: "abs_windows_path",
    severity: "warn",
    pattern: /\b[A-Za-z]:\\(?:Users|Program Files|[^\s"'`<>|)\]]+)/g,
    replacement: "<工作目录路径>",
    suggestion: "检测到 Windows 绝对路径，建议脱敏为相对路径或占位符。",
  },
  {
    ruleId: "email",
    severity: "warn",
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: "<邮箱已脱敏>",
    suggestion: "检测到邮箱地址，建议脱敏以保护隐私。",
  },
];

const SELECTABLE_KNOWLEDGE_EXTENSIONS = new Set([".md", ".markdown", ".txt", ".json", ".yaml", ".yml"]);

function formatMatchPreview(ruleId: SanitizationRuleId, raw: string): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (ruleId === "secret_token") {
    if (cleaned.length <= 8) return "****";
    return `${cleaned.slice(0, 4)}****${cleaned.slice(-2)}`;
  }
  return cleaned.length > 60 ? `${cleaned.slice(0, 57)}...` : cleaned;
}

function scanTextField(field: string, text: string, findings: SanitizationFinding[]): void {
  if (!text) return;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i]!;
    if (!lineText) continue;
    // 记录同一行已被高优先级规则（如 secret_token / private_url）覆盖的区间，避免与 private_ip 重复告警。
    const coveredRanges: Array<[number, number]> = [];
    for (const rule of SENSITIVITY_RULES) {
      rule.pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = rule.pattern.exec(lineText)) !== null) {
        const start = match.index;
        const end = start + match[0].length;
        const overlaps = coveredRanges.some(([cs, ce]) => start < ce && end > cs);
        if (overlaps) continue;
        coveredRanges.push([start, end]);
        findings.push({
          ruleId: rule.ruleId,
          severity: rule.severity,
          field,
          line: i + 1,
          matchPreview: formatMatchPreview(rule.ruleId, match[0]),
          suggestion: rule.suggestion,
        });
      }
    }
  }
}

function redactText(text: string): string {
  if (!text) return text;
  let next = text;
  for (const rule of SENSITIVITY_RULES) {
    rule.pattern.lastIndex = 0;
    next = next.replace(rule.pattern, rule.replacement);
  }
  return next;
}

export interface ScannableTemplateData {
  name?: string;
  description?: string;
  defaultFocus?: string;
  tags?: string[];
  identity?: string;
  soul?: string;
  knowledgeFiles?: Array<{ path: string; content: string }>;
  orchestration?: { guidelines?: string };
  members?: Array<{
    memberKey?: string;
    handle?: string;
    name?: string;
    description?: string;
    focus?: string;
    identity?: string;
    soul?: string;
    knowledgeFiles?: Array<{ path: string; content: string }>;
  }>;
}

/** 对角色模板或组织蓝图的所有用户可控文本字段执行静态敏感信息扫描。 */
export function scanTemplateSensitivity(target: ScannableTemplateData): SanitizationFinding[] {
  const findings: SanitizationFinding[] = [];
  if (typeof target.name === "string") scanTextField("name", target.name, findings);
  if (typeof target.description === "string") scanTextField("description", target.description, findings);
  if (typeof target.defaultFocus === "string") scanTextField("defaultFocus", target.defaultFocus, findings);
  if (Array.isArray(target.tags)) {
    target.tags.forEach((tag, idx) => scanTextField(`tags[${idx}]`, tag, findings));
  }
  if (typeof target.identity === "string") scanTextField("identity", target.identity, findings);
  if (typeof target.soul === "string") scanTextField("soul", target.soul, findings);
  if (Array.isArray(target.knowledgeFiles)) {
    target.knowledgeFiles.forEach((file, idx) => {
      scanTextField(`knowledgeFiles[${idx}].path`, file.path, findings);
      scanTextField(`knowledgeFiles[${idx}].content`, file.content, findings);
    });
  }
  if (target.orchestration?.guidelines) {
    scanTextField("orchestration.guidelines", target.orchestration.guidelines, findings);
  }
  if (Array.isArray(target.members)) {
    for (const member of target.members) {
      const key = member.memberKey || member.handle || "member";
      if (typeof member.name === "string") scanTextField(`members[${key}].name`, member.name, findings);
      if (typeof member.description === "string") scanTextField(`members[${key}].description`, member.description, findings);
      if (typeof member.focus === "string") scanTextField(`members[${key}].focus`, member.focus, findings);
      if (typeof member.identity === "string") scanTextField(`members[${key}].identity`, member.identity, findings);
      if (typeof member.soul === "string") scanTextField(`members[${key}].soul`, member.soul, findings);
      if (Array.isArray(member.knowledgeFiles)) {
        member.knowledgeFiles.forEach((file, idx) => {
          scanTextField(`members[${key}].knowledgeFiles[${idx}].path`, file.path, findings);
          scanTextField(`members[${key}].knowledgeFiles[${idx}].content`, file.content, findings);
        });
      }
    }
  }
  return findings;
}

/** 一键清理模板中的敏感信息并替换为安全占位符。 */
export function redactTemplateSensitivity<T extends ScannableTemplateData>(target: T): T {
  const clone: ScannableTemplateData = { ...target };
  if (typeof clone.name === "string") clone.name = redactText(clone.name);
  if (typeof clone.description === "string") clone.description = redactText(clone.description);
  if (typeof clone.defaultFocus === "string") clone.defaultFocus = redactText(clone.defaultFocus);
  if (Array.isArray(clone.tags)) {
    clone.tags = clone.tags.map((t) => redactText(t));
  }
  if (typeof clone.identity === "string") clone.identity = redactText(clone.identity);
  if (typeof clone.soul === "string") clone.soul = redactText(clone.soul);
  if (Array.isArray(clone.knowledgeFiles)) {
    clone.knowledgeFiles = clone.knowledgeFiles.map((f) => ({
      path: f.path,
      content: redactText(f.content),
    }));
  }
  if (clone.orchestration) {
    clone.orchestration = {
      ...clone.orchestration,
      ...(typeof clone.orchestration.guidelines === "string"
        ? { guidelines: redactText(clone.orchestration.guidelines) }
        : {}),
    };
  }
  if (Array.isArray(clone.members)) {
    clone.members = clone.members.map((m) => ({
      ...m,
      ...(typeof m.name === "string" ? { name: redactText(m.name) } : {}),
      ...(typeof m.description === "string" ? { description: redactText(m.description) } : {}),
      ...(typeof m.focus === "string" ? { focus: redactText(m.focus) } : {}),
      ...(typeof m.identity === "string" ? { identity: redactText(m.identity) } : {}),
      ...(typeof m.soul === "string" ? { soul: redactText(m.soul) } : {}),
      ...(Array.isArray(m.knowledgeFiles)
        ? {
            knowledgeFiles: m.knowledgeFiles.map((f) => ({
              path: f.path,
              content: redactText(f.content),
            })),
          }
        : {}),
    }));
  }
  return clone as T;
}

export function assertBuiltinTemplateClean(templateId: string, target: ScannableTemplateData): void {
  const findings = scanTemplateSensitivity(target);
  if (findings.length > 0) {
    const first = findings[0]!;
    throw new Error(
      `内置模板 ${templateId} 未通过零泄漏脱敏校验：${first.field} L${first.line} 命中 ${first.ruleId}（${first.matchPreview}）`,
    );
  }
}

export interface AvailableTemplateKnowledgeOption {
  path: string;
  sizeBytes: number;
  selectable: boolean;
  reason?: string;
}

export function classifyBotKnowledgeOptions(
  files: readonly TaskBotKnowledgeFileMeta[],
): AvailableTemplateKnowledgeOption[] {
  return files.map((file) => {
    const ext = file.path.includes(".") ? `.${file.path.split(".").pop()!.toLowerCase()}` : "";
    if (!SELECTABLE_KNOWLEDGE_EXTENSIONS.has(ext)) {
      return {
        path: file.path,
        sizeBytes: file.sizeBytes,
        selectable: false,
        reason: "仅支持 .md/.txt/.json/.yaml 文本知识文件",
      };
    }
    if (file.sizeBytes > TEMPLATE_MAX_KNOWLEDGE_FILE_BYTES) {
      return {
        path: file.path,
        sizeBytes: file.sizeBytes,
        selectable: false,
        reason: `单文件超过 ${TEMPLATE_MAX_KNOWLEDGE_FILE_BYTES / 1024} KiB 上限`,
      };
    }
    return {
      path: file.path,
      sizeBytes: file.sizeBytes,
      selectable: true,
    };
  });
}

export function collectBotStrippedFields(bot: TaskBotConfig): string[] {
  const stripped = [
    "secrets.json",
    "MEMORY.md",
    "memory/*",
    "tasks/*",
    "chat/*",
    "worklogs/*",
    "activity-state.json",
  ];
  if (bot.workspacePath) stripped.push("workspacePath");
  if (bot.repoKnowledgePaths.length > 0) stripped.push("repoKnowledgePaths");
  if (bot.providerConfigId) stripped.push("providerConfigId");
  if (bot.provider) stripped.push("provider");
  if (bot.model) stripped.push("model");
  if (bot.reasoningEffort) stripped.push("reasoningEffort");
  if (bot.webhook?.enabled || bot.webhook?.url) stripped.push("webhook");
  if (bot.heartbeat?.enabled || (bot.heartbeat?.notificationChannelIds?.length ?? 0) > 0) {
    stripped.push("heartbeat");
  }
  if (bot.skills && bot.skills.length > 0) stripped.push("skills[].path");
  if (bot.avatar?.mediaUrl && !bot.avatar.mediaUrl.startsWith("/taskbots/avatars/preset-")) {
    stripped.push("avatar.mediaUrl");
  }
  if (bot.avatar?.states && Object.keys(bot.avatar.states).length > 0) {
    stripped.push("avatar.states");
  }
  return stripped;
}

export function inferTemplateCategoryFromBot(bot: TaskBotConfig): TemplateCategory {
  if (bot.workspacePath) return "engineering";
  const text = `${bot.name} ${bot.description}`.toLowerCase();
  if (/设计|交互|视觉|品牌|ui|ux|figma/.test(text)) return "product-design";
  if (/文案|内容|增长|运营|营销|公众号|小红书/.test(text)) return "content-growth";
  if (/架构|开发|后端|前端|测试|运维|code|dev|qa|ops/.test(text)) return "engineering";
  return "general";
}

export function buildRoleTemplateDraftFromBot(params: {
  bot: TaskBotConfig;
  identity: string;
  soul: string;
  knowledgeFiles: TemplateKnowledgeFile[];
  overrides?: Partial<RoleTemplateInput>;
}): { draft: RoleTemplateInput; strippedFields: string[] } {
  const { bot, identity, soul, knowledgeFiles, overrides } = params;
  const recommendedSkills = (bot.skills ?? [])
    .map((s) => (s.id || s.name || "").trim())
    .filter(Boolean);
  const avatar = parseTemplateAvatarSnapshot(bot.avatar, bot.id);

  const baseDraft: RoleTemplateInput = {
    name: (overrides?.name ?? bot.name).trim(),
    description: (overrides?.description ?? bot.description ?? "").trim().slice(0, 300),
    category: overrides?.category ?? inferTemplateCategoryFromBot(bot),
    tags: overrides?.tags ?? [],
    avatar,
    recommendedRole: overrides?.recommendedRole ?? "specialist",
    defaultHandle: normalizeTemplateHandle(overrides?.defaultHandle ?? bot.id, "agent"),
    defaultFocus: (overrides?.defaultFocus ?? bot.description ?? bot.name).trim().slice(0, 300),
    executionMode: bot.executionMode,
    permissionMode: bot.permissionMode,
    worktreeMode: bot.worktreeMode,
    recommendedSkills,
    identity: overrides?.identity ?? identity,
    soul: overrides?.soul ?? soul,
    knowledgeFiles: overrides?.knowledgeFiles ?? knowledgeFiles,
  };

  return {
    draft: baseDraft,
    strippedFields: collectBotStrippedFields(bot),
  };
}

export function buildBlueprintDraftFromGroup(params: {
  group: BotGroupConfig;
  members: Array<{
    bot: TaskBotConfig;
    role: BotGroupConfig["members"][number]["role"];
    handle: string;
    focus: string;
    identity: string;
    soul: string;
    knowledgeFiles: TemplateKnowledgeFile[];
  }>;
  overrides?: Partial<OrgBlueprintInput>;
}): { draft: OrgBlueprintInput; strippedFields: string[] } {
  const { group, members, overrides } = params;
  const strippedSet = new Set<string>([
    "messages/*",
    "attachments/*",
    "member-sessions.json",
    "member-session-history.json",
  ]);
  if (group.workspacePath) strippedSet.add("workspacePath");
  if (group.orchestration.autoRouteProviderConfigId) {
    strippedSet.add("orchestration.autoRouteProviderConfigId");
  }
  if (group.orchestration.autoRouteModel) {
    strippedSet.add("orchestration.autoRouteModel");
  }

  const memberSpecs: OrgBlueprintMemberInput[] = members.map((entry) => {
    for (const field of collectBotStrippedFields(entry.bot)) {
      strippedSet.add(field);
    }
    const memberOverride = Array.isArray(overrides?.members)
      ? overrides.members.find((item) => item.memberKey === entry.handle || item.handle === entry.handle)
      : undefined;

    return {
      memberKey: entry.handle,
      ...(entry.bot.sourceTemplateId ? { roleTemplateId: entry.bot.sourceTemplateId } : {}),
      name: memberOverride?.name ?? entry.bot.name,
      role: memberOverride?.role ?? entry.role,
      handle: memberOverride?.handle ?? entry.handle,
      focus: memberOverride?.focus ?? entry.focus,
      description: memberOverride?.description ?? entry.bot.description,
      avatar: parseTemplateAvatarSnapshot(entry.bot.avatar, entry.bot.id),
      executionMode: entry.bot.executionMode,
      permissionMode: entry.bot.permissionMode,
      worktreeMode: entry.bot.worktreeMode,
      recommendedSkills: (entry.bot.skills ?? []).map((s) => (s.id || s.name || "").trim()).filter(Boolean),
      identity: memberOverride?.identity ?? entry.identity,
      soul: memberOverride?.soul ?? entry.soul,
      knowledgeFiles: memberOverride?.knowledgeFiles ?? entry.knowledgeFiles,
    };
  });

  const inferredCategory: TemplateCategory = group.workspacePath ? "engineering" : "general";
  const draft: OrgBlueprintInput = {
    name: (overrides?.name ?? group.name).trim(),
    description: (overrides?.description ?? group.description ?? "").trim().slice(0, 300),
    category: overrides?.category ?? inferredCategory,
    tags: overrides?.tags ?? [],
    requiresWorkspace: overrides?.requiresWorkspace ?? Boolean(group.workspacePath),
    defaultWorktreeMode: group.worktreeMode ?? (group.workspacePath ? "isolated" : "direct"),
    orchestration: {
      autonomousEnabled: group.orchestration.autonomousEnabled ?? true,
      maxAutonomousHops: group.orchestration.maxAutonomousHops ?? 12,
      guidelines: overrides?.orchestration?.guidelines ?? group.orchestration.guidelines ?? "",
    },
    members: memberSpecs,
  };

  return {
    draft,
    strippedFields: [...strippedSet],
  };
}

export function selectKnowledgeFilesWithinBudget(
  files: TemplateKnowledgeFile[],
): TemplateKnowledgeFile[] {
  const selected: TemplateKnowledgeFile[] = [];
  let totalBytes = 0;
  for (const file of files) {
    if (selected.length >= TEMPLATE_MAX_KNOWLEDGE_FILES) break;
    const bytes = Buffer.byteLength(file.content, "utf8");
    if (bytes > TEMPLATE_MAX_KNOWLEDGE_FILE_BYTES) continue;
    if (totalBytes + bytes > TEMPLATE_MAX_KNOWLEDGE_TOTAL_BYTES) continue;
    totalBytes += bytes;
    selected.push(file);
  }
  return selected;
}
