import path from "node:path";
import {
  BOTGROUP_MAX_AUTONOMOUS_HOPS,
  BOTGROUP_MAX_GUIDELINES_CHARS,
  BOTGROUP_MAX_MEMBERS,
  parseBotGroupRole,
  parseBotGroupWorktreeMode,
  type BotGroupRole,
  type BotGroupWorktreeMode,
} from "../botgroup/botgroup-types.js";
import type { SessionPermissionMode } from "../session.js";
import { TASKBOT_PRESET_AVATARS } from "../taskbot-preset-avatars.js";
import {
  defaultAvatarForBot,
  parseExecutionMode,
  parseTaskBotAvatar,
  parseTaskBotPermissionMode,
  parseWorktreeMode,
  TASKBOT_MAX_IDENTITY_BYTES,
  TASKBOT_MAX_SOUL_BYTES,
  type TaskBotAvatarAccessory,
  type TaskBotAvatarMascot,
  type TaskBotAvatarPalette,
  type TaskBotExecutionMode,
  type TaskBotWorktreeMode,
} from "../taskbot-types.js";

export type TemplateSource = "builtin" | "custom";
export type TemplateCategory = "engineering" | "product-design" | "content-growth" | "general";
export type ModelCapabilityHint = "coding" | "reasoning" | "general" | "fast";

export const TEMPLATE_SCHEMA_VERSION = 1 as const;
export const TEMPLATE_MAX_CUSTOM_ROLES = 100;
export const TEMPLATE_MAX_CUSTOM_BLUEPRINTS = 50;
export const TEMPLATE_MAX_PAYLOAD_BYTES = 512 * 1024;
export const TEMPLATE_MAX_KNOWLEDGE_FILES = 5;
export const TEMPLATE_MAX_KNOWLEDGE_FILE_BYTES = 32 * 1024;
export const TEMPLATE_MAX_KNOWLEDGE_TOTAL_BYTES = 96 * 1024;
export const TEMPLATE_APPLY_IDEMPOTENCY_TTL_MS = 5 * 60_000;
export const TEMPLATE_APPLY_CACHE_MAX_ENTRIES = 200;
export const TEMPLATE_MAX_TAGS = 8;
export const TEMPLATE_MAX_TAG_CHARS = 24;
export const TEMPLATE_MAX_RECOMMENDED_SKILLS = 24;

export const TEMPLATE_CATEGORIES: readonly TemplateCategory[] = [
  "engineering",
  "product-design",
  "content-growth",
  "general",
] as const;

export const MODEL_CAPABILITY_HINTS: readonly ModelCapabilityHint[] = [
  "coding",
  "reasoning",
  "general",
  "fast",
] as const;

const VALID_TEMPLATE_ID_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;
const VALID_HANDLE_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/;
const VALID_SKILL_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const PRESET_AVATAR_URL_RE = /^\/taskbots\/avatars\/preset-([a-z0-9-]+)\.webp$/;
const KNOWLEDGE_ALLOWED_EXTENSIONS = new Set([".md", ".markdown", ".txt", ".json", ".yaml", ".yml"]);

export interface TemplateAvatarSnapshot {
  /** 仅允许预设头像 /taskbots/avatars/preset-*.webp 或留空使用矢量形象；严禁保存本地上传路径 /av-* 或 states。 */
  presetId?: string;
  mediaUrl?: string;
  mediaKind?: "image";
  mascot: TaskBotAvatarMascot;
  accessory: TaskBotAvatarAccessory;
  palette: TaskBotAvatarPalette;
}

export interface TemplateKnowledgeFile {
  /** 相对路径（如 "skill-playbook.md"），仅允许 UTF-8 文本（.md/.txt/.json/.yaml），禁止 .. 与隐藏文件。 */
  path: string;
  content: string;
}

