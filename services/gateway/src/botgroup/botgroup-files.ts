import { imageMetadata, serveImageVariant } from "../image-thumbnail-service.js";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import type { DirectoryEntry } from "../directory-entry.js";
import { JsonBodyReadError, readJsonBody } from "../http-json-body.js";
import { HttpReadBudget } from "../http-read-budget.js";
import {
  MAX_SESSION_DIRECTORY_ENTRIES,
  MAX_SESSION_FILE_PREVIEW_BYTES,
  parseSessionFileLinkHref,
  sessionFileETag,
  type ParsedSessionFileLink,
  type SessionDownloadFile,
} from "../session-file-access.js";
import {
  buildPrivateImageCacheHeaders,
  writeNotModifiedIfMatched,
} from "../http-image-cache.js";
import { streamSessionFileDownload } from "../session-file-download.js";
import { handleWorkspaceUpload } from "../workspace-upload.js";
import { forbidden } from "../workspace-upload-path.js";
import { groupWorktreeRootDir } from "./botgroup-worktree.js";
import { isPathInsideDirectory, isSensitiveReferencedFilePath } from "./botgroup-referenced-file-path.js";
import { normalizeWorkspaceRelativePath, UPLOAD_TEMP_PREFIX } from "../workspace-file.js";
import { isPathWithinAllowedRoots } from "../workspace-path.js";
import { classifyBotGroupFile, decodeBotGroupFileText, type BotGroupFilePreviewKind } from "./botgroup-file-format.js";
import {
  archiveReferencedFile,
  sendReferencedFileContent,
  sendReferencedFileDownload,
} from "./botgroup-referenced-file-transfers.js";
import { openReferencedBotGroupFile, resolveReferencedBotGroupFile } from "./botgroup-referenced-files.js";
import type { BotGroupService } from "./botgroup-service.js";
import {
  assertValidGroupId,
  BotGroupValidationError,
  type BotGroupConfig,
} from "./botgroup-types.js";

export type BotGroupFileScope = "workspace" | "deliverables" | "attachments";
export { classifyBotGroupFile, type BotGroupFilePreviewKind } from "./botgroup-file-format.js";

export interface BotGroupDirectoryListing {
  groupId: string;
  scope: BotGroupFileScope;
  workspaceKind: "bound" | "managed";
  path: string;
  parentPath: string | null;
  entries: Array<
    DirectoryEntry & {
      displayName?: string;
      previewKind?: BotGroupFilePreviewKind;
    }
  >;
  totalCount: number;
  truncated: boolean;
}

export interface ResolvedBotGroupFile extends SessionDownloadFile {
  scope: BotGroupFileScope;
  previewKind: BotGroupFilePreviewKind;
  mimeType: string;
  line?: number;
  column?: number;
}

export interface BotGroupTextFile extends ResolvedBotGroupFile {
  content: string;
}

const referencedPreviewBudget = new HttpReadBudget(4);
const MAX_CONCURRENT_REFERENCED_ARCHIVES = 4;
let activeReferencedArchives = 0;

function normalizeBotGroupPath(pathname: string): string | undefined {
  if (pathname === "/botgroups" || pathname.startsWith("/botgroups/")) {
    return pathname;
  }
  if (pathname === "/api/botgroups" || pathname.startsWith("/api/botgroups/")) {
    return pathname.slice(4);
  }
  return undefined;
}

