import fs from "node:fs/promises";
import type { Stats } from "node:fs";
import type http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ConsoleAssetEtagCache,
  isConsoleCompressedSidecarPath,
  matchesIfNoneMatch,
  preferredConsoleEncodings,
  type ConsoleContentEncoding,
} from "./console-asset-encoding.js";
import { pipeFileToResponse } from "./http-file-stream.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const consoleAssetsDir = path.resolve(currentDir, "console-assets");
const consoleV2AssetsDir = path.resolve(currentDir, "console-v2");
const defaultEtagCache = new ConsoleAssetEtagCache();

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml; charset=utf-8",
  ".woff2": "font/woff2",
};

function isPathInside(parent: string, child: string): boolean {
  const relativePath = path.relative(parent, child);
  if (path.basename(child).toLowerCase().startsWith(".console-assets-history.json")) return false;
  return relativePath === "" || (!relativePath.startsWith("..") && !path.isAbsolute(relativePath));
}

type ServeConsoleAssetOptions = {
  assetsDir?: string;
  etagCache?: ConsoleAssetEtagCache;
};

function resolveConsoleAsset(pathname: string, assetsDir: string): string | undefined {
  if (pathname === "/console" || pathname === "/console/") {
    return path.join(assetsDir, "index.html");
  }

  if (!pathname.startsWith("/console/")) {
    return undefined;
  }

  const encodedAssetPath = pathname.slice("/console/".length);
  let assetPath: string;
  try {
    assetPath = decodeURIComponent(encodedAssetPath);
  } catch {
    return undefined;
  }

  if (assetPath.length === 0 || assetPath.includes("\0")) {
    return undefined;
  }
  if (isConsoleCompressedSidecarPath(assetPath)) {
    return undefined;
  }

  const resolvedPath = path.resolve(assetsDir, assetPath);
  if (!isPathInside(assetsDir, resolvedPath)) {
    return undefined;
  }
  return resolvedPath;
}

function writeConsoleAssetNotFound(res: http.ServerResponse): void {
  res.writeHead(404, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify({
    error: "console_asset_not_found",
    message: "找不到 Gateway Web 管理台资源。",
  }));
}

async function selectEncodedAsset(
  assetPath: string,
  originalMtimeMs: number,
  acceptedEncodings: ConsoleContentEncoding[],
): Promise<{
  assetPath: string;
  encoding?: ConsoleContentEncoding;
  stats: Stats;
} | undefined> {
  for (const encoding of acceptedEncodings) {
    const sidecarPath = `${assetPath}.${encoding === "gzip" ? "gz" : "br"}`;
    const stats = await fs.stat(sidecarPath).catch(() => undefined);
    if (stats?.isFile() && stats.mtimeMs >= originalMtimeMs) {
      return { assetPath: sidecarPath, encoding, stats };
    }
  }
  return undefined;
}

export async function serveConsoleAsset(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  options: ServeConsoleAssetOptions = {},
): Promise<boolean> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return false;
  }

  if (pathname === "/console/") {
    res.writeHead(308, {
      "Location": "/console",
      "Cache-Control": "no-store",
    });
    res.end();
    return true;
  }

  const assetsDir = path.resolve(options.assetsDir ?? consoleAssetsDir);
  const assetPath = resolveConsoleAsset(pathname, assetsDir);
  if (!assetPath) {
    if (pathname === "/console" || pathname.startsWith("/console/")) {
      writeConsoleAssetNotFound(res);
      return true;
    }
    return false;
  }

  return sendAsset(req, res, pathname, assetsDir, assetPath, options, pathname.startsWith("/console/vendor/"));
}

