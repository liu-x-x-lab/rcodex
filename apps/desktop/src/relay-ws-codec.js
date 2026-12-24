import { createHash, randomBytes } from "node:crypto";
import net from "node:net";
import tls from "node:tls";

export const WS_OPCODE_CONTINUATION = 0x0;
export const WS_OPCODE_TEXT = 0x1;
export const WS_OPCODE_BINARY = 0x2;
export const WS_OPCODE_CLOSE = 0x8;
export const WS_OPCODE_PING = 0x9;
export const WS_OPCODE_PONG = 0xa;

export const DEFAULT_MAX_WS_MESSAGE_BYTES = 16 * 1024 * 1024;
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** 计算 RFC 6455 Sec-WebSocket-Accept 校验值。 */
export function computeWebSocketAccept(secWebSocketKey) {
  return createHash("sha1")
    .update(`${secWebSocketKey}${WS_GUID}`, "utf8")
    .digest("base64");
}

/** 归一化底层可发送的 WebSocket 关闭码，避免写入协议保留码导致对端断连。 */
export function normalizeWsCloseCode(code) {
  if (!Number.isInteger(code)) return 1000;
  if (code === 1000) return 1000;
  if (code >= 3000 && code <= 4999) return code;
  if (code >= 1001 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) {
    return code;
  }
  return 1000;
}

/** 构造一条 RFC 6455 帧（client-to-server 传 masked=true，server-to-client 传 masked=false）。 */
export function encodeWsFrame({ opcode, payload = Buffer.alloc(0), fin = true, masked = false }) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const len = data.length;
  let headerBytes = 2;
  if (len >= 126 && len <= 0xffff) {
    headerBytes += 2;
  } else if (len > 0xffff) {
    headerBytes += 8;
  }
  if (masked) {
    headerBytes += 4;
  }

  const out = Buffer.allocUnsafe(headerBytes + len);
  out[0] = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  const maskBit = masked ? 0x80 : 0x00;

  let offset = 2;
  if (len <= 125) {
    out[1] = maskBit | len;
  } else if (len <= 0xffff) {
    out[1] = maskBit | 126;
    out.writeUInt16BE(len, 2);
    offset = 4;
  } else {
    out[1] = maskBit | 127;
    out.writeBigUInt64BE(BigInt(len), 2);
    offset = 10;
  }

  if (masked) {
    const mask = randomBytes(4);
    mask.copy(out, offset);
    offset += 4;
    for (let i = 0; i < len; i += 1) {
      out[offset + i] = data[i] ^ mask[i & 3];
    }
  } else if (len > 0) {
    data.copy(out, offset);
  }
  return out;
}

/** 构造 RFC 6455 Close 控制帧载荷。 */
export function encodeWsClosePayload(code = 1000, reason = "") {
  const safeCode = normalizeWsCloseCode(code);
  const reasonBuf = Buffer.from(String(reason || ""), "utf8").subarray(0, 123);
  const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
  payload.writeUInt16BE(safeCode, 0);
  if (reasonBuf.length > 0) {
    reasonBuf.copy(payload, 2);
  }
  return payload;
}

/** 解析 RFC 6455 Close 控制帧载荷。 */
export function decodeWsClosePayload(payload) {
  if (!payload || payload.length < 2) {
    return { code: 1005, reason: "" };
  }
  const code = payload.readUInt16BE(0);
  const reason = payload.subarray(2).toString("utf8");
  return { code, reason };
}

/**
 * 增量 RFC 6455 帧解码器（支持分片续传、控制帧穿插及最大消息字节保护）。
 */
export class WsFrameDecoder {
  #buffer = Buffer.alloc(0);
  #fragmentOpcode = null;
  #fragmentChunks = [];
  #fragmentBytes = 0;
  #maxMessageBytes;
  #expectMasked;

  constructor(options = {}) {
    this.#maxMessageBytes = options.maxMessageBytes ?? DEFAULT_MAX_WS_MESSAGE_BYTES;
    this.#expectMasked = options.expectMasked;
  }