/** 列表轻量摘要（不含 identity / soul / knowledgeFiles 大正文）。 */
export interface RoleTemplateSummary {
  id: string;
  schemaVersion: 1;
  source: TemplateSource;
  readonly: boolean;
  name: string;
  description: string;
  category: TemplateCategory;
  tags: string[];
  avatar: TemplateAvatarSnapshot;
  recommendedRole: BotGroupRole;
  defaultHandle: string;
  defaultFocus: string;
  executionMode: TaskBotExecutionMode;
  permissionMode: SessionPermissionMode;
  worktreeMode: TaskBotWorktreeMode;
  modelPreference?: ModelCapabilityHint;
  recommendedSkills: string[];
  knowledgeFileCount: number;
  createdAt: string;
  updatedAt: string;
}

/** 按 ID 获取的完整角色模板。 */
export interface RoleTemplate extends RoleTemplateSummary {
  identity: string;
  soul: string;
  knowledgeFiles: TemplateKnowledgeFile[];
}

export interface RoleTemplateInput {
  id?: string;
  name: string;
  description?: string;
  category?: TemplateCategory;
  tags?: string[];
  avatar?: Partial<TemplateAvatarSnapshot>;
  recommendedRole?: BotGroupRole;
  defaultHandle?: string;
  defaultFocus?: string;
  executionMode?: TaskBotExecutionMode;
  permissionMode?: SessionPermissionMode;
  worktreeMode?: TaskBotWorktreeMode;
  modelPreference?: ModelCapabilityHint;
  recommendedSkills?: string[];
  identity?: string;
  soul?: string;
  knowledgeFiles?: TemplateKnowledgeFile[];
}

export interface OrgBlueprintMemberPreview {
  memberKey: string;
  roleTemplateId?: string;
  name: string;
  role: BotGroupRole;
  handle: string;
  focus: string;
  avatar: TemplateAvatarSnapshot;
}

export interface OrgBlueprintMemberSpec extends OrgBlueprintMemberPreview {
  description: string;
  executionMode: TaskBotExecutionMode;
  permissionMode: SessionPermissionMode;
  worktreeMode: TaskBotWorktreeMode;
  modelPreference?: ModelCapabilityHint;
  recommendedSkills: string[];
  identity: string;
  soul: string;
  knowledgeFiles: TemplateKnowledgeFile[];
}

/** 列表轻量摘要（不含 guidelines 全文与成员 identity/soul/knowledgeFiles）。 */
export interface OrgBlueprintSummary {
  id: string;
  schemaVersion: 1;
  source: TemplateSource;
  readonly: boolean;
  name: string;
  description: string;
  category: TemplateCategory;
  tags: string[];
  requiresWorkspace: boolean;
  defaultWorktreeMode: BotGroupWorktreeMode;
  memberCount: number;
  memberPreviews: OrgBlueprintMemberPreview[];
  createdAt: string;
  updatedAt: string;
}

/** 按 ID 获取的完整组织蓝图。 */
export interface OrgBlueprint extends OrgBlueprintSummary {
  orchestration: {
    autonomousEnabled: boolean;
    maxAutonomousHops: number;
    guidelines: string;
  };
  members: OrgBlueprintMemberSpec[];
}

export interface OrgBlueprintMemberInput {
  memberKey?: string;
  roleTemplateId?: string;
  name?: string;
  role: BotGroupRole;
  handle?: string;
  focus?: string;
  description?: string;
  avatar?: Partial<TemplateAvatarSnapshot>;
  executionMode?: TaskBotExecutionMode;
  permissionMode?: SessionPermissionMode;
  worktreeMode?: TaskBotWorktreeMode;
  modelPreference?: ModelCapabilityHint;
  recommendedSkills?: string[];
  identity?: string;
  soul?: string;
  knowledgeFiles?: TemplateKnowledgeFile[];
}

export interface OrgBlueprintInput {
  id?: string;
  name: string;
  description?: string;
  category?: TemplateCategory;
  tags?: string[];
  requiresWorkspace?: boolean;
  defaultWorktreeMode?: BotGroupWorktreeMode;
  orchestration?: {
    autonomousEnabled?: boolean;
    maxAutonomousHops?: number;
    guidelines?: string;
  };
  members: OrgBlueprintMemberInput[];
}

