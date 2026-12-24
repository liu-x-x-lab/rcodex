import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject,
} from "node:crypto";

export const RELAY_E2EE_PROTOCOL_VERSION = 1 as const;
export const RELAY_E2EE_PROTOCOL_TAG = "rcodex-e2ee-v1";
export const RELAY_E2EE_HANDSHAKE_PATH = "/e2ee/handshake";
export const RELAY_E2EE_RPC_PATH = "/e2ee/rpc";
export const RELAY_E2EE_WS_PATH = "/e2ee/ws";

const P256_UNCOMPRESSED_KEY_BYTES = 65;
const P256_COORDINATE_BYTES = 32;
const NONCE_RANDOM_BYTES = 16;
const AES_GCM_IV_BYTES = 12;
const AES_GCM_TAG_BYTES = 16;
const HKDF_KEY_BLOCK_BYTES = 72; // 32B c2gKey + 32B g2cKey + 4B c2gIvSalt + 4B g2cIvSalt
const ECDSA_P256_P1363_BYTES = 64;

// 资源与性能边界常量
export const RELAY_E2EE_MAX_SESSIONS = 64;
export const RELAY_E2EE_IDLE_TTL_MS = 30 * 60 * 1000;
export const RELAY_E2EE_MAX_LIFETIME_MS = 24 * 60 * 60 * 1000;
export const RELAY_E2EE_HANDSHAKE_WINDOW_MS = 60 * 1000;
export const RELAY_E2EE_HANDSHAKE_MAX_PER_WINDOW = 20;
export const RELAY_E2EE_MAX_STREAM_NONCES_PER_SESSION = 256;

export type RelayE2eeEnvelopeKind = "rpc-req" | "rpc-res" | "ws-c2g" | "ws-g2c";

export interface RelayE2eeIdentityKeyPair {
  privateKeyPkcs8Base64: string;
  publicKeyRawBase64Url: string;
}

export interface RelayE2eeHandshakeRequest {
  version: 1;
  clientEphemeralPub: string;
  clientNonce: string;
}

export interface RelayE2eeHandshakeResponse {
  version: 1;
  sessionId: string;
  gatewayId: string;
  identityPub: string;
  safetyNumber: string;
  serverEphemeralPub: string;
  serverNonce: string;
  expiresAt: string;
  signature: string;
}

export interface RelayE2eeSessionKeys {
  c2gKey: Buffer;
  g2cKey: Buffer;
  c2gIvSalt: Buffer;
  g2cIvSalt: Buffer;
}

export interface RelayE2eeEnvelope {
  version: 1;
  sessionId: string;
  seq: number;
  ciphertextBase64: string;
}

export interface RelayE2eeWsEnvelope {
  seq: number;
  ciphertextBase64: string;
}

export interface RelayE2eeSessionRecord {
  sessionId: string;
  gatewayId: string;
  keys: RelayE2eeSessionKeys;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  rpcReqWindow: ReplayWindow64;
  rpcResSeq: number;
  usedStreamNonces: Set<string>;
}

/**
 * 64 位滑动防重放窗口，允许同一会话并发 HTTP RPC 请求小范围乱序抵达，
 * 同时严格阻止重复或过旧序号重放。
 */
export class ReplayWindow64 {
  private highestSeq = 0;
  private seenMask = 0n;

  canAccept(seq: number): boolean {
    if (!Number.isSafeInteger(seq) || seq <= 0) {
      return false;
    }
    if (seq > this.highestSeq) {
      return true;
    }
    const offset = this.highestSeq - seq;
    if (offset >= 64) {
      return false;
    }
    return (this.seenMask & (1n << BigInt(offset))) === 0n;
  }

  commit(seq: number): boolean {
    if (!this.canAccept(seq)) {
      return false;
    }
    if (seq > this.highestSeq) {
      const shift = seq - this.highestSeq;
      if (shift >= 64) {
        this.seenMask = 1n;
      } else {
        this.seenMask = ((this.seenMask << BigInt(shift)) | 1n) & ((1n << 64n) - 1n);
      }
      this.highestSeq = seq;
      return true;
    }
    const offset = this.highestSeq - seq;
    this.seenMask |= 1n << BigInt(offset);
    return true;
  }
}

