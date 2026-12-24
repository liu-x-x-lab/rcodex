import path from "node:path";
import { BotGroupValidationError } from "./botgroup-types.js";

export type BotGroupFilePreviewKind = "text" | "image" | "binary";

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const KNOWN_BINARY_EXTENSIONS = new Set([
  ".pptx", ".ppt", ".docx", ".doc", ".xlsx", ".xls", ".pdf", ".zip", ".tar", ".gz", ".tgz", ".bz2",
  ".xz", ".7z", ".rar", ".mp4", ".mov", ".webm", ".mp3", ".wav", ".m4a", ".flac", ".ogg", ".exe",
  ".dll", ".so", ".dylib", ".dmg", ".pkg", ".apk", ".ipa", ".wasm", ".ttf", ".otf", ".woff", ".woff2",
  ".sqlite", ".db", ".bin", ".ico", ".bmp", ".avif",
]);

/** SVG、HTML 只按文本预览，不作为可执行文档返回。 */
export function classifyBotGroupFile(fileName: string): {
  previewKind: BotGroupFilePreviewKind;
  mimeType: string;
} {
  const ext = path.extname(fileName).toLowerCase();
  const imageMime = IMAGE_MIME_BY_EXT[ext];
  if (imageMime) return { previewKind: "image", mimeType: imageMime };
  return KNOWN_BINARY_EXTENSIONS.has(ext)
    ? { previewKind: "binary", mimeType: "application/octet-stream" }
    : { previewKind: "text", mimeType: "text/plain; charset=utf-8" };
}

export function decodeBotGroupFileText(bytes: Buffer): string {
  if (bytes.subarray(0, 4096).includes(0)) {
    throw new BotGroupValidationError("该文件包含二进制内容，请直接下载查看", "botgroup_file_binary", 415);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new BotGroupValidationError("该文件不是 UTF-8 文本格式，请直接下载查看", "botgroup_file_binary", 415);
  }
}
