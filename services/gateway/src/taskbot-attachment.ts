import type http from "node:http";
import {
  assertValidBotAttachmentId,
  BOT_MAX_ATTACHMENT_BYTES,
  BOT_MAX_ATTACHMENTS_PER_MESSAGE,
  readBotAttachmentMeta,
  readBotAttachmentMultipart,
  streamBotAttachmentDownload,
  writeAttachmentJsonResponse,
} from "./bot-attachment-shared.js";
import type { SessionAttachment } from "./session.js";
import type { TaskBotService } from "./taskbot-service.js";
import { assertValidBotId, TaskBotValidationError } from "./taskbot-types.js";

/** 单小助手对话附件单文件大小上限（50 MB）与单条数量上限（与群聊共享基线）。 */
export const TASKBOT_MAX_ATTACHMENT_BYTES = BOT_MAX_ATTACHMENT_BYTES;
export const TASKBOT_MAX_ATTACHMENTS_PER_MESSAGE = BOT_MAX_ATTACHMENTS_PER_MESSAGE;

export const createTaskBotAttachmentError = (
  message: string,
  code: string,
  statusCode: number,
) => new TaskBotValidationError(message, code, statusCode);

export function assertValidTaskBotAttachmentId(value: string): string {
  return assertValidBotAttachmentId(
    value,
    createTaskBotAttachmentError,
    "taskbot_invalid_attachment_id",
  );
}

/** 流式接收单小助手对话 multipart 附件上传，落盘并生成权威元数据。 */
export function readTaskBotAttachmentMultipart(
  req: http.IncomingMessage,
  botId: string,
  attachmentsDir: string,
  options?: { maxFileBytes?: number; maxFiles?: number; hookImage?: { expiresAt: string } },
): Promise<SessionAttachment[]> {
  return readBotAttachmentMultipart(req, {
    ownerField: "botId",
    ownerId: botId,
    attachmentsDir,
    relativePathSegments: [".rcodex", "taskbot-attachments", botId],
    errorPrefix: "taskbot",
    createError: createTaskBotAttachmentError,
    hookImage: options?.hookImage,
    ...(options?.maxFileBytes !== undefined ? { maxFileBytes: options.maxFileBytes } : {}),
    ...(options?.maxFiles !== undefined ? { maxFiles: options.maxFiles } : {}),
  });
}

/** 按 botId + attachmentId 读取服务端落盘的权威附件元数据，严格校验归属与目录边界。 */
export function readTaskBotAttachmentMeta(
  attachmentsDir: string,
  botId: string,
  attachmentId: string,
  hookExpiry?: { at: number; expired: boolean },
): Promise<SessionAttachment | undefined> {
  return readBotAttachmentMeta({
    attachmentsDir,
    ownerField: "botId",
    ownerId: botId,
    attachmentId,
    hookExpiry,
    invalidIdCode: "taskbot_invalid_attachment_id",
    createError: createTaskBotAttachmentError,
  });
}

function normalizeTaskBotPath(pathname: string): string | undefined {
  if (pathname === "/taskbots" || pathname.startsWith("/taskbots/")) {
    return pathname;
  }
  if (pathname === "/api/taskbots" || pathname.startsWith("/api/taskbots/")) {
    return pathname.slice(4);
  }
  return undefined;
}

/**
 * 处理单小助手对话附件上传与下载/预览路由：
 * - POST /taskbots/:botId/chat/attachments（兼容 /taskbots/:botId/attachments 与 /api/taskbots/...）
 * - GET|HEAD /taskbots/:botId/chat/attachments/:attachmentId（兼容 /taskbots/:botId/attachments/:attachmentId）
 * 返回 true 表示已接管 HTTP 响应。
 */
export async function handleTaskBotAttachmentRoute(input: {
  method: string;
  pathname: string;
  authorized: boolean;
  req: http.IncomingMessage;
  res: http.ServerResponse;
  service: TaskBotService;
}): Promise<boolean> {
  const normalized = normalizeTaskBotPath(input.pathname);
  if (!normalized) return false;

  const uploadMatch = normalized.match(/^\/taskbots\/([^/]+)(?:\/chat)?\/attachments$/);
  const downloadMatch = normalized.match(/^\/taskbots\/([^/]+)(?:\/chat)?\/attachments\/([^/]+)$/);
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
      const botId = assertValidBotId(decodeURIComponent(uploadMatch[1]!));
      const attachments = await input.service.uploadChatAttachments(botId, input.req);
      writeAttachmentJsonResponse(input.res, 201, { ok: true, attachments });
      return true;
    }

    const botId = assertValidBotId(decodeURIComponent(downloadMatch![1]!));
    const attachmentId = assertValidTaskBotAttachmentId(decodeURIComponent(downloadMatch![2]!));
    const attachment = await input.service.resolveChatAttachmentForDownload(botId, attachmentId);
    if (!attachment) {
      writeAttachmentJsonResponse(input.res, 404, {
        ok: false,
        error: "taskbot_attachment_not_found",
        message: "找不到指定的对话附件",
      });
      return true;
    }

    await streamBotAttachmentDownload({
      method: input.method,
      req: input.req,
      res: input.res,
      attachment,
      errorPrefix: "taskbot",
      notFoundLabel: "对话附件",
    });
    return true;
  } catch (error) {
    if (error instanceof TaskBotValidationError) {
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
        error: "taskbot_invalid_uri",
        message: "请求路径编码不正确",
      });
      return true;
    }
    const message = error instanceof Error ? error.message : "小助手附件处理失败";
    writeAttachmentJsonResponse(input.res, 400, {
      ok: false,
      error: "taskbot_attachment_error",
      message,
    });
    return true;
  }
}
