const MAX_CLIENT_BUFFER_BYTES = 128 * 1024;
const MAX_SERVER_HEADER_BUFFER_BYTES = 128 * 1024;
const MAX_ENCODINGS_COUNT = 256;
const MAX_CLIENT_CUT_TEXT_BYTES = 64 * 1024;
const MAX_SERVER_INIT_NAME_BYTES = 4096;

// 仅放行确定定长帧结构的 RFB 编码，既保证 noVNC 脏矩形高速增量刷新（ZRLE + CopyRect），又消除 S2C 变长编码失同步风险。
const ALLOWED_RFB_ENCODINGS = new Set<number>([
  16,   // ZRLE (4B len + payload)
  6,    // Zlib (4B len + payload)
  1,    // CopyRect (4B)
  0,    // Raw (w * h * bpp)
  -239, // RichCursor (w*h*bpp + mask)
  -223, // DesktopSize (0B)
  -224, // LastRect (0B)
]);

export type RfbClientPhase = "version" | "security_selection" | "client_init" | "messages" | "skip_cut_text" | "closed";
export type RfbServerPhase =
  | "version"
  | "security_types"
  | "security_fail_reason"
  | "security_result"
  | "server_init"
  | "msg_header"
  | "skip_cut_text"
  | "rect_header"
  | "rect_len4"
  | "forward_fixed"
  | "closed";

export interface RfbGateResult {
  forward: Buffer[];
  refreshLease: boolean;
  disconnectReason?: string;
}

export interface RfbInputGateOptions {
  isControlAllowed: () => boolean;
  initialPhase?: "handshake" | "messages";
  initialBytesPerPixel?: number;
}

function validProtocolVersion(buf: Buffer): boolean {
  if (buf.length !== 12) return false;
  const text = buf.toString("ascii");
  return /^RFB \d{3}\.\d{3}\n$/.test(text);
}

/**
 * 服务端 RFB 3.8 双向字节流门控器：
 * - 处理任意 WS/TCP 分包与粘包（单帧缓冲上限 128 KB）；
 * - 握手强制 Security=None (0x01) 与 ClientInit.shared=true (0x01)；
 * - C2S 非 user_control 或无合法租约时硬丢弃 KeyEvent(4) / PointerEvent(5)；
 * - 全态硬丢弃 C2S ClientCutText(6) 与 S2C ServerCutText(3)；
 * - 拒绝并断连 SetDesktopSize(251) 等非白名单消息。
 */
export class RfbInputGate {
  private c2sBuf: Buffer = Buffer.alloc(0);
  private c2sPhase: RfbClientPhase;
  private c2sSkipRemaining = 0;

  private s2cBuf: Buffer = Buffer.alloc(0);
  private s2cPhase: RfbServerPhase;
  private s2cSkipRemaining = 0;
  private s2cForwardRemaining = 0;
  private s2cRectsRemaining = 0;
  private s2cNextAfterFixed: "msg_header" | "rect_header" = "msg_header";
  private bytesPerPixel: number;

  constructor(private readonly options: RfbInputGateOptions) {
    const startInMessages = options.initialPhase === "messages";
    this.c2sPhase = startInMessages ? "messages" : "version";
    this.s2cPhase = startInMessages ? "msg_header" : "version";
    const bpp = options.initialBytesPerPixel ?? 4;
    this.bytesPerPixel = bpp === 1 || bpp === 2 || bpp === 4 ? bpp : 4;
  }

