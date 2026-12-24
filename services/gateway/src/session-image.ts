import fs from "node:fs/promises";
import path from "node:path";
import { sessionTypeOf, type RemoteSession } from "./session.js";
import type { AssistantSessionRuntime } from "./assistant-session-runtime.js";
import { isPathWithinAllowedRoots, normalizeWorkspacePath } from "./workspace-path.js";
import {
  MAX_SESSION_FILE_PREVIEW_BYTES,
  resolveSessionDownloadFile,
  sessionFileETag,
} from "./session-file-access.js";

const IMAGE_MIME_TYPES = new Map<string, string>([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
]);

export interface SessionImageFile {
  absolutePath: string;
  mimeType: string;
  size: number;
  etag: string;
  lastModified: string;
  /** `.rcodex/generated-images/` 与 `.rcodex/attachments/` 属不可变会话图片，允许 30 天强缓存；其余工作区图片按 ETag 弱校验。 */
  immutable: boolean;
}

function isImmutableSessionImageRelativePath(relativePath: string): boolean {
  const normalized = relativePath.replaceAll("\\", "/").replace(/^(?:\.\/)+/, "");
  return (
    normalized.startsWith(".rcodex/generated-images/")
    || normalized.startsWith(".rcodex/attachments/")
  );
}

export async function resolveSessionImageFile(input: {
  session: RemoteSession;
  relativePath: string;
  allowedFilesystemRoots: string[];
  assistantRuntime?: Pick<AssistantSessionRuntime, "workspacePath">;
  worktreePath?: string;
  preview?: boolean;
}): Promise<SessionImageFile> {
  const requestedPath = input.relativePath.trim();
  if (!requestedPath || path.isAbsolute(requestedPath)) {
    throw new Error("invalid_image_path");
  }

  const extension = path.extname(requestedPath).toLowerCase();
  const mimeType = IMAGE_MIME_TYPES.get(extension);
  if (!mimeType) {
    throw new Error("unsupported_image_type");
  }

  // 助手的公开 workspacePath 为空；图片只能在其私有目录解析，不能退回进程目录。
  const assistant = sessionTypeOf(input.session) === "assistant";
  if (assistant && input.worktreePath) throw new Error("workspace_not_allowed");
  const runtimeWorkspace = assistant
    ? input.assistantRuntime?.workspacePath(
        input.session.id,
        { existingSession: true, persistedWorkspacePath: input.session.assistantWorkspacePath },
      )
    : input.session.workspacePath;
  if (!runtimeWorkspace) throw new Error("workspace_not_allowed");
  const workspacePath = normalizeWorkspacePath(runtimeWorkspace);
  if (!assistant && !isPathWithinAllowedRoots(workspacePath, input.allowedFilesystemRoots)) {
    throw new Error("workspace_not_allowed");
  }

  if (!assistant) {
    if (requestedPath.replaceAll("\\", "/").split("/").includes("..")) throw new Error("image_path_escape");
    // 图片和文件阅读统一使用逐级符号链接检查；worktree 范围在每次读取时重新核验。
    const file = await resolveSessionDownloadFile({ ...input, relativePath: requestedPath }).catch((error) => {
      if (error instanceof Error && error.message === "session_file_not_found") throw new Error("image_not_found");
      throw error;
    });
    if (input.preview && file.size > MAX_SESSION_FILE_PREVIEW_BYTES) throw new Error("session_file_preview_too_large");
    return {
      absolutePath: file.absolutePath,
      size: file.size,
      mimeType,
      etag: file.etag,
      lastModified: file.modifiedAt,
      immutable: isImmutableSessionImageRelativePath(requestedPath),
    };
  }

  const absolutePath = normalizeWorkspacePath(path.resolve(workspacePath, requestedPath));
  // 图片代理只服务当前会话工作区内的相对路径，避免 App 侧传入路径上探读取任意文件。
  if (!isPathWithinAllowedRoots(absolutePath, [workspacePath])) {
    throw new Error("image_path_escape");
  }

  const stats = await fs.stat(absolutePath).catch(() => undefined);
  if (!stats || !stats.isFile()) {
    throw new Error("image_not_found");
  }
  if (input.preview && stats.size > MAX_SESSION_FILE_PREVIEW_BYTES) throw new Error("session_file_preview_too_large");

  return {
    absolutePath,
    mimeType,
    size: stats.size,
    etag: sessionFileETag(stats),
    lastModified: stats.mtime.toISOString(),
    immutable: isImmutableSessionImageRelativePath(requestedPath),
  };
}