function writeJsonResponse(res: http.ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

export function parseBotGroupFileScope(raw: string | null): BotGroupFileScope {
  const value = (raw ?? "workspace").trim().toLowerCase();
  if (value === "" || value === "workspace") return "workspace";
  if (value === "deliverables") return "deliverables";
  if (value === "attachments") return "attachments";
  throw new BotGroupValidationError(
    "文件作用域仅支持 workspace、deliverables 或 attachments",
    "botgroup_invalid_file_scope",
    400,
  );
}

/** 还原群附件落盘文件名的原始展示名（剥离 `att_<hex>-` 前缀）。 */
function formatDisplayName(scope: BotGroupFileScope, baseName: string): string {
  if (scope !== "attachments") return baseName;
  const match = baseName.match(/^att_[a-zA-Z0-9_-]{8,64}-(.+)$/);
  return match?.[1] ? match[1] : baseName;
}

function isHiddenInternalAttachmentFile(scope: BotGroupFileScope, entryName: string): boolean {
  if (scope !== "attachments") return false;
  return entryName.endsWith(".meta.json") || entryName.endsWith(".extracted.txt");
}

async function resolveScopeRoot(input: {
  service: BotGroupService;
  groupId: string;
  scope: BotGroupFileScope;
  allowedFilesystemRoots: string[];
  uploading?: boolean;
}): Promise<{ group: BotGroupConfig; rootDir: string; workspaceKind: "bound" | "managed" }> {
  const groupId = assertValidGroupId(input.groupId);
  const group = await input.service.store.getGroup(groupId);
  if (!group) {
    throw new BotGroupValidationError(`找不到研发群 ${groupId}`, "botgroup_not_found", 404);
  }
  if (input.scope === "attachments") {
    return {
      group,
      rootDir: path.resolve(input.service.store.attachmentsDir(group.id)),
      workspaceKind: "managed",
    };
  }
  if (input.scope === "deliverables") {
    return {
      group,
      rootDir: path.resolve(input.service.store.workspaceDir(group.id)),
      workspaceKind: "managed",
    };
  }
  const boundWorkspace = group.workspacePath?.trim();
  if (boundWorkspace) {
    const resolved = path.resolve(boundWorkspace);
    if (!isPathWithinAllowedRoots(resolved, input.allowedFilesystemRoots)) {
      throw new BotGroupValidationError(
        "该群绑定的工作目录不在 Gateway 允许访问范围内",
        "workspace_not_allowed",
        403,
      );
    }
    const activeWorktree = await input.service.getActiveGroupWorktreePath(group);
    if (activeWorktree) {
      if (input.uploading && !isPathInsideDirectory(activeWorktree, groupWorktreeRootDir(input.service.store.worktreesDirForGroup(group.id), group.id))) forbidden();
      return { group, rootDir: path.resolve(activeWorktree), workspaceKind: "bound" };
    }
    // 已绑定 Git 仓的隔离群未就绪时禁止写回主仓；普通非 Git 目录沿用列表的绑定目录。
    if (input.uploading && group.worktreeMode !== "direct") {
      for (let parent = resolved; ; parent = path.dirname(parent)) {
        const marker = await fs.lstat(path.join(parent, ".git")).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
          return undefined;
        });
        if (marker) forbidden();
        if (parent === path.dirname(parent)) break;
      }
    }
    return { group, rootDir: resolved, workspaceKind: "bound" };
  }
  return {
    group,
    rootDir: path.resolve(input.service.store.workspaceDir(group.id)),
    workspaceKind: "managed",
  };
}

/** 逐级校验相对路径与符号链接，彻底阻断路径穿越与软链逃逸。 */
async function resolveSafeGroupPath(input: {
  rootDir: string;
  relativePath: string;
  allowRoot?: boolean;
  notFoundCode: string;
}): Promise<{ absolutePath: string; relativePath: string }> {
  let relativePath: string;
  try {
    relativePath = normalizeWorkspaceRelativePath(input.relativePath, {
      allowRoot: input.allowRoot,
    });
  } catch {
    throw new BotGroupValidationError("文件路径无效或试图离开群目录", "botgroup_file_path_escape", 403);
  }
  const absolutePath = path.resolve(input.rootDir, relativePath || ".");
  if (!isPathWithinAllowedRoots(absolutePath, [input.rootDir])) {
    throw new BotGroupValidationError("文件路径试图离开群目录", "botgroup_file_path_escape", 403);
  }

  let currentPath = input.rootDir;
  for (const segment of relativePath.split("/").filter(Boolean)) {
    currentPath = path.join(currentPath, segment);
    const stats = await fs.lstat(currentPath).catch(() => undefined);
    if (!stats) {
      throw new BotGroupValidationError("找不到指定的文件或目录", input.notFoundCode, 404);
    }
    if (stats.isSymbolicLink()) {
      throw new BotGroupValidationError(
        "安全策略禁止访问符号链接目标",
        "botgroup_file_symlink_not_allowed",
        403,
      );
    }
  }

  return { absolutePath, relativePath };
}

