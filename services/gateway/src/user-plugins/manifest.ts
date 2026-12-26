import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  OFFICIAL_CHANNEL_PLUGINS,
  type OfficialChannelPluginId,
} from "../channel-plugin-protocol.js";

export const USER_PLUGIN_MANIFEST_FILENAME = "rcodex-plugin.json";
export const USER_PLUGIN_MAX_COUNT = 50;
export const USER_PLUGIN_MIN_TIMEOUT_MS = 1_000;
export const USER_PLUGIN_MAX_TIMEOUT_MS = 10_000;
export const USER_PLUGIN_DEFAULT_TIMEOUT_MS = 10_000;
export const USER_PLUGIN_MAX_FILE_VIEWERS = 16;
export const USER_PLUGIN_MAX_WIDGETS = 4;
export const USER_PLUGIN_MAX_WIDGET_STATES = 16;
export const USER_PLUGIN_MAX_WIDGET_BUBBLES = 16;
export const USER_PLUGIN_WIDGET_ASSET_MAX_BYTES = 2 * 1024 * 1024;
export const USER_PLUGIN_DEFAULT_VIEWER_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const USER_PLUGIN_HARD_VIEWER_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const USER_PLUGIN_MAX_VIEWER_BUNDLE_BYTES = 8 * 1024 * 1024;
export const PLUGIN_LOGO_MAX_BYTES = 64 * 1024;

export const PLUGIN_PLACEMENT_IDS = [
  "workspace.header",
  "sidebar.nav",
  "sidebar.footer",
  "composer.toolbar",
  "message.actions",
  "status.bar",
] as const;

export type PluginPlacementId = (typeof PLUGIN_PLACEMENT_IDS)[number];
export type PluginPlacementWithHidden = PluginPlacementId | "hidden";
export type PluginOpenMode = "drawer" | "modal" | "page" | "popover";
export type PluginDisplayMode = "icon-only" | "icon-label";

export interface PluginUiOverride {
  placement?: PluginPlacementWithHidden;
  displayMode?: PluginDisplayMode;
  openMode?: PluginOpenMode;
}

const PLUGIN_PLACEMENT_SET = new Set<string>(PLUGIN_PLACEMENT_IDS);
const PLUGIN_OPEN_MODE_SET = new Set<string>(["drawer", "modal", "page", "popover"]);
const PLUGIN_DISPLAY_MODE_SET = new Set<string>(["icon-only", "icon-label"]);

export const USER_PLUGIN_V1_ID_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
export const USER_PLUGIN_V2_ID_RE = /^[a-z0-9][a-z0-9-]{1,31}\.[a-z0-9][a-z0-9-]{1,47}$/;
export const USER_PLUGIN_ID_RE = /^(?:[a-z0-9][a-z0-9-]{1,31}\.)?[a-z0-9][a-z0-9-]{1,47}$/;
const SKILL_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const IDENTIFIER_KEY_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const HOOK_OR_MCP_NAME_RE = /^[A-Za-z0-9_-]{1,48}$/;
const COMMAND_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const ICON_NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const FILE_VIEWER_EXTENSION_RE = /^\.[a-z0-9]{1,12}(\.[a-z0-9]{1,12})?$/;

export type PluginTrustTier = "builtin" | "verified" | "community" | "local";
export type PluginExecutionProfile = "data-only" | "sandboxed-ui" | "worker";

export const PLUGIN_CAPABILITY_IDS = [
  "workspace:read",
  "workspace:write",
  "session:read",
  "session:write",
  "botgroup:read",
  "botgroup:write",
  "agent:read",
  "agent:invoke",
  "telemetry:read",
  "storage:plugin",
  "network:egress",
  "network:private",
  "ui:notify",
  "hooks:execute",
] as const;

export type PluginCapabilityId = (typeof PLUGIN_CAPABILITY_IDS)[number];

export const PLUGIN_CAPABILITY_DESCRIPTIONS: Record<PluginCapabilityId, string> = {
  "workspace:read": "只读访问当前授权工作区目录、文件与 Git 状态",
  "workspace:write": "受控修改或创建当前工作区文件（支持乐观锁校验）",
  "session:read": "只读查看会话列表与最近对话消息（不含敏感路径与密钥）",
  "session:write": "创建新会话或向既有会话发送消息",
  "botgroup:read": "只读查看协作群列表、消息与交付产物清单",
  "botgroup:write": "向协作群发送消息，或通过脱敏模板创建/克隆协作群",
  "agent:read": "查看已启用的模型与 Provider 列表",
  "agent:invoke": "受控调用已配置的模型接口进行推理（受限流与日配额保护）",
  "telemetry:read": "只读读取实时 Token 速率、用量分析汇总与 Provider 配额快照（已脱敏）",
  "storage:plugin": "读写当前插件隔离的 KV 配置与轻量状态存储",
  "network:egress": "通过宿主代发访问清单白名单声明的外部 HTTPS 域名",
  "network:private": "允许网络代发或 Hook 经批准后访问 RFC1918 私网地址",
  "ui:notify": "展示桌面轻量提示、确认弹窗与面板跳转",
  "hooks:execute": "响应会话完成、失败等生命周期事件钩子",
};
const PLUGIN_CAPABILITY_SET = new Set<string>(PLUGIN_CAPABILITY_IDS);

export function extractPluginPublisher(pluginId: string): string | undefined {
  const dot = pluginId.indexOf(".");
  return dot > 0 ? pluginId.slice(0, dot).toLowerCase() : undefined;
}

export const USER_PLUGIN_ALLOWED_EVENTS = [
  "session.completed",
  "session.failed",
  "approval.requested",
  "automation.finished",
] as const;

export type UserPluginEventName = (typeof USER_PLUGIN_ALLOWED_EVENTS)[number];

const ALLOWED_EVENT_SET = new Set<string>(USER_PLUGIN_ALLOWED_EVENTS);

export type UserPluginSettingType = "string" | "password" | "boolean" | "enum";

export interface UserPluginSettingField {
  key: string;
  label: string;
  type: UserPluginSettingType;
  required?: boolean;
  secret?: boolean;
  default?: string | boolean;
  placeholder?: string;
  description?: string;
  options?: string[];
}

export interface UserPluginMcpStdioServer {
  transport: "stdio";
  command: string;
  args: string[];
  env?: Record<string, string>;
  cwd?: string;
}

export interface UserPluginMcpHttpServer {
  transport: "http" | "sse";
  url: string;
  headers?: Record<string, string>;
}

export type UserPluginMcpServerDef = UserPluginMcpStdioServer | UserPluginMcpHttpServer;

export interface UserPluginWebhookHookDef {
  id: string;
  events: UserPluginEventName[];
  mode: "webhook";
  url: string;
  method: "POST" | "PUT";
  headers?: Record<string, string>;
  timeoutMs: number;
}

export interface UserPluginScriptHookDef {
  id: string;
  events: UserPluginEventName[];
  mode: "script";
  /** 相对于插件根目录的规范化路径 */
  script: string;
  /** realpath 校验后的绝对路径 */
  scriptPath: string;
  timeoutMs: number;
}

export type UserPluginHookDef = UserPluginWebhookHookDef | UserPluginScriptHookDef;

export interface UserPluginResolvedSkill {
  name: string;
  dirPath: string;
}

export type UserPluginFileViewerMode = "sandbox-html" | "embed-url" | "hybrid";
export type UserPluginFileViewerExportFormat = "png" | "svg";
export type UserPluginFileViewerEmbedProtocol = "rcodex-v1" | "drawio-embed-json";
export type UserPluginFileViewerEffectiveMode = "offline" | "self-hosted" | "public";

export interface UserPluginFileViewerHybridConfig {
  modeSettingKey: string;
  selfHostedUrlSettingKey?: string;
  publicEmbedUrl?: string;
}

export interface UserPluginFileViewerDef {
  id: string;
  title: string;
  extensions: string[];
  mode: UserPluginFileViewerMode;
  /** 相对于插件根目录的 HTML 入口（sandbox-html / hybrid 必填） */
  entry?: string;
  /** realpath 校验后的绝对路径（仅后端内部持有，不直接下发客户端） */
  entryPath?: string;
  embedUrl?: string;
  hybridConfig?: UserPluginFileViewerHybridConfig;
  embedProtocol: UserPluginFileViewerEmbedProtocol;
  contentFormat: "text" | "base64";
  maxFileSizeBytes: number;
  exports: UserPluginFileViewerExportFormat[];
  editable?: boolean;
  capabilities: {
    paperThemes: boolean;
    multiPage: boolean;
  };
}

export interface UserPluginFileViewerView {
  id: string;
  title: string;
  extensions: string[];
  effectiveMode: UserPluginFileViewerEffectiveMode;
  effectiveOrigin?: string;
  embedUrl?: string;
  embedProtocol: UserPluginFileViewerEmbedProtocol;
  contentFormat: "text" | "base64";
  maxFileSizeBytes: number;
  exports: UserPluginFileViewerExportFormat[];
  editable?: boolean;
  capabilities: {
    paperThemes: boolean;
    multiPage: boolean;
  };
  configError?: string;
}

export interface UserPluginPanelDef {
  id: string;
  title: string;
  icon?: string;
  logo?: string;
  logoDataUri?: string;
  location: "workspace-drawer" | "modal" | "page";
  placement: PluginPlacementId;
  allowedPlacements?: PluginPlacementId[];
  openMode: PluginOpenMode;
  displayMode?: PluginDisplayMode;
  entry: string;
  entryPath: string;
  defaultWidth?: number;
}

export interface UserPluginCommandDef {
  id: string;
  title: string;
  shortcut?: string;
  when?: "always" | "workspace-open" | "session-active" | "botgroup-active";
  handler: `panel:${string}` | `hook:${string}`;
}

export interface UserPluginMessageActionDef {
  id: string;
  title: string;
  icon?: string;
  logo?: string;
  logoDataUri?: string;
  placement: PluginPlacementId;
  displayMode?: PluginDisplayMode;
  appliesTo: ("assistant" | "user" | "artifact")[];
  handler: `panel:${string}`;
}

export interface UserPluginRecommendedSkillDef {
  id: string;
  name: string;
  repoUrl?: string;
  reason?: string;
}

export type UserPluginWidgetKind = "pet";
export type UserPluginWidgetAnchor = "bottom-right" | "bottom-left" | "top-right" | "top-left";
export type UserPluginWidgetSize = "sm" | "md" | "lg";

export interface UserPluginWidgetHitbox {
  widthRatio: number;
  heightRatio: number;
}

export interface UserPluginWidgetPetStateDef {
  /** 相对于插件根目录的规范化资源路径 */
  asset: string;
  bubbles?: string[];
  minDwellMs?: number;
}

