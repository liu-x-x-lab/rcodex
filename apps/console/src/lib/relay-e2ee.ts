import { fetchWithProgress, type UploadInit } from "./upload-progress.ts"
/**
 * Console V2 Relay 端到端加密传输层（兼容 Gateway `rcodex-e2ee-v1` 协议）：
 * - `/gw-<id>` 在 `relay.rcodex.org` 下默认直走 `/e2ee/handshake` + `/e2ee/rpc` + `/e2ee/ws`；
 * - 在 `127.0.0.1` / `localhost`（Desktop 本地代理）下默认优先明文以保留 P2P 零开销与 Token 嗅探，
 *   仅在遇到 `HTTP 426 (relay_e2ee_required)` 或 `WS 4426` 时按需升级 E2EE，若 P2P 恢复且外层返回
 *   `404 (not_found)` 时自动回退明文直连。
 */

const PROTOCOL_VERSION = 1
const PROTOCOL_TAG = "rcodex-e2ee-v1"
const RELAY_PREFIX_PATTERN = /^(\/gw-[a-f0-9]{16})(?:\/|$)/
const RELAY_ID_PATTERN = /^\/(gw-[a-f0-9]{16})(?:\/|$)/
const PIN_STORAGE_PREFIX = "rcodexRelayE2eePin:"
const NO_BODY_STATUSES = new Set([204, 205, 304])
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

export interface RelayE2eeVerifyInfo {
  gatewayId: string
  publicKey: string
  safetyNumber: string
}

export interface RelayE2eeKeyMismatchInfo {
  gatewayId: string
  expectedPublicKey: string
  expectedSafetyNumber: string
  receivedPublicKey: string
  receivedSafetyNumber: string
  resetPin: () => void
}

export interface RelayE2eeStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface RelayE2eeWebSocketLike {
  readonly readyState: number
  readonly url: string
  onopen: ((ev: Event) => unknown) | null
  onmessage: ((ev: MessageEvent) => unknown) | null
  onclose: ((ev: CloseEvent) => unknown) | null
  onerror: ((ev: Event) => unknown) | null
  send(data: string | BufferSource): void
  close(code?: number, reason?: string): void
  addEventListener?(type: string, listener: EventListenerOrEventListenerObject): void
  removeEventListener?(type: string, listener: EventListenerOrEventListenerObject): void
}

export type RelayE2eeWebSocketConstructor = new (url: string) => RelayE2eeWebSocketLike

export interface ConsoleE2eeTransportOptions {
  basePath?: string
  fetchImpl?: (input: RequestInfo | URL, init?: UploadInit) => Promise<Response>
  WebSocketImpl?: RelayE2eeWebSocketConstructor
  storage?: RelayE2eeStorage | null
  cryptoImpl?: Crypto
  onVerifySafetyNumber?: (info: RelayE2eeVerifyInfo) => Promise<boolean> | boolean
  onKeyMismatch?: (info: RelayE2eeKeyMismatchInfo) => Promise<boolean> | boolean
}

export interface ConsoleE2eeTransport {
  readonly enabled: boolean
  readonly gatewayId: string
  fetch(input: RequestInfo | URL, init?: UploadInit): Promise<Response>
  createWebSocket(wsUrl: string): RelayE2eeWebSocketLike
  ensureSession(): Promise<void>
  invalidateSession(sessionId?: string): void
  pinPublicKey(targetGatewayId: string, publicKey: string, safetyNumber?: string): void
  getActiveSafetyNumber(): string
}

export class RelayE2eeError extends Error {
  status?: number
  code: string
  constructor(message: string, code: string, status?: number) {
    super(message)
    this.name = "RelayE2eeError"
    this.code = code
    this.status = status
  }
}

interface DerivedKeyBlock {
  c2gKey: CryptoKey
  g2cKey: CryptoKey
  c2gRaw: Uint8Array
  g2cRaw: Uint8Array
  c2gIvSalt: Uint8Array
  g2cIvSalt: Uint8Array
}

interface ActiveE2eeSession {
  sessionId: string
  gatewayId: string
  identityPub: string
  safetyNumber: string
  expiresAtMs: number
  keys: DerivedKeyBlock
  rpcReqSeq: number
  rpcResWindow: ReplayWindow64
}

interface PinnedKeyRecord {
  publicKey: string
  safetyNumber?: string
  pinnedAt?: string
}

export function extractRelayBasePrefix(rawPathname = ""): string {
  const match = String(rawPathname || "").match(RELAY_PREFIX_PATTERN)
  return match ? match[1] : ""
}

export function extractRelayGatewayId(basePath = ""): string {
  const match = String(basePath || "").match(RELAY_ID_PATTERN)
  return match ? match[1] : ""
}

export function shouldDefaultE2eeForHost(hostname?: string): boolean {
  return String(hostname || "").trim().toLowerCase() === "relay.rcodex.org"
}

export function isLoopbackHost(hostname?: string): boolean {
  const normalized = String(hostname || "").trim().toLowerCase()
  return LOOPBACK_HOSTS.has(normalized)
}

