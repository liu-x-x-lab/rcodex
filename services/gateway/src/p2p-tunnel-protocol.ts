import {
  createCipheriv,
  createDecipheriv,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  type KeyObject,
} from "node:crypto";

export const P2P_TUNNEL_MAGIC_0 = 0x52; // 'R'
export const P2P_TUNNEL_MAGIC_1 = 0x54; // 'T'
export const P2P_TUNNEL_VERSION = 0x01;
export const P2P_TUNNEL_FLAG_C2G = 0x00;
export const P2P_TUNNEL_FLAG_G2C = 0x01;
export const P2P_TUNNEL_HEADER_BYTES = 22;
export const P2P_TUNNEL_AUTH_TAG_BYTES = 16;
export const P2P_TUNNEL_MAX_PACKET_BYTES = 1200;
export const P2P_TUNNEL_SESSION_ID_BYTES = 8;
export const P2P_TUNNEL_MAX_STREAM_DATA_BYTES = 1140;
export const P2P_TUNNEL_REPLAY_WINDOW_SIZE = 256;

// X25519 SPKI DER 固定 12 字节前缀（RFC 8410）
export const X25519_SPKI_PREFIX = Buffer.from("302a300506032b656e032100", "hex");
export const P2P_TUNNEL_HKDF_SALT = Buffer.from("rcodex-p2p-tunnel-salt-v1", "utf8");
const P2P_TUNNEL_HKDF_INFO_PREFIX = "rcodex-p2p-tunnel-v1:";

const SESSION_ID_HEX_RE = /^[0-9a-f]{16}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const REPLAY_BITMAP_MASK = (1n << BigInt(P2P_TUNNEL_REPLAY_WINDOW_SIZE)) - 1n;

export const P2pTunnelFrameType = {
  HELLO: 0x01,
  HELLO_ACK: 0x02,
  PING: 0x03,
  PONG: 0x04,
  STREAM_OPEN: 0x05,
  STREAM_DATA: 0x06,
  STREAM_FIN: 0x07,
  STREAM_RST: 0x08,
  STREAM_ACK: 0x09,
  GOAWAY: 0x0a,
} as const;

export type P2pTunnelFrameTypeValue =
  (typeof P2pTunnelFrameType)[keyof typeof P2pTunnelFrameType];

export const P2pStreamRstReason = {
  NORMAL: 0,
  UPSTREAM_REFUSED: 1,
  TIMEOUT: 2,
  LIMIT_EXCEEDED: 3,
  PROTOCOL_ERROR: 4,
} as const;

export const P2pGoawayReason = {
  CLIENT_CLOSE: 0,
  IDLE_TIMEOUT: 1,
  EXPIRED: 2,
  SERVER_SHUTDOWN: 3,
} as const;

export type P2pTunnelFrame =
  | { type: typeof P2pTunnelFrameType.HELLO; tsMs: number }
  | { type: typeof P2pTunnelFrameType.HELLO_ACK; echoTsMs: number }
  | { type: typeof P2pTunnelFrameType.PING; tsMs: number }
  | { type: typeof P2pTunnelFrameType.PONG; echoTsMs: number }
  | { type: typeof P2pTunnelFrameType.STREAM_OPEN; streamId: number; streamSeq: 0 }
  | { type: typeof P2pTunnelFrameType.STREAM_DATA; streamId: number; streamSeq: number; data: Buffer }
  | { type: typeof P2pTunnelFrameType.STREAM_FIN; streamId: number; streamSeq: number }
  | { type: typeof P2pTunnelFrameType.STREAM_RST; streamId: number; reasonCode: number }
  | {
      type: typeof P2pTunnelFrameType.STREAM_ACK;
      streamId: number;
      ackSeq: number;
      sackMask: number;
      recvWindowBytes: number;
    }
  | { type: typeof P2pTunnelFrameType.GOAWAY; reasonCode: number };

export interface X25519KeyPairMaterial {
  publicKeyRaw: Buffer;
  publicKeyB64: string;
  privateKey: KeyObject;
}

export interface TunnelSessionKeys {
  c2gKey: Buffer;
  c2gIvSalt: Buffer;
  g2cKey: Buffer;
  g2cIvSalt: Buffer;
}

export interface ParsedTunnelPacketHeader {
  flags: number;
  sessionIdHex: string;
  sessionIdBuf: Buffer;
  packetSeq: bigint;
  aad: Buffer;
  ciphertext: Buffer;
  authTag: Buffer;
}