export interface UserPluginWidgetDef {
  id: string;
  title: string;
  kind: UserPluginWidgetKind;
  defaultAnchor?: UserPluginWidgetAnchor;
  defaultSize?: UserPluginWidgetSize;
  hitbox?: UserPluginWidgetHitbox;
  defaultState: string;
  states: Record<string, UserPluginWidgetPetStateDef>;
}

export interface UserPluginWidgetPetStateView extends UserPluginWidgetPetStateDef {
  assetUrl: string;
}

export interface UserPluginWidgetView extends Omit<UserPluginWidgetDef, "states"> {
  states: Record<string, UserPluginWidgetPetStateView>;
}

export interface UserPluginManifest {
  schemaVersion: 1 | 2;
  pluginApi: 1;
  id: string;
  name: string;
  version: string;
  description: string;
  author?: string;
  homepage?: string;
  defaultEnabled?: boolean;
  engines?: { gateway: string };
  profile: PluginExecutionProfile;
  capabilities: PluginCapabilityId[];
  networkEgressAllowlist: string[];
  recommendedSkills: UserPluginRecommendedSkillDef[];
  skills: UserPluginResolvedSkill[];
  mcpServers: Record<string, UserPluginMcpServerDef>;
  hooks: UserPluginHookDef[];
  fileViewers: UserPluginFileViewerDef[];
  panels: UserPluginPanelDef[];
  commands: UserPluginCommandDef[];
  messageActions: UserPluginMessageActionDef[];
  widgets: UserPluginWidgetDef[];
  settingsSchema: UserPluginSettingField[];
}

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string;
}

export function parseSemver(raw: string): ParsedSemver | null {
  const match = raw.trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return {
    major: Number.parseInt(match[1]!, 10),
    minor: Number.parseInt(match[2]!, 10),
    patch: Number.parseInt(match[3]!, 10),
    prerelease: match[4] ?? "",
  };
}

export function compareSemver(aRaw: string, bRaw: string): number {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) {
    throw new Error(`无效 SemVer 版本: ${!a ? aRaw : bRaw}`);
  }
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (!a.prerelease && b.prerelease) return 1;
  if (a.prerelease && !b.prerelease) return -1;
  return a.prerelease.localeCompare(b.prerelease);
}

function satisfiesSingleComparator(version: string, token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed || trimmed === "*") return true;
  if (trimmed.startsWith("^")) {
    const base = parseSemver(trimmed.slice(1));
    if (!base) return false;
    const upper = base.major > 0
      ? `${base.major + 1}.0.0`
      : base.minor > 0
        ? `0.${base.minor + 1}.0`
        : `0.0.${base.patch + 1}`;
    return compareSemver(version, trimmed.slice(1)) >= 0 && compareSemver(version, upper) < 0;
  }
  if (trimmed.startsWith("~")) {
    const base = parseSemver(trimmed.slice(1));
    if (!base) return false;
    const upper = `${base.major}.${base.minor + 1}.0`;
    return compareSemver(version, trimmed.slice(1)) >= 0 && compareSemver(version, upper) < 0;
  }
  const opMatch = trimmed.match(/^(>=|<=|>|<|=)\s*(.+)$/);
  if (opMatch) {
    const op = opMatch[1]!;
    const target = opMatch[2]!.trim();
    if (!parseSemver(target)) return false;
    const cmp = compareSemver(version, target);
    if (op === ">=") return cmp >= 0;
    if (op === "<=") return cmp <= 0;
    if (op === ">") return cmp > 0;
    if (op === "<") return cmp < 0;
    return cmp === 0;
  }
  if (!parseSemver(trimmed)) return false;
  return compareSemver(version, trimmed) === 0;
}

/** 轻量 SemVer 范围校验器，支持 `>=2.1.0 <3.0.0`、`^2.0.0`、`~2.0.5` 与 `||` 组合。 */
export function satisfiesSemverRange(version: string, range: string): boolean {
  if (!parseSemver(version)) return false;
  const trimmed = range.trim();
  if (!trimmed) return false;
  const orGroups = trimmed.split("||").map((part) => part.trim()).filter(Boolean);
  if (orGroups.length === 0) return false;
  return orGroups.some((group) => {
    const tokens = group.split(/\s+/).filter(Boolean);
    return tokens.length > 0 && tokens.every((token) => satisfiesSingleComparator(version, token));
  });
}

export type ManifestLoadResult =
  | {
      ok: true;
      id: string;
      pluginDir: string;
      manifest: UserPluginManifest;
      permissionFingerprint: string | null;
    }
  | {
      ok: false;
      id: string;
      pluginDir: string;
      error: string;
    };

export class UserPluginManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserPluginManifestError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asTrimmedString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return undefined;
  return trimmed;
}

function clampTimeoutMs(raw: unknown): number {
  if (raw === undefined || raw === null) return USER_PLUGIN_DEFAULT_TIMEOUT_MS;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new UserPluginManifestError("hooks[].timeoutMs 必须为数字");
  }
  const rounded = Math.round(raw);
  return Math.max(USER_PLUGIN_MIN_TIMEOUT_MS, Math.min(USER_PLUGIN_MAX_TIMEOUT_MS, rounded));
}

function parseStringRecord(
  raw: unknown,
  fieldPath: string,
  maxEntries = 32,
): Record<string, string> | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    throw new UserPluginManifestError(`${fieldPath} 必须为字符串键值对象`);
  }
  const entries = Object.entries(raw);
  if (entries.length > maxEntries) {
    throw new UserPluginManifestError(`${fieldPath} 键数量超出上限（${maxEntries}）`);
  }
  const result: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (!k.trim() || k.length > 128) {
      throw new UserPluginManifestError(`${fieldPath} 存在非法键名`);
    }
    if (typeof v !== "string" || v.length > 4096) {
      throw new UserPluginManifestError(`${fieldPath}.${k} 必须为长度不超过 4096 的字符串`);
    }
    result[k] = v;
  }
  return result;
}

/**
 * 校验相对路径解析并 realpath 后严格位于 pluginRealRoot 内，防止路径穿越和符号链接逃逸。
 */
export async function resolveContainedPath(
  pluginRealRoot: string,
  relativePath: string,
  fieldLabel: string,
  options: { allowRoot?: boolean } = {},
): Promise<string> {
  const trimmed = relativePath.trim();
  if (!trimmed) {
    throw new UserPluginManifestError(`${fieldLabel} 不能为空`);
  }
  if (path.isAbsolute(trimmed) || /^[A-Za-z]:[\\/]/.test(trimmed)) {
    throw new UserPluginManifestError(`${fieldLabel} 禁止使用绝对路径: ${trimmed}`);
  }
  const candidate = path.resolve(pluginRealRoot, trimmed);
  let realTarget: string;
  try {
    realTarget = await fs.realpath(candidate);
  } catch {
    throw new UserPluginManifestError(`${fieldLabel} 指向的路径不存在: ${trimmed}`);
  }
  const inside = realTarget === pluginRealRoot
    ? Boolean(options.allowRoot)
    : realTarget.startsWith(pluginRealRoot + path.sep);
  if (!inside) {
    throw new UserPluginManifestError(`${fieldLabel} 越出插件根目录（禁止路径穿越/符号链接逃逸）`);
  }
  return realTarget;
}

function isRelativePathLike(value: string): boolean {
  return value.startsWith("./")
    || value.startsWith("../")
    || value.startsWith(".\\")
    || value.startsWith("..\\")
    || value === "."
    || value === "..";
}

function parseSettingsSchema(raw: unknown): UserPluginSettingField[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new UserPluginManifestError("settingsSchema 必须为数组");
  }
  if (raw.length > 32) {
    throw new UserPluginManifestError("settingsSchema 字段数量不能超过 32");
  }
  const seenKeys = new Set<string>();
  const fields: UserPluginSettingField[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!isRecord(item)) {
      throw new UserPluginManifestError(`settingsSchema[${i}] 必须为对象`);
    }
    const key = asTrimmedString(item.key, 64);
    if (!key || !IDENTIFIER_KEY_RE.test(key)) {
      throw new UserPluginManifestError(`settingsSchema[${i}].key 格式非法`);
    }
    if (seenKeys.has(key)) {
      throw new UserPluginManifestError(`settingsSchema 存在重复 key: ${key}`);
    }
    seenKeys.add(key);

    const label = asTrimmedString(item.label, 80);
    if (!label) {
      throw new UserPluginManifestError(`settingsSchema[${i}].label 不能为空`);
    }
    const rawType = item.type;
    if (rawType !== "string" && rawType !== "password" && rawType !== "boolean" && rawType !== "enum") {
      throw new UserPluginManifestError(
        `settingsSchema[${i}].type 仅支持 string / password / boolean / enum`,
      );
    }
    const secret = rawType === "password" || item.secret === true;
    const required = item.required === true;
    const placeholder = asTrimmedString(item.placeholder, 160);
    const description = asTrimmedString(item.description, 300);

    let options: string[] | undefined;
    if (rawType === "enum") {
      if (!Array.isArray(item.options) || item.options.length === 0 || item.options.length > 64) {
        throw new UserPluginManifestError(`settingsSchema[${i}] 为 enum 类型时必须提供非空 options 数组`);
      }
      options = [];
      for (const opt of item.options) {
        const optStr = asTrimmedString(opt, 128);
        if (!optStr) {
          throw new UserPluginManifestError(`settingsSchema[${i}].options 包含空选项`);
        }
        if (!options.includes(optStr)) options.push(optStr);
      }
    }

    let defaultVal: string | boolean | undefined;
    if (item.default !== undefined) {
      if (secret) {
        throw new UserPluginManifestError(`settingsSchema[${i}] 为敏感字段时不允许声明明文 default`);
      }
      if (rawType === "boolean") {
        if (typeof item.default !== "boolean") {
          throw new UserPluginManifestError(`settingsSchema[${i}].default 必须为 boolean`);
        }
        defaultVal = item.default;
      } else {
        if (typeof item.default !== "string" || item.default.length > 512) {
          throw new UserPluginManifestError(`settingsSchema[${i}].default 必须为字符串`);
        }
        if (rawType === "enum" && options && !options.includes(item.default)) {
          throw new UserPluginManifestError(`settingsSchema[${i}].default 不在 options 范围内`);
        }
        defaultVal = item.default;
      }
    }

    fields.push({
      key,
      label,
      type: rawType,
      ...(required ? { required: true } : {}),
      ...(secret ? { secret: true } : {}),
      ...(defaultVal !== undefined ? { default: defaultVal } : {}),
      ...(placeholder ? { placeholder } : {}),
      ...(description ? { description } : {}),
      ...(options ? { options } : {}),
    });
  }
  return fields;
}

