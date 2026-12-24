import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import path from "node:path";
import type { DirectoryEntry } from "./directory-entry.js";
import type { RemoteSession } from "./session.js";
import { isPathWithinAllowedRoots } from "./workspace-path.js";
import { normalizeWorkspaceRelativePath } from "./workspace-file.js";
import { resolveLinkedFileWorkspace, resolveSessionFileWorkspace, sessionFileWorkspace } from "./session-file-worktree.js";

export const MAX_SESSION_FILE_PREVIEW_BYTES = 10 * 1_048_576;
export const MAX_SESSION_DIRECTORY_ENTRIES = 500;

export interface SessionDirectoryListing {
  path: string;
  parentPath: string | null;
  entries: DirectoryEntry[];
  totalCount: number;
  truncated: boolean;
}

export interface SessionTextFile {
  absolutePath: string;
  relativePath: string;
  displayName: string;
  content: string;
  size: number;
  modifiedAt: string;
}

export interface SessionDownloadFile {
  absolutePath: string;
  relativePath: string;
  displayName: string;
  size: number;
  modifiedAt: string;
  etag: string;
}

export function sessionFileETag(stats: Stats): string {
  // 元数据指纹不扫描文件内容；替换文件或原地修改都会使后续分段的 If-Match 失效。
  const fingerprint = `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}`;
  return `"${createHash("sha256").update(fingerprint).digest("hex")}"`;
}

export interface ResolvedSessionFileLink extends SessionDownloadFile {
  worktreePath?: string;
  line?: number;
  column?: number;
}

export interface ParsedSessionFileLink {
  relativePath: string;
  line?: number;
  column?: number;
}

type SessionFilePathStyle = "posix" | "win32";

function detectSessionFilePathStyle(workspacePath: string): SessionFilePathStyle {
  return /^[A-Za-z]:[\\/]/.test(workspacePath) || workspacePath.startsWith("\\\\")
    ? "win32"
    : "posix";
}

function decodeSessionFileHrefPath(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new Error("session_file_link_invalid");
  }
}

