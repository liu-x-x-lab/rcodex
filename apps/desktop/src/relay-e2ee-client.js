import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHash,
  createPublicKey,
  hkdfSync,
  randomBytes,
  verify as cryptoVerify,
} from "node:crypto";
import http from "node:http";
import https from "node:https";
import {
  computeWebSocketAccept,
  DEFAULT_MAX_WS_MESSAGE_BYTES,
  encodeWsClosePayload,
  encodeWsFrame,
  openRawWebSocketConnection,
  WS_OPCODE_BINARY,
  WS_OPCODE_CLOSE,
  WS_OPCODE_PING,
  WS_OPCODE_PONG,
  WS_OPCODE_TEXT,
  WsFrameDecoder,
} from "./relay-ws-codec.js";

export const RELAY_E2EE_PROTOCOL_VERSION = 1;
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
const SESSION_RENEW_MARGIN_MS = 30_000;
const NO_BODY_STATUSES = new Set([204, 205, 304]);

const INNER_HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
]);

const WS_INNER_SKIP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "host",
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-extensions",
]);

export class RelayE2eeClientError extends Error {
  constructor(statusCode, code, message) {
    super(message || code);
    this.name = "RelayE2eeClientError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

/** 64 位滑动防重放窗口，与 Gateway RelayE2eeSessionManager 对齐。 */
export class ReplayWindow64 {
  #highestSeq = 0;
  #seenMask = 0n;

  canAccept(seq) {
    if (!Number.isSafeInteger(seq) || seq <= 0) {
      return false;
    }
    if (seq > this.#highestSeq) {
      return true;
    }
    const offset = this.#highestSeq - seq;
    if (offset >= 64) {
      return false;
    }
    return (this.#seenMask & (1n << BigInt(offset))) === 0n;
  }

  commit(seq) {
    if (!this.canAccept(seq)) {
      return false;
    }
    if (seq > this.#highestSeq) {
      const shift = seq - this.#highestSeq;
      if (shift >= 64) {
        this.#seenMask = 1n;
      } else {
        this.#seenMask = ((this.#seenMask << BigInt(shift)) | 1n) & ((1n << 64n) - 1n);
      }
      this.#highestSeq = seq;
      return true;
    }
    const offset = this.#highestSeq - seq;
    this.#seenMask |= 1n << BigInt(offset);
    return true;
  }
}

/** 校验并解码 P-256 非压缩公钥点（0x04 || x || y，65 字节）。 */
export function decodeP256UncompressedPoint(rawBase64Url) {
  if (!rawBase64Url || !/^[A-Za-z0-9_-]{86,90}$/.test(rawBase64Url)) {
    throw new Error("relay_e2ee_invalid_point");
  }
  const raw = Buffer.from(rawBase64Url, "base64url");
  if (raw.length !== P256_UNCOMPRESSED_KEY_BYTES || raw[0] !== 0x04) {
    throw new Error("relay_e2ee_invalid_point");
  }
  return raw;
}

/** 从 base64url 非压缩点导入 Node KeyObject（EC P-256）。 */
export function importP256PublicKeyFromRawBase64Url(rawBase64Url) {
  const raw = decodeP256UncompressedPoint(rawBase64Url);
  const x = raw.subarray(1, 1 + P256_COORDINATE_BYTES).toString("base64url");
  const y = raw.subarray(1 + P256_COORDINATE_BYTES).toString("base64url");
  return createPublicKey({
    key: { kty: "EC", crv: "P-256", x, y },
    format: "jwk",
  });
}

/** 计算与 Gateway/Console 一致的 12B 安全校验码。 */
export function computeE2eeSafetyNumber(gatewayId, identityPubBase64Url) {
  const digest = createHash("sha256")
    .update(`${gatewayId}:${identityPubBase64Url}`, "utf8")
    .digest();
  const hex = digest.subarray(0, 12).toString("hex").toUpperCase();
  return hex.match(/.{1,4}/g).join("-");
}

export function buildHandshakeTranscript({
  gatewayId,
  sessionId,
  clientEphemeralPub,
  clientNonce,
  serverEphemeralPub,
  serverNonce,
}) {
  return Buffer.from(
    [
      RELAY_E2EE_PROTOCOL_TAG,
      "handshake",
      gatewayId,
      sessionId,
      clientEphemeralPub,
      clientNonce,
      serverEphemeralPub,
      serverNonce,
    ].join("|"),
    "utf8",
  );
}

export function verifyHandshakeTranscript(transcript, signatureBase64Url, identityPubBase64Url) {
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

function splitKeyBlock(okm) {
  return {
    c2gKey: Buffer.from(okm.subarray(0, 32)),
    g2cKey: Buffer.from(okm.subarray(32, 64)),
    c2gIvSalt: Buffer.from(okm.subarray(64, 68)),
    g2cIvSalt: Buffer.from(okm.subarray(68, 72)),
  };
}

export function deriveSessionKeys({
  sharedSecret,
  clientNonceBytes,
  serverNonceBytes,
  gatewayId,
  sessionId,
}) {
  const salt = createHash("sha256")
    .update(Buffer.concat([clientNonceBytes, serverNonceBytes]))
    .digest();
  const info = Buffer.from(
    `${RELAY_E2EE_PROTOCOL_TAG}|keys|${gatewayId}|${sessionId}`,
    "utf8",
  );
  const okm = Buffer.from(
    hkdfSync("sha256", sharedSecret, salt, info, HKDF_KEY_BLOCK_BYTES),
  );
  return splitKeyBlock(okm);
}

export function deriveWsStreamKeys({
  sessionKeys,
  streamNonceBytes,
  gatewayId,
  sessionId,
}) {
  const ikm = Buffer.concat([sessionKeys.c2gKey, sessionKeys.g2cKey]);
  const info = Buffer.from(
    `${RELAY_E2EE_PROTOCOL_TAG}|ws-keys|${gatewayId}|${sessionId}`,
    "utf8",
  );
  const okm = Buffer.from(
    hkdfSync("sha256", ikm, streamNonceBytes, info, HKDF_KEY_BLOCK_BYTES),
  );
  return splitKeyBlock(okm);
}

export function buildEnvelopeAad({ kind, gatewayId, sessionId, seq, streamNonce }) {
  const parts = [RELAY_E2EE_PROTOCOL_TAG, kind, gatewayId, sessionId];
  if (streamNonce !== undefined) {
    parts.push(streamNonce);
  }
  parts.push(String(seq));
  return Buffer.from(parts.join("|"), "utf8");
}

export function buildAesGcmIv(ivSalt, seq) {
  if (!Buffer.isBuffer(ivSalt) || ivSalt.length !== 4 || !Number.isSafeInteger(seq) || seq <= 0) {
    throw new Error("relay_e2ee_invalid_nonce");
  }
  const iv = Buffer.alloc(AES_GCM_IV_BYTES);
  ivSalt.copy(iv, 0);
  iv.writeBigUInt64BE(BigInt(seq), 4);
  return iv;
}

export function encryptAesGcmPayload({ key, ivSalt, seq, aad, plaintext }) {
  const iv = buildAesGcmIv(ivSalt, seq);
  const cipher = createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: AES_GCM_TAG_BYTES,
  });
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([encrypted, cipher.getAuthTag()]);
}

export function decryptAesGcmPayload({ key, ivSalt, seq, aad, ciphertextWithTag }) {
  if (!Buffer.isBuffer(ciphertextWithTag) || ciphertextWithTag.length < AES_GCM_TAG_BYTES) {
    throw new Error("relay_e2ee_decrypt_failed");
  }
  const iv = buildAesGcmIv(ivSalt, seq);
  const ciphertext = ciphertextWithTag.subarray(0, ciphertextWithTag.length - AES_GCM_TAG_BYTES);
  const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - AES_GCM_TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", key, iv, {
    authTagLength: AES_GCM_TAG_BYTES,
  });
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function isPlaintextAllowedOverRelay(pathname) {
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

function normalizeInnerHttpHeaders(headers = {}, skipSet = INNER_HOP_BY_HOP_HEADERS) {
  const out = {};
  for (const [rawKey, rawValue] of Object.entries(headers || {})) {
    if (rawValue === undefined) continue;
    const key = rawKey.toLowerCase();
    if (skipSet.has(key)) continue;
    out[key] = Array.isArray(rawValue) ? rawValue.join(", ") : String(rawValue);
  }
  return out;
}

function defaultRawHttpRequest({ url, method, headers, body, timeoutMs = 15_000, agent }) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const transport = parsed.protocol === "https:" ? https : http;
    const req = transport.request(
      parsed,
      {
        method,
        headers,
        agent,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers ?? {},
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("relay_e2ee_request_timeout"));
    });
    req.on("error", reject);
    if (body !== undefined && body.length > 0) {
      req.write(body);
    }
    req.end();
  });
}