async function resolvePluginSkills(
  pluginRealRoot: string,
  declaredSkills: unknown,
): Promise<UserPluginResolvedSkill[]> {
  const byName = new Map<string, UserPluginResolvedSkill>();

  // 1. 自动发现 ./skills/*/SKILL.md
  const defaultSkillsRoot = path.join(pluginRealRoot, "skills");
  try {
    const stat = await fs.lstat(defaultSkillsRoot);
    if (stat.isDirectory() || stat.isSymbolicLink()) {
      const realSkillsRoot = await resolveContainedPath(pluginRealRoot, "skills", "skills 目录");
      const entries = await fs.readdir(realSkillsRoot, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
        const skillName = entry.name.trim();
        if (!SKILL_NAME_RE.test(skillName)) continue;
        const relDir = path.join("skills", entry.name);
        const realSkillDir = await resolveContainedPath(pluginRealRoot, relDir, `skills/${entry.name}`);
        const skillMdReal = await resolveContainedPath(
          pluginRealRoot,
          path.join(relDir, "SKILL.md"),
          `skills/${entry.name}/SKILL.md`,
        ).catch(() => undefined);
        if (!skillMdReal) continue;
        const mdStat = await fs.stat(skillMdReal).catch(() => undefined);
        if (!mdStat?.isFile()) continue;
        byName.set(skillName.toLowerCase(), { name: skillName, dirPath: realSkillDir });
      }
    }
  } catch {
    // 默认 skills 目录不存在时跳过
  }

  // 2. 显式声明 skills 数组
  if (declaredSkills !== undefined) {
    if (!Array.isArray(declaredSkills)) {
      throw new UserPluginManifestError("skills 必须为相对路径字符串数组");
    }
    if (declaredSkills.length > 24) {
      throw new UserPluginManifestError("单个插件声明的 skills 数量不能超过 24");
    }
    for (let i = 0; i < declaredSkills.length; i += 1) {
      const rawItem = asTrimmedString(declaredSkills[i], 256);
      if (!rawItem) {
        throw new UserPluginManifestError(`skills[${i}] 必须为非空相对路径`);
      }
      const realTarget = await resolveContainedPath(pluginRealRoot, rawItem, `skills[${i}]`);
      const targetStat = await fs.stat(realTarget);
      let skillDirReal = realTarget;
      if (targetStat.isFile()) {
        if (path.basename(realTarget) !== "SKILL.md") {
          throw new UserPluginManifestError(`skills[${i}] 文件路径必须指向 SKILL.md`);
        }
        skillDirReal = path.dirname(realTarget);
        if (skillDirReal === pluginRealRoot) {
          throw new UserPluginManifestError(`skills[${i}] 不能直接将插件根目录作为 Skill 目录`);
        }
      } else if (targetStat.isDirectory()) {
        const mdPath = path.join(realTarget, "SKILL.md");
        const mdReal = await resolveContainedPath(
          pluginRealRoot,
          path.relative(pluginRealRoot, mdPath),
          `skills[${i}]/SKILL.md`,
        );
        const mdStat = await fs.stat(mdReal).catch(() => undefined);
        if (!mdStat?.isFile()) {
          throw new UserPluginManifestError(`skills[${i}] 目录缺少 SKILL.md`);
        }
      } else {
        throw new UserPluginManifestError(`skills[${i}] 必须是目录或 SKILL.md`);
      }
      const skillName = path.basename(skillDirReal);
      if (!SKILL_NAME_RE.test(skillName)) {
        throw new UserPluginManifestError(`Skill 目录名非法: ${skillName}`);
      }
      byName.set(skillName.toLowerCase(), { name: skillName, dirPath: skillDirReal });
    }
  }

  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

async function resolveMcpServers(
  pluginRealRoot: string,
  rawMcp: unknown,
): Promise<Record<string, UserPluginMcpServerDef>> {
  if (rawMcp === undefined) return {};
  if (!isRecord(rawMcp)) {
    throw new UserPluginManifestError("mcpServers 必须为对象");
  }
  const entries = Object.entries(rawMcp);
  if (entries.length > 16) {
    throw new UserPluginManifestError("单个插件 mcpServers 数量不能超过 16");
  }

  const resolved: Record<string, UserPluginMcpServerDef> = {};
  for (const [serverName, rawDef] of entries) {
    if (!HOOK_OR_MCP_NAME_RE.test(serverName)) {
      throw new UserPluginManifestError(`mcpServers 名称非法: ${serverName}`);
    }
    if (!isRecord(rawDef)) {
      throw new UserPluginManifestError(`mcpServers.${serverName} 必须为对象`);
    }
    const rawTransport = rawDef.transport ?? "stdio";
    if (rawTransport === "http" || rawTransport === "sse") {
      const url = asTrimmedString(rawDef.url, 1024);
      if (!url) {
        throw new UserPluginManifestError(`mcpServers.${serverName}.url 不能为空`);
      }
      const headers = parseStringRecord(rawDef.headers, `mcpServers.${serverName}.headers`);
      resolved[serverName] = {
        transport: rawTransport,
        url,
        ...(headers ? { headers } : {}),
      };
      continue;
    }

    if (rawTransport !== "stdio") {
      throw new UserPluginManifestError(
        `mcpServers.${serverName}.transport 仅支持 stdio / http / sse`,
      );
    }

    const command = asTrimmedString(rawDef.command, 512);
    if (!command) {
      throw new UserPluginManifestError(`mcpServers.${serverName}.command 不能为空`);
    }
    let resolvedCommand = command;
    if (isRelativePathLike(command) || command.includes("/") || command.includes("\\")) {
      if (path.isAbsolute(command)) {
        // 允许明确的系统可执行文件绝对路径如 /usr/bin/node，但若指向插件外可疑脚本由管理员负责；
        // 对相对路径强制校验在插件根内
      } else {
        resolvedCommand = await resolveContainedPath(
          pluginRealRoot,
          command,
          `mcpServers.${serverName}.command`,
        );
      }
    }

    const args: string[] = [];
    if (rawDef.args !== undefined) {
      if (!Array.isArray(rawDef.args) || rawDef.args.length > 64) {
        throw new UserPluginManifestError(`mcpServers.${serverName}.args 必须为数组（上限 64）`);
      }
      for (let i = 0; i < rawDef.args.length; i += 1) {
        const arg = rawDef.args[i];
        if (typeof arg !== "string" || arg.length > 1024) {
          throw new UserPluginManifestError(`mcpServers.${serverName}.args[${i}] 必须为字符串`);
        }
        if (isRelativePathLike(arg)) {
          const realArg = await resolveContainedPath(
            pluginRealRoot,
            arg,
            `mcpServers.${serverName}.args[${i}]`,
            { allowRoot: true },
          );
          args.push(realArg);
        } else {
          args.push(arg);
        }
      }
    }

    let resolvedCwd: string | undefined;
    if (rawDef.cwd !== undefined) {
      const cwdStr = asTrimmedString(rawDef.cwd, 512);
      if (!cwdStr) {
        throw new UserPluginManifestError(`mcpServers.${serverName}.cwd 不能为空字符串`);
      }
      resolvedCwd = await resolveContainedPath(
        pluginRealRoot,
        cwdStr,
        `mcpServers.${serverName}.cwd`,
        { allowRoot: true },
      );
    }

    const env = parseStringRecord(rawDef.env, `mcpServers.${serverName}.env`);
    resolved[serverName] = {
      transport: "stdio",
      command: resolvedCommand,
      args,
      ...(env ? { env } : {}),
      ...(resolvedCwd ? { cwd: resolvedCwd } : {}),
    };
  }
  return resolved;
}

async function resolveHooks(
  pluginRealRoot: string,
  rawHooks: unknown,
): Promise<UserPluginHookDef[]> {
  if (rawHooks === undefined) return [];
  if (!Array.isArray(rawHooks)) {
    throw new UserPluginManifestError("hooks 必须为数组");
  }
  if (rawHooks.length > 16) {
    throw new UserPluginManifestError("单个插件 hooks 数量不能超过 16");
  }
  const seenIds = new Set<string>();
  const hooks: UserPluginHookDef[] = [];

  for (let i = 0; i < rawHooks.length; i += 1) {
    const raw = rawHooks[i];
    if (!isRecord(raw)) {
      throw new UserPluginManifestError(`hooks[${i}] 必须为对象`);
    }
    const id = asTrimmedString(raw.id, 48);
    if (!id || !HOOK_OR_MCP_NAME_RE.test(id)) {
      throw new UserPluginManifestError(`hooks[${i}].id 格式非法`);
    }
    if (seenIds.has(id)) {
      throw new UserPluginManifestError(`hooks 存在重复 id: ${id}`);
    }
    seenIds.add(id);

    if (!Array.isArray(raw.events) || raw.events.length === 0) {
      throw new UserPluginManifestError(`hooks[${i}].events 必须为非空数组`);
    }
    const events: UserPluginEventName[] = [];
    for (const ev of raw.events) {
      if (typeof ev !== "string" || !ALLOWED_EVENT_SET.has(ev)) {
        throw new UserPluginManifestError(`hooks[${i}].events 包含不支持的事件: ${String(ev)}`);
      }
      if (!events.includes(ev as UserPluginEventName)) {
        events.push(ev as UserPluginEventName);
      }
    }

    const timeoutMs = clampTimeoutMs(raw.timeoutMs);
    if (raw.mode === "webhook") {
      const url = asTrimmedString(raw.url, 1024);
      if (!url) {
        throw new UserPluginManifestError(`hooks[${i}].url 不能为空`);
      }
      const method = raw.method === undefined ? "POST" : raw.method;
      if (method !== "POST" && method !== "PUT") {
        throw new UserPluginManifestError(`hooks[${i}].method 仅支持 POST 或 PUT`);
      }
      const headers = parseStringRecord(raw.headers, `hooks[${i}].headers`);
      hooks.push({
        id,
        events,
        mode: "webhook",
        url,
        method,
        ...(headers ? { headers } : {}),
        timeoutMs,
      });
    } else if (raw.mode === "script") {
      const script = asTrimmedString(raw.script, 256);
      if (!script) {
        throw new UserPluginManifestError(`hooks[${i}].script 不能为空`);
      }
      const scriptPath = await resolveContainedPath(pluginRealRoot, script, `hooks[${i}].script`);
      const scriptStat = await fs.stat(scriptPath);
      if (!scriptStat.isFile()) {
        throw new UserPluginManifestError(`hooks[${i}].script 必须指向普通文件`);
      }
      hooks.push({
        id,
        events,
        mode: "script",
        script: path.relative(pluginRealRoot, scriptPath),
        scriptPath,
        timeoutMs,
      });
    } else {
      throw new UserPluginManifestError(`hooks[${i}].mode 仅支持 webhook 或 script`);
    }
  }
  return hooks;
}

function validateViewerHttpUrl(rawUrl: string, fieldLabel: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new UserPluginManifestError(`${fieldLabel} 不能为空且长度不超过 2048`);
  }
  if (/^(javascript|data|file|blob|vbscript):/i.test(trimmed)) {
    throw new UserPluginManifestError(`${fieldLabel} 禁止使用不安全协议`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UserPluginManifestError(`${fieldLabel} 不是合法 URL`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new UserPluginManifestError(`${fieldLabel} 仅支持 https:// 或 http://`);
  }
  return parsed;
}

function interpolatePublicViewerSettings(
  template: string,
  publicSettings: Record<string, string | boolean>,
): string {
  return template.replace(/\$\{settings\.([A-Za-z0-9_.-]{1,64})\}/g, (_match, key: string) => {
    const val = publicSettings[key];
    return typeof val === "string" ? val : typeof val === "boolean" ? String(val) : "";
  });
}

function isIntranetHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === "localhost" || lower === "127.0.0.1" || lower === "::1") return true;
  if (lower.endsWith(".local") || lower.endsWith(".internal") || lower.endsWith(".corp") || lower.endsWith(".lan")) {
    return true;
  }
  if (/^10\./.test(lower) || /^192\.168\./.test(lower)) return true;
  const match172 = lower.match(/^172\.(\d{1,3})\./);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

async function resolveFileViewers(
  pluginRealRoot: string,
  rawFileViewers: unknown,
): Promise<UserPluginFileViewerDef[]> {
  if (rawFileViewers === undefined) return [];
  if (!Array.isArray(rawFileViewers)) {
    throw new UserPluginManifestError("fileViewers 必须为数组");
  }
  if (rawFileViewers.length > USER_PLUGIN_MAX_FILE_VIEWERS) {
    throw new UserPluginManifestError(`单个插件 fileViewers 数量不能超过 ${USER_PLUGIN_MAX_FILE_VIEWERS}`);
  }

  const seenIds = new Set<string>();
  const viewers: UserPluginFileViewerDef[] = [];

  for (let i = 0; i < rawFileViewers.length; i += 1) {
    const raw = rawFileViewers[i];
    if (!isRecord(raw)) {
      throw new UserPluginManifestError(`fileViewers[${i}] 必须为对象`);
    }
    const id = asTrimmedString(raw.id, 48);
    if (!id || !HOOK_OR_MCP_NAME_RE.test(id)) {
      throw new UserPluginManifestError(`fileViewers[${i}].id 格式非法`);
    }
    if (seenIds.has(id)) {
      throw new UserPluginManifestError(`fileViewers 存在重复 id: ${id}`);
    }
    seenIds.add(id);

    const title = asTrimmedString(raw.title, 60);
    if (!title) {
      throw new UserPluginManifestError(`fileViewers[${i}].title 不能为空且不超过 60 字符`);
    }

    if (!Array.isArray(raw.extensions) || raw.extensions.length === 0 || raw.extensions.length > 16) {
      throw new UserPluginManifestError(`fileViewers[${i}].extensions 必须为 1~16 项非空数组`);
    }
    const extensions: string[] = [];
    for (const extRaw of raw.extensions) {
      const ext = asTrimmedString(extRaw, 32)?.toLowerCase();
      if (!ext || !FILE_VIEWER_EXTENSION_RE.test(ext)) {
        throw new UserPluginManifestError(`fileViewers[${i}].extensions 包含非法后缀: ${String(extRaw)}`);
      }
      if (!extensions.includes(ext)) {
        extensions.push(ext);
      }
    }

    const mode = raw.mode;
    if (mode !== "sandbox-html" && mode !== "embed-url" && mode !== "hybrid") {
      throw new UserPluginManifestError(`fileViewers[${i}].mode 仅支持 sandbox-html / embed-url / hybrid`);
    }

    let entry: string | undefined;
    let entryPath: string | undefined;
    if (mode === "sandbox-html" || mode === "hybrid") {
      const rawEntry = asTrimmedString(raw.entry, 256);
      if (!rawEntry) {
        throw new UserPluginManifestError(`fileViewers[${i}].entry 不能为空`);
      }
      const resolvedEntryPath = await resolveContainedPath(
        pluginRealRoot,
        rawEntry,
        `fileViewers[${i}].entry`,
      );
      const entryStat = await fs.stat(resolvedEntryPath);
      if (!entryStat.isFile()) {
        throw new UserPluginManifestError(`fileViewers[${i}].entry 必须指向普通文件`);
      }
      if (!/\.(html|htm)$/i.test(resolvedEntryPath)) {
        throw new UserPluginManifestError(`fileViewers[${i}].entry 仅支持 .html 或 .htm 文件`);
      }
      entry = path.relative(pluginRealRoot, resolvedEntryPath).replaceAll("\\", "/");
      entryPath = resolvedEntryPath;
    }

    let embedUrl: string | undefined;
    if (raw.embedUrl !== undefined) {
      const rawEmbed = asTrimmedString(raw.embedUrl, 2048);
      if (!rawEmbed) {
        throw new UserPluginManifestError(`fileViewers[${i}].embedUrl 不能为空字符串`);
      }
      if (!rawEmbed.includes("${settings.")) {
        validateViewerHttpUrl(rawEmbed, `fileViewers[${i}].embedUrl`);
      } else if (/^(javascript|data|file|blob|vbscript):/i.test(rawEmbed)) {
        throw new UserPluginManifestError(`fileViewers[${i}].embedUrl 禁止使用不安全协议`);
      }
      embedUrl = rawEmbed;
    }
    if (mode === "embed-url" && !embedUrl) {
      throw new UserPluginManifestError(`fileViewers[${i}] 为 embed-url 模式时必须提供 embedUrl`);
    }

    let hybridConfig: UserPluginFileViewerHybridConfig | undefined;
    if (mode === "hybrid") {
      if (!isRecord(raw.hybridConfig)) {
        throw new UserPluginManifestError(`fileViewers[${i}] 为 hybrid 模式时必须提供 hybridConfig`);
      }
      const modeSettingKey = asTrimmedString(raw.hybridConfig.modeSettingKey, 64);
      if (!modeSettingKey || !IDENTIFIER_KEY_RE.test(modeSettingKey)) {
        throw new UserPluginManifestError(`fileViewers[${i}].hybridConfig.modeSettingKey 非法`);
      }
      const selfHostedUrlSettingKey = raw.hybridConfig.selfHostedUrlSettingKey === undefined
        ? undefined
        : asTrimmedString(raw.hybridConfig.selfHostedUrlSettingKey, 64);
      if (raw.hybridConfig.selfHostedUrlSettingKey !== undefined && (!selfHostedUrlSettingKey || !IDENTIFIER_KEY_RE.test(selfHostedUrlSettingKey))) {
        throw new UserPluginManifestError(`fileViewers[${i}].hybridConfig.selfHostedUrlSettingKey 非法`);
      }
      let publicEmbedUrl: string | undefined;
      if (raw.hybridConfig.publicEmbedUrl !== undefined) {
        const rawPublic = asTrimmedString(raw.hybridConfig.publicEmbedUrl, 2048);
        if (!rawPublic) {
          throw new UserPluginManifestError(`fileViewers[${i}].hybridConfig.publicEmbedUrl 不能为空字符串`);
        }
        publicEmbedUrl = validateViewerHttpUrl(
          rawPublic,
          `fileViewers[${i}].hybridConfig.publicEmbedUrl`,
        ).toString();
      }
      hybridConfig = {
        modeSettingKey,
        ...(selfHostedUrlSettingKey ? { selfHostedUrlSettingKey } : {}),
        ...(publicEmbedUrl ? { publicEmbedUrl } : {}),
      };
    }

    const embedProtocol = raw.embedProtocol === undefined ? "rcodex-v1" : raw.embedProtocol;
    if (embedProtocol !== "rcodex-v1" && embedProtocol !== "drawio-embed-json") {
      throw new UserPluginManifestError(`fileViewers[${i}].embedProtocol 仅支持 rcodex-v1 或 drawio-embed-json`);
    }

    const contentFormat = raw.contentFormat === undefined ? "text" : raw.contentFormat;
    if (contentFormat !== "text" && contentFormat !== "base64") {
      throw new UserPluginManifestError(`fileViewers[${i}].contentFormat 仅支持 text 或 base64`);
    }

    let maxFileSizeBytes = USER_PLUGIN_DEFAULT_VIEWER_MAX_FILE_BYTES;
    if (raw.maxFileSizeBytes !== undefined) {
      if (typeof raw.maxFileSizeBytes !== "number" || !Number.isFinite(raw.maxFileSizeBytes)) {
        throw new UserPluginManifestError(`fileViewers[${i}].maxFileSizeBytes 必须为数字`);
      }
      maxFileSizeBytes = Math.max(
        1024,
        Math.min(USER_PLUGIN_HARD_VIEWER_MAX_FILE_BYTES, Math.round(raw.maxFileSizeBytes)),
      );
    }

    const exports: UserPluginFileViewerExportFormat[] = [];
    if (raw.exports !== undefined) {
      if (!Array.isArray(raw.exports)) {
        throw new UserPluginManifestError(`fileViewers[${i}].exports 必须为数组`);
      }
      for (const fmt of raw.exports) {
        if (fmt !== "png" && fmt !== "svg") {
          throw new UserPluginManifestError(`fileViewers[${i}].exports 仅支持 png 或 svg`);
        }
        if (!exports.includes(fmt)) exports.push(fmt);
      }
    }

    const rawCaps = isRecord(raw.capabilities) ? raw.capabilities : {};
    viewers.push({
      id,
      title,
      extensions,
      mode,
      ...(entry ? { entry } : {}),
      ...(entryPath ? { entryPath } : {}),
      ...(embedUrl ? { embedUrl } : {}),
      ...(hybridConfig ? { hybridConfig } : {}),
      embedProtocol,
      contentFormat,
      maxFileSizeBytes,
      exports,
      ...(raw.editable === true ? { editable: true } : {}),
      capabilities: {
        paperThemes: rawCaps.paperThemes === true,
        multiPage: rawCaps.multiPage === true,
      },
    });
  }

  return viewers;
}

/**
 * 结合公开非敏感配置解析 fileViewer 当前生效模式、外发 origin 与协议，绝不透传绝对路径与密钥。
 */
export function resolveEffectiveFileViewer(
  viewer: UserPluginFileViewerDef,
  publicSettings: Record<string, string | boolean> = {},
): UserPluginFileViewerView {
  const base = {
    id: viewer.id,
    title: viewer.title,
    extensions: viewer.extensions,
    contentFormat: viewer.contentFormat,
    maxFileSizeBytes: viewer.maxFileSizeBytes,
    exports: viewer.exports,
    ...(viewer.editable ? { editable: true } : {}),
    capabilities: viewer.capabilities,
  };

  if (viewer.mode === "sandbox-html") {
    return {
      ...base,
      effectiveMode: "offline",
      embedProtocol: viewer.embedProtocol,
    };
  }

  if (viewer.mode === "embed-url") {
    const interpolated = interpolatePublicViewerSettings(viewer.embedUrl ?? "", publicSettings).trim();
    try {
      const parsed = validateViewerHttpUrl(interpolated, `${viewer.id}.embedUrl`);
      return {
        ...base,
        effectiveMode: isIntranetHostname(parsed.hostname) ? "self-hosted" : "public",
        effectiveOrigin: parsed.origin,
        embedUrl: parsed.toString(),
        embedProtocol: viewer.embedProtocol,
      };
    } catch (error) {
      return {
        ...base,
        effectiveMode: "public",
        embedProtocol: viewer.embedProtocol,
        configError: error instanceof Error ? error.message : "外部预览地址无效",
      };
    }
  }

  // hybrid 模式：默认离线，支持切换至 self-hosted 或 public
  const cfg = viewer.hybridConfig!;
  const rawMode = publicSettings[cfg.modeSettingKey];
  const selectedMode = rawMode === "self-hosted" || rawMode === "public" ? rawMode : "offline";

  if (selectedMode === "offline") {
    return {
      ...base,
      effectiveMode: "offline",
      embedProtocol: "rcodex-v1",
    };
  }

  if (selectedMode === "self-hosted") {
    const rawSelfUrl = cfg.selfHostedUrlSettingKey
      ? publicSettings[cfg.selfHostedUrlSettingKey]
      : undefined;
    const urlStr = typeof rawSelfUrl === "string" ? rawSelfUrl.trim() : "";
    if (!urlStr) {
      return {
        ...base,
        effectiveMode: "self-hosted",
        embedProtocol: viewer.embedProtocol === "rcodex-v1" ? "drawio-embed-json" : viewer.embedProtocol,
        configError: "请先配置内网自建引擎地址，或切回离线内置引擎",
      };
    }
    try {
      const parsed = validateViewerHttpUrl(urlStr, `${viewer.id}.selfHostedUrl`);
      return {
        ...base,
        effectiveMode: "self-hosted",
        effectiveOrigin: parsed.origin,
        embedUrl: parsed.toString(),
        embedProtocol: viewer.embedProtocol === "rcodex-v1" ? "drawio-embed-json" : viewer.embedProtocol,
      };
    } catch (error) {
      return {
        ...base,
        effectiveMode: "self-hosted",
        embedProtocol: viewer.embedProtocol === "rcodex-v1" ? "drawio-embed-json" : viewer.embedProtocol,
        configError: error instanceof Error ? error.message : "内网自建地址格式非法",
      };
    }
  }

  const publicUrlRaw = cfg.publicEmbedUrl || viewer.embedUrl || "";
  try {
    const parsed = validateViewerHttpUrl(publicUrlRaw, `${viewer.id}.publicEmbedUrl`);
    return {
      ...base,
      effectiveMode: "public",
      effectiveOrigin: parsed.origin,
      embedUrl: parsed.toString(),
      embedProtocol: viewer.embedProtocol === "rcodex-v1" ? "drawio-embed-json" : viewer.embedProtocol,
    };
  } catch (error) {
    return {
      ...base,
      effectiveMode: "public",
      embedProtocol: viewer.embedProtocol === "rcodex-v1" ? "drawio-embed-json" : viewer.embedProtocol,
      configError: error instanceof Error ? error.message : "公网引擎地址无效",
    };
  }
}

export function extractExternalViewerOrigins(
  manifest: UserPluginManifest,
  publicSettings: Record<string, string | boolean> = {},
): string[] {
  const origins = new Set<string>();
  for (const viewer of manifest.fileViewers) {
    const resolved = resolveEffectiveFileViewer(viewer, publicSettings);
    if (resolved.effectiveMode !== "offline" && resolved.effectiveOrigin) {
      origins.add(resolved.effectiveOrigin);
    }
  }
  return Array.from(origins).sort();
}

/**
 * 基于 capabilities、外发域名白名单、Hook、MCP 与 fileViewers/panels 计算权限指纹。
 * V1 纯 Skill 插件（无 Hook、MCP、fileViewers 与 V2 扩展能力）返回 null，无需弹权限确认框。
 */
export function computePermissionFingerprint(
  manifest: UserPluginManifest,
  publicSettings: Record<string, string | boolean> = {},
): string | null {
  const mcpNames = Object.keys(manifest.mcpServers).sort();
  if (
    manifest.hooks.length === 0
    && mcpNames.length === 0
    && manifest.fileViewers.length === 0
    && manifest.capabilities.length === 0
    && manifest.networkEgressAllowlist.length === 0
    && manifest.panels.length === 0
  ) {
    return null;
  }
  const normalizedHooks = manifest.hooks
    .map((hook) => (
      hook.mode === "webhook"
        ? {
            id: hook.id,
            mode: hook.mode,
            events: [...hook.events].sort(),
            method: hook.method,
            url: hook.url,
          }
        : {
            id: hook.id,
            mode: hook.mode,
            events: [...hook.events].sort(),
            script: hook.script,
          }
    ))
    .sort((a, b) => a.id.localeCompare(b.id));

  const normalizedMcp = mcpNames.map((name) => {
    const def = manifest.mcpServers[name]!;
    return def.transport === "stdio"
      ? {
          name,
          transport: def.transport,
          command: def.command,
          args: def.args,
          cwd: def.cwd ?? null,
        }
      : {
          name,
          transport: def.transport,
          url: def.url,
        };
  });

  const normalizedViewers = manifest.fileViewers
    .map((viewer) => {
      const resolved = resolveEffectiveFileViewer(viewer, publicSettings);
      return {
        id: viewer.id,
        mode: viewer.mode,
        editable: viewer.editable === true,
        extensions: [...viewer.extensions].sort(),
        entry: viewer.entry ?? null,
        effectiveMode: resolved.effectiveMode,
        effectiveOrigin: resolved.effectiveOrigin ?? null,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));

  return createHash("sha256")
    .update(
      JSON.stringify({
        capabilities: [...manifest.capabilities].sort(),
        networkEgressAllowlist: [...manifest.networkEgressAllowlist].sort(),
        hooks: normalizedHooks,
        mcpServers: normalizedMcp,
        fileViewers: normalizedViewers,
      }),
    )
    .digest("hex");
}

function parseV2Capabilities(raw: unknown): PluginCapabilityId[] {
  if (!Array.isArray(raw) || raw.length > 32) {
    throw new UserPluginManifestError("V2 插件 capabilities 必须为数组");
  }
  const caps: PluginCapabilityId[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !PLUGIN_CAPABILITY_SET.has(item)) {
      throw new UserPluginManifestError(`capabilities 包含未知权限: ${String(item)}`);
    }
    if (!caps.includes(item as PluginCapabilityId)) {
      caps.push(item as PluginCapabilityId);
    }
  }
  return caps.sort();
}

function parseNetworkEgressAllowlist(raw: unknown, requireNonEmpty: boolean): string[] {
  if (raw === undefined) {
    if (requireNonEmpty) {
      throw new UserPluginManifestError("声明 network:egress 权限时必须提供非空 networkEgressAllowlist");
    }
    return [];
  }
  if (!Array.isArray(raw) || raw.length > 32) {
    throw new UserPluginManifestError("networkEgressAllowlist 必须为数组（上限 32）");
  }
  const origins: string[] = [];
  for (const entry of raw) {
    const str = asTrimmedString(entry, 512);
    if (!str) {
      throw new UserPluginManifestError("networkEgressAllowlist 包含空项");
    }
    const parsed = validateViewerHttpUrl(str, "networkEgressAllowlist");
    if (!origins.includes(parsed.origin)) {
      origins.push(parsed.origin);
    }
  }
  if (requireNonEmpty && origins.length === 0) {
    throw new UserPluginManifestError("声明 network:egress 权限时必须提供非空 networkEgressAllowlist");
  }
  return origins.sort();
}

function parseRecommendedSkills(raw: unknown): UserPluginRecommendedSkillDef[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 24) {
    throw new UserPluginManifestError("recommendedSkills 必须为数组（上限 24）");
  }
  return raw.map((item, idx) => {
    if (!isRecord(item)) {
      throw new UserPluginManifestError(`recommendedSkills[${idx}] 必须为对象`);
    }
    const id = asTrimmedString(item.id, 64);
    const name = asTrimmedString(item.name, 80);
    if (!id || !SKILL_NAME_RE.test(id)) {
      throw new UserPluginManifestError(`recommendedSkills[${idx}].id 格式非法`);
    }
    if (!name) {
      throw new UserPluginManifestError(`recommendedSkills[${idx}].name 不能为空`);
    }
    let repoUrl: string | undefined;
    if (item.repoUrl !== undefined) {
      const urlStr = asTrimmedString(item.repoUrl, 512);
      if (!urlStr || !/^(https:\/\/|ssh:\/\/|git@)/i.test(urlStr)) {
        throw new UserPluginManifestError(`recommendedSkills[${idx}].repoUrl 协议非法`);
      }
      repoUrl = urlStr;
    }
    const reason = item.reason !== undefined ? asTrimmedString(item.reason, 200) : undefined;
    return {
      id,
      name,
      ...(repoUrl ? { repoUrl } : {}),
      ...(reason ? { reason } : {}),
    };
  });
}