export function generateX25519KeyPair(): X25519KeyPairMaterial {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const spkiDer = publicKey.export({ format: "der", type: "spki" });
  if (
    spkiDer.length !== X25519_SPKI_PREFIX.length + 32
    || !spkiDer.subarray(0, X25519_SPKI_PREFIX.length).equals(X25519_SPKI_PREFIX)
  ) {
    throw new Error("X25519 SPKI DER 编码不符合预期。");
  }
  const publicKeyRaw = Buffer.from(spkiDer.subarray(X25519_SPKI_PREFIX.length));
  return {
    publicKeyRaw,
    publicKeyB64: publicKeyRaw.toString("base64"),
    privateKey,
  };
}

export function parseX25519PublicKeyB64(rawB64: string): Buffer {
  const trimmed = rawB64.trim();
  if (!trimmed || trimmed.length > 64 || !BASE64_RE.test(trimmed)) {
    throw new Error("clientPublicKeyB64 格式无效。");
  }
  const decoded = Buffer.from(trimmed, "base64");
  if (decoded.length !== 32 || decoded.every((byte) => byte === 0)) {
    throw new Error("clientPublicKeyB64 必须为非全零 32 字节 X25519 公钥。");
  }
  return decoded;
}

export function importX25519PublicKeyFromRaw(rawKey: Buffer): KeyObject {
  if (rawKey.length !== 32) {
    throw new Error("X25519 原始公钥长度必须为 32 字节。");
  }
  const spkiDer = Buffer.concat([X25519_SPKI_PREFIX, rawKey]);
  return createPublicKey({ key: spkiDer, format: "der", type: "spki" });
}

export function deriveX25519SharedSecret(
  privateKey: KeyObject,
  peerPublicKeyRaw: Buffer,
): Buffer {
  const peerPublicKey = importX25519PublicKeyFromRaw(peerPublicKeyRaw);
  const sharedSecret = diffieHellman({ privateKey, publicKey: peerPublicKey });
  // RFC 7748 要求拒绝低阶点产生的全零共享密钥。
  if (sharedSecret.length !== 32 || sharedSecret.every((byte) => byte === 0)) {
    throw new Error("X25519 共享密钥无效。");
  }
  return sharedSecret;
}

export function deriveTunnelSessionKeys(
  sharedSecret: Buffer,
  sessionIdHex: string,
): TunnelSessionKeys {
  if (sharedSecret.length !== 32) {
    throw new Error("共享密钥长度必须为 32 字节。");
  }
  if (!SESSION_ID_HEX_RE.test(sessionIdHex)) {
    throw new Error("sessionId 必须为 16 位小写十六进制字符串。");
  }
  const info = Buffer.from(`${P2P_TUNNEL_HKDF_INFO_PREFIX}${sessionIdHex}`, "utf8");
  const okm = Buffer.from(
    hkdfSync("sha256", sharedSecret, P2P_TUNNEL_HKDF_SALT, info, 72),
  );
  return {
    c2gKey: Buffer.from(okm.subarray(0, 32)),
    c2gIvSalt: Buffer.from(okm.subarray(32, 36)),
    g2cKey: Buffer.from(okm.subarray(36, 68)),
    g2cIvSalt: Buffer.from(okm.subarray(68, 72)),
  };
}

export function buildTunnelNonce(ivSalt: Buffer, packetSeq: bigint): Buffer {
  if (ivSalt.length !== 4) {
    throw new Error("ivSalt 必须为 4 字节。");
  }
  if (packetSeq < 1n || packetSeq > 0xffff_ffff_ffff_ffffn) {
    throw new Error("packetSeq 必须位于 1..uint64_max 范围内。");
  }
  const nonce = Buffer.allocUnsafe(12);
  ivSalt.copy(nonce, 0);
  nonce.writeBigUInt64BE(packetSeq, 4);
  return nonce;
}