export function isPlaintextAllowedPath(pathname: string): boolean {
  return (
    pathname === "/healthz" ||
    pathname === "/e2ee/handshake" ||
    pathname === "/e2ee/rpc" ||
    pathname === "/" ||
    pathname === "/console" ||
    pathname.startsWith("/console/") ||
    pathname === "/console-v2" ||
    pathname.startsWith("/console-v2/") ||
    pathname === "/console-v1" ||
    pathname.startsWith("/console-v1/")
  )
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  if (!value) return new Uint8Array(0)
  const binary = atob(value)
  const buffer = new ArrayBuffer(binary.length)
  const bytes = new Uint8Array(buffer)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/")
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4))
  return base64ToBytes(`${normalized}${padding}`)
}

function buildIv(ivSalt: Uint8Array, seq: number): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(12)
  const iv = new Uint8Array(buffer)
  iv.set(ivSalt, 0)
  const view = new DataView(buffer)
  view.setBigUint64(4, BigInt(seq), false)
  return iv
}

function buildAad(
  kind: string,
  gatewayId: string,
  sessionId: string,
  seq: number,
  streamNonce?: string,
): Uint8Array<ArrayBuffer> {
  const parts = [PROTOCOL_TAG, kind, gatewayId, sessionId]
  if (streamNonce !== undefined) {
    parts.push(streamNonce)
  }
  parts.push(String(seq))
  const encoded = textEncoder.encode(parts.join("|"))
  return new Uint8Array(encoded)
}

export async function computeSafetyNumber(
  gatewayId: string,
  identityPub: string,
  cryptoImpl: Crypto = globalThis.crypto,
): Promise<string> {
  const digest = new Uint8Array(
    await cryptoImpl.subtle.digest("SHA-256", textEncoder.encode(`${gatewayId}:${identityPub}`)),
  )
  let hex = ""
  for (let i = 0; i < 12; i += 1) {
    hex += digest[i].toString(16).padStart(2, "0").toUpperCase()
  }
  return (hex.match(/.{1,4}/g) ?? []).join("-")
}

/** 64 位滑动防重放窗口，兼容同一会话内 RPC 乱序回包与严格防重放拦截。 */
export class ReplayWindow64 {
  private highestSeq = 0
  private seenMask = 0n

  canAccept(seq: number): boolean {
    if (!Number.isSafeInteger(seq) || seq <= 0) return false
    if (seq > this.highestSeq) return true
    const offset = this.highestSeq - seq
    if (offset >= 64) return false
    return (this.seenMask & (1n << BigInt(offset))) === 0n
  }

  commit(seq: number): boolean {
    if (!this.canAccept(seq)) return false
    if (seq > this.highestSeq) {
      const shift = seq - this.highestSeq
      this.seenMask =
        shift >= 64
          ? 1n
          : ((this.seenMask << BigInt(shift)) | 1n) & ((1n << 64n) - 1n)
      this.highestSeq = seq
      return true
    }
    const offset = this.highestSeq - seq
    this.seenMask |= 1n << BigInt(offset)
    return true
  }
}

async function deriveKeyBlock(
  subtle: SubtleCrypto,
  ikm: BufferSource,
  salt: BufferSource,
  info: string,
): Promise<DerivedKeyBlock> {
  const hkdfKey = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"])
  const bits = new Uint8Array(
    await subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt,
        info: textEncoder.encode(info),
      },
      hkdfKey,
      72 * 8,
    ),
  )
  const c2gRaw = bits.slice(0, 32)
  const g2cRaw = bits.slice(32, 64)
  const [c2gKey, g2cKey] = await Promise.all([
    subtle.importKey("raw", c2gRaw, "AES-GCM", false, ["encrypt", "decrypt"]),
    subtle.importKey("raw", g2cRaw, "AES-GCM", false, ["encrypt", "decrypt"]),
  ])
  return {
    c2gKey,
    g2cKey,
    c2gRaw,
    g2cRaw,
    c2gIvSalt: bits.slice(64, 68),
    g2cIvSalt: bits.slice(68, 72),
  }
}

function normalizeHeadersToRecord(headersInput?: HeadersInit): Record<string, string> {
  const result: Record<string, string> = {}
  if (!headersInput) return result
  if (headersInput instanceof Headers) {
    headersInput.forEach((value, key) => {
      result[key.toLowerCase()] = value
    })
    return result
  }
  if (Array.isArray(headersInput)) {
    for (const [key, value] of headersInput) {
      result[String(key).toLowerCase()] = String(value)
    }
    return result
  }
  for (const [key, value] of Object.entries(headersInput)) {
    if (value !== undefined && value !== null) {
      result[key.toLowerCase()] = String(value)
    }
  }
  return result
}

async function encodeRequestBody(
  body: BodyInit | null | undefined,
  headers: Record<string, string>,
): Promise<string> {
  if (body === undefined || body === null) {
    return ""
  }
  if (typeof body === "string") {
    return bytesToBase64(textEncoder.encode(body))
  }
  if (body instanceof Uint8Array) {
    return bytesToBase64(body)
  }
  if (body instanceof ArrayBuffer) {
    return bytesToBase64(new Uint8Array(body))
  }
  if (ArrayBuffer.isView(body)) {
    return bytesToBase64(new Uint8Array(body.buffer, body.byteOffset, body.byteLength))
  }
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
    if (!headers["content-type"]) {
      headers["content-type"] = "application/x-www-form-urlencoded;charset=UTF-8"
    }
    return bytesToBase64(textEncoder.encode(body.toString()))
  }
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    // 复用标准 Response 序列化 multipart 表单，完整保留 boundary 后整体加密传输
    const serialized = new Response(body)
    const contentType = serialized.headers.get("content-type")
    if (contentType) {
      headers["content-type"] = contentType
    }
    const bytes = new Uint8Array(await serialized.arrayBuffer())
    return bytesToBase64(bytes)
  }
  if (typeof Blob !== "undefined" && body instanceof Blob) {
    if (body.type && !headers["content-type"]) {
      headers["content-type"] = body.type
    }
    return bytesToBase64(new Uint8Array(await body.arrayBuffer()))
  }
  return bytesToBase64(textEncoder.encode(String(body)))
}

