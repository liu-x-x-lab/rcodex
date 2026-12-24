import { imageMetadata } from "../image-thumbnail-service.js";
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Stats } from "node:fs";
import fs, { type FileHandle } from "node:fs/promises";
import path from "node:path";
import { sessionFileETag } from "../session-file-access.js";
import { classifyBotGroupFile } from "./botgroup-file-format.js";
import {
  createReferencedFilePolicy,
  parseAbsoluteFileReference,
  READ_REGULAR_NOFOLLOW,
} from "./botgroup-referenced-file-path.js";
import type { BotGroupStore } from "./botgroup-store.js";
import { BotGroupValidationError } from "./botgroup-types.js";

const TOKEN_TTL_MS = 15 * 60_000;
const MAX_TOKEN_LENGTH = 12 * 1024;
const tokenEncryptionKey = randomBytes(32);
const tokenSigningKey = randomBytes(32);

interface FileTokenPayload {
  groupId: string;
  groupCreatedAt: string;
  realPath: string;
  etag: string;
  exp: number;
}

export interface OpenedGroupFile {
  realPath: string;
  handle: FileHandle;
  stats: Stats;
  etag: string;
}

interface GroupFileAccess {
  store: BotGroupStore;
  groupId: string;
  allowedFilesystemRoots: readonly string[];
}

function tokenSignature(body: string): Buffer {
  return Buffer.from(createHmac("sha256", tokenSigningKey).update(body).digest("base64url"), "ascii");
}

