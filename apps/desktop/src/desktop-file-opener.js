import { proxyId } from "./gateway-profiles.js";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

import { cancelFileResponse, gatewayFileMetadata, startGatewayFileDownload } from "./desktop-file-download.js";
import { DesktopFileOpenCache } from "./desktop-file-open-cache.js";
import {
  assertSafeFileHeader,
  DesktopFileOpenError,
  FILE_HEADER_BYTES,
  fileOpenFailure,
  safeOpenFileName,
  validateFileOpenRequest,
} from "./desktop-file-open-policy.js";
import { gatewayRouteUrl, parseLocalProxyGatewayOrigin, relayGatewayId } from "./gateway-url.js";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "[::ffff:7f00:1]"]);
const DOWNLOAD_TIMEOUT_MS = 180_000;

export function desktopFileCapabilities(shell, platform = process.platform) {
  const supported = ["darwin", "win32", "linux"].includes(platform);
  return {
    canOpenWithSystemApp: supported && typeof shell?.openPath === "function",
    canRevealInFolder: supported && typeof shell?.showItemInFolder === "function",
    platform,
  };
}

function ensureCurrent(context) {
  if (!context.isCurrent()) throw new DesktopFileOpenError("stale");
}

function createDownloadRequest(context, url, token) {
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  const auth = typeof token === "string" && /^[\x21-\x7e]{1,4096}$/.test(token)
    ? { authorization: `Bearer ${token}` }
    : {};
  return async (method, headers = {}) => {
    ensureCurrent(context);
    try {
      return await context.fetch(url, {
        method,
        headers: { ...auth, "accept-encoding": "identity", ...headers },
        credentials: "include",
        cache: "no-store",
        redirect: "error",
        signal,
      });
    } catch {
      throw new DesktopFileOpenError("download_failed");
    }
  };
}

function localFileETag(stats) {
  // 与 Gateway 下载指纹一致；仅有文件名相同不足以授权打开本机路径。
  const fingerprint = `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}`;
  return `"${createHash("sha256").update(fingerprint).digest("hex")}"`;
}

async function validateOpenedFile(file, action, expectedETag) {
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || (expectedETag && localFileETag(stats) !== expectedETag)) {
      throw new DesktopFileOpenError("changed");
    }
    if (action === "default") {
      if (process.platform !== "win32" && (stats.mode & 0o111)) throw new DesktopFileOpenError("unsafe_type");
      const header = Buffer.alloc(FILE_HEADER_BYTES);
      const { bytesRead } = await handle.read(header, 0, header.length, 0);
      assertSafeFileHeader(header.subarray(0, bytesRead), action);
    }
    return localFileETag(stats);
  } finally {
    await handle.close();
  }
}

async function localFileCandidate(hint, action) {
  if (typeof hint !== "string" || hint.length > 4096 || !path.isAbsolute(hint)
      || /^[\\/]{2}/.test(hint) || /[\u0000-\u001f\u007f]/.test(hint)) return null;
  try {
    const original = await fs.lstat(hint);
    if (!original.isFile()) return null;
    const file = await fs.realpath(hint);
    const name = path.basename(file);
    if (safeOpenFileName(path.basename(hint), action) !== path.basename(hint)
        || safeOpenFileName(name, action) !== name) return null;
    return { file, etag: localFileETag(original), length: original.size };
  } catch {
    return null;
  }
}

async function authorizeLocalFile(request, hint, action) {
  const candidate = await localFileCandidate(hint, action);
  if (!candidate) return null;
  let response;
  try {
    response = await request("HEAD");
    if (response.status !== 200) return null;
    const metadata = gatewayFileMetadata(response, action);
    return !metadata.readonly && metadata.etag === candidate.etag && metadata.length === candidate.length
      ? candidate
      : null;
  } catch (error) {
    if (error?.code === "desktop_file_unsafe_type" || error?.code === "desktop_file_stale") throw error;
    return null;
  } finally {
    await cancelFileResponse(response);
  }
}

export class DesktopFileOpener {
  #opening = false;

  constructor({ shell, cache = new DesktopFileOpenCache() }) {
    this.shell = shell;
    this.cache = cache;
  }

  async openRemoteOrLocalFile(value, token, context) {
    if (!context) return fileOpenFailure(new DesktopFileOpenError("forbidden"));
    try {
      ensureCurrent(context);
      const input = validateFileOpenRequest(value);
      const capabilities = desktopFileCapabilities(this.shell);
      if (input.action === "default" ? !capabilities.canOpenWithSystemApp : !capabilities.canRevealInFolder) {
        throw new DesktopFileOpenError("unavailable");
      }
      if (this.#opening) throw new DesktopFileOpenError("busy");
      this.#opening = true;
      try {
        return await this.#open(input, token, context);
      } finally {
        this.#opening = false;
      }
    } catch (error) {
      return fileOpenFailure(error);
    }
  }

  async #open(input, token, context) {
    const gateway = await context.getActiveGateway();
    ensureCurrent(context);
    if (gateway?.origin !== context.origin) throw new DesktopFileOpenError("stale");
    const relayId = relayGatewayId(gateway.origin);
    const proxy = parseLocalProxyGatewayOrigin(context.proxyOrigin);
    if (proxyId(gateway) ? proxy?.gatewayId !== proxyId(gateway) : Boolean(context.proxyOrigin)) {
      throw new DesktopFileOpenError("unavailable");
    }
    const base = proxy?.baseOrigin ?? gateway.origin;
    const request = createDownloadRequest(context, gatewayRouteUrl(base, input.download.path), token);
    const direct = !proxy && !relayId && !input.readonly && !input.download.remoteNode && LOOPBACK_HOSTS.has(new URL(base).hostname);
    const local = direct ? await authorizeLocalFile(request, input.localHintPath, input.action) : null;
    if (local) return this.#present(local.file, input.action, "local", context, local.etag);

    let download;
    try {
      download = await startGatewayFileDownload(request, {
        action: input.action,
        viaRelay: Boolean(relayId),
        maxBytes: this.cache.maxFileBytes,
      });
      ensureCurrent(context);
      const key = [gateway.id, gateway.origin, input.download.path, input.revisionKey];
      const file = await this.cache.materialize(key, download, input.action, context.isCurrent);
      return await this.#present(file, input.action, "cached-download", context);
    } catch (error) {
      throw error instanceof DesktopFileOpenError ? error : new DesktopFileOpenError(download ? "cache_failed" : "download_failed");
    } finally {
      await download?.cancel();
    }
  }

  async #present(file, action, source, context, expectedETag) {
    ensureCurrent(context);
    try {
      const fingerprint = await validateOpenedFile(file, action, expectedETag);
      const latest = await fs.lstat(file);
      if (!latest.isFile() || localFileETag(latest) !== fingerprint) throw new DesktopFileOpenError("changed");
      ensureCurrent(context);
      if (action === "reveal") this.shell.showItemInFolder(file);
      else if (await this.shell.openPath(file)) throw new DesktopFileOpenError("open_failed");
      return { ok: true, openedPath: file, source };
    } catch (error) {
      throw error instanceof DesktopFileOpenError ? error : new DesktopFileOpenError("open_failed");
    }
  }
}
