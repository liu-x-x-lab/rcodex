import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { detectAvatarMediaFormat } from "./taskbot-avatar-media.js";

export const DEFAULT_ACCOUNT_DISPLAY_NAME = "管理员";
export const ACCOUNT_DISPLAY_NAME_MAX_CHARS = 24;
export const ACCOUNT_AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const ACCOUNT_AVATAR_URL_PREFIX = "/account/avatar/";

const SAFE_AVATAR_FILENAME_RE = /^av-[a-z0-9][a-z0-9._-]{1,76}\.(png|jpg|webp)$/;
const SAFE_PRESET_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;
const CONTROL_CHAR_RE = /[\r\n\u0000-\u001f\u007f]/;
const ALLOWED_STATIC_AVATAR_EXTS = new Set([".png", ".jpg", ".webp"]);

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
};

export type AccountAvatarMode = "default" | "preset" | "custom";

export interface AccountProfile {
  username: string;
  displayName: string;
  avatarMode: AccountAvatarMode;
  avatarPresetId?: string;
  avatarUrl?: string;
  avatarVersion: number;
  updatedAt?: string;
}

interface StoredAccountProfileRecord {
  username: string;
  displayName: string;
  avatarMode: AccountAvatarMode;
  avatarPresetId?: string;
  avatarFileName?: string;
  avatarVersion: number;
  updatedAt?: string;
}

interface PersistedAccountProfilesFile {
  version: 1;
  accounts: Record<string, StoredAccountProfileRecord>;
}

export interface UpdateAccountProfileInput {
  displayName?: unknown;
  avatarMode?: unknown;
  avatarPresetId?: unknown;
}

export interface AccountAvatarFilePayload {
  filePath: string;
  fileName: string;
  mimeType: string;
  size: number;
  mtimeMs: number;
  etag: string;
}

export class AccountProfileValidationError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "AccountProfileValidationError";
  }
}

export function normalizeAccountUsernameKey(username: unknown): string {
  if (typeof username !== "string") return "";
  return username.trim().toLowerCase();
}

function sanitizeCanonicalUsername(username: string): string {
  const trimmed = username.trim();
  if (!trimmed) {
    throw new AccountProfileValidationError("账号用户名不能为空", "account_username_empty", 400);
  }
  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("..") || CONTROL_CHAR_RE.test(trimmed)) {
    throw new AccountProfileValidationError("账号用户名包含非法字符", "account_username_invalid", 400);
  }
  return trimmed;
}

function normalizeDisplayNameInput(value: unknown): string {
  if (value === null || value === undefined) {
    return DEFAULT_ACCOUNT_DISPLAY_NAME;
  }
  if (typeof value !== "string") {
    throw new AccountProfileValidationError("昵称必须为字符串", "account_display_name_invalid", 400);
  }
  if (CONTROL_CHAR_RE.test(value)) {
    throw new AccountProfileValidationError("昵称不支持换行或控制字符", "account_display_name_invalid", 400);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return DEFAULT_ACCOUNT_DISPLAY_NAME;
  }
  if (Array.from(trimmed).length > ACCOUNT_DISPLAY_NAME_MAX_CHARS) {
    throw new AccountProfileValidationError(
      `昵称长度不能超过 ${ACCOUNT_DISPLAY_NAME_MAX_CHARS} 个字符`,
      "account_display_name_too_long",
      400,
    );
  }
  return trimmed;
}

function normalizePresetIdInput(value: unknown): string {
  if (typeof value !== "string") {
    throw new AccountProfileValidationError("预设头像标识必须为字符串", "account_preset_invalid", 400);
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes("..") || !SAFE_PRESET_ID_RE.test(trimmed)) {
    throw new AccountProfileValidationError("预设头像标识不合法", "account_preset_invalid", 400);
  }
  return trimmed;
}

function toUsernameFileSlug(usernameKey: string): string {
  const asciiSlug = usernameKey.replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
  if (asciiSlug && /^[a-z0-9]/.test(asciiSlug)) {
    return asciiSlug;
  }
  // 非 ASCII 用户名退化为稳定短哈希，避免生成不安全或不兼容的文件名。
  return createHash("sha256").update(usernameKey).digest("hex").slice(0, 12);
}