export type SanitizationRuleId =
  | "secret_token"
  | "private_ip"
  | "abs_unix_path"
  | "abs_windows_path"
  | "email"
  | "private_url";

export interface SanitizationFinding {
  ruleId: SanitizationRuleId;
  severity: "block" | "warn";
  field: string;
  line: number;
  matchPreview: string;
  suggestion: string;
}

export class TemplateValidationError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    code = "template_invalid_request",
    statusCode = 400,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "TemplateValidationError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }

  toResponseBody(): Record<string, unknown> {
    return {
      ok: false,
      error: this.code,
      message: this.message,
      ...(this.details ?? {}),
    };
  }
}

export function assertValidTemplateId(raw: string): string {
  const id = String(raw ?? "").trim().toLowerCase();
  if (!VALID_TEMPLATE_ID_RE.test(id)) {
    throw new TemplateValidationError(
      "模板 ID 仅允许 2-64 位小写字母、数字、连字符或下划线，且不能以符号开头",
      "template_invalid_id",
      400,
    );
  }
  return id;
}

export function slugifyTemplateId(name: string, prefix = "tpl"): string {
  const cleaned = String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 48);
  if (cleaned.length >= 2 && VALID_TEMPLATE_ID_RE.test(cleaned)) {
    return cleaned;
  }
  const safePrefix = prefix.replace(/[^a-z0-9]/g, "") || "tpl";
  return `${safePrefix}-${Date.now().toString(36)}`;
}

export function assertTemplatePayloadBytes(payload: unknown): void {
  const bytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
  if (bytes > TEMPLATE_MAX_PAYLOAD_BYTES) {
    throw new TemplateValidationError(
      `模板内容大小超出上限（${TEMPLATE_MAX_PAYLOAD_BYTES / 1024} KiB）`,
      "template_payload_too_large",
      413,
    );
  }
}

export function parseTemplateCategory(
  value: unknown,
  fallback: TemplateCategory = "general",
): TemplateCategory {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "string" && (TEMPLATE_CATEGORIES as readonly string[]).includes(value)) {
    return value as TemplateCategory;
  }
  throw new TemplateValidationError(
    "模板分类仅支持 engineering、product-design、content-growth 或 general",
    "template_invalid_category",
    400,
  );
}

export function parseModelCapabilityHint(value: unknown): ModelCapabilityHint | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "string" && (MODEL_CAPABILITY_HINTS as readonly string[]).includes(value)) {
    return value as ModelCapabilityHint;
  }
  throw new TemplateValidationError(
    "modelPreference 仅支持 coding、reasoning、general 或 fast",
    "template_invalid_model_preference",
    400,
  );
}

export function parseTemplateTags(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new TemplateValidationError("tags 必须为字符串数组", "template_invalid_tags", 400);
  }
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const clean = item.replace(/\s+/g, " ").trim().slice(0, TEMPLATE_MAX_TAG_CHARS);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(clean);
      if (deduped.length >= TEMPLATE_MAX_TAGS) break;
    }
  }
  return deduped;
}

export function parseRecommendedSkills(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new TemplateValidationError("recommendedSkills 必须为数组", "template_invalid_skills", 400);
  }
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") {
      throw new TemplateValidationError("推荐技能条目必须为技能名称字符串", "template_invalid_skills", 400);
    }
    const clean = item.trim();
    if (!clean) continue;
    if (clean.includes("/") || clean.includes("\\") || clean.includes("..") || !VALID_SKILL_NAME_RE.test(clean)) {
      throw new TemplateValidationError(
        `推荐技能只能填写技能标识名称，禁止包含路径：${clean}`,
        "template_invalid_skills",
        400,
      );
    }
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(clean);
      if (deduped.length >= TEMPLATE_MAX_RECOMMENDED_SKILLS) break;
    }
  }
  return deduped;
}

export function normalizeTemplateHandle(raw: unknown, fallback = "agent"): string {
  const base = (typeof raw === "string" ? raw : fallback)
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 24);
  if (base && VALID_HANDLE_RE.test(base)) {
    return base;
  }
  const fb = fallback
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 24);
  return fb && VALID_HANDLE_RE.test(fb) ? fb : "agent";
}