function detectSafeLogoMime(ext: string, buf: Buffer): string | null {
  if (ext === ".png") {
    const isPng = buf.length >= 8
      && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
      && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
    return isPng ? "image/png" : null;
  }
  if (ext === ".webp") {
    const isWebp = buf.length >= 12
      && buf.subarray(0, 4).toString("ascii") === "RIFF"
      && buf.subarray(8, 12).toString("ascii") === "WEBP";
    return isWebp ? "image/webp" : null;
  }
  if (ext === ".svg") {
    const text = buf.toString("utf8");
    if (!/<svg[\s>]/i.test(text)) return null;
    return "image/svg+xml";
  }
  return null;
}

/**
 * 校验并转码插件本地 Logo（路径 containment + <= 64KB + SVG/PNG/WEBP 白名单 MIME）。
 * 非法、越界或超限仅记录告警并安全降级忽略，绝不拖垮整个插件清单加载。
 */
async function resolveSafePluginLogo(
  pluginRealRoot: string,
  rawLogo: unknown,
  fieldLabel: string,
): Promise<{ logo?: string; logoDataUri?: string }> {
  if (rawLogo === undefined) return {};
  const rel = typeof rawLogo === "string" ? rawLogo.trim() : "";
  if (!rel || rel.length > 256 || /^(https?:|data:|blob:|javascript:|\/\/)/i.test(rel)) {
    console.warn(`[user-plugins] 忽略非法插件 Logo (${fieldLabel}): 不允许外链或空路径`);
    return {};
  }
  const ext = path.extname(rel).toLowerCase();
  if (ext !== ".svg" && ext !== ".png" && ext !== ".webp") {
    console.warn(`[user-plugins] 忽略非法插件 Logo (${fieldLabel}): 仅支持 .svg / .png / .webp`);
    return {};
  }
  try {
    const resolvedPath = await resolveContainedPath(pluginRealRoot, rel, fieldLabel);
    const st = await fs.stat(resolvedPath);
    if (!st.isFile() || st.size === 0 || st.size > PLUGIN_LOGO_MAX_BYTES) {
      console.warn(`[user-plugins] 忽略插件 Logo (${fieldLabel}): 文件大小无效或超过 64KB`);
      return {};
    }
    const buf = await fs.readFile(resolvedPath);
    const mime = detectSafeLogoMime(ext, buf);
    if (!mime) {
      console.warn(`[user-plugins] 忽略插件 Logo (${fieldLabel}): 文件魔数或内容与 ${ext} 不匹配`);
      return {};
    }
    return {
      logo: path.relative(pluginRealRoot, resolvedPath).replaceAll("\\", "/"),
      logoDataUri: `data:${mime};base64,${buf.toString("base64")}`,
    };
  } catch (error) {
    console.warn(
      `[user-plugins] 忽略越界或不可读插件 Logo (${fieldLabel}):`,
      error instanceof Error ? error.message : String(error),
    );
    return {};
  }
}