/**
 * 账号绑定个人资料持久化存储：
 * - 按归一化 username 维度保存昵称（1~24 字，空值回退“管理员”）与头像配置；
 * - 自定义头像落盘在 `dataDir/account/avatars/`，文件及元数据目录均收敛为私有权限。
 */
export class AccountProfileStore {
  readonly rootDir: string;
  readonly storePath: string;
  readonly avatarsDir: string;
  private records = new Map<string, StoredAccountProfileRecord>();
  private writeQueue: Promise<void> = Promise.resolve();
  private initialized = false;

  constructor(dataDirectory: string) {
    this.rootDir = path.join(dataDirectory, "account");
    this.storePath = path.join(this.rootDir, "accounts.json");
    this.avatarsDir = path.join(this.rootDir, "avatars");
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    await fs.mkdir(this.rootDir, { recursive: true, mode: 0o700 });
    await fs.mkdir(this.avatarsDir, { recursive: true, mode: 0o700 });
    await fs.chmod(this.rootDir, 0o700).catch(() => undefined);
    await fs.chmod(this.avatarsDir, 0o700).catch(() => undefined);

    try {
      const raw = await fs.readFile(this.storePath, "utf-8");
      const parsed = JSON.parse(raw) as Partial<PersistedAccountProfilesFile>;
      if (parsed && typeof parsed === "object" && parsed.accounts && typeof parsed.accounts === "object") {
        for (const [rawKey, entry] of Object.entries(parsed.accounts)) {
          if (!entry || typeof entry !== "object") continue;
          const key = normalizeAccountUsernameKey(entry.username || rawKey);
          if (!key) continue;
          const avatarMode: AccountAvatarMode =
            entry.avatarMode === "custom" || entry.avatarMode === "preset" ? entry.avatarMode : "default";
          const avatarFileName =
            typeof entry.avatarFileName === "string" && SAFE_AVATAR_FILENAME_RE.test(entry.avatarFileName)
              ? entry.avatarFileName
              : undefined;
          const resolvedMode: AccountAvatarMode =
            avatarMode === "custom" && !avatarFileName ? "default" : avatarMode;
          this.records.set(key, {
            username: typeof entry.username === "string" && entry.username.trim() ? entry.username.trim() : rawKey,
            displayName:
              typeof entry.displayName === "string" && entry.displayName.trim()
                ? entry.displayName.trim()
                : DEFAULT_ACCOUNT_DISPLAY_NAME,
            avatarMode: resolvedMode,
            ...(resolvedMode === "preset" && typeof entry.avatarPresetId === "string" && entry.avatarPresetId.trim()
              ? { avatarPresetId: entry.avatarPresetId.trim() }
              : {}),
            ...(resolvedMode === "custom" && avatarFileName ? { avatarFileName } : {}),
            avatarVersion:
              typeof entry.avatarVersion === "number" && Number.isFinite(entry.avatarVersion) && entry.avatarVersion >= 0
                ? Math.floor(entry.avatarVersion)
                : 0,
            ...(typeof entry.updatedAt === "string" && entry.updatedAt ? { updatedAt: entry.updatedAt } : {}),
          });
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
        console.warn(
          "[account-profile] 读取账号资料失败，已使用默认配置回退:",
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    this.initialized = true;
  }

  getProfile(username: string): AccountProfile {
    const cleanUsername = sanitizeCanonicalUsername(username);
    const key = normalizeAccountUsernameKey(cleanUsername);
    const existing = this.records.get(key);
    if (!existing) {
      return {
        username: cleanUsername,
        displayName: DEFAULT_ACCOUNT_DISPLAY_NAME,
        avatarMode: "default",
        avatarVersion: 0,
      };
    }
    return this.toPublicProfile(existing, cleanUsername);
  }

  getDisplayName(username: string): string {
    return this.getProfile(username).displayName;
  }

  async updateProfile(username: string, input: UpdateAccountProfileInput): Promise<AccountProfile> {
    await this.initialize();
    const cleanUsername = sanitizeCanonicalUsername(username);
    const key = normalizeAccountUsernameKey(cleanUsername);

    const prev = this.records.get(key) ?? {
      username: cleanUsername,
      displayName: DEFAULT_ACCOUNT_DISPLAY_NAME,
      avatarMode: "default" as AccountAvatarMode,
      avatarVersion: 0,
    };

    const hasDisplayName = Object.prototype.hasOwnProperty.call(input, "displayName") && input.displayName !== undefined;
    const hasAvatarMode = Object.prototype.hasOwnProperty.call(input, "avatarMode") && input.avatarMode !== undefined;
    const hasAvatarPresetId =
      Object.prototype.hasOwnProperty.call(input, "avatarPresetId") && input.avatarPresetId !== undefined;

    if (!hasDisplayName && !hasAvatarMode && !hasAvatarPresetId) {
      throw new AccountProfileValidationError("未提供可更新的个人资料字段", "account_profile_empty_update", 400);
    }

    const nextDisplayName = hasDisplayName ? normalizeDisplayNameInput(input.displayName) : prev.displayName;
    let nextAvatarMode = prev.avatarMode;
    let nextPresetId = prev.avatarPresetId;
    let nextFileName = prev.avatarFileName;
    let nextAvatarVersion = prev.avatarVersion;
    let staleAvatarFileName: string | undefined;

    if (hasAvatarMode) {
      if (input.avatarMode === "default") {
        throw new AccountProfileValidationError("不支持恢复默认头像", "account_avatar_reset_not_supported", 400);
      }
      if (input.avatarMode !== "preset" && input.avatarMode !== "custom") {
        throw new AccountProfileValidationError("不支持的头像模式", "account_avatar_mode_invalid", 400);
      }
      if (input.avatarMode === "custom" && !prev.avatarFileName) {
        throw new AccountProfileValidationError("尚未上传自定义头像，请先上传图片", "account_avatar_missing", 400);
      }
      nextAvatarMode = input.avatarMode;
    } else if (hasAvatarPresetId) {
      nextAvatarMode = "preset";
    }

    if (nextAvatarMode === "preset") {
      if (hasAvatarPresetId) {
        nextPresetId = normalizePresetIdInput(input.avatarPresetId);
      } else if (!nextPresetId) {
        throw new AccountProfileValidationError("切换预设头像时必须提供 avatarPresetId", "account_preset_required", 400);
      }
      if (prev.avatarFileName) {
        staleAvatarFileName = prev.avatarFileName;
        nextFileName = undefined;
      }
      if (hasAvatarMode || hasAvatarPresetId) {
        nextAvatarVersion = prev.avatarVersion + 1;
      }
    } else if (nextAvatarMode === "custom") {
      nextPresetId = undefined;
    }

    const nextRecord: StoredAccountProfileRecord = {
      username: cleanUsername,
      displayName: nextDisplayName,
      avatarMode: nextAvatarMode,
      ...(nextPresetId ? { avatarPresetId: nextPresetId } : {}),
      ...(nextFileName ? { avatarFileName: nextFileName } : {}),
      avatarVersion: nextAvatarVersion,
      updatedAt: new Date().toISOString(),
    };

    this.records.set(key, nextRecord);
    await this.persist();
    if (staleAvatarFileName) {
      await this.removeAvatarFileBestEffort(staleAvatarFileName);
    }
    return this.toPublicProfile(nextRecord, cleanUsername);
  }

  async saveAvatar(username: string, buf: Buffer): Promise<AccountProfile> {
    await this.initialize();
    const cleanUsername = sanitizeCanonicalUsername(username);
    const key = normalizeAccountUsernameKey(cleanUsername);

    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      throw new AccountProfileValidationError("头像文件不能为空", "account_avatar_empty", 400);
    }
    if (buf.length > ACCOUNT_AVATAR_MAX_BYTES) {
      throw new AccountProfileValidationError("头像大小不能超过 2 MB", "account_avatar_too_large", 413);
    }

    const detected = detectAvatarMediaFormat(buf);
    if (!detected || !ALLOWED_STATIC_AVATAR_EXTS.has(detected.ext)) {
      throw new AccountProfileValidationError(
        "仅支持 PNG、JPEG、WebP 格式头像图片",
        "account_avatar_unsupported_format",
        400,
      );
    }

    const fileName = `av-${toUsernameFileSlug(key)}-${randomBytes(8).toString("hex")}${detected.ext}`;
    const fullPath = this.resolveAvatarFilePath(fileName);

    const tmpPath = `${fullPath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    await fs.writeFile(tmpPath, buf, { mode: 0o600 });
    await fs.rename(tmpPath, fullPath);
    await fs.chmod(fullPath, 0o600).catch(() => undefined);

    const prev = this.records.get(key);
    const staleAvatarFileName = prev?.avatarFileName && prev.avatarFileName !== fileName ? prev.avatarFileName : undefined;
    const nextRecord: StoredAccountProfileRecord = {
      username: cleanUsername,
      displayName: prev?.displayName || DEFAULT_ACCOUNT_DISPLAY_NAME,
      avatarMode: "custom",
      avatarFileName: fileName,
      avatarVersion: (prev?.avatarVersion ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    };

    this.records.set(key, nextRecord);
    await this.persist();
    if (staleAvatarFileName) {
      await this.removeAvatarFileBestEffort(staleAvatarFileName);
    }
    return this.toPublicProfile(nextRecord, cleanUsername);
  }

  async readAvatarFile(username: string): Promise<AccountAvatarFilePayload | undefined> {
    await this.initialize();
    const cleanUsername = sanitizeCanonicalUsername(username);
    const key = normalizeAccountUsernameKey(cleanUsername);
    const record = this.records.get(key);
    if (!record || record.avatarMode !== "custom" || !record.avatarFileName) {
      return undefined;
    }

    const filePath = this.resolveAvatarFilePath(record.avatarFileName);
    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      return undefined;
    }
    if (!stat.isFile()) {
      return undefined;
    }

    const ext = path.extname(record.avatarFileName).toLowerCase();
    const mimeType = MIME_BY_EXT[ext];
    if (!mimeType) {
      return undefined;
    }

    return {
      filePath,
      fileName: record.avatarFileName,
      mimeType,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      etag: `"${record.avatarFileName}-v${record.avatarVersion}-${stat.size}"`,
    };
  }

  private resolveAvatarFilePath(fileName: string): string {
    if (!SAFE_AVATAR_FILENAME_RE.test(fileName)) {
      throw new AccountProfileValidationError("头像文件名非法", "account_avatar_invalid_path", 400);
    }
    const baseDir = path.resolve(this.avatarsDir);
    const resolved = path.resolve(baseDir, fileName);
    if (!resolved.startsWith(`${baseDir}${path.sep}`)) {
      throw new AccountProfileValidationError("头像路径越界", "account_avatar_invalid_path", 400);
    }
    return resolved;
  }

  private async removeAvatarFileBestEffort(fileName: string): Promise<void> {
    try {
      const target = this.resolveAvatarFilePath(fileName);
      await fs.unlink(target);
    } catch {
      // 旧头像删除失败不影响主流程。
    }
  }

  private toPublicProfile(record: StoredAccountProfileRecord, canonicalUsername: string): AccountProfile {
    const username = canonicalUsername || record.username;
    const hasCustomFile = record.avatarMode === "custom" && Boolean(record.avatarFileName);
    const avatarUrl = hasCustomFile
      ? `${ACCOUNT_AVATAR_URL_PREFIX}${encodeURIComponent(username)}?v=${record.avatarVersion}`
      : undefined;

    return {
      username,
      displayName: record.displayName || DEFAULT_ACCOUNT_DISPLAY_NAME,
      avatarMode: hasCustomFile ? "custom" : record.avatarMode === "preset" ? "preset" : "default",
      ...(record.avatarMode === "preset" && record.avatarPresetId ? { avatarPresetId: record.avatarPresetId } : {}),
      ...(avatarUrl ? { avatarUrl } : {}),
      avatarVersion: record.avatarVersion,
      ...(record.updatedAt ? { updatedAt: record.updatedAt } : {}),
    };
  }

  private persist(): Promise<void> {
    const snapshot: Record<string, StoredAccountProfileRecord> = {};
    for (const [key, record] of this.records.entries()) {
      snapshot[key] = { ...record };
    }
    const payload: PersistedAccountProfilesFile = {
      version: 1,
      accounts: snapshot,
    };

    this.writeQueue = this.writeQueue.then(async () => {
      await fs.mkdir(this.rootDir, { recursive: true, mode: 0o700 });
      const tmpPath = `${this.storePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
      await fs.writeFile(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf-8", mode: 0o600 });
      await fs.rename(tmpPath, this.storePath);
      await fs.chmod(this.storePath, 0o600).catch(() => undefined);
    });
    return this.writeQueue;
  }
}