function getSafeStorage(): RelayE2eeStorage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function readPinnedKey(storage: RelayE2eeStorage | null, gatewayId: string): PinnedKeyRecord | null {
  if (!storage || !gatewayId) return null
  try {
    const raw = storage.getItem(`${PIN_STORAGE_PREFIX}${gatewayId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as PinnedKeyRecord
    if (parsed && typeof parsed.publicKey === "string" && parsed.publicKey) {
      return parsed
    }
  } catch {
    return null
  }
  return null
}

function writePinnedKey(
  storage: RelayE2eeStorage | null,
  gatewayId: string,
  publicKey: string,
  safetyNumber: string,
): void {
  if (!storage || !gatewayId) return
  try {
    storage.setItem(
      `${PIN_STORAGE_PREFIX}${gatewayId}`,
      JSON.stringify({
        publicKey,
        safetyNumber,
        pinnedAt: new Date().toISOString(),
      }),
    )
  } catch {
    // 隐私模式或存储受限时退化为当前会话内存信任
  }
}

function clearPinnedKey(storage: RelayE2eeStorage | null, gatewayId: string): void {
  if (!storage || !gatewayId) return
  try {
    storage.removeItem(`${PIN_STORAGE_PREFIX}${gatewayId}`)
  } catch {
    // 忽略存储清理异常
  }
}

function getSafeLocationOrigin(): string {
  try {
    const origin = globalThis.window?.location?.origin || globalThis.location?.origin
    if (origin && origin !== "null") return origin
  } catch {
    // 非浏览器环境忽略 location 读取异常
  }
  return "http://127.0.0.1"
}

function stripBasePath(urlString: string, basePath: string): {
  pathname: string
  pathWithSearch: string
  parsed: URL
} {
  const parsed = new URL(urlString, getSafeLocationOrigin())
  let pathname = parsed.pathname
  if (basePath && pathname.startsWith(basePath)) {
    pathname = pathname.slice(basePath.length) || "/"
  }
  return {
    pathname,
    pathWithSearch: `${pathname}${parsed.search}`,
    parsed,
  }
}

function defaultKeyMismatchPrompt(info: RelayE2eeKeyMismatchInfo): boolean {
  try {
    const confirmFn = globalThis.window?.confirm
    if (typeof confirmFn !== "function") return false
    return confirmFn(
      [
        `检测到 Gateway（${info.gatewayId}）加密身份变更`,
        `原安全码：${info.expectedSafetyNumber}`,
        `当前安全码：${info.receivedSafetyNumber}`,
        "如非重装服务请点取消以保护连接安全；确认信任新安全码请点确定。",
      ].join("\n"),
    )
  } catch {
    return false
  }
}

function throwIfSignalAborted(signal?: AbortSignal | null): void {
  if (!signal?.aborted) return
  if (signal.reason instanceof Error) {
    throw signal.reason
  }
  if (typeof DOMException !== "undefined") {
    throw new DOMException("The operation was aborted.", "AbortError")
  }
  const err = new Error("The operation was aborted.")
  err.name = "AbortError"
  throw err
}

export function createConsoleE2eeTransport(
  options: ConsoleE2eeTransportOptions = {},
): ConsoleE2eeTransport {
  const {
    basePath = "",
    fetchImpl = fetchWithProgress,
    WebSocketImpl,
    storage = getSafeStorage(),
    cryptoImpl = globalThis.crypto,
    onVerifySafetyNumber = async () => true,
    onKeyMismatch = defaultKeyMismatchPrompt,
  } = options

  const gatewayId = extractRelayGatewayId(basePath)
  const enabled = Boolean(gatewayId)
  let activeSession: ActiveE2eeSession | null = null
  let handshakePromise: Promise<ActiveE2eeSession> | null = null
  let memoryPinnedKey: PinnedKeyRecord | null = null

  function invalidateSession(sessionId?: string): void {
    if (!sessionId || activeSession?.sessionId === sessionId) {
      activeSession = null
    }
  }

  function pinPublicKey(targetGatewayId: string, publicKey: string, safetyNumber = ""): void {
    if (!targetGatewayId || !publicKey) return
    writePinnedKey(storage, targetGatewayId, publicKey, safetyNumber)
    if (targetGatewayId === gatewayId) {
      memoryPinnedKey = { publicKey, safetyNumber }
    }
  }

  async function verifyAndPinIdentity(identityPub: string, safetyNumber: string): Promise<void> {
    const pinned = readPinnedKey(storage, gatewayId) || memoryPinnedKey
    if (pinned) {
      if (pinned.publicKey === identityPub) {
        return
      }
      const expectedSafetyNumber =
        pinned.safetyNumber || (await computeSafetyNumber(gatewayId, pinned.publicKey, cryptoImpl))
      const allowReset = await onKeyMismatch({
        gatewayId,
        expectedPublicKey: pinned.publicKey,
        expectedSafetyNumber,
        receivedPublicKey: identityPub,
        receivedSafetyNumber: safetyNumber,
        resetPin: () => {
          clearPinnedKey(storage, gatewayId)
          memoryPinnedKey = null
        },
      })
      if (!allowReset) {
        throw new RelayE2eeError(
          "端到端加密身份密钥已变更，已拦截当前远程连接。",
          "E2EE_KEY_MISMATCH",
        )
      }
      pinPublicKey(gatewayId, identityPub, safetyNumber)
      return
    }
    const trusted = await onVerifySafetyNumber({
      gatewayId,
      publicKey: identityPub,
      safetyNumber,
    })
    if (!trusted) {
      throw new RelayE2eeError("已取消安全码确认，远程加密连接未建立。", "E2EE_TRUST_CANCELLED")
    }
    pinPublicKey(gatewayId, identityPub, safetyNumber)
  }

  async function performHandshake(): Promise<ActiveE2eeSession> {
    if (!cryptoImpl?.subtle) {
      throw new RelayE2eeError(
        "当前浏览器环境不支持 WebCrypto，无法建立端到端加密连接。",
        "E2EE_CRYPTO_UNAVAILABLE",
      )
    }
    const subtle = cryptoImpl.subtle
    const clientEcdh = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])
    const clientEphemeralPub = bytesToBase64Url(
      new Uint8Array(await subtle.exportKey("raw", clientEcdh.publicKey)),
    )
    const clientNonceBytes = new Uint8Array(16)
    cryptoImpl.getRandomValues(clientNonceBytes)
    const clientNonce = bytesToBase64Url(clientNonceBytes)

    const response = await fetchImpl(`${basePath}/e2ee/handshake`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        version: PROTOCOL_VERSION,
        clientEphemeralPub,
        clientNonce,
      }),
    })
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok) {
      const errCode = typeof body.error === "string" ? body.error : ""
      if (response.status === 404 && (!errCode || errCode === "not_found")) {
        throw new RelayE2eeError("当前通道不支持端到端加密握手。", "E2EE_OUTER_NOT_FOUND", 404)
      }
      const message =
        typeof body.message === "string" && body.message
          ? body.message
          : `加密握手失败：HTTP ${response.status}`
      throw new RelayE2eeError(message, errCode || "E2EE_HANDSHAKE_FAILED", response.status)
    }

    const sessionId = body.sessionId
    const responseGatewayId = body.gatewayId
    const identityPub = body.identityPub
    const safetyNumber = typeof body.safetyNumber === "string" ? body.safetyNumber : ""
    const serverEphemeralPub = body.serverEphemeralPub
    const serverNonce = body.serverNonce
    const expiresAt = typeof body.expiresAt === "string" ? body.expiresAt : ""
    const signature = body.signature

    if (
      body.version !== PROTOCOL_VERSION ||
      responseGatewayId !== gatewayId ||
      typeof sessionId !== "string" ||
      typeof identityPub !== "string" ||
      typeof serverEphemeralPub !== "string" ||
      typeof serverNonce !== "string" ||
      typeof signature !== "string"
    ) {
      throw new RelayE2eeError("Gateway 返回了无效的端到端加密握手数据。", "E2EE_HANDSHAKE_INVALID")
    }

    const expectedSafetyNumber = await computeSafetyNumber(gatewayId, identityPub, cryptoImpl)
    if (safetyNumber && safetyNumber !== expectedSafetyNumber) {
      throw new RelayE2eeError("端到端加密安全码校验不一致。", "E2EE_SAFETY_MISMATCH")
    }

    const identityKey = await subtle.importKey(
      "raw",
      base64UrlToBytes(identityPub),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    )
    const transcript = textEncoder.encode(
      [
        PROTOCOL_TAG,
        "handshake",
        gatewayId,
        sessionId,
        clientEphemeralPub,
        clientNonce,
        serverEphemeralPub,
        serverNonce,
      ].join("|"),
    )
    const verified = await subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      identityKey,
      base64UrlToBytes(signature),
      transcript,
    )
    if (!verified) {
      throw new RelayE2eeError("Gateway 身份签名校验失败，连接已拒绝。", "E2EE_SIGNATURE_INVALID")
    }

    await verifyAndPinIdentity(identityPub, expectedSafetyNumber)

    const serverEphemeralKey = await subtle.importKey(
      "raw",
      base64UrlToBytes(serverEphemeralPub),
      { name: "ECDH", namedCurve: "P-256" },
      false,
      [],
    )
    const sharedSecret = new Uint8Array(
      await subtle.deriveBits(
        { name: "ECDH", public: serverEphemeralKey },
        clientEcdh.privateKey,
        256,
      ),
    )
    const serverNonceBytes = base64UrlToBytes(serverNonce)
    const nonceConcat = new Uint8Array(clientNonceBytes.length + serverNonceBytes.length)
    nonceConcat.set(clientNonceBytes, 0)
    nonceConcat.set(serverNonceBytes, clientNonceBytes.length)
    const salt = new Uint8Array(await subtle.digest("SHA-256", nonceConcat))
    const keys = await deriveKeyBlock(
      subtle,
      sharedSecret,
      salt,
      `${PROTOCOL_TAG}|keys|${gatewayId}|${sessionId}`,
    )

    const session: ActiveE2eeSession = {
      sessionId,
      gatewayId,
      identityPub,
      safetyNumber: expectedSafetyNumber,
      expiresAtMs: Date.parse(expiresAt) || Date.now() + 23 * 60 * 60 * 1000,
      keys,
      rpcReqSeq: 0,
      rpcResWindow: new ReplayWindow64(),
    }
    activeSession = session
    return session
  }

  async function acquireSession(): Promise<ActiveE2eeSession> {
    if (activeSession && Date.now() + 30_000 < activeSession.expiresAtMs) {
      return activeSession
    }
    if (!handshakePromise) {
      handshakePromise = performHandshake().finally(() => {
        handshakePromise = null
      })
    }
    return handshakePromise
  }

  async function e2eeFetch(
    input: RequestInfo | URL,
    init: UploadInit = {},
    retried = false,
  ): Promise<Response> {
    if (!enabled) {
      return fetchImpl(input, init)
    }
    const urlString = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
    const { pathname, pathWithSearch } = stripBasePath(urlString, basePath)
    if (isPlaintextAllowedPath(pathname)) {
      return fetchImpl(input, init)
    }

    throwIfSignalAborted(init.signal)
    const session = await acquireSession()
    throwIfSignalAborted(init.signal)

    const method = String(init.method || "GET").toUpperCase()
    const headers = normalizeHeadersToRecord(init.headers)
    const bodyBase64 = await encodeRequestBody(init.body, headers)
    throwIfSignalAborted(init.signal)

    session.rpcReqSeq += 1
    const seq = session.rpcReqSeq
    const aad = buildAad("rpc-req", gatewayId, session.sessionId, seq)
    const innerPlaintext = textEncoder.encode(
      JSON.stringify({
        method,
        path: pathWithSearch,
        headers,
        bodyBase64,
      }),
    )
    const ciphertext = new Uint8Array(
      await cryptoImpl.subtle.encrypt(
        { name: "AES-GCM", iv: buildIv(session.keys.c2gIvSalt, seq), additionalData: aad },
        session.keys.c2gKey,
        innerPlaintext,
      ),
    )

    const outerResponse = await fetchImpl(`${basePath}/e2ee/rpc`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        version: PROTOCOL_VERSION,
        sessionId: session.sessionId,
        seq,
        ciphertextBase64: bytesToBase64(ciphertext),
      }),
      signal: init.signal,
      onUploadProgress: init.onUploadProgress,
    })

    if (outerResponse.status === 401 && !retried) {
      const errBody = (await outerResponse.clone().json().catch(() => ({}))) as Record<
        string,
        unknown
      >
      if (errBody.error === "e2ee_session_expired") {
        invalidateSession(session.sessionId)
        return e2eeFetch(input, init, true)
      }
    }

    if (outerResponse.status === 404) {
      const errBody = (await outerResponse.clone().json().catch(() => ({}))) as Record<
        string,
        unknown
      >
      if (!errBody.error || errBody.error === "not_found") {
        throw new RelayE2eeError("当前通道未挂载端到端加密接口。", "E2EE_OUTER_NOT_FOUND", 404)
      }
    }

    if (!outerResponse.ok) {
      return outerResponse
    }

    const envelope = (await outerResponse.json()) as {
      version?: number
      sessionId?: string
      seq?: number
      ciphertextBase64?: string
    }
    if (
      envelope.version !== PROTOCOL_VERSION ||
      envelope.sessionId !== session.sessionId ||
      typeof envelope.seq !== "number" ||
      !session.rpcResWindow.canAccept(envelope.seq) ||
      typeof envelope.ciphertextBase64 !== "string"
    ) {
      throw new RelayE2eeError("收到无效或重放的加密响应信封。", "E2EE_RESPONSE_INVALID")
    }

    const resAad = buildAad("rpc-res", gatewayId, session.sessionId, envelope.seq)
    const decryptedBytes = new Uint8Array(
      await cryptoImpl.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: buildIv(session.keys.g2cIvSalt, envelope.seq),
          additionalData: resAad,
        },
        session.keys.g2cKey,
        base64ToBytes(envelope.ciphertextBase64),
      ),
    )
    session.rpcResWindow.commit(envelope.seq)

    const innerResponse = JSON.parse(textDecoder.decode(decryptedBytes)) as {
      statusCode?: number
      headers?: Record<string, string>
      bodyBase64?: string
    }
    const status = Number(innerResponse.statusCode) || 200
    const responseHeaders = new Headers(innerResponse.headers || {})
    const responseBody = NO_BODY_STATUSES.has(status)
      ? null
      : base64ToBytes(innerResponse.bodyBase64 || "")
    return new Response(responseBody, { status, headers: responseHeaders })
  }

  function createWebSocket(wsUrl: string): RelayE2eeWebSocketLike {
    const resolvedWsImpl = WebSocketImpl ?? globalThis.WebSocket
    if (!enabled) {
      return new resolvedWsImpl(wsUrl)
    }
    const { pathWithSearch, parsed } = stripBasePath(wsUrl, basePath)
    const protocol = parsed.protocol === "wss:" ? "wss:" : "ws:"
    const wsOrigin = `${protocol}//${parsed.host}`
    return new E2eeRelayWebSocket({
      wsOrigin,
      basePath,
      innerPath: pathWithSearch,
      gatewayId,
      acquireSession,
      invalidateSession,
      WebSocketImpl: resolvedWsImpl,
      cryptoImpl,
    })
  }

  return {
    enabled,
    gatewayId,
    fetch: e2eeFetch,
    createWebSocket,
    ensureSession: async () => {
      await acquireSession()
    },
    invalidateSession,
    pinPublicKey,
    getActiveSafetyNumber: () =>
      activeSession?.safetyNumber || readPinnedKey(storage, gatewayId)?.safetyNumber || "",
  }
}

class E2eeRelayWebSocket extends EventTarget implements RelayE2eeWebSocketLike {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3

  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3
  readyState = 0
  readonly url: string
  onopen: ((ev: Event) => unknown) | null = null
  onmessage: ((ev: MessageEvent) => unknown) | null = null
  onclose: ((ev: CloseEvent) => unknown) | null = null
  onerror: ((ev: Event) => unknown) | null = null

  private readonly wsOrigin: string
  private readonly basePath: string
  private readonly innerPath: string
  private readonly gatewayId: string
  private readonly acquireSession: () => Promise<ActiveE2eeSession>
  private readonly invalidateSession: (sessionId?: string) => void
  private readonly WebSocketImpl: RelayE2eeWebSocketConstructor
  private readonly cryptoImpl: Crypto

  private rawSocket: RelayE2eeWebSocketLike | null = null
  private streamKeys: DerivedKeyBlock | null = null
  private sessionId = ""
  private streamNonce = ""
  private outSeq = 0
  private inSeq = 0
  private closed = false
  private pendingSends: Array<string | BufferSource> = []
  private sendChain: Promise<void> = Promise.resolve()
  private recvChain: Promise<void> = Promise.resolve()
  private remoteCloseInfo: { code: number; reason: string } | null = null

  constructor(params: {
    wsOrigin: string
    basePath: string
    innerPath: string
    gatewayId: string
    acquireSession: () => Promise<ActiveE2eeSession>
    invalidateSession: (sessionId?: string) => void
    WebSocketImpl: RelayE2eeWebSocketConstructor
    cryptoImpl: Crypto
  }) {
    super()
    this.wsOrigin = params.wsOrigin
    this.basePath = params.basePath
    this.innerPath = params.innerPath
    this.gatewayId = params.gatewayId
    this.acquireSession = params.acquireSession
    this.invalidateSession = params.invalidateSession
    this.WebSocketImpl = params.WebSocketImpl
    this.cryptoImpl = params.cryptoImpl
    this.url = `${params.wsOrigin}${params.basePath}${params.innerPath}`
    void this.connect()
  }

  private async connect(): Promise<void> {
    let session: ActiveE2eeSession
    try {
      session = await this.acquireSession()
    } catch (error) {
      this.emitError(error)
      const closeReason =
        error instanceof RelayE2eeError && error.code === "E2EE_OUTER_NOT_FOUND"
          ? "e2ee_outer_not_found"
          : "e2ee_handshake_failed"
      this.finishClose(1008, closeReason)
      return
    }
    if (this.closed) return

    this.sessionId = session.sessionId
    const streamNonceBytes = new Uint8Array(16)
    this.cryptoImpl.getRandomValues(streamNonceBytes)
    this.streamNonce = bytesToBase64Url(streamNonceBytes)

    const ikm = new Uint8Array(64)
    ikm.set(session.keys.c2gRaw, 0)
    ikm.set(session.keys.g2cRaw, 32)
    this.streamKeys = await deriveKeyBlock(
      this.cryptoImpl.subtle,
      ikm,
      streamNonceBytes,
      `${PROTOCOL_TAG}|ws-keys|${this.gatewayId}|${session.sessionId}`,
    )
    if (this.closed) return

    const outerUrl = `${this.wsOrigin}${this.basePath}/e2ee/ws?sessionId=${encodeURIComponent(session.sessionId)}&streamNonce=${encodeURIComponent(this.streamNonce)}`
    const rawSocket = new this.WebSocketImpl(outerUrl)
    this.rawSocket = rawSocket

    const bind = (type: string, handler: (event: Event) => void) => {
      if (typeof rawSocket.addEventListener === "function") {
        rawSocket.addEventListener(type, handler)
      } else if (type === "open") {
        rawSocket.onopen = handler
      } else if (type === "message") {
        rawSocket.onmessage = handler as (ev: MessageEvent) => unknown
      } else if (type === "error") {
        rawSocket.onerror = handler
      } else if (type === "close") {
        rawSocket.onclose = handler as (ev: CloseEvent) => unknown
      }
    }

    bind("open", () => {
      if (this.closed) {
        rawSocket.close(1000, "client_closed")
        return
      }
      this.enqueueEncryptedSend({
        type: "open",
        path: this.innerPath,
        headers: {},
      })
    })

    bind("message", (event) => {
      const msgEvent = event as MessageEvent
      this.recvChain = this.recvChain
        .then(() => this.handleOuterMessage(msgEvent.data))
        .catch((error) => {
          this.emitError(error)
          this.close(1008, "e2ee_ws_decrypt_failed")
        })
    })

    bind("error", (event) => {
      this.emitError(event)
    })

    bind("close", (event) => {
      const closeEv = event as CloseEvent
      if (closeEv.code === 4401) {
        this.invalidateSession(this.sessionId)
      }
      const closeCode = this.remoteCloseInfo?.code ?? closeEv.code ?? 1006
      const closeReason = this.remoteCloseInfo?.reason ?? closeEv.reason ?? ""
      this.finishClose(closeCode, closeReason)
    })
  }

  send(data: string | BufferSource): void {
    if (this.closed || this.readyState === 2 || this.readyState === 3) {
      return
    }
    if (this.readyState !== 1) {
      this.pendingSends.push(data)
      return
    }
    this.sendPayload(data)
  }

  close(code = 1000, reason = ""): void {
    if (this.closed) return
    this.closed = true
    this.readyState = 2
    const raw = this.rawSocket
    if (raw && raw.readyState === 1 && this.streamKeys) {
      this.enqueueEncryptedSend({ type: "close", code, reason })
      void this.sendChain.finally(() => {
        try {
          raw.close(1000, "e2ee_stream_closed")
        } catch {
          // 忽略底层关闭异常
        }
      })
    } else if (raw) {
      try {
        raw.close(1000, "client_closed")
      } catch {
        // 忽略底层关闭异常
      }
    } else {
      this.finishClose(code, reason)
    }
  }

  private sendPayload(data: string | BufferSource): void {
    if (typeof data === "string") {
      this.enqueueEncryptedSend({
        type: "data",
        binary: false,
        dataBase64: bytesToBase64(textEncoder.encode(data)),
      })
      return
    }
    if (data instanceof ArrayBuffer) {
      this.enqueueEncryptedSend({
        type: "data",
        binary: true,
        dataBase64: bytesToBase64(new Uint8Array(data)),
      })
      return
    }
    if (ArrayBuffer.isView(data)) {
      this.enqueueEncryptedSend({
        type: "data",
        binary: true,
        dataBase64: bytesToBase64(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)),
      })
    }
  }

  private enqueueEncryptedSend(payload: Record<string, unknown>): void {
    this.sendChain = this.sendChain
      .then(async () => {
        const raw = this.rawSocket
        if (!raw || raw.readyState !== 1 || !this.streamKeys) return
        this.outSeq += 1
        const seq = this.outSeq
        const aad = buildAad("ws-c2g", this.gatewayId, this.sessionId, seq, this.streamNonce)
        const ciphertext = new Uint8Array(
          await this.cryptoImpl.subtle.encrypt(
            {
              name: "AES-GCM",
              iv: buildIv(this.streamKeys.c2gIvSalt, seq),
              additionalData: aad,
            },
            this.streamKeys.c2gKey,
            textEncoder.encode(JSON.stringify(payload)),
          ),
        )
        raw.send(
          JSON.stringify({
            seq,
            ciphertextBase64: bytesToBase64(ciphertext),
          }),
        )
      })
      .catch((error) => {
        this.emitError(error)
      })
  }

  private async handleOuterMessage(rawData: unknown): Promise<void> {
    if (this.closed || !this.streamKeys) return
    const text =
      typeof rawData === "string"
        ? rawData
        : rawData instanceof ArrayBuffer
          ? textDecoder.decode(new Uint8Array(rawData))
          : typeof Blob !== "undefined" && rawData instanceof Blob
            ? await rawData.text()
            : String(rawData)
    const outer = JSON.parse(text) as { seq?: number; ciphertextBase64?: string }
    if (outer.seq !== this.inSeq + 1 || typeof outer.ciphertextBase64 !== "string") {
      throw new RelayE2eeError("收到无效或重放的加密流帧。", "E2EE_WS_REPLAY_OR_INVALID")
    }
    const aad = buildAad("ws-g2c", this.gatewayId, this.sessionId, outer.seq, this.streamNonce)
    const plaintextBytes = new Uint8Array(
      await this.cryptoImpl.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: buildIv(this.streamKeys.g2cIvSalt, outer.seq),
          additionalData: aad,
        },
        this.streamKeys.g2cKey,
        base64ToBytes(outer.ciphertextBase64),
      ),
    )
    this.inSeq = outer.seq
    const message = JSON.parse(textDecoder.decode(plaintextBytes)) as {
      type?: string
      binary?: boolean
      dataBase64?: string
      code?: number
      reason?: string
    }
    if (message.type === "ready") {
      if (this.readyState === 0) {
        this.readyState = 1
        const openEvent = new Event("open")
        this.dispatchEvent(openEvent)
        this.onopen?.(openEvent)
        const queued = this.pendingSends.splice(0)
        for (const item of queued) {
          this.sendPayload(item)
        }
      }
      return
    }
    if (message.type === "data") {
      const bytes = base64ToBytes(message.dataBase64 || "")
      const data = message.binary ? bytes.buffer : textDecoder.decode(bytes)
      const msgEvent = new MessageEvent("message", { data })
      this.dispatchEvent(msgEvent)
      this.onmessage?.(msgEvent)
      return
    }
    if (message.type === "close") {
      this.remoteCloseInfo = {
        code: Number(message.code) || 1000,
        reason: String(message.reason || ""),
      }
    }
  }

  private emitError(error: unknown): void {
    const errObj = error instanceof Error ? error : undefined
    const event =
      typeof ErrorEvent === "function"
        ? new ErrorEvent("error", {
            error,
            message: errObj?.message || "E2EE WebSocket error",
          })
        : new Event("error")
    this.dispatchEvent(event)
    this.onerror?.(event)
  }

  private finishClose(code: number, reason: string): void {
    if (this.readyState === 3) return
    this.closed = true
    this.readyState = 3
    const closeEvent =
      typeof CloseEvent === "function"
        ? new CloseEvent("close", { code, reason })
        : (Object.assign(new Event("close"), { code, reason }) as CloseEvent)
    this.dispatchEvent(closeEvent)
    this.onclose?.(closeEvent)
  }
}

