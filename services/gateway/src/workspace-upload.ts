import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import Busboy from "busboy";
import { UPLOAD_TEMP_PREFIX } from "./workspace-file.js";
import {
  checkUploadName, pinUploadDirectory, resolveUploadDirectory, uploadDirectory,
  UploadError, type UploadRoot,
} from "./workspace-upload-path.js";

export const MAX_WORKSPACE_UPLOAD_BYTES = 16 * 1024 * 1024;
const MAX_REQUEST = MAX_WORKSPACE_UPLOAD_BYTES + 64 * 1024;
const MAX_ACTIVE = 4;
const MIN_FREE = 64 * 1024 * 1024;
let active = 0;

function tooLarge() {
  return new UploadError(413, "upload_too_large", "单个文件不能超过 16 MiB。");
}

function malformed() {
  return new UploadError(400, "invalid_upload", "请通过 file 字段上传一个文件。");
}

async function receive(req: http.IncomingMessage, temp: string, signal: AbortSignal) {
  let parser: ReturnType<typeof Busboy>;
  try {
    parser = Busboy({
      headers: req.headers, defParamCharset: "utf8", preservePath: true,
      limits: { files: 1, fields: 0, parts: 2, fileSize: MAX_WORKSPACE_UPLOAD_BYTES + 1 },
    });
  } catch {
    throw malformed();
  }
  let bytes = 0;
  let name = "";
  let failure: Error | undefined;
  let writing: Promise<void> | undefined;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      if (bytes > MAX_REQUEST) done(tooLarge());
      else done(null, chunk);
    },
  });
  // 不把 req 放入 pipeline，解析失败时仍可发送 400/413。等写流关闭后再清理。
  const fail = (error: Error) => {
    failure ??= error;
    queueMicrotask(() => limit.destroy(error));
  };
  parser.on("filesLimit", () => fail(malformed()));
  parser.on("fieldsLimit", () => fail(malformed()));
  parser.on("partsLimit", () => fail(malformed()));
  parser.on("file", (field, file, info) => {
    // 表单被截断时 Busboy 先关闭文件流，随后解析器才报错。保留已登记的磁盘或限额错误。
    file.on("error", error => fail(error instanceof UploadError ? error : malformed()));
    try {
      if (field !== "file" || !info.filename || writing) throw malformed();
      checkUploadName(info.filename);
      name = info.filename;
      file.on("limit", () => fail(tooLarge()));
      const output = createWriteStream(temp, { flags: "wx", mode: 0o600 });
      output.once("error", fail);
      writing = pipeline(file, output, { signal }).catch(fail);
    } catch (error) {
      file.resume();
      fail(error instanceof Error ? error : malformed());
    }
  });
  const onError = (error: Error) => fail(error);
  req.on("error", onError);
  try {
    const parsing = pipeline(limit, parser, { signal });
    req.pipe(limit);
    await parsing;
  } catch (error) {
    failure ??= error instanceof UploadError ? error : malformed();
  } finally {
    req.unpipe(limit);
    req.off("error", onError);
    await writing;
  }
  signal.throwIfAborted();
  if (failure) throw failure;
  if (!writing || !name) throw malformed();
  const size = (await fs.stat(temp)).size;
  if (size > MAX_WORKSPACE_UPLOAD_BYTES) throw tooLarge();
  return { name, size };
}

interface UploadRequest {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  searchParams: URLSearchParams;
  allowedFilesystemRoots: string[];
  dataDir: string;
  resolveRoot: () => Promise<UploadRoot>;
}

