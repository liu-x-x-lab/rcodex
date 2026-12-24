import { createHash } from "node:crypto";
import { parseIncludeRaw } from "../event-payload-filter.js";
import { writeCompressedHistoryJson } from "../history-json-response.js";
import { pipeFileToResponse } from "../http-file-stream.js";
import {
  buildPrivateImageCacheHeaders,
  writeNotModifiedIfMatched,
} from "../http-image-cache.js";
import { readInlineVisualizationFile } from "../inline-visualization-file.js";
import { matchSessionChildRoute } from "../session-child-route.js";
import {
  buildClientSessionEventPage,
  buildClientSessionEventPageAsync,
} from "../session-event-page.js";
import { enrichSessionEventPageWithTurnFiles } from "../session-event-turn-file-metadata.js";
import {
  listSessionWorkspaceDirectory,
  readSessionTextFile,
  resolveSessionDownloadFile,
  resolveSessionFileLink,
} from "../session-file-access.js";
import { streamSessionFileDownload } from "../session-file-download.js";
import { resolveSessionImageFile } from "../session-image.js";
import {
  buildSessionTimelinePage,
  SessionTimelineCursorError,
} from "../session-timeline-page.js";
import { SessionTokenUsageRecoveryBusyError } from "../session-token-usage-recovery.js";
import {
  matchSessionContentRoute,
  matchSessionEventsRoute,
  matchSessionImageRoute,
  matchSessionSubagentEventsRoute,
  matchSessionTimelineRoute,
  parseSessionEventLimit,
  parseSubagentEventLimit,
  writeJson,
} from "./gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./gateway-route-context.js";

/**
 * 处理 `GET /sessions/*` 中内容与流式历史类子路由：
 * timeline、content、files(resolve/content/download/list)、visualizations、images、subagent events、events。
 */
