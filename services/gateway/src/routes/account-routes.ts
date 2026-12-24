import { createReadStream } from "node:fs";
import type http from "node:http";
import Busboy from "busboy";
import {
  ACCOUNT_AVATAR_MAX_BYTES,
  ACCOUNT_AVATAR_URL_PREFIX,
  AccountProfileValidationError,
  type AccountProfileStore,
} from "../account-profile-store.js";
import { buildPrivateImageCacheHeaders, writeNotModifiedIfMatched } from "../http-image-cache.js";
import { readJsonBody } from "../http-json-body.js";
import {
  isRecord,
  NO_STORE_HEADERS,
  writeJson,
} from "./gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./gateway-route-context.js";

const AVATAR_UPLOAD_TIMEOUT_MS = 30_000;
const ALLOWED_UPLOAD_FIELD_NAMES = new Set(["file", "avatar"]);

function writeAccountRouteError(res: http.ServerResponse, error: unknown): void {
  if (error instanceof AccountProfileValidationError) {
    writeJson(
      res,
      error.statusCode,
      {
        ok: false,
        error: error.code,
        message: error.message,
      },
      NO_STORE_HEADERS,
    );
    return;
  }

  const message = error instanceof Error ? error.message : "请求处理失败";
  writeJson(
    res,
    400,
    {
      ok: false,
      error: "account_request_invalid",
      message,
    },
    NO_STORE_HEADERS,
  );
}

/**
 * 流式接收单张头像 multipart 上传：
 * - 限制单文件字段（`file` / `avatar`）与 2 MB 上限；
 * - 超出大小立即销毁解析流并返回 413。
 */
function readAvatarMultipartBuffer(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let parser: Busboy.Busboy;
    try {
      parser = Busboy({
        headers: req.headers,
        defParamCharset: "utf8",
        limits: {
          files: 1,
          fileSize: ACCOUNT_AVATAR_MAX_BYTES,
        },
      });
    } catch {
      reject(new AccountProfileValidationError("请求必须为有效的 multipart/form-data", "account_invalid_multipart", 400));
      return;
    }

    let settled = false;
    let fileCount = 0;
    let fileBuffer: Buffer | undefined;

    const detach = () => {
      req.off("aborted", onAborted);
      req.off("error", fail);
      req.off("timeout", onTimedOut);
      req.setTimeout?.(0);
    };

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      queueMicrotask(() => {
        req.unpipe(parser);
        parser.destroy();
        req.resume();
        detach();
        reject(error);
      });
    };

    const onAborted = () => fail(new AccountProfileValidationError("头像上传已中断", "account_avatar_upload_aborted", 400));
    const onTimedOut = () => {
      fail(new AccountProfileValidationError("头像上传超时", "account_avatar_upload_timeout", 408));
      req.destroy();
    };

    req.setTimeout?.(AVATAR_UPLOAD_TIMEOUT_MS);
    req.once("timeout", onTimedOut);
    req.once("aborted", onAborted);
    req.once("error", fail);

    parser.on("file", (fieldName, stream) => {
      fileCount += 1;
      if (fileCount > 1) {
        stream.resume();
        fail(new AccountProfileValidationError("单次仅支持上传一张头像图片", "account_avatar_too_many_files", 400));
        return;
      }
      if (!ALLOWED_UPLOAD_FIELD_NAMES.has(fieldName)) {
        stream.resume();
        fail(new AccountProfileValidationError("请使用 file 字段上传头像", "account_avatar_invalid_field", 400));
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let truncated = false;

      stream.on("data", (chunk: Buffer) => {
        if (settled || truncated) return;
        totalBytes += chunk.length;
        if (totalBytes > ACCOUNT_AVATAR_MAX_BYTES) {
          truncated = true;
          stream.resume();
          fail(new AccountProfileValidationError("头像大小不能超过 2 MB", "account_avatar_too_large", 413));
          return;
        }
        chunks.push(chunk);
      });

      stream.on("limit", () => {
        truncated = true;
        stream.resume();
        fail(new AccountProfileValidationError("头像大小不能超过 2 MB", "account_avatar_too_large", 413));
      });

      stream.on("end", () => {
        if (settled || truncated) return;
        fileBuffer = Buffer.concat(chunks, totalBytes);
      });

      stream.on("error", (err) => {
        fail(err instanceof Error ? err : new Error(String(err)));
      });
    });

    parser.on("filesLimit", () => {
      fail(new AccountProfileValidationError("单次仅支持上传一张头像图片", "account_avatar_too_many_files", 400));
    });

    parser.on("error", (err) => {
      fail(
        err instanceof AccountProfileValidationError
          ? err
          : new AccountProfileValidationError("解析头像上传数据失败", "account_invalid_multipart", 400),
      );
    });

    parser.on("finish", () => {
      if (settled) return;
      settled = true;
      detach();
      if (!fileBuffer || fileBuffer.length === 0) {
        reject(new AccountProfileValidationError("请选择要上传的头像图片", "account_avatar_empty", 400));
        return;
      }
      resolve(fileBuffer);
    });

    req.pipe(parser);
  });
}