function parseJsonSafe(buf) {
  if (!buf || buf.length === 0) return undefined;
  try {
    return JSON.parse(Buffer.isBuffer(buf) ? buf.toString("utf8") : String(buf));
  } catch {
    return undefined;
  }
}

function isE2eeRequiredHttpResponse(statusCode, bodyBufferOrJson) {
  if (statusCode !== 426) return false;
  const parsed = Buffer.isBuffer(bodyBufferOrJson)
    ? parseJsonSafe(bodyBufferOrJson)
    : bodyBufferOrJson;
  return !parsed || parsed.error === undefined || parsed.error === "relay_e2ee_required";
}

function stripGatewayBasePath(urlOrPath, gatewayId) {
  const text = String(urlOrPath || "/");
  const rawPath = text.startsWith("http://") || text.startsWith("https://")
    ? (() => {
        const u = new URL(text);
        return `${u.pathname}${u.search}`;
      })()
    : text;
  const queryIdx = rawPath.indexOf("?");
  const pathname = queryIdx >= 0 ? rawPath.slice(0, queryIdx) : rawPath;
  const search = queryIdx >= 0 ? rawPath.slice(queryIdx) : "";
  const prefix = `/${gatewayId}`;
  let strippedPathname = pathname;
  if (pathname === prefix) {
    strippedPathname = "/";
  } else if (pathname.startsWith(`${prefix}/`)) {
    strippedPathname = pathname.slice(prefix.length) || "/";
  }
  return {
    pathname: strippedPathname,
    pathWithSearch: `${strippedPathname}${search}`,
  };
}

