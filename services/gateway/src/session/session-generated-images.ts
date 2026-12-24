import type { AssistantSessionRuntime } from "../assistant-session-runtime.js";
import type {
  CodexArchiveCursor,
  CodexSessionImportService,
} from "../codex-session-import.js";
import type {
  GeneratedImageCollector,
  GeneratedImageSnapshot,
} from "../generated-image-collector.js";
import {
  MAX_DIRECT_GENERATED_IMAGE_BYTES,
  MAX_GENERATED_IMAGES_PER_TURN,
  parseGeneratedImageBase64,
  persistGeneratedImageResult,
  type GeneratedImageResult,
} from "../generated-image-result.js";
import type { SessionGeneratedImagePayload } from "../protocol.js";
import { sessionTypeOf, type RemoteSession } from "../session.js";
import type { CapturedGeneratedImage } from "./session-manager-types.js";
import { extractTurnId, isRecord } from "./session-payload-helpers.js";
import { getProviderSessionId } from "./session-runtime-config.js";

const GENERATED_IMAGE_ARCHIVE_BYTES_PER_READ = 40 * 1024 * 1024;
const GENERATED_IMAGE_ARCHIVE_MAX_READS = 8;

export interface SessionGeneratedImageDeps {
  importService: CodexSessionImportService;
  generatedImageCollector: GeneratedImageCollector;
  assistantSessionRuntime: AssistantSessionRuntime;
  emitSessionGeneratedImage: (
    payload: SessionGeneratedImagePayload,
    sourceTimestamp?: string,
  ) => void;
}

/**
 * 负责每轮生成图片的基线快照、实时事件落盘、归档回退补采与终态消息 Markdown 附着。
 */
export class SessionGeneratedImageController {
  private readonly snapshots = new Map<string, GeneratedImageSnapshot>();
  private readonly captured = new Map<string, Map<string, CapturedGeneratedImage>>();
  private readonly archiveCursors = new Map<string, CodexArchiveCursor>();

  constructor(private readonly deps: SessionGeneratedImageDeps) {}

  private snapshotKey(sessionId: string, turnId: string): string {
    return `${sessionId}:${turnId}`;
  }

  // 助手会话对外的 workspacePath 为空，实际执行目录在私有运行时目录；
  // 生成图片必须写到与图片代理（session-image.ts）读取一致的目录，否则 Console 显示不出来。
  private workspacePathFor(session: RemoteSession): string {
    return sessionTypeOf(session) === "assistant"
      ? this.deps.assistantSessionRuntime.workspacePath(
          session.id,
          { existingSession: true, persistedWorkspacePath: session.assistantWorkspacePath },
        )
      : session.workspacePath;
  }

  async captureArchiveCursor(providerSessionId: string): Promise<CodexArchiveCursor> {
    try {
      return (
        (await this.deps.importService.captureArchiveCursorByThreadId(
          providerSessionId,
        )) ?? { offset: 0, partialLine: "" }
      );
    } catch {
      // 新 thread 的归档文件可能尚未创建，轮次结束时会从 offset=0 再尝试定位。
      return { offset: 0, partialLine: "" };
    }
  }

  rememberSnapshot(
    sessionId: string,
    turnId: string | undefined,
    snapshot: GeneratedImageSnapshot,
  ): void {
    if (!turnId) {
      return;
    }

    this.snapshots.set(this.snapshotKey(sessionId, turnId), snapshot);
  }

  rememberArchiveCursor(
    sessionId: string,
    turnId: string | undefined,
    cursor: CodexArchiveCursor,
  ): void {
    if (!turnId) {
      return;
    }
    this.archiveCursors.set(this.snapshotKey(sessionId, turnId), cursor);
  }

  forget(sessionId: string, turnId: string | undefined): void {
    if (!turnId) {
      return;
    }

    const key = this.snapshotKey(sessionId, turnId);
    this.snapshots.delete(key);
    this.captured.delete(key);
    this.archiveCursors.delete(key);
  }

  captureEvent(
    session: RemoteSession,
    eventType: string,
    params: Record<string, unknown>,
  ): void {
    if (eventType !== "item/started" && eventType !== "item/completed") {
      return;
    }

    const item = params.item;
    if (!isRecord(item) || item.type !== "imageGeneration") {
      return;
    }

    const turnId = extractTurnId(params) ?? session.activeTurnId;
    if (!turnId) {
      return;
    }

    const result = parseGeneratedImageBase64(item.result);
    if (!result) {
      return;
    }

    this.captureResult(session, turnId, {
      imageId:
        typeof item.id === "string" && item.id.trim()
          ? item.id.trim()
          : result.sha256,
      revisedPrompt:
        typeof item.revisedPrompt === "string" && item.revisedPrompt.trim()
          ? item.revisedPrompt.trim()
          : undefined,
      result,
    });
  }