/** 列出 BOT 群指定作用域（工作区/交付目录或群附件）下的目录内容，完全不依赖会话。 */
export async function listBotGroupDirectory(input: {
  service: BotGroupService;
  groupId: string;
  scope: BotGroupFileScope;
  relativePath: string;
  allowedFilesystemRoots: string[];
}): Promise<BotGroupDirectoryListing> {
  const { group, rootDir, workspaceKind } = await resolveScopeRoot(input);
  const rootStats = await fs.lstat(rootDir).catch(() => undefined);
  // 尚未产生文件的新群返回空列表，而非报错阻塞文件面板打开。
  if (!rootStats && !input.relativePath.trim()) {
    return {
      groupId: group.id,
      scope: input.scope,
      workspaceKind,
      path: "",
      parentPath: null,
      entries: [],
      totalCount: 0,
      truncated: false,
    };
  }
  if (!rootStats?.isDirectory() || rootStats.isSymbolicLink()) {
    throw new BotGroupValidationError("群工作目录不存在或不可访问", "botgroup_directory_not_found", 404);
  }

  const resolved = await resolveSafeGroupPath({
    rootDir,
    relativePath: input.relativePath,
    allowRoot: true,
    notFoundCode: "botgroup_directory_not_found",
  });
  const directoryStats = await fs.lstat(resolved.absolutePath).catch(() => undefined);
  if (!directoryStats?.isDirectory() || directoryStats.isSymbolicLink()) {
    throw new BotGroupValidationError("目标目录不存在", "botgroup_directory_not_found", 404);
  }

  const rawEntries = await fs.readdir(resolved.absolutePath, { withFileTypes: true });
  const filteredEntries = rawEntries.filter(
    (entry) => !entry.name.startsWith(UPLOAD_TEMP_PREFIX) && !isHiddenInternalAttachmentFile(input.scope, entry.name),
  );
  const sortedEntries = filteredEntries.sort((left, right) => {
    if (left.isDirectory() !== right.isDirectory()) {
      return left.isDirectory() ? -1 : 1;
    }
    return left.name.localeCompare(right.name, "zh-CN");
  });
  const limited = sortedEntries.slice(0, MAX_SESSION_DIRECTORY_ENTRIES);
  const entries = await Promise.all(
    limited.map(async (entry) => {
      const absPath = path.join(resolved.absolutePath, entry.name);
      const stats = await fs.lstat(absPath).catch(() => undefined);
      if (!stats || stats.isSymbolicLink()) return null;
      const entryRelPath = path.posix.join(resolved.relativePath, entry.name);
      if (stats.isDirectory()) {
        return {
          name: entry.name,
          path: entryRelPath,
          type: "directory" as const,
          size: null,
          modifiedAt: stats.mtime.toISOString(),
        };
      }
      if (!stats.isFile()) return null;
      const displayName = formatDisplayName(input.scope, entry.name);
      const { previewKind } = classifyBotGroupFile(displayName);
      return {
        name: entry.name,
        displayName,
        path: entryRelPath,
        type: "file" as const,
        size: stats.size,
        modifiedAt: stats.mtime.toISOString(),
        previewKind,
      };
    }),
  );

  return {
    groupId: group.id,
    scope: input.scope,
    workspaceKind,
    path: resolved.relativePath,
    parentPath:
      resolved.relativePath.length === 0
        ? null
        : path.posix.dirname(resolved.relativePath) === "."
          ? ""
          : path.posix.dirname(resolved.relativePath),
    entries: entries.filter((item): item is NonNullable<typeof item> => item !== null),
    totalCount: filteredEntries.length,
    truncated: filteredEntries.length > MAX_SESSION_DIRECTORY_ENTRIES,
  };
}