  push(chunk) {
    if (!chunk || chunk.length === 0) return [];
    this.#buffer = this.#buffer.length === 0 ? chunk : Buffer.concat([this.#buffer, chunk]);
    const events = [];

    while (this.#buffer.length >= 2) {
      const b0 = this.#buffer[0];
      const b1 = this.#buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (this.#expectMasked !== undefined && masked !== this.#expectMasked) {
        throw new Error("ws_mask_mismatch");
      }

      if (payloadLen === 126) {
        if (this.#buffer.length < 4) break;
        payloadLen = this.#buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.#buffer.length < 10) break;
        const bigLen = this.#buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(this.#maxMessageBytes)) {
          throw new Error("ws_payload_too_large");
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > this.#maxMessageBytes) {
        throw new Error("ws_payload_too_large");
      }

      const maskLen = masked ? 4 : 0;
      const totalFrameBytes = offset + maskLen + payloadLen;
      if (this.#buffer.length < totalFrameBytes) {
        break;
      }

      let payload;
      if (masked) {
        const mask = this.#buffer.subarray(offset, offset + 4);
        const rawPayload = this.#buffer.subarray(offset + 4, totalFrameBytes);
        payload = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i += 1) {
          payload[i] = rawPayload[i] ^ mask[i & 3];
        }
      } else {
        payload = Buffer.from(this.#buffer.subarray(offset + maskLen, totalFrameBytes));
      }

      this.#buffer = this.#buffer.subarray(totalFrameBytes);

      if (opcode >= 0x8) {
        if (!fin || payloadLen > 125) {
          throw new Error("ws_invalid_control_frame");
        }
        if (opcode === WS_OPCODE_CLOSE) {
          events.push({ type: "close", ...decodeWsClosePayload(payload) });
        } else if (opcode === WS_OPCODE_PING) {
          events.push({ type: "ping", payload });
        } else if (opcode === WS_OPCODE_PONG) {
          events.push({ type: "pong", payload });
        }
        continue;
      }

      if (opcode === WS_OPCODE_CONTINUATION) {
        if (this.#fragmentOpcode === null) {
          throw new Error("ws_unexpected_continuation");
        }
        this.#fragmentBytes += payload.length;
        if (this.#fragmentBytes > this.#maxMessageBytes) {
          throw new Error("ws_payload_too_large");
        }
        this.#fragmentChunks.push(payload);
        if (fin) {
          events.push({
            type: "message",
            binary: this.#fragmentOpcode === WS_OPCODE_BINARY,
            data: Buffer.concat(this.#fragmentChunks, this.#fragmentBytes),
          });
          this.#fragmentOpcode = null;
          this.#fragmentChunks = [];
          this.#fragmentBytes = 0;
        }
        continue;
      }

      if (opcode !== WS_OPCODE_TEXT && opcode !== WS_OPCODE_BINARY) {
        throw new Error(`ws_unsupported_opcode_${opcode}`);
      }
      if (this.#fragmentOpcode !== null) {
        throw new Error("ws_fragment_interleaved");
      }

      if (fin) {
        events.push({
          type: "message",
          binary: opcode === WS_OPCODE_BINARY,
          data: payload,
        });
      } else {
        this.#fragmentOpcode = opcode;
        this.#fragmentChunks = [payload];
        this.#fragmentBytes = payload.length;
      }
    }

    return events;
  }
}

/** 建立到远端 WebSocket 端点的 HTTP/1.1 101 升级连接，返回底层 socket 与预读缓冲。 */
export function openRawWebSocketConnection({
  targetUrl,
  headers = {},
  timeoutMs = 15_000,
}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const isTls = parsed.protocol === "wss:" || parsed.protocol === "https:";
    const port = parsed.port ? Number.parseInt(parsed.port, 10) : (isTls ? 443 : 80);
    const key = randomBytes(16).toString("base64");
    const expectedAccept = computeWebSocketAccept(key);

    let settled = false;
    let handshakeBuffer = Buffer.alloc(0);
    const socket = isTls
      ? tls.connect({
          host: parsed.hostname,
          port,
          servername: parsed.hostname,
        })
      : net.connect({ host: parsed.hostname, port });

    const timer = setTimeout(() => {
      cleanup();
      socket.destroy();
      reject(new Error("ws_connect_timeout"));
    }, timeoutMs);
    timer.unref?.();

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      socket.destroy();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const onConnect = () => {
      const lines = [
        `GET ${parsed.pathname}${parsed.search} HTTP/1.1`,
        `Host: ${parsed.host}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${key}`,
        "Sec-WebSocket-Version: 13",
      ];
      for (const [k, v] of Object.entries(headers)) {
        if (v === undefined) continue;
        const lower = k.toLowerCase();
        if (
          lower === "host"
          || lower === "upgrade"
          || lower === "connection"
          || lower === "sec-websocket-key"
          || lower === "sec-websocket-version"
        ) {
          continue;
        }
        lines.push(`${k}: ${v}`);
      }
      lines.push("", "");
      socket.write(lines.join("\r\n"));
    };

    const onData = (chunk) => {
      handshakeBuffer = Buffer.concat([handshakeBuffer, chunk]);
      const headerEnd = handshakeBuffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) {
        if (handshakeBuffer.length > 32 * 1024) {
          fail(new Error("ws_handshake_headers_too_large"));
        }
        return;
      }

      const rawHeaders = handshakeBuffer.subarray(0, headerEnd).toString("latin1");
      const leftover = handshakeBuffer.subarray(headerEnd + 4);
      const [statusLine = "", ...headerLines] = rawHeaders.split("\r\n");
      const statusMatch = /^HTTP\/1\.1\s+(\d{3})/i.exec(statusLine.trim());
      const statusCode = statusMatch ? Number.parseInt(statusMatch[1], 10) : 0;
      if (statusCode !== 101) {
        const err = new Error(`ws_upgrade_http_${statusCode || 0}`);
        err.statusCode = statusCode;
        fail(err);
        return;
      }

      const parsedHeaders = {};
      for (const line of headerLines) {
        const colon = line.indexOf(":");
        if (colon <= 0) continue;
        parsedHeaders[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
      }
      if (parsedHeaders["sec-websocket-accept"] !== expectedAccept) {
        fail(new Error("ws_invalid_accept"));
        return;
      }

      if (settled) return;
      settled = true;
      cleanup();
      resolve({ socket, leftover });
    };

    const onError = (err) => fail(err);
    const onClose = () => fail(new Error("ws_closed_during_handshake"));
    const connectEvent = isTls ? "secureConnect" : "connect";

    function cleanup() {
      clearTimeout(timer);
      socket.off(connectEvent, onConnect);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
    }

    socket.once(connectEvent, onConnect);
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("close", onClose);
  });
}
