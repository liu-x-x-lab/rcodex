import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import type { StartSessionRequest } from "./codex-session-manager.js";
import {
  handleBotGroupAttachmentRoute,
  handleBotGroupRoute,
} from "./botgroup/botgroup-route.js";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import type { TaskBotSessionManager } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";

function buildMultipartRequest(
  files: Array<{ fieldName?: string; filename: string; mimeType: string; content: Buffer | string }>,
): Readable & { headers: Record<string, string> } {
  const boundary = "----rcodex-bg-test-boundary";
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

function createCapturingSessionManager(): {
  manager: TaskBotSessionManager;
  started: StartSessionRequest[];
} {
  let seq = 0;
  const started: StartSessionRequest[] = [];
  const manager: TaskBotSessionManager = {
    async startSession(input) {
      seq += 1;
      started.push(input);
      const now = new Date().toISOString();
      return {
        id: `s-${seq}`,
        sessionType: "development",
        title: input.title || "test",
        provider: input.provider || "codex",
        status: "completed",
        createdAt: now,
        updatedAt: now,
        events: [],
        approvals: [],
      };
    },
    getSessionById: () => undefined,
    async waitForSessionTerminal(sessionId) {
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
    listRecentSessionEvents: () => [
      {
        seq: 1,
        message: {
          type: "session-output",
          sessionId: "s-1",
          payload: {
            eventType: "item/completed",
            jsonPayload: {
              item: { type: "agentMessage", phase: "final_answer", text: "已收到并读取附件。" },
            },
          },
        },
      } as never,
    ],
    interruptSession: async () => undefined,
    resolveApproval: async () => undefined,
    onSessionEvent: () => () => undefined,
  };
  return { manager, started };
}

test("研发群附件上传、安全预览下载、纯附件发消息与上下文注入", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-att-"));
  const taskBotStore = new TaskBotStore(dataDir);
  await taskBotStore.ensureRoot();
  await taskBotStore.createBot({ id: "lead-1", name: "Lead", provider: "codex" });

  const store = new BotGroupStore(dataDir);
  await store.ensureRoot();
  const { manager, started } = createCapturingSessionManager();
  const service = new BotGroupService({
    store,
    taskBotStore,
    sessions: manager,
  });

  try {
    const groupA = await service.createGroup({
      name: "附件测试群A",
      members: [{ botId: "lead-1", role: "lead", handle: "lead" }],
    });
    const groupB = await service.createGroup({
      name: "附件测试群B",
      members: [{ botId: "lead-1", role: "lead", handle: "lead" }],
    });

    // 1. 未鉴权拒绝上传
    const unauthRes = new MockHttpResponse();
    const handledUnauth = await handleBotGroupAttachmentRoute({
      method: "POST",
      pathname: `/botgroups/${groupA.id}/attachments`,
      authorized: false,
      req: buildMultipartRequest([]) as never,
      res: unauthRes as never,
      service,
    });
    assert.equal(handledUnauth, true);
    assert.equal(unauthRes.statusCode, 401);

    // 2. 正常上传 PNG 图片 + HTML 文件（通过 /api/botgroups 前缀）
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const htmlBytes = Buffer.from("<script>alert(1)</script>", "utf8");
    const uploadRes = new MockHttpResponse();
    const handledUpload = await handleBotGroupAttachmentRoute({
      method: "POST",
      pathname: `/api/botgroups/${groupA.id}/attachments`,
      authorized: true,
      req: buildMultipartRequest([
        { filename: "screenshot.png", mimeType: "image/png", content: pngBytes },
        { filename: "page.html", mimeType: "text/html", content: htmlBytes },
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

    // 3. 图片预览返回 inline + image/png + nosniff + 私有不可变缓存与 ETag
    const imgGetRes = new MockHttpResponse();
    await handleBotGroupAttachmentRoute({
      method: "GET",
      pathname: `/botgroups/${groupA.id}/attachments/${String(imgAtt.id)}`,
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
    const imgEtag = imgGetRes.headers.get("etag");
    assert.ok(imgEtag && imgEtag.length > 0);
    assert.ok(imgGetRes.headers.get("content-disposition")?.startsWith("inline;"));
    assert.deepEqual(imgGetRes.bodyBuffer(), pngBytes);

    // 3b. If-None-Match 命中返回 304 Not Modified 且不回传正文；不匹配仍返回 200
    const img304Res = new MockHttpResponse();
    const hitReq = Readable.from([]) as Readable & { headers: Record<string, string> };
    hitReq.headers = { "if-none-match": imgEtag };
    await handleBotGroupAttachmentRoute({
      method: "GET",
      pathname: `/botgroups/${groupA.id}/attachments/${String(imgAtt.id)}`,
      authorized: true,
      req: hitReq as never,
      res: img304Res as never,
      service,
    });
    await img304Res.finished;
    assert.equal(img304Res.statusCode, 304);
    assert.equal(img304Res.headers.get("etag"), imgEtag);
    assert.equal(img304Res.headers.get("cache-control"), "private, max-age=2592000, immutable");
    assert.equal(img304Res.bodyBuffer().length, 0);

    const imgMissRes = new MockHttpResponse();
    const missReq = Readable.from([]) as Readable & { headers: Record<string, string> };
    missReq.headers = { "if-none-match": '"stale-etag"' };
    await handleBotGroupAttachmentRoute({
      method: "GET",
      pathname: `/botgroups/${groupA.id}/attachments/${String(imgAtt.id)}`,
      authorized: true,
      req: missReq as never,
      res: imgMissRes as never,
      service,
    });
    await imgMissRes.finished;
    assert.equal(imgMissRes.statusCode, 200);
    assert.deepEqual(imgMissRes.bodyBuffer(), pngBytes);

    // 4. HTML 文件强制按 attachment 下载并降级 MIME，防止存储型 XSS
    const htmlGetRes = new MockHttpResponse();
    await handleBotGroupAttachmentRoute({
      method: "GET",
      pathname: `/botgroups/${groupA.id}/attachments/${String(htmlAtt.id)}`,
      authorized: true,
      req: Readable.from([]) as never,
      res: htmlGetRes as never,
      service,
    });
    await htmlGetRes.finished;
    assert.equal(htmlGetRes.statusCode, 200);
    assert.equal(htmlGetRes.headers.get("content-type"), "application/octet-stream");
    assert.ok(htmlGetRes.headers.get("content-disposition")?.startsWith("attachment;"));

    // 5. 跨群越权下载与非法路径穿越 ID 拦截
    const crossGroupRes = new MockHttpResponse();
    await handleBotGroupAttachmentRoute({
      method: "GET",
      pathname: `/botgroups/${groupB.id}/attachments/${String(imgAtt.id)}`,
      authorized: true,
      req: Readable.from([]) as never,
      res: crossGroupRes as never,
      service,
    });
    assert.equal(crossGroupRes.statusCode, 404);

    const traversalRes = new MockHttpResponse();
    await handleBotGroupAttachmentRoute({
      method: "GET",
      pathname: `/botgroups/${groupA.id}/attachments/${encodeURIComponent("../group.json")}`,
      authorized: true,
      req: Readable.from([]) as never,
      res: traversalRes as never,
      service,
    });
    assert.equal(traversalRes.statusCode, 400);

    // 6. 发送纯附件消息（content 为空）+ 篡改 absolutePath 会被服务端权威元数据覆写
    const sendResp = await handleBotGroupRoute(
      {
        method: "POST",
        pathname: `/botgroups/${groupA.id}/messages`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          content: "",
          attachments: [
            {
              ...imgAtt,
              absolutePath: "/etc/passwd",
            },
          ],
        }),
      },
      service,
    );
    assert.equal(sendResp?.status, 201);
    const sendBody = sendResp?.body as { userMessage: { content: string; attachments: Array<{ absolutePath: string }> } };
    assert.equal(sendBody.userMessage.content, "");
    assert.equal(sendBody.userMessage.attachments.length, 1);
    assert.equal(sendBody.userMessage.attachments[0]!.absolutePath, imgAtt.absolutePath);

    await service.waitForIdle();
    assert.equal(started.length, 1);
    assert.ok(started[0]!.prompt.includes(String(imgAtt.absolutePath)));
    assert.ok(started[0]!.prompt.includes("screenshot.png"));

    // 7. 跨群引用附件发消息被拒绝
    const forgedResp = await handleBotGroupRoute(
      {
        method: "POST",
        pathname: `/botgroups/${groupB.id}/messages`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          content: "尝试跨群引用",
          attachments: [imgAtt],
        }),
      },
      service,
    );
    assert.equal(forgedResp?.status, 400);
  } finally {
    service.dispose();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