  captureResult(
    session: RemoteSession,
    turnId: string,
    image: {
      imageId: string;
      revisedPrompt?: string;
      timestamp?: string;
      result: GeneratedImageResult;
    },
  ): void {
    const result = image.result;
    const key = this.snapshotKey(session.id, turnId);
    const captured = this.captured.get(key) ?? new Map<string, CapturedGeneratedImage>();
    if (captured.has(result.sha256)) {
      return;
    }
    if (captured.size >= MAX_GENERATED_IMAGES_PER_TURN) {
      console.warn(
        `[gateway] 会话 ${session.id} 本轮生成图片超过 ${MAX_GENERATED_IMAGES_PER_TURN} 张，已忽略后续图片。`,
      );
      return;
    }

    let relativePath = "";
    let historyAvailable = false;
    try {
      const persisted = persistGeneratedImageResult({
        workspacePath: this.workspacePathFor(session),
        sessionId: session.id,
        result,
      });
      relativePath = persisted.relativePath;
      historyAvailable = true;
      captured.set(result.sha256, {
        sha256: result.sha256,
        relativePath,
      });
    } catch (error) {
      console.warn(
        `[gateway] 生成图片落盘失败 session=${session.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    captured.set(result.sha256, {
      sha256: result.sha256,
      relativePath,
    });
    this.captured.set(key, captured);

    const payload: SessionGeneratedImagePayload = {
      sessionId: session.id,
      turnId,
      imageId: image.imageId,
      sha256: result.sha256,
      mimeType: result.mimeType,
      byteSize: result.byteSize,
      relativePath,
      ...(image.revisedPrompt ? { revisedPrompt: image.revisedPrompt } : {}),
      ...(result.byteSize <= MAX_DIRECT_GENERATED_IMAGE_BYTES
        ? { base64: result.bytes.toString("base64") }
        : {}),
      historyAvailable,
    };
    this.deps.emitSessionGeneratedImage(payload, image.timestamp);
  }

  async captureFromArchive(session: RemoteSession, turnId: string): Promise<void> {
    const key = this.snapshotKey(session.id, turnId);
    let cursor = this.archiveCursors.get(key);
    if (!cursor) {
      this.forget(session.id, turnId);
      return;
    }

    try {
      for (
        let readCount = 0;
        readCount < GENERATED_IMAGE_ARCHIVE_MAX_READS;
        readCount += 1
      ) {
        const increment =
          await this.deps.importService.loadGeneratedImageIncrementByThreadId(
            getProviderSessionId(session),
            {
              ...cursor,
              maxBytes: GENERATED_IMAGE_ARCHIVE_BYTES_PER_READ,
            },
          );
        if (!increment) {
          break;
        }
        cursor = {
          archivePath: increment.archivePath,
          offset: increment.nextOffset,
          partialLine: increment.partialLine,
          discardingOversizedLine: increment.discardingOversizedLine,
        };
        this.archiveCursors.set(key, cursor);

        for (const image of increment.images) {
          if (image.turnId !== turnId) {
            continue;
          }
          this.captureResult(session, turnId, image);
          if ((this.captured.get(key)?.size ?? 0) >= MAX_GENERATED_IMAGES_PER_TURN) {
            break;
          }
        }

        if (
          !increment.hasMore ||
          (this.captured.get(key)?.size ?? 0) >= MAX_GENERATED_IMAGES_PER_TURN
        ) {
          break;
        }
      }
    } catch (error) {
      console.warn(
        `[gateway] 生成图片归档回退读取失败 session=${session.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.forget(session.id, turnId);
    }
  }

  appendToAgentMessage(
    session: RemoteSession,
    eventType: string | undefined,
    jsonPayload: Record<string, unknown>,
  ): Record<string, unknown> {
    if (eventType !== "item/completed") {
      return jsonPayload;
    }

    const item = jsonPayload.item;
    if (
      !isRecord(item) ||
      item.type !== "agentMessage" ||
      typeof item.text !== "string"
    ) {
      return jsonPayload;
    }

    const turnId =
      typeof jsonPayload.turnId === "string"
        ? jsonPayload.turnId
        : session.activeTurnId;
    if (!turnId) {
      return jsonPayload;
    }

    const key = this.snapshotKey(session.id, turnId);
    const snapshot = this.snapshots.get(key);
    const capturedPaths = [...(this.captured.get(key)?.values() ?? [])]
      .map((image) => image.relativePath)
      .filter((relativePath) => relativePath.length > 0);
    if (!snapshot && capturedPaths.length === 0) {
      return jsonPayload;
    }

    const relativePaths = capturedPaths.length > 0
      ? capturedPaths
      : this.deps.generatedImageCollector.collectNewImages({
          sessionId: session.id,
          workspacePath: this.workspacePathFor(session),
          snapshot: snapshot!,
        });
    if (relativePaths.length === 0) {
      return jsonPayload;
    }

    this.snapshots.delete(key);
    this.captured.delete(key);
    const markdownImages = relativePaths
      .map((relativePath, index) => `![生成图片 ${index + 1}](${relativePath})`)
      .join("\n\n");

    return {
      ...jsonPayload,
      item: {
        ...item,
        text: `${item.text.trimEnd()}\n\n${markdownImages}`,
      },
    };
  }
}