const transportsByPrefix = new Map<string, ConsoleE2eeTransport>()
const upgradedPrefixes = new Set<string>()
const upgradeListeners = new Set<() => void>()

function readCurrentLocationContext(): {
  basePath: string
  gatewayId: string
  hostname: string
} {
  try {
    const loc = globalThis.window?.location
    const basePath = extractRelayBasePrefix(loc?.pathname || "")
    const gatewayId = extractRelayGatewayId(basePath)
    const hostname = String(loc?.hostname || "").trim().toLowerCase()
    return { basePath, gatewayId, hostname }
  } catch {
    return { basePath: "", gatewayId: "", hostname: "" }
  }
}

export function getOrCreateRelayE2eeTransport(basePath: string): ConsoleE2eeTransport {
  let transport = transportsByPrefix.get(basePath)
  if (!transport) {
    transport = createConsoleE2eeTransport({ basePath })
    transportsByPrefix.set(basePath, transport)
  }
  return transport
}

export function resetRelayE2eeStateForTest(): void {
  transportsByPrefix.clear()
  upgradedPrefixes.clear()
  upgradeListeners.clear()
}

export function isRelayE2eeActiveForCurrentLocation(): boolean {
  const { basePath, gatewayId, hostname } = readCurrentLocationContext()
  if (!gatewayId) return false
  if (shouldDefaultE2eeForHost(hostname)) return true
  return upgradedPrefixes.has(basePath)
}