export function parseTunnelPacketHeader(raw: Buffer): ParsedTunnelPacketHeader | undefined {
  if (
    raw.length < P2P_TUNNEL_HEADER_BYTES + 1 + P2P_TUNNEL_AUTH_TAG_BYTES
    || raw.length > P2P_TUNNEL_MAX_PACKET_BYTES
  ) {
    return undefined;
  }
  if (
    raw[0] !== P2P_TUNNEL_MAGIC_0
    || raw[1] !== P2P_TUNNEL_MAGIC_1
    || raw[2] !== P2P_TUNNEL_VERSION
  ) {
    return undefined;
  }
  const flags = raw[3]!;
  if (flags !== P2P_TUNNEL_FLAG_C2G && flags !== P2P_TUNNEL_FLAG_G2C) {
    return undefined;
  }
  if (raw[20] !== 0x00 || raw[21] !== 0x00) {
    return undefined;
  }
  const packetSeq = raw.readBigUInt64BE(12);
  if (packetSeq < 1n) {
    return undefined;
  }
  const sessionIdBuf = raw.subarray(4, 12);
  const tagStart = raw.length - P2P_TUNNEL_AUTH_TAG_BYTES;
  return {
    flags,
    sessionIdHex: sessionIdBuf.toString("hex"),
    sessionIdBuf,
    packetSeq,
    aad: raw.subarray(0, P2P_TUNNEL_HEADER_BYTES),
    ciphertext: raw.subarray(P2P_TUNNEL_HEADER_BYTES, tagStart),
    authTag: raw.subarray(tagStart),
  };
}

export function sealTunnelPacket(input: {
  key: Buffer;
  ivSalt: Buffer;
  flags: number;
  sessionIdBuf: Buffer;
  packetSeq: bigint;
  plaintext: Buffer;
}): Buffer {
  if (input.sessionIdBuf.length !== P2P_TUNNEL_SESSION_ID_BYTES) {
    throw new Error("sessionIdBuf 必须为 8 字节。");
  }
  if (input.plaintext.length < 1) {
    throw new Error("明文帧不能为空。");
  }
  const totalLen =
    P2P_TUNNEL_HEADER_BYTES + input.plaintext.length + P2P_TUNNEL_AUTH_TAG_BYTES;
  if (totalLen > P2P_TUNNEL_MAX_PACKET_BYTES) {
    throw new Error(`UDP 报文长度 ${totalLen} 超过上限 ${P2P_TUNNEL_MAX_PACKET_BYTES}。`);
  }

  const out = Buffer.allocUnsafe(totalLen);
  out[0] = P2P_TUNNEL_MAGIC_0;
  out[1] = P2P_TUNNEL_MAGIC_1;
  out[2] = P2P_TUNNEL_VERSION;
  out[3] = input.flags;
  input.sessionIdBuf.copy(out, 4);
  out.writeBigUInt64BE(input.packetSeq, 12);
  out[20] = 0x00;
  out[21] = 0x00;

  const aad = out.subarray(0, P2P_TUNNEL_HEADER_BYTES);
  const nonce = buildTunnelNonce(input.ivSalt, input.packetSeq);
  const cipher = createCipheriv("aes-256-gcm", input.key, nonce);
  cipher.setAAD(aad);
  const encrypted = cipher.update(input.plaintext);
  const final = cipher.final();
  const authTag = cipher.getAuthTag();

  encrypted.copy(out, P2P_TUNNEL_HEADER_BYTES);
  if (final.length > 0) {
    final.copy(out, P2P_TUNNEL_HEADER_BYTES + encrypted.length);
  }
  authTag.copy(out, P2P_TUNNEL_HEADER_BYTES + input.plaintext.length);
  return out;
}

export function openTunnelPacket(input: {
  key: Buffer;
  ivSalt: Buffer;
  parsed: ParsedTunnelPacketHeader;
}): Buffer | undefined {
  try {
    const nonce = buildTunnelNonce(input.ivSalt, input.parsed.packetSeq);
    const decipher = createDecipheriv("aes-256-gcm", input.key, nonce);
    decipher.setAAD(input.parsed.aad);
    decipher.setAuthTag(input.parsed.authTag);
    const part1 = decipher.update(input.parsed.ciphertext);
    const part2 = decipher.final();
    return part2.length > 0 ? Buffer.concat([part1, part2]) : part1;
  } catch {
    return undefined;
  }
}

/**
 * 256-packet 滑动防重放窗口：先只读检查，AEAD 验签通过后再 commit，避免伪造包污染窗口。
 */
export class ReplayWindow256 {
  private highestSeq = 0n;
  private bitmap = 0n;

  get maxSeq(): bigint {
    return this.highestSeq;
  }