function issueFileToken(payload: FileTokenPayload): string {
  // HMAC 先认证密文、再解密；路径不会出现在可被客户端直接解码的票据正文中。
  const nonce = randomBytes(16);
  const cipher = createCipheriv("aes-256-ctr", tokenEncryptionKey, nonce);
  const encrypted = Buffer.concat([nonce, cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  const body = `bgr_v1.${encrypted.toString("base64url")}`;
  return `${body}.${tokenSignature(body).toString("ascii")}`;
}

function invalidToken(): BotGroupValidationError {
  return new BotGroupValidationError("文件访问票据无效或已过期，请重新打开链接", "botgroup_file_token_invalid", 403);
}

function verifyFileToken(fileToken: string, groupId: string): FileTokenPayload {
  const parts = fileToken.length <= MAX_TOKEN_LENGTH
    ? /^(bgr_v1\.([\w-]+))\.([\w-]{43})$/.exec(fileToken)
    : null;
  if (!parts || parts[0] !== fileToken || !timingSafeEqual(tokenSignature(parts[1]), Buffer.from(parts[3], "ascii"))) throw invalidToken();
  const encrypted = Buffer.from(parts[2], "base64url");
  const cipher = createDecipheriv("aes-256-ctr", tokenEncryptionKey, encrypted.subarray(0, 16));
  const payload = JSON.parse(Buffer.concat([cipher.update(encrypted.subarray(16)), cipher.final()]).toString("utf8")) as FileTokenPayload;
  if (payload.groupId !== groupId || payload.exp <= Date.now()) throw invalidToken();
  return payload;
}

export function groupFileChanged(): BotGroupValidationError {
  return new BotGroupValidationError("文件已变化，请重新打开链接", "botgroup_file_changed", 412);
}

function fileNotFound(): BotGroupValidationError {
  return new BotGroupValidationError("找不到指定的文件", "botgroup_file_not_found", 404);
}

function forbiddenPath(): BotGroupValidationError {
  return new BotGroupValidationError("文件不在允许访问范围内", "botgroup_external_forbidden", 403);
}

export async function openVerifiedGroupFile(realPath: string, etag: string): Promise<OpenedGroupFile> {
  const before = await fs.lstat(realPath).catch(() => undefined);
  if (!before) throw fileNotFound();
  if (!before.isFile() || sessionFileETag(before) !== etag) throw groupFileChanged();
  const handle = await fs.open(realPath, READ_REGULAR_NOFOLLOW).catch(() => undefined);
  if (!handle) throw groupFileChanged();
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || sessionFileETag(stats) !== etag || await fs.realpath(realPath).catch(() => undefined) !== realPath) {
      throw groupFileChanged();
    }
    return { realPath, handle, stats, etag };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export async function resolveReferencedBotGroupFile(input: GroupFileAccess & { href: string }) {
  const candidates = parseAbsoluteFileReference(input.href);
  if (!candidates.length) return;
  const group = await input.store.getGroup(input.groupId);
  if (!group) throw new BotGroupValidationError("找不到当前研发群", "botgroup_not_found", 404);
  const policy = await createReferencedFilePolicy(input.allowedFilesystemRoots, input.store.rootDir, input.store.managedReadableRoots());
  let missingReference = false;
  for (const candidate of candidates) {
    const { absolutePath } = candidate;
    if (policy.sensitive(absolutePath)) throw forbiddenPath();
    const outside = !policy.permits(absolutePath);
    // 未授权路径必须先命中本群的原始引用。引用核验不授予读取权，禁止通过软链建议授权新位置。
    if (outside && !await input.store.hasMessageFileReference({
      groupId: input.groupId, absolutePath, realPath: absolutePath, policy: policy.referenceOnly,
    })) continue;
    const realPath = await fs.realpath(absolutePath).catch(() => undefined);
    if (!realPath) {
      if (outside || await input.store.hasMessageFileReference({
        groupId: input.groupId, absolutePath, realPath: absolutePath, policy,
      })) missingReference = true;
      continue;
    }
    if (policy.sensitive(realPath)) throw forbiddenPath();
    if (outside) {
      const suggestedRoot = policy.suggestedRoot(realPath);
      if (!suggestedRoot || path.relative(absolutePath, realPath) !== "" || policy.permits(realPath)) throw forbiddenPath();
      const stat = await fs.lstat(realPath).catch(() => undefined);
      if (!stat?.isFile() || await fs.realpath(absolutePath).catch(() => undefined) !== realPath) throw forbiddenPath();
      throw new BotGroupValidationError(
        "该文件所在目录尚未加入允许访问范围", "botgroup_external_root_not_allowed", 403,
        { suggestedRoot, fileName: path.basename(realPath) },
      );
    }
    if (!policy.permits(realPath)) throw forbiddenPath();
    const stats = await fs.lstat(realPath).catch(() => undefined);
    if (!stats?.isFile()) throw forbiddenPath();
    if (!await input.store.hasMessageFileReference({ ...candidate, groupId: input.groupId, realPath, policy })) break;
    const etag = sessionFileETag(stats);
    const file = await openVerifiedGroupFile(realPath, etag);
    try {
      if (await fs.realpath(candidate.absolutePath).catch(() => undefined) !== realPath) throw groupFileChanged();
      const exp = Date.now() + TOKEN_TTL_MS;
      const displayName = path.basename(realPath);
      return {
        accessMode: "referenced-readonly" as const,
        fileToken: issueFileToken({ groupId: input.groupId, groupCreatedAt: group.createdAt, realPath, etag, exp }),
        expiresAt: new Date(exp).toISOString(),
        displayName,
        size: file.stats.size,
        modifiedAt: file.stats.mtime.toISOString(),
        ...classifyBotGroupFile(displayName),
        ...await imageMetadata(realPath, file.handle),
        readonly: true as const,
        canArchiveToDeliverables: true as const,
        originLabel: "群外引用（只读）",
        ...(candidate.line ? { line: candidate.line } : {}),
        ...(candidate.column ? { column: candidate.column } : {}),
      };
    } finally {
      await file.handle.close();
    }
  }
  if (missingReference) throw fileNotFound();
  throw new BotGroupValidationError("当前群消息中没有可用的文件引用", "botgroup_external_not_referenced", 403);
}

export async function openReferencedBotGroupFile(input: GroupFileAccess & { fileToken: string }): Promise<OpenedGroupFile> {
  const payload = verifyFileToken(input.fileToken, input.groupId);
  const group = await input.store.getGroup(input.groupId);
  if (!group || group.createdAt !== payload.groupCreatedAt) throw invalidToken();
  const policy = await createReferencedFilePolicy(input.allowedFilesystemRoots, input.store.rootDir, input.store.managedReadableRoots());
  if (!policy.permits(payload.realPath)) throw forbiddenPath();
  const realPath = await fs.realpath(payload.realPath).catch(() => undefined);
  if (!realPath) throw fileNotFound();
  if (!policy.permits(realPath)) throw forbiddenPath();
  if (realPath !== payload.realPath) throw groupFileChanged();
  return openVerifiedGroupFile(realPath, payload.etag);
}
