export const SESSION_FILE_DOWNLOAD_CHUNK_BYTES = 4 * 1024 * 1024;
export const RELAY_SESSION_FILE_DOWNLOAD_CHUNK_BYTES = 2 * 1024 * 1024;
const SAVE_FILE_PICKER_WRITE_DENIED_ERRORS = new Set(["NotAllowedError", "SecurityError"]);
const RELAY_GATEWAY_PATH_PATTERN = /^\/gw-[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?(?:\/|$)/i;

export function isRelayGatewayPath(pathOrUrl = "") {
  const raw = String(pathOrUrl || "").trim();
  if (!raw) return false;
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    try {
      return RELAY_GATEWAY_PATH_PATTERN.test(new URL(raw).pathname);
    } catch {
      return false;
    }
  }
  return RELAY_GATEWAY_PATH_PATTERN.test(raw);
}

export function resolveSessionFileDownloadChunkBytes(
  pathOrUrl = "",
  locationPathname = globalThis.location?.pathname || "",
) {
  return isRelayGatewayPath(pathOrUrl) || isRelayGatewayPath(locationPathname)
    ? RELAY_SESSION_FILE_DOWNLOAD_CHUNK_BYTES
    : SESSION_FILE_DOWNLOAD_CHUNK_BYTES;
}

export function canUseSaveFilePicker({
  windowRef = globalThis.window,
  navigatorRef = globalThis.navigator,
  state = null,
} = {}) {
  if (state?.writeBlocked) return false;
  if (!windowRef || typeof windowRef.showSaveFilePicker !== "function") return false;
  if (windowRef.isSecureContext === false) return false;
  // 嵌套 iframe 与 Electron 壳层（受限权限策略会拒绝 FileSystemFileHandle.createWritable）
  // 直接跳过 showSaveFilePicker，改走单次浏览器/原生 Blob 下载，避免弹出无权写入的保存框或留下 0 字节空文件。
  try {
    if (windowRef.top && windowRef.self !== windowRef.top) return false;
  } catch {
    return false;
  }
  const userAgent = String(navigatorRef?.userAgent || "");
  if (/\bElectron\//i.test(userAgent)) return false;
  return true;
}

export async function acquireSaveFileWritable({
  suggestedName = "download",
  windowRef = globalThis.window,
  navigatorRef = globalThis.navigator,
  state = null,
} = {}) {
  if (!canUseSaveFilePicker({ windowRef, navigatorRef, state })) {
    return undefined;
  }
  let handle;
  try {
    handle = await windowRef.showSaveFilePicker({ suggestedName: suggestedName || "download" });
  } catch (pickerError) {
    // 未取得文件句柄时才允许回退普通浏览器下载；用户主动取消不发起下载请求。
    if (pickerError?.name === "AbortError") {
      throw pickerError;
    }
    return undefined;
  }
  if (!handle) {
    return undefined;
  }
  try {
    return await handle.createWritable();
  } catch (writableError) {
    // 浏览器或宿主策略在写入开始前即拒绝创建可写流时，记住当前会话不再走选择器并回退 Blob 下载；
    // 其他 I/O 或磁盘错误仍直接抛出，避免已创建目标文件后触发第二次保存。
    if (SAVE_FILE_PICKER_WRITE_DENIED_ERRORS.has(writableError?.name)) {
      if (state) state.writeBlocked = true;
      return undefined;
    }
    throw writableError;
  }
}

function checkCancelled(signal) {
  if (signal?.aborted) throw new DOMException("下载已取消", "AbortError");
}

function reportProgress(onProgress, receivedBytes, totalBytes) {
  if (typeof onProgress !== "function") return;
  const percent = totalBytes === null
    ? null
    : totalBytes === 0
      ? 100
      : Math.min(100, Math.max(0, (receivedBytes / totalBytes) * 100));
  onProgress({ receivedBytes, totalBytes, percent });
}

export async function downloadFileInChunks(
  request,
  path,
  { signal, writable, onProgress, chunkBytes } = {},
) {
  const effectiveChunkBytes = Number.isSafeInteger(chunkBytes) && chunkBytes > 0
    ? chunkBytes
    : resolveSessionFileDownloadChunkBytes(path);
  let offset = 0;
  let total = null;
  let etag = null;
  const parts = [];
  try {
    do {
      checkCancelled(signal);
      const response = await request(path, {
        signal,
        headers: {
          Range: `bytes=${offset}-${offset + effectiveChunkBytes - 1}`,
          ...(etag ? { "If-Match": etag } : {}),
        },
      });
      checkCancelled(signal);
      if (response.status === 416 && offset === 0 && response.headers.get("content-range") === "bytes */0") {
        await response.body?.cancel();
        total = 0;
        reportProgress(onProgress, 0, total);
        break;
      }
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.message || "下载文件失败");
      }
      const receivedEtag = response.headers.get("etag");
      let expectedLength = null;
      if (response.status === 206) {
        const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") || "");
        const start = Number(match?.[1]);
        const end = Number(match?.[2]);
        const size = Number(match?.[3]);
        if (!match || ![start, end, size].every(Number.isSafeInteger) || start !== offset || size <= end || end !== Math.min(offset + effectiveChunkBytes, size) - 1 || (total !== null && total !== size) || !receivedEtag || (etag && etag !== receivedEtag)) {
          await response.body?.cancel();
          throw new Error("文件已变化或下载响应无效，请重新下载。");
        }
        total = size;
        etag = receivedEtag;
        expectedLength = end - start + 1;
      } else if (response.status === 200 && offset === 0) {
        // 兼容旧 Gateway 的完整响应；同样按网络流保存，不在 JS 堆中累积 ArrayBuffer。
        const length = response.headers.get("content-length");
        expectedLength = length === null ? null : Number(length);
        if (expectedLength !== null && (!Number.isSafeInteger(expectedLength) || expectedLength < 0)) {
          await response.body?.cancel();
          throw new Error("下载响应无效，请重新下载。");
        }
        total = expectedLength;
      } else {
        await response.body?.cancel();
        throw new Error("文件已变化或下载响应无效，请重新下载。");
      }
      reportProgress(onProgress, offset, total);
      let received = 0;
      const reader = response.body?.getReader();
      if (!reader) throw new Error("下载响应无效，请重新下载。");
      try {
        while (true) {
          checkCancelled(signal);
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (expectedLength !== null && received > expectedLength) throw new Error("文件下载不完整，请重试。");
          reportProgress(onProgress, offset + received, total);
          if (writable) {
            await writable.write(value);
          } else {
            // 兼容浏览器由 Blob 管理下载数据；只在流式保存分支保证固定内存占用。
            parts.push(new Blob([value]));
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      if (expectedLength !== null && received !== expectedLength) throw new Error("文件下载不完整，请重试。");
      offset += received;
      if (response.status === 200 && total === null) total = offset;
      reportProgress(onProgress, offset, total);
    } while (offset < total);
    checkCancelled(signal);
    if (writable) {
      await writable.close();
      return null;
    }
    return new Blob(parts, { type: "application/octet-stream" });
  } catch (error) {
    await writable?.abort().catch(() => {});
    throw error;
  }
}