  check(seq: bigint): boolean {
    if (seq < 1n) {
      return false;
    }
    if (this.highestSeq === 0n || seq > this.highestSeq) {
      return true;
    }
    const diff = this.highestSeq - seq;
    if (diff >= BigInt(P2P_TUNNEL_REPLAY_WINDOW_SIZE)) {
      return false;
    }
    return ((this.bitmap >> diff) & 1n) === 0n;
  }

  commit(seq: bigint): boolean {
    if (!this.check(seq)) {
      return false;
    }
    if (this.highestSeq === 0n) {
      this.highestSeq = seq;
      this.bitmap = 1n;
      return true;
    }
    if (seq > this.highestSeq) {
      const shift = seq - this.highestSeq;
      if (shift >= BigInt(P2P_TUNNEL_REPLAY_WINDOW_SIZE)) {
        this.bitmap = 1n;
      } else {
        this.bitmap = ((this.bitmap << shift) | 1n) & REPLAY_BITMAP_MASK;
      }
      this.highestSeq = seq;
      return true;
    }
    const diff = this.highestSeq - seq;
    this.bitmap |= 1n << diff;
    return true;
  }
}

export function encodeTunnelFrame(frame: P2pTunnelFrame): Buffer {
  switch (frame.type) {
    case P2pTunnelFrameType.HELLO: {
      const buf = Buffer.allocUnsafe(5);
      buf[0] = frame.type;
      buf.writeUInt32BE(frame.tsMs >>> 0, 1);
      return buf;
    }
    case P2pTunnelFrameType.HELLO_ACK: {
      const buf = Buffer.allocUnsafe(5);
      buf[0] = frame.type;
      buf.writeUInt32BE(frame.echoTsMs >>> 0, 1);
      return buf;
    }
    case P2pTunnelFrameType.PING: {
      const buf = Buffer.allocUnsafe(5);
      buf[0] = frame.type;
      buf.writeUInt32BE(frame.tsMs >>> 0, 1);
      return buf;
    }
    case P2pTunnelFrameType.PONG: {
      const buf = Buffer.allocUnsafe(5);
      buf[0] = frame.type;
      buf.writeUInt32BE(frame.echoTsMs >>> 0, 1);
      return buf;
    }
    case P2pTunnelFrameType.STREAM_OPEN: {
      const buf = Buffer.allocUnsafe(9);
      buf[0] = frame.type;
      buf.writeUInt32BE(frame.streamId >>> 0, 1);
      buf.writeUInt32BE(0, 5);
      return buf;
    }
    case P2pTunnelFrameType.STREAM_DATA: {
      if (frame.streamSeq < 1) {
        throw new Error("STREAM_DATA 的 streamSeq 必须 >= 1。");
      }
      if (frame.data.length > P2P_TUNNEL_MAX_STREAM_DATA_BYTES) {
        throw new Error(
          `STREAM_DATA 负载长度 ${frame.data.length} 超过上限 ${P2P_TUNNEL_MAX_STREAM_DATA_BYTES}。`,
        );
      }
      const buf = Buffer.allocUnsafe(9 + frame.data.length);
      buf[0] = frame.type;
      buf.writeUInt32BE(frame.streamId >>> 0, 1);
      buf.writeUInt32BE(frame.streamSeq >>> 0, 5);
      frame.data.copy(buf, 9);
      return buf;
    }
    case P2pTunnelFrameType.STREAM_FIN: {
      if (frame.streamSeq < 1) {
        throw new Error("STREAM_FIN 的 streamSeq 必须 >= 1。");
      }
      const buf = Buffer.allocUnsafe(9);
      buf[0] = frame.type;
      buf.writeUInt32BE(frame.streamId >>> 0, 1);
      buf.writeUInt32BE(frame.streamSeq >>> 0, 5);
      return buf;
    }
    case P2pTunnelFrameType.STREAM_RST: {
      const buf = Buffer.allocUnsafe(6);
      buf[0] = frame.type;
      buf.writeUInt32BE(frame.streamId >>> 0, 1);
      buf[5] = frame.reasonCode & 0xff;
      return buf;
    }
    case P2pTunnelFrameType.STREAM_ACK: {
      const buf = Buffer.allocUnsafe(17);
      buf[0] = frame.type;
      buf.writeUInt32BE(frame.streamId >>> 0, 1);
      buf.writeUInt32BE(frame.ackSeq >>> 0, 5);
      buf.writeUInt32BE(frame.sackMask >>> 0, 9);
      buf.writeUInt32BE(frame.recvWindowBytes >>> 0, 13);
      return buf;
    }
    case P2pTunnelFrameType.GOAWAY: {
      const buf = Buffer.allocUnsafe(2);
      buf[0] = frame.type;
      buf[1] = frame.reasonCode & 0xff;
      return buf;
    }
  }
}