async function handleAvatarReadRoute(input: {
  method: string;
  pathname: string;
  requestUrl: URL;
  req: http.IncomingMessage;
  res: http.ServerResponse;
  store: AccountProfileStore;
}): Promise<boolean> {
  const { method, pathname, requestUrl, req, res, store } = input;
  if (!pathname.startsWith(ACCOUNT_AVATAR_URL_PREFIX)) {
    return false;
  }
  if (method !== "GET" && method !== "HEAD") {
    writeJson(
      res,
      405,
      { ok: false, error: "method_not_allowed", message: "头像读取仅支持 GET 或 HEAD" },
      NO_STORE_HEADERS,
    );
    return true;
  }

  const rawSegment = pathname.slice(ACCOUNT_AVATAR_URL_PREFIX.length);
  if (!rawSegment || rawSegment.includes("/")) {
    writeJson(res, 404, { ok: false, error: "avatar_not_found", message: "找不到指定账号头像" }, NO_STORE_HEADERS);
    return true;
  }

  let requestedUsername: string;
  try {
    requestedUsername = decodeURIComponent(rawSegment);
  } catch {
    writeJson(res, 400, { ok: false, error: "invalid_avatar_path", message: "头像路径格式不合法" }, NO_STORE_HEADERS);
    return true;
  }

  let payload;
  try {
    payload = await store.readAvatarFile(requestedUsername);
  } catch (error) {
    writeAccountRouteError(res, error);
    return true;
  }

  if (!payload) {
    writeJson(res, 404, { ok: false, error: "avatar_not_found", message: "该账号尚未设置自定义头像" }, NO_STORE_HEADERS);
    return true;
  }

  const hasVersionQuery = Boolean(requestUrl.searchParams.get("v")?.trim());
  const cacheHeaders = buildPrivateImageCacheHeaders({
    etag: payload.etag,
    lastModified: new Date(payload.mtimeMs),
    immutable: hasVersionQuery,
  });

  if (writeNotModifiedIfMatched(req, res, cacheHeaders)) {
    return true;
  }

  res.writeHead(200, {
    "Content-Type": payload.mimeType,
    "Content-Length": payload.size,
    "Cache-Control": cacheHeaders.cacheControl,
    ETag: cacheHeaders.etag,
    "Last-Modified": cacheHeaders.lastModified,
    "X-Content-Type-Options": "nosniff",
  });

  if (method === "HEAD") {
    res.end();
    return true;
  }

  const stream = createReadStream(payload.filePath);
  stream.on("error", () => {
    if (!res.headersSent) {
      writeJson(res, 500, { ok: false, error: "avatar_read_failed" }, NO_STORE_HEADERS);
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
  return true;
}

/**
 * 处理账号绑定个人资料（昵称 + 头像）路由：
 * - `GET /account/profile`
 * - `PUT|PATCH /account/profile`
 * - `POST|PUT /account/avatar`
 * - `GET|HEAD /account/avatar/:username`
 */
export async function handleAccountRoutes(
  ctx: GatewayHttpRequestContext,
  deps: Pick<GatewayRouteDeps, "config" | "accountProfileStore">,
): Promise<boolean> {
  const { req, res, requestUrl, pathname, method } = ctx;
  const { config, accountProfileStore } = deps;

  if (!accountProfileStore || (pathname !== "/account" && !pathname.startsWith("/account/"))) {
    return false;
  }

  const currentUsername = config.authUsername;

  if (pathname === "/account/profile") {
    if (method === "GET") {
      try {
        await accountProfileStore.initialize();
        const profile = accountProfileStore.getProfile(currentUsername);
        writeJson(res, 200, { ok: true, profile }, NO_STORE_HEADERS);
      } catch (error) {
        writeAccountRouteError(res, error);
      }
      return true;
    }

    if (method === "PUT" || method === "PATCH") {
      try {
        const raw = await readJsonBody(req, 32 * 1024);
        if (!isRecord(raw)) {
          throw new AccountProfileValidationError("请求体必须为 JSON 对象", "account_profile_invalid_body", 400);
        }
        const profile = await accountProfileStore.updateProfile(currentUsername, {
          ...(Object.prototype.hasOwnProperty.call(raw, "displayName") ? { displayName: raw.displayName } : {}),
          ...(Object.prototype.hasOwnProperty.call(raw, "avatarMode") ? { avatarMode: raw.avatarMode } : {}),
          ...(Object.prototype.hasOwnProperty.call(raw, "avatarPresetId")
            ? { avatarPresetId: raw.avatarPresetId }
            : {}),
        });
        writeJson(res, 200, { ok: true, profile }, NO_STORE_HEADERS);
      } catch (error) {
        writeAccountRouteError(res, error);
      }
      return true;
    }

    writeJson(res, 405, { ok: false, error: "method_not_allowed" }, NO_STORE_HEADERS);
    return true;
  }

  if (pathname === "/account/avatar") {
    if (method === "POST" || method === "PUT") {
      try {
        const buf = await readAvatarMultipartBuffer(req);
        const profile = await accountProfileStore.saveAvatar(currentUsername, buf);
        writeJson(res, 200, { ok: true, profile }, NO_STORE_HEADERS);
      } catch (error) {
        writeAccountRouteError(res, error);
      }
      return true;
    }

    writeJson(res, 405, { ok: false, error: "method_not_allowed" }, NO_STORE_HEADERS);
    return true;
  }

  return await handleAvatarReadRoute({
    method,
    pathname,
    requestUrl,
    req,
    res,
    store: accountProfileStore,
  });
}