export function parseFileLocationSuffix(value: string): {
  path: string;
  line: number;
  column?: number;
} | undefined {
  const fragmentMatch = value.match(/^(.*)#L([1-9]\d*)(?:C([1-9]\d*))?(?:-L[1-9]\d*(?:C[1-9]\d*)?)?$/i);
  const suffixMatch = fragmentMatch
    ? undefined
    : value.match(/^(.*):([1-9]\d*):([1-9]\d*)$/)
      ?? value.match(/^(.*):([1-9]\d*)(?:-[1-9]\d*)?$/);
  const match = fragmentMatch ?? suffixMatch;
  if (!match || match[1].length === 0) {
    return undefined;
  }
  const line = Number(match[2]);
  const column = match[3] ? Number(match[3]) : undefined;
  if (!Number.isSafeInteger(line) || (column !== undefined && !Number.isSafeInteger(column))) {
    return undefined;
  }
  return { path: match[1], line, column };
}

function toWorkspaceRelativeFilePath(input: {
  workspacePath: string;
  filePath: string;
  pathStyle: SessionFilePathStyle;
}): string {
  const pathApi = input.pathStyle === "win32" ? path.win32 : path.posix;
  const oppositePathApi = input.pathStyle === "win32" ? path.posix : path.win32;
  const normalizedWorkspace = pathApi.resolve(input.workspacePath);
  const filePath = input.filePath.trim();
  if (!filePath || filePath.includes("\0")) {
    throw new Error("session_file_link_invalid");
  }

  if (!pathApi.isAbsolute(filePath) && oppositePathApi.isAbsolute(filePath)) {
    throw new Error("session_file_path_escape");
  }
  if (!pathApi.isAbsolute(filePath)) {
    return normalizeWorkspaceRelativePath(filePath);
  }

  const relativePath = pathApi.relative(normalizedWorkspace, pathApi.resolve(filePath));
  if (
    relativePath === ".."
    || relativePath.startsWith(`..${pathApi.sep}`)
    || pathApi.isAbsolute(relativePath)
  ) {
    throw new Error("session_file_path_escape");
  }
  return normalizeWorkspaceRelativePath(relativePath);
}

/**
 * 将 Markdown href 转成工作区相对路径候选。候选按“真实文件名优先、行号后缀其次”排序，
 * 避免把合法的 `report:12` 文件误当成 report 文件第 12 行。
 */
export function parseSessionFileLinkHref(input: {
  workspacePath: string;
  href: string;
  pathStyle?: SessionFilePathStyle;
}): ParsedSessionFileLink[] {
  const href = input.href.trim();
  if (!href) {
    throw new Error("session_file_link_invalid");
  }
  const pathStyle = input.pathStyle ?? detectSessionFilePathStyle(input.workspacePath);
  const windowsDrivePath = /^[A-Za-z]:[\\/]/.test(href);
  const location = parseFileLocationSuffix(href);
  const schemeMatch = href.match(/^([A-Za-z][A-Za-z\d+.-]*):/);
  if (
    schemeMatch
    && schemeMatch[1].toLowerCase() !== "file"
    && !windowsDrivePath
    && !location
  ) {
    throw new Error("session_file_link_external");
  }

  if (schemeMatch?.[1].toLowerCase() === "file") {
    let fileUrl: URL;
    try {
      fileUrl = new URL(href);
    } catch {
      throw new Error("session_file_link_invalid");
    }
    if (fileUrl.hostname && fileUrl.hostname !== "localhost") {
      throw new Error("session_file_link_invalid");
    }
    let filePath = decodeSessionFileHrefPath(fileUrl.pathname);
    if (pathStyle === "win32" && /^\/[A-Za-z]:\//.test(filePath)) {
      filePath = filePath.slice(1);
    }
    const fragmentLocation = /^#L/i.test(fileUrl.hash) ? parseFileLocationSuffix("file" + fileUrl.hash) : undefined;
    const suffix = !fileUrl.hash && /:[1-9]\d*-[1-9]\d*$/.test(filePath)
      ? parseFileLocationSuffix(filePath) : undefined;
    const relativePath = toWorkspaceRelativeFilePath({
      workspacePath: input.workspacePath,
      filePath,
      pathStyle,
    });
    if (suffix) {
      return [{ relativePath }, {
        relativePath: toWorkspaceRelativeFilePath({ workspacePath: input.workspacePath, filePath: suffix.path, pathStyle }),
        line: suffix.line, column: suffix.column,
      }];
    }
    return fragmentLocation
      ? [{
          relativePath,
          line: fragmentLocation.line,
          column: fragmentLocation.column,
        }]
      : [{ relativePath }];
  }

  const decodedHref = decodeSessionFileHrefPath(href);
  const decodedLocation = parseFileLocationSuffix(decodedHref);
  const candidates: ParsedSessionFileLink[] = [{
    relativePath: toWorkspaceRelativeFilePath({
      workspacePath: input.workspacePath,
      filePath: decodedHref,
      pathStyle,
    }),
  }];
  if (decodedLocation) {
    candidates.push({
      relativePath: toWorkspaceRelativeFilePath({
        workspacePath: input.workspacePath,
        filePath: decodedLocation.path,
        pathStyle,
      }),
      line: decodedLocation.line,
      column: decodedLocation.column,
    });
  }
  return candidates;
}

async function resolveSafeSessionPath(input: {
  workspacePath: string;
  relativePath: string;
  allowRoot?: boolean;
  notFoundCode: string;
}): Promise<{ absolutePath: string; relativePath: string }> {
  const relativePath = normalizeWorkspaceRelativePath(input.relativePath, {
    allowRoot: input.allowRoot,
  });
  const absolutePath = path.resolve(input.workspacePath, relativePath || ".");
  if (!isPathWithinAllowedRoots(absolutePath, [input.workspacePath])) {
    throw new Error("session_file_path_escape");
  }

  // 逐级 lstat，防止工作区内任一级符号链接跳转到未授权目录。
  let currentPath = input.workspacePath;
  for (const segment of relativePath.split("/").filter(Boolean)) {
    currentPath = path.join(currentPath, segment);
    const stats = await fs.lstat(currentPath).catch(() => undefined);
    if (!stats) {
      throw new Error(input.notFoundCode);
    }
    if (stats.isSymbolicLink()) {
      throw new Error("session_file_symlink_not_allowed");
    }
  }

  return { absolutePath, relativePath };
}

export async function listSessionWorkspaceDirectory(input: {
  session: RemoteSession;
  relativePath: string;
  allowedFilesystemRoots: string[];
  worktreePath?: string;
}): Promise<SessionDirectoryListing> {
  const workspacePath = await resolveSessionFileWorkspace(input);
  const resolved = await resolveSafeSessionPath({
    workspacePath,
    relativePath: input.relativePath,
    allowRoot: true,
    notFoundCode: "session_directory_not_found",
  });
  const directoryStats = await fs.lstat(resolved.absolutePath).catch(() => undefined);
  if (!directoryStats?.isDirectory() || directoryStats.isSymbolicLink()) {
    throw new Error("session_directory_not_found");
  }

  const entries = await fs.readdir(resolved.absolutePath, { withFileTypes: true });
  const sortedEntries = entries.sort((left, right) => {
    if (left.isDirectory() !== right.isDirectory()) {
      return left.isDirectory() ? -1 : 1;
    }
    return left.name.localeCompare(right.name);
  });
  const limitedEntries = sortedEntries.slice(0, MAX_SESSION_DIRECTORY_ENTRIES);
  const visibleEntries = await Promise.all(limitedEntries.map(async (entry): Promise<DirectoryEntry | null> => {
    const entryAbsolutePath = path.join(resolved.absolutePath, entry.name);
    const stats = await fs.lstat(entryAbsolutePath).catch(() => undefined);
    if (!stats || stats.isSymbolicLink()) {
      return null;
    }
    const entryRelativePath = path.posix.join(resolved.relativePath, entry.name);
    if (stats.isDirectory()) {
      return {
        name: entry.name,
        path: entryRelativePath,
        type: "directory",
        size: null,
        modifiedAt: stats.mtime.toISOString(),
      } satisfies DirectoryEntry;
    }
    if (!stats.isFile()) {
      return null;
    }
    return {
      name: entry.name,
      path: entryRelativePath,
      type: "file",
      size: stats.size,
      modifiedAt: stats.mtime.toISOString(),
    } satisfies DirectoryEntry;
  }));

  return {
    path: resolved.relativePath,
    parentPath: resolved.relativePath.length === 0
      ? null
      : path.posix.dirname(resolved.relativePath) === "."
        ? ""
        : path.posix.dirname(resolved.relativePath),
    entries: visibleEntries.filter((entry): entry is DirectoryEntry => entry !== null),
    totalCount: entries.length,
    truncated: entries.length > MAX_SESSION_DIRECTORY_ENTRIES,
  };
}

async function resolveRegularSessionFile(input: {
  session: RemoteSession;
  relativePath: string;
  allowedFilesystemRoots: string[];
  worktreePath?: string;
  maxBytes?: number;
  tooLargeCode?: string;
}): Promise<SessionDownloadFile> {
  const workspacePath = await resolveSessionFileWorkspace(input);
  const resolved = await resolveSafeSessionPath({
    workspacePath,
    relativePath: input.relativePath,
    notFoundCode: "session_file_not_found",
  });
  const stats = await fs.lstat(resolved.absolutePath).catch(() => undefined);
  if (!stats?.isFile() || stats.isSymbolicLink()) {
    throw new Error("session_file_not_found");
  }
  if (input.maxBytes !== undefined && stats.size > input.maxBytes) {
    throw new Error(input.tooLargeCode);
  }
  return {
    absolutePath: resolved.absolutePath,
    relativePath: resolved.relativePath,
    displayName: path.posix.basename(resolved.relativePath),
    size: stats.size,
    modifiedAt: stats.mtime.toISOString(),
    etag: sessionFileETag(stats),
  };
}

export async function readSessionTextFile(input: {
  session: RemoteSession;
  relativePath: string;
  allowedFilesystemRoots: string[];
  worktreePath?: string;
}): Promise<SessionTextFile> {
  const file = await resolveRegularSessionFile({
    ...input,
    maxBytes: MAX_SESSION_FILE_PREVIEW_BYTES,
    tooLargeCode: "session_file_preview_too_large",
  });
  const bytes = await fs.readFile(file.absolutePath);
  if (bytes.length > MAX_SESSION_FILE_PREVIEW_BYTES) {
    throw new Error("session_file_preview_too_large");
  }

  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error("session_file_invalid_utf8");
  }

  return { ...file, content, size: bytes.length };
}

