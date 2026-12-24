import fs from "node:fs/promises";
import path from "node:path";
import { holdAttachmentUpload } from "../attachment-chunked-upload.js";
import { parseCodexSkillSelection } from "../codex-extension-route.js";
import { SessionActionUnavailableError } from "../codex-session-manager.js";
import { readJsonBody } from "../http-json-body.js";
import { SESSION_MODEL_REQUIRED_ERROR } from "../provider-model-resolution.js";
import {
  SESSION_PERMISSION_MODE_MESSAGE,
  SESSION_REASONING_EFFORT_MESSAGE,
  sessionTypeOf,
} from "../session.js";
import { handleSessionBranchRoute } from "../session-branch-route.js";
import { buildSessionBusyPayload } from "../session-busy-response.js";
import { parseStartSessionBody } from "../session-create-request.js";
import { SessionImportJobCapacityError } from "../session-import-job.js";
import { observeSessionSteerResponse } from "../session-steer-observer.js";
import { SessionBusyError } from "../session-turn-lock.js";
import { TurnFileUndoError } from "../turn-file-undo-types.js";
import { isPathWithinAllowedRoots } from "../workspace-path.js";
import {
  hasString,
  isRecord,
  matchSessionAttachmentCreateRoute,
  matchSessionForkRoute,
  matchSessionImportRoute,
  matchSessionInterruptRoute,
  matchSessionSteerRoute,
  matchSessionTurnCreateRoute,
  parseRuntimeConfig,
  parseSessionProvider,
  writeJson,
  writeSessionActionUnavailable,
} from "./gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./gateway-route-context.js";
import {
  readSessionAttachments,
  validateAttachmentsForSession,
  validateWorkspaceFileReferencesForSession,
} from "./session-attachment-helpers.js";

/**
 * 处理会话创建、导入与执行动作路由：
 * POST /sessions、import、attachments、turns、interrupt、steer、branch、fork。
 */