export function decodeTunnelFrame(buf: Buffer): P2pTunnelFrame | undefined {
  if (buf.length < 1) {
    return undefined;
  }
  const frameType = buf[0]!;
  switch (frameType) {
    case P2pTunnelFrameType.HELLO:
      return buf.length === 5
        ? { type: P2pTunnelFrameType.HELLO, tsMs: buf.readUInt32BE(1) }
        : undefined;
    case P2pTunnelFrameType.HELLO_ACK:
      return buf.length === 5
        ? { type: P2pTunnelFrameType.HELLO_ACK, echoTsMs: buf.readUInt32BE(1) }
        : undefined;
    case P2pTunnelFrameType.PING:
      return buf.length === 5
        ? { type: P2pTunnelFrameType.PING, tsMs: buf.readUInt32BE(1) }
        : undefined;
    case P2pTunnelFrameType.PONG:
      return buf.length === 5
        ? { type: P2pTunnelFrameType.PONG, echoTsMs: buf.readUInt32BE(1) }
        : undefined;
    case P2pTunnelFrameType.STREAM_OPEN: {
      if (buf.length !== 9) return undefined;
      const streamSeq = buf.readUInt32BE(5);
      if (streamSeq !== 0) return undefined;
      return {
        type: P2pTunnelFrameType.STREAM_OPEN,
        streamId: buf.readUInt32BE(1),
        streamSeq: 0,
      };
    }
    case P2pTunnelFrameType.STREAM_DATA: {
      if (buf.length < 9 || buf.length > 9 + P2P_TUNNEL_MAX_STREAM_DATA_BYTES) {
        return undefined;
      }
      const streamSeq = buf.readUInt32BE(5);
      if (streamSeq < 1) return undefined;
      return {
        type: P2pTunnelFrameType.STREAM_DATA,
        streamId: buf.readUInt32BE(1),
        streamSeq,
        data: Buffer.from(buf.subarray(9)),
      };
    }
    case P2pTunnelFrameType.STREAM_FIN: {
      if (buf.length !== 9) return undefined;
      const streamSeq = buf.readUInt32BE(5);
      if (streamSeq < 1) return undefined;
      return {
        type: P2pTunnelFrameType.STREAM_FIN,
        streamId: buf.readUInt32BE(1),
        streamSeq,
      };
    }
    case P2pTunnelFrameType.STREAM_RST:
      return buf.length === 6
        ? {
            type: P2pTunnelFrameType.STREAM_RST,
            streamId: buf.readUInt32BE(1),
            reasonCode: buf[5]!,
          }
        : undefined;
    case P2pTunnelFrameType.STREAM_ACK:
      return buf.length === 17
        ? {
            type: P2pTunnelFrameType.STREAM_ACK,
            streamId: buf.readUInt32BE(1),
            ackSeq: buf.readUInt32BE(5),
            sackMask: buf.readUInt32BE(9),
            recvWindowBytes: buf.readUInt32BE(13),
          }
        : undefined;
    case P2pTunnelFrameType.GOAWAY:
      return buf.length === 2
        ? { type: P2pTunnelFrameType.GOAWAY, reasonCode: buf[1]! }
        : undefined;
    default:
      return undefined;
  }
}

export function nowTsMs32(nowMs = Date.now()): number {
  return Math.trunc(nowMs) >>> 0;
}

export function rttFromEchoTsMs32(echoTsMs: number, nowMs = Date.now()): number | undefined {
  const diff = ((Math.trunc(nowMs) >>> 0) - (echoTsMs >>> 0)) >>> 0;
  // 排除跨度过大的伪造/陈旧回显（> 60s 视为无效 RTT 样本）。
  if (diff > 60_000) {
    return undefined;
  }
  return diff;
}

export function popcount32(value: number): number {
  let n = value >>> 0;
  let count = 0;
  while (n !== 0) {
    n &= n - 1;
    count += 1;
  }
  return count;
}