async function resolvePanels(
  pluginRealRoot: string,
  rawPanels: unknown,
): Promise<UserPluginPanelDef[]> {
  if (rawPanels === undefined) return [];
  if (!Array.isArray(rawPanels) || rawPanels.length > 16) {
    throw new UserPluginManifestError("contributes.panels 必须为数组（上限 16）");
  }
  const seen = new Set<string>();
  const panels: UserPluginPanelDef[] = [];
  for (let i = 0; i < rawPanels.length; i += 1) {
    const raw = rawPanels[i];
    if (!isRecord(raw)) throw new UserPluginManifestError(`contributes.panels[${i}] 必须为对象`);
    const id = asTrimmedString(raw.id, 48);
    if (!id || !HOOK_OR_MCP_NAME_RE.test(id)) {
      throw new UserPluginManifestError(`contributes.panels[${i}].id 格式非法`);
    }
    if (seen.has(id)) throw new UserPluginManifestError(`contributes.panels 存在重复 id: ${id}`);
    seen.add(id);

    const title = asTrimmedString(raw.title, 48);
    if (!title) throw new UserPluginManifestError(`contributes.panels[${i}].title 不能为空且不超过 48 字符`);

    const rawLocation = raw.location;
    if (
      rawLocation !== undefined
      && rawLocation !== "workspace-drawer"
      && rawLocation !== "modal"
      && rawLocation !== "page"
    ) {
      throw new UserPluginManifestError(`contributes.panels[${i}].location 非法`);
    }

    let placement: PluginPlacementId;
    if (raw.placement !== undefined) {
      if (typeof raw.placement !== "string" || !PLUGIN_PLACEMENT_SET.has(raw.placement)) {
        throw new UserPluginManifestError(`contributes.panels[${i}].placement 非法`);
      }
      placement = raw.placement as PluginPlacementId;
    } else if (rawLocation === "page") {
      placement = "sidebar.nav";
    } else if (rawLocation !== undefined) {
      placement = "workspace.header";
    } else {
      throw new UserPluginManifestError(`contributes.panels[${i}] 缺少 location 或 placement`);
    }

    let openMode: PluginOpenMode;
    if (raw.openMode !== undefined) {
      if (typeof raw.openMode !== "string" || !PLUGIN_OPEN_MODE_SET.has(raw.openMode)) {
        throw new UserPluginManifestError(`contributes.panels[${i}].openMode 非法`);
      }
      openMode = raw.openMode as PluginOpenMode;
    } else if (rawLocation === "modal") {
      openMode = "modal";
    } else if (rawLocation === "page") {
      openMode = "page";
    } else {
      openMode = "drawer";
    }

    const location: "workspace-drawer" | "modal" | "page" =
      rawLocation
      ?? (openMode === "modal"
        ? "modal"
        : openMode === "page"
          ? "page"
          : "workspace-drawer");

    let allowedPlacements: PluginPlacementId[] | undefined;
    if (raw.allowedPlacements !== undefined) {
      if (!Array.isArray(raw.allowedPlacements)) {
        throw new UserPluginManifestError(`contributes.panels[${i}].allowedPlacements 必须为数组`);
      }
      const nextAllowed: PluginPlacementId[] = [];
      for (const item of raw.allowedPlacements) {
        if (typeof item === "string" && PLUGIN_PLACEMENT_SET.has(item)) {
          if (!nextAllowed.includes(item as PluginPlacementId)) {
            nextAllowed.push(item as PluginPlacementId);
          }
        }
      }
      if (nextAllowed.length > 0) {
        allowedPlacements = nextAllowed;
      }
    }

    let displayMode: PluginDisplayMode | undefined;
    if (raw.displayMode !== undefined) {
      if (typeof raw.displayMode !== "string" || !PLUGIN_DISPLAY_MODE_SET.has(raw.displayMode)) {
        throw new UserPluginManifestError(`contributes.panels[${i}].displayMode 仅支持 icon-only 或 icon-label`);
      }
      displayMode = raw.displayMode as PluginDisplayMode;
    }

    const rawEntry = asTrimmedString(raw.entry, 256);
    if (!rawEntry) throw new UserPluginManifestError(`contributes.panels[${i}].entry 不能为空`);
    const resolvedEntryPath = await resolveContainedPath(pluginRealRoot, rawEntry, `contributes.panels[${i}].entry`);
    const entryStat = await fs.stat(resolvedEntryPath);
    if (!entryStat.isFile() || !/\.(html|htm)$/i.test(resolvedEntryPath)) {
      throw new UserPluginManifestError(`contributes.panels[${i}].entry 必须为 .html/.htm 文件`);
    }
    const icon = raw.icon === undefined ? undefined : asTrimmedString(raw.icon, 40);
    if (raw.icon !== undefined && (!icon || !ICON_NAME_RE.test(icon))) {
      throw new UserPluginManifestError(`contributes.panels[${i}].icon 仅允许小写字母与连字符图标名`);
    }
    const logoResolved = await resolveSafePluginLogo(
      pluginRealRoot,
      raw.logo,
      `contributes.panels[${i}].logo`,
    );

    let defaultWidth: number | undefined;
    if (raw.defaultWidth !== undefined) {
      if (typeof raw.defaultWidth !== "number" || !Number.isFinite(raw.defaultWidth)) {
        throw new UserPluginManifestError(`contributes.panels[${i}].defaultWidth 必须为数字`);
      }
      defaultWidth = Math.max(320, Math.min(960, Math.round(raw.defaultWidth)));
    }
    panels.push({
      id,
      title,
      ...(icon ? { icon } : {}),
      ...(logoResolved.logo ? { logo: logoResolved.logo, logoDataUri: logoResolved.logoDataUri } : {}),
      location,
      placement,
      ...(allowedPlacements ? { allowedPlacements } : {}),
      openMode,
      ...(displayMode ? { displayMode } : {}),
      entry: path.relative(pluginRealRoot, resolvedEntryPath).replaceAll("\\", "/"),
      entryPath: resolvedEntryPath,
      ...(defaultWidth !== undefined ? { defaultWidth } : {}),
    });
  }
  return panels;
}