/**
 * 原生浏览器 EventSource 无法经过 `/e2ee/rpc` 封装，当 Relay E2EE 已启用或已升级时必须跳过，
 * 避免对 Relay 明文流式端点触发 `426 relay_e2ee_required` 自动重连死循环。
 */
export function shouldSkipPlaintextEventSource(): boolean {
  return isRelayE2eeActiveForCurrentLocation()
}

export function subscribeRelayE2eeUpgrade(listener: () => void): () => void {
  upgradeListeners.add(listener)
  return () => {
    upgradeListeners.delete(listener)
  }
}

export function markRelayE2eeUpgraded(basePath?: string): void {
  const target = basePath ?? readCurrentLocationContext().basePath
  if (extractRelayGatewayId(target)) {
    const added = !upgradedPrefixes.has(target)
    upgradedPrefixes.add(target)
    if (added) {
      for (const listener of upgradeListeners) {
        try {
          listener()
        } catch {
          // 隔离单个订阅者异常
        }
      }
    }
  }
}

export function clearRelayE2eeUpgraded(basePath?: string): void {
  const target = basePath ?? readCurrentLocationContext().basePath
  if (target) {
    upgradedPrefixes.delete(target)
    transportsByPrefix.get(target)?.invalidateSession()
  }
}

async function isRelayE2eeRequired426(response: Response): Promise<boolean> {
  if (response.status !== 426) return false
  try {
    const body = (await response.clone().json()) as { error?: unknown }
    return !body?.error || body.error === "relay_e2ee_required"
  } catch {
    return true
  }
}