/**
 * Desktop 主进程侧 Relay E2EE（rcodex-e2ee-v1）客户端。
 * 负责 ECDH P-256 握手、ECDSA 身份验签与 TOFU 安全码 Pin、/e2ee/rpc 与 /e2ee/ws 透明加解密。
 */
export class RelayE2eeClient {
  #gatewayId;
  #relayOrigin;
  #enabled;
  #autoDetect426;
  #httpAgent;
  #httpsAgent;
  #rawRequestFn;
  #jsonFetchFn;
  #onIdentityMismatch;
  #onStateChange;

  #activeSession = null;
  #handshakePromise = null;
  #pinnedIdentity = null;
  #activeBridgeSockets = new Set();

  constructor(options) {
    this.#gatewayId = String(options.gatewayId || "").trim();
    this.#relayOrigin = String(options.relayOrigin || "").replace(/\/+$/, "");
    this.#enabled = Boolean(options.enabled);
    this.#autoDetect426 = options.autoDetect426 ?? true;
    this.#httpAgent = options.httpAgent;
    this.#httpsAgent = options.httpsAgent;
    this.#jsonFetchFn = options.jsonFetchFn ?? null;
    this.#rawRequestFn = options.rawRequestFn ?? defaultRawHttpRequest;
    this.#onIdentityMismatch = options.onIdentityMismatch ?? null;
    this.#onStateChange = options.onStateChange ?? (() => {});
  }

  isEnabled() {
    return this.#enabled;
  }

  getSafetyNumber() {
    return this.#activeSession?.safetyNumber || this.#pinnedIdentity?.safetyNumber || "";
  }

  getPinnedIdentity() {
    return this.#pinnedIdentity ? { ...this.#pinnedIdentity } : null;
  }

  markEnabled() {
    if (!this.#enabled) {
      this.#enabled = true;
      this.#onStateChange({ enabled: true, safetyNumber: this.getSafetyNumber() });
    }
  }

  invalidateSession(sessionId) {
    if (!sessionId || this.#activeSession?.sessionId === sessionId) {
      this.#activeSession = null;
    }
  }

  resetPin() {
    this.#pinnedIdentity = null;
    this.#activeSession = null;
  }