async function upload(input: UploadRequest, signal: AbortSignal) {
  const { req, searchParams, allowedFilesystemRoots, dataDir } = input;
  if (Number(req.headers["content-length"]) > MAX_REQUEST) throw tooLarge();
  if (!/^multipart\/form-data\s*;/i.test(req.headers["content-type"] ?? "")) throw malformed();
  for (const key of ["path", "scope", "workspacePath"]) {
    if (searchParams.getAll(key).length > 1) throw malformed();
  }
  const relative = uploadDirectory(searchParams.get("path") ?? "");
  const resolve = async (initial: boolean) =>
    resolveUploadDirectory(await input.resolveRoot(), relative, allowedFilesystemRoots, dataDir, initial);
  const pin = await pinUploadDirectory(await resolve(true));
  try {
    const disk = await fs.statfs(pin.anchor);
    if (disk.bavail * disk.bsize < MIN_FREE + MAX_ACTIVE * MAX_WORKSPACE_UPLOAD_BYTES) {
      throw new UploadError(507, "upload_no_space", "服务器可用空间不足。");
    }
    signal.throwIfAborted();
    const stage = await fs.mkdtemp(path.join(pin.anchor, UPLOAD_TEMP_PREFIX));
    const temp = path.join(stage, "payload");
    try {
      const { name, size } = await receive(req, temp, signal);
      // 重新检查所属项目、根目录和目标目录身份。link 仅能原子创建新名字，绝不覆盖同名文件。
      await pin.verify(await resolve(false));
      signal.throwIfAborted();
      const destination = path.join(pin.anchor, name);
      try {
        await fs.link(temp, destination);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST" && (await fs.lstat(destination)).isSymbolicLink()) {
          throw new UploadError(403, "upload_forbidden", "不能向符号链接上传文件。");
        }
        throw error;
      }
      return { ok: true, name, relativePath: path.posix.join(relative, name), size };
    } finally {
      // 发布成功后清理失败不能让客户端误认为未提交。只清理本次创建的临时文件。
      try {
        await fs.rm(temp, { force: true });
        await fs.rmdir(stage);
      } catch (error) {
        console.warn("[workspace-upload] 临时文件清理失败", { code: (error as NodeJS.ErrnoException).code });
      }
    }
  } finally {
    await pin.close();
  }
}

function uploadFailure(error: unknown): UploadError {
  if (error instanceof UploadError) return error;
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "EEXIST") return new UploadError(409, "file_exists", "已存在同名文件或目录。");
  if (code === "ENOENT" || code === "ENOTDIR") return new UploadError(404, "directory_not_found", "目录不存在。");
  if (code === "ENOSPC" || code === "EDQUOT") return new UploadError(507, "upload_no_space", "服务器可用空间不足。");
  if (code === "EACCES" || code === "EPERM" || code === "EROFS" || code === "ELOOP") {
    return new UploadError(403, "upload_forbidden", "该目录不允许上传。");
  }
  if (error instanceof Error && (error.name === "BotGroupValidationError" || error.name === "TaskBotValidationError")) {
    const known = error as Error & { statusCode: number; code: string };
    return new UploadError(known.statusCode, known.code, known.message);
  }
  console.warn("[workspace-upload] 上传失败", { code, type: error instanceof Error ? error.name : "unknown" });
  return new UploadError(500, "upload_failed", "文件上传失败。");
}

export async function handleWorkspaceUpload(input: UploadRequest): Promise<void> {
  const { req, res } = input;
  const controller = new AbortController();
  const abort = () => controller.abort(malformed());
  const timer = setTimeout(() => controller.abort(new UploadError(408, "upload_timeout", "上传超时。")), 120_000);
  req.once("aborted", abort);
  res.once("close", abort);
  let status = 201;
  let body: unknown;
  try {
    if (active >= MAX_ACTIVE) throw new UploadError(429, "upload_busy", "同时上传的文件过多，请稍后重试。");
    active++;
    try {
      body = await upload(input, controller.signal);
    } finally {
      active--;
    }
  } catch (error) {
    const reason = uploadFailure(error);
    status = reason.statusCode;
    body = { ok: false, error: reason.code, message: reason.message };
    req.resume();
  } finally {
    clearTimeout(timer);
    req.off("aborted", abort);
    res.off("close", abort);
  }
  if (res.destroyed) return;
  if (!req.complete && req.httpVersionMajor === 1) res.setHeader("Connection", "close");
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}
