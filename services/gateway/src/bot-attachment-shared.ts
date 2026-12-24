import { randomBytes } from "node:crypto";
import { constants as fsConstants, createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import Busboy from "busboy";
import {
  assertAttachmentUploadAllowed,
  createAttachmentFileName,
  ensurePathInside,
  isInlineImageMimeType,
  MAX_ATTACHMENTS_PER_TURN,
  MAX_INLINE_ATTACHMENT_BYTES,
  sniffImageMimeType,
  resolveImageAttachmentMimeType,
  withExtractedOfficeText,
} from "./attachment.js";
import {
  buildPrivateImageCacheHeaders,
  writeNotModifiedIfMatched,
} from "./http-image-cache.js";
import type { SessionAttachment } from "./session.js";

/** Bot 附件单文件大小上限（50 MB），防止超大上传占满本地磁盘。 */
export const BOT_MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const BOT_MAX_ATTACHMENTS_PER_MESSAGE = MAX_ATTACHMENTS_PER_TURN;

const VALID_ATTACHMENT_ID_RE = /^att_[a-f0-9]{16,64}$/;

const SAFE_INLINE_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

const DANGEROUS_DOWNLOAD_MIME_TYPES = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "text/javascript",
  "application/javascript",
  "application/ecmascript",
]);

export type BotAttachmentErrorFactory = (
  message: string,
  code: string,
  statusCode: number,
) => Error;

export type BotAttachmentOwnerField = "groupId" | "botId";

interface StoredBotAttachmentMeta {
  source?: "hook";
  expiresAt?: string;
  groupId?: string;
  botId?: string;
  attachment: SessionAttachment;
  createdAt: string;
}

export function assertValidBotAttachmentId(
  value: string,
  createError: BotAttachmentErrorFactory,
  invalidCode: string,
): string {
  const normalized = value.trim();
  if (!VALID_ATTACHMENT_ID_RE.test(normalized)) {
    throw createError("附件 ID 格式不合法", invalidCode, 400);
  }
  return normalized;
}

async function atomicWriteJson(filePath: string, payload: unknown): Promise<void> {
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmpPath, JSON.stringify(payload, null, 2), "utf8");
    await fs.rename(tmpPath, filePath);
  } catch (error) {
    await fs.rm(tmpPath, { force: true });
    throw error;
  }
}

function attachmentMetaPath(
  attachmentsDir: string,
  attachmentId: string,
  createError: BotAttachmentErrorFactory,
  invalidCode: string,
): string {
  const safeId = assertValidBotAttachmentId(attachmentId, createError, invalidCode);
  const metaPath = path.resolve(attachmentsDir, `${safeId}.meta.json`);
  ensurePathInside(attachmentsDir, metaPath);
  return metaPath;
}

/**
 * 流式接收 Bot（研发群 / 单小助手）multipart 附件上传：
 * - 限制单次数量与单文件大小；
 * - 落盘到专属 attachments 目录，防路径穿越；
 * - 自动抽取 Office（docx/xlsx）文本并写入权威元数据索引，供下载与发消息归属校验。
 */
