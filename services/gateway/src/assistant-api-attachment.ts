import { constants, promises as fs } from "node:fs";
import path from "node:path";
import type { AssistantSessionRuntime } from "./assistant-session-runtime.js";
import type { SessionAttachment } from "./session.js";

const MAX_BYTES = 64 * 1024;
const MAX_CHARS = 40_000;
const binaryHint = "直连 API 模式暂不支持直接解析该二进制格式，可改传文本/Word/Excel 或切换支持工具的运行时。";

/** 只根据当前助手目录重建路径，历史中的绝对路径不能作为读取授权。 */
export async function assistantFileText(
  files: AssistantSessionRuntime, sessionId: string, attachment: SessionAttachment, remaining: number,
): Promise<{ text: string; used: number }> {
  const header = `附件：${attachment.originalName.slice(0, 180)}（${attachment.size} 字节，${attachment.mimeType.slice(0, 128)}）\n`;
  const hint = (reason: string) => ({ text: header + reason, used: 0 });
  if (remaining <= 0) return hint("本轮附件文本已达上限，正文已截断。");
  const source = attachment.extractedTextAbsolutePath || attachment.absolutePath;
  const file = files.resolveAttachmentPath(sessionId, path.basename(source));
  try {
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) return hint(binaryHint);
      const bytes = Buffer.alloc(Math.min(stat.size, MAX_BYTES));
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      // 严格解码整个有界前缀，截断处不完整的 UTF-8 码点留在解码器内。
      const clipped = stat.size > offset;
      let body: string;
      try {
        body = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, offset), { stream: clipped });
      } catch (error) {
        if (error instanceof TypeError) return hint(binaryHint);
        throw error;
      }
      if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(body)) return hint(binaryHint);
      let text = body.slice(0, Math.min(MAX_CHARS, remaining));
      if (/[\ud800-\udbff]$/.test(text)) text = text.slice(0, -1);
      const suffix = clipped || text.length < body.length ? "\n[附件正文已截断]" : "";
      return { text: header + "正文：\n" + text + suffix, used: text.length };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (["ENOENT", "EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) {
      return hint("附件已删除或不可读，请重新上传。");
    }
    throw error;
  }
}