const WIDGET_ANCHOR_SET = new Set<string>(["bottom-right", "bottom-left", "top-right", "top-left"]);
const WIDGET_SIZE_SET = new Set<string>(["sm", "md", "lg"]);
const WIDGET_STATE_ID_RE = /^[a-z][a-z0-9_-]{0,47}$/;
const WIDGET_ASSET_EXTENSIONS = new Set([".webp", ".png", ".gif", ".svg"]);

function parseWidgetRatio(raw: unknown, fieldLabel: string, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0 || raw > 1) {
    throw new UserPluginManifestError(`${fieldLabel} 必须为 (0, 1] 范围内的数字`);
  }
  return Math.round(raw * 10_000) / 10_000;
}

async function resolveWidgets(
  pluginRealRoot: string,
  rawWidgets: unknown,
): Promise<UserPluginWidgetDef[]> {
  if (rawWidgets === undefined) return [];
  if (!Array.isArray(rawWidgets) || rawWidgets.length > USER_PLUGIN_MAX_WIDGETS) {
    throw new UserPluginManifestError(
      `contributes.widgets 必须为数组（上限 ${USER_PLUGIN_MAX_WIDGETS}）`,
    );
  }

  const seenWidgetIds = new Set<string>();
  const widgets: UserPluginWidgetDef[] = [];
  for (let widgetIndex = 0; widgetIndex < rawWidgets.length; widgetIndex += 1) {
    const raw = rawWidgets[widgetIndex];
    const fieldLabel = `contributes.widgets[${widgetIndex}]`;
    if (!isRecord(raw)) throw new UserPluginManifestError(`${fieldLabel} 必须为对象`);

    const id = asTrimmedString(raw.id, 64);
    if (!id || !IDENTIFIER_KEY_RE.test(id)) {
      throw new UserPluginManifestError(`${fieldLabel}.id 格式非法`);
    }
    if (seenWidgetIds.has(id)) {
      throw new UserPluginManifestError(`contributes.widgets 存在重复 id: ${id}`);
    }
    seenWidgetIds.add(id);

    const title = asTrimmedString(raw.title, 48);
    if (!title) throw new UserPluginManifestError(`${fieldLabel}.title 不能为空且不超过 48 字符`);
    if (raw.kind !== "pet") {
      throw new UserPluginManifestError(`${fieldLabel}.kind 当前仅支持 pet`);
    }

    let defaultAnchor: UserPluginWidgetAnchor | undefined;
    if (raw.defaultAnchor !== undefined) {
      if (typeof raw.defaultAnchor !== "string" || !WIDGET_ANCHOR_SET.has(raw.defaultAnchor)) {
        throw new UserPluginManifestError(`${fieldLabel}.defaultAnchor 非法`);
      }
      defaultAnchor = raw.defaultAnchor as UserPluginWidgetAnchor;
    }

    let defaultSize: UserPluginWidgetSize | undefined;
    if (raw.defaultSize !== undefined) {
      if (typeof raw.defaultSize !== "string" || !WIDGET_SIZE_SET.has(raw.defaultSize)) {
        throw new UserPluginManifestError(`${fieldLabel}.defaultSize 非法`);
      }
      defaultSize = raw.defaultSize as UserPluginWidgetSize;
    }

    let hitbox: UserPluginWidgetHitbox | undefined;
    if (raw.hitbox !== undefined) {
      if (!isRecord(raw.hitbox)) {
        throw new UserPluginManifestError(`${fieldLabel}.hitbox 必须为对象`);
      }
      hitbox = {
        widthRatio: parseWidgetRatio(raw.hitbox.widthRatio, `${fieldLabel}.hitbox.widthRatio`, 0.52),
        heightRatio: parseWidgetRatio(raw.hitbox.heightRatio, `${fieldLabel}.hitbox.heightRatio`, 0.86),
      };
    } else {
      hitbox = { widthRatio: 0.52, heightRatio: 0.86 };
    }

    if (!isRecord(raw.states)) {
      throw new UserPluginManifestError(`${fieldLabel}.states 必须为对象`);
    }
    const stateEntries = Object.entries(raw.states);
    if (stateEntries.length === 0 || stateEntries.length > USER_PLUGIN_MAX_WIDGET_STATES) {
      throw new UserPluginManifestError(
        `${fieldLabel}.states 数量必须为 1..${USER_PLUGIN_MAX_WIDGET_STATES}`,
      );
    }

    const states: Record<string, UserPluginWidgetPetStateDef> = {};
    for (const [stateId, rawState] of stateEntries) {
      const stateLabel = `${fieldLabel}.states.${stateId}`;
      if (!WIDGET_STATE_ID_RE.test(stateId)) {
        throw new UserPluginManifestError(`${stateLabel} 状态名格式非法`);
      }
      if (!isRecord(rawState)) {
        throw new UserPluginManifestError(`${stateLabel} 必须为对象`);
      }

      const rawAsset = asTrimmedString(rawState.asset, 512);
      if (!rawAsset) throw new UserPluginManifestError(`${stateLabel}.asset 不能为空`);
      const assetRealPath = await resolveContainedPath(pluginRealRoot, rawAsset, `${stateLabel}.asset`);
      const assetStat = await fs.stat(assetRealPath);
      const extension = path.extname(assetRealPath).toLowerCase();
      if (!assetStat.isFile() || !WIDGET_ASSET_EXTENSIONS.has(extension)) {
        throw new UserPluginManifestError(`${stateLabel}.asset 仅支持 webp/png/gif/svg 常规文件`);
      }
      if (assetStat.size <= 0 || assetStat.size > USER_PLUGIN_WIDGET_ASSET_MAX_BYTES) {
        throw new UserPluginManifestError(
          `${stateLabel}.asset 必须为 1 字节至 2 MB 的常规文件`,
        );
      }

      let bubbles: string[] | undefined;
      if (rawState.bubbles !== undefined) {
        if (!Array.isArray(rawState.bubbles) || rawState.bubbles.length > USER_PLUGIN_MAX_WIDGET_BUBBLES) {
          throw new UserPluginManifestError(
            `${stateLabel}.bubbles 必须为数组（上限 ${USER_PLUGIN_MAX_WIDGET_BUBBLES}）`,
          );
        }
        bubbles = [];
        for (const rawBubble of rawState.bubbles) {
          const bubble = asTrimmedString(rawBubble, 16);
          if (!bubble) throw new UserPluginManifestError(`${stateLabel}.bubbles 含空文案或超过 16 字符`);
          if (!bubbles.includes(bubble)) bubbles.push(bubble);
        }
        if (bubbles.length === 0) bubbles = undefined;
      }

      let minDwellMs: number | undefined;
      if (rawState.minDwellMs !== undefined) {
        if (
          typeof rawState.minDwellMs !== "number"
          || !Number.isFinite(rawState.minDwellMs)
          || rawState.minDwellMs < 0
          || rawState.minDwellMs > 15_000
        ) {
          throw new UserPluginManifestError(`${stateLabel}.minDwellMs 必须为 0..15000 的数字`);
        }
        minDwellMs = Math.round(rawState.minDwellMs);
      }

      states[stateId] = {
        asset: path.relative(pluginRealRoot, assetRealPath).replaceAll("\\", "/"),
        ...(bubbles ? { bubbles } : {}),
        ...(minDwellMs !== undefined ? { minDwellMs } : {}),
      };
    }

    const defaultState = asTrimmedString(raw.defaultState, 48);
    if (!defaultState || !states[defaultState]) {
      throw new UserPluginManifestError(`${fieldLabel}.defaultState 必须存在于 states 中`);
    }

    widgets.push({
      id,
      title,
      kind: "pet",
      ...(defaultAnchor ? { defaultAnchor } : {}),
      ...(defaultSize ? { defaultSize } : {}),
      hitbox,
      defaultState,
      states,
    });
  }
  return widgets;
}

