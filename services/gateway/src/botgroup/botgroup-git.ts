import fs from "node:fs/promises";
import path from "node:path";
import { resolveGitRepoRoot } from "../taskbot-worktree.js";
import { WorkspaceGitBrowserService } from "../workspace-git-browser.js";
import { WorkspaceGitError } from "../workspace-git-command.js";
import { WorkspaceGitHistoryService } from "../workspace-git-history.js";
import { WorkspaceGitStatusService } from "../workspace-git-status.js";
import { isPathWithinAllowedRoots } from "../workspace-path.js";
import type { BotGroupAdminRouteRequest, BotGroupRouteResponse } from "./botgroup-route.js";
import type { BotGroupService } from "./botgroup-service.js";
import { assertValidGroupId, BotGroupValidationError } from "./botgroup-types.js";

export interface BotGroupGitRouteOptions {
  allowedFilesystemRoots?: string[];
}

interface CachedGitServices {
  status: WorkspaceGitStatusService;
  history: WorkspaceGitHistoryService;
  browser: WorkspaceGitBrowserService;
}

const READ_ONLY_GIT_ACTIONS = new Set([
  "status",
  "diff",
  "branches",
  "history",
  "commit-files",
  "commit-diff",
]);

const MAX_CACHED_SERVICE_SETS = 32;
const cachedServiceSets = new Map<string, CachedGitServices>();