export function readBotAttachmentMultipart(
  req: http.IncomingMessage,
  options: {
    ownerField: BotAttachmentOwnerField;
    ownerId: string;
    attachmentsDir: string;
    relativePathSegments: string[];
    errorPrefix: "botgroup" | "taskbot";
    createError: BotAttachmentErrorFactory;
    maxFileBytes?: number;
    maxFiles?: number;
    hookImage?: { expiresAt: string };
  },
): Promise<SessionAttachment[]> {
  const maxFileBytes = options.maxFileBytes ?? BOT_MAX_ATTACHMENT_BYTES;
  const maxFiles = options.maxFiles ?? BOT_MAX_ATTACHMENTS_PER_MESSAGE;
  const { ownerField, ownerId, attachmentsDir, relativePathSegments, errorPrefix, createError } = options;

  return new Promise((resolve, reject) => {
    const attachments: SessionAttachment[] = [];
    const createdPaths: string[] = [];
    const writes: Promise<void>[] = [];
    const streams: Array<Readable | Writable> = [];
    let failed = false;

    let parser: Busboy.Busboy;
    try {
      parser = Busboy({
        headers: req.headers,
        defParamCharset: "utf8",
        limits: {
          files: maxFiles,
          // Busboy 在恰好达到上限时即触发 limit，额外读取一字节区分临界值。
          fileSize: maxFileBytes + (options.hookImage ? 1 : 0),
          ...(options.hookImage ? { fields: 0, parts: maxFiles + 1 } : {}),
        },
      });
    } catch {
      reject(
        createError(
          "请求必须为有效的 multipart/form-data",
          `${errorPrefix}_invalid_multipart`,
          400,
        ),
      );
      return;
    }

    const detach = () => {
      req.off("aborted", aborted);
      req.off("error", fail);
      req.off("timeout", timedOut);
      req.setTimeout?.(0);
    };

    const fail = (error: Error) => {
      if (failed) return;
      failed = true;
      queueMicrotask(() => {
        req.unpipe(parser);
        for (const stream of streams) stream.destroy(error);
        parser.destroy();
        req.resume();
        void Promise.allSettled(writes).then(async () => {
          await Promise.allSettled(createdPaths.map((file) => fs.rm(file, { force: true })));
          detach();
          reject(error);
        });
      });
    };

    const aborted = () => fail(createError("附件上传已中断", "attachment_upload_aborted", 400));
    const timedOut = () => {
      fail(createError("附件上传超时", "attachment_upload_timeout", 408));
      req.destroy();
    };

    req.setTimeout?.(120_000);
    req.once("timeout", timedOut);
    req.once("aborted", aborted);
    req.once("error", fail);

    if (options.hookImage) {
      parser.on("fieldsLimit", () => fail(createError("只接受图片文件", "taskbot_invalid_multipart", 400)));
      parser.on("partsLimit", () => fail(createError("附件数量超限", "too_many_attachments", 400)));
    }
    parser.on("file", (_field, file, info) => {
      file.on("error", fail);
      if (failed) {
        file.resume();
        return;
      }

      const originalName = info.filename || "attachment";
      const mimeType = info.mimeType || "application/octet-stream";

      try {
        if (options.hookImage && !["file", "files"].includes(_field)) {
          throw createError("附件字段必须为 file 或 files", "taskbot_invalid_multipart", 400);
        }
        const index = writes.length;
        const kind = options.hookImage ? "image" : assertAttachmentUploadAllowed({ originalName, mimeType, size: 0 });
        const { id, safeName, storedName } = createAttachmentFileName(originalName);
        const absolutePath = path.resolve(attachmentsDir, storedName);
        ensurePathInside(attachmentsDir, absolutePath);

        let size = 0;
        let truncated = false;
        const headerChunks: Buffer[] = [];
        let headerBytesCollected = 0;
        const output = createWriteStream(absolutePath, { flags: "wx" });
        createdPaths.push(absolutePath);
        streams.push(file, output);

        file.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (headerBytesCollected < 32 && chunk.length > 0) {
            const slice = chunk.subarray(0, 32 - headerBytesCollected);
            headerChunks.push(Buffer.from(slice));
            headerBytesCollected += slice.length;
          }
        });
        file.on("limit", () => {
          truncated = true;
          fail(
            createError(
              `单个附件大小不能超过 ${Math.round(maxFileBytes / 1024 / 1024)} MB`,
              "attachment_too_large",
              413,
            ),
          );
        });

        const write = pipeline(file, output)
          .then(() => {
            if (failed || truncated) return;
            if (!options.hookImage) assertAttachmentUploadAllowed({ originalName, mimeType, size });
            const headerBytes = headerChunks.length > 0 ? Buffer.concat(headerChunks) : undefined;
            const magic = options.hookImage && headerBytes ? sniffImageMimeType(headerBytes) : undefined;
            if (options.hookImage && magic !== "image/png" && magic !== "image/jpeg" && magic !== "image/webp") {
              throw createError("仅支持 PNG、JPEG 和 WebP 图片", "taskbot_unsupported_attachment_type", 400);
            }
            const resolvedMimeType = magic ?? (kind === "image"
              ? (resolveImageAttachmentMimeType(safeName, mimeType, headerBytes) ?? mimeType)
              : mimeType);
            const storedKind = size > MAX_INLINE_ATTACHMENT_BYTES
              || (kind === "image" && !isInlineImageMimeType(resolvedMimeType))
              ? "file"
              : kind;
            attachments[index] = {
              id,
              originalName: safeName,
              mimeType: resolvedMimeType,
              size,
              kind: storedKind,
              absolutePath,
              relativePath: path.posix.join(...relativePathSegments, storedName),
            };
          })
          .catch(fail);

        writes.push(write);
      } catch (error) {
        file.resume();
        fail(error instanceof Error ? error : new Error("attachment_upload_failed"));
      }
    });

    parser.on("filesLimit", () => {
      fail(
        createError(
          `单次最多上传 ${maxFiles} 个附件`,
          "too_many_attachments",
          400,
        ),
      );
    });
    parser.on("error", error => {
      if (options.hookImage) return fail(createError("上传格式无效", "taskbot_invalid_multipart", 400));
      fail(error instanceof Error ? error : new Error("invalid_multipart"));
    });
    parser.on("finish", () => {
      void Promise.all(writes)
        .then(async () => {
          if (failed) return;
          if (attachments.length === 0) {
            fail(createError("请至少上传一个附件", `${errorPrefix}_empty_attachments`, 400));
            return;
          }
          const enriched = options.hookImage ? attachments : await Promise.all(attachments.map(withExtractedOfficeText));
          const nowIso = new Date().toISOString();
          for (const attachment of enriched) {
            if (attachment.extractedTextAbsolutePath) {
              createdPaths.push(attachment.extractedTextAbsolutePath);
            }
            const metaFile = attachmentMetaPath(
              attachmentsDir,
              attachment.id,
              createError,
              `${errorPrefix}_invalid_attachment_id`,
            );
            createdPaths.push(metaFile);
            const record: StoredBotAttachmentMeta = {
              [ownerField]: ownerId,
              ...(options.hookImage ? { source: "hook", ...options.hookImage } : {}),
              attachment,
              createdAt: nowIso,
            };
            await atomicWriteJson(metaFile, record);
          }
          detach();
          resolve(enriched);
        })
        .catch(fail);
    });

    req.pipe(parser);
  });
}

