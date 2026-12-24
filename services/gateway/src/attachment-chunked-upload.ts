import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import {
  assertAttachmentUploadAllowed,
  assertSessionAttachmentKindAllowed,
  createAttachmentFileName,
  ensurePathInside,
  isInlineImageMimeType,
  MAX_INLINE_ATTACHMENT_BYTES,
  readAttachmentHeaderBytes,
  resolveImageAttachmentMimeType,
  withExtractedOfficeText,
} from "./attachment.js";
import { sessionTypeOf, type RemoteSession, type SessionAttachment } from "./session.js";

export const ATTACHMENT_UPLOAD_DEFAULT_CHUNK_BYTES = 2 * 1024 * 1024;
export const ATTACHMENT_UPLOAD_MAX_CHUNK_BYTES = 2 * 1024 * 1024;
export const ATTACHMENT_UPLOAD_MAX_ACTIVE = 16;
export const ATTACHMENT_UPLOAD_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
export const ATTACHMENT_UPLOAD_MAX_CHUNKS = 4096;

// 覆盖请求读入、分片间空档及最终落盘，避免容量淘汰和过期巡检误删。
const activeUploads = new Map<string, number>();
export function hasAttachmentUpload(id: string) { return activeUploads.has(id); }
export function holdAttachmentUpload(id: string) {
  activeUploads.set(id, (activeUploads.get(id) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const left = activeUploads.get(id)! - 1;
    if (left) activeUploads.set(id, left);
    else activeUploads.delete(id);
  };
}

interface ActiveChunkedUpload {
  release: () => void;
  uploadId: string;
  sessionId: string;
  attachmentId: string;
  safeName: string;
  storedName: string;
  mimeType: string;
  kind: SessionAttachment["kind"];
  declaredSize: number;
  chunkSize: number;
  receivedBytes: number;
  nextIndex: number;
  partPath: string;
  finalPath: string;
  handle: fs.FileHandle;
  idleTimer: NodeJS.Timeout;
  busy: boolean;
}

export class ChunkedAttachmentUploadError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class ChunkedAttachmentUploadStore {
  private readonly uploads = new Map<string, ActiveChunkedUpload>();
  private readonly maxActive: number;
  private readonly idleTimeoutMs: number;

  constructor(options: { maxActive?: number; idleTimeoutMs?: number } = {}) {
    this.maxActive = options.maxActive ?? ATTACHMENT_UPLOAD_MAX_ACTIVE;
    this.idleTimeoutMs = options.idleTimeoutMs ?? ATTACHMENT_UPLOAD_IDLE_TIMEOUT_MS;
  }

  get activeCount(): number {
    return this.uploads.size;
  }

  async initUpload(input: {
    session: RemoteSession;
    directory: string;
    fileName: string;
    mimeType?: string;
    size: number;
    chunkSize?: number;
  }): Promise<{ uploadId: string; chunkSize: number; maxChunkBytes: number }> {
    if (this.uploads.size >= this.maxActive) {
      throw new ChunkedAttachmentUploadError(
        429,
        "attachment_upload_capacity_reached",
        "当前并发分片上传过多，请稍后重试。",
      );
    }
    if (!Number.isSafeInteger(input.size) || input.size < 0) {
      throw new ChunkedAttachmentUploadError(
        400,
        "invalid_attachment_size",
        "文件大小必须是有效的非负整数。",
      );
    }
    const requestedChunk = input.chunkSize ?? ATTACHMENT_UPLOAD_DEFAULT_CHUNK_BYTES;
    const chunkSize = Number.isSafeInteger(requestedChunk) && requestedChunk > 0
      ? Math.min(requestedChunk, ATTACHMENT_UPLOAD_MAX_CHUNK_BYTES)
      : ATTACHMENT_UPLOAD_DEFAULT_CHUNK_BYTES;
    const expectedChunks = input.size === 0 ? 0 : Math.ceil(input.size / chunkSize);
    if (expectedChunks > ATTACHMENT_UPLOAD_MAX_CHUNKS) {
      throw new ChunkedAttachmentUploadError(
        413,
        "attachment_too_many_chunks",
        "文件分片数量超过上限。",
      );
    }

    const originalName = String(input.fileName || "attachment");
    const mimeType = String(input.mimeType || "application/octet-stream").trim() || "application/octet-stream";
    let kind: SessionAttachment["kind"];
    try {
      kind = assertAttachmentUploadAllowed({ originalName, mimeType, size: input.size });
      assertSessionAttachmentKindAllowed(sessionTypeOf(input.session), kind);
    } catch (error) {
      throw new ChunkedAttachmentUploadError(
        400,
        "attachment_upload_failed",
        error instanceof Error ? error.message : "附件上传不被允许。",
      );
    }

    const { id: attachmentId, safeName, storedName } = createAttachmentFileName(originalName);
    const finalPath = path.resolve(input.directory, storedName);
    const partPath = path.resolve(input.directory, `.${storedName}.part`);
    ensurePathInside(input.directory, finalPath);
    ensurePathInside(input.directory, partPath);

    await fs.mkdir(input.directory, { recursive: true });
    const handle = await fs.open(partPath, "wx");
    const uploadId = `up_${randomUUID().replace(/-/g, "")}`;

    const record: ActiveChunkedUpload = {
      uploadId,
      release: holdAttachmentUpload(input.session.id),
      sessionId: input.session.id,
      attachmentId,
      safeName,
      storedName,
      mimeType,
      kind,
      declaredSize: input.size,
      chunkSize,
      receivedBytes: 0,
      nextIndex: 0,
      partPath,
      finalPath,
      handle,
      idleTimer: this.createIdleTimer(uploadId),
      busy: false,
    };
    this.uploads.set(uploadId, record);

    return {
      uploadId,
      chunkSize,
      maxChunkBytes: ATTACHMENT_UPLOAD_MAX_CHUNK_BYTES,
    };
  }

  async writeChunk(input: {
    sessionId: string;
    uploadId: string;
    index: number;
    chunk: Buffer;
  }): Promise<{ uploadId: string; index: number; receivedBytes: number }> {
    const record = this.requireUpload(input.sessionId, input.uploadId);
    if (record.busy) {
      throw new ChunkedAttachmentUploadError(
        409,
        "attachment_upload_busy",
        "同一分片上传必须按顺序串行写入。",
      );
    }
    if (!Number.isSafeInteger(input.index) || input.index !== record.nextIndex) {
      throw new ChunkedAttachmentUploadError(
        409,
        "attachment_chunk_out_of_order",
        `期望分片序号 ${record.nextIndex}，收到 ${input.index}。`,
      );
    }
    if (input.chunk.length > ATTACHMENT_UPLOAD_MAX_CHUNK_BYTES) {
      throw new ChunkedAttachmentUploadError(
        413,
        "attachment_chunk_too_large",
        "单块分片大小超过 2 MiB 上限。",
      );
    }
    if (record.receivedBytes + input.chunk.length > record.declaredSize) {
      throw new ChunkedAttachmentUploadError(
        400,
        "attachment_size_mismatch",
        "分片累计大小超过声明的文件总大小。",
      );
    }

    record.busy = true;
    this.touchIdleTimer(record);
    try {
      if (input.chunk.length > 0) {
        let written = 0;
        while (written < input.chunk.length) {
          const result = await record.handle.write(
            input.chunk,
            written,
            input.chunk.length - written,
            record.receivedBytes + written,
          );
          if (result.bytesWritten <= 0) {
            throw new Error("attachment_chunk_write_stalled");
          }
          written += result.bytesWritten;
        }
      }
      record.receivedBytes += input.chunk.length;
      record.nextIndex += 1;
      this.touchIdleTimer(record);
      return {
        uploadId: record.uploadId,
        index: input.index,
        receivedBytes: record.receivedBytes,
      };
    } finally {
      record.busy = false;
    }
  }

  async completeUpload(input: {
    sessionId: string;
    uploadId: string;
  }): Promise<SessionAttachment> {
    const record = this.requireUpload(input.sessionId, input.uploadId);
    if (record.busy) {
      throw new ChunkedAttachmentUploadError(
        409,
        "attachment_upload_busy",
        "分片仍在写入中，请稍后完成提交。",
      );
    }
    if (record.receivedBytes !== record.declaredSize) {
      throw new ChunkedAttachmentUploadError(
        400,
        "attachment_upload_incomplete",
        `附件尚未传完：已接收 ${record.receivedBytes} / ${record.declaredSize} 字节。`,
      );
    }

    this.uploads.delete(record.uploadId);
    clearTimeout(record.idleTimer);
    try {
      await record.handle.close();
      await fs.rename(record.partPath, record.finalPath);
      const resolvedMimeType = record.kind === "image"
        ? (resolveImageAttachmentMimeType(
          record.safeName,
          record.mimeType,
          await readAttachmentHeaderBytes(record.finalPath),
        ) ?? record.mimeType)
        : record.mimeType;
      const storedKind = (
          record.declaredSize > MAX_INLINE_ATTACHMENT_BYTES
          || (record.kind === "image" && !isInlineImageMimeType(resolvedMimeType))
        )
        ? "file"
        : record.kind;
      const baseAttachment: SessionAttachment = {
        id: record.attachmentId,
        originalName: record.safeName,
        mimeType: resolvedMimeType,
        size: record.declaredSize,
        kind: storedKind,
        absolutePath: record.finalPath,
        relativePath: path.posix.join(".rcodex", "attachments", record.sessionId, record.storedName),
      };
      return await withExtractedOfficeText(baseAttachment);
    } catch (error) {
      await fs.rm(record.partPath, { force: true }).catch(() => {});
      await fs.rm(record.finalPath, { force: true }).catch(() => {});
      throw error;
    } finally { record.release(); }
  }

  async abortUpload(sessionId: string, uploadId: string): Promise<boolean> {
    const record = this.uploads.get(uploadId);
    if (!record || record.sessionId !== sessionId) {
      return false;
    }
    await this.cleanupRecord(record);
    return true;
  }

  async abortSession(sessionId: string): Promise<void> {
    const targets = [...this.uploads.values()].filter((r) => r.sessionId === sessionId);
    await Promise.allSettled(targets.map((r) => this.cleanupRecord(r)));
  }

  async dispose(): Promise<void> {
    const all = [...this.uploads.values()];
    await Promise.allSettled(all.map((r) => this.cleanupRecord(r)));
  }

  private requireUpload(sessionId: string, uploadId: string): ActiveChunkedUpload {
    const record = this.uploads.get(uploadId);
    if (!record || record.sessionId !== sessionId) {
      throw new ChunkedAttachmentUploadError(
        404,
        "attachment_upload_not_found",
        "分片上传会话不存在或已过期。",
      );
    }
    return record;
  }

  private createIdleTimer(uploadId: string): NodeJS.Timeout {
    const timer = setTimeout(() => {
      const record = this.uploads.get(uploadId);
      if (record) {
        void this.cleanupRecord(record);
      }
    }, this.idleTimeoutMs);
    timer.unref?.();
    return timer;
  }

  private touchIdleTimer(record: ActiveChunkedUpload): void {
    clearTimeout(record.idleTimer);
    record.idleTimer = this.createIdleTimer(record.uploadId);
  }

  private async cleanupRecord(record: ActiveChunkedUpload): Promise<void> {
    record.release();
    this.uploads.delete(record.uploadId);
    clearTimeout(record.idleTimer);
    await record.handle.close().catch(() => {});
    await fs.rm(record.partPath, { force: true }).catch(() => {});
  }
}

export async function readBoundedRawBody(
  req: http.IncomingMessage,
  maxBytes: number,
): Promise<Buffer> {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new ChunkedAttachmentUploadError(
      413,
      "attachment_chunk_too_large",
      "单块分片大小超过上限。",
    );
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const raw of req) {
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    total += buf.length;
    if (total > maxBytes) {
      throw new ChunkedAttachmentUploadError(
        413,
        "attachment_chunk_too_large",
        "单块分片大小超过上限。",
      );
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}

export interface ChunkedAttachmentRouteDeps {
  store: ChunkedAttachmentUploadStore;
  getSessionById: (sessionId: string) => RemoteSession | undefined;
  isSessionWorkspaceAllowed: (session: RemoteSession) => boolean;
  prepareAttachmentDirectory: (session: RemoteSession) => Promise<string>;
  readJsonBody: (req: http.IncomingMessage, maxBytes: number) => Promise<unknown>;
}

export async function handleChunkedAttachmentUploadRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  input: { method: string; pathname: string; authorized: boolean },
  deps: ChunkedAttachmentRouteDeps,
): Promise<boolean> {
  const initMatch = input.pathname.match(/^\/sessions\/([^/]+)\/attachments\/uploads$/);
  const chunkMatch = input.pathname.match(
    /^\/sessions\/([^/]+)\/attachments\/uploads\/([^/]+)\/chunks\/(\d+)$/,
  );
  const completeMatch = input.pathname.match(
    /^\/sessions\/([^/]+)\/attachments\/uploads\/([^/]+)\/complete$/,
  );
  const abortMatch = input.pathname.match(
    /^\/sessions\/([^/]+)\/attachments\/uploads\/([^/]+)$/,
  );

  if (!initMatch && !chunkMatch && !completeMatch && !abortMatch) {
    return false;
  }

  const respond = (statusCode: number, body?: unknown) => {
    res.setHeader("Cache-Control", "no-store");
    if (statusCode === 204) {
      res.writeHead(204).end();
      return;
    }
    const payload = Buffer.from(JSON.stringify(body ?? {}), "utf8");
    res.writeHead(statusCode, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(payload.length),
    });
    res.end(payload);
  };

  if (!input.authorized) {
    respond(401, { error: "unauthorized", message: "未授权访问。" });
    return true;
  }

  const rawSessionId = (initMatch ?? chunkMatch ?? completeMatch ?? abortMatch)![1];
  let sessionId: string;
  try {
    sessionId = decodeURIComponent(rawSessionId);
  } catch {
    respond(400, { error: "invalid_request", message: "会话 ID 无效。" });
    return true;
  }

  const session = deps.getSessionById(sessionId);
  if (!session) {
    respond(404, { error: "session_not_found", sessionId });
    return true;
  }
  if (!deps.isSessionWorkspaceAllowed(session)) {
    respond(403, {
      error: "path_not_allowed",
      message: "该会话工作区不在允许访问的目录中，无法保存附件。",
      path: session.workspacePath,
    });
    return true;
  }

  const release = holdAttachmentUpload(sessionId);
  try {
    if (initMatch) {
      if (input.method !== "POST") {
        respond(405, { error: "method_not_allowed", message: "仅支持 POST 初始化分片上传。" });
        return true;
      }
      const body = await deps.readJsonBody(req, 8 * 1024);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        respond(400, { error: "invalid_request", message: "请求体必须是合法 JSON 对象。" });
        return true;
      }
      const record = body as Record<string, unknown>;
      const directory = await deps.prepareAttachmentDirectory(session);
      const created = await deps.store.initUpload({
        session,
        directory,
        fileName: typeof record.fileName === "string" ? record.fileName : "attachment",
        mimeType: typeof record.mimeType === "string" ? record.mimeType : undefined,
        size: Number(record.size),
        chunkSize: record.chunkSize !== undefined ? Number(record.chunkSize) : undefined,
      });
      respond(201, created);
      return true;
    }

    if (chunkMatch) {
      if (input.method !== "PUT") {
        respond(405, { error: "method_not_allowed", message: "仅支持 PUT 上传分片。" });
        return true;
      }
      const uploadId = decodeURIComponent(chunkMatch[2]);
      const index = Number.parseInt(chunkMatch[3], 10);
      const chunk = await readBoundedRawBody(req, ATTACHMENT_UPLOAD_MAX_CHUNK_BYTES);
      const result = await deps.store.writeChunk({ sessionId, uploadId, index, chunk });
      respond(200, result);
      return true;
    }

    if (completeMatch) {
      if (input.method !== "POST") {
        respond(405, { error: "method_not_allowed", message: "仅支持 POST 完成分片上传。" });
        return true;
      }
      const uploadId = decodeURIComponent(completeMatch[2]);
      const attachment = await deps.store.completeUpload({ sessionId, uploadId });
      respond(201, { attachment });
      return true;
    }

    if (abortMatch) {
      if (input.method !== "DELETE") {
        respond(405, { error: "method_not_allowed", message: "仅支持 DELETE 取消分片上传。" });
        return true;
      }
      const uploadId = decodeURIComponent(abortMatch[2]);
      await deps.store.abortUpload(sessionId, uploadId);
      respond(204);
      return true;
    }
  } catch (error) {
    if (error instanceof ChunkedAttachmentUploadError) {
      respond(error.statusCode, { error: error.code, message: error.message });
      return true;
    }
    respond(400, {
      error: "attachment_upload_failed",
      message: error instanceof Error ? error.message : "附件分片上传失败",
    });
    return true;
  } finally { release(); }

  return false;
}