  async ensureSession() {
    if (
      this.#activeSession
      && Date.now() + SESSION_RENEW_MARGIN_MS < this.#activeSession.expiresAtMs
    ) {
      return this.#activeSession;
    }
    if (!this.#handshakePromise) {
      this.#handshakePromise = this.#performHandshake().finally(() => {
        this.#handshakePromise = null;
      });
    }
    return this.#handshakePromise;
  }

  close() {
    for (const sock of [...this.#activeBridgeSockets]) {
      try {
        sock.destroy();
      } catch {}
    }
    this.#activeBridgeSockets.clear();
  }

  async #performHandshake() {
    const clientEcdh = createECDH("prime256v1");
    clientEcdh.generateKeys();
    const clientEphemeralPub = clientEcdh.getPublicKey().toString("base64url");
    const clientNonceBytes = randomBytes(NONCE_RANDOM_BYTES);
    const clientNonce = clientNonceBytes.toString("base64url");

    const handshakePayload = JSON.stringify({
      version: RELAY_E2EE_PROTOCOL_VERSION,
      clientEphemeralPub,
      clientNonce,
    });
    const res = await this.#sendOuterJson(`${this.#relayOrigin}${RELAY_E2EE_HANDSHAKE_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: handshakePayload,
      timeoutMs: 10_000,
    });

    const body = res.json ?? {};
    if (res.status < 200 || res.status >= 300) {
      throw new RelayE2eeClientError(
        res.status || 502,
        body.error || "e2ee_handshake_failed",
        body.message || `端到端加密握手失败: HTTP ${res.status}`,
      );
    }

    const {
      version,
      sessionId,
      gatewayId: responseGatewayId,
      identityPub,
      safetyNumber,
      serverEphemeralPub,
      serverNonce,
      expiresAt,
      signature,
    } = body;

    if (
      version !== RELAY_E2EE_PROTOCOL_VERSION
      || responseGatewayId !== this.#gatewayId
      || typeof sessionId !== "string"
      || !/^[a-f0-9]{32}$/.test(sessionId)
      || typeof identityPub !== "string"
      || typeof serverEphemeralPub !== "string"
      || typeof serverNonce !== "string"
      || typeof signature !== "string"
    ) {
      throw new RelayE2eeClientError(502, "e2ee_handshake_invalid", "Gateway 返回了无效的 E2EE 握手数据。");
    }

    const expectedSafetyNumber = computeE2eeSafetyNumber(this.#gatewayId, identityPub);
    if (safetyNumber && safetyNumber !== expectedSafetyNumber) {
      throw new RelayE2eeClientError(502, "e2ee_safety_number_mismatch", "端到端加密安全码校验不一致。");
    }

    const transcript = buildHandshakeTranscript({
      gatewayId: this.#gatewayId,
      sessionId,
      clientEphemeralPub,
      clientNonce,
      serverEphemeralPub,
      serverNonce,
    });
    if (!verifyHandshakeTranscript(transcript, signature, identityPub)) {
      throw new RelayE2eeClientError(403, "e2ee_signature_invalid", "Gateway 身份签名校验失败，已拒绝连接。");
    }

    await this.#verifyAndPinIdentity(identityPub, expectedSafetyNumber);

    const serverPoint = decodeP256UncompressedPoint(serverEphemeralPub);
    const sharedSecret = clientEcdh.computeSecret(serverPoint);
    const serverNonceBytes = Buffer.from(serverNonce, "base64url");
    if (serverNonceBytes.length !== NONCE_RANDOM_BYTES) {
      throw new RelayE2eeClientError(502, "e2ee_handshake_invalid", "服务端随机数长度无效。");
    }

    const keys = deriveSessionKeys({
      sharedSecret,
      clientNonceBytes,
      serverNonceBytes,
      gatewayId: this.#gatewayId,
      sessionId,
    });

    const parsedExpires = Date.parse(expiresAt);
    const session = {
      sessionId,
      gatewayId: this.#gatewayId,
      identityPub,
      safetyNumber: expectedSafetyNumber,
      expiresAtMs: Number.isFinite(parsedExpires) ? parsedExpires : Date.now() + 23 * 60 * 60 * 1000,
      keys,
      rpcReqSeq: 0,
      rpcResWindow: new ReplayWindow64(),
    };
    this.#activeSession = session;
    this.markEnabled();
    this.#onStateChange({ enabled: true, safetyNumber: expectedSafetyNumber });
    return session;
  }

  async #verifyAndPinIdentity(identityPub, safetyNumber) {
    if (!this.#pinnedIdentity) {
      this.#pinnedIdentity = { identityPub, safetyNumber };
      return;
    }
    if (this.#pinnedIdentity.identityPub === identityPub) {
      return;
    }
    if (this.#onIdentityMismatch) {
      const accepted = await this.#onIdentityMismatch({
        gatewayId: this.#gatewayId,
        previous: { ...this.#pinnedIdentity },
        next: { identityPub, safetyNumber },
      });
      if (accepted) {
        this.#pinnedIdentity = { identityPub, safetyNumber };
        return;
      }
    }
    throw new RelayE2eeClientError(
      403,
      "e2ee_identity_mismatch",
      `Gateway 安全码发生变化（期望 ${this.#pinnedIdentity.safetyNumber}，收到 ${safetyNumber}），已阻止连接。`,
    );
  }

  async #sendOuterJson(url, { method, headers, body, timeoutMs }) {
    if (this.#jsonFetchFn) {
      return this.#jsonFetchFn(url, { method, headers, body, timeoutMs });
    }
    const parsed = new URL(url);
    const agent = parsed.protocol === "https:" ? this.#httpsAgent : this.#httpAgent;
    const raw = await this.#rawRequestFn({
      url,
      method,
      headers,
      body: body !== undefined ? Buffer.from(body, "utf8") : undefined,
      timeoutMs,
      agent,
    });
    return {
      status: raw.statusCode,
      headers: raw.headers,
      json: parseJsonSafe(raw.body),
      rawBody: raw.body,
    };
  }

  /**
   * 供 P2pTunnelClient 等控制面使用的 JSON 请求入口：
   * 遇到 426 relay_e2ee_required 自动握手并经 /e2ee/rpc 加密重试，已启用则直接走加密通道。
   */
  async fetchJson(urlOrPath, { method = "GET", headers = {}, body, timeoutMs = 10_000 } = {}) {
    const { pathname, pathWithSearch } = stripGatewayBasePath(urlOrPath, this.#gatewayId);
    const bodyBuf = body === undefined
      ? Buffer.alloc(0)
      : Buffer.isBuffer(body)
        ? body
        : Buffer.from(String(body), "utf8");

    if (!this.#enabled || isPlaintextAllowedOverRelay(pathname)) {
      const targetUrl = `${this.#relayOrigin}${pathWithSearch}`;
      const plainResp = await this.#sendOuterJson(targetUrl, {
        method,
        headers,
        body: bodyBuf.length > 0 ? bodyBuf.toString("utf8") : undefined,
        timeoutMs,
      });
      if (
        this.#autoDetect426
        && !isPlaintextAllowedOverRelay(pathname)
        && isE2eeRequiredHttpResponse(plainResp.status, plainResp.json)
      ) {
        this.markEnabled();
      } else {
        return { status: plainResp.status, json: plainResp.json };
      }
    }

    const encryptedResp = await this.forwardHttpRequest({
      method,
      path: pathWithSearch,
      headers,
      body: bodyBuf,
      timeoutMs,
    });
    return {
      status: encryptedResp.statusCode,
      json: parseJsonSafe(encryptedResp.body),
    };
  }

  /**
   * 将明文 HTTP 请求封装进 rcodex-e2ee-v1 /e2ee/rpc 并解密还原明文响应。
   */
  async forwardHttpRequest(
    { method = "GET", path, headers = {}, body = Buffer.alloc(0), timeoutMs = 30_000 },
    retried = false,
  ) {
    const { pathWithSearch } = stripGatewayBasePath(path, this.#gatewayId);
    const bodyBuf = Buffer.isBuffer(body) ? body : Buffer.from(body || "");
    const session = await this.ensureSession();

    session.rpcReqSeq += 1;
    const seq = session.rpcReqSeq;
    const aad = buildEnvelopeAad({
      kind: "rpc-req",
      gatewayId: this.#gatewayId,
      sessionId: session.sessionId,
      seq,
    });
    const innerPlaintext = Buffer.from(
      JSON.stringify({
        method: String(method).toUpperCase(),
        path: pathWithSearch,
        headers: normalizeInnerHttpHeaders(headers),
        bodyBase64: bodyBuf.toString("base64"),
      }),
      "utf8",
    );
    const ciphertextWithTag = encryptAesGcmPayload({
      key: session.keys.c2gKey,
      ivSalt: session.keys.c2gIvSalt,
      seq,
      aad,
      plaintext: innerPlaintext,
    });

    const outerRes = await this.#sendOuterJson(`${this.#relayOrigin}${RELAY_E2EE_RPC_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        version: RELAY_E2EE_PROTOCOL_VERSION,
        sessionId: session.sessionId,
        seq,
        ciphertextBase64: ciphertextWithTag.toString("base64"),
      }),
      timeoutMs,
    });

    if (outerRes.status === 401 && !retried && outerRes.json?.error === "e2ee_session_expired") {
      this.invalidateSession(session.sessionId);
      return this.forwardHttpRequest({ method, path, headers, body: bodyBuf, timeoutMs }, true);
    }

    if (outerRes.status < 200 || outerRes.status >= 300) {
      const fallbackBody = outerRes.rawBody
        ?? (outerRes.json !== undefined ? Buffer.from(JSON.stringify(outerRes.json), "utf8") : Buffer.alloc(0));
      return {
        statusCode: outerRes.status || 502,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
        body: fallbackBody,
      };
    }

    const envelope = outerRes.json;
    if (
      !envelope
      || envelope.version !== RELAY_E2EE_PROTOCOL_VERSION
      || envelope.sessionId !== session.sessionId
      || !session.rpcResWindow.canAccept(envelope.seq)
      || typeof envelope.ciphertextBase64 !== "string"
    ) {
      throw new RelayE2eeClientError(502, "e2ee_invalid_response_envelope", "收到无效或重放的 E2EE 响应信封。");
    }

    const resAad = buildEnvelopeAad({
      kind: "rpc-res",
      gatewayId: this.#gatewayId,
      sessionId: session.sessionId,
      seq: envelope.seq,
    });
    const decrypted = decryptAesGcmPayload({
      key: session.keys.g2cKey,
      ivSalt: session.keys.g2cIvSalt,
      seq: envelope.seq,
      aad: resAad,
      ciphertextWithTag: Buffer.from(envelope.ciphertextBase64, "base64"),
    });
    session.rpcResWindow.commit(envelope.seq);

    const innerResponse = JSON.parse(decrypted.toString("utf8"));
    const statusCode = Number(innerResponse.statusCode) || 200;
    const responseBody = NO_BODY_STATUSES.has(statusCode)
      ? Buffer.alloc(0)
      : Buffer.from(String(innerResponse.bodyBase64 || ""), "base64");
    return {
      statusCode,
      headers: innerResponse.headers || {},
      body: responseBody,
    };
  }

  /**
   * 将本地浏览器的明文 WebSocket 升级连接，双向桥接到 Relay /e2ee/ws 端到端加密通道。
   */
  async bridgeWebSocket({ req, clientSocket, head, innerPath, timeoutMs = 15_000 }, retried = false) {
    const clientWsKey = req.headers["sec-websocket-key"];
    if (typeof clientWsKey !== "string" || !clientWsKey) {
      if (!clientSocket.destroyed) {
        clientSocket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
        clientSocket.destroy();
      }
      return;
    }

    let session;
    try {
      session = await this.ensureSession();
    } catch {
      if (!clientSocket.destroyed) {
        clientSocket.write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
        clientSocket.destroy();
      }
      return;
    }

    const streamNonceBytes = randomBytes(NONCE_RANDOM_BYTES);
    const streamNonce = streamNonceBytes.toString("base64url");
    const streamKeys = deriveWsStreamKeys({
      sessionKeys: session.keys,
      streamNonceBytes,
      gatewayId: this.#gatewayId,
      sessionId: session.sessionId,
    });

    const parsedRelay = new URL(this.#relayOrigin);
    const wsProto = parsedRelay.protocol === "https:" ? "wss:" : "ws:";
    const outerUrl =
      `${wsProto}//${parsedRelay.host}${parsedRelay.pathname.replace(/\/+$/, "")}${RELAY_E2EE_WS_PATH}`
      + `?sessionId=${encodeURIComponent(session.sessionId)}&streamNonce=${encodeURIComponent(streamNonce)}`;

    let relaySocket;
    let initialLeftover;
    try {
      const opened = await openRawWebSocketConnection({ targetUrl: outerUrl, timeoutMs });
      relaySocket = opened.socket;
      initialLeftover = opened.leftover;
    } catch {
      if (!clientSocket.destroyed) {
        clientSocket.write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
        clientSocket.destroy();
      }
      return;
    }

    if (clientSocket.destroyed) {
      relaySocket.destroy();
      return;
    }

    this.#activeBridgeSockets.add(relaySocket);
    let outSeq = 0;
    let inSeq = 0;
    let readyConfirmed = false;
    let clientUpgraded = false;
    let closed = false;
    let remoteCloseInfo = null;
    const clientDecoder = new WsFrameDecoder({
      maxMessageBytes: DEFAULT_MAX_WS_MESSAGE_BYTES,
      expectMasked: true,
    });
    const relayDecoder = new WsFrameDecoder({
      maxMessageBytes: DEFAULT_MAX_WS_MESSAGE_BYTES,
      expectMasked: false,
    });

    const sendEncryptedToRelay = (payloadObj) => {
      if (closed || relaySocket.destroyed) return;
      outSeq += 1;
      const seq = outSeq;
      const aad = buildEnvelopeAad({
        kind: "ws-c2g",
        gatewayId: this.#gatewayId,
        sessionId: session.sessionId,
        streamNonce,
        seq,
      });
      const ciphertext = encryptAesGcmPayload({
        key: streamKeys.c2gKey,
        ivSalt: streamKeys.c2gIvSalt,
        seq,
        aad,
        plaintext: Buffer.from(JSON.stringify(payloadObj), "utf8"),
      });
      const textBuf = Buffer.from(
        JSON.stringify({ seq, ciphertextBase64: ciphertext.toString("base64") }),
        "utf8",
      );
      relaySocket.write(encodeWsFrame({ opcode: WS_OPCODE_TEXT, payload: textBuf, masked: true }));
    };

    const cleanupClientListeners = () => {
      clientSocket.off("data", handleClientData);
      clientSocket.off("error", onClientError);
      clientSocket.off("close", onClientClose);
    };

    const closeBoth = (code = 1000, reason = "") => {
      if (closed) return;
      closed = true;
      this.#activeBridgeSockets.delete(relaySocket);
      cleanupClientListeners();
      if (clientUpgraded && !clientSocket.destroyed) {
        try {
          clientSocket.write(
            encodeWsFrame({ opcode: WS_OPCODE_CLOSE, payload: encodeWsClosePayload(code, reason), masked: false }),
          );
          clientSocket.end();
        } catch {}
      } else if (!clientSocket.destroyed) {
        try {
          clientSocket.write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
          clientSocket.destroy();
        } catch {}
      }
      if (!relaySocket.destroyed) {
        try {
          relaySocket.destroy();
        } catch {}
      }
    };

    const handleClientData = (chunk) => {
      if (closed) return;
      let events;
      try {
        events = clientDecoder.push(chunk);
      } catch {
        sendEncryptedToRelay({ type: "close", code: 1002, reason: "ws_frame_invalid" });
        closeBoth(1002, "ws_frame_invalid");
        return;
      }
      for (const evt of events) {
        if (evt.type === "message") {
          sendEncryptedToRelay({
            type: "data",
            binary: evt.binary,
            dataBase64: evt.data.toString("base64"),
          });
        } else if (evt.type === "ping") {
          if (clientUpgraded && !clientSocket.destroyed) {
            clientSocket.write(
              encodeWsFrame({ opcode: WS_OPCODE_PONG, payload: evt.payload, masked: false }),
            );
          }
        } else if (evt.type === "close") {
          sendEncryptedToRelay({ type: "close", code: evt.code, reason: evt.reason });
          closeBoth(evt.code, evt.reason);
          return;
        }
      }
    };

    const handleRelayData = (chunk) => {
      if (closed) return;
      let events;
      try {
        events = relayDecoder.push(chunk);
      } catch {
        closeBoth(1002, "relay_ws_frame_invalid");
        return;
      }
      for (const evt of events) {
        if (evt.type === "ping") {
          if (!relaySocket.destroyed) {
            relaySocket.write(encodeWsFrame({ opcode: WS_OPCODE_PONG, payload: evt.payload, masked: true }));
          }
          continue;
        }
        if (evt.type === "close") {
          if (evt.code === 4401) {
            this.invalidateSession(session.sessionId);
            if (!readyConfirmed && !retried) {
              closed = true;
              this.#activeBridgeSockets.delete(relaySocket);
              cleanupClientListeners();
              relaySocket.destroy();
              void this.bridgeWebSocket({ req, clientSocket, head, innerPath, timeoutMs }, true);
              return;
            }
          }
          const finalCode = remoteCloseInfo?.code ?? evt.code ?? 1000;
          const finalReason = remoteCloseInfo?.reason ?? evt.reason ?? "";
          closeBoth(finalCode, finalReason);
          return;
        }
        if (evt.type !== "message") continue;

        let message;
        try {
          const outer = JSON.parse(evt.data.toString("utf8"));
          if (
            !outer
            || outer.seq !== inSeq + 1
            || typeof outer.ciphertextBase64 !== "string"
          ) {
            throw new Error("e2ee_ws_replay_or_invalid");
          }
          const aad = buildEnvelopeAad({
            kind: "ws-g2c",
            gatewayId: this.#gatewayId,
            sessionId: session.sessionId,
            streamNonce,
            seq: outer.seq,
          });
          const plaintext = decryptAesGcmPayload({
            key: streamKeys.g2cKey,
            ivSalt: streamKeys.g2cIvSalt,
            seq: outer.seq,
            aad,
            ciphertextWithTag: Buffer.from(outer.ciphertextBase64, "base64"),
          });
          inSeq = outer.seq;
          message = JSON.parse(plaintext.toString("utf8"));
        } catch {
          closeBoth(1008, "e2ee_ws_decrypt_failed");
          return;
        }

        if (message.type === "ready") {
          if (!readyConfirmed) {
            readyConfirmed = true;
            clientUpgraded = true;
            const accept = computeWebSocketAccept(clientWsKey);
            clientSocket.write(
              "HTTP/1.1 101 Switching Protocols\r\n"
              + "Upgrade: websocket\r\n"
              + "Connection: Upgrade\r\n"
              + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
            );
            if (head && head.length > 0) {
              handleClientData(head);
            }
          }
          continue;
        }

        if (message.type === "data") {
          if (!clientUpgraded || clientSocket.destroyed) continue;
          const payload = Buffer.from(String(message.dataBase64 || ""), "base64");
          clientSocket.write(
            encodeWsFrame({
              opcode: message.binary ? WS_OPCODE_BINARY : WS_OPCODE_TEXT,
              payload,
              masked: false,
            }),
          );
          continue;
        }

        if (message.type === "close") {
          remoteCloseInfo = {
            code: Number(message.code) || 1000,
            reason: String(message.reason || ""),
          };
        }
      }
    };

    relaySocket.on("data", handleRelayData);
    relaySocket.on("error", () => closeBoth(1006, "relay_ws_error"));
    relaySocket.on("close", () => {
      this.#activeBridgeSockets.delete(relaySocket);
      if (!closed) {
        const finalCode = remoteCloseInfo?.code ?? 1006;
        const finalReason = remoteCloseInfo?.reason ?? "";
        closeBoth(finalCode, finalReason);
      }
    });

    const onClientError = () => {
      if (!closed) {
        sendEncryptedToRelay({ type: "close", code: 1006, reason: "client_error" });
        closeBoth(1006, "client_error");
      }
    };
    const onClientClose = () => {
      if (!closed) {
        sendEncryptedToRelay({ type: "close", code: 1000, reason: "client_closed" });
        closeBoth(1000, "client_closed");
      }
    };

    clientSocket.on("data", handleClientData);
    clientSocket.on("error", onClientError);
    clientSocket.on("close", onClientClose);

    const { pathWithSearch: strippedInnerPath } = stripGatewayBasePath(innerPath, this.#gatewayId);
    sendEncryptedToRelay({
      type: "open",
      path: strippedInnerPath,
      headers: normalizeInnerHttpHeaders(req.headers, WS_INNER_SKIP_HEADERS),
    });

    if (initialLeftover && initialLeftover.length > 0) {
      handleRelayData(initialLeftover);
    }
  }
}