/** 按归属方 ID + attachmentId 读取服务端落盘的权威附件元数据，严格校验归属与目录边界。 */
export async function readBotAttachmentMeta(options: {
  attachmentsDir: string;
  ownerField: BotAttachmentOwnerField;
  ownerId: string;
  attachmentId: string;
  invalidIdCode: string;
  hookExpiry?: { at: number; expired: boolean };
  createError: BotAttachmentErrorFactory;
}): Promise<SessionAttachment | undefined> {
  const { attachmentsDir, ownerField, ownerId, attachmentId, invalidIdCode, createError } = options;
  const safeId = assertValidBotAttachmentId(attachmentId, createError, invalidIdCode);
  const metaFile = attachmentMetaPath(attachmentsDir, safeId, createError, invalidIdCode);
  let raw: string;
  try {
    raw = await fs.readFile(metaFile, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    throw error;
  }

  let parsed: StoredBotAttachmentMeta;
  try {
    parsed = JSON.parse(raw) as StoredBotAttachmentMeta;
  } catch {
    return undefined;
  }

  if (!parsed || parsed[ownerField] !== ownerId || !parsed.attachment) {
    return undefined;
  }

  if (options.hookExpiry) {
    const expiry = Date.parse(parsed.expiresAt ?? "");
    if (parsed.source !== "hook" || !Number.isFinite(expiry)
      || (expiry <= options.hookExpiry.at) !== options.hookExpiry.expired) return undefined;
  }
  const attachment = parsed.attachment;
  if (attachment.id !== safeId) return undefined;
  if (options.hookExpiry && (attachment.kind !== "image"
    || attachment.absolutePath !== path.resolve(attachmentsDir, safeId + "-" + attachment.originalName)
    || !path.basename(attachment.absolutePath).startsWith(safeId + "-"))) return undefined;
  ensurePathInside(attachmentsDir, path.resolve(attachment.absolutePath));
  if (attachment.extractedTextAbsolutePath) {
    ensurePathInside(attachmentsDir, path.resolve(attachment.extractedTextAbsolutePath));
  }
  return attachment;
}

/** 按服务端已落盘元数据校验并解析消息附件，忽略客户端传入路径防止伪造越权读取。 */
export async function resolveBotMessageAttachments(options: {
  attachmentsDir: string;
  ownerField: BotAttachmentOwnerField;
  ownerId: string;
  rawAttachments: unknown;
  errorPrefix: "botgroup" | "taskbot";
  notFoundMessage: string;
  createError: BotAttachmentErrorFactory;
  maxCount?: number;
}): Promise<SessionAttachment[]> {
  const {
    attachmentsDir,
    ownerField,
    ownerId,
    rawAttachments,
    errorPrefix,
    notFoundMessage,
    createError,
    maxCount = BOT_MAX_ATTACHMENTS_PER_MESSAGE,
  } = options;
  if (rawAttachments === undefined || rawAttachments === null) return [];
  if (!Array.isArray(rawAttachments)) {
    throw createError("attachments 必须为数组", `${errorPrefix}_invalid_attachments`, 400);
  }
  if (rawAttachments.length > maxCount) {
    throw createError(
      `单条消息最多附带 ${maxCount} 个附件`,
      "too_many_attachments",
      400,
    );
  }
  const resolved: SessionAttachment[] = [];
  const seen = new Set<string>();
  for (const item of rawAttachments) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw createError("附件格式不合法", `${errorPrefix}_invalid_attachment`, 400);
    }
    const id = typeof (item as Record<string, unknown>).id === "string"
      ? String((item as Record<string, unknown>).id).trim()
      : "";
    if (!id) {
      throw createError("附件缺少有效 id", `${errorPrefix}_invalid_attachment`, 400);
    }
    if (seen.has(id)) continue;
    const meta = await readBotAttachmentMeta({
      attachmentsDir,
      ownerField,
      ownerId,
      attachmentId: id,
      invalidIdCode: `${errorPrefix}_invalid_attachment_id`,
      createError,
    });
    if (!meta) {
      throw createError(`${notFoundMessage} ${id}`, `${errorPrefix}_attachment_not_found`, 400);
    }
    seen.add(id);
    resolved.push(meta);
  }
  return resolved;
}