export function parseTemplateAvatarSnapshot(
  value: unknown,
  fallbackSeed = "template",
): TemplateAvatarSnapshot {
  const vectorFallback = defaultAvatarForBot(fallbackSeed);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      mascot: vectorFallback.mascot,
      accessory: vectorFallback.accessory,
      palette: vectorFallback.palette,
    };
  }
  const raw = value as Record<string, unknown>;
  // 优先校验预设头像 ID 或预设 URL；严禁保留用户上传的 /av-* 或 states。
  const rawPresetId = typeof raw.presetId === "string" ? raw.presetId.trim().toLowerCase() : "";
  const rawMediaUrl = typeof raw.mediaUrl === "string" ? raw.mediaUrl.trim() : "";
  const matchedMediaPreset = rawMediaUrl.match(PRESET_AVATAR_URL_RE)?.[1]?.toLowerCase();
  const presetKey = rawPresetId || matchedMediaPreset;
  const preset = presetKey
    ? TASKBOT_PRESET_AVATARS.find((item) => item.id === presetKey)
    : undefined;

  const parsedVector = parseTaskBotAvatar(
    {
      mascot: raw.mascot,
      accessory: raw.accessory,
      palette: raw.palette,
    },
    preset
      ? { mascot: preset.mascot, accessory: preset.accessory, palette: preset.palette }
      : vectorFallback,
  );

  if (preset) {
    return {
      presetId: preset.id,
      mediaUrl: preset.mediaUrl,
      mediaKind: "image",
      mascot: parsedVector.mascot,
      accessory: parsedVector.accessory,
      palette: parsedVector.palette,
    };
  }

  return {
    mascot: parsedVector.mascot,
    accessory: parsedVector.accessory,
    palette: parsedVector.palette,
  };
}

export function parseTemplateKnowledgeFiles(value: unknown): TemplateKnowledgeFile[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new TemplateValidationError("knowledgeFiles 必须为数组", "template_invalid_knowledge", 400);
  }
  if (value.length > TEMPLATE_MAX_KNOWLEDGE_FILES) {
    throw new TemplateValidationError(
      `单角色模板最多附带 ${TEMPLATE_MAX_KNOWLEDGE_FILES} 个静态知识文件`,
      "template_knowledge_limit_reached",
      400,
    );
  }
  const results: TemplateKnowledgeFile[] = [];
  const seen = new Set<string>();
  let totalBytes = 0;

  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new TemplateValidationError("知识文件条目必须为对象", "template_invalid_knowledge", 400);
    }
    const rec = item as Record<string, unknown>;
    const rawPath = typeof rec.path === "string" ? rec.path.trim().replace(/\\/g, "/").replace(/^\/+/, "") : "";
    const content = typeof rec.content === "string" ? rec.content : "";
    if (!rawPath || rawPath.length > 200 || rawPath.includes("\0")) {
      throw new TemplateValidationError("知识文件路径不合法", "template_invalid_knowledge", 400);
    }
    const segments = rawPath.split("/").filter(Boolean);
    if (segments.length === 0 || segments.length > 4) {
      throw new TemplateValidationError("知识文件路径层级不合法", "template_invalid_knowledge", 400);
    }
    for (const seg of segments) {
      if (seg === "." || seg === ".." || seg.startsWith(".")) {
        throw new TemplateValidationError(
          `知识文件路径禁止包含隐藏目录或上级跳转：${rawPath}`,
          "template_invalid_knowledge",
          400,
        );
      }
    }
    const ext = path.extname(segments[segments.length - 1]!).toLowerCase();
    if (!KNOWLEDGE_ALLOWED_EXTENSIONS.has(ext)) {
      throw new TemplateValidationError(
        `知识文件仅支持 .md、.txt、.json、.yaml 格式：${rawPath}`,
        "template_invalid_knowledge",
        400,
      );
    }
    const fileBytes = Buffer.byteLength(content, "utf8");
    if (fileBytes > TEMPLATE_MAX_KNOWLEDGE_FILE_BYTES) {
      throw new TemplateValidationError(
        `单个知识文件不能超过 ${TEMPLATE_MAX_KNOWLEDGE_FILE_BYTES / 1024} KiB：${rawPath}`,
        "template_knowledge_too_large",
        413,
      );
    }
    totalBytes += fileBytes;
    if (totalBytes > TEMPLATE_MAX_KNOWLEDGE_TOTAL_BYTES) {
      throw new TemplateValidationError(
        `角色知识文件总大小不能超过 ${TEMPLATE_MAX_KNOWLEDGE_TOTAL_BYTES / 1024} KiB`,
        "template_knowledge_too_large",
        413,
      );
    }
    const relPath = segments.join("/");
    if (!seen.has(relPath)) {
      seen.add(relPath);
      results.push({ path: relPath, content });
    }
  }
  return results;
}

