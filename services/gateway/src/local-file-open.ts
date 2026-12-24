import { launchBrowser } from "./local-browser-launch.js";
import { readBotGroupAttachmentMeta } from "./botgroup/botgroup-attachment.js";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { parseBotGroupFileScope, resolveRegularGroupFile } from "./botgroup/botgroup-files.js";
import { createReferencedFilePolicy, isPathInsideDirectory, isSensitiveReferencedFilePath } from "./botgroup/botgroup-referenced-file-path.js";
import { assertReferencedFileCopySize, copyVerifiedGroupFile } from "./botgroup/botgroup-referenced-file-transfers.js";
import { groupFileChanged, openReferencedBotGroupFile, openVerifiedGroupFile } from "./botgroup/botgroup-referenced-files.js";
import type { BotGroupService } from "./botgroup/botgroup-service.js";
import { assertValidGroupId, BotGroupValidationError } from "./botgroup/botgroup-types.js";
import { isStrictDirectLoopback } from "./gateway-loopback-origin.js";
import { JsonBodyReadError, readJsonBody } from "./http-json-body.js";
import { NO_STORE_HEADERS, writeJson } from "./routes/gateway-http-utils.js";

const runFile = promisify(execFile);
const MAX_LOCAL_OPEN_COPIES = 32;
const LOCAL_OPEN_COPY_TTL_MS = 15 * 60_000;
const DANGEROUS_EXTENSIONS = new Set([
  "app", "command", "tool", "pkg", "dmg", "mpkg", "action", "workflow", "applescript", "scpt", "scptd",
  "terminal", "webloc", "inetloc", "fileloc", "mobileconfig", "prefpane", "kext", "dylib", "so", "bundle",
  "exe", "msi", "msp", "msu", "bat", "cmd", "com", "scr", "pif", "vbs", "vbe", "js", "jse", "wsf", "wsh",
  "ps1", "psm1", "psd1", "hta", "lnk", "url", "reg", "inf", "scf", "cpl", "dll", "jar", "application",
  "appref-ms", "chm", "sh", "bash", "zsh", "fish", "csh", "ksh", "py", "rb", "pl", "php",
  "svg", "svgz", "desktop", "run", "elf", "appimage", "deb", "rpm", "mjs", "cjs", "wasm", "bin",
]);

type LocalOpenAction = "default" | "reveal" | "browser";
let localOpenCopies = 0;

function isLoopbackHostAndOrigin(headers: http.IncomingHttpHeaders): boolean {
  const host = headers.host?.toLowerCase();
  if (!host || !/^(?:localhost|127\.0\.0\.1|\[::1\]|\[::ffff:(?:127\.0\.0\.1|7f00:1)\])(?::\d{1,5})?$/.test(host)) return false;
  if (headers["sec-fetch-site"] === "cross-site") return false;
  if (headers.origin === undefined) return true;
  try {
    const origin = new URL(headers.origin);
    return (origin.protocol === "http:" || origin.protocol === "https:") && origin.host.toLowerCase() === host;
  } catch {
    return false;
  }
}

function dangerousFileName(fileName: string): boolean {
  return fileName.normalize("NFKC").toLowerCase().split(".").slice(1)
    .some((suffix) => DANGEROUS_EXTENSIONS.has(suffix.trim()));
}

function isBrowserHtml(name: string): boolean {
  return /^\.html?$/i.test(path.extname(name)) && !dangerousFileName(name);
}

function browserHtmlOnly() {
  return new BotGroupValidationError("仅允许打开不可执行的 HTML 文件", "local_app_open_browser_html_only", 403);
}

async function launchLocalFile(action: LocalOpenAction, filePath: string): Promise<void> {
  if (action === "browser" && ["darwin", "win32", "linux"].includes(process.platform)) return launchBrowser(filePath);
  const options = { timeout: 10_000, maxBuffer: 64 * 1024, windowsHide: true };
  if (process.platform === "darwin") {
    await runFile("/usr/bin/open", action === "reveal" ? ["-R", filePath] : [filePath], options);
  } else if (process.platform === "win32") {
    if (action === "reveal") {
      await runFile("explorer.exe", [`/select,${filePath}`], options);
    } else {
      await runFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference = 'Stop'; Invoke-Item -LiteralPath $env:RCODEX_LOCAL_OPEN_PATH"], {
        ...options, env: { ...process.env, RCODEX_LOCAL_OPEN_PATH: filePath },
      });
    }
  } else if (process.platform === "linux") {
    await runFile("xdg-open", [action === "reveal" ? path.dirname(filePath) : filePath], options);
  } else {
    throw new BotGroupValidationError("当前系统不支持本机打开", "local_app_open_unsupported_platform", 400);
  }
}

function badOpenRequest(): BotGroupValidationError {
  return new BotGroupValidationError("需要提供群文件位置或访问票据，以及打开动作", "local_app_open_invalid_request", 400);
}

