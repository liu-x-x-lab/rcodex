import { SessionActionUnavailableError } from "../codex-session-manager.js";
import { fetchRenderedDocument } from "../document-content.js";
import { JsonBodyReadError, readJsonBody } from "../http-json-body.js";
import {
  SESSION_PERMISSION_MODE_MESSAGE,
  SESSION_REASONING_EFFORT_MESSAGE,
  parseSessionMemoryMode,
  sessionTypeOf,
} from "../session.js";
import { InputRequestError } from "../structured-input.js";
import { TurnFileUndoError } from "../turn-file-undo-types.js";
import {
  hasString,
  isRecord,
  matchApprovalResolveRoute,
  matchApprovalRuleDeleteRoute,
  matchDocumentRenderRoute,
  matchInputRequestResolveRoute,
  matchSessionDisplayNameRoute,
  matchSessionHideRoute,
  matchSessionMemoryModeRoute,
  matchSessionPinRoute,
  matchSessionRuntimeConfigRoute,
  matchSessionUnhideRoute,
  matchSessionUnpinRoute,
  parseApprovalResolveDecision,
  parseRuntimeConfig,
  writeJson,
  writeSessionActionUnavailable,
} from "./gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./gateway-route-context.js";

/**
 * 处理会话配置变更、审批/输入响应、文档渲染、重命名及删除路由。
 */