function assertRoleTextSizes(identity: string, soul: string): void {
  if (Buffer.byteLength(identity, "utf8") > TASKBOT_MAX_IDENTITY_BYTES) {
    throw new TemplateValidationError(
      `IDENTITY 内容不能超过 ${TASKBOT_MAX_IDENTITY_BYTES / 1024} KiB`,
      "template_identity_too_large",
      413,
    );
  }
  if (Buffer.byteLength(soul, "utf8") > TASKBOT_MAX_SOUL_BYTES) {
    throw new TemplateValidationError(
      `SOUL 内容不能超过 ${TASKBOT_MAX_SOUL_BYTES / 1024} KiB`,
      "template_soul_too_large",
      413,
    );
  }
}

export function normalizeRoleTemplateInput(raw: unknown): Required<Omit<RoleTemplateInput, "id" | "modelPreference" | "avatar">> & {
  id?: string;
  avatar: TemplateAvatarSnapshot;
  modelPreference?: ModelCapabilityHint;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TemplateValidationError("角色模板请求体必须为 JSON 对象", "template_invalid_json", 400);
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === "string" ? obj.name.replace(/\s+/g, " ").trim() : "";
  if (!name || name.length > 80) {
    throw new TemplateValidationError("角色模板名称不能为空且不超过 80 字", "template_invalid_name", 400);
  }
  const description = typeof obj.description === "string" ? obj.description.trim().slice(0, 300) : "";
  const category = parseTemplateCategory(obj.category, "general");
  const tags = parseTemplateTags(obj.tags);
  const id = typeof obj.id === "string" && obj.id.trim() ? assertValidTemplateId(obj.id) : undefined;
  const recommendedRole = obj.recommendedRole !== undefined ? parseBotGroupRole(obj.recommendedRole) : "specialist";
  const defaultHandle = normalizeTemplateHandle(obj.defaultHandle, recommendedRole);
  const defaultFocus = typeof obj.defaultFocus === "string" ? obj.defaultFocus.trim().slice(0, 300) : description;
  const executionMode = parseExecutionMode(obj.executionMode, "plan-then-execute");
  const permissionMode = parseTaskBotPermissionMode(obj.permissionMode, "auto");
  const worktreeMode = parseWorktreeMode(obj.worktreeMode, "isolated");
  const modelPreference = parseModelCapabilityHint(obj.modelPreference);
  const recommendedSkills = parseRecommendedSkills(obj.recommendedSkills);
  const avatar = parseTemplateAvatarSnapshot(obj.avatar, id ?? defaultHandle);
  const identity = typeof obj.identity === "string" ? obj.identity : "";
  const soul = typeof obj.soul === "string" ? obj.soul : "";
  assertRoleTextSizes(identity, soul);
  const knowledgeFiles = parseTemplateKnowledgeFiles(obj.knowledgeFiles);

  return {
    ...(id ? { id } : {}),
    name,
    description,
    category,
    tags,
    avatar,
    recommendedRole,
    defaultHandle,
    defaultFocus,
    executionMode,
    permissionMode,
    worktreeMode,
    ...(modelPreference ? { modelPreference } : {}),
    recommendedSkills,
    identity,
    soul,
    knowledgeFiles,
  };
}