/** 清理跨区拷贝失败时已创建的临时或落盘文件（含元数据与提取文本）。 */
export async function cleanupCopiedBotAttachmentPaths(paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return;
  await Promise.allSettled(paths.map((filePath) => fs.rm(filePath, { force: true })));
}

/**
 * 跨区域流式复制已通过安全校验的本地文件到目标 Bot/Group 专属附件目录：
 * - 使用 O_NOFOLLOW 打开防符号链接竞争，严禁硬链接或跨目录直接引用；
 * - 统一执行体积上限（50 MB）、图片魔数识别、Office 文本抽取与 `.meta.json` 归属落盘；
 * - 任一步失败自动清理本次产生的全部文件，并向调用方返回已创建路径清单以支撑多文件原子回滚。
 */
export async function copyLocalFileAsBotAttachment(options: {
  sourceAbsolutePath: string;
  originalName?: string;
  mimeType?: string;
  ownerField: BotAttachmentOwnerField;
  ownerId: string;
  attachmentsDir: string;
  relativePathSegments: string[];
  errorPrefix: "botgroup" | "taskbot";
  createError: BotAttachmentErrorFactory;
  maxFileBytes?: number;
}): Promise<{ attachment: SessionAttachment; createdPaths: string[] }> {
  const maxFileBytes = options.maxFileBytes ?? BOT_MAX_ATTACHMENT_BYTES;
  const { ownerField, ownerId, attachmentsDir, relativePathSegments, errorPrefix, createError } = options;
  const originalName = options.originalName?.trim() || path.basename(options.sourceAbsolutePath) || "attachment";
  const rawMimeType = options.mimeType?.trim() || "application/octet-stream";

  await fs.mkdir(attachmentsDir, { recursive: true });
  let handle: fs.FileHandle;
  try {
    handle = await fs.open(
      options.sourceAbsolutePath,
      fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0),
    );
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ELOOP" || code === "EACCES" || code === "EPERM") {
      throw createError("安全策略禁止读取符号链接或受限文件", `${errorPrefix}_attachment_forbidden`, 403);
    }
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw createError("源文件不存在", `${errorPrefix}_attachment_not_found`, 404);
    }
    throw error;
  }

  const createdPaths: string[] = [];
  let closed = false;
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      throw createError("仅支持投放常规文件", `${errorPrefix}_invalid_attachment`, 400);
    }
    if (stats.size > maxFileBytes) {
      throw createError(
        `单个附件大小不能超过 ${Math.round(maxFileBytes / 1024 / 1024)} MB`,
        "attachment_too_large",
        413,
      );
    }

    const kind = assertAttachmentUploadAllowed({ originalName, mimeType: rawMimeType, size: stats.size });
    const { id, safeName, storedName } = createAttachmentFileName(originalName);
    const targetAbsolutePath = path.resolve(attachmentsDir, storedName);
    ensurePathInside(attachmentsDir, targetAbsolutePath);

    const headerBuf = Buffer.alloc(32);
    const { bytesRead } = await handle.read(headerBuf, 0, 32, 0);
    const headerBytes = bytesRead > 0 ? headerBuf.subarray(0, bytesRead) : undefined;

    const readStream = handle.createReadStream({ start: 0, autoClose: true });
    closed = true;
    const writeStream = createWriteStream(targetAbsolutePath, { flags: "wx" });
    createdPaths.push(targetAbsolutePath);
    await pipeline(readStream, writeStream);

    const resolvedMimeType = kind === "image"
      ? (resolveImageAttachmentMimeType(safeName, rawMimeType, headerBytes) ?? rawMimeType)
      : rawMimeType;
    const storedKind = stats.size > MAX_INLINE_ATTACHMENT_BYTES
      || (kind === "image" && !isInlineImageMimeType(resolvedMimeType))
      ? "file"
      : kind;
    const baseAttachment: SessionAttachment = {
      id,
      originalName: safeName,
      mimeType: resolvedMimeType,
      size: stats.size,
      kind: storedKind,
      absolutePath: targetAbsolutePath,
      relativePath: path.posix.join(...relativePathSegments, storedName),
    };
    const enriched = await withExtractedOfficeText(baseAttachment);
    if (enriched.extractedTextAbsolutePath) {
      createdPaths.push(enriched.extractedTextAbsolutePath);
    }
    const metaFile = attachmentMetaPath(
      attachmentsDir,
      enriched.id,
      createError,
      `${errorPrefix}_invalid_attachment_id`,
    );
    createdPaths.push(metaFile);
    const record: StoredBotAttachmentMeta = {
      [ownerField]: ownerId,
      attachment: enriched,
      createdAt: new Date().toISOString(),
    };
    await atomicWriteJson(metaFile, record);
    return { attachment: enriched, createdPaths };
  } catch (error) {
    if (!closed) {
      await handle.close().catch(() => undefined);
    }
    await cleanupCopiedBotAttachmentPaths(createdPaths);
    throw error;
  }
}

