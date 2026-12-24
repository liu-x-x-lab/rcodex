import { Readable } from "node:stream";
import { DesktopFileOpenError, downloadResponseFileName } from "./desktop-file-open-policy.js";

const RELAY_RANGE_BYTES = 2 * 1024 * 1024;

export async function cancelFileResponse(response) {
  await response?.body?.cancel().catch(() => {});
}

export function gatewayFileMetadata(response, action) {
  const headers = response.headers;
  const rawLength = headers.get("content-length");
  const length = rawLength === null ? null : Number(rawLength);
  if ((rawLength !== null && (!/^\d+$/.test(rawLength) || !Number.isSafeInteger(length)))
      || ![null, "identity"].includes(headers.get("content-encoding"))) {
    throw new DesktopFileOpenError("download_failed");
  }
  const etag = headers.get("etag");
  return {
    fileName: downloadResponseFileName(headers, action),
    etag: etag && /^"[\x21\x23-\x7e]{1,128}"$/.test(etag) ? etag : null,
    length,
    readonly: headers.has("x-rcodex-file-readonly") || headers.has("x-rcodex-remote-response"),
  };
}

function rangeHeader(offset, etag) {
  return {
    range: `bytes=${offset}-${offset + RELAY_RANGE_BYTES - 1}`,
    ...(etag ? { "if-match": etag } : {}),
  };
}

function rangeMetadata(response, file, offset, maxBytes, previous) {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
  const [, start, end, total] = match?.map(Number) ?? [];
  if (Number.isSafeInteger(total) && total > maxBytes) throw new DesktopFileOpenError("too_large");
  if (!Number.isSafeInteger(total) || start !== offset || offset >= total
      || end !== Math.min(offset + RELAY_RANGE_BYTES, total) - 1 || !file.etag
      || (file.length !== null && file.length !== end - start + 1)
      || (previous && (previous.total !== total || previous.etag !== file.etag
        || previous.fileName !== file.fileName || previous.readonly !== file.readonly))) {
    throw new DesktopFileOpenError("changed");
  }
  return { ...file, total, length: end - start + 1 };
}

async function* responseChunks(response, length) {
  let received = 0;
  if (response.body) {
    try {
      for await (const chunk of Readable.fromWeb(response.body)) {
        received += chunk.byteLength;
        if (length !== null && received > length) throw new DesktopFileOpenError("download_failed");
        yield chunk;
      }
    } catch {
      throw new DesktopFileOpenError("download_failed");
    }
  } else if (length !== 0) {
    throw new DesktopFileOpenError("download_failed");
  }
  if (length !== null && received !== length) throw new DesktopFileOpenError("download_failed");
}

async function* rangedChunks(request, firstResponse, firstPart, action, maxBytes) {
  let response = firstResponse;
  let part = firstPart;
  let offset = 0;
  try {
    while (true) {
      yield* responseChunks(response, part.length);
      offset += part.length;
      if (offset === part.total) return;
      response = await request("GET", rangeHeader(offset, part.etag));
      if (response.status !== 206) throw new DesktopFileOpenError("changed");
      part = rangeMetadata(response, gatewayFileMetadata(response, action), offset, maxBytes, part);
    }
  } finally {
    await cancelFileResponse(response);
  }
}

export async function startGatewayFileDownload(request, { action, viaRelay, maxBytes }) {
  // Relay E2EE 会整段缓冲 RPC 响应；使用带版本约束的 Range，P2P 退回 Relay 时也保持内存有界。
  let response = await request("GET", viaRelay ? rangeHeader(0) : {});
  try {
    if (viaRelay && response.status === 206) {
      const firstPart = rangeMetadata(response, gatewayFileMetadata(response, action), 0, maxBytes);
      return {
        ...firstPart,
        length: firstPart.total,
        chunks: rangedChunks(request, response, firstPart, action, maxBytes),
        cancel: () => cancelFileResponse(response),
      };
    }
    if (viaRelay && response.status === 416 && response.headers.get("content-range") === "bytes */0") {
      const etag = response.headers.get("etag");
      if (!etag || !/^"[\x21\x23-\x7e]{1,128}"$/.test(etag)) throw new DesktopFileOpenError("changed");
      await cancelFileResponse(response);
      response = await request("GET", { "if-match": etag });
      if (response.headers.get("etag") !== etag || response.headers.get("content-length") !== "0") {
        throw new DesktopFileOpenError("changed");
      }
    }
    if (response.status === 413) throw new DesktopFileOpenError("too_large");
    if (response.status === 412) throw new DesktopFileOpenError("changed");
    if (response.status !== 200 || response.headers.has("content-range")) {
      throw new DesktopFileOpenError("download_failed");
    }
    const file = gatewayFileMetadata(response, action);
    if (file.length !== null && file.length > maxBytes) throw new DesktopFileOpenError("too_large");
    if (viaRelay && (file.length === null || file.length > RELAY_RANGE_BYTES)) {
      throw new DesktopFileOpenError("download_failed");
    }
    return { ...file, chunks: responseChunks(response, file.length), cancel: () => cancelFileResponse(response) };
  } catch (error) {
    await cancelFileResponse(response);
    throw error;
  }
}
