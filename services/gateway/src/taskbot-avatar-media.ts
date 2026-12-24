import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import { TaskBotValidationError, type TaskBotAvatarMediaKind } from "./taskbot-types.js";

export const TASKBOT_AVATAR_URL_PREFIX = "/taskbots/avatars/";
export const TASKBOT_AVATAR_UPLOAD_MAX_BODY_BYTES = 12 * 1024 * 1024;
export const TASKBOT_AVATAR_STATIC_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const TASKBOT_AVATAR_ANIMATED_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const TASKBOT_AVATAR_VIDEO_MAX_BYTES = 8 * 1024 * 1024;
export const TASKBOT_AVATAR_POSTER_MAX_BYTES = 512 * 1024;

const SAFE_AVATAR_FILENAME_RE = /^[a-z0-9][a-z0-9._-]{3,80}\.(png|jpg|webp|gif|mp4|webm)$/;

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

export interface DetectedAvatarMediaFormat {
  ext: ".png" | ".jpg" | ".webp" | ".gif" | ".mp4" | ".webm";
  mimeType: string;
  mediaKind: TaskBotAvatarMediaKind;
  maxBytes: number;
}

export interface SavedTaskBotAvatarMedia {
  mediaUrl: string;
  mediaKind: TaskBotAvatarMediaKind;
  posterUrl?: string;
  mimeType: string;
  byteSize: number;
}

/** 校验自定义头像 URL 是否指向本 Gateway 受管头像路径，防止 XSS 或路径穿越。 */
export function isValidTaskBotAvatarMediaUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed.startsWith(TASKBOT_AVATAR_URL_PREFIX)) return false;
  const fileName = trimmed.slice(TASKBOT_AVATAR_URL_PREFIX.length);
  return SAFE_AVATAR_FILENAME_RE.test(fileName);
}

/** 基于文件头魔数嗅探真实媒体格式，不信任客户端上报的 MIME/后缀，拒绝 SVG 等脚本载体。 */
export function detectAvatarMediaFormat(buf: Buffer): DetectedAvatarMediaFormat | undefined {
  if (buf.length < 12) return undefined;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89
    && buf[1] === 0x50
    && buf[2] === 0x4e
    && buf[3] === 0x47
    && buf[4] === 0x0d
    && buf[5] === 0x0a
    && buf[6] === 0x1a
    && buf[7] === 0x0a
  ) {
    return {
      ext: ".png",
      mimeType: "image/png",
      mediaKind: "image",
      maxBytes: TASKBOT_AVATAR_STATIC_IMAGE_MAX_BYTES,
    };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return {
      ext: ".jpg",
      mimeType: "image/jpeg",
      mediaKind: "image",
      maxBytes: TASKBOT_AVATAR_STATIC_IMAGE_MAX_BYTES,
    };
  }

  // GIF: GIF87a / GIF89a
  const head6 = buf.subarray(0, 6).toString("ascii");
  if (head6 === "GIF87a" || head6 === "GIF89a") {
    return {
      ext: ".gif",
      mimeType: "image/gif",
      mediaKind: "image",
      maxBytes: TASKBOT_AVATAR_ANIMATED_IMAGE_MAX_BYTES,
    };
  }

  // WebP: RIFF....WEBP（同时支持静态与动画 WebP）
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF"
    && buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return {
      ext: ".webp",
      mimeType: "image/webp",
      mediaKind: "image",
      maxBytes: TASKBOT_AVATAR_ANIMATED_IMAGE_MAX_BYTES,
    };
  }

  // MP4 / ISO BMFF: offset 4..8 === "ftyp"
  if (buf.subarray(4, 8).toString("ascii") === "ftyp") {
    return {
      ext: ".mp4",
      mimeType: "video/mp4",
      mediaKind: "video",
      maxBytes: TASKBOT_AVATAR_VIDEO_MAX_BYTES,
    };
  }

  // WebM / EBML: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return {
      ext: ".webm",
      mimeType: "video/webm",
      mediaKind: "video",
      maxBytes: TASKBOT_AVATAR_VIDEO_MAX_BYTES,
    };
  }

  return undefined;
}

