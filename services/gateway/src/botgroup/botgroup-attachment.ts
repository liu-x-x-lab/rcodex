import type http from "node:http";
import {
  assertValidBotAttachmentId,
  BOT_MAX_ATTACHMENT_BYTES,
  BOT_MAX_ATTACHMENTS_PER_MESSAGE,
  readBotAttachmentMeta,
  readBotAttachmentMultipart,
  streamBotAttachmentDownload,
  writeAttachmentJsonResponse,
} from "../bot-attachment-shared.js";
import type { SessionAttachment } from "../session.js";
import type { BotGroupService } from "./botgroup-service.js";
import { assertValidGroupId, BotGroupValidationError } from "./botgroup-types.js";

/** 群附件单文件大小上限（50 MB），防止超大上传占满本地磁盘。 */
export const BOTGROUP_MAX_ATTACHMENT_BYTES = BOT_MAX_ATTACHMENT_BYTES;
export const BOTGROUP_MAX_ATTACHMENTS_PER_MESSAGE = BOT_MAX_ATTACHMENTS_PER_MESSAGE;

const createBotGroupAttachmentError = (
  message: string,
  code: string,
  statusCode: number,
) => new BotGroupValidationError(message, code, statusCode);

export function assertValidAttachmentId(value: string): string {
  return assertValidBotAttachmentId(
    value,
    createBotGroupAttachmentError,
    "botgroup_invalid_attachment_id",
  );
}

/**
 * 流式接收研发群 multipart 附件上传：
 * - 限制单次数量（MAX_ATTACHMENTS_PER_TURN）与单文件大小（50 MB）；
 * - 落盘到群专属 attachments 目录，防路径穿越；
 * - 自动抽取 Office（docx/xlsx）文本并写入权威元数据索引，供下载与发消息归属校验。
 */
export function readBotGroupAttachmentMultipart(
  req: http.IncomingMessage,
  groupId: string,
  attachmentsDir: string,
  options?: { maxFileBytes?: number; maxFiles?: number },
): Promise<SessionAttachment[]> {
  return readBotAttachmentMultipart(req, {
    ownerField: "groupId",
    ownerId: groupId,
    attachmentsDir,
    relativePathSegments: [".rcodex", "attachments", groupId],
    errorPrefix: "botgroup",
    createError: createBotGroupAttachmentError,
    ...(options?.maxFileBytes !== undefined ? { maxFileBytes: options.maxFileBytes } : {}),
    ...(options?.maxFiles !== undefined ? { maxFiles: options.maxFiles } : {}),
  });
}

/** 按 groupId + attachmentId 读取服务端落盘的权威附件元数据，严格校验归属与目录边界。 */
export function readBotGroupAttachmentMeta(
  attachmentsDir: string,
  groupId: string,
  attachmentId: string,
): Promise<SessionAttachment | undefined> {
  return readBotAttachmentMeta({
    attachmentsDir,
    ownerField: "groupId",
    ownerId: groupId,
    attachmentId,
    invalidIdCode: "botgroup_invalid_attachment_id",
    createError: createBotGroupAttachmentError,
  });
}

function normalizeBotGroupPath(pathname: string): string | undefined {
  if (pathname === "/botgroups" || pathname.startsWith("/botgroups/")) {
    return pathname;
  }
  if (pathname === "/api/botgroups" || pathname.startsWith("/api/botgroups/")) {
    return pathname.slice(4);
  }
  return undefined;
}

/**
 * 处理研发群附件上传与下载/预览路由：
 * - POST /botgroups/:groupId/attachments（multipart/form-data，字段 files）
 * - GET|HEAD /botgroups/:groupId/attachments/:attachmentId
 * 返回 true 表示已接管 HTTP 响应。
 */
export async function handleBotGroupAttachmentRoute(input: {
  method: string;
  pathname: string;
  authorized: boolean;
  req: http.IncomingMessage;
  res: http.ServerResponse;
  service: BotGroupService;
}): Promise<boolean> {
  const normalized = normalizeBotGroupPath(input.pathname);
  if (!normalized) return false;

  const uploadMatch = normalized.match(/^\/botgroups\/([^/]+)\/attachments$/);
  const downloadMatch = normalized.match(/^\/botgroups\/([^/]+)\/attachments\/([^/]+)$/);
  if (!uploadMatch && !downloadMatch) return false;

  if (uploadMatch && input.method !== "POST") return false;
  if (downloadMatch && input.method !== "GET" && input.method !== "HEAD") return false;

  if (!input.authorized) {
    writeAttachmentJsonResponse(input.res, 401, {
      ok: false,
      error: "unauthorized",
      message: "缺少有效认证信息",
    });
    return true;
  }

  try {
    if (uploadMatch) {
      const groupId = assertValidGroupId(decodeURIComponent(uploadMatch[1]!));
      const attachments = await input.service.uploadAttachments(groupId, input.req);
      writeAttachmentJsonResponse(input.res, 201, { ok: true, attachments });
      return true;
    }

    const groupId = assertValidGroupId(decodeURIComponent(downloadMatch![1]!));
    const attachmentId = assertValidAttachmentId(decodeURIComponent(downloadMatch![2]!));
    const attachment = await input.service.resolveAttachmentForDownload(groupId, attachmentId);
    if (!attachment) {
      writeAttachmentJsonResponse(input.res, 404, {
        ok: false,
        error: "botgroup_attachment_not_found",
        message: "找不到指定的群附件",
      });
      return true;
    }

    await streamBotAttachmentDownload({
      method: input.method,
      req: input.req,
      res: input.res,
      attachment,
      errorPrefix: "botgroup",
      notFoundLabel: "群附件",
    });
    return true;
  } catch (error) {
    if (error instanceof BotGroupValidationError) {
      writeAttachmentJsonResponse(input.res, error.statusCode, {
        ok: false,
        error: error.code,
        message: error.message,
      });
      return true;
    }
    if (error instanceof URIError) {
      writeAttachmentJsonResponse(input.res, 400, {
        ok: false,
        error: "botgroup_invalid_uri",
        message: "请求路径编码不正确",
      });
      return true;
    }
    const message = error instanceof Error ? error.message : "群附件处理失败";
    writeAttachmentJsonResponse(input.res, 400, {
      ok: false,
      error: "botgroup_attachment_error",
      message,
    });
    return true;
  }
}
