import { constants } from "node:fs";
import fs, { type FileHandle } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { matchesIfNoneMatch } from "./console-asset-encoding.js";
import { sessionFileETag, type SessionDownloadFile } from "./session-file-access.js";

export function parseSessionDownloadRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | null | undefined {
  if (header === undefined) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  const first = Number(match[1]);
  const last = Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null;
  if (!match[1]) {
    return last > 0 ? { start: Math.max(0, size - last), end: size - 1 } : null;
  }
  const end = match[2] ? Math.min(last, size - 1) : size - 1;
  return first < size && first <= end ? { start: first, end } : null;
}

export async function streamSessionFileDownload(
  req: IncomingMessage,
  res: ServerResponse,
  file: Pick<SessionDownloadFile, "absolutePath" | "displayName" | "etag">,
  options?: { openedHandle?: FileHandle; inlineMimeType?: string },
): Promise<void> {
  const handle = options?.openedHandle ?? await fs.open(file.absolutePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stats = await handle.stat();
    const etag = sessionFileETag(stats);
    const common = {
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "ETag": etag,
      "Last-Modified": stats.mtime.toUTCString(),
      "X-Content-Type-Options": "nosniff",
    };
    // 使用已打开文件的版本与长度，避免解析后文件被替换而拼接出混合内容。
    if (!stats.isFile() || etag !== file.etag || (req.headers["if-match"] && req.headers["if-match"] !== etag)) {
      res.writeHead(412, { ...common, "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "session_file_changed", message: "文件已变化，请重新下载。" }));
      return;
    }
    if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
      res.writeHead(304, common);
      res.end();
      return;
    }
    const rangeHeader = req.headers.range;
    const ifRange = req.headers["if-range"];
    const range = parseSessionDownloadRange(ifRange && ifRange !== etag ? undefined : rangeHeader, stats.size);
    if (range === null) {
      res.writeHead(416, { ...common, "Content-Range": `bytes */${stats.size}`, "Content-Length": 0 });
      res.end();
      return;
    }
    const fallbackName = file.displayName.replaceAll(/[^A-Za-z0-9._-]/g, "_") || "download";
    res.writeHead(range ? 206 : 200, {
      ...common,
      "Content-Type": options?.inlineMimeType ?? "application/octet-stream",
      "Content-Length": range ? range.end - range.start + 1 : stats.size,
      "Content-Disposition": `${options?.inlineMimeType ? "inline" : "attachment"}; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(file.displayName)}`,
      ...(range ? { "Content-Range": `bytes ${range.start}-${range.end}/${stats.size}` } : {}),
    });
    if (stats.size === 0 || req.method === "HEAD") {
      res.end();
      return;
    }
    let tail: Buffer | undefined;
    let received = 0;
    const expected = range ? range.end - range.start + 1 : stats.size;
    const versionGuard = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        if (tail) this.push(tail);
        tail = chunk;
        callback();
      },
      flush(callback) {
        // 留住最后一块，完成长度和版本复核后才结束响应，避免末段变化被误判为成功。
        void handle.stat().then((latest) => {
          if (received !== expected || sessionFileETag(latest) !== etag) {
            callback(new Error("session_file_changed"));
            return;
          }
          if (tail) this.push(tail);
          callback();
        }, callback);
      },
    });
    // pipeline 传递背压并在取消时销毁流，文件流和尾块缓冲均不随文件总大小增长。
    await pipeline(handle.createReadStream({
      start: range?.start ?? 0,
      end: range?.end ?? stats.size - 1,
      highWaterMark: 64 * 1024,
      autoClose: false,
    }), versionGuard, res);
  } finally {
    if (!options?.openedHandle) await handle.close();
  }
}
