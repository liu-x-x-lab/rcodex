import type { FileHandle } from "node:fs/promises";
import { createReadStream } from "node:fs";
import type { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

/**
 * 把文件流式写入 HTTP 响应。
 *
 * 用 stream.pipeline 代替 `stream.pipe(res)`：客户端中途断开时会立即销毁文件流、释放 fd，
 * 而不是等 GC（大 apk/ipa 下载时最明显）。客户端主动断开视为正常结束；读文件失败仍向上抛出。
 */
export async function pipeFileToResponse(filePath: string | FileHandle, res: Writable): Promise<void> {
  try {
    await pipeline(typeof filePath === "string" ? createReadStream(filePath) : filePath.createReadStream({ start: 0 }), res);
  } catch (error) {
    if (isClientAbort(error, res)) {
      return;
    }
    throw error;
  }
}

function isClientAbort(error: unknown, res: Writable): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "ERR_STREAM_PREMATURE_CLOSE"
    || ((code === "ECONNRESET" || code === "EPIPE") && res.destroyed);
}
