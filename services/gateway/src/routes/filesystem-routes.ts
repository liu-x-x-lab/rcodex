import path from "node:path";
import { handleWorkspaceUpload } from "../workspace-upload.js";
import { UploadError } from "../workspace-upload-path.js";
import {
  listFilesystemDirectory,
  MAX_DIRECTORY_PICKER_ENTRIES,
} from "../directory-listing.js";
import { readJsonBody } from "../http-json-body.js";
import { handleLocalFileOpenRoute } from "../local-file-open.js";
import { streamSessionFileDownload } from "../session-file-download.js";
import {
  listWorkspaceDirectory,
  readWorkspaceFile,
  resolveWorkspaceDownloadFile,
  searchWorkspaceFiles,
} from "../workspace-file.js";
import { handleWorkspaceGitBrowserRoute } from "../workspace-git-browser-route.js";
import {
  handleWorkspaceGitHistoryRoute,
  handleWorkspaceGitRoute,
} from "../workspace-git-route.js";
import { normalizeWorkspacePath } from "../workspace-path.js";
import { writeJson } from "./gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./gateway-route-context.js";

/** 处理工作区 Git 浏览/状态/历史与受控文件系统目录浏览/搜索/读取路由。 */
export async function handleFilesystemRoutes(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
): Promise<boolean> {
  const { req, res, url, requestUrl, pathname, method, authorizedAsUser } = ctx;
  const { allowedFilesystemRoots } = deps;

  if (method === "POST" && pathname === "/filesystem/workspace/upload") {
    if (!authorizedAsUser) {
      writeJson(res, 401, { ok: false, error: "unauthorized", message: "缺少有效认证信息" });
      return true;
    }
    const searchParams = requestUrl.searchParams;
    await handleWorkspaceUpload({
      req, res, searchParams, allowedFilesystemRoots,
      dataDir: path.dirname(deps.taskBotService.store.rootDir),
      resolveRoot: async () => {
        const rootDir = searchParams.get("workspacePath");
        if (!rootDir?.trim()) throw new UploadError(400, "invalid_request", "需要提供工作区目录。");
        return { rootDir };
      },
    });
    return true;
  }

  if (await handleLocalFileOpenRoute({
    req, res, method, pathname, authorized: authorizedAsUser,
    allowLocalAppOpen: deps.config.allowLocalAppOpen,
    service: deps.botGroupService,
    allowedFilesystemRoots,
  })) return true;

  const workspaceGitBrowserRoute = await handleWorkspaceGitBrowserRoute(
    {
      method,
      pathname,
      searchParams: requestUrl.searchParams,
      authorized: authorizedAsUser,
      readBody: () => readJsonBody(req, 8192),
    },
    deps.workspaceGitBrowserService,
  );
  if (workspaceGitBrowserRoute) {
    writeJson(res, workspaceGitBrowserRoute.statusCode, workspaceGitBrowserRoute.body);
    return true;
  }

  const workspaceGitRoute = await handleWorkspaceGitRoute(
    {
      method,
      pathname,
      searchParams: requestUrl.searchParams,
      authorized: authorizedAsUser,
    },
    deps.workspaceGitStatusService,
  );
  if (workspaceGitRoute) {
    writeJson(res, workspaceGitRoute.statusCode, workspaceGitRoute.body);
    return true;
  }

  const workspaceGitHistoryRoute = await handleWorkspaceGitHistoryRoute(
    {
      method,
      pathname,
      searchParams: requestUrl.searchParams,
      authorized: authorizedAsUser,
    },
    deps.workspaceGitHistoryService,
  );
  if (workspaceGitHistoryRoute) {
    writeJson(res, workspaceGitHistoryRoute.statusCode, workspaceGitHistoryRoute.body);
    return true;
  }

  if (method === "GET" && url.startsWith("/filesystem/workspace/list")) {
    try {
      const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
      const workspacePath = parsedUrl.searchParams.get("workspacePath") ?? "";
      const relativePath = parsedUrl.searchParams.get("path") ?? "";
      if (!workspacePath.trim()) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供会话 workspacePath。",
        });
        return true;
      }

      const listing = await listWorkspaceDirectory({
        workspacePath,
        relativePath,
        allowedFilesystemRoots,
      });
      writeJson(res, 200, listing);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "workspace_list_failed";
      const status =
        message === "workspace_not_allowed" ||
        message === "document_path_escape"
          ? 403
          : 400;
      writeJson(res, status, {
        error: message,
        message:
          status === 403
            ? "该会话工作区不在允许访问范围内，或目录路径试图离开当前工作区。"
            : "无法读取当前会话目录，请确认目录存在且路径没有上探。",
      });
    }
    return true;
  }

  if (method === "GET" && url.startsWith("/filesystem/workspace/search")) {
    try {
      const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
      const workspacePath = parsedUrl.searchParams.get("workspacePath") ?? "";
      const query = parsedUrl.searchParams.get("query") ?? "";
      if (!workspacePath.trim()) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供会话 workspacePath。",
        });
        return true;
      }

      const results = await searchWorkspaceFiles({
        workspacePath,
        query,
        allowedFilesystemRoots,
      });
      writeJson(res, 200, { results });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "workspace_search_failed";
      const status = message === "workspace_not_allowed" ? 403 : 400;
      writeJson(res, status, {
        error: message,
        message:
          status === 403
            ? "该会话工作区不在允许访问范围内，无法搜索文件。"
            : "无法搜索当前会话工作区文件。",
      });
    }
    return true;
  }

  if (method === "GET" && url.startsWith("/filesystem/read")) {
    try {
      const parsedUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
      const workspacePath = parsedUrl.searchParams.get("workspacePath") ?? "";
      const relativePath = parsedUrl.searchParams.get("path") ?? "";
      if (!workspacePath.trim() || !relativePath.trim()) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供会话 workspacePath 和相对文件路径。",
        });
        return true;
      }

      const document = await readWorkspaceFile({
        workspacePath,
        relativePath,
        allowedFilesystemRoots,
      });
      writeJson(res, 200, { document });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "workspace_file_read_failed";
      const status =
        message === "workspace_not_allowed" ||
        message === "document_path_escape"
          ? 403
          : message === "document_not_found"
            ? 404
            : 400;
      writeJson(res, status, {
        error: message,
        message:
          status === 403
            ? "该会话工作区不在允许访问范围内，或文件路径试图离开当前工作区。"
            : status === 404
              ? "没有找到可读取的文件。"
              : "无法读取该文件，请确认它位于当前工作区内且没有超过大小限制。",
      });
    }
    return true;
  }

  if ((method === "GET" || method === "HEAD") && pathname === "/filesystem/download") {
    try {
      const workspacePath = requestUrl.searchParams.get("workspacePath") ?? "";
      const relativePath = requestUrl.searchParams.get("path") ?? "";
      if (!workspacePath.trim() || !relativePath.trim()) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供会话 workspacePath 和相对文件路径。",
        });
        return true;
      }

      const file = await resolveWorkspaceDownloadFile({
        workspacePath,
        relativePath,
        allowedFilesystemRoots,
      });
      res.setHeader("X-Content-Type-Options", "nosniff");
      await streamSessionFileDownload(req, res, file);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "workspace_file_download_failed";
      const status =
        message === "workspace_not_allowed" ||
        message === "document_path_escape"
          ? 403
          : message === "document_not_found"
            ? 404
            : message === "document_too_large"
              ? 413
              : 400;
      if (method === "HEAD") {
        res.writeHead(status, { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" });
        res.end();
        return true;
      }
      writeJson(res, status, {
        error: message,
        message:
          status === 403
            ? "该会话工作区不在允许访问范围内，或文件路径试图离开当前工作区。"
            : status === 404
              ? "没有找到可下载的文件。"
              : status === 413
                ? "文件超过 100 MB 下载上限。"
                : "无法下载该文件，请确认路径合法。",
      });
    }
    return true;
  }

  if (method === "GET" && url.startsWith("/filesystem/list")) {
    const rawPath = requestUrl.searchParams.get("path") ?? "/";
    const directoriesOnly = requestUrl.searchParams.get("directoriesOnly") === "1";
    const allowOutsideRoots = pathname === "/filesystem/list" && requestUrl.searchParams.get("allowOutsideRoots") === "1";
    if (allowOutsideRoots && !authorizedAsUser) {
      writeJson(res, 401, { error: "unauthorized", message: "缺少有效认证信息" });
      return true;
    }
    if (allowOutsideRoots && !directoriesOnly) {
      writeJson(res, 400, { error: "invalid_request", message: "仅支持在只列目录模式下浏览授权工作区以外的目录。" });
      return true;
    }
    try {
      if (!path.isAbsolute(rawPath)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "目录查询只支持绝对路径，例如 /home/user/project",
        });
        return true;
      }

      const listing = await listFilesystemDirectory({
        requestedPath: rawPath,
        allowedRoots: allowedFilesystemRoots,
        directoriesOnly,
        allowOutsideRoots,
        limit: MAX_DIRECTORY_PICKER_ENTRIES,
      });
      writeJson(res, 200, listing);
    } catch (error) {
      if (error instanceof Error && error.message === "workspace_not_allowed") {
        writeJson(res, 403, {
          error: "forbidden",
          message: `当前目录不在允许访问的范围内，仅支持访问：${allowedFilesystemRoots.join(", ")}`,
          details: {
            path: normalizeWorkspacePath(rawPath),
            allowedRoots: allowedFilesystemRoots,
          },
        });
        return true;
      }

      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "EACCES" || code === "EPERM") {
        writeJson(res, 403, { error: "forbidden", message: "当前 Gateway 无权访问该目录。" });
      } else if (code === "ENOENT") {
        writeJson(res, 404, { error: "not_found", message: "指定目录不存在。" });
      } else {
        writeJson(res, 400, {
          error: "invalid_request",
          message: code === "ENOTDIR" ? "指定路径不是目录。" : "无法读取该目录，请确认路径存在且当前用户有权限访问。",
          details: { path: rawPath },
        });
      }
    }
    return true;
  }

  return false;
}