export function normalizeOrgBlueprintInput(raw: unknown): {
  id?: string;
  name: string;
  description: string;
  category: TemplateCategory;
  tags: string[];
  requiresWorkspace: boolean;
  defaultWorktreeMode: BotGroupWorktreeMode;
  orchestration: {
    autonomousEnabled: boolean;
    maxAutonomousHops: number;
    guidelines: string;
  };
  members: OrgBlueprintMemberSpec[];
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TemplateValidationError("组织蓝图请求体必须为 JSON 对象", "template_invalid_json", 400);
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === "string" ? obj.name.replace(/\s+/g, " ").trim() : "";
  if (!name || name.length > 80) {
    throw new TemplateValidationError("组织蓝图名称不能为空且不超过 80 字", "template_invalid_name", 400);
  }
  const id = typeof obj.id === "string" && obj.id.trim() ? assertValidTemplateId(obj.id) : undefined;
  const description = typeof obj.description === "string" ? obj.description.trim().slice(0, 300) : "";
  const category = parseTemplateCategory(obj.category, "general");
  const tags = parseTemplateTags(obj.tags);
  const requiresWorkspace = obj.requiresWorkspace === undefined ? category !== "content-growth" : Boolean(obj.requiresWorkspace);
  const defaultWorktreeMode = parseBotGroupWorktreeMode(
    obj.defaultWorktreeMode,
    requiresWorkspace ? "isolated" : "direct",
  );

  const rawOrch =
    obj.orchestration && typeof obj.orchestration === "object" && !Array.isArray(obj.orchestration)
      ? (obj.orchestration as Record<string, unknown>)
      : {};
  const autonomousEnabled = rawOrch.autonomousEnabled === undefined ? true : Boolean(rawOrch.autonomousEnabled);
  const rawHops = Number(rawOrch.maxAutonomousHops ?? 12);
  const maxAutonomousHops = Number.isFinite(rawHops)
    ? Math.max(1, Math.min(BOTGROUP_MAX_AUTONOMOUS_HOPS, Math.round(rawHops)))
    : 12;
  const guidelines = typeof rawOrch.guidelines === "string"
    ? rawOrch.guidelines.trim().slice(0, BOTGROUP_MAX_GUIDELINES_CHARS)
    : "";

  if (!Array.isArray(obj.members) || obj.members.length === 0) {
    throw new TemplateValidationError("组织蓝图至少需要 1 名成员", "template_members_required", 400);
  }
  if (obj.members.length > BOTGROUP_MAX_MEMBERS) {
    throw new TemplateValidationError(
      `组织蓝图最多包含 ${BOTGROUP_MAX_MEMBERS} 名成员`,
      "template_too_many_members",
      400,
    );
  }

  const members: OrgBlueprintMemberSpec[] = [];
  const usedMemberKeys = new Set<string>();
  const usedHandles = new Set<string>();
  let leadCount = 0;

  for (let i = 0; i < obj.members.length; i += 1) {
    const rawMember = obj.members[i];
    if (!rawMember || typeof rawMember !== "object" || Array.isArray(rawMember)) {
      throw new TemplateValidationError("组织蓝图成员条目必须为对象", "template_invalid_member", 400);
    }
    const m = rawMember as Record<string, unknown>;
    const role = parseBotGroupRole(m.role);
    if (role === "lead") leadCount += 1;

    const roleTemplateId = typeof m.roleTemplateId === "string" && m.roleTemplateId.trim()
      ? assertValidTemplateId(m.roleTemplateId)
      : undefined;
    let handle = normalizeTemplateHandle(m.handle ?? m.memberKey, `member-${i + 1}`);
    if (usedHandles.has(handle)) {
      handle = `${handle.slice(0, 20)}-${i + 1}`;
    }
    usedHandles.add(handle);

    let memberKey = normalizeTemplateHandle(m.memberKey ?? handle, handle);
    if (usedMemberKeys.has(memberKey)) {
      memberKey = `${memberKey.slice(0, 20)}-${i + 1}`;
    }
    usedMemberKeys.add(memberKey);

    const memberName = typeof m.name === "string" && m.name.trim()
      ? m.name.replace(/\s+/g, " ").trim().slice(0, 80)
      : handle;
    const memberDesc = typeof m.description === "string" ? m.description.trim().slice(0, 300) : "";
    const focus = typeof m.focus === "string" ? m.focus.trim().slice(0, 300) : memberDesc;
    const avatar = parseTemplateAvatarSnapshot(m.avatar, roleTemplateId ?? memberKey);
    const executionMode = parseExecutionMode(m.executionMode, "plan-then-execute");
    const permissionMode = parseTaskBotPermissionMode(m.permissionMode, "auto");
    const worktreeMode = parseWorktreeMode(m.worktreeMode, defaultWorktreeMode);
    const modelPreference = parseModelCapabilityHint(m.modelPreference);
    const recommendedSkills = parseRecommendedSkills(m.recommendedSkills);
    const identity = typeof m.identity === "string" ? m.identity : "";
    const soul = typeof m.soul === "string" ? m.soul : "";
    assertRoleTextSizes(identity, soul);
    const knowledgeFiles = parseTemplateKnowledgeFiles(m.knowledgeFiles);

    members.push({
      memberKey,
      ...(roleTemplateId ? { roleTemplateId } : {}),
      name: memberName,
      role,
      handle,
      focus,
      description: memberDesc,
      avatar,
      executionMode,
      permissionMode,
      worktreeMode,
      ...(modelPreference ? { modelPreference } : {}),
      recommendedSkills,
      identity,
      soul,
      knowledgeFiles,
    });
  }

  if (leadCount !== 1) {
    throw new TemplateValidationError(
      "组织蓝图必须且只能指定 1 名 Lead 成员",
      "template_lead_required",
      400,
    );
  }

  return {
    ...(id ? { id } : {}),
    name,
    description,
    category,
    tags,
    requiresWorkspace,
    defaultWorktreeMode,
    orchestration: {
      autonomousEnabled,
      maxAutonomousHops,
      guidelines,
    },
    members,
  };
}

