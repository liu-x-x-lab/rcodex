import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { handleSessionContentRoutes } from "./routes/session-content-routes.js";
import { resolveSessionImageFile } from "./session-image.js";
import type { RemoteSession } from "./session.js";

async function withWorkspace(
  callback: (workspacePath: string) => Promise<void>,
): Promise<void> {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-image-"));
  try {
    await callback(workspacePath);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
}

function session(workspacePath: string): RemoteSession {
  return {
    id: "session-1",
    provider: "codex",
    title: "测试会话",
    workspacePath,
    status: "completed",
    command: "codex app-server",
    args: [],
    prompt: "测试图片",
    createdAt: "2026-06-08T00:00:00.000Z",
    lastUpdatedAt: "2026-06-08T00:00:00.000Z",
  };
}

test("resolveSessionImageFile 允许读取工作区内图片", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.mkdir(path.join(workspacePath, "images"));
    await fs.writeFile(path.join(workspacePath, "images", "result.png"), Buffer.from([1, 2, 3]));

    const file = await resolveSessionImageFile({
      session: session(workspacePath),
      relativePath: "images/result.png",
      allowedFilesystemRoots: [workspacePath],
    });

    assert.equal(file.mimeType, "image/png");
    assert.equal(file.size, 3);
    assert.equal(file.absolutePath, path.join(workspacePath, "images", "result.png"));
  });
});

test("resolveSessionImageFile 拒绝路径上探", async () => {
  await withWorkspace(async (workspacePath) => {
    await assert.rejects(
      () => resolveSessionImageFile({
        session: session(workspacePath),
        relativePath: "../secret.png",
        allowedFilesystemRoots: [workspacePath],
      }),
      /image_path_escape|image_not_found/,
    );
  });
});

test("resolveSessionImageFile 拒绝非图片扩展名", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.writeFile(path.join(workspacePath, "notes.txt"), "hello");

    await assert.rejects(
      () => resolveSessionImageFile({
        session: session(workspacePath),
        relativePath: "notes.txt",
        allowedFilesystemRoots: [workspacePath],
      }),
      /unsupported_image_type/,
    );
  });
});

test("resolveSessionImageFile 拒绝不在白名单内的工作区", async () => {
  await withWorkspace(async (workspacePath) => {
    await fs.writeFile(path.join(workspacePath, "result.png"), Buffer.from([1]));

    await assert.rejects(
      () => resolveSessionImageFile({
        session: session(workspacePath),
        relativePath: "result.png",
        allowedFilesystemRoots: [path.join(workspacePath, "other")],
      }),
      /workspace_not_allowed/,
    );
  });
});

test("handleSessionContentRoutes 对不可变生成图与可变工作区图分别下发分级 Cache-Control 与 ETag/304", async (t) => {
  await withWorkspace(async (workspacePath) => {
    const genDir = path.join(workspacePath, ".rcodex", "generated-images", "session-1");
    const docsDir = path.join(workspacePath, "docs");
    await fs.mkdir(genDir, { recursive: true });
    await fs.mkdir(docsDir, { recursive: true });

    const immutablePath = path.join(genDir, "result.png");
    const mutablePath = path.join(docsDir, "diagram.png");
    const bytesV1 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01]);
    const bytesV2 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02, 0x03]);
    await fs.writeFile(immutablePath, bytesV1);
    await fs.writeFile(mutablePath, bytesV1);

    const targetSession = session(workspacePath);
    const server = http.createServer((req, res) => {
      const url = req.url ?? "/";
      const pathname = new URL(url, "http://127.0.0.1").pathname;
      void handleSessionContentRoutes(
        {
          req,
          res,
          url,
          pathname,
          method: req.method ?? "GET",
          requestOrigin: "http://127.0.0.1",
          authorizedAsUser: true,
        } as never,
        {
          config: {} as never,
          sessionManager: {
            getSessionById: (id: string) => (id === targetSession.id ? targetSession : undefined),
          } as never,
          sessionInsightService: {} as never,
          allowedFilesystemRoots: [workspacePath],
          timelineReadBudget: { acquire: () => true } as never,
          eventHistoryReadBudget: { acquire: () => true } as never,
        } as never,
      ).then((handled) => {
        if (!handled && !res.headersSent) {
          res.statusCode = 404;
          res.end();
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    t.after(() => server.close());
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const baseUrl = `http://127.0.0.1:${address.port}`;

    // 1. 不可变历史生成图：private, max-age=2592000, immutable + ETag + 304
    const genUrl = `${baseUrl}/sessions/session-1/images?path=${encodeURIComponent(".rcodex/generated-images/session-1/result.png")}`;
    const genRes1 = await fetch(genUrl);
    assert.equal(genRes1.status, 200);
    assert.equal(genRes1.headers.get("cache-control"), "private, max-age=2592000, immutable");
    const genEtag = genRes1.headers.get("etag");
    assert.ok(genEtag);
    assert.deepEqual(Buffer.from(await genRes1.arrayBuffer()), bytesV1);

    const genRes304 = await fetch(genUrl, { headers: { "If-None-Match": genEtag } });
    assert.equal(genRes304.status, 304);
    assert.equal(genRes304.headers.get("etag"), genEtag);
    assert.equal(genRes304.headers.get("cache-control"), "private, max-age=2592000, immutable");
    assert.equal((await genRes304.arrayBuffer()).byteLength, 0);

    // 2. 工作区可变图片：private, no-cache + ETag + 304 + 修改后 ETag 变化
    const wsUrl = `${baseUrl}/sessions/session-1/images?path=${encodeURIComponent("docs/diagram.png")}&preview=1`;
    const wsRes1 = await fetch(wsUrl);
    assert.equal(wsRes1.status, 200);
    assert.equal(wsRes1.headers.get("cache-control"), "private, no-cache");
    const wsEtag1 = wsRes1.headers.get("etag");
    assert.ok(wsEtag1);
    assert.deepEqual(Buffer.from(await wsRes1.arrayBuffer()), bytesV1);

    const wsRes304 = await fetch(wsUrl, { headers: { "If-None-Match": wsEtag1 } });
    assert.equal(wsRes304.status, 304);
    assert.equal(wsRes304.headers.get("etag"), wsEtag1);
    assert.equal((await wsRes304.arrayBuffer()).byteLength, 0);

    await fs.writeFile(mutablePath, bytesV2);
    const wsRes2 = await fetch(wsUrl, { headers: { "If-None-Match": wsEtag1 } });
    assert.equal(wsRes2.status, 200);
    const wsEtag2 = wsRes2.headers.get("etag");
    assert.ok(wsEtag2 && wsEtag2 !== wsEtag1);
    assert.deepEqual(Buffer.from(await wsRes2.arrayBuffer()), bytesV2);
  });
});