export async function handleSessionControlRoutes(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
): Promise<boolean> {
  const { req, res, url, method } = ctx;
  const { sessionManager, persistence, turnFileUndo } = deps;

  if (method === "POST") {
    const sessionRuntimeConfigRoute = matchSessionRuntimeConfigRoute(url);
    if (sessionRuntimeConfigRoute) {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "请求体不是合法 JSON",
          });
          return true;
        }

        const session = await sessionManager.updateSessionRuntimeConfig(
          sessionRuntimeConfigRoute.sessionId,
          parseRuntimeConfig(body),
        );

        if (!session) {
          writeJson(res, 404, {
            error: "session_not_found",
            sessionId: sessionRuntimeConfigRoute.sessionId,
          });
          return true;
        }

        writeJson(res, 200, { session });
      } catch (error) {
        writeJson(res, 400, {
          error: "invalid_request",
          message:
            error instanceof Error &&
            error.message === "unsupported_reasoning_effort"
              ? SESSION_REASONING_EFFORT_MESSAGE
              : error instanceof Error &&
                  error.message === "unsupported_permission_mode"
                ? SESSION_PERMISSION_MODE_MESSAGE
              : error instanceof Error
                ? error.message
                : "请求体不是合法 JSON",
        });
      }
      return true;
    }

    const sessionMemoryModeRoute = matchSessionMemoryModeRoute(url);
    if (sessionMemoryModeRoute) {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "请求体不是合法 JSON",
          });
          return true;
        }

        const session = await sessionManager.updateSessionMemoryMode(
          sessionMemoryModeRoute.sessionId,
          parseSessionMemoryMode(body.mode),
        );
        if (!session) {
          writeJson(res, 404, {
            error: "session_not_found",
            sessionId: sessionMemoryModeRoute.sessionId,
          });
          return true;
        }

        writeJson(res, 200, { session });
      } catch (error) {
        if (error instanceof SessionActionUnavailableError) {
          writeSessionActionUnavailable(res, error);
          return true;
        }
        writeJson(res, 400, {
          error: "invalid_memory_mode",
          message: error instanceof Error ? error.message : "更新会话记忆失败",
        });
      }
      return true;
    }

    if (matchDocumentRenderRoute(url)) {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body) || !hasString(body.url)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "需要提供文档 url",
          });
          return true;
        }

        const document = await fetchRenderedDocument(body.url);
        writeJson(res, 200, { document });
      } catch (error) {
        writeJson(res, 422, {
          error: "document_render_failed",
          message: error instanceof Error ? error.message : "文档渲染失败",
        });
      }
      return true;
    }

    const sessionHideRoute = matchSessionHideRoute(url);
    if (sessionHideRoute) {
      const session = sessionManager.hideSession(sessionHideRoute.sessionId);
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionHideRoute.sessionId,
        });
        return true;
      }

      writeJson(res, 200, { session });
      return true;
    }

    const sessionUnhideRoute = matchSessionUnhideRoute(url);
    if (sessionUnhideRoute) {
      const session = sessionManager.unhideSession(sessionUnhideRoute.sessionId);
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionUnhideRoute.sessionId,
        });
        return true;
      }

      writeJson(res, 200, { session });
      return true;
    }

    const sessionPinRoute = matchSessionPinRoute(url);
    if (sessionPinRoute) {
      const session = sessionManager.pinSession(sessionPinRoute.sessionId);
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionPinRoute.sessionId,
        });
        return true;
      }

      writeJson(res, 200, { session });
      return true;
    }

    const sessionUnpinRoute = matchSessionUnpinRoute(url);
    if (sessionUnpinRoute) {
      const session = sessionManager.unpinSession(sessionUnpinRoute.sessionId);
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionUnpinRoute.sessionId,
        });
        return true;
      }

      writeJson(res, 200, { session });
      return true;
    }

    const inputRequestResolveRoute = matchInputRequestResolveRoute(url);
    if (inputRequestResolveRoute) {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body) || !isRecord(body.answers)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "需要提供 answers 对象",
          });
          return true;
        }

        const resolvedRequest = await sessionManager.resolveInputRequest(
          inputRequestResolveRoute.sessionId,
          inputRequestResolveRoute.requestId,
          body.answers as Record<string, string[]>,
          {
            submissionId: body.submissionId as string | undefined,
            skippedQuestionIds: body.skippedQuestionIds,
            continueAfterTurn: body.continueAfterTurn === true,
            cancel: body.cancel === true,
          },
        );

        if (!resolvedRequest) {
          writeJson(res, 404, {
            error: "input_request_not_found",
            sessionId: inputRequestResolveRoute.sessionId,
            requestId: inputRequestResolveRoute.requestId,
          });
          return true;
        }

        writeJson(res, 200, { request: resolvedRequest });
      } catch (error) {
        if (error instanceof InputRequestError) {
          writeJson(res, error.statusCode, { error: error.code, message: error.message });
          return true;
        }
        if (error instanceof SessionActionUnavailableError) {
          writeSessionActionUnavailable(res, error);
          return true;
        }

        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法 JSON",
        });
      }
      return true;
    }

    const approvalResolveRoute = matchApprovalResolveRoute(url);
    if (approvalResolveRoute) {
      try {
        const body = await readJsonBody(req);

        const decision = isRecord(body)
          ? parseApprovalResolveDecision(body.decision)
          : undefined;
        if (!isRecord(body) || !decision) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "需要提供 decision，取值为 approved、rejected 或 always",
          });
          return true;
        }

        const resolvedApproval = await sessionManager.resolveApproval(
          approvalResolveRoute.sessionId,
          approvalResolveRoute.approvalId,
          decision,
          hasString(body.note) ? body.note : undefined,
        );

        if (!resolvedApproval) {
          writeJson(res, 404, {
            error: "approval_not_found",
            sessionId: approvalResolveRoute.sessionId,
            approvalId: approvalResolveRoute.approvalId,
          });
          return true;
        }

        writeJson(res, 200, { approval: resolvedApproval });
      } catch (error) {
        if (error instanceof JsonBodyReadError) {
          writeJson(res, error.code === "request_body_too_large" ? 413 : 400, {
            error: error.code,
            message: error.code === "request_body_too_large"
              ? "请求体过大"
              : "请求体不是合法 JSON",
          });
          return true;
        }
        if (error instanceof SessionActionUnavailableError) {
          writeSessionActionUnavailable(res, error);
          return true;
        }

        if (error instanceof Error && error.message === "此授权请求不支持所选操作") {
          writeJson(res, 409, {
            error: "approval_decision_not_supported",
            message: error.message,
          });
          return true;
        }

        if (error instanceof Error && error.message.includes("授权请求已失效")) {
          writeJson(res, 409, {
            error: "approval_expired",
            message: error.message,
          });
          return true;
        }

        console.warn("[approval-resolve] 授权处理失败", JSON.stringify({
          sessionId: approvalResolveRoute.sessionId,
          approvalId: approvalResolveRoute.approvalId,
          error: error instanceof Error ? error.message : String(error),
        }));

        writeJson(res, 400, {
          error: "approval_resolution_failed",
          message: "授权处理失败，请刷新后重试",
        });
      }
      return true;
    }
  }

  if (method === "PATCH") {
    const sessionDisplayNameRoute = matchSessionDisplayNameRoute(url);
    if (sessionDisplayNameRoute) {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "请求体不是合法 JSON",
          });
          return true;
        }

        const session = sessionManager.updateSessionDisplayName(
          sessionDisplayNameRoute.sessionId,
          hasString(body.displayName) ? body.displayName : undefined,
        );
        if (!session) {
          writeJson(res, 404, {
            error: "session_not_found",
            sessionId: sessionDisplayNameRoute.sessionId,
          });
          return true;
        }

        writeJson(res, 200, { session });
      } catch (error) {
        writeJson(res, 400, {
          error: "invalid_request",
          message:
            error instanceof Error && error.message === "display_name_too_long"
              ? "会话名称最多 80 个字符"
              : error instanceof Error
                ? error.message
                : "请求体不是合法 JSON",
        });
      }
      return true;
    }
  }

  if (method === "DELETE") {
    const sessionIdMatch = url.match(/^\/sessions\/([^/]+)$/);
    if (sessionIdMatch) {
      const sessionId = decodeURIComponent(sessionIdMatch[1]);
      const existingSession = sessionManager.getSessionById(sessionId);
      let deleted = false;
      try {
        await turnFileUndo.deleteSession(sessionId, () => {
          deleted = sessionManager.deleteSession(sessionId);
        });
      } catch (error) {
        const safe = error instanceof TurnFileUndoError
          ? error
          : new TurnFileUndoError("storage_error", 500);
        writeJson(res, safe.status, { error: safe.code, message: safe.message });
        return true;
      }
      if (!deleted) {
        writeJson(res, 404, {
          error: "session_not_found",
          message: "会话不存在，可能已经被删除。",
          sessionId,
        });
        return true;
      }

      persistence.deleteSessionHistory(sessionId);
      void deps.chunkedAttachmentUploadStore.abortSession(sessionId);
      persistence.deleteApprovalsBySession(sessionId);
      persistence.deleteInputRequestsBySession(sessionId);
      deps.feishuConversationStore.deleteBySession(sessionId);
      deps.sessionTokenUsageStore.deleteSession(sessionId);
      persistence.scheduleSessionTokenUsageSave(() => deps.sessionTokenUsageStore.toSnapshot());
      await deps.sessionInsightService.delete(sessionId);
      if (existingSession && sessionTypeOf(existingSession) === "assistant") {
        deps.scheduleAssistantWorkspaceCleanup(sessionId);
      }

      writeJson(res, 200, {
        ok: true,
        sessionId,
      });
      return true;
    }

    const approvalRuleDeleteRoute = matchApprovalRuleDeleteRoute(url);
    if (approvalRuleDeleteRoute) {
      const deleted = sessionManager.deleteApprovalRule(approvalRuleDeleteRoute.ruleId);
      if (!deleted) {
        writeJson(res, 404, {
          error: "approval_rule_not_found",
          message: "自动授权规则不存在，可能已经被删除。",
          ruleId: approvalRuleDeleteRoute.ruleId,
        });
        return true;
      }

      writeJson(res, 200, {
        ok: true,
        ruleId: approvalRuleDeleteRoute.ruleId,
      });
      return true;
    }
  }

  return false;
}