  feedClientBytes(chunk: Buffer): RfbGateResult {
    const out: Buffer[] = [];
    let refreshLease = false;
    if (this.c2sPhase === "closed") {
      return { forward: out, refreshLease: false, disconnectReason: "gate_closed" };
    }

    let input = chunk;
    if (this.c2sPhase === "skip_cut_text") {
      if (input.length < this.c2sSkipRemaining) {
        this.c2sSkipRemaining -= input.length;
        return { forward: out, refreshLease: false };
      }
      input = input.subarray(this.c2sSkipRemaining);
      this.c2sSkipRemaining = 0;
      this.c2sPhase = "messages";
    }

    if (this.c2sBuf.length + input.length > MAX_CLIENT_BUFFER_BYTES) {
      this.c2sPhase = "closed";
      return { forward: out, refreshLease: false, disconnectReason: "c2s_buffer_overflow" };
    }
    this.c2sBuf = this.c2sBuf.length > 0 ? Buffer.concat([this.c2sBuf, input]) : input;

    while (this.c2sBuf.length > 0) {
      if (this.c2sPhase === "skip_cut_text") {
        if (this.c2sBuf.length < this.c2sSkipRemaining) {
          this.c2sSkipRemaining -= this.c2sBuf.length;
          this.c2sBuf = Buffer.alloc(0);
          break;
        }
        this.c2sBuf = this.c2sBuf.subarray(this.c2sSkipRemaining);
        this.c2sSkipRemaining = 0;
        this.c2sPhase = "messages";
        continue;
      }

      if (this.c2sPhase === "version") {
        if (this.c2sBuf.length < 12) break;
        const head = this.c2sBuf.subarray(0, 12);
        if (!validProtocolVersion(head)) {
          return this.failClient("invalid_rfb_version");
        }
        out.push(Buffer.from(head));
        this.c2sBuf = this.c2sBuf.subarray(12);
        this.c2sPhase = "security_selection";
        continue;
      }

      if (this.c2sPhase === "security_selection") {
        const selected = this.c2sBuf[0];
        if (selected !== 0x01) {
          return this.failClient("unsupported_security_type");
        }
        out.push(Buffer.from([0x01]));
        this.c2sBuf = this.c2sBuf.subarray(1);
        this.c2sPhase = "client_init";
        continue;
      }

      if (this.c2sPhase === "client_init") {
        // 强制 shared=true，禁止单客户端独占踢出其他观看连接。
        out.push(Buffer.from([0x01]));
        this.c2sBuf = this.c2sBuf.subarray(1);
        this.c2sPhase = "messages";
        continue;
      }

      const msgType = this.c2sBuf[0];
      if (msgType === 0) {
        // SetPixelFormat (20B)
        if (this.c2sBuf.length < 20) break;
        const frame = Buffer.from(this.c2sBuf.subarray(0, 20));
        const bitsPerPixel = frame[4];
        if (bitsPerPixel === 8 || bitsPerPixel === 16 || bitsPerPixel === 32) {
          this.bytesPerPixel = bitsPerPixel / 8;
        }
        out.push(frame);
        this.c2sBuf = this.c2sBuf.subarray(20);
        continue;
      }

      if (msgType === 2) {
        // SetEncodings (4 + 4*N, N <= 256)
        if (this.c2sBuf.length < 4) break;
        const count = this.c2sBuf.readUInt16BE(2);
        if (count > MAX_ENCODINGS_COUNT) {
          return this.failClient("too_many_encodings");
        }
        const totalLen = 4 + 4 * count;
        if (totalLen > MAX_CLIENT_BUFFER_BYTES) {
          return this.failClient("c2s_buffer_overflow");
        }
        if (this.c2sBuf.length < totalLen) break;
        const kept: number[] = [];
        for (let i = 0; i < count; i += 1) {
          const enc = this.c2sBuf.readInt32BE(4 + i * 4);
          if (ALLOWED_RFB_ENCODINGS.has(enc)) {
            kept.push(enc);
          }
        }
        if (kept.length === count) {
          out.push(Buffer.from(this.c2sBuf.subarray(0, totalLen)));
        } else {
          const filtered = Buffer.alloc(4 + kept.length * 4);
          filtered[0] = 2;
          filtered[1] = 0;
          filtered.writeUInt16BE(kept.length, 2);
          for (let i = 0; i < kept.length; i += 1) {
            filtered.writeInt32BE(kept[i], 4 + i * 4);
          }
          out.push(filtered);
        }
        this.c2sBuf = this.c2sBuf.subarray(totalLen);
        continue;
      }

      if (msgType === 3) {
        // FramebufferUpdateRequest (10B)
        if (this.c2sBuf.length < 10) break;
        out.push(Buffer.from(this.c2sBuf.subarray(0, 10)));
        this.c2sBuf = this.c2sBuf.subarray(10);
        continue;
      }

      if (msgType === 4) {
        // KeyEvent (8B)
        if (this.c2sBuf.length < 8) break;
        const frame = this.c2sBuf.subarray(0, 8);
        this.c2sBuf = this.c2sBuf.subarray(8);
        if (this.options.isControlAllowed()) {
          out.push(Buffer.from(frame));
          refreshLease = true;
        }
        continue;
      }

      if (msgType === 5) {
        // PointerEvent (6B)
        if (this.c2sBuf.length < 6) break;
        const frame = this.c2sBuf.subarray(0, 6);
        this.c2sBuf = this.c2sBuf.subarray(6);
        if (this.options.isControlAllowed()) {
          out.push(Buffer.from(frame));
          refreshLease = true;
        }
        continue;
      }

      if (msgType === 6) {
        // ClientCutText (8 + len, len <= 64KB): 永远硬丢弃，禁止剪贴板注入
        if (this.c2sBuf.length < 8) break;
        const len = this.c2sBuf.readUInt32BE(4);
        if (len > MAX_CLIENT_CUT_TEXT_BYTES) {
          return this.failClient("client_cut_text_too_large");
        }
        this.c2sBuf = this.c2sBuf.subarray(8);
        this.c2sSkipRemaining = len;
        this.c2sPhase = len > 0 ? "skip_cut_text" : "messages";
        continue;
      }

      // 包括 251 (SetDesktopSize) 在内的所有非白名单消息一律拒绝并断连。
      return this.failClient(`disallowed_c2s_message_${msgType}`);
    }

    return { forward: out, refreshLease };
  }