export async function resolveRegularGroupFile(input: {
  service: BotGroupService;
  groupId: string;
  scope: BotGroupFileScope;
  relativePath: string;
  allowedFilesystemRoots: string[];
  maxBytes?: number;
  tooLargeCode?: string;
}): Promise<ResolvedBotGroupFile> {
  const { rootDir } = await resolveScopeRoot(input);
  const resolved = await resolveSafeGroupPath({
    rootDir,
    relativePath: input.relativePath,
    notFoundCode: "botgroup_file_not_found",
  });
  if (isHiddenInternalAttachmentFile(input.scope, path.posix.basename(resolved.relativePath))) {
    throw new BotGroupValidationError("无法访问内部元数据文件", "botgroup_file_not_found", 404);
  }
  if (isSensitiveReferencedFilePath(resolved.relativePath)) {
    throw new BotGroupValidationError("文件不在允许访问范围内", "botgroup_external_forbidden", 403);
  }
  const stats = await fs.lstat(resolved.absolutePath).catch(() => undefined);
  if (!stats?.isFile() || stats.isSymbolicLink()) {
    throw new BotGroupValidationError("找不到指定的文件", "botgroup_file_not_found", 404);
  }
  if (input.maxBytes !== undefined && stats.size > input.maxBytes) {
    throw new BotGroupValidationError(
      "文件超出在线预览体积上限（10 MB），请直接下载查看",
      input.tooLargeCode ?? "botgroup_file_preview_too_large",
      413,
    );
  }
  const displayName = formatDisplayName(input.scope, path.posix.basename(resolved.relativePath));
  const { previewKind, mimeType } = classifyBotGroupFile(displayName);
  return {
    scope: input.scope,
    absolutePath: resolved.absolutePath,
    relativePath: resolved.relativePath,
    displayName,
    size: stats.size,
    modifiedAt: stats.mtime.toISOString(),
    etag: sessionFileETag(stats),
    previewKind,
    mimeType,
  };
}

/** 读取 BOT 群内文本/代码文件内容（严格 UTF-8 与 10 MB 预览上限保护）。 */
export async function readBotGroupTextFile(input: {
  service: BotGroupService;
  groupId: string;
  scope: BotGroupFileScope;
  relativePath: string;
  allowedFilesystemRoots: string[];
}): Promise<BotGroupTextFile> {
  const file = await resolveRegularGroupFile({
    ...input,
    maxBytes: MAX_SESSION_FILE_PREVIEW_BYTES,
    tooLargeCode: "botgroup_file_preview_too_large",
  });
  if (file.previewKind !== "text") {
    throw new BotGroupValidationError(
      "该文件为二进制或媒体文件，请通过下载或图片预览打开",
      "botgroup_file_binary",
      415,
    );
  }
  const bytes = await fs.readFile(file.absolutePath);
  if (bytes.length > MAX_SESSION_FILE_PREVIEW_BYTES) {
    throw new BotGroupValidationError(
      "文件超出在线预览体积上限（10 MB），请直接下载查看",
      "botgroup_file_preview_too_large",
      413,
    );
  }
  return { ...file, content: decodeBotGroupFileText(bytes), size: bytes.length };
}

