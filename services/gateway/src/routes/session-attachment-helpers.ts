import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import type { AssistantSessionRuntime } from "../assistant-session-runtime.js";
import {
  assertSessionAttachmentKindAllowed,
  ensurePathInside,
  parseAttachmentMetadataList,
} from "../attachment.js";
import { readAttachmentMultipart } from "../attachment-upload.js";
import {
  sessionTypeOf,
  type RemoteSession,
  type SessionAttachment,
} from "../session.js";
import { validateWorkspaceFileReferences } from "../workspace-file.js";
import { normalizeWorkspacePath } from "../workspace-path.js";

export const MAX_ASSISTANT_CLEANUPS = 2;

export function getSessionAttachmentDirectory(
  session: RemoteSession,
  assistantSessionRuntime: AssistantSessionRuntime,
): string {
  if (sessionTypeOf(session) === "assistant") {
    return assistantSessionRuntime.attachmentDirectory(
      session.id,
      { existingSession: true, persistedWorkspacePath: session.assistantWorkspacePath },
    );
  }
  return path.resolve(
    session.workspacePath,
    ".rcodex",
    "attachments",
    session.id,
  );
}

export function getSessionExecutionWorkspace(
  session: RemoteSession,
  assistantSessionRuntime: AssistantSessionRuntime,
): string {
  return sessionTypeOf(session) === "assistant"
    ? assistantSessionRuntime.workspacePath(
        session.id,
        { existingSession: true, persistedWorkspacePath: session.assistantWorkspacePath },
      )
    : normalizeWorkspacePath(session.workspacePath);
}

export function validateAttachmentsForSession(
  session: RemoteSession,
  value: unknown,
  assistantSessionRuntime: AssistantSessionRuntime,
): SessionAttachment[] {
  const attachments = parseAttachmentMetadataList(value);
  const attachmentDirectory = getSessionAttachmentDirectory(session, assistantSessionRuntime);
  const executionWorkspace = getSessionExecutionWorkspace(session, assistantSessionRuntime);

  for (const attachment of attachments) {
    assertSessionAttachmentKindAllowed(
      sessionTypeOf(session),
      attachment.kind,
    );
    const expectedAbsolutePath = path.resolve(
      executionWorkspace,
      attachment.relativePath,
    );
    if (expectedAbsolutePath !== path.resolve(attachment.absolutePath)) {
      throw new Error("invalid_attachment_path");
    }

    ensurePathInside(attachmentDirectory, expectedAbsolutePath);
    if (
      !attachment.relativePath.includes(`.rcodex/attachments/${session.id}/`)
    ) {
      throw new Error("invalid_attachment_path");
    }

    if (
      attachment.extractedTextRelativePath ||
      attachment.extractedTextAbsolutePath
    ) {
      if (
        !attachment.extractedTextRelativePath ||
        !attachment.extractedTextAbsolutePath
      ) {
        throw new Error("invalid_attachment_path");
      }

      const expectedExtractedPath = path.resolve(
        executionWorkspace,
        attachment.extractedTextRelativePath,
      );
      if (
        expectedExtractedPath !==
        path.resolve(attachment.extractedTextAbsolutePath)
      ) {
        throw new Error("invalid_attachment_path");
      }
      ensurePathInside(attachmentDirectory, expectedExtractedPath);
    }
  }

  return attachments;
}

export async function validateWorkspaceFileReferencesForSession(
  session: RemoteSession,
  references: unknown,
  allowedFilesystemRoots: string[],
) {
  if (sessionTypeOf(session) === "assistant") {
    if (
      references !== undefined
      && (!Array.isArray(references) || references.length > 0)
    ) {
      throw new Error("assistant_workspace_reference_unsupported");
    }
    return [];
  }
  return await validateWorkspaceFileReferences({
    workspacePath: session.workspacePath,
    references,
    allowedFilesystemRoots,
  });
}

export async function readSessionAttachments(
  req: http.IncomingMessage,
  session: RemoteSession,
  assistantSessionRuntime: AssistantSessionRuntime,
): Promise<SessionAttachment[]> {
  const attachmentDirectory = getSessionAttachmentDirectory(session, assistantSessionRuntime);
  if (sessionTypeOf(session) === "assistant") {
    await assistantSessionRuntime.ensureAttachmentDirectory(
      session.id,
      { existingSession: true, persistedWorkspacePath: session.assistantWorkspacePath },
    );
  } else {
    await fs.mkdir(attachmentDirectory, { recursive: true });
  }

  return readAttachmentMultipart(req, session, attachmentDirectory);
}

/** 创建日常助手工作区异步清理队列，限制并发避免集中删目录引发 IO 抖动。 */
export function createAssistantWorkspaceCleanupScheduler(
  assistantSessionRuntime: AssistantSessionRuntime,
) {
  const pendingAssistantCleanups: Array<{ sessionId: string; persistedWorkspacePath?: string }> = [];
  let activeAssistantCleanups = 0;

  function drain(): void {
    while (
      activeAssistantCleanups < MAX_ASSISTANT_CLEANUPS
      && pendingAssistantCleanups.length > 0
    ) {
      const target = pendingAssistantCleanups.shift();
      if (!target) {
        return;
      }
      activeAssistantCleanups += 1;
      void assistantSessionRuntime.removeWorkspace(target.sessionId, {
        existingSession: true,
        persistedWorkspacePath: target.persistedWorkspacePath,
      })
        .catch((error: unknown) => {
          console.warn(
            `[gateway] 日常助手目录清理失败: sessionId=${target.sessionId} error=${error instanceof Error ? error.message : String(error)}`,
          );
        })
        .finally(() => {
          activeAssistantCleanups -= 1;
          drain();
        });
    }
  }

  return function scheduleAssistantWorkspaceCleanup(
    sessionId: string,
    persistedWorkspacePath?: string,
  ): void {
    pendingAssistantCleanups.push({ sessionId, persistedWorkspacePath });
    drain();
  };
}