export function generateE2eeIdentityKeyPair(): RelayE2eeIdentityKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const privateKeyPkcs8Base64 = privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64");
  const publicKeyRawBase64Url = exportP256PublicKeyRawBase64Url(publicKey);
  return { privateKeyPkcs8Base64, publicKeyRawBase64Url };
}

export function validateE2eeIdentityKeyPair(
  pair: RelayE2eeIdentityKeyPair,
): boolean {
  try {
    const privateKey = importP256PrivateKey(pair.privateKeyPkcs8Base64);
    const derivedPublic = createPublicKey(privateKey);
    const derivedRaw = exportP256PublicKeyRawBase64Url(derivedPublic);
    if (derivedRaw !== pair.publicKeyRawBase64Url) {
      return false;
    }
    // 同步校验公钥解码格式
    importP256PublicKeyFromRawBase64Url(pair.publicKeyRawBase64Url);
    return true;
  } catch {
    return false;
  }
}

export function exportP256PublicKeyRawBase64Url(publicKey: KeyObject): string {
  const jwk = publicKey.export({ format: "jwk" }) as {
    kty?: string;
    crv?: string;
    x?: string;
    y?: string;
  };
  if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.x || !jwk.y) {
    throw new Error("relay_e2ee_invalid_public_key");
  }
  const x = padFixedBytes(Buffer.from(jwk.x, "base64url"), P256_COORDINATE_BYTES);
  const y = padFixedBytes(Buffer.from(jwk.y, "base64url"), P256_COORDINATE_BYTES);
  return Buffer.concat([Buffer.from([0x04]), x, y]).toString("base64url");
}

export function importP256PublicKeyFromRawBase64Url(rawBase64Url: string): KeyObject {
  const raw = decodeP256UncompressedPoint(rawBase64Url);
  const x = raw.subarray(1, 1 + P256_COORDINATE_BYTES).toString("base64url");
  const y = raw.subarray(1 + P256_COORDINATE_BYTES).toString("base64url");
  return createPublicKey({
    key: { kty: "EC", crv: "P-256", x, y },
    format: "jwk",
  });
}

export function importP256PrivateKey(pkcs8Base64: string): KeyObject {
  const der = Buffer.from(pkcs8Base64, "base64");
  const key = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  if (key.asymmetricKeyType !== "ec") {
    throw new Error("relay_e2ee_invalid_private_key");
  }
  return key;
}

export function decodeP256UncompressedPoint(rawBase64Url: string): Buffer {
  if (!rawBase64Url || !/^[A-Za-z0-9_-]{86,90}$/.test(rawBase64Url)) {
    throw new Error("relay_e2ee_invalid_point");
  }
  const raw = Buffer.from(rawBase64Url, "base64url");
  if (raw.length !== P256_UNCOMPRESSED_KEY_BYTES || raw[0] !== 0x04) {
    throw new Error("relay_e2ee_invalid_point");
  }
  return raw;
}

export function computeE2eeSafetyNumber(
  gatewayId: string,
  identityPubBase64Url: string,
): string {
  const digest = createHash("sha256")
    .update(`${gatewayId}:${identityPubBase64Url}`, "utf8")
    .digest();
  const hex = digest.subarray(0, 12).toString("hex").toUpperCase();
  return hex.match(/.{1,4}/g)!.join("-");
}

export function buildHandshakeTranscript(input: {
  gatewayId: string;
  sessionId: string;
  clientEphemeralPub: string;
  clientNonce: string;
  serverEphemeralPub: string;
  serverNonce: string;
}): Buffer {
  return Buffer.from(
    [
      RELAY_E2EE_PROTOCOL_TAG,
      "handshake",
      input.gatewayId,
      input.sessionId,
      input.clientEphemeralPub,
      input.clientNonce,
      input.serverEphemeralPub,
      input.serverNonce,
    ].join("|"),
    "utf8",
  );
}