  feedServerBytes(chunk: Buffer): { forward: Buffer[]; disconnectReason?: string } {
    const out: Buffer[] = [];
    if (this.s2cPhase === "closed") {
      return { forward: out, disconnectReason: "gate_closed" };
    }

    let cursor = 0;
    const consumeDirect = (incoming: Buffer) => {
      let data = incoming;
      while (data.length > 0 && this.s2cPhase !== "closed") {
        if (this.s2cPhase === "skip_cut_text") {
          if (data.length < this.s2cSkipRemaining) {
            this.s2cSkipRemaining -= data.length;
            data = Buffer.alloc(0);
            break;
          }
          data = data.subarray(this.s2cSkipRemaining);
          this.s2cSkipRemaining = 0;
          this.s2cPhase = "msg_header";
          continue;
        }
        if (this.s2cPhase === "forward_fixed") {
          const take = Math.min(data.length, this.s2cForwardRemaining);
          if (take > 0) out.push(Buffer.from(data.subarray(0, take)));
          data = data.subarray(take);
          this.s2cForwardRemaining -= take;
          if (this.s2cForwardRemaining > 0) break;
          if (this.s2cNextAfterFixed === "rect_header") {
            this.s2cRectsRemaining -= 1;
            this.s2cPhase = this.s2cRectsRemaining > 0 ? "rect_header" : "msg_header";
          } else {
            this.s2cPhase = "msg_header";
          }
          continue;
        }
        break;
      }
      return data;
    };

    if (this.s2cPhase === "skip_cut_text" || this.s2cPhase === "forward_fixed") {
      chunk = consumeDirect(chunk);
      if (chunk.length === 0) return { forward: out };
    }

    if (this.s2cBuf.length + chunk.length > MAX_SERVER_HEADER_BUFFER_BYTES) {
      return this.failServer("s2c_header_overflow");
    }
    this.s2cBuf = this.s2cBuf.length > 0 ? Buffer.concat([this.s2cBuf, chunk]) : chunk;

    while (this.s2cBuf.length > 0) {
      if (this.s2cPhase === "skip_cut_text" || this.s2cPhase === "forward_fixed") {
        const rest = consumeDirect(this.s2cBuf);
        this.s2cBuf = rest.length > 0 ? Buffer.from(rest) : Buffer.alloc(0);
        if (this.s2cBuf.length === 0) break;
        if (this.s2cPhase === "skip_cut_text" || this.s2cPhase === "forward_fixed") break;
      }

      if (this.s2cPhase === "version") {
        if (this.s2cBuf.length < 12) break;
        const head = this.s2cBuf.subarray(0, 12);
        if (!validProtocolVersion(head)) return this.failServer("invalid_server_rfb_version");
        out.push(Buffer.from(head));
        this.s2cBuf = this.s2cBuf.subarray(12);
        this.s2cPhase = "security_types";
        continue;
      }

      if (this.s2cPhase === "security_types") {
        const count = this.s2cBuf[0];
        if (count === 0) {
          if (this.s2cBuf.length < 5) break;
          const reasonLen = Math.min(4096, this.s2cBuf.readUInt32BE(1));
          if (this.s2cBuf.length < 5 + reasonLen) break;
          out.push(Buffer.from(this.s2cBuf.subarray(0, 5 + reasonLen)));
          this.s2cBuf = this.s2cBuf.subarray(5 + reasonLen);
          this.s2cPhase = "closed";
          return { forward: out, disconnectReason: "server_security_rejected" };
        }
        if (this.s2cBuf.length < 1 + count) break;
        out.push(Buffer.from(this.s2cBuf.subarray(0, 1 + count)));
        this.s2cBuf = this.s2cBuf.subarray(1 + count);
        this.s2cPhase = "security_result";
        continue;
      }

      if (this.s2cPhase === "security_result") {
        if (this.s2cBuf.length < 4) break;
        const status = this.s2cBuf.readUInt32BE(0);
        if (status === 0) {
          out.push(Buffer.from(this.s2cBuf.subarray(0, 4)));
          this.s2cBuf = this.s2cBuf.subarray(4);
          this.s2cPhase = "server_init";
          continue;
        }
        if (this.s2cBuf.length < 8) break;
        const reasonLen = Math.min(4096, this.s2cBuf.readUInt32BE(4));
        if (this.s2cBuf.length < 8 + reasonLen) break;
        out.push(Buffer.from(this.s2cBuf.subarray(0, 8 + reasonLen)));
        this.s2cBuf = this.s2cBuf.subarray(8 + reasonLen);
        this.s2cPhase = "closed";
        return { forward: out, disconnectReason: "security_auth_failed" };
      }

      if (this.s2cPhase === "server_init") {
        if (this.s2cBuf.length < 24) break;
        const nameLen = this.s2cBuf.readUInt32BE(20);
        if (nameLen > MAX_SERVER_INIT_NAME_BYTES) return this.failServer("server_init_name_too_large");
        const total = 24 + nameLen;
        if (this.s2cBuf.length < total) break;
        const init = this.s2cBuf.subarray(0, total);
        const bpp = init[4];
        if (bpp === 8 || bpp === 16 || bpp === 32) {
          this.bytesPerPixel = bpp / 8;
        }
        out.push(Buffer.from(init));
        this.s2cBuf = this.s2cBuf.subarray(total);
        this.s2cPhase = "msg_header";
        continue;
      }

      if (this.s2cPhase === "msg_header") {
        const msgType = this.s2cBuf[0];
        if (msgType === 0) {
          // FramebufferUpdate header (4B)
          if (this.s2cBuf.length < 4) break;
          const numRects = this.s2cBuf.readUInt16BE(2);
          out.push(Buffer.from(this.s2cBuf.subarray(0, 4)));
          this.s2cBuf = this.s2cBuf.subarray(4);
          this.s2cRectsRemaining = numRects;
          this.s2cPhase = numRects > 0 ? "rect_header" : "msg_header";
          continue;
        }
        if (msgType === 1) {
          // SetColourMapEntries header (6B + nColors * 6)
          if (this.s2cBuf.length < 6) break;
          const nColors = this.s2cBuf.readUInt16BE(4);
          out.push(Buffer.from(this.s2cBuf.subarray(0, 6)));
          this.s2cBuf = this.s2cBuf.subarray(6);
          if (nColors > 0) {
            this.s2cForwardRemaining = nColors * 6;
            this.s2cNextAfterFixed = "msg_header";
            this.s2cPhase = "forward_fixed";
          }
          continue;
        }
        if (msgType === 2) {
          // Bell (1B)
          out.push(Buffer.from([2]));
          this.s2cBuf = this.s2cBuf.subarray(1);
          continue;
        }
        if (msgType === 3) {
          // ServerCutText (8 + len): 硬过滤丢弃，防止 QEMU 原生 VNC 剪贴板回传泄漏
          if (this.s2cBuf.length < 8) break;
          const len = this.s2cBuf.readUInt32BE(4);
          this.s2cBuf = this.s2cBuf.subarray(8);
          this.s2cSkipRemaining = len;
          this.s2cPhase = len > 0 ? "skip_cut_text" : "msg_header";
          continue;
        }
        return this.failServer(`unsupported_s2c_message_${msgType}`);
      }

      if (this.s2cPhase === "rect_header") {
        if (this.s2cBuf.length < 12) break;
        const header = this.s2cBuf.subarray(0, 12);
        const w = header.readUInt16BE(4);
        const h = header.readUInt16BE(6);
        const enc = header.readInt32BE(8);
        out.push(Buffer.from(header));
        this.s2cBuf = this.s2cBuf.subarray(12);
        cursor = 0;

        if (enc === -224) {
          // LastRect 提前终止本帧剩余矩形
          this.s2cRectsRemaining = 0;
          this.s2cPhase = "msg_header";
          continue;
        }
        if (enc === -223) {
          // DesktopSize 无负载
          this.s2cRectsRemaining -= 1;
          this.s2cPhase = this.s2cRectsRemaining > 0 ? "rect_header" : "msg_header";
          continue;
        }
        if (enc === 0) {
          const payloadBytes = w * h * this.bytesPerPixel;
          if (payloadBytes === 0) {
            this.s2cRectsRemaining -= 1;
            this.s2cPhase = this.s2cRectsRemaining > 0 ? "rect_header" : "msg_header";
          } else {
            this.s2cForwardRemaining = payloadBytes;
            this.s2cNextAfterFixed = "rect_header";
            this.s2cPhase = "forward_fixed";
          }
          continue;
        }
        if (enc === 1) {
          this.s2cForwardRemaining = 4;
          this.s2cNextAfterFixed = "rect_header";
          this.s2cPhase = "forward_fixed";
          continue;
        }
        if (enc === -239) {
          const payloadBytes = w * h * this.bytesPerPixel + Math.floor((w + 7) / 8) * h;
          if (payloadBytes === 0) {
            this.s2cRectsRemaining -= 1;
            this.s2cPhase = this.s2cRectsRemaining > 0 ? "rect_header" : "msg_header";
          } else {
            this.s2cForwardRemaining = payloadBytes;
            this.s2cNextAfterFixed = "rect_header";
            this.s2cPhase = "forward_fixed";
          }
          continue;
        }
        if (enc === 16 || enc === 6) {
          this.s2cPhase = "rect_len4";
          continue;
        }
        return this.failServer(`unsupported_rfb_encoding_${enc}`);
      }

      if (this.s2cPhase === "rect_len4") {
        if (this.s2cBuf.length < 4) break;
        const len = this.s2cBuf.readUInt32BE(0);
        out.push(Buffer.from(this.s2cBuf.subarray(0, 4)));
        this.s2cBuf = this.s2cBuf.subarray(4);
        if (len === 0) {
          this.s2cRectsRemaining -= 1;
          this.s2cPhase = this.s2cRectsRemaining > 0 ? "rect_header" : "msg_header";
        } else {
          this.s2cForwardRemaining = len;
          this.s2cNextAfterFixed = "rect_header";
          this.s2cPhase = "forward_fixed";
        }
        continue;
      }

      void cursor;
    }

    return { forward: out };
  }

  private failClient(reason: string): RfbGateResult {
    this.c2sPhase = "closed";
    this.c2sBuf = Buffer.alloc(0);
    return { forward: [], refreshLease: false, disconnectReason: reason };
  }

  private failServer(reason: string): { forward: Buffer[]; disconnectReason?: string } {
    this.s2cPhase = "closed";
    this.s2cBuf = Buffer.alloc(0);
    return { forward: [], disconnectReason: reason };
  }
}