function encodeContentDispositionFilename(fileName: string): string {
  const asciiFallback = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\;]/g, "_") || "attachment";
  const encoded = encodeURIComponent(fileName);
  return `filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function resolveDownloadHeaders(attachment: SessionAttachment): {
  contentType: string;
  contentDisposition: string;
} {
  const normalizedMime = attachment.mimeType.trim().toLowerCase();
  const isSafeInlineImage =
    attachment.kind === "image" && SAFE_INLINE_IMAGE_MIME_TYPES.has(normalizedMime);

  if (isSafeInlineImage) {
    return {
      contentType: normalizedMime,
      contentDisposition: `inline; ${encodeContentDispositionFilename(attachment.originalName)}`,
    };
  }

  // 非安全图片一律按附件下载，并对可能执行脚本的 MIME 降级为二进制流，防止存储型 XSS。
  const contentType = DANGEROUS_DOWNLOAD_MIME_TYPES.has(normalizedMime) || !normalizedMime
    ? "application/octet-stream"
    : normalizedMime;
  return {
    contentType,
    contentDisposition: `attachment; ${encodeContentDispositionFilename(attachment.originalName)}`,
  };
}

export function writeAttachmentJsonResponse(
  res: http.ServerResponse,
  status: number,
  body: unknown,
): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

/** 流式响应已校验的 Bot 附件下载或安全图片内联预览（含 ETag / 304 / HEAD 支持）。 */
export async function streamBotAttachmentDownload(options: {
  method: string;
  req: http.IncomingMessage;
  res: http.ServerResponse;
  attachment: SessionAttachment;
  errorPrefix: "botgroup" | "taskbot";
  notFoundLabel: string;
}): Promise<void> {
  const { method, req, res, attachment, errorPrefix, notFoundLabel } = options;

  let stat: Awaited<ReturnType<typeof fs.lstat>>;
  try {
    stat = await fs.lstat(attachment.absolutePath);
  } catch {
    writeAttachmentJsonResponse(res, 404, {
      ok: false,
      error: `${errorPrefix}_attachment_not_found`,
      message: "附件文件不存在或已被清理",
    });
    return;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    writeAttachmentJsonResponse(res, 404, {
      ok: false,
      error: `${errorPrefix}_attachment_not_found`,
      message: `找不到指定的${notFoundLabel}`,
    });
    return;
  }

  const { contentType, contentDisposition } = resolveDownloadHeaders(attachment);
  const isImageAttachment =
    attachment.kind === "image" || attachment.mimeType.trim().toLowerCase().startsWith("image/");
  const cacheHeaders = buildPrivateImageCacheHeaders({
    stats: stat,
    immutable: isImageAttachment,
    ...(isImageAttachment ? {} : { cacheControl: "private, max-age=3600" }),
  });
  if (
    writeNotModifiedIfMatched(req, res, cacheHeaders, {
      "Content-Type": contentType,
      "Content-Disposition": contentDisposition,
    })
  ) {
    return;
  }

  res.statusCode = 200;
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Length", String(stat.size));
  res.setHeader("Content-Disposition", contentDisposition);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", cacheHeaders.cacheControl);
  res.setHeader("ETag", cacheHeaders.etag);
  res.setHeader("Last-Modified", cacheHeaders.lastModified);

  if (method === "HEAD") {
    res.end();
    return;
  }

  const stream = createReadStream(attachment.absolutePath);
  stream.on("error", () => {
    if (!res.headersSent) {
      writeAttachmentJsonResponse(res, 500, {
        ok: false,
        error: `${errorPrefix}_attachment_read_failed`,
        message: "读取附件文件失败",
      });
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
}

function formatAttachmentByteSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

/** 将消息附件格式化为供 Bot 直接读取的绝对路径与 Office 抽取文本说明。 */
export function formatBotAttachmentsForPrompt(attachments: SessionAttachment[]): string {
  if (!attachments || attachments.length === 0) return "";
  const lines = attachments.map((att) => {
    const sizeText = formatAttachmentByteSize(att.size);
    const extracted = att.extractedTextAbsolutePath
      ? `；已抽取可读文本：${att.extractedTextAbsolutePath}`
      : "";
    return `- ${att.originalName}（${att.mimeType}，${sizeText}）：${att.absolutePath}${extracted}`;
  });
  return [
    "本条消息附带了以下附件（绝对路径，可直接读取分析）：",
    ...lines,
  ].join("\n");
}

/** 将附件上下文拼接到本轮 prompt，支持纯附件无文字消息。 */
export function appendBotAttachmentsToPrompt(
  prompt: string,
  attachments?: SessionAttachment[],
): string {
  const trimmed = prompt.trim();
  if (!attachments || attachments.length === 0) return trimmed;
  const block = formatBotAttachmentsForPrompt(attachments);
  const base = trimmed || "请查看并分析本条消息附带的附件。";
  return `${base}\n\n${block}`;
}