export async function handleSessionContentRoutes(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
): Promise<boolean> {
  const { req, res, url, pathname, method } = ctx;
  if (method !== "GET" || !url.startsWith("/sessions/")) {
    return false;
  }

  const {
    config,
    sessionManager,
    sessionInsightService,
    allowedFilesystemRoots,
    timelineReadBudget,
    eventHistoryReadBudget,
  } = deps;

  const sessionTimelineRoute = matchSessionTimelineRoute(url);
  if (sessionTimelineRoute) {
    if (!timelineReadBudget.acquire(res)) {
      res.setHeader("Retry-After", "1");
      writeJson(res, 429, { error: "timeline_read_busy", message: "会话读取繁忙，请稍后重试。" });
      return true;
    }
    const session = sessionManager.getSessionById(sessionTimelineRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: sessionTimelineRoute.sessionId,
      });
      return true;
    }
    const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const rawLimit = Number.parseInt(parsedUrl.searchParams.get("limit") ?? "", 10);
    const rawCursor = parsedUrl.searchParams.get("cursor") ?? undefined;
    const rawBeforeParam = parsedUrl.searchParams.get("beforeSequence");
    const rawAfterParam = parsedUrl.searchParams.get("afterSequence");
    try {
      const hasAfterParam = rawAfterParam !== null && rawAfterParam.trim() !== "";
      const hasBeforeParam = rawBeforeParam !== null && rawBeforeParam.trim() !== "";
      let afterSequence: number | undefined;
      if (hasAfterParam) {
        if (rawCursor?.trim() || hasBeforeParam) {
          throw new SessionTimelineCursorError();
        }
        const parsedAfter = Number(rawAfterParam);
        if (!Number.isInteger(parsedAfter) || parsedAfter < 0) {
          throw new SessionTimelineCursorError();
        }
        afterSequence = parsedAfter;
      }

      const page = buildSessionTimelinePage({
        sessionId: sessionTimelineRoute.sessionId,
        secret: config.authToken,
        limit: Number.isFinite(rawLimit) ? rawLimit : undefined,
        cursor: rawCursor,
        beforeSequence: Number(rawBeforeParam) || undefined,
        afterSequence,
        latestSequence: sessionManager.getAgentTimelineSequence(sessionTimelineRoute.sessionId),
        loadLatest: (limit) => sessionManager.listAgentTimelineItems(
          sessionTimelineRoute.sessionId,
          limit,
        ),
        loadBefore: (beforeSequence, limit) =>
          sessionManager.listAgentTimelineItems(
            sessionTimelineRoute.sessionId,
            limit,
            beforeSequence,
          ),
        loadAfter: (afterSeq, limit) =>
          sessionManager.listAgentTimelineItemsAfter(
            sessionTimelineRoute.sessionId,
            afterSeq,
            limit,
          ),
        hasEarlier: (beforeSequence) =>
          sessionManager.listAgentTimelineItems(sessionTimelineRoute.sessionId, 1, beforeSequence).length > 0,
      });
      const pageTurnIds = new Set(page.items.map((item) => item.turnId).filter(Boolean));
      [page.turnFileCounts, page.turnFileChanges] = await Promise.all([
        sessionInsightService.getTurnFileCounts(session, pageTurnIds),
        sessionInsightService.getTurnFileChanges(session, pageTurnIds),
      ]);
      res.setHeader("Cache-Control", "private, no-store");
      writeJson(res, 200, page);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("agent_timeline_migration_")) {
        res.setHeader("Retry-After", "5");
        writeJson(res, 503, {
          error: error.message,
          message: error.message === "agent_timeline_migration_pending"
            ? "正在准备会话历史，请稍后重试。"
            : "会话历史准备未完成，请稍后重试或检查服务状态。",
        });
        return true;
      }
      if (error instanceof SessionTimelineCursorError) {
        writeJson(res, 400, {
          error: error.message,
          message: "时间线游标无效或已不属于当前会话，请重新加载。",
        });
        return true;
      }
      throw error;
    }
    return true;
  }

  const sessionContentRoute = matchSessionContentRoute(url);
  if (sessionContentRoute) {
    if (!timelineReadBudget.acquire(res)) {
      res.setHeader("Retry-After", "1");
      writeJson(res, 429, { error: "content_read_busy", message: "内容读取繁忙，请稍后重试。" });
      return true;
    }
    const session = sessionManager.getSessionById(sessionContentRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: sessionContentRoute.sessionId,
      });
      return true;
    }
    try {
      if (sessionContentRoute.download) {
        const content = await sessionManager.readAllRetainedAgentContent(
          sessionContentRoute.sessionId,
          sessionContentRoute.contentRef,
        );
        const payload = Buffer.from(content.text, "utf8");
        const fallbackName = `agent-content-${createHash("sha256")
          .update(sessionContentRoute.contentRef)
          .digest("hex")
          .slice(0, 12)}.txt`;
        res.writeHead(200, {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Length": payload.length,
          "Content-Disposition": `attachment; filename="${fallbackName}"`,
          "Cache-Control": "private, no-store",
          "X-RCodex-Content-Total-Bytes": content.totalBytes,
          "X-RCodex-Content-Retained-Bytes": content.retainedBytes,
          "X-RCodex-Content-Omitted-Bytes": content.omittedBytes,
        });
        res.end(payload);
        return true;
      }
      const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
      const offset = Number.parseInt(parsedUrl.searchParams.get("offset") ?? "0", 10);
      const limit = Number.parseInt(parsedUrl.searchParams.get("limit") ?? "", 10);
      const content = await sessionManager.readAgentContent(
        sessionContentRoute.sessionId,
        sessionContentRoute.contentRef,
        Number.isFinite(offset) ? offset : 0,
        Number.isFinite(limit) ? limit : undefined,
      );
      res.setHeader("Cache-Control", "private, no-store");
      writeJson(res, 200, { content });
    } catch (error) {
      const message = error instanceof Error ? error.message : "agent_content_read_failed";
      const status = message === "agent_content_not_found"
        ? 404
        : message === "agent_content_store_unavailable"
          ? 503
          : 400;
      writeJson(res, status, {
        error: message,
        message: status === 404
          ? "该完整内容已不存在或已随会话清理。"
          : status === 503
            ? "当前 Gateway 尚未启用完整内容读取。"
            : "完整内容读取参数无效。",
      });
    }
    return true;
  }

  const sessionFileResolveRoute = matchSessionChildRoute(url, "/files/resolve");
  const sessionFileContentRoute = matchSessionChildRoute(url, "/files/content");
  const sessionFileDownloadRoute = matchSessionChildRoute(url, "/files/download");
  const sessionFilesRoute = matchSessionChildRoute(url, "/files");
  const sessionFileRoute = sessionFileResolveRoute
    ?? sessionFileContentRoute
    ?? sessionFileDownloadRoute
    ?? sessionFilesRoute;
  if (sessionFileRoute) {
    const session = sessionManager.getSessionById(sessionFileRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: sessionFileRoute.sessionId,
      });
      return true;
    }

    const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const relativePath = parsedUrl.searchParams.get("path") ?? "";
    const worktreePath = parsedUrl.searchParams.get("worktreePath") || undefined;
    try {
      if (sessionFileResolveRoute) {
        const file = await resolveSessionFileLink({
          session,
          worktreePath,
          href: parsedUrl.searchParams.get("href") ?? "",
          allowedFilesystemRoots,
        });
        const { absolutePath: _absolutePath, ...publicFile } = file;
        res.setHeader("Cache-Control", "private, no-store");
        writeJson(res, 200, { file: publicFile });
        return true;
      }

      if (sessionFileContentRoute) {
        const file = await readSessionTextFile({
          session,
          worktreePath,
          relativePath,
          allowedFilesystemRoots,
        });
        res.writeHead(200, {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Length": file.size,
          "Cache-Control": "private, no-store",
          "X-RCodex-File-Path": encodeURIComponent(file.relativePath),
          "Last-Modified": new Date(file.modifiedAt).toUTCString(),
        });
        res.end(file.content);
        return true;
      }

      if (sessionFileDownloadRoute) {
        const file = await resolveSessionDownloadFile({
          session,
          worktreePath,
          relativePath,
          allowedFilesystemRoots,
        });
        await streamSessionFileDownload(req, res, file);
        return true;
      }

      const listing = await listSessionWorkspaceDirectory({
        session,
        worktreePath,
        relativePath,
        allowedFilesystemRoots,
      });
      res.setHeader("Cache-Control", "private, no-store");
      writeJson(res, 200, { listing });
    } catch (error) {
      const message = error instanceof Error ? error.message : "session_file_read_failed";
      if (res.headersSent || res.destroyed) {
        res.destroy();
        return true;
      }
      const status = message === "workspace_not_allowed"
        || message === "session_file_path_escape"
        || message === "session_file_symlink_not_allowed"
        ? 403
        : message === "session_file_not_found"
          || message === "session_directory_not_found"
          ? 404
          : message === "session_file_preview_too_large"
            ? 413
            : message === "session_file_invalid_utf8"
              ? 422
              : 400;
      writeJson(res, status, {
        error: message,
        message: status === 403
          ? "该文件不在可访问的工作区或已登记 worktree 内，或路径包含符号链接。"
          : status === 404
            ? "没有找到该文件或目录。"
            : status === 413
              ? "文件超过 10 MiB，无法预览，但仍可尝试下载。"
              : status === 422
                ? "该文件不是有效的 UTF-8 文本，无法作为代码预览。"
                : "文件路径无效，无法访问。",
      });
    }
    return true;
  }

  const sessionVisualizationRoute = matchSessionChildRoute(url, "/visualizations");
  if (sessionVisualizationRoute) {
    const session = sessionManager.getSessionById(sessionVisualizationRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: sessionVisualizationRoute.sessionId,
      });
      return true;
    }

    try {
      const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
      const visualization = await readInlineVisualizationFile({
        session,
        relativePath: parsedUrl.searchParams.get("path") ?? "",
        allowedFilesystemRoots,
      });
      res.setHeader("Cache-Control", "private, no-store");
      writeJson(res, 200, { visualization });
    } catch (error) {
      const message = error instanceof Error ? error.message : "visualization_read_failed";
      const status =
        message === "workspace_not_allowed" ||
        message === "visualization_path_escape" ||
        message === "visualization_symlink_not_allowed"
          ? 403
          : message === "visualization_not_found"
            ? 404
            : message === "visualization_too_large"
              ? 413
              : 400;
      writeJson(res, status, {
        error: message,
        message:
          status === 403
            ? "该可视化文件不在当前会话工作区内，无法预览。"
            : status === 404
              ? "没有找到可预览的 HTML 文件。"
              : status === 413
                ? "可视化文件超过 4 MiB，无法预览。"
                : "无法预览该文件，仅支持当前工作区内的 UTF-8 HTML 文件。",
      });
    }
    return true;
  }

  const sessionImageRoute = matchSessionImageRoute(pathname);
  if (sessionImageRoute) {
    const session = sessionManager.getSessionById(sessionImageRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: sessionImageRoute.sessionId,
      });
      return true;
    }

    try {
      const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
      const image = await resolveSessionImageFile({
        session,
        worktreePath: parsedUrl.searchParams.get("worktreePath") || undefined,
        preview: parsedUrl.searchParams.get("preview") === "1",
        relativePath: parsedUrl.searchParams.get("path") ?? "",
        allowedFilesystemRoots,
        assistantRuntime: deps.assistantSessionRuntime,
      });

      const cacheHeaders = buildPrivateImageCacheHeaders({
        etag: image.etag,
        lastModified: image.lastModified,
        immutable: image.immutable,
      });
      if (
        writeNotModifiedIfMatched(req, res, cacheHeaders, {
          "Content-Type": image.mimeType,
        })
      ) {
        return true;
      }

      res.writeHead(200, {
        "Content-Type": image.mimeType,
        "Content-Length": image.size,
        "Cache-Control": cacheHeaders.cacheControl,
        ETag: cacheHeaders.etag,
        "Last-Modified": cacheHeaders.lastModified,
        "X-Content-Type-Options": "nosniff",
      });

      await pipeFileToResponse(image.absolutePath, res);
    } catch (error) {
      // 响应头已发出（读文件中途失败）时无法再改状态码，只能断开连接让客户端感知失败。
      if (res.headersSent) {
        res.destroy();
        return true;
      }
      const message = error instanceof Error ? error.message : "image_read_failed";
      const status =
        message === "workspace_not_allowed" || message === "image_path_escape"
          || message === "session_file_path_escape" || message === "session_file_symlink_not_allowed"
          ? 403
          : message === "image_not_found"
            ? 404
            : message === "session_file_preview_too_large" ? 413 : 400;
      writeJson(res, status, {
        error: message,
        message:
          status === 403
            ? "该图片不在可访问的工作区或已登记 worktree 内，或路径包含符号链接。"
            : status === 404
              ? "没有找到可预览的图片文件。"
              : status === 413
                ? "图片超过 10 MiB，无法直接预览。请在文件阅读器中下载。"
                : "无法预览该图片，仅支持 png、jpg、jpeg、gif、webp 文件。",
      });
    }
    return true;
  }

  const sessionSubagentEventsRoute = matchSessionSubagentEventsRoute(url);
  if (sessionSubagentEventsRoute) {
    const session = sessionManager.getSessionById(sessionSubagentEventsRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: sessionSubagentEventsRoute.sessionId,
      });
      return true;
    }

    const agent = sessionManager.getSessionSubagentByThreadId(
      sessionSubagentEventsRoute.sessionId,
      sessionSubagentEventsRoute.threadId,
    );
    if (!agent) {
      writeJson(res, 404, { error: "subagent_not_found" });
      return true;
    }

    const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const limit = parseSubagentEventLimit(parsedUrl.searchParams.get("limit"));
    const beforeCursor = (parsedUrl.searchParams.get("before") ?? "").trim();
    const afterCursor = (parsedUrl.searchParams.get("after") ?? "").trim();
    const direction = beforeCursor ? "before" : afterCursor ? "after" : "latest";
    const eventPage = buildClientSessionEventPage({
      includeRaw: false,
      limit,
      direction,
      cursor: beforeCursor || afterCursor || undefined,
      hasEarlierEntries:
        direction === "after"
          ? undefined
          : (beforeTimestamp) =>
              sessionManager.listRecentSessionSubagentEventsBefore(
                sessionSubagentEventsRoute.sessionId,
                sessionSubagentEventsRoute.threadId,
                1,
                beforeTimestamp,
              ).length > 0,
      loadEntries: (maxEntries, cursor) => {
        if (direction === "before") {
          return sessionManager.listRecentSessionSubagentEventsBefore(
            sessionSubagentEventsRoute.sessionId,
            sessionSubagentEventsRoute.threadId,
            maxEntries,
            cursor ?? beforeCursor,
          );
        }
        if (direction === "after") {
          return sessionManager.listRecentSessionSubagentEventsAfter(
            sessionSubagentEventsRoute.sessionId,
            sessionSubagentEventsRoute.threadId,
            maxEntries,
            cursor ?? afterCursor,
          );
        }
        return sessionManager.listRecentSessionSubagentEvents(
          sessionSubagentEventsRoute.sessionId,
          sessionSubagentEventsRoute.threadId,
          maxEntries,
        );
      },
    });

    writeJson(res, 200, {
      agent,
      events: eventPage.events,
      hasMore: eventPage.hasMore,
      nextBefore: eventPage.nextBefore,
      nextAfter: eventPage.nextAfter,
      ...(eventPage.nextAfterCursor ? { nextAfterCursor: eventPage.nextAfterCursor } : {}),
    });
    return true;
  }

  const sessionEventsRoute = matchSessionEventsRoute(url);
  if (sessionEventsRoute) {
    if (!eventHistoryReadBudget.acquire(res)) {
      res.setHeader("Retry-After", "1");
      writeJson(res, 429, { error: "event_history_read_busy", message: "会话读取繁忙，请稍后重试。" });
      return true;
    }
    const session = sessionManager.getSessionById(sessionEventsRoute.sessionId);
    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId: sessionEventsRoute.sessionId,
      });
      return true;
    }

    const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const includeRaw = parseIncludeRaw(parsedUrl.searchParams.get("includeRaw"), false);
    const includeAgentTimeline = parseIncludeRaw(
      parsedUrl.searchParams.get("agentTimeline"),
      false,
    );
    const limit = parseSessionEventLimit(parsedUrl.searchParams.get("limit"));
    const beforeCursor = (parsedUrl.searchParams.get("before") ?? "").trim();
    const afterCursor = (parsedUrl.searchParams.get("after") ?? "").trim();
    const eventPageDirection =
      beforeCursor.length > 0
        ? "before"
        : afterCursor.length > 0
          ? "after"
          : "latest";
    const eventPage = await buildClientSessionEventPageAsync({
      includeRaw,
      includeAgentTimeline,
      hasMaterializedTimelineItem: includeRaw
        ? undefined
        : (itemId) => sessionManager.hasMaterializedAgentTimelineItem(
            sessionEventsRoute.sessionId,
            itemId,
          ),
      limit,
      direction: eventPageDirection,
      cursor: beforeCursor || afterCursor || undefined,
      loadSnapshot: (maxEntries) => sessionManager.listSessionEventSnapshot(
        sessionEventsRoute.sessionId,
        maxEntries,
        eventPageDirection === "before"
          ? { before: beforeCursor }
          : eventPageDirection === "after" ? { after: afterCursor } : {},
      ),
    });
    const enrichedEventPage = await enrichSessionEventPageWithTurnFiles(
      eventPage,
      {
        getTurnFileCounts: (turnIds) =>
          sessionInsightService.getTurnFileCounts(session, turnIds),
        getTurnFileChanges: (turnIds) =>
          sessionInsightService.getTurnFileChanges(session, turnIds),
      },
    );
    let tokenUsage;
    try {
      tokenUsage = await deps.sessionTokenUsageRecovery.get(sessionEventsRoute.sessionId);
    } catch (error) {
      if (!(error instanceof SessionTokenUsageRecoveryBusyError)) throw error;
      res.setHeader("Retry-After", "1");
      writeJson(res, 429, { error: "event_history_read_busy", message: "会话读取繁忙，请稍后重试。" });
      return true;
    }

    await writeCompressedHistoryJson(req, res, {
      ...enrichedEventPage,
      tokenUsage,
    });
    return true;
  }

  return false;
}
