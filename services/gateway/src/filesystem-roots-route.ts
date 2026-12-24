import { JsonBodyReadError } from "./http-json-body.js";
import { FilesystemRootsError, FilesystemRootsStore } from "./filesystem-roots-store.js";

const messages: Record<string, string> = {
  filesystem_root_invalid: "请输入不超过 4096 字符的绝对目录路径。",
  filesystem_root_not_directory: "指定路径不是目录。",
  filesystem_root_unavailable: "目录不存在或当前 Gateway 无权访问。",
  filesystem_roots_limit: "最多可添加 32 个授权根目录。",
  filesystem_roots_busy: "添加请求过多，请稍后重试。",
  filesystem_roots_storage_failed: "授权根目录保存失败，请稍后重试。",
};

export async function handleFilesystemRootsRoute(request: {
  method: string; pathname: string; authorized: boolean; readBody: () => Promise<unknown>;
}, store: FilesystemRootsStore, publish: (canonicalRoot: string) => void) {
  if (request.pathname !== "/filesystem/roots") return null;
  if (!request.authorized) return { statusCode: 401, body: { error: "unauthorized", message: "缺少有效认证信息" } };
  if (request.method === "GET") return { statusCode: 200, body: store.snapshot() };
  if (request.method !== "POST") return { statusCode: 405, body: { error: "method_not_allowed" } };
  try {
    const body = await request.readBody();
    const input = body && typeof body === "object" && !Array.isArray(body) ? (body as { path?: unknown }).path : undefined;
    const result = await store.add(input);
    // 子目录继承已有授权；只向持有列表副本的服务发布实际根目录。
    if (result.roots.includes(result.path)) publish(result.path);
    return { statusCode: 200, body: result };
  } catch (error) {
    if (error instanceof FilesystemRootsError) return { statusCode: error.statusCode,
      body: { error: error.code, message: messages[error.code] } };
    if (error instanceof JsonBodyReadError) return { statusCode: error.code === "request_body_too_large" ? 413 : 400,
      body: { error: error.code, message: error.code === "request_body_too_large" ? "请求体不能超过 8 KiB。" : "请求体不是合法 JSON。" } };
    return { statusCode: 500, body: { error: "filesystem_roots_storage_failed", message: messages.filesystem_roots_storage_failed } };
  }
}