/**
 * 统一 Relay E2EE 感知的 fetch 封装：
 * - 非 `/gw-<id>` 前缀直接透传 `globalThis.fetch`；
 * - `relay.rcodex.org` 下默认直走 E2EE；
 * - `127.0.0.1`/`localhost` 等默认先发明文请求，遇 `426 relay_e2ee_required` 自动握手升级 E2EE 重试，
 *   若后续 P2P 恢复导致 `/e2ee/*` 外层返回 `404 not_found` 则自动回退明文直连。
 */
export async function relayFetch(url: string, init: UploadInit = {}): Promise<Response> {
  const { basePath, gatewayId, hostname } = readCurrentLocationContext()
  if (!gatewayId) {
    return fetchWithProgress(url, init)
  }
  const { pathname } = stripBasePath(url, basePath)
  if (isPlaintextAllowedPath(pathname)) {
    return fetchWithProgress(url, init)
  }

  const transport = getOrCreateRelayE2eeTransport(basePath)
  const defaultDirectE2ee = shouldDefaultE2eeForHost(hostname)
  if (defaultDirectE2ee || upgradedPrefixes.has(basePath)) {
    try {
      return await transport.fetch(url, init)
    } catch (error) {
      if (
        !defaultDirectE2ee &&
        error instanceof RelayE2eeError &&
        error.code === "E2EE_OUTER_NOT_FOUND"
      ) {
        clearRelayE2eeUpgraded(basePath)
        return fetchWithProgress(url, init)
      }
      throw error
    }
  }

  const plainResponse = await fetchWithProgress(url, init)
  if (await isRelayE2eeRequired426(plainResponse)) {
    void plainResponse.body?.cancel?.().catch(() => {})
    markRelayE2eeUpgraded(basePath)
    return transport.fetch(url, init)
  }
  return plainResponse
}

/** 根据当前网关前缀与 E2EE 状态创建明文或端到端加密 WebSocket。 */
export function createRelayAwareWebSocket(wsUrl: string): RelayE2eeWebSocketLike {
  const { basePath, gatewayId } = readCurrentLocationContext()
  if (!gatewayId || !isRelayE2eeActiveForCurrentLocation()) {
    return new globalThis.WebSocket(wsUrl)
  }
  const transport = getOrCreateRelayE2eeTransport(basePath)
  return transport.createWebSocket(wsUrl)
}
