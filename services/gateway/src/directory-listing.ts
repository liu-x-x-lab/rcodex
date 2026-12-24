import fs from "node:fs/promises";
import path from "node:path";
import type { DirectoryEntry } from "./directory-entry.js";
import {
  isPathWithinAllowedRoots,
  normalizeWorkspacePath,
} from "./workspace-path.js";

export const MAX_DIRECTORY_PICKER_ENTRIES = 500;

export interface FilesystemDirectoryListing {
  path: string;
  parentPath: string | null;
  isWithinAllowedRoots: boolean;
  entries: DirectoryEntry[];
  truncated: boolean;
  limit: number | null;
}

export async function listFilesystemDirectory(input: {
  requestedPath: string;
  allowedRoots: string[];
  directoriesOnly?: boolean;
  allowOutsideRoots?: boolean;
  limit?: number;
}): Promise<FilesystemDirectoryListing> {
  if (!path.isAbsolute(input.requestedPath)) {
    throw new Error("workspace_path_not_absolute");
  }
  // 调用方即使绕开 HTTP 参数校验，也不能把跨根浏览用于文件模式。
  if (input.allowOutsideRoots === true && input.directoriesOnly !== true) {
    throw new Error("outside_roots_requires_directories_only");
  }

  const resolvedPath = normalizeWorkspacePath(input.requestedPath);
  const isWithinAllowedRoots = isPathWithinAllowedRoots(resolvedPath, input.allowedRoots);
  const browseOutside = input.allowOutsideRoots === true && input.directoriesOnly === true;
  if (!isWithinAllowedRoots && !browseOutside) {
    throw new Error("workspace_not_allowed");
  }

  const directoryEntries = await fs.readdir(resolvedPath, {
    withFileTypes: true,
  });
  const parent = path.dirname(resolvedPath);
  const parentPath = parent !== resolvedPath &&
    (browseOutside || isPathWithinAllowedRoots(parent, input.allowedRoots)) ? parent : null;

  if (input.directoriesOnly) {
    const limit = Math.min(
      MAX_DIRECTORY_PICKER_ENTRIES,
      Math.max(1, Math.trunc(input.limit ?? MAX_DIRECTORY_PICKER_ENTRIES)),
    );
    const directories = directoryEntries.filter((entry) => entry.isDirectory())
      .sort((left, right) => left.name.localeCompare(right.name));
    return {
      path: resolvedPath,
      parentPath,
      isWithinAllowedRoots,
      entries: directories.slice(0, limit).map((entry) => ({
        name: entry.name,
        path: path.join(resolvedPath, entry.name),
        type: "directory",
        size: null,
        modifiedAt: null,
      })),
      truncated: directories.length > limit,
      limit,
    };
  }

  const entries = await Promise.all(
    directoryEntries.sort((left, right) => left.name.localeCompare(right.name)).map(async (entry) => {
      const entryPath = path.join(resolvedPath, entry.name);
      const stats = await fs.stat(entryPath).catch(() => undefined);
      return {
        name: entry.name,
        path: entryPath,
        type: entry.isDirectory() ? "directory" : "file",
        size: stats?.isFile() ? stats.size : null,
        modifiedAt: stats ? stats.mtime.toISOString() : null,
      } satisfies DirectoryEntry;
    }),
  );

  return {
    path: resolvedPath,
    parentPath,
    isWithinAllowedRoots,
    entries,
    truncated: false,
    limit: null,
  };
}