function decodeBase64Payload(raw: unknown, fieldLabel: string): Buffer {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new TaskBotValidationError(`${fieldLabel} 不能为空`, "taskbot_avatar_empty", 400);
  }
  const stripped = raw.trim().replace(/^data:[^;,]+;base64,/i, "").replace(/\s+/g, "");
  if (!stripped) {
    throw new TaskBotValidationError(`${fieldLabel} 内容无效`, "taskbot_avatar_invalid_base64", 400);
  }
  const buf = Buffer.from(stripped, "base64");
  if (buf.length < 12) {
    throw new TaskBotValidationError(`${fieldLabel} 数据过短或格式损坏`, "taskbot_avatar_invalid_data", 400);
  }
  return buf;
}

async function writeAvatarFileAtomic(avatarsDir: string, buf: Buffer, ext: string): Promise<string> {
  await fs.mkdir(avatarsDir, { recursive: true });
  const digest = createHash("sha256").update(buf).digest("hex").slice(0, 20);
  const fileName = `av-${digest}${ext}`;
  const fullPath = path.join(avatarsDir, fileName);
  try {
    await fs.access(fullPath);
    return fileName;
  } catch {
    // 不存在时原子写入，天然内容去重。
  }
  const tmpPath = `${fullPath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await fs.writeFile(tmpPath, buf);
  await fs.rename(tmpPath, fullPath);
  return fileName;
}

/** 校验并落盘自定义头像（支持静态图、GIF/WebP 动图与 MP4/WebM 小视频，以及可选视频封面图）。 */
export async function saveTaskBotAvatarMedia(
  avatarsDir: string,
  input: { dataBase64: unknown; posterBase64?: unknown },
): Promise<SavedTaskBotAvatarMedia> {
  const buf = decodeBase64Payload(input.dataBase64, "头像文件");
  const detected = detectAvatarMediaFormat(buf);
  if (!detected) {
    throw new TaskBotValidationError(
      "仅支持 PNG、JPG、WebP、GIF 图片及 MP4、WebM 小视频头像",
      "taskbot_avatar_unsupported_format",
      400,
    );
  }
  if (buf.length > detected.maxBytes) {
    const limitMb = Math.round((detected.maxBytes / (1024 * 1024)) * 10) / 10;
    throw new TaskBotValidationError(
      `当前格式头像大小不能超过 ${limitMb} MB`,
      "taskbot_avatar_too_large",
      413,
    );
  }

  const fileName = await writeAvatarFileAtomic(avatarsDir, buf, detected.ext);
  let posterUrl: string | undefined;

  if (detected.mediaKind === "video" && typeof input.posterBase64 === "string" && input.posterBase64.trim()) {
    const posterBuf = decodeBase64Payload(input.posterBase64, "视频封面图");
    const posterFormat = detectAvatarMediaFormat(posterBuf);
    if (
      posterFormat
      && posterFormat.mediaKind === "image"
      && posterFormat.ext !== ".gif"
      && posterBuf.length <= TASKBOT_AVATAR_POSTER_MAX_BYTES
    ) {
      const posterName = await writeAvatarFileAtomic(avatarsDir, posterBuf, posterFormat.ext);
      posterUrl = `${TASKBOT_AVATAR_URL_PREFIX}${posterName}`;
    }
  }

  return {
    mediaUrl: `${TASKBOT_AVATAR_URL_PREFIX}${fileName}`,
    mediaKind: detected.mediaKind,
    ...(posterUrl ? { posterUrl } : {}),
    mimeType: detected.mimeType,
    byteSize: buf.length,
  };
}

/**
 * 为受管自定义头像提供流式媒体响应（GET / HEAD /taskbots/avatars/:fileName）：
 * 支持强缓存、ETag 304 与 HTTP Range 206 分片，确保浏览器与移动端视频头像流畅循环播放。
 */
export async function handleTaskBotAvatarMediaRoute(options: {
  method: string;
  pathname: string;
  authorized: boolean;
  req: http.IncomingMessage;
  res: http.ServerResponse;
  avatarsDir: string;
  /** 可选内置预设头像目录：当用户自定义头像目录中未找到时自动回退查找。 */
  presetAvatarsDir?: string;
}): Promise<boolean> {
  const { method, pathname, authorized, req, res, avatarsDir, presetAvatarsDir } = options;
  if (!pathname.startsWith(TASKBOT_AVATAR_URL_PREFIX)) return false;
  if (method !== "GET" && method !== "HEAD") return false;

  if (!authorized) {
    res.writeHead(401, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ ok: false, error: "unauthorized", message: "未授权访问头像资源" }));
    return true;
  }

  let fileName: string;
  try {
    fileName = decodeURIComponent(pathname.slice(TASKBOT_AVATAR_URL_PREFIX.length));
  } catch {
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: "invalid_avatar_path" }));
    return true;
  }

  if (!SAFE_AVATAR_FILENAME_RE.test(fileName)) {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: "avatar_not_found" }));
    return true;
  }

  let fullPath = path.join(avatarsDir, fileName);
  let stat;
  try {
    stat = await fs.stat(fullPath);
    if (!stat.isFile()) throw new Error("not_file");
  } catch {
    // 自定义目录未命中时，若存在内置预设头像目录则安全回退（文件名已通过严格正则校验，无路径穿越风险）
    let foundPreset = false;
    if (presetAvatarsDir) {
      const presetPath = path.join(presetAvatarsDir, fileName);
      try {
        const presetStat = await fs.stat(presetPath);
        if (presetStat.isFile()) {
          fullPath = presetPath;
          stat = presetStat;
          foundPreset = true;
        }
      } catch {
        // 忽略并走 404
      }
    }
    if (!foundPreset || !stat) {
      res.writeHead(404, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ok: false, error: "avatar_not_found" }));
      return true;
    }
  }

  const ext = path.extname(fileName).toLowerCase();
  const contentType = MIME_BY_EXT[ext] ?? "application/octet-stream";
  const etag = `"${fileName}-${stat.size}"`;

  const commonHeaders: Record<string, string | number> = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
  };

  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, commonHeaders);
    res.end();
    return true;
  }

  const rangeHeader = typeof req.headers.range === "string" ? req.headers.range.trim() : "";
  if (rangeHeader.startsWith("bytes=")) {
    const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
    if (!match) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      res.end();
      return true;
    }
    const rawStart = match[1];
    const rawEnd = match[2];
    let start = rawStart ? Number(rawStart) : 0;
    let end = rawEnd ? Number(rawEnd) : stat.size - 1;
    if (!rawStart && rawEnd) {
      const suffixLen = Number(rawEnd);
      start = Math.max(0, stat.size - suffixLen);
      end = stat.size - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= stat.size || end < start) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      res.end();
      return true;
    }
    end = Math.min(end, stat.size - 1);
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      ...commonHeaders,
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Content-Length": chunkSize,
    });
    if (method === "HEAD") {
      res.end();
      return true;
    }
    await new Promise<void>((resolve) => {
      const stream = createReadStream(fullPath, { start, end });
      stream.on("error", () => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
        resolve();
      });
      res.on("close", resolve);
      res.on("finish", resolve);
      stream.pipe(res);
    });
    return true;
  }

  res.writeHead(200, {
    ...commonHeaders,
    "Content-Length": stat.size,
  });
  if (method === "HEAD") {
    res.end();
    return true;
  }
  await new Promise<void>((resolve) => {
    const stream = createReadStream(fullPath);
    stream.on("error", () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
      resolve();
    });
    res.on("close", resolve);
    res.on("finish", resolve);
    stream.pipe(res);
  });
  return true;
}