export function signHandshakeTranscript(
  transcript: Buffer,
  privateKey: KeyObject,
): string {
  const signature = cryptoSign("sha256", transcript, {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return signature.toString("base64url");
}

export function verifyHandshakeTranscript(
  transcript: Buffer,
  signatureBase64Url: string,
  identityPubBase64Url: string,
): boolean {
  try {
    const signature = Buffer.from(signatureBase64Url, "base64url");
    if (signature.length !== ECDSA_P256_P1363_BYTES) {
      return false;
    }
    const publicKey = importP256PublicKeyFromRawBase64Url(identityPubBase64Url);
    return cryptoVerify(
      "sha256",
      transcript,
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      signature,
    );
  } catch {
    return false;
  }
}

export function deriveSessionKeys(input: {
  sharedSecret: Buffer;
  clientNonceBytes: Buffer;
  serverNonceBytes: Buffer;
  gatewayId: string;
  sessionId: string;
}): RelayE2eeSessionKeys {
  const salt = createHash("sha256")
    .update(Buffer.concat([input.clientNonceBytes, input.serverNonceBytes]))
    .digest();
  const info = Buffer.from(
    `${RELAY_E2EE_PROTOCOL_TAG}|keys|${input.gatewayId}|${input.sessionId}`,
    "utf8",
  );
  const okm = Buffer.from(
    hkdfSync("sha256", input.sharedSecret, salt, info, HKDF_KEY_BLOCK_BYTES),
  );
  return splitKeyBlock(okm);
}

export function deriveWsStreamKeys(input: {
  sessionKeys: RelayE2eeSessionKeys;
  streamNonceBytes: Buffer;
  gatewayId: string;
  sessionId: string;
}): RelayE2eeSessionKeys {
  const ikm = Buffer.concat([input.sessionKeys.c2gKey, input.sessionKeys.g2cKey]);
  const info = Buffer.from(
    `${RELAY_E2EE_PROTOCOL_TAG}|ws-keys|${input.gatewayId}|${input.sessionId}`,
    "utf8",
  );
  const okm = Buffer.from(
    hkdfSync("sha256", ikm, input.streamNonceBytes, info, HKDF_KEY_BLOCK_BYTES),
  );
  return splitKeyBlock(okm);
}

export function buildEnvelopeAad(input: {
  kind: RelayE2eeEnvelopeKind;
  gatewayId: string;
  sessionId: string;
  seq: number;
  streamNonce?: string;
}): Buffer {
  const parts = [
    RELAY_E2EE_PROTOCOL_TAG,
    input.kind,
    input.gatewayId,
    input.sessionId,
  ];
  if (input.streamNonce !== undefined) {
    parts.push(input.streamNonce);
  }
  parts.push(String(input.seq));
  return Buffer.from(parts.join("|"), "utf8");
}

export function buildAesGcmIv(ivSalt: Buffer, seq: number): Buffer {
  if (ivSalt.length !== 4 || !Number.isSafeInteger(seq) || seq <= 0) {
    throw new Error("relay_e2ee_invalid_nonce");
  }
  const iv = Buffer.alloc(AES_GCM_IV_BYTES);
  ivSalt.copy(iv, 0);
  iv.writeBigUInt64BE(BigInt(seq), 4);
  return iv;
}

export function encryptAesGcmPayload(input: {
  key: Buffer;
  ivSalt: Buffer;
  seq: number;
  aad: Buffer;
  plaintext: Buffer;
}): Buffer {
  const iv = buildAesGcmIv(input.ivSalt, input.seq);
  const cipher = createCipheriv("aes-256-gcm", input.key, iv, {
    authTagLength: AES_GCM_TAG_BYTES,
  });
  cipher.setAAD(input.aad);
  const encrypted = Buffer.concat([
    cipher.update(input.plaintext),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([encrypted, tag]);
}

export function decryptAesGcmPayload(input: {
  key: Buffer;
  ivSalt: Buffer;
  seq: number;
  aad: Buffer;
  ciphertextWithTag: Buffer;
}): Buffer {
  if (input.ciphertextWithTag.length < AES_GCM_TAG_BYTES) {
    throw new Error("relay_e2ee_decrypt_failed");
  }
  const iv = buildAesGcmIv(input.ivSalt, input.seq);
  const ciphertext = input.ciphertextWithTag.subarray(
    0,
    input.ciphertextWithTag.length - AES_GCM_TAG_BYTES,
  );
  const tag = input.ciphertextWithTag.subarray(
    input.ciphertextWithTag.length - AES_GCM_TAG_BYTES,
  );
  const decipher = createDecipheriv("aes-256-gcm", input.key, iv, {
    authTagLength: AES_GCM_TAG_BYTES,
  });
  decipher.setAAD(input.aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/**
 * 判定经由 Relay 转发的明文 HTTP 路径是否被允许。
 * 严格放行健康探针、E2EE 协议端点以及 Console 静态壳资源；
 * 所有业务 API（/console-api/*、/api/*、/sessions/*、/providers/* 等）必须走 /e2ee/rpc。
 */
export function isPlaintextAllowedOverRelay(pathname: string): boolean {
  if (
    pathname === "/healthz"
    || pathname === RELAY_E2EE_HANDSHAKE_PATH
    || pathname === RELAY_E2EE_RPC_PATH
    || pathname === "/"
    || pathname === "/console"
    || pathname.startsWith("/console/")
    || pathname === "/console-v2"
    || pathname.startsWith("/console-v2/")
    || pathname === "/console-v1"
    || pathname.startsWith("/console-v1/")
  ) {
    return true;
  }
  return false;
}

export function parseStreamNonceBase64Url(value: unknown): Buffer | undefined {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{20,24}$/.test(value)) {
    return undefined;
  }
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length !== NONCE_RANDOM_BYTES) {
    return undefined;
  }
  return bytes;
}

export class RelayE2eeError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class RelayE2eeSessionManager {
  private readonly privateKey: KeyObject;
  private readonly identityPub: string;
  private readonly safetyNumber: string;
  private readonly sessions = new Map<string, RelayE2eeSessionRecord>();
  private readonly handshakeTimestamps: number[] = [];
  private readonly maxSessions: number;
  private readonly idleTtlMs: number;
  private readonly maxLifetimeMs: number;
  private readonly handshakeWindowMs: number;
  private readonly handshakeMaxPerWindow: number;
  private readonly now: () => number;

  constructor(private readonly options: {
    gatewayId: string;
    identity: RelayE2eeIdentityKeyPair;
    maxSessions?: number;
    idleTtlMs?: number;
    maxLifetimeMs?: number;
    handshakeWindowMs?: number;
    handshakeMaxPerWindow?: number;
    now?: () => number;
  }) {
    this.privateKey = importP256PrivateKey(options.identity.privateKeyPkcs8Base64);
    this.identityPub = options.identity.publicKeyRawBase64Url;
    this.safetyNumber = computeE2eeSafetyNumber(
      options.gatewayId,
      this.identityPub,
    );
    this.maxSessions = options.maxSessions ?? RELAY_E2EE_MAX_SESSIONS;
    this.idleTtlMs = options.idleTtlMs ?? RELAY_E2EE_IDLE_TTL_MS;
    this.maxLifetimeMs = options.maxLifetimeMs ?? RELAY_E2EE_MAX_LIFETIME_MS;
    this.handshakeWindowMs =
      options.handshakeWindowMs ?? RELAY_E2EE_HANDSHAKE_WINDOW_MS;
    this.handshakeMaxPerWindow =
      options.handshakeMaxPerWindow ?? RELAY_E2EE_HANDSHAKE_MAX_PER_WINDOW;
    this.now = options.now ?? Date.now;
  }

  getPublicInfo(): {
    gatewayId: string;
    publicKey: string;
    safetyNumber: string;
  } {
    return {
      gatewayId: this.options.gatewayId,
      publicKey: this.identityPub,
      safetyNumber: this.safetyNumber,
    };
  }

  getActiveSessionCount(): number {
    this.pruneExpiredSessions(this.now());
    return this.sessions.size;
  }

  handleHandshake(payload: unknown): RelayE2eeHandshakeResponse {
    const now = this.now();
    this.pruneExpiredSessions(now);
    this.consumeHandshakeRateBudget(now);

    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new RelayE2eeError(400, "e2ee_handshake_invalid", "握手请求格式无效。");
    }
    const record = payload as Record<string, unknown>;
    if (record.version !== RELAY_E2EE_PROTOCOL_VERSION) {
      throw new RelayE2eeError(400, "e2ee_version_unsupported", "不支持的端到端加密协议版本。");
    }
    const clientEphemeralPub = typeof record.clientEphemeralPub === "string"
      ? record.clientEphemeralPub
      : "";
    const clientNonce = typeof record.clientNonce === "string"
      ? record.clientNonce
      : "";
    const clientNonceBytes = parseStreamNonceBase64Url(clientNonce);
    if (!clientNonceBytes) {
      throw new RelayE2eeError(400, "e2ee_handshake_invalid", "握手随机数无效。");
    }

    let clientPoint: Buffer;
    let sharedSecret: Buffer;
    let serverEphemeralPub: string;
    try {
      clientPoint = decodeP256UncompressedPoint(clientEphemeralPub);
      const ecdh = createECDH("prime256v1");
      ecdh.generateKeys();
      sharedSecret = ecdh.computeSecret(clientPoint);
      serverEphemeralPub = ecdh.getPublicKey().toString("base64url");
    } catch {
      throw new RelayE2eeError(400, "e2ee_handshake_invalid", "客户端临时公钥无效。");
    }

    const serverNonceBytes = randomBytes(NONCE_RANDOM_BYTES);
    const serverNonce = serverNonceBytes.toString("base64url");
    const sessionId = randomBytes(16).toString("hex");
    const expiresAt = now + this.maxLifetimeMs;

    const keys = deriveSessionKeys({
      sharedSecret,
      clientNonceBytes,
      serverNonceBytes,
      gatewayId: this.options.gatewayId,
      sessionId,
    });

    const transcript = buildHandshakeTranscript({
      gatewayId: this.options.gatewayId,
      sessionId,
      clientEphemeralPub,
      clientNonce,
      serverEphemeralPub,
      serverNonce,
    });
    const signature = signHandshakeTranscript(transcript, this.privateKey);

    this.evictIfFull();
    this.sessions.set(sessionId, {
      sessionId,
      gatewayId: this.options.gatewayId,
      keys,
      createdAt: now,
      lastActiveAt: now,
      expiresAt,
      rpcReqWindow: new ReplayWindow64(),
      rpcResSeq: 0,
      usedStreamNonces: new Set<string>(),
    });

    return {
      version: RELAY_E2EE_PROTOCOL_VERSION,
      sessionId,
      gatewayId: this.options.gatewayId,
      identityPub: this.identityPub,
      safetyNumber: this.safetyNumber,
      serverEphemeralPub,
      serverNonce,
      expiresAt: new Date(expiresAt).toISOString(),
      signature,
    };
  }

  decryptRpcRequest(envelopePayload: unknown): {
    session: RelayE2eeSessionRecord;
    plaintext: Buffer;
  } {
    const envelope = parseRpcEnvelope(envelopePayload);
    const session = this.getActiveSession(envelope.sessionId);
    if (!session.rpcReqWindow.canAccept(envelope.seq)) {
      throw new RelayE2eeError(400, "e2ee_replay_detected", "检测到重复或过期的加密请求序号。");
    }
    const aad = buildEnvelopeAad({
      kind: "rpc-req",
      gatewayId: session.gatewayId,
      sessionId: session.sessionId,
      seq: envelope.seq,
    });
    let plaintext: Buffer;
    try {
      plaintext = decryptAesGcmPayload({
        key: session.keys.c2gKey,
        ivSalt: session.keys.c2gIvSalt,
        seq: envelope.seq,
        aad,
        ciphertextWithTag: Buffer.from(envelope.ciphertextBase64, "base64"),
      });
    } catch {
      throw new RelayE2eeError(400, "e2ee_decrypt_failed", "密文校验失败。");
    }
    // 仅在 AEAD 认证通过后才提交防重放窗口，防止伪造包推进窗口。
    session.rpcReqWindow.commit(envelope.seq);
    this.touchSession(session);
    return { session, plaintext };
  }

  encryptRpcResponse(
    session: RelayE2eeSessionRecord,
    plaintext: Buffer,
  ): RelayE2eeEnvelope {
    session.rpcResSeq += 1;
    const seq = session.rpcResSeq;
    const aad = buildEnvelopeAad({
      kind: "rpc-res",
      gatewayId: session.gatewayId,
      sessionId: session.sessionId,
      seq,
    });
    const ciphertextWithTag = encryptAesGcmPayload({
      key: session.keys.g2cKey,
      ivSalt: session.keys.g2cIvSalt,
      seq,
      aad,
      plaintext,
    });
    this.touchSession(session);
    return {
      version: RELAY_E2EE_PROTOCOL_VERSION,
      sessionId: session.sessionId,
      seq,
      ciphertextBase64: ciphertextWithTag.toString("base64"),
    };
  }

  openWsStream(sessionId: string, streamNonce: string): {
    session: RelayE2eeSessionRecord;
    streamNonce: string;
    keys: RelayE2eeSessionKeys;
  } {
    const streamNonceBytes = parseStreamNonceBase64Url(streamNonce);
    if (!streamNonceBytes) {
      throw new RelayE2eeError(400, "e2ee_stream_invalid", "缺少有效的加密流随机数。");
    }
    const session = this.getActiveSession(sessionId);
    if (session.usedStreamNonces.has(streamNonce)) {
      throw new RelayE2eeError(400, "e2ee_replay_detected", "加密流随机数已被使用。");
    }
    if (session.usedStreamNonces.size >= RELAY_E2EE_MAX_STREAM_NONCES_PER_SESSION) {
      throw new RelayE2eeError(
        401,
        "e2ee_session_expired",
        "当前加密会话流次数已达上限，请重新握手。",
      );
    }
    session.usedStreamNonces.add(streamNonce);
    this.touchSession(session);
    const keys = deriveWsStreamKeys({
      sessionKeys: session.keys,
      streamNonceBytes,
      gatewayId: session.gatewayId,
      sessionId: session.sessionId,
    });
    return { session, streamNonce, keys };
  }

  clear(): void {
    this.sessions.clear();
    this.handshakeTimestamps.length = 0;
  }

  private getActiveSession(sessionId: string): RelayE2eeSessionRecord {
    const now = this.now();
    this.pruneExpiredSessions(now);
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new RelayE2eeError(
        401,
        "e2ee_session_expired",
        "端到端加密会话已过期，请重新握手。",
      );
    }
    return session;
  }

  private touchSession(session: RelayE2eeSessionRecord): void {
    session.lastActiveAt = this.now();
    // 维护 Map 插入序作为 LRU 顺序
    this.sessions.delete(session.sessionId);
    this.sessions.set(session.sessionId, session);
  }

  private pruneExpiredSessions(now: number): void {
    for (const [id, session] of this.sessions.entries()) {
      if (
        now >= session.expiresAt
        || now - session.lastActiveAt >= this.idleTtlMs
      ) {
        this.sessions.delete(id);
      }
    }
  }

  private evictIfFull(): void {
    while (this.sessions.size >= this.maxSessions) {
      const oldestKey = this.sessions.keys().next().value;
      if (!oldestKey) {
        break;
      }
      this.sessions.delete(oldestKey);
    }
  }

  private consumeHandshakeRateBudget(now: number): void {
    const cutoff = now - this.handshakeWindowMs;
    while (
      this.handshakeTimestamps.length > 0
      && this.handshakeTimestamps[0]! <= cutoff
    ) {
      this.handshakeTimestamps.shift();
    }
    if (this.handshakeTimestamps.length >= this.handshakeMaxPerWindow) {
      throw new RelayE2eeError(
        429,
        "e2ee_handshake_rate_limited",
        "端到端加密握手过于频繁，请稍后重试。",
      );
    }
    this.handshakeTimestamps.push(now);
  }
}

function parseRpcEnvelope(value: unknown): RelayE2eeEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RelayE2eeError(400, "e2ee_envelope_invalid", "加密信封格式无效。");
  }
  const record = value as Record<string, unknown>;
  if (
    record.version !== RELAY_E2EE_PROTOCOL_VERSION
    || typeof record.sessionId !== "string"
    || !/^[a-f0-9]{32}$/.test(record.sessionId)
    || typeof record.seq !== "number"
    || !Number.isSafeInteger(record.seq)
    || record.seq <= 0
    || typeof record.ciphertextBase64 !== "string"
    || !record.ciphertextBase64
  ) {
    throw new RelayE2eeError(400, "e2ee_envelope_invalid", "加密信封字段无效。");
  }
  return {
    version: RELAY_E2EE_PROTOCOL_VERSION,
    sessionId: record.sessionId,
    seq: record.seq,
    ciphertextBase64: record.ciphertextBase64,
  };
}

function splitKeyBlock(okm: Buffer): RelayE2eeSessionKeys {
  return {
    c2gKey: Buffer.from(okm.subarray(0, 32)),
    g2cKey: Buffer.from(okm.subarray(32, 64)),
    c2gIvSalt: Buffer.from(okm.subarray(64, 68)),
    g2cIvSalt: Buffer.from(okm.subarray(68, 72)),
  };
}

function padFixedBytes(input: Buffer, length: number): Buffer {
  if (input.length === length) {
    return input;
  }
  if (input.length > length) {
    throw new Error("relay_e2ee_invalid_coordinate");
  }
  const output = Buffer.alloc(length);
  input.copy(output, length - input.length);
  return output;
}
