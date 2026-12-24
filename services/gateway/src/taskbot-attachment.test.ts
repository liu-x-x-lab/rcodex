import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import type { ContinueSessionRequest, StartSessionRequest } from "./codex-session-manager.js";
import type { RemoteSession } from "./session.js";
import {
  handleTaskBotAttachmentRoute,
  readTaskBotAttachmentMultipart,
  TASKBOT_MAX_ATTACHMENTS_PER_MESSAGE,
} from "./taskbot-attachment.js";
import { handleTaskBotAdminRoute, handleTaskBotHookRoute } from "./taskbot-route.js";
import { TaskBotService, type TaskBotSessionManager } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";
import { TaskBotValidationError } from "./taskbot-types.js";

function buildMultipartRequest(
  files: Array<{ fieldName?: string; filename: string; mimeType: string; content: Buffer | string }>,
): Readable & { headers: Record<string, string> } {
  const boundary = "----rcodex-tb-test-boundary";
  const chunks: Buffer[] = [];
  for (const file of files) {
    const fieldName = file.fieldName ?? "files";
    const header = [
      `--${boundary}`,
      `Content-Disposition: form-data; name="${fieldName}"; filename="${file.filename}"`,
      `Content-Type: ${file.mimeType}`,
      "",
      "",
    ].join("\r\n");
    chunks.push(Buffer.from(header, "utf8"));
    chunks.push(Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content, "utf8"));
    chunks.push(Buffer.from("\r\n", "utf8"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
  const req = Readable.from([Buffer.concat(chunks)]) as Readable & { headers: Record<string, string> };
  req.headers = {
    "content-type": `multipart/form-data; boundary=${boundary}`,
  };
  return req;
}

class MockHttpResponse extends EventEmitter {
  statusCode = 200;
  headersSent = false;
  readonly headers = new Map<string, string>();
  private readonly chunks: Buffer[] = [];
  private endedResolve?: () => void;
  readonly finished: Promise<void>;

  constructor() {
    super();
    this.finished = new Promise<void>((resolve) => {
      this.endedResolve = resolve;
    });
  }

  setHeader(name: string, value: string): void {
    this.headers.set(name.toLowerCase(), value);
  }

  write(chunk: Buffer | string): boolean {
    this.headersSent = true;
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8"));
    return true;
  }

  end(chunk?: Buffer | string): this {
    this.headersSent = true;
    if (chunk !== undefined) {
      this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8"));
    }
    this.emit("finish");
    this.endedResolve?.();
    return this;
  }

  bodyBuffer(): Buffer {
    return Buffer.concat(this.chunks);
  }

  bodyJson<T = Record<string, unknown>>(): T {
    return JSON.parse(this.bodyBuffer().toString("utf8")) as T;
  }
}

function createCapturingChatSessionManager(): {
  manager: TaskBotSessionManager;
  started: StartSessionRequest[];
  continued: ContinueSessionRequest[];
} {
  let seq = 0;
  const started: StartSessionRequest[] = [];
  const continued: ContinueSessionRequest[] = [];
  const sessions = new Map<string, RemoteSession>();

  const manager: TaskBotSessionManager = {
    async startSession(input) {
      seq += 1;
      started.push(input);
      const now = new Date().toISOString();
      const sess: RemoteSession = {
        id: `tb-s-${seq}`,
        sessionType: "development",
        title: input.title || "test",
        provider: input.provider || "codex",
        providerConfigId: input.providerConfigId,
        status: "completed",
        createdAt: now,
        updatedAt: now,
        events: [],
        approvals: [],
      };
      sessions.set(sess.id, sess);
      return sess;
    },
    async continueSession(input) {
      continued.push(input);
      return sessions.get(input.sessionId);
    },
    getSessionById: (id) => sessions.get(id),
    async waitForSessionTerminal(sessionId) {
      const existing = sessions.get(sessionId);
      if (existing) return existing;
      const now = new Date().toISOString();
      return {
        id: sessionId,
        sessionType: "development",
        title: "test",
        provider: "codex",
        status: "completed",
        createdAt: now,
        updatedAt: now,
        events: [],
        approvals: [],
      };
    },
    listRecentSessionEvents: (sessionId) => [
      {
        seq: 1,
        message: {
          type: "session-output",
          sessionId,
          payload: {
            eventType: "item/completed",
            jsonPayload: {
              item: { type: "agentMessage", phase: "final_answer", text: "已读取附件并完成处理。" },
            },
          },
        },
      } as never,
    ],
    interruptSession: async () => undefined,
    resolveApproval: async () => undefined,
    onSessionEvent: () => () => undefined,
  };
  return { manager, started, continued };
}

test("TaskBot 对话附件上传、安全预览下载、纯附件发送、防伪造/防越权与双通道透传闭环", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-tb-att-"));
  const store = new TaskBotStore(dataDir);
  await store.ensureRoot();
  const { manager, started, continued } = createCapturingChatSessionManager();
  const service = new TaskBotService({ store, sessions: manager });

  try {
    const { bot: botA } = await store.createBot({
      id: "att-bot-a",
      name: "附件助手A",
      provider: "codex",
    });
    const { bot: botB } = await store.createBot({
      id: "att-bot-b",
      name: "附件助手B",
      provider: "codex",
    });

    // 1. 未鉴权拒绝上传
    const unauthRes = new MockHttpResponse();
    const handledUnauth = await handleTaskBotAttachmentRoute({
      method: "POST",
      pathname: `/taskbots/${botA.id}/chat/attachments`,
      authorized: false,
      req: buildMultipartRequest([]) as never,
      res: unauthRes as never,
      service,
    });
    assert.equal(handledUnauth, true);
    assert.equal(unauthRes.statusCode, 401);

    // 2. 上传 PNG + HTML（验证 /api/taskbots/:id/chat/attachments 前缀与 MIME 安全存储）
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const htmlBytes = Buffer.from("<script>alert(1)</script>", "utf8");
    const uploadRes = new MockHttpResponse();
    const handledUpload = await handleTaskBotAttachmentRoute({
      method: "POST",
      pathname: `/api/taskbots/${botA.id}/chat/attachments`,
      authorized: true,
      req: buildMultipartRequest([
        { filename: "diagram.png", mimeType: "image/png", content: pngBytes },
        { filename: "report.html", mimeType: "text/html", content: htmlBytes },
      ]) as never,
      res: uploadRes as never,
      service,
    });
    assert.equal(handledUpload, true);
    assert.equal(uploadRes.statusCode, 201);
    const uploadBody = uploadRes.bodyJson<{ ok: boolean; attachments: Array<Record<string, unknown>> }>();
    assert.equal(uploadBody.ok, true);
    assert.equal(uploadBody.attachments.length, 2);
    const imgAtt = uploadBody.attachments[0]!;
    const htmlAtt = uploadBody.attachments[1]!;
    assert.equal(imgAtt.kind, "image");
    assert.equal(htmlAtt.kind, "file");

    // 3. 图片内联预览（inline + nosniff + immutable + ETag / 304）与 HTML XSS 降级下载
    const imgGetRes = new MockHttpResponse();
    await handleTaskBotAttachmentRoute({
      method: "GET",
      pathname: `/taskbots/${botA.id}/chat/attachments/${String(imgAtt.id)}`,
      authorized: true,
      req: Readable.from([]) as never,
      res: imgGetRes as never,
      service,
    });
    await imgGetRes.finished;
    assert.equal(imgGetRes.statusCode, 200);
    assert.equal(imgGetRes.headers.get("content-type"), "image/png");
    assert.equal(imgGetRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(imgGetRes.headers.get("cache-control"), "private, max-age=2592000, immutable");
    assert.ok(imgGetRes.headers.get("content-disposition")?.startsWith("inline;"));
    assert.deepEqual(imgGetRes.bodyBuffer(), pngBytes);

    const imgEtag = imgGetRes.headers.get("etag")!;
    const img304Res = new MockHttpResponse();
    const hitReq = Readable.from([]) as Readable & { headers: Record<string, string> };
    hitReq.headers = { "if-none-match": imgEtag };
    await handleTaskBotAttachmentRoute({
      method: "GET",
      pathname: `/taskbots/${botA.id}/attachments/${String(imgAtt.id)}`,
      authorized: true,
      req: hitReq as never,
      res: img304Res as never,
      service,
    });
    await img304Res.finished;
    assert.equal(img304Res.statusCode, 304);

    const htmlGetRes = new MockHttpResponse();
    await handleTaskBotAttachmentRoute({
      method: "GET",
      pathname: `/taskbots/${botA.id}/chat/attachments/${String(htmlAtt.id)}`,
      authorized: true,
      req: Readable.from([]) as never,
      res: htmlGetRes as never,
      service,
    });
    await htmlGetRes.finished;
    assert.equal(htmlGetRes.statusCode, 200);
    assert.equal(htmlGetRes.headers.get("content-type"), "application/octet-stream");
    assert.ok(htmlGetRes.headers.get("content-disposition")?.startsWith("attachment;"));

    // 4. 跨 Bot 越权下载 & 路径穿越 ID 拦截
    const crossDownloadRes = new MockHttpResponse();
    await handleTaskBotAttachmentRoute({
      method: "GET",
      pathname: `/taskbots/${botB.id}/chat/attachments/${String(imgAtt.id)}`,
      authorized: true,
      req: Readable.from([]) as never,
      res: crossDownloadRes as never,
      service,
    });
    assert.equal(crossDownloadRes.statusCode, 404);

    const traversalRes = new MockHttpResponse();
    await handleTaskBotAttachmentRoute({
      method: "GET",
      pathname: `/taskbots/${botA.id}/chat/attachments/${encodeURIComponent("../secrets.json")}`,
      authorized: true,
      req: Readable.from([]) as never,
      res: traversalRes as never,
      service,
    });
    assert.equal(traversalRes.statusCode, 400);

    // 5. 空内容且无附件被拒；无附件普通文本消息向后兼容
    const emptySend = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: `/taskbots/${botA.id}/chat/messages`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ content: "   " }),
      },
      { service },
    );
    assert.equal(emptySend?.status, 400);

    // 6. 首轮纯附件发送（content=""）+ 伪造 absolutePath 必须被服务端权威元数据覆写，并走 startSession 通道
    const firstSend = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: `/taskbots/${botA.id}/chat/messages`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          content: "",
          attachments: [
            {
              ...imgAtt,
              absolutePath: "/etc/passwd",
              relativePath: "../../secrets.json",
            },
          ],
        }),
      },
      { service },
    );
    assert.equal(firstSend?.status, 202);
    await new Promise((resolve) => setTimeout(resolve, 40));

    assert.equal(started.length, 1);
    assert.ok(started[0]!.prompt.includes(String(imgAtt.absolutePath)));
    assert.ok(started[0]!.prompt.includes("diagram.png"));
    assert.equal(started[0]!.prompt.includes("/etc/passwd"), false);

    // 验证消息历史持久化与纯附件摘要
    const chatAfterFirst = await handleTaskBotAdminRoute(
      {
        method: "GET",
        pathname: `/taskbots/${botA.id}/chat`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({}),
      },
      { service },
    );
    assert.equal(chatAfterFirst?.status, 200);
    const thread1 = (chatAfterFirst?.body as { thread: { messages: Array<{ role: string; content: string; attachments?: Array<{ absolutePath: string }> }> } }).thread;
    assert.equal(thread1.messages[0]!.role, "user");
    assert.equal(thread1.messages[0]!.content, "");
    assert.equal(thread1.messages[0]!.attachments?.length, 1);
    assert.equal(thread1.messages[0]!.attachments?.[0]!.absolutePath, imgAtt.absolutePath);

    // 7. 第二轮图文混发走 continueSession 原生通道，同时透传 attachments 数组与文本
    const secondSend = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: `/taskbots/${botA.id}/chat/messages`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          content: "结合刚才的图分析这份 HTML 报告",
          attachments: [htmlAtt],
        }),
      },
      { service },
    );
    assert.equal(secondSend?.status, 202);
    await new Promise((resolve) => setTimeout(resolve, 40));

    assert.equal(continued.length, 1);
    assert.equal(continued[0]!.prompt, "结合刚才的图分析这份 HTML 报告");
    assert.equal(continued[0]!.attachments?.length, 1);
    assert.equal(continued[0]!.attachments?.[0]!.id, htmlAtt.id);
    assert.equal(continued[0]!.attachments?.[0]!.absolutePath, htmlAtt.absolutePath);

    // 8. 第三轮无附件普通对话仍完全向后兼容
    const plainSend = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: `/taskbots/${botA.id}/chat/messages`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ content: "给一句纯文本总结" }),
      },
      { service },
    );
    assert.equal(plainSend?.status, 202);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(continued.length, 2);
    assert.equal(continued[1]!.attachments, undefined);

    // 9. 跨 Bot 引用附件、伪造路径 ID、超过单条附件上限均被拦截
    const crossSend = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: `/taskbots/${botB.id}/chat/messages`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          content: "跨 Bot 越权引用",
          attachments: [imgAtt],
        }),
      },
      { service },
    );
    assert.equal(crossSend?.status, 400);

    const forgedIdSend = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: `/taskbots/${botA.id}/chat/messages`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          content: "路径穿越附件 ID",
          attachments: [{ id: "../bot.json", absolutePath: "/etc/passwd" }],
        }),
      },
      { service },
    );
    assert.equal(forgedIdSend?.status, 400);

    const tooManySend = await handleTaskBotAdminRoute(
      {
        method: "POST",
        pathname: `/taskbots/${botA.id}/chat/messages`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          content: "超限附件数量",
          attachments: Array.from({ length: TASKBOT_MAX_ATTACHMENTS_PER_MESSAGE + 1 }, () => imgAtt),
        }),
      },
      { service },
    );
    assert.equal(tooManySend?.status, 400);
    assert.equal((tooManySend?.body as { error: string }).error, "too_many_attachments");

    // 10. 清空主会话时同步清理附件目录
    const cleared = await handleTaskBotAdminRoute(
      {
        method: "DELETE",
        pathname: `/taskbots/${botA.id}/chat`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({}),
      },
      { service },
    );
    assert.equal(cleared?.status, 200);
    await assert.rejects(() => fs.stat(store.chatAttachmentsDir(botA.id)));
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("TaskBot multipart 上传严格拦截单文件超限与单次数量超限且不留残留文件", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-tb-att-limit-"));
  const store = new TaskBotStore(dataDir);
  await store.ensureRoot();
  try {
    const { bot } = await store.createBot({
      id: "limit-bot",
      name: "边界测试助手",
      provider: "codex",
    });
    const attDir = store.chatAttachmentsDir(bot.id);
    await fs.mkdir(attDir, { recursive: true });

    // 1. 单文件大小超限（413）
    await assert.rejects(
      () =>
        readTaskBotAttachmentMultipart(
          buildMultipartRequest([
            { filename: "huge.txt", mimeType: "text/plain", content: "0123456789ABCDEF" },
          ]) as never,
          bot.id,
          attDir,
          { maxFileBytes: 8 },
        ),
      (err: unknown) =>
        err instanceof TaskBotValidationError
        && err.code === "attachment_too_large"
        && err.statusCode === 413,
    );

    // 2. 单次文件数量超限（400）
    await assert.rejects(
      () =>
        readTaskBotAttachmentMultipart(
          buildMultipartRequest([
            { filename: "a.txt", mimeType: "text/plain", content: "a" },
            { filename: "b.txt", mimeType: "text/plain", content: "b" },
            { filename: "c.txt", mimeType: "text/plain", content: "c" },
          ]) as never,
          bot.id,
          attDir,
          { maxFiles: 2 },
        ),
      (err: unknown) =>
        err instanceof TaskBotValidationError
        && err.code === "too_many_attachments"
        && err.statusCode === 400,
    );

    const remaining = await fs.readdir(attDir);
    assert.deepEqual(remaining, [], "失败上传不得残留临时文件");
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("Hook 图片按字节识别，鉴权先于解析，拒绝伪装、超限及失败批次残留", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "tb-hook-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new TaskBotStore(root);
  const { manager, started } = createCapturingChatSessionManager();
  const service = new TaskBotService({ store, sessions: manager });
  const a = await store.createBot({ id: "hook-a", name: "甲", executionMode: "direct" });
  const b = await store.createBot({ id: "hook-b", name: "乙" });
  const dir = store.chatAttachmentsDir(a.bot.id);
  const jpeg = Buffer.from("ffd8ff", "hex");
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const webp = Buffer.from("RIFF1234WEBP");
  const multipart = (parts: Buffer[]) => buildMultipartRequest(parts.map((content, i) => ({
    content, filename: "shot.jpg", fieldName: i ? "files" : "file", mimeType: "image/jpeg",
  }))) as unknown as import("node:http").IncomingMessage;
  const call = (endpoint: string, parts?: Buffer[], attachmentIds?: unknown, bot = a, token = bot.hookToken) =>
    handleTaskBotHookRoute({
      method: endpoint.startsWith("tasks/") ? "GET" : "POST",
      pathname: `/hooks/taskbots/${bot.bot.id}/${endpoint}`,
      headers: { authorization: `Bearer ${token}` },
      rawReq: parts ? multipart(parts) : undefined,
      readBody: async () => {
        assert.equal(parts, undefined);
        return { prompt: "读图", attachmentIds };
      },
    }, { service });

  assert.equal((await call("attachments", [png], undefined, b, a.hookToken))?.status, 401);
  assert.equal((await call("attachments", [png], undefined, a, ""))?.status, 401);
  for (const bad of ["", "GIF89a", "<svg/>", "<html>", "abc", "%PDF"]) {
    const result = await call("attachments", [png, Buffer.from(bad)]);
    assert.equal(result?.status, 400);
    assert.equal((result.body as { error: string }).error, "taskbot_unsupported_attachment_type");
    assert.deepEqual(await fs.readdir(dir), []);
  }
  const max = Buffer.alloc(10 * 1024 * 1024);
  jpeg.copy(max);
  assert.equal((await call("attachments", [Buffer.concat([max, Buffer.of(1)])]))?.status, 413);
  assert.equal((await call("attachments", Array(11).fill(jpeg)))?.status, 400);
  assert.deepEqual(await fs.readdir(dir), []);
  const upload = await call("attachments", [png, max, webp]);
  assert.equal(upload?.status, 200);
  assert.ok(!JSON.stringify(upload.body).includes("absolutePath"));
  const images = (upload.body as { attachments: { id: string; mimeType: string; sizeBytes: number }[] }).attachments;
  assert.deepEqual(images.map(image => image.mimeType), ["image/png", "image/jpeg", "image/webp"]);
  assert.equal(images[1].sizeBytes, max.length);
  const ids = images.map(image => image.id);
  const [chat] = await service.uploadChatAttachments(a.bot.id, multipart([jpeg]));
  for (const invalid of [null, "id", [1], ["../"], ["att_" + "a".repeat(32)], [chat.id],
    Array.from({ length: 11 }, (_, i) => String(i))]) {
    assert.equal((await call("tasks", undefined, invalid))?.status, 400);
  }
  assert.equal((await call("tasks", undefined, ids, b))?.status, 400);
  const submitted = await call("tasks", undefined, [...ids, ids[0]]);
  assert.equal(submitted?.status, 202);
  assert.ok(!JSON.stringify(submitted.body).includes("absolutePath"));
  const { task } = submitted.body as { task: { id: string } };
  await service.waitForIdle();
  const detail = await store.getTaskDetail(a.bot.id, task.id);
  assert.deepEqual(detail?.attachments?.map(image => image.id), ids);
  assert.deepEqual(started[0].attachments, detail?.attachments);
  assert.ok(started[0].prompt.includes(detail!.attachments![0].absolutePath));
  const thread = await store.getOrCreatePrimaryChatThread(a.bot.id);
  assert.deepEqual(thread.messages.find(m => m.taskId === task.id)?.attachments, detail?.attachments);
  const get = await call("tasks/" + task.id);
  assert.equal(get?.status, 200);
  assert.ok(!JSON.stringify(get.body).includes("absolutePath"));
  for (const empty of [[], undefined]) {
    assert.equal((await call("tasks", undefined, empty))?.status, 202);
    await service.waitForIdle();
    assert.equal(started.at(-1)?.attachments, undefined);
    assert.equal(started.at(-1)?.prompt, "读图");
  }

  const meta = JSON.parse(await fs.readFile(path.join(dir, ids[0] + ".meta.json"), "utf8"));
  assert.equal(meta.source, "hook");
  assert.equal(meta.botId, a.bot.id);
  const expiry = Date.parse(meta.expiresAt);
  assert.ok(Math.abs(expiry - Date.now() - 7 * 86400000) < 60000);
  assert.equal(await service.cleanupExpiredHookAttachments(a.bot.id, expiry - 1), 0);
  await store.updateTask(a.bot.id, task.id, current => ({ ...current, status: "awaiting_confirmation" }));
  assert.equal(await service.cleanupExpiredHookAttachments(a.bot.id, expiry), 0);
  await fs.access(chat.absolutePath);
  await store.clearPrimaryChatThread(a.bot.id);
  await fs.access(meta.attachment.absolutePath);
  await store.updateTask(a.bot.id, task.id, current => ({ ...current, status: "completed" }));
  assert.equal(await service.cleanupExpiredHookAttachments(a.bot.id, expiry), 3);
  assert.deepEqual(await fs.readdir(dir), []);
});

test("Hook 清理分批不超过 200 项，整批 10 张可上传，缺失图片不可提交", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "tb-hook-batch-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new TaskBotStore(root);
  const { manager } = createCapturingChatSessionManager();
  const service = new TaskBotService({ store, sessions: manager });
  const { bot } = await store.createBot({ id: "batch-test", name: "批次" });
  const cleanup = t.mock.method(service, "cleanupExpiredHookAttachments");
  for (let batch = 0; batch < 21; batch++) {
    const req = buildMultipartRequest(Array.from({ length: 10 }, () => ({
      filename: "a.bin", mimeType: "application/octet-stream", content: Buffer.from("ffd8ff", "hex"),
    })));
    const files = await service.uploadHookAttachments(bot.id, req as unknown as import("node:http").IncomingMessage);
    assert.equal(files.length, 10);
    if (!batch) {
      await fs.unlink(files[0].absolutePath);
      await assert.rejects(service.submitTask(bot.id, {
        trigger: "hook", prompt: "读取", attachmentIds: [files[0].id],
      }), { code: "taskbot_attachment_not_found" });
    }
  }
  assert.equal(cleanup.mock.callCount(), 1);
  const future = Date.now() + 8 * 86400000;
  assert.equal(await service.cleanupExpiredHookAttachments(bot.id, future), 200);
  assert.equal(await service.cleanupExpiredHookAttachments(bot.id, future), 10);
  assert.deepEqual(await fs.readdir(store.chatAttachmentsDir(bot.id)), []);
});