let windowStart = 0;
let warnings = 0;
async function warnAsset(req: http.IncomingMessage, pathname: string, dir: string, status: number, code: string) {
  if (Date.now() - windowStart >= 60_000) {
    windowStart = Date.now();
    warnings = 0;
  }
  if (warnings >= 10) return;
  warnings++;
  let referer = "";
  try {
    // 只保留挂载路径，去除中继标识、查询串和业务路径。
    referer = new URL(req.headers.referer ?? "").pathname.match(/\/console(?:-v2)?(?:\/|$)/)?.[0] ?? "";
  } catch {
    referer = "";
  }
  const html = await fs.readFile(path.join(dir, "index.html"), "utf8").catch(() => "");
  const entry = html.match(/<script\b[^>]*?\ssrc=["'](?:\.\/|\/)?assets\/([\w.-]+\.js)["']/i)?.[1] ?? "unknown";
  const safePath = pathname.match(/^\/console(?:-v2)?\/assets\/[\w.-]+$/)?.[0] ?? "/console/";
  console.warn("console_asset_error", { pathname: safePath.slice(0, 200), entry, referer, status, code });
}

async function sendAsset(
  req: http.IncomingMessage, res: http.ServerResponse, pathname: string, dir: string,
  assetPath: string, options: ServeConsoleAssetOptions, immutable: boolean, fallback = false,
): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    let file: fs.FileHandle | undefined;
    try {
      let stats = await fs.stat(assetPath).catch(error => {
        if (fallback && error.code === "ENOENT") return undefined;
        throw error;
      });
      if (!stats?.isFile() && fallback) {
        assetPath = path.join(dir, "index.html");
        stats = await fs.stat(assetPath);
      }
      if (!stats?.isFile()) {
        writeConsoleAssetNotFound(res);
        if (immutable) await warnAsset(req, pathname, dir, 404, "EISDIR");
        return true;
      }
      const encoded = await selectEncodedAsset(assetPath, stats.mtimeMs,
        preferredConsoleEncodings(req.headers["accept-encoding"]));
      const selected = encoded?.assetPath ?? assetPath;
      // 在写出状态码前固定同一文件，避免切换后 ETag、长度与响应实体跨版本。
      file = await fs.open(selected, "r");
      const actual = await file.stat();
      const etag = await (options.etagCache ?? defaultEtagCache).get(selected, actual, file);
      const extension = path.extname(assetPath).toLowerCase();
      const headers: Record<string, string | number> = {
        "Content-Type": MIME_TYPES[extension] ?? "application/octet-stream",
        "Cache-Control": extension === ".html" ? "no-store"
          : immutable ? "public, max-age=31536000, immutable" : "public, max-age=300",
        "ETag": etag,
        "Vary": "Accept-Encoding",
      };
      if (encoded?.encoding) headers["Content-Encoding"] = encoded.encoding;
      if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
        res.writeHead(304, headers);
        res.end();
        return true;
      }
      headers["Content-Length"] = actual.size;
      res.writeHead(200, headers);
      if (req.method === "HEAD") res.end();
      else await pipeFileToResponse(file, res);
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "UNKNOWN";
      if (!res.headersSent && code === "ENOENT" && !attempt) {
        await new Promise(resolve => setTimeout(resolve, 30));
        continue;
      }
      if (res.headersSent) {
        res.destroy();
        await warnAsset(req, pathname, dir, res.statusCode, code);
      } else if (["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ENAMETOOLONG"].includes(code)) {
        writeConsoleAssetNotFound(res);
        if (/^\/console(?:-v2)?\/assets\//.test(pathname)) await warnAsset(req, pathname, dir, 404, code);
      } else {
        res.writeHead(500, { "Cache-Control": "no-store" });
        res.end();
        await warnAsset(req, pathname, dir, 500, code);
      }
      return true;
    } finally {
      await file?.close();
    }
  }
}

/**
 * 托管新版 React + shadcn/ui Console 静态构建产物（支持挂载在 /console 或 /console-v2）。
 * 统一重定向不带斜杠的根路径 -> 带斜杠路径，确保相对路径 ./assets/* 在直连与 /g/<id>/ 中继下都能正确解析。
 */
async function serveSpaConsoleBundle(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  mountPrefix: "/console" | "/console-v2",
  options: ServeConsoleAssetOptions = {},
): Promise<boolean> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return false;
  }
  const slashPrefix = `${mountPrefix}/`;
  if (pathname !== mountPrefix && !pathname.startsWith(slashPrefix)) {
    return false;
  }

  if (pathname === mountPrefix) {
    res.writeHead(308, {
      "Location": slashPrefix,
      "Cache-Control": "no-store",
    });
    res.end();
    return true;
  }

  const assetsDir = path.resolve(options.assetsDir ?? consoleV2AssetsDir);
  const subPath = pathname.slice(slashPrefix.length);
  let decodedSubPath = "";
  if (subPath.length > 0) {
    try {
      decodedSubPath = decodeURIComponent(subPath);
    } catch {
      writeConsoleAssetNotFound(res);
      return true;
    }
    if (decodedSubPath.includes("\0") || isConsoleCompressedSidecarPath(decodedSubPath)) {
      writeConsoleAssetNotFound(res);
      return true;
    }
  }

  const candidatePath = decodedSubPath
    ? path.resolve(assetsDir, decodedSubPath)
    : path.join(assetsDir, "index.html");
  if (!isPathInside(assetsDir, candidatePath)) {
    writeConsoleAssetNotFound(res);
    return true;
  }

  const hashed = pathname.startsWith(slashPrefix + "assets/");
  return sendAsset(req, res, pathname, assetsDir, candidatePath, options, hashed,
    !hashed && !!decodedSubPath && !path.extname(decodedSubPath));
}

export async function serveConsoleV2Asset(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  options: ServeConsoleAssetOptions = {},
): Promise<boolean> {
  return serveSpaConsoleBundle(req, res, pathname, "/console-v2", options);
}

/**
 * 正式 Gateway Console 统一静态资源入口（纯 V2 运行时）：
 * - /console 与 /console/* 仅托管新版 dist/console-v2，移除缺产物静默回退 V1 逻辑；
 * - /console-v2 与 /console-v2/* 作为 V2 兼容别名保留；
 * - /console-v1 与 /console-v1/* 统一 308 重定向至 /console/。
 */
export async function servePrimaryConsoleAsset(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  options: {
    v2AssetsDir?: string;
    etagCache?: ConsoleAssetEtagCache;
  } = {},
): Promise<boolean> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return false;
  }

  if (pathname === "/console" || pathname.startsWith("/console/")) {
    return serveSpaConsoleBundle(req, res, pathname, "/console", {
      assetsDir: options.v2AssetsDir,
      etagCache: options.etagCache,
    });
  }

  if (pathname === "/console-v2" || pathname.startsWith("/console-v2/")) {
    return serveConsoleV2Asset(req, res, pathname, {
      assetsDir: options.v2AssetsDir,
      etagCache: options.etagCache,
    });
  }

  if (pathname === "/console-v1" || pathname.startsWith("/console-v1/")) {
    res.writeHead(308, {
      "Location": "/console/",
      "Cache-Control": "no-store",
    });
    res.end();
    return true;
  }

  return false;
}
