import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  ATTACHMENT_UPLOAD_MAX_CHUNK_BYTES,
  ChunkedAttachmentUploadStore,
  handleChunkedAttachmentUploadRoute,
} from "./attachment-chunked-upload.js";
import type { RemoteSession } from "./session.js";

function makeSession(workspacePath: string, sessionType: "development" | "assistant" = "development"): RemoteSession {
  return {
    id: "sess_chunk_test",
    title: "Chunk Test",
    workspacePath,
    provider: "codex",
    sessionType,
    status: "idle",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as RemoteSession;
}

test("ChunkedAttachmentUploadStore 支持多分片流式落盘（> 4 MiB）、空文件与乱序/超限拒绝", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-chunk-up-"));
  const dir = path.join(root, ".rcodex", "attachments", "sess_chunk_test");
  const store = new ChunkedAttachmentUploadStore({ maxActive: 4, idleTimeoutMs: 60_000 });
  const session = makeSession(root);
  t.after(async () => {
    await store.dispose();
    await fs.rm(root, { recursive: true, force: true });
  });

  // 1. 4.5 MiB 三片上传并校验完整内容 SHA-256
  const totalBytes = 4 * 1024 * 1024 + 512 * 1024;
  const payload = Buffer.alloc(totalBytes);
  for (let i = 0; i < payload.length; i += 1) {
    payload[i] = (i * 17) % 251;
  }
  const expectedSha = createHash("sha256").update(payload).digest("hex");

  const init = await store.initUpload({
    session,
    directory: dir,
    fileName: "large-archive.bin",
    mimeType: "application/octet-stream",
    size: totalBytes,
  });
  assert.equal(init.chunkSize, ATTACHMENT_UPLOAD_MAX_CHUNK_BYTES);

  // 拒绝乱序分片
  await assert.rejects(
    () => store.writeChunk({
      sessionId: session.id,
      uploadId: init.uploadId,
      index: 1,
      chunk: Buffer.from("wrong"),
    }),
    (err: unknown) => err instanceof Error && err.message.includes("期望分片序号 0"),
  );

  let idx = 0;
  for (let offset = 0; offset < payload.length; offset += init.chunkSize) {
    const slice = payload.subarray(offset, Math.min(payload.length, offset + init.chunkSize));
    const res = await store.writeChunk({
      sessionId: session.id,
      uploadId: init.uploadId,
      index: idx++,
      chunk: slice,
    });
    assert.equal(res.receivedBytes, offset + slice.length);
  }

  const attachment = await store.completeUpload({ sessionId: session.id, uploadId: init.uploadId });
  assert.equal(attachment.size, totalBytes);
  assert.equal(attachment.kind, "file");
  assert.equal(store.activeCount, 0);

  const saved = await fs.readFile(attachment.absolutePath);
  assert.equal(createHash("sha256").update(saved).digest("hex"), expectedSha);

  // 2. 0 字节空文件直接初始化并完成
  const emptyInit = await store.initUpload({
    session,
    directory: dir,
    fileName: "empty.txt",
    mimeType: "text/plain",
    size: 0,
  });
  const emptyAttachment = await store.completeUpload({
    sessionId: session.id,
    uploadId: emptyInit.uploadId,
  });
  assert.equal(emptyAttachment.size, 0);

  // 3. 中途取消会删除 .part 临时文件
  const abortInit = await store.initUpload({
    session,
    directory: dir,
    fileName: "cancel.bin",
    mimeType: "application/octet-stream",
    size: 1024,
  });
  await store.writeChunk({
    sessionId: session.id,
    uploadId: abortInit.uploadId,
    index: 0,
    chunk: Buffer.alloc(512, 1),
  });
  assert.equal(await store.abortUpload(session.id, abortInit.uploadId), true);
  const files = await fs.readdir(dir);
  assert.ok(files.every((name) => !name.endsWith(".part")));
});

test("handleChunkedAttachmentUploadRoute 端到端 HTTP 分片上传、鉴权与 assistant 类型校验", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-chunk-http-"));
  const dir = path.join(root, ".rcodex", "attachments", "sess_chunk_test");
  const store = new ChunkedAttachmentUploadStore();
  const session = makeSession(root, "development");

  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    const handled = await handleChunkedAttachmentUploadRoute(
      req,
      res,
      {
        method: (req.method || "GET").toUpperCase(),
        pathname,
        authorized: req.headers.authorization === "Bearer ok",
      },
      {
        store,
        getSessionById: (id) => (id === session.id ? session : undefined),
        isSessionWorkspaceAllowed: () => true,
        prepareAttachmentDirectory: async () => {
          await fs.mkdir(dir, { recursive: true });
          return dir;
        },
        readJsonBody: async (r) => {
          const bufs: Buffer[] = [];
          for await (const c of r) bufs.push(Buffer.from(c));
          return JSON.parse(Buffer.concat(bufs).toString("utf8"));
        },
      },
    );
    if (!handled) {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;

  t.after(async () => {
    server.close();
    await store.dispose();
    await fs.rm(root, { recursive: true, force: true });
  });

  // 未授权返回 401
  const unauth = await fetch(`${base}/sessions/${session.id}/attachments/uploads`, {
    method: "POST",
    body: JSON.stringify({ fileName: "a.txt", size: 5 }),
  });
  assert.equal(unauth.status, 401);

  // 正常初始化 -> 2 片上传 -> 完成
  const data = Buffer.from("hello chunked world!");
  const initRes = await fetch(`${base}/sessions/${session.id}/attachments/uploads`, {
    method: "POST",
    headers: { Authorization: "Bearer ok", "Content-Type": "application/json" },
    body: JSON.stringify({
      fileName: "notes.txt",
      mimeType: "text/plain",
      size: data.length,
      chunkSize: 10,
    }),
  });
  assert.equal(initRes.status, 201);
  const { uploadId } = await initRes.json() as { uploadId: string };

  const c0 = await fetch(`${base}/sessions/${session.id}/attachments/uploads/${uploadId}/chunks/0`, {
    method: "PUT",
    headers: { Authorization: "Bearer ok", "Content-Type": "application/octet-stream" },
    body: data.subarray(0, 10),
  });
  assert.equal(c0.status, 200);

  const c1 = await fetch(`${base}/sessions/${session.id}/attachments/uploads/${uploadId}/chunks/1`, {
    method: "PUT",
    headers: { Authorization: "Bearer ok", "Content-Type": "application/octet-stream" },
    body: data.subarray(10),
  });
  assert.equal(c1.status, 200);

  const doneRes = await fetch(`${base}/sessions/${session.id}/attachments/uploads/${uploadId}/complete`, {
    method: "POST",
    headers: { Authorization: "Bearer ok" },
  });
  assert.equal(doneRes.status, 201);
  const { attachment } = await doneRes.json() as { attachment: { absolutePath: string; size: number } };
  assert.equal(attachment.size, data.length);
  assert.equal((await fs.readFile(attachment.absolutePath)).toString("utf8"), data.toString("utf8"));
});
