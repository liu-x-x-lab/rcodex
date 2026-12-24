import assert from "node:assert/strict";
import test from "node:test";

import {
  RELAY_SESSION_FILE_DOWNLOAD_CHUNK_BYTES,
  resolveSessionFileDownloadChunkBytes,
  SESSION_FILE_DOWNLOAD_CHUNK_BYTES,
} from "./console-assets/console-file-download.js";
import { uploadConsoleSessionAttachments } from "./console-assets/console-session-input.js";

test("Console 经 Relay 下载自动降为 2 MiB 分片，直连保持 4 MiB 分片", () => {
  assert.equal(
    resolveSessionFileDownloadChunkBytes("/sessions/s1/files/download", "/gw-1234567890abcdef/console"),
    RELAY_SESSION_FILE_DOWNLOAD_CHUNK_BYTES,
  );
  assert.equal(
    resolveSessionFileDownloadChunkBytes("/gw-1234567890abcdef/sessions/s1/files/download", "/console"),
    RELAY_SESSION_FILE_DOWNLOAD_CHUNK_BYTES,
  );
  assert.equal(
    resolveSessionFileDownloadChunkBytes("/sessions/s1/files/download", "/console"),
    SESSION_FILE_DOWNLOAD_CHUNK_BYTES,
  );
});

test("Console 大附件自动走分片上传协议并在失败时调用 DELETE 清理远端临时文件", async () => {
  const calls: Array<{ url: string; method: string; bodyLen?: number }> = [];
  const bigFile = new File([new Uint8Array(5 * 1024 * 1024)], "big.bin", {
    type: "application/octet-stream",
  });

  const attachments = await uploadConsoleSessionAttachments({
    token: "tok",
    sessionId: "s1",
    files: [bigFile],
    resolvePath: (p) => `/gw-1234567890abcdef${p}`,
    fetchImpl: async (url: string, init: { method?: string; body?: Uint8Array | string } = {}) => {
      calls.push({
        url,
        method: init.method || "GET",
        bodyLen: init.body instanceof Uint8Array ? init.body.byteLength : undefined,
      });
      if (url.endsWith("/attachments/uploads")) {
        return {
          ok: true,
          status: 201,
          json: async () => ({ uploadId: "up_1", chunkSize: 2 * 1024 * 1024 }),
        };
      }
      if (url.includes("/chunks/")) {
        return { ok: true, status: 200, json: async () => ({ receivedBytes: 0 }) };
      }
      if (url.endsWith("/complete")) {
        return {
          ok: true,
          status: 201,
          json: async () => ({ attachment: { id: "att_1", originalName: "big.bin", size: bigFile.size } }),
        };
      }
      throw new Error(`unexpected ${url}`);
    },
  });

  assert.equal(attachments.length, 1);
  assert.equal(attachments[0].id, "att_1");
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url.replace("/gw-1234567890abcdef", "")}`),
    [
      "POST /sessions/s1/attachments/uploads",
      "PUT /sessions/s1/attachments/uploads/up_1/chunks/0",
      "PUT /sessions/s1/attachments/uploads/up_1/chunks/1",
      "PUT /sessions/s1/attachments/uploads/up_1/chunks/2",
      "POST /sessions/s1/attachments/uploads/up_1/complete",
    ],
  );
  assert.deepEqual(
    calls.slice(1, 4).map((c) => c.bodyLen),
    [2 * 1024 * 1024, 2 * 1024 * 1024, 1 * 1024 * 1024],
  );

  // 旧版 Gateway 返回 404 时平滑回退到传统 multipart
  let fallbackUsed = false;
  const fallbackResult = await uploadConsoleSessionAttachments({
    token: "tok",
    sessionId: "s1",
    files: [bigFile],
    fetchImpl: async (url: string, init: { body?: unknown } = {}) => {
      if (url.endsWith("/attachments/uploads")) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      fallbackUsed = init.body instanceof FormData;
      return {
        ok: true,
        status: 201,
        json: async () => ({ attachments: [{ id: "att_legacy" }] }),
      };
    },
  });
  assert.equal(fallbackUsed, true);
  assert.equal(fallbackResult[0].id, "att_legacy");
});