/** 解析群聊消息里的 file://、绝对路径或相对路径链接，自动匹配群工作区与群附件目录。 */
export async function resolveBotGroupFileLink(input: {
  service: BotGroupService;
  groupId: string;
  href: string;
  allowedFilesystemRoots: string[];
}): Promise<ResolvedBotGroupFile> {
  const trimmedHref = input.href.trim();
  if (!trimmedHref) {
    throw new BotGroupValidationError("文件链接为空", "botgroup_file_link_invalid", 400);
  }

  const scopesToTry: BotGroupFileScope[] = ["workspace", "deliverables", "attachments"];
  let sawEscape = false;
  let sawNotFound = false;

  for (const scope of scopesToTry) {
    let rootDir: string;
    let resolvedGroup: BotGroupConfig;
    try {
      const resolvedRoot = await resolveScopeRoot({
        service: input.service,
        groupId: input.groupId,
        scope,
        allowedFilesystemRoots: input.allowedFilesystemRoots,
      });
      rootDir = resolvedRoot.rootDir;
      resolvedGroup = resolvedRoot.group;
    } catch (error) {
      if (error instanceof BotGroupValidationError && error.code === "botgroup_not_found") {
        throw error;
      }
      continue;
    }

    let candidates: ParsedSessionFileLink[];
    try {
      candidates = parseSessionFileLinkHref({ workspacePath: rootDir, href: trimmedHref });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === "session_file_link_external") {
        throw new BotGroupValidationError("外部网页链接无需通过群文件接口解析", "botgroup_file_link_external", 400);
      }
      if (code === "session_file_path_escape") {
        // 兼容历史消息中指向主仓库绝对路径的链接：当群已启用隔离 worktree 时映射回对应相对路径。
        const boundRoot = scope === "workspace" && resolvedGroup.workspacePath?.trim()
          ? path.resolve(resolvedGroup.workspacePath.trim())
          : undefined;
        if (boundRoot && boundRoot !== rootDir) {
          try {
            candidates = parseSessionFileLinkHref({ workspacePath: boundRoot, href: trimmedHref });
          } catch {
            sawEscape = true;
            continue;
          }
        } else {
          sawEscape = true;
          continue;
        }
      } else {
        throw new BotGroupValidationError("文件链接格式无效", "botgroup_file_link_invalid", 400);
      }
    }

    // 兼容相对链接带有作用域前缀（deliverables 物理目录名为 workspace/，一并兼容剥离）
    const expandedCandidates: ParsedSessionFileLink[] = [...candidates];
    const scopePrefixes = scope === "deliverables" ? ["deliverables/", "workspace/"] : [`${scope}/`];
    for (const item of candidates) {
      for (const prefix of scopePrefixes) {
        if (item.relativePath.startsWith(prefix)) {
          const stripped = item.relativePath.slice(prefix.length);
          if (stripped) {
            expandedCandidates.push({
              ...item,
              relativePath: stripped,
            });
          }
        }
      }
    }

    for (const candidate of expandedCandidates) {
      try {
        const file = await resolveRegularGroupFile({
          service: input.service,
          groupId: input.groupId,
          scope,
          relativePath: candidate.relativePath,
          allowedFilesystemRoots: input.allowedFilesystemRoots,
        });
        return {
          ...file,
          ...(candidate.line ? { line: candidate.line } : {}),
          ...(candidate.column ? { column: candidate.column } : {}),
        };
      } catch (error) {
        if (error instanceof BotGroupValidationError && error.code === "botgroup_file_not_found") {
          sawNotFound = true;
          continue;
        }
        throw error;
      }
    }
  }

  if (sawNotFound) {
    throw new BotGroupValidationError("在当前群目录中找不到该文件", "botgroup_file_not_found", 404);
  }
  if (sawEscape) {
    throw new BotGroupValidationError("该文件不在当前群的工作目录、交付目录或附件目录内", "botgroup_file_path_escape", 403);
  }
  throw new BotGroupValidationError("无法定位该文件", "botgroup_file_not_found", 404);
}

/**
 * 处理不依赖会话的 BOT 群文件浏览、链接解析、文本预览与流式下载路由：
 * - GET /botgroups/:groupId/files?scope=workspace|deliverables|attachments&path=...
 * - GET /botgroups/:groupId/files/resolve?href=...
 * - GET /botgroups/:groupId/files/content?scope=...&path=... 或 ?fileToken=...
 * - GET|HEAD /botgroups/:groupId/files/download?scope=...&path=... 或 ?fileToken=...
 * - POST /botgroups/:groupId/files/upload?scope=workspace|deliverables&path=...
 * - POST /botgroups/:groupId/files/archive-referenced
 */
