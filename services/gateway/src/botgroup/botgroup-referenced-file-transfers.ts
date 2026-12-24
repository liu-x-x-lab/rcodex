import { serveImageVariant } from "../image-thumbnail-service.js";
import { createWriteStream, type Stats } from "node:fs";
import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { MAX_SESSION_FILE_PREVIEW_BYTES, sessionFileETag } from "../session-file-access.js";
import { streamSessionFileDownload } from "../session-file-download.js";
import { classifyBotGroupFile, decodeBotGroupFileText } from "./botgroup-file-format.js";
import { readVerifiedFileBytes } from "./botgroup-referenced-file-path.js";
import { groupFileChanged, type OpenedGroupFile } from "./botgroup-referenced-files.js";
import type { BotGroupStore } from "./botgroup-store.js";
import { BotGroupValidationError } from "./botgroup-types.js";

export const MAX_REFERENCED_COPY_BYTES = 50 * 1024 * 1024;
const MAX_ARCHIVE_NAME_ATTEMPTS = 128;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export async function sendReferencedFileContent(res: http.ServerResponse, file: OpenedGroupFile): Promise<void> {
  if (file.stats.size > MAX_SESSION_FILE_PREVIEW_BYTES) {
    throw new BotGroupValidationError("文件超出在线预览体积上限（10 MB）", "botgroup_file_preview_too_large", 413);
  }
  if (classifyBotGroupFile(path.basename(file.realPath)).previewKind !== "text") {
    throw new BotGroupValidationError("该文件不能作为文本预览，请直接下载", "botgroup_file_binary", 415);
  }
  const bytes = await readVerifiedFileBytes(file.handle, file.stats.size, file.etag);
  if (!bytes) throw groupFileChanged();
  const content = decodeBotGroupFileText(bytes);
  res.writeHead(200, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": bytes.length,
    "Cache-Control": "private, no-store",
    "X-RCodex-File-Readonly": "1",
    "X-Content-Type-Options": "nosniff",
    "Last-Modified": file.stats.mtime.toUTCString(),
  });
  res.end(content);
}

async function safeInlineMime(file: OpenedGroupFile, displayName: string): Promise<string | undefined> {
  const { previewKind, mimeType } = classifyBotGroupFile(displayName);
  if (previewKind !== "image") return;
  const header = Buffer.alloc(12);
  const { bytesRead } = await file.handle.read(header, 0, header.length, 0);
  if (mimeType === "image/png" && bytesRead >= 8 && header.subarray(0, 8).equals(PNG_SIGNATURE)) return mimeType;
  if (mimeType === "image/jpeg" && bytesRead >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return mimeType;
  if (mimeType === "image/gif" && bytesRead >= 6 && /^GIF8[79]a$/.test(header.toString("ascii", 0, 6))) return mimeType;
  if (mimeType === "image/webp" && bytesRead === 12 && header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8) === "WEBP") return mimeType;
  return undefined;
}

export async function sendReferencedFileDownload(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  file: OpenedGroupFile,
  params: URLSearchParams,
  dataDir: string,
): Promise<void> {
  const displayName = path.basename(file.realPath);
  const inlineMimeType = params.get("inline") === "1" ? await safeInlineMime(file, displayName) : undefined;
  res.setHeader("X-RCodex-File-Readonly", "1");
  if (params.get("variant") === "thumb" && !inlineMimeType) {
    throw new BotGroupValidationError("不支持该缩略图格式", "image_variant_unsupported", 415);
  }
  if (inlineMimeType && !req.headers.range && !req.headers["if-match"] &&
      await serveImageVariant(req, res, params, { ...file, absolutePath: file.realPath }, dataDir)) return;
  await streamSessionFileDownload(req, res, {
    absolutePath: file.realPath,
    displayName,
    etag: file.etag,
  }, { openedHandle: file.handle, inlineMimeType });
}

export function assertReferencedFileCopySize(file: OpenedGroupFile): void {
  if (file.stats.size > MAX_REFERENCED_COPY_BYTES) {
    throw new BotGroupValidationError("文件超出复制体积上限（50 MB）", "botgroup_file_copy_too_large", 413);
  }
}