export async function handleSessionActionRoutes(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
): Promise<boolean> {
  const { req, res, url, method } = ctx;
  if (method !== "POST") {
    return false;
  }

  const {
    sessionManager,
    allowedFilesystemRoots,
    assistantSessionRuntime,
    sessionImportJobService,
    persistence,
  } = deps;

  const guarded = /^\/sessions\/([^/]+)\/(?:branch|fork|interrupt|steer)$/.exec(url);
  if (guarded && sessionManager.getSessionById(decodeURIComponent(guarded[1]))?.pendingFirstTurn) {
    writeJson(res, 409, {error: "session_pending_first_turn"});
    return true;
  }

  if (method === "POST" && url === "/sessions") {
    try {
      const body = await readJsonBody(req);
      const session = await sessionManager.startSession(parseStartSessionBody(body));
      writeJson(res, 201, { session });
    } catch (error) {
      if (error instanceof SessionBusyError || (error instanceof Error && error.message === "draft_capacity_reached")) {
        writeJson(res, 409, {error: error instanceof SessionBusyError ? "session_busy" : error.message});
        return true;
      }
      if (error instanceof TurnFileUndoError) {
        writeJson(res, error.status, { error: error.code, message: error.message });
        return true;
      }
      if (
        error instanceof SessionActionUnavailableError
        && error.code === "assistant_session_unsupported"
      ) {
        writeJson(res, 409, {
          error: error.code,
          message: error.message,
        });
        return true;
      }
      const errorMessage = error instanceof Error ? error.message : "";
      if (errorMessage === "assistant_provider_unsupported" || errorMessage === "provider_unavailable") {
        writeJson(res, 400, {error: errorMessage, message: "当前服务商不可用于此会话"});
        return true;
      }
      const status = errorMessage === "workspace_not_allowed" ? 403 : 400;
      writeJson(res, status, {
        error: errorMessage === SESSION_MODEL_REQUIRED_ERROR
          ? SESSION_MODEL_REQUIRED_ERROR
          : errorMessage === "workspace_not_allowed"
            ? "workspace_not_allowed"
          : errorMessage === "workspace_not_directory"
            ? "workspace_not_directory"
          : "invalid_request",
        message:
          errorMessage === SESSION_MODEL_REQUIRED_ERROR
            ? "当前 Provider 没有可用模型，请先配置模型。"
          : errorMessage === "unsupported_provider"
            ? "不支持所选 Provider"
            : errorMessage === "unsupported_permission_mode"
              ? SESSION_PERMISSION_MODE_MESSAGE
            : errorMessage === "unsupported_reasoning_effort"
              ? SESSION_REASONING_EFFORT_MESSAGE
              : errorMessage === "workspace_required"
                ? "研发会话需要提供 workspacePath"
              : errorMessage === "workspace_not_allowed"
                ? `当前目录不在允许访问的范围内，仅支持访问：${allowedFilesystemRoots.join(", ")}`
              : errorMessage === "workspace_not_directory"
                ? "工作目录路径存在但不是目录。"
              : errorMessage === "prompt_required"
                ? "需要提供 prompt"
              : error instanceof Error
                ? error.message
                : "请求体不是合法 JSON",
      });
    }
    return true;
  }

  if (matchSessionImportRoute(url)) {
    try {
      const body = await readJsonBody(req);
      // 兼容新旧客户端字段：优先取 threadId，缺失时回退 id；统一 trim 并拒绝空白串。
      const rawThreadId = isRecord(body)
        ? (typeof body.threadId === "string" ? body.threadId : typeof body.id === "string" ? body.id : undefined)
        : undefined;
      const threadId = rawThreadId?.trim();
      if (!isRecord(body) || !threadId) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供 threadId",
        });
        return true;
      }

      const provider = parseSessionProvider(body.provider) ?? "codex";
      if (body.async === true) {
        const job = sessionImportJobService.create({
          threadId,
          title: hasString(body.title) ? body.title : undefined,
          provider,
        });
        res.setHeader("Cache-Control", "private, no-store");
        writeJson(res, 202, { job });
        return true;
      }

      const session = await sessionManager.importSession({
        threadId,
        title: hasString(body.title) ? body.title : undefined,
        provider,
      });
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          message: "找不到对应的会话历史，可能已归档或当前账号不可见。",
          threadId,
        });
        return true;
      }

      writeJson(res, 200, { session });
    } catch (error) {
      if (error instanceof SessionImportJobCapacityError) {
        writeJson(res, 429, {
          error: "session_import_capacity_reached",
          message: error.message,
        });
        return true;
      }
      writeJson(res, 400, {
        error: "invalid_request",
        message: error instanceof Error
          ? error.message
          : "请求体不是合法 JSON",
      });
    }
    return true;
  }

  const sessionAttachmentCreateRoute = matchSessionAttachmentCreateRoute(url);
  if (sessionAttachmentCreateRoute) {
    const session = sessionManager.getSessionById(sessionAttachmentCreateRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: sessionAttachmentCreateRoute.sessionId,
      });
      return true;
    }

    if (
      sessionTypeOf(session) !== "assistant"
      && !isPathWithinAllowedRoots(session.workspacePath, allowedFilesystemRoots)
    ) {
      writeJson(res, 403, {
        error: "path_not_allowed",
        message: "该会话工作区不在允许访问的目录中，无法保存附件。",
        path: session.workspacePath,
      });
      return true;
    }

    const release = holdAttachmentUpload(session.id);
    try {
      const attachments = await readSessionAttachments(req, session, assistantSessionRuntime);
      writeJson(res, 201, { attachments });
    } catch (error) {
      writeJson(res, 400, {
        error: "attachment_upload_failed",
        message: error instanceof Error ? error.message : "附件上传失败",
      });
    } finally { release(); }
    return true;
  }

  const sessionTurnCreateRoute = matchSessionTurnCreateRoute(url);
  if (sessionTurnCreateRoute) {
    try {
      const body = await readJsonBody(req);

      if (!isRecord(body) || (body.prompt !== undefined && typeof body.prompt !== "string")) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供 prompt",
        });
        return true;
      }

      const existingSession = sessionManager.getSessionById(sessionTurnCreateRoute.sessionId);
      if (!existingSession) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionTurnCreateRoute.sessionId,
        });
        return true;
      }

      const attachments = validateAttachmentsForSession(
        existingSession,
        body.attachments,
        assistantSessionRuntime,
      );
      if (!hasString(body.prompt) && !attachments.length) {
        writeJson(res, 400, {error: "prompt_required", message: "请输入内容或添加附件"});
        return true;
      }
      const workspaceFileRefs = await validateWorkspaceFileReferencesForSession(
        existingSession,
        body.workspaceFileRefs,
        allowedFilesystemRoots,
      );

      if (existingSession.pendingFirstTurn) {
        // 目录可能在上传后被替换，激活前复查真实路径和大小，避免转发伪造的跨会话引用。
        if (sessionTypeOf(existingSession) !== "assistant" &&
            !isPathWithinAllowedRoots(existingSession.workspacePath, allowedFilesystemRoots)) {
          writeJson(res, 403, {error:"workspace_not_allowed"});
          return true;
        }
        for (const file of attachments) {
          for (const name of [file.absolutePath, file.extractedTextAbsolutePath]) {
            if (!name) continue;
            const actual = await fs.realpath(name);
            if (actual !== path.resolve(name)) throw new Error("invalid_attachment_path");
            const stat = await fs.stat(actual);
            if (!stat.isFile() || (name === file.absolutePath && stat.size !== file.size))
              throw new Error("invalid_attachment_size");
          }
        }
        if (sessionManager.getSessionById(existingSession.id) !== existingSession)
          throw new SessionBusyError(existingSession.id, "turn_lock");
      }
      const session = await sessionManager.continueSession({
        sessionId: sessionTurnCreateRoute.sessionId,
        prompt: body.prompt ?? "",
        attachments,
        workspaceFileRefs,
        runtimeConfig: parseRuntimeConfig(body),
        skillName: parseCodexSkillSelection(body.skill)?.name,
      });

      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionTurnCreateRoute.sessionId,
        });
        return true;
      }

      if (session.canResume == false) {
        writeJson(res, 409, {
          error: "session_not_resumable",
          message: "当前会话只能回看历史，底层线程已不可恢复",
          session,
        });
        return true;
      }

      writeJson(res, 200, { session });
    } catch (error) {
      if (error instanceof TurnFileUndoError) {
        writeJson(res, error.status, { error: error.code, message: error.message });
        return true;
      }
      if (error instanceof SessionBusyError) {
        writeJson(
          res,
          409,
          buildSessionBusyPayload(
            error,
            sessionManager.getSessionById(error.sessionId),
          ),
        );
        return true;
      }

      if (error instanceof SessionActionUnavailableError) {
        writeSessionActionUnavailable(res, error);
        return true;
      }

      writeJson(res, 400, {
        error: "invalid_request",
        message: error instanceof Error ? error.message : "请求体不是合法 JSON",
      });
    }
    return true;
  }

  const sessionInterruptRoute = matchSessionInterruptRoute(url);
  if (sessionInterruptRoute) {
    try {
      const session = await sessionManager.interruptSession(sessionInterruptRoute.sessionId);

      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionInterruptRoute.sessionId,
        });
        return true;
      }

      writeJson(res, 200, { session });
    } catch (error) {
      if (error instanceof SessionActionUnavailableError) {
        writeSessionActionUnavailable(res, error);
        return true;
      }

      writeJson(res, 409, {
        error: "session_interrupt_unavailable",
        message: error instanceof Error ? error.message : "当前会话暂时无法中断",
      });
    }
    return true;
  }

  const sessionSteerRoute = matchSessionSteerRoute(url);
  if (sessionSteerRoute) {
    const observation = observeSessionSteerResponse(res, sessionSteerRoute.sessionId);
    try {
      const body = await readJsonBody(req);

      if (!isRecord(body) || !hasString(body.prompt)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供 prompt",
        });
        return true;
      }

      if (body.skill != null) {
        writeJson(res, 409, {
          error: "skill_not_available_for_steer",
          message: "运行中插话暂不支持使用 Skill，请等待本轮结束后继续追问",
        });
        return true;
      }

      const existingSession = sessionManager.getSessionById(sessionSteerRoute.sessionId);
      if (!existingSession) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionSteerRoute.sessionId,
        });
        return true;
      }

      const attachments = validateAttachmentsForSession(
        existingSession,
        body.attachments,
        assistantSessionRuntime,
      );
      const workspaceFileRefs = await validateWorkspaceFileReferencesForSession(
        existingSession,
        body.workspaceFileRefs,
        allowedFilesystemRoots,
      );

      if (body.deliveryMode != null && !["steer", "followUp"].includes(String(body.deliveryMode))) {
        writeJson(res, 400, { error: "invalid_request", message: "输入发送方式不正确" });
        return true;
      }
      if (
        body.clientUserMessageId != null
        && (typeof body.clientUserMessageId !== "string"
          || !/^[A-Za-z0-9._:-]{1,128}$/.test(body.clientUserMessageId))
      ) {
        writeJson(res, 400, { error: "invalid_request", message: "输入标识不正确" });
        return true;
      }
      const session = await sessionManager.steerSession({
        sessionId: sessionSteerRoute.sessionId,
        deliveryMode: body.deliveryMode as "steer" | "followUp" | undefined,
        clientUserMessageId: body.clientUserMessageId as string | undefined,
        prompt: body.prompt,
        attachments,
        workspaceFileRefs,
      });

      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionSteerRoute.sessionId,
        });
        return true;
      }

      observation.markAccepted();
      writeJson(res, 200, { session });
    } catch (error) {
      if (error instanceof SessionActionUnavailableError) {
        writeSessionActionUnavailable(res, error);
        return true;
      }

      writeJson(res, 409, {
        error: "session_steer_unavailable",
        message: error instanceof Error ? error.message : "当前会话暂时无法插话",
      });
    }
    return true;
  }

  if (await handleSessionBranchRoute(req, res, url, {
    branch: (input) => sessionManager.branchSession(input),
    flush: () => persistence.flushSessions(),
    writeJson,
  })) {
    return true;
  }

  const sessionForkRoute = matchSessionForkRoute(url);
  if (sessionForkRoute) {
    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法 JSON",
        });
        return true;
      }

      const session = await sessionManager.forkSession({
        sessionId: sessionForkRoute.sessionId,
        prompt: hasString(body.prompt) ? body.prompt : undefined,
        title: hasString(body.title) ? body.title : undefined,
        runtimeConfig: parseRuntimeConfig(body),
      });

      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionForkRoute.sessionId,
        });
        return true;
      }

      writeJson(res, 201, { session });
    } catch (error) {
      writeJson(res, 400, {
        error: "invalid_request",
        message: error instanceof Error ? error.message : "请求体不是合法 JSON",
      });
    }
    return true;
  }

  return false;
}