function parseCommands(rawCommands: unknown): UserPluginCommandDef[] {
  if (rawCommands === undefined) return [];
  if (!Array.isArray(rawCommands) || rawCommands.length > 32) {
    throw new UserPluginManifestError("contributes.commands 必须为数组（上限 32）");
  }
  const seen = new Set<string>();
  return rawCommands.map((raw, i) => {
    if (!isRecord(raw)) throw new UserPluginManifestError(`contributes.commands[${i}] 必须为对象`);
    const id = asTrimmedString(raw.id, 64);
    if (!id || !COMMAND_ID_RE.test(id)) throw new UserPluginManifestError(`contributes.commands[${i}].id 非法`);
    if (seen.has(id)) throw new UserPluginManifestError(`contributes.commands 存在重复 id: ${id}`);
    seen.add(id);
    const title = asTrimmedString(raw.title, 64);
    if (!title) throw new UserPluginManifestError(`contributes.commands[${i}].title 不能为空`);
    const handler = asTrimmedString(raw.handler, 80);
    if (!handler || (!handler.startsWith("panel:") && !handler.startsWith("hook:"))) {
      throw new UserPluginManifestError(`contributes.commands[${i}].handler 必须为 panel:<id> 或 hook:<id>`);
    }
    const when = raw.when;
    if (when !== undefined && when !== "always" && when !== "workspace-open" && when !== "session-active" && when !== "botgroup-active") {
      throw new UserPluginManifestError(`contributes.commands[${i}].when 值非法`);
    }
    const shortcut = raw.shortcut === undefined ? undefined : asTrimmedString(raw.shortcut, 32);
    return {
      id,
      title,
      ...(shortcut ? { shortcut } : {}),
      ...(when ? { when } : {}),
      handler: handler as `panel:${string}` | `hook:${string}`,
    };
  });
}

async function resolveMessageActions(
  pluginRealRoot: string,
  rawActions: unknown,
): Promise<UserPluginMessageActionDef[]> {
  if (rawActions === undefined) return [];
  if (!Array.isArray(rawActions) || rawActions.length > 16) {
    throw new UserPluginManifestError("contributes.messageActions 必须为数组（上限 16）");
  }
  const seen = new Set<string>();
  const out: UserPluginMessageActionDef[] = [];
  for (let i = 0; i < rawActions.length; i += 1) {
    const raw = rawActions[i];
    if (!isRecord(raw)) throw new UserPluginManifestError(`contributes.messageActions[${i}] 必须为对象`);
    const id = asTrimmedString(raw.id, 48);
    if (!id || !HOOK_OR_MCP_NAME_RE.test(id)) throw new UserPluginManifestError(`contributes.messageActions[${i}].id 非法`);
    if (seen.has(id)) throw new UserPluginManifestError(`contributes.messageActions 存在重复 id: ${id}`);
    seen.add(id);
    const title = asTrimmedString(raw.title, 48);
    if (!title) throw new UserPluginManifestError(`contributes.messageActions[${i}].title 不能为空`);
    const icon = raw.icon === undefined ? undefined : asTrimmedString(raw.icon, 40);
    if (raw.icon !== undefined && (!icon || !ICON_NAME_RE.test(icon))) {
      throw new UserPluginManifestError(`contributes.messageActions[${i}].icon 格式非法`);
    }
    let placement: PluginPlacementId = "message.actions";
    if (raw.placement !== undefined) {
      if (typeof raw.placement !== "string" || !PLUGIN_PLACEMENT_SET.has(raw.placement)) {
        throw new UserPluginManifestError(`contributes.messageActions[${i}].placement 非法`);
      }
      placement = raw.placement as PluginPlacementId;
    }
    let displayMode: PluginDisplayMode | undefined;
    if (raw.displayMode !== undefined) {
      if (typeof raw.displayMode !== "string" || !PLUGIN_DISPLAY_MODE_SET.has(raw.displayMode)) {
        throw new UserPluginManifestError(`contributes.messageActions[${i}].displayMode 仅支持 icon-only 或 icon-label`);
      }
      displayMode = raw.displayMode as PluginDisplayMode;
    }
    if (!Array.isArray(raw.appliesTo) || raw.appliesTo.length === 0) {
      throw new UserPluginManifestError(`contributes.messageActions[${i}].appliesTo 必须为非空数组`);
    }
    const appliesTo: ("assistant" | "user" | "artifact")[] = [];
    for (const item of raw.appliesTo) {
      if (item !== "assistant" && item !== "user" && item !== "artifact") {
        throw new UserPluginManifestError(`contributes.messageActions[${i}].appliesTo 含非法类型`);
      }
      if (!appliesTo.includes(item)) appliesTo.push(item);
    }
    const handler = asTrimmedString(raw.handler, 80);
    if (!handler || !handler.startsWith("panel:")) {
      throw new UserPluginManifestError(`contributes.messageActions[${i}].handler 必须为 panel:<id>`);
    }
    const logoResolved = await resolveSafePluginLogo(
      pluginRealRoot,
      raw.logo,
      `contributes.messageActions[${i}].logo`,
    );
    out.push({
      id,
      title,
      ...(icon ? { icon } : {}),
      ...(logoResolved.logo ? { logo: logoResolved.logo, logoDataUri: logoResolved.logoDataUri } : {}),
      placement,
      ...(displayMode ? { displayMode } : {}),
      appliesTo,
      handler: handler as `panel:${string}`,
    });
  }
  return out;
}

function isChannelPluginManifestRecord(parsed: unknown): boolean {
  if (!isRecord(parsed)) return false;
  return (
    parsed.schemaVersion === undefined
    && typeof parsed.apiVersion === "number"
    && Number.isFinite(parsed.apiVersion)
    && typeof parsed.entry === "string"
    && parsed.entry.trim().length > 0
    && Array.isArray(parsed.capabilities)
  );
}