export async function handleBotGroupFileRoute(input: {
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  authorized: boolean;
  req: http.IncomingMessage;
  res: http.ServerResponse;
  service: BotGroupService;
  allowedFilesystemRoots: string[];
}): Promise<boolean> {
  const normalized = normalizeBotGroupPath(input.pathname);
  if (!normalized) return false;

  const listMatch = normalized.match(/^\/botgroups\/([^/]+)\/files$/);
  const resolveMatch = normalized.match(/^\/botgroups\/([^/]+)\/files\/resolve$/);
  const contentMatch = normalized.match(/^\/botgroups\/([^/]+)\/files\/content$/);
  const downloadMatch = normalized.match(/^\/botgroups\/([^/]+)\/files\/download$/);
  const archiveMatch = normalized.match(/^\/botgroups\/([^/]+)\/files\/archive-referenced$/);
  const uploadMatch = normalized.match(/^\/botgroups\/([^/]+)\/files\/upload$/);
  const fileMatch = listMatch ?? resolveMatch ?? contentMatch ?? downloadMatch ?? archiveMatch ?? uploadMatch;
  if (!fileMatch) return false;

  if (downloadMatch) {
    if (input.method !== "GET" && input.method !== "HEAD") return false;
  } else if (input.method !== (archiveMatch || uploadMatch ? "POST" : "GET")) {
    return false;
  }

  if (!input.authorized) {
    writeJsonResponse(input.res, 401, {
      ok: false,
      error: "unauthorized",
      message: "缺少有效认证信息",
    });
    return true;
  }

  try {
    const groupId = assertValidGroupId(decodeURIComponent(fileMatch[1]));
    const scope = parseBotGroupFileScope(input.searchParams.get("scope"));
    const fileAccess = { store: input.service.store, groupId, allowedFilesystemRoots: input.allowedFilesystemRoots };

    if (uploadMatch) {
      const store = input.service.store;
      const existingGroup = await store.getGroup(groupId);
      await handleWorkspaceUpload({
        ...input, dataDir: existingGroup?.managedDataRoot ?? path.dirname(store.rootDir),
        resolveRoot: async () => {
          const { group, rootDir, workspaceKind } = await resolveScopeRoot({ ...input, groupId, scope, uploading: true });
          if (scope === "attachments" || group.id !== groupId) forbidden();
          if (workspaceKind === "managed") {
            return { rootDir, managedRoot: store.workspaceDir(groupId), createRoot: true };
          }
          if (rootDir !== path.resolve(group.workspacePath!)) {
            return { rootDir, managedRoot: groupWorktreeRootDir(store.worktreesDirForGroup(groupId), groupId) };
          }
          return { rootDir };
        },
      });
      return true;
    }

    if (listMatch) {
      const relativePath = input.searchParams.get("path") ?? "";
      const listing = await listBotGroupDirectory({
        service: input.service,
        groupId,
        scope,
        relativePath,
        allowedFilesystemRoots: input.allowedFilesystemRoots,
      });
      writeJsonResponse(input.res, 200, { ok: true, listing });
      return true;
    }

    if (resolveMatch) {
      const href = input.searchParams.get("href") ?? "";
      try {
        const { absolutePath: _hidden, ...file } = await resolveBotGroupFileLink({
          service: input.service,
          groupId,
          href,
          allowedFilesystemRoots: input.allowedFilesystemRoots,
        });
        writeJsonResponse(input.res, 200, { ok: true, file: { ...file, ...await imageMetadata(_hidden, undefined, file.etag), readonly: false } });
      } catch (error) {
        if (!(error instanceof BotGroupValidationError)
          || (error.code !== "botgroup_file_path_escape" && error.code !== "botgroup_file_not_found")) throw error;
        const file = await resolveReferencedBotGroupFile({ ...fileAccess, href });
        if (!file) throw error;
        writeJsonResponse(input.res, 200, { ok: true, file });
      }
      return true;
    }

    if (archiveMatch) {
      const body = await readJsonBody(input.req, 16 * 1024) as { fileToken?: unknown; targetName?: unknown } | null;
      if (typeof body?.fileToken !== "string") {
        throw new BotGroupValidationError("需要提供文件访问票据", "botgroup_file_token_required", 400);
      }
      if (input.res.destroyed) return true;
      if (activeReferencedArchives >= MAX_CONCURRENT_REFERENCED_ARCHIVES) {
        throw new BotGroupValidationError("归档任务较多，请稍后重试", "botgroup_file_archive_busy", 503);
      }
      activeReferencedArchives += 1;
      try {
        const source = await openReferencedBotGroupFile({ ...fileAccess, fileToken: body.fileToken });
        try {
          const file = await archiveReferencedFile({ ...fileAccess, file: source, targetName: body.targetName });
          writeJsonResponse(input.res, 200, { ok: true, file });
        } finally {
          await source.handle.close();
        }
      } finally {
        activeReferencedArchives -= 1;
      }
      return true;
    }

    const fileToken = input.searchParams.get("fileToken");
    if (fileToken !== null) {
      if (input.searchParams.has("scope") || input.searchParams.has("path")) {
        throw new BotGroupValidationError("文件访问票据不可与群内路径混用", "botgroup_file_token_conflict", 400);
      }
      if (contentMatch && !referencedPreviewBudget.acquire(input.res)) {
        throw new BotGroupValidationError("文件预览请求较多，请稍后重试", "botgroup_file_preview_busy", 503);
      }
      const file = await openReferencedBotGroupFile({ ...fileAccess, fileToken });
      try {
        if (contentMatch) await sendReferencedFileContent(input.res, file);
        else await sendReferencedFileDownload(input.req, input.res, file, input.searchParams, path.dirname(input.service.store.rootDir));
      } finally {
        await file.handle.close();
      }
      return true;
    }

    if (contentMatch) {
      const relativePath = input.searchParams.get("path") ?? "";
      const file = await readBotGroupTextFile({
        service: input.service,
        groupId,
        scope,
        relativePath,
        allowedFilesystemRoots: input.allowedFilesystemRoots,
      });
      input.res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Length": Buffer.byteLength(file.content, "utf8"),
        "Cache-Control": "private, no-store",
        "X-RCodex-File-Path": encodeURIComponent(file.relativePath),
        "X-RCodex-File-Scope": file.scope,
        "Last-Modified": new Date(file.modifiedAt).toUTCString(),
      });
      input.res.end(file.content);
      return true;
    }

    // 流式下载（支持 Range、ETag、防并发篡改；安全图片带 inline=1 时允许内联预览 MIME）
    const relativePath = input.searchParams.get("path") ?? "";
    const inlineRequested = input.searchParams.get("inline") === "1";
    const file = await resolveRegularGroupFile({
      service: input.service,
      groupId,
      scope,
      relativePath,
      allowedFilesystemRoots: input.allowedFilesystemRoots,
    });
    if (input.searchParams.get("variant") === "thumb" && file.previewKind !== "image") {
      throw new BotGroupValidationError("不支持该缩略图格式", "image_variant_unsupported", 415);
    }
    if (inlineRequested && file.previewKind === "image") {
      const handle = await fs.open(file.absolutePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
      try {
        const stats = await handle.stat();
        if (!stats.isFile()) {
          throw new BotGroupValidationError("找不到指定的文件", "botgroup_file_not_found", 404);
        }
        if (sessionFileETag(stats) !== file.etag) {
          throw new BotGroupValidationError("文件已变化，请重新下载", "image_file_changed", 412);
        }
        if (await serveImageVariant(input.req, input.res, input.searchParams,
          { handle, stats, absolutePath: file.absolutePath }, path.dirname(input.service.store.rootDir), scope === "attachments")) return true;
        const fallbackName = file.displayName.replaceAll(/[^A-Za-z0-9._-]/g, "_") || "image";
        const contentDisposition = `inline; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(file.displayName)}`;
        const cacheHeaders = buildPrivateImageCacheHeaders({
          stats,
          immutable: scope === "attachments",
        });
        if (
          writeNotModifiedIfMatched(input.req, input.res, cacheHeaders, {
            "Content-Type": file.mimeType,
            "Content-Disposition": contentDisposition,
          })
        ) {
          return true;
        }
        input.res.writeHead(200, {
          "Content-Type": file.mimeType,
          "Content-Length": stats.size,
          "Content-Disposition": contentDisposition,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": cacheHeaders.cacheControl,
          ETag: cacheHeaders.etag,
          "Last-Modified": cacheHeaders.lastModified,
        });
        if (input.method === "HEAD" || stats.size === 0) {
          input.res.end();
          return true;
        }
        await new Promise<void>((resolve, reject) => {
          const stream = handle.createReadStream({ autoClose: false, highWaterMark: 64 * 1024 });
          stream.on("error", reject);
          input.res.on("close", resolve);
          input.res.on("finish", resolve);
          stream.pipe(input.res);
        });
      } finally {
        await handle.close();
      }
      return true;
    }

    await streamSessionFileDownload(input.req, input.res, file);
    return true;
  } catch (error) {
    if (input.res.headersSent || input.res.destroyed) {
      input.res.destroy();
      return true;
    }
    if (error instanceof BotGroupValidationError) {
      writeJsonResponse(input.res, error.statusCode, {
        ...(error.statusCode >= 400 && error.statusCode < 500 ? error.details : {}),
        ok: false,
        error: error.code,
        message: error.message,
      });
      return true;
    }
    if (error instanceof URIError) {
      writeJsonResponse(input.res, 400, {
        ok: false,
        error: "botgroup_invalid_uri",
        message: "请求路径编码不正确",
      });
      return true;
    }
    if (error instanceof JsonBodyReadError) {
      writeJsonResponse(input.res, error.code === "request_body_too_large" ? 413 : 400, {
        ok: false,
        error: error.code,
        message: "请求正文无效或超出体积上限",
      });
      return true;
    }
    writeJsonResponse(input.res, 500, {
      ok: false,
      error: "botgroup_file_error",
      message: "群文件处理失败",
    });
    return true;
  }
}