export function toRoleTemplateSummary(role: RoleTemplate): RoleTemplateSummary {
  return {
    id: role.id,
    schemaVersion: role.schemaVersion,
    source: role.source,
    readonly: role.readonly,
    name: role.name,
    description: role.description,
    category: role.category,
    tags: [...role.tags],
    avatar: { ...role.avatar },
    recommendedRole: role.recommendedRole,
    defaultHandle: role.defaultHandle,
    defaultFocus: role.defaultFocus,
    executionMode: role.executionMode,
    permissionMode: role.permissionMode,
    worktreeMode: role.worktreeMode,
    ...(role.modelPreference ? { modelPreference: role.modelPreference } : {}),
    recommendedSkills: [...role.recommendedSkills],
    knowledgeFileCount: role.knowledgeFiles.length,
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
  };
}

export function toOrgBlueprintSummary(bp: OrgBlueprint): OrgBlueprintSummary {
  return {
    id: bp.id,
    schemaVersion: bp.schemaVersion,
    source: bp.source,
    readonly: bp.readonly,
    name: bp.name,
    description: bp.description,
    category: bp.category,
    tags: [...bp.tags],
    requiresWorkspace: bp.requiresWorkspace,
    defaultWorktreeMode: bp.defaultWorktreeMode,
    memberCount: bp.members.length,
    memberPreviews: bp.members.map((m) => ({
      memberKey: m.memberKey,
      ...(m.roleTemplateId ? { roleTemplateId: m.roleTemplateId } : {}),
      name: m.name,
      role: m.role,
      handle: m.handle,
      focus: m.focus,
      avatar: { ...m.avatar },
    })),
    createdAt: bp.createdAt,
    updatedAt: bp.updatedAt,
  };
}