export async function copyVerifiedGroupFile(file: OpenedGroupFile, destination: string): Promise<Stats> {
  assertReferencedFileCopySize(file);
  if (file.stats.size === 0) {
    await fs.writeFile(destination, "", { flag: "wx", mode: 0o600 });
  } else {
    await pipeline(
      file.handle.createReadStream({ start: 0, end: file.stats.size - 1, autoClose: false, highWaterMark: 64 * 1024 }),
      createWriteStream(destination, { flags: "wx", mode: 0o600 }),
    );
  }
  const copied = await fs.lstat(destination);
  const source = await file.handle.stat();
  if (!copied.isFile() || copied.size !== file.stats.size || sessionFileETag(source) !== file.etag) throw groupFileChanged();
  return copied;
}

function archiveFileName(file: OpenedGroupFile, targetName: unknown): string {
  const desired = targetName === undefined ? path.basename(file.realPath) : targetName;
  if (typeof desired !== "string" || !desired || desired !== desired.trim() || /\.$|[\\/:*?"<>|\x00-\x1f\x7f]/.test(desired)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(desired) || Buffer.byteLength(desired) > 240) {
    throw new BotGroupValidationError("交付文件名无效，请指定单个文件名", "botgroup_file_invalid_target_name", 400);
  }
  return desired;
}

function invalidDeliverablesDirectory(): BotGroupValidationError {
  return new BotGroupValidationError("当前群交付目录不可用", "botgroup_deliverables_unavailable", 403);
}

export async function archiveReferencedFile(input: {
  store: BotGroupStore;
  groupId: string;
  file: OpenedGroupFile;
  targetName: unknown;
}) {
  const { file, store, groupId } = input;
  assertReferencedFileCopySize(file);
  const desiredName = archiveFileName(file, input.targetName);
  let stagingDir: string | undefined;
  try {
    const rawDeliverablesDir = store.workspaceDir(groupId);
    const rawGroupStorageDir = path.dirname(rawDeliverablesDir);
    await fs.mkdir(rawGroupStorageDir, { recursive: true, mode: 0o700 });
    const groupDir = await fs.realpath(rawGroupStorageDir);
    if (!(await fs.lstat(groupDir)).isDirectory() || await fs.realpath(groupDir) !== groupDir) throw invalidDeliverablesDirectory();
    const deliverables = path.join(groupDir, path.basename(rawDeliverablesDir));
    await fs.mkdir(deliverables, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    const directory = await fs.lstat(deliverables);
    if (!directory.isDirectory() || await fs.realpath(deliverables) !== deliverables) throw invalidDeliverablesDirectory();

    stagingDir = await fs.mkdtemp(path.join(groupDir, ".referenced-archive-"));
    const staged = path.join(stagingDir, "file");
    const copied = await copyVerifiedGroupFile(file, staged);
    const extension = desiredName.match(/\.drawio\.(?:xml|svg)$/i)?.[0] ?? path.extname(desiredName);
    const stem = desiredName.slice(0, desiredName.length - extension.length);
    for (let attempt = 1; attempt <= MAX_ARCHIVE_NAME_ATTEMPTS; attempt += 1) {
      const latest = await fs.lstat(deliverables);
      if (!latest.isDirectory() || latest.dev !== directory.dev || latest.ino !== directory.ino
        || await fs.realpath(deliverables) !== deliverables) throw invalidDeliverablesDirectory();
      const displayName = attempt === 1 ? desiredName : `${stem}-${attempt}${extension}`;
      try {
        // 复制完成后才原子发布；硬链接不会覆盖同名文件，也不会跟随同名软链。
        await fs.link(staged, path.join(deliverables, displayName));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
        throw error;
      }
      return {
        scope: "deliverables" as const,
        relativePath: displayName,
        displayName,
        size: copied.size,
        modifiedAt: copied.mtime.toISOString(),
        ...classifyBotGroupFile(displayName),
        readonly: false as const,
      };
    }
    throw new BotGroupValidationError("同名交付文件过多，请指定其他文件名", "botgroup_file_archive_name_conflict", 409);
  } catch (error) {
    if (error instanceof BotGroupValidationError) throw error;
    throw new BotGroupValidationError("无法将文件复制到当前群交付目录", "botgroup_file_archive_failed", 500);
  } finally {
    if (stagingDir) await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