export async function handleLocalFileOpenRoute(input: {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  method: string;
  pathname: string;
  authorized: boolean;
  allowLocalAppOpen: boolean;
  service: BotGroupService;
  allowedFilesystemRoots: string[];
  launch?: typeof launchLocalFile;
}): Promise<boolean> {
  if (input.method !== "POST" || (input.pathname !== "/files/open-local" && input.pathname !== "/api/files/open-local")) return false;
  const { req, res } = input;
  const send = (status: number, body: unknown) => writeJson(res, status, body, NO_STORE_HEADERS);
  if (!input.authorized) {
    send(401, { ok: false, error: "unauthorized" });
    return true;
  }
  if (!input.allowLocalAppOpen) {
    send(403, { ok: false, error: "local_app_open_disabled" });
    return true;
  }
  if (!isStrictDirectLoopback(req) || !isLoopbackHostAndOrigin(req.headers)) {
    send(403, { ok: false, error: "local_app_open_direct_loopback_required" });
    return true;
  }

  try {
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? "")) throw badOpenRequest();
    const body = await readJsonBody(req, 16 * 1024) as Record<string, unknown> | null;
    if (!body || typeof body.groupId !== "string" || (body.action !== "default" && body.action !== "reveal" && body.action !== "browser")
      || body.absolutePath !== undefined || body.appId !== undefined) throw badOpenRequest();
    const groupId = assertValidGroupId(body.groupId);
    const fileAccess = { store: input.service.store, groupId, allowedFilesystemRoots: input.allowedFilesystemRoots };
    const source = await (async () => {
      if (body.fileToken !== undefined) {
        if (body.attachmentId !== undefined || typeof body.fileToken !== "string" || body.scope !== undefined || body.path !== undefined) throw badOpenRequest();
        return openReferencedBotGroupFile({ ...fileAccess, fileToken: body.fileToken });
      }
      let relativePath = body.path;
      let requestedScope = body.scope;
      if (body.attachmentId !== undefined) {
        if (body.action !== "browser" || typeof body.attachmentId !== "string" || relativePath !== undefined || requestedScope !== undefined) throw badOpenRequest();
        const dir = fileAccess.store.attachmentsDir(groupId);
        const meta = await readBotGroupAttachmentMeta(dir, groupId, body.attachmentId);
        if (!meta) throw new BotGroupValidationError("附件不存在", "botgroup_attachment_not_found", 404);
        // 仅取本群附件目录下与 ID 匹配的文件名，继续走群文件边界与句柄校验。
        const name = path.basename(meta.absolutePath);
        if (path.join(dir, name) !== meta.absolutePath || !name.startsWith(meta.id + "-")) throw badOpenRequest();
        if (!isBrowserHtml(meta.originalName)) throw browserHtmlOnly();
        relativePath = name;
        requestedScope = "attachments";
      }
      if (body.action === "browser" && (typeof requestedScope !== "string" || !requestedScope.trim())) throw badOpenRequest();
      if (typeof relativePath !== "string" || (requestedScope !== undefined && typeof requestedScope !== "string")) throw badOpenRequest();
      const scope = parseBotGroupFileScope(requestedScope ?? null);
      const file = await resolveRegularGroupFile({
        ...fileAccess,
        service: input.service,
        relativePath,
        scope,
      });
      const realPath = await fs.realpath(file.absolutePath).catch(() => undefined);
      if (!realPath) throw groupFileChanged();
      const { store } = fileAccess;
      const policy = await createReferencedFilePolicy(input.allowedFilesystemRoots, store.rootDir, store.managedReadableRoots());
      const dataRoot = store.getGroupManagedDataRoot(groupId) ?? path.dirname(store.rootDir);
      // 本群交付和附件由自身作用域授权。以数据根为锚点，防止整个 workspace 被替换为软链。
      const managed = isPathInsideDirectory(file.absolutePath, path.join(dataRoot, "botgroups"));
      const permitted = managed
        ? realPath === path.join(await fs.realpath(dataRoot), path.relative(dataRoot, file.absolutePath))
          && (scope === "attachments" || (!policy.sensitive(file.absolutePath) && !policy.sensitive(realPath)))
        : policy.permits(file.absolutePath) && policy.permits(realPath);
      if (!permitted || isSensitiveReferencedFilePath(file.relativePath)) {
        throw new BotGroupValidationError("本机打开不允许访问此文件", "local_app_open_path_forbidden", 403);
      }
      return openVerifiedGroupFile(realPath, file.etag);
    })();

    let directory: string | undefined;
    let copyReserved = false;
    let keepCopy = false;
    try {
      const displayName = path.basename(source.realPath);
      if (body.action === "browser" && (!isBrowserHtml(displayName) || (source.stats.mode & 0o111) !== 0)) throw browserHtmlOnly();
      if (body.action === "default" && (dangerousFileName(displayName) || (source.stats.mode & 0o111) !== 0)) {
        throw new BotGroupValidationError("不允许用本机应用打开此类型，只能在文件夹中定位", "local_app_open_dangerous_type", 403);
      }
      assertReferencedFileCopySize(source);
      if (localOpenCopies >= MAX_LOCAL_OPEN_COPIES) {
        throw new BotGroupValidationError("本机打开的临时文件过多，请稍后重试", "local_app_open_busy", 503);
      }
      localOpenCopies += 1;
      copyReserved = true;
      directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-local-open-"));
      const copy = path.join(directory, displayName);
      await copyVerifiedGroupFile(source, copy);
      await fs.chmod(copy, 0o444);
      await (input.launch ?? launchLocalFile)(body.action, copy);
      const retainedDirectory = directory;
      setTimeout(() => {
        void fs.rm(retainedDirectory, { recursive: true, force: true }).catch(() => undefined).finally(() => { localOpenCopies -= 1; });
      }, LOCAL_OPEN_COPY_TTL_MS).unref();
      keepCopy = true;
      send(200, { ok: true, action: body.action });
    } finally {
      await source.handle.close();
      if (!keepCopy && copyReserved) {
        if (directory) await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined);
        localOpenCopies -= 1;
      }
    }
  } catch (error) {
    if (error instanceof BotGroupValidationError) {
      send(error.statusCode, { ok: false, error: error.code, message: error.message });
    } else if (error instanceof JsonBodyReadError) {
      send(error.code === "request_body_too_large" ? 413 : 400, { ok: false, error: error.code });
    } else if (!res.headersSent) {
      send(500, { ok: false, error: "local_app_open_failed", message: "未能打开本机文件副本" });
    }
  }
  return true;
}