export async function resolveSessionDownloadFile(input: {
  session: RemoteSession;
  relativePath: string;
  allowedFilesystemRoots: string[];
  worktreePath?: string;
}): Promise<SessionDownloadFile> {
  return resolveRegularSessionFile(input);
}

export async function resolveSessionFileLink(input: {
  session: RemoteSession;
  href: string;
  allowedFilesystemRoots: string[];
  worktreePath?: string;
}): Promise<ResolvedSessionFileLink> {
  let workspacePath = await resolveSessionFileWorkspace(input);
  let candidates: ParsedSessionFileLink[];
  try {
    candidates = parseSessionFileLinkHref({ workspacePath, href: input.href });
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "session_file_path_escape") throw error;
    const root = path.parse(workspacePath).root;
    const absoluteCandidates = parseSessionFileLinkHref({ workspacePath: root, href: input.href });
    workspacePath = await resolveLinkedFileWorkspace({
      ...input, absolutePath: path.resolve(root, absoluteCandidates[0]!.relativePath),
    });
    candidates = parseSessionFileLinkHref({ workspacePath, href: input.href });
  }
  const worktreePath = workspacePath === sessionFileWorkspace(input) ? undefined : workspacePath;
  let lastNotFoundError: unknown;
  for (const candidate of candidates) {
    try {
      const file = await resolveSessionDownloadFile({
        session: input.session,
        relativePath: candidate.relativePath,
        allowedFilesystemRoots: input.allowedFilesystemRoots,
        worktreePath,
      });
      return {
        ...file,
        ...(worktreePath ? { worktreePath } : {}),
        ...(candidate.line ? { line: candidate.line } : {}),
        ...(candidate.column ? { column: candidate.column } : {}),
      };
    } catch (error) {
      if (error instanceof Error && error.message === "session_file_not_found") {
        lastNotFoundError = error;
        continue;
      }
      throw error;
    }
  }
  throw lastNotFoundError ?? new Error("session_file_not_found");
}