async function readContainedJsonObject(
  pluginRealRoot: string,
  relativePath: string,
): Promise<Record<string, unknown> | null> {
  try {
    const fileReal = await resolveContainedPath(pluginRealRoot, relativePath, relativePath);
    const stat = await fs.stat(fileReal);
    if (!stat.isFile() || stat.size > 256 * 1024) {
      return null;
    }
    const raw = await fs.readFile(fileReal, "utf8");
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 判断目录是否属于通道插件（如 feishu / @rcodex-lab/channel-feishu），避免被用户插件体系误扫描或物化。
 */
export async function isChannelPluginDirectory(
  pluginDir: string,
  expectedDirName?: string,
): Promise<boolean> {
  let pluginRealRoot: string;
  try {
    pluginRealRoot = await fs.realpath(pluginDir);
    const stat = await fs.stat(pluginRealRoot);
    if (!stat.isDirectory()) return false;
  } catch {
    return false;
  }

  const rootManifest = await readContainedJsonObject(pluginRealRoot, USER_PLUGIN_MANIFEST_FILENAME);
  if (rootManifest) {
    if (rootManifest.schemaVersion === 1 || rootManifest.schemaVersion === 2) {
      return false;
    }
    if (isChannelPluginManifestRecord(rootManifest)) {
      return true;
    }
  }

  const dirName = expectedDirName ?? path.basename(pluginDir);
  if (!Object.prototype.hasOwnProperty.call(OFFICIAL_CHANNEL_PLUGINS, dirName)) {
    return false;
  }
  const official = OFFICIAL_CHANNEL_PLUGINS[dirName as OfficialChannelPluginId];
  const pkgSegments = official.packageName.split("/");

  // 官方通道插件通过 npm 安装时位于 node_modules/@rcodex-lab/channel-<id>/ 下
  const nestedManifest = await readContainedJsonObject(
    pluginRealRoot,
    path.join("node_modules", ...pkgSegments, USER_PLUGIN_MANIFEST_FILENAME),
  );
  if (nestedManifest && (isChannelPluginManifestRecord(nestedManifest) || nestedManifest.id === official.id)) {
    return true;
  }

  const nestedPkg = await readContainedJsonObject(
    pluginRealRoot,
    path.join("node_modules", ...pkgSegments, "package.json"),
  );
  if (nestedPkg && (nestedPkg.name === undefined || nestedPkg.name === official.packageName)) {
    return true;
  }

  const rootPkg = await readContainedJsonObject(pluginRealRoot, "package.json");
  if (rootPkg) {
    if (
      rootPkg.name === official.packageName
      || rootPkg.name === `rcodex-${dirName}-plugin-runtime`
    ) {
      return true;
    }
    if (isRecord(rootPkg.dependencies) && typeof rootPkg.dependencies[official.packageName] === "string") {
      return true;
    }
  }

  return false;
}

/**
 * 读取并校验单个插件目录的 `rcodex-plugin.json`（兼容 schemaVersion 1 与 2）。
 * 校验目录名与 `manifest.id` 一致性，并防止路径穿越与符号链接逃逸。
 */
export async function loadPluginManifestFromDir(
  pluginDir: string,
  expectedDirName?: string,
  options: { gatewayVersion?: string } = {},
): Promise<ManifestLoadResult> {
  const dirName = expectedDirName ?? path.basename(pluginDir);
  if (!USER_PLUGIN_ID_RE.test(dirName)) {
    return {
      ok: false,
      id: dirName,
      pluginDir,
      error: `插件目录名 "${dirName}" 不符合命名规范`,
    };
  }

  let pluginRealRoot: string;
  try {
    pluginRealRoot = await fs.realpath(pluginDir);
    const stat = await fs.stat(pluginRealRoot);
    if (!stat.isDirectory()) {
      return { ok: false, id: dirName, pluginDir, error: "插件路径不是目录" };
    }
  } catch {
    return { ok: false, id: dirName, pluginDir, error: "插件目录不可读或不存在" };
  }

  let rawText: string;
  try {
    const manifestReal = await resolveContainedPath(
      pluginRealRoot,
      USER_PLUGIN_MANIFEST_FILENAME,
      USER_PLUGIN_MANIFEST_FILENAME,
    );
    const stat = await fs.stat(manifestReal);
    if (!stat.isFile()) {
      return { ok: false, id: dirName, pluginDir: pluginRealRoot, error: `${USER_PLUGIN_MANIFEST_FILENAME} 不是文件` };
    }
    if (stat.size > 256 * 1024) {
      return { ok: false, id: dirName, pluginDir: pluginRealRoot, error: `${USER_PLUGIN_MANIFEST_FILENAME} 超过 256KB 上限` };
    }
    rawText = await fs.readFile(manifestReal, "utf8");
  } catch (error) {
    return {
      ok: false,
      id: dirName,
      pluginDir: pluginRealRoot,
      error: error instanceof Error ? error.message : `缺少 ${USER_PLUGIN_MANIFEST_FILENAME}`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    return {
      ok: false,
      id: dirName,
      pluginDir: pluginRealRoot,
      error: `JSON 解析失败: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  if (!isRecord(parsed)) {
    return { ok: false, id: dirName, pluginDir: pluginRealRoot, error: "manifest 根元素必须为 JSON 对象" };
  }

  try {
    const schemaVersion = parsed.schemaVersion;
    if (schemaVersion !== 1 && schemaVersion !== 2) {
      throw new UserPluginManifestError("schemaVersion 仅支持 1 或 2");
    }
    const id = asTrimmedString(parsed.id, 80);
    if (!id || !USER_PLUGIN_ID_RE.test(id)) {
      throw new UserPluginManifestError("id 不符合插件命名规范");
    }
    if (id !== dirName) {
      throw new UserPluginManifestError(`manifest.id (${id}) 必须与目录名 (${dirName}) 一致`);
    }
    const name = asTrimmedString(parsed.name, 80);
    if (!name) {
      throw new UserPluginManifestError("name 不能为空且长度不超过 80");
    }
    const version = asTrimmedString(parsed.version, 32);
    if (!version) {
      throw new UserPluginManifestError("version 不能为空且长度不超过 32");
    }
    const description = parsed.description === undefined
      ? ""
      : asTrimmedString(parsed.description, 300) ?? "";
    if (parsed.description !== undefined && typeof parsed.description !== "string") {
      throw new UserPluginManifestError("description 必须为字符串");
    }
    if (parsed.defaultEnabled !== undefined && typeof parsed.defaultEnabled !== "boolean") {
      throw new UserPluginManifestError("defaultEnabled 必须为布尔值");
    }
    const defaultEnabled = parsed.defaultEnabled as boolean | undefined;

    const settingsSchema = parseSettingsSchema(parsed.settingsSchema);

    if (schemaVersion === 1) {
      const skills = await resolvePluginSkills(pluginRealRoot, parsed.skills);
      const mcpServers = await resolveMcpServers(pluginRealRoot, parsed.mcpServers);
      const hooks = await resolveHooks(pluginRealRoot, parsed.hooks);
      const fileViewers = await resolveFileViewers(pluginRealRoot, parsed.fileViewers);

      const manifest: UserPluginManifest = {
        schemaVersion: 1,
        pluginApi: 1,
        id,
        name,
        version,
        description,
        ...(defaultEnabled !== undefined ? { defaultEnabled } : {}),
        profile: fileViewers.length > 0 ? "sandboxed-ui" : "data-only",
        capabilities: [],
        networkEgressAllowlist: [],
        recommendedSkills: [],
        skills,
        mcpServers,
        hooks,
        fileViewers,
        panels: [],
        commands: [],
        messageActions: [],
        widgets: [],
        settingsSchema,
      };

      return {
        ok: true,
        id,
        pluginDir: pluginRealRoot,
        manifest,
        permissionFingerprint: computePermissionFingerprint(manifest),
      };
    }

    // schemaVersion === 2 契约校验
    if (parsed.skills !== undefined || parsed.mcpServers !== undefined) {
      throw new UserPluginManifestError(
        "schemaVersion: 2 插件不再接受顶层 skills 或 mcpServers，请使用独立技能中心与 recommendedSkills",
      );
    }
    if (parsed.pluginApi !== 1) {
      throw new UserPluginManifestError("schemaVersion: 2 插件必须声明 pluginApi: 1");
    }
    if (!parseSemver(version)) {
      throw new UserPluginManifestError("schemaVersion: 2 插件 version 必须为合法 SemVer（如 1.0.0）");
    }
    if (!isRecord(parsed.engines) || typeof parsed.engines.gateway !== "string" || !parsed.engines.gateway.trim()) {
      throw new UserPluginManifestError("schemaVersion: 2 插件必须声明 engines.gateway SemVer 范围");
    }
    const engineGatewayRange = parsed.engines.gateway.trim();
    if (options.gatewayVersion && !satisfiesSemverRange(options.gatewayVersion, engineGatewayRange)) {
      throw new UserPluginManifestError(
        `插件要求 Gateway 版本 ${engineGatewayRange}，当前运行版本为 ${options.gatewayVersion}`,
      );
    }

    const profile = parsed.profile;
    if (profile !== "data-only" && profile !== "sandboxed-ui") {
      throw new UserPluginManifestError("schemaVersion: 2 插件 profile 当前仅支持 data-only 或 sandboxed-ui");
    }

    const capabilities = parseV2Capabilities(parsed.capabilities);
    const networkEgressAllowlist = parseNetworkEgressAllowlist(
      parsed.networkEgressAllowlist,
      capabilities.includes("network:egress"),
    );
    const recommendedSkills = parseRecommendedSkills(parsed.recommendedSkills);

    const contributes = parsed.contributes === undefined ? {} : parsed.contributes;
    if (!isRecord(contributes)) {
      throw new UserPluginManifestError("schemaVersion: 2 插件 contributes 必须为对象");
    }
    const fileViewers = await resolveFileViewers(pluginRealRoot, contributes.fileViewers);
    const panels = await resolvePanels(pluginRealRoot, contributes.panels);
    const commands = parseCommands(contributes.commands);
    const messageActions = await resolveMessageActions(pluginRealRoot, contributes.messageActions);
    const widgets = await resolveWidgets(pluginRealRoot, contributes.widgets);
    const hooks = await resolveHooks(pluginRealRoot, contributes.hooks);

    const author = parsed.author === undefined ? undefined : asTrimmedString(parsed.author, 80);
    const homepage = parsed.homepage === undefined
      ? undefined
      : validateViewerHttpUrl(String(parsed.homepage), "homepage").toString();

    const manifest: UserPluginManifest = {
      schemaVersion: 2,
      pluginApi: 1,
      id,
      name,
      version,
      description,
      ...(defaultEnabled !== undefined ? { defaultEnabled } : {}),
      ...(author ? { author } : {}),
      ...(homepage ? { homepage } : {}),
      engines: { gateway: engineGatewayRange },
      profile,
      capabilities,
      networkEgressAllowlist,
      recommendedSkills,
      skills: [],
      mcpServers: {},
      hooks,
      fileViewers,
      panels,
      commands,
      messageActions,
      widgets,
      settingsSchema,
    };

    return {
      ok: true,
      id,
      pluginDir: pluginRealRoot,
      manifest,
      permissionFingerprint: computePermissionFingerprint(manifest),
    };
  } catch (error) {
    return {
      ok: false,
      id: dirName,
      pluginDir: pluginRealRoot,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