function getOrCreateGitServices(controlledRoots: string[]): CachedGitServices {
  const key = controlledRoots.join("\0");
  const existing = cachedServiceSets.get(key);
  if (existing) {
    // 刷新 LRU 位置，保持活跃群游标密钥与状态快照缓存稳定。
    cachedServiceSets.delete(key);
    cachedServiceSets.set(key, existing);
    return existing;
  }
  const status = new WorkspaceGitStatusService(controlledRoots);
  const history = new WorkspaceGitHistoryService(controlledRoots);
  const browser = new WorkspaceGitBrowserService(controlledRoots, () => status.invalidate());
  const created = { status, history, browser };
  cachedServiceSets.set(key, created);
  while (cachedServiceSets.size > MAX_CACHED_SERVICE_SETS) {
    const oldestKey = cachedServiceSets.keys().next().value;
    if (!oldestKey) break;
    cachedServiceSets.delete(oldestKey);
  }
  return created;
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

function buildNoGitRepoBody(
  action: string,
  searchParams: URLSearchParams,
): Record<string, unknown> {
  if (action === "status") {
    const offset = Number(searchParams.get("offset") ?? "0") || 0;
    const limit = Number(searchParams.get("limit") ?? "50") || 50;
    return {
      available: false,
      reason: "no_git_repo",
      state: "not-repository",
      repositoryRoot: null,
      branch: null,
      detached: false,
      commit: null,
      counts: { staged: 0, unstaged: 0, untracked: 0 },
      entries: [],
      offset,
      limit,
      readEntryCount: 0,
      hasMore: false,
      nextOffset: null,
      cached: false,
      truncated: false,
    };
  }
  if (action === "history") {
    return {
      available: false,
      reason: "no_git_repo",
      state: "not-repository",
      entries: [],
      hasMore: false,
      nextCursor: null,
      cached: false,
      truncated: false,
      sampledAt: new Date().toISOString(),
    };
  }
  if (action === "branches" || action === "commit-files") {
    return {
      available: false,
      reason: "no_git_repo",
      entries: [],
      hasMore: false,
      nextOffset: null,
      total: 0,
    };
  }
  return {
    available: false,
    reason: "no_git_repo",
    diff: "",
    cursor: 0,
    nextCursor: null,
    totalLines: 0,
    binary: false,
  };
}

function mapWorkspaceGitError(error: unknown): BotGroupRouteResponse {
  if (error instanceof BotGroupValidationError) {
    return {
      status: error.statusCode,
      body: { ok: false, error: error.code, message: error.message },
    };
  }
  const code = error instanceof WorkspaceGitError ? error.code : "workspace_git_failed";
  const messages: Record<string, string> = {
    invalid_workspace_path: "工作区不存在或路径无效。",
    workspace_not_allowed: "工作区、仓库或 Git 元数据不在允许访问范围内。",
    workspace_git_busy: "Git 数据读取繁忙，请稍后重试。",
    workspace_git_timeout: "读取 Git 数据超时，请稍后重试。",
    workspace_git_unavailable: "Gateway 未找到可用的 Git，请安装 Git 后重试。",
    workspace_git_unsafe_config: "仓库包含无法安全读取的 Git 设置，暂不提供只读视图。",
    workspace_git_too_large: "本次 Git 内容超过读取容量，请缩小查看范围。",
    workspace_git_invalid_ref: "分支或提交不存在，请刷新后重试。",
    workspace_git_invalid_path: "文件路径无效。",
    workspace_git_changed: "仓库内容已变化，请刷新后重试。",
    workspace_git_invalid_cursor: "分页游标无效，请刷新后重试。",
    workspace_git_history_expired: "提交记录已过期，请下拉刷新。",
    workspace_git_failed: "无法读取群工作区 Git 数据，请稍后重试。",
  };
  const status = code === "workspace_not_allowed"
    ? 403
    : code === "workspace_git_busy"
      ? 429
      : code === "workspace_git_timeout"
        ? 504
        : code === "workspace_git_history_expired" || code === "workspace_git_changed"
          ? 409
          : code === "workspace_git_too_large"
            ? 413
            : code === "workspace_git_failed" || code === "workspace_git_unavailable" || code === "workspace_git_unsafe_config"
              ? 503
              : 400;
  return {
    status,
    body: { error: code, message: messages[code] ?? "无法读取 Git 数据，请稍后重试。" },
  };
}

/**
 * 协作群工作区极薄只读 Git 代理路由：
 * - 100% 复用 WorkspaceGitStatusService / WorkspaceGitHistoryService / WorkspaceGitBrowserService；
 * - 仅开放 GET `/botgroups/:id/git/{status,diff,branches,history,commit-files,commit-diff}`，严禁写操作；
 * - 动态将群隔离 worktree 与已授权主仓根并入受控 allowedRoots，确保 linked worktree 安全校验通过。
 */
export async function handleBotGroupGitRoute(
  request: BotGroupAdminRouteRequest,
  service: BotGroupService,
  options?: BotGroupGitRouteOptions,
): Promise<BotGroupRouteResponse | undefined> {
  const normalized = normalizeBotGroupPath(request.pathname);
  if (!normalized) return undefined;

  const gitMatch = normalized.match(/^\/botgroups\/([^/]+)\/git\/([^/]+)$/);
  if (!gitMatch) return undefined;

  if (!request.authorized) {
    return { status: 401, body: { ok: false, error: "unauthorized", message: "缺少有效认证信息" } };
  }
  if (request.method !== "GET") {
    return {
      status: 405,
      body: { ok: false, error: "method_not_allowed", message: "群工作区 Git 仅开放只读查询接口" },
    };
  }

  const action = decodeURIComponent(gitMatch[2]!);
  if (!READ_ONLY_GIT_ACTIONS.has(action)) {
    return {
      status: 404,
      body: { ok: false, error: "botgroup_route_not_found", message: "未找到或不支持该群 Git 只读接口" },
    };
  }

  try {
    const groupId = assertValidGroupId(decodeURIComponent(gitMatch[1]!));
    const group = await service.store.getGroup(groupId);
    if (!group) {
      return {
        status: 404,
        body: { ok: false, error: "botgroup_not_found", message: "找不到指定的研发群" },
      };
    }

    const { searchParams } = request;
    const boundWorkspace = group.workspacePath?.trim();
    if (!boundWorkspace) {
      return { status: 200, body: buildNoGitRepoBody(action, searchParams) };
    }

    const resolvedBound = path.resolve(boundWorkspace);
    const allowedRoots = options?.allowedFilesystemRoots;
    if (allowedRoots && allowedRoots.length > 0 && !isPathWithinAllowedRoots(resolvedBound, allowedRoots)) {
      throw new BotGroupValidationError(
        "该群绑定的工作目录不在 Gateway 允许访问范围内",
        "workspace_not_allowed",
        403,
      );
    }

    const activeWorktree = await service.getActiveGroupWorktreePath(group);
    const targetWorkspace = activeWorktree ? path.resolve(activeWorktree) : resolvedBound;
    const repoRoot = await resolveGitRepoRoot(targetWorkspace).catch(() => undefined);
    if (!repoRoot) {
      return { status: 200, body: buildNoGitRepoBody(action, searchParams) };
    }

    // 仅合并群有效工作树与经授权校验的主仓库根，避免 linked worktree 跨目录被拒绝或越权放开未授权目录。
    const rootCandidates = [targetWorkspace, resolvedBound];
    if (activeWorktree) {
      rootCandidates.push(path.resolve(service.store.worktreesDirForGroup(groupId), groupId));
    }
    const resolvedRepoRoot = path.resolve(repoRoot);
    if (!allowedRoots || allowedRoots.length === 0 || isPathWithinAllowedRoots(resolvedRepoRoot, allowedRoots)) {
      rootCandidates.push(resolvedRepoRoot);
    }

    const canonicalRoots = await Promise.all(
      rootCandidates.map((root) => fs.realpath(root).catch(() => path.resolve(root))),
    );
    const controlledRoots = [...new Set(canonicalRoots)].sort();
    const gitServices = getOrCreateGitServices(controlledRoots);

    if (action === "status") {
      const rawOffset = searchParams.get("offset") ?? "0";
      const rawLimit = searchParams.get("limit") ?? "50";
      if (!/^\d{1,10}$/.test(rawOffset) || !/^[1-9]\d{0,9}$/.test(rawLimit)) {
        throw new WorkspaceGitError("invalid_workspace_path");
      }
      const body = await gitServices.status.load({
        workspacePath: targetWorkspace,
        offset: Number(rawOffset),
        limit: Number(rawLimit),
      });
      return { status: 200, body };
    }

    if (action === "history") {
      const limit = searchParams.get("limit") ?? "10";
      const cursor = searchParams.get("cursor") ?? "";
      if (!/^[1-9]\d{0,9}$/.test(limit) || cursor.length > 1024) {
        throw new WorkspaceGitError("workspace_git_invalid_cursor");
      }
      const body = await gitServices.history.load({
        workspacePath: targetWorkspace,
        limit: Number(limit),
        cursor,
      });
      return { status: 200, body };
    }

    const rawOffset = searchParams.get("offset") ?? "0";
    const rawCursor = searchParams.get("cursor") ?? "0";
    if (![rawOffset, rawCursor].every((val) => /^\d{1,10}$/.test(val))) {
      throw new WorkspaceGitError("workspace_git_invalid_cursor");
    }

    if (action === "branches") {
      const query = searchParams.get("query") ?? "";
      if (query.length > 256) throw new WorkspaceGitError("workspace_git_invalid_ref");
      const body = await gitServices.browser.branches(targetWorkspace, query, Number(rawOffset));
      return { status: 200, body };
    }

    if (action === "commit-files") {
      const commit = searchParams.get("commit") ?? "";
      const body = await gitServices.browser.files(targetWorkspace, commit, Number(rawOffset));
      return { status: 200, body };
    }

    const commit = searchParams.get("commit") || undefined;
    if (action === "commit-diff" && !commit) {
      throw new WorkspaceGitError("workspace_git_invalid_ref");
    }
    const body = await gitServices.browser.diff({
      workspacePath: targetWorkspace,
      path: searchParams.get("path") ?? "",
      originalPath: searchParams.get("originalPath") || undefined,
      commit,
      group: action === "commit-diff" ? undefined : (searchParams.get("group") || undefined),
      cursor: Number(rawCursor),
      snapshotId: action === "commit-diff" ? undefined : (searchParams.get("snapshotId") || undefined),
    });
    return { status: 200, body };
  } catch (error) {
    return mapWorkspaceGitError(error);
  }
}
