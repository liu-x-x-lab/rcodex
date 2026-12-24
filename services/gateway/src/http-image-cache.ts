import type { Stats } from "node:fs";
import type http from "node:http";
import { matchesIfNoneMatch } from "./console-asset-encoding.js";
import { sessionFileETag } from "./session-file-access.js";

/** 不可变私有媒体（如群附件、历史生成图）缓存策略：30 天强缓存，严禁 public。 */
export const IMMUTABLE_PRIVATE_IMAGE_CACHE_CONTROL =
  "private, max-age=2592000, immutable";

/** 可能被覆盖的工作区/交付物图片缓存策略：每次按 ETag 弱校验（命中返回 304）。 */
export const REVALIDATE_PRIVATE_IMAGE_CACHE_CONTROL =
  "private, no-cache";

export interface PrivateImageCacheInput {
  stats?: Stats;
  etag?: string;
  lastModified?: Date | string;
  immutable: boolean;
  /** 仅允许 private 语义；用于非图片附件等保留已有缓存时长但补充 ETag/304 校验的场景。 */
  cacheControl?: string;
}

export interface PrivateImageCacheHeaders {
  etag: string;
  cacheControl: string;
  lastModified: string;
}

/** 构造私有图片/附件的 ETag、Cache-Control 与 Last-Modified 响应头（严禁使用 public）。 */
export function buildPrivateImageCacheHeaders(
  input: PrivateImageCacheInput,
): PrivateImageCacheHeaders {
  const etag = input.etag ?? (input.stats ? sessionFileETag(input.stats) : "");
  if (!etag) {
    throw new Error("private_image_etag_required");
  }
  const cacheControl = input.cacheControl
    ?? (input.immutable
      ? IMMUTABLE_PRIVATE_IMAGE_CACHE_CONTROL
      : REVALIDATE_PRIVATE_IMAGE_CACHE_CONTROL);
  if (cacheControl.toLowerCase().includes("public")) {
    throw new Error("public_cache_control_forbidden");
  }
  const lastModifiedDate = input.lastModified instanceof Date
    ? input.lastModified
    : typeof input.lastModified === "string"
      ? new Date(input.lastModified)
      : input.stats?.mtime;
  const lastModified = lastModifiedDate && Number.isFinite(lastModifiedDate.getTime())
    ? lastModifiedDate.toUTCString()
    : new Date(0).toUTCString();
  return {
    etag,
    cacheControl,
    lastModified,
  };
}

/** 校验请求头 If-None-Match；命中时直接写回 304 Not Modified 并结束响应。 */
export function writeNotModifiedIfMatched(
  req: Pick<http.IncomingMessage, "headers"> | undefined,
  res: http.ServerResponse,
  cacheHeaders: PrivateImageCacheHeaders,
  extraHeaders: http.OutgoingHttpHeaders = {},
): boolean {
  const ifNoneMatch = req?.headers?.["if-none-match"];
  if (!matchesIfNoneMatch(ifNoneMatch, cacheHeaders.etag)) {
    return false;
  }
  res.statusCode = 304;
  for (const [key, value] of Object.entries({
    ...extraHeaders,
    "Cache-Control": cacheHeaders.cacheControl,
    ETag: cacheHeaders.etag,
    "Last-Modified": cacheHeaders.lastModified,
    "X-Content-Type-Options": "nosniff",
  })) {
    if (value !== undefined) {
      res.setHeader(key, value);
    }
  }
  res.end();
  return true;
}
