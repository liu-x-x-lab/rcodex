import assert from "node:assert/strict"
import test, { type TestContext } from "node:test"
import { requestFormData, requestJson } from "../src/lib/gateway-api.ts"
import {
  ReplayWindow64,
  clearRelayE2eeUpgraded,
  computeSafetyNumber,
  createConsoleE2eeTransport,
  extractRelayGatewayId,
  markRelayE2eeUpgraded,
  resetRelayE2eeStateForTest,
  shouldDefaultE2eeForHost,
  shouldSkipPlaintextEventSource,
  subscribeRelayE2eeUpgrade,
  type RelayE2eeStorage,
  type RelayE2eeWebSocketConstructor,
} from "../src/lib/relay-e2ee.ts"

const GATEWAY_ID = "gw-1234567890abcdef"
const PREFIX = `/${GATEWAY_ID}`
const PROTOCOL_TAG = "rcodex-e2ee-v1"
const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

function b64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64")
}

function unb64(str: string): Uint8Array<ArrayBuffer> {
  const buf = Buffer.from(str, "base64")
  const out = new ArrayBuffer(buf.length)
  new Uint8Array(out).set(buf)
  return new Uint8Array(out)
}

function b64u(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url")
}

function unb64u(str: string): Uint8Array<ArrayBuffer> {
  const buf = Buffer.from(str, "base64url")
  const out = new ArrayBuffer(buf.length)
  new Uint8Array(out).set(buf)
  return new Uint8Array(out)
}

function makeIv(salt: Uint8Array, seq: number): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(12)
  const iv = new Uint8Array(buf)
  iv.set(salt, 0)
  new DataView(buf).setBigUint64(4, BigInt(seq), false)
  return iv
}

function makeMemoryStorage(): RelayE2eeStorage {
  const map = new Map<string, string>()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v)
    },
    removeItem: (k) => {
      map.delete(k)
    },
  }
}

interface MockGatewaySession {
  sessionId: string
  c2gKey: CryptoKey
  g2cKey: CryptoKey
  c2gRaw: Uint8Array
  g2cRaw: Uint8Array
  c2gIvSalt: Uint8Array
  g2cIvSalt: Uint8Array
  resSeq: number
}

async function createMockE2eeGateway() {
  const subtle = globalThis.crypto.subtle
  const identityKeyPair = await subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )
  const identityPub = b64u(new Uint8Array(await subtle.exportKey("raw", identityKeyPair.publicKey)))
  const sessions = new Map<string, MockGatewaySession>()
  let rpcCount = 0
  let handshakeCount = 0

  async function handleHandshake(bodyText: string): Promise<Response> {
    handshakeCount += 1
    const body = JSON.parse(bodyText) as {
      version: number
      clientEphemeralPub: string
      clientNonce: string
    }
    const serverEcdh = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])
    const serverEphemeralPub = b64u(
      new Uint8Array(await subtle.exportKey("raw", serverEcdh.publicKey)),
    )
    const serverNonceBytes = new Uint8Array(16)
    globalThis.crypto.getRandomValues(serverNonceBytes)
    const serverNonce = b64u(serverNonceBytes)
    const sessionId = `sess-${handshakeCount}`

    const transcript = textEncoder.encode(
      [
        PROTOCOL_TAG,
        "handshake",
        GATEWAY_ID,
        sessionId,
        body.clientEphemeralPub,
        body.clientNonce,
        serverEphemeralPub,
        serverNonce,
      ].join("|"),
    )
    const sig = new Uint8Array(
      await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, identityKeyPair.privateKey, transcript),
    )

    const clientPubKey = await subtle.importKey(
      "raw",
      unb64u(body.clientEphemeralPub),
      { name: "ECDH", namedCurve: "P-256" },
      false,
      [],
    )
    const sharedSecret = new Uint8Array(
      await subtle.deriveBits({ name: "ECDH", public: clientPubKey }, serverEcdh.privateKey, 256),
    )
    const cNonceBytes = unb64u(body.clientNonce)
    const concat = new Uint8Array(cNonceBytes.length + serverNonceBytes.length)
    concat.set(cNonceBytes, 0)
    concat.set(serverNonceBytes, cNonceBytes.length)
    const salt = new Uint8Array(await subtle.digest("SHA-256", concat))
    const hkdfKey = await subtle.importKey("raw", sharedSecret, "HKDF", false, ["deriveBits"])
    const bits = new Uint8Array(
      await subtle.deriveBits(
        {
          name: "HKDF",
          hash: "SHA-256",
          salt,
          info: textEncoder.encode(`${PROTOCOL_TAG}|keys|${GATEWAY_ID}|${sessionId}`),
        },
        hkdfKey,
        72 * 8,
      ),
    )
    const c2gRaw = bits.slice(0, 32)
    const g2cRaw = bits.slice(32, 64)
    const [c2gKey, g2cKey] = await Promise.all([
      subtle.importKey("raw", c2gRaw, "AES-GCM", false, ["decrypt"]),
      subtle.importKey("raw", g2cRaw, "AES-GCM", false, ["encrypt"]),
    ])
    sessions.set(sessionId, {
      sessionId,
      c2gKey,
      g2cKey,
      c2gRaw,
      g2cRaw,
      c2gIvSalt: bits.slice(64, 68),
      g2cIvSalt: bits.slice(68, 72),
      resSeq: 0,
    })

    const safetyNumber = await computeSafetyNumber(GATEWAY_ID, identityPub)
    return Response.json({
      version: 1,
      sessionId,
      gatewayId: GATEWAY_ID,
      identityPub,
      safetyNumber,
      serverEphemeralPub,
      serverNonce,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      signature: b64u(sig),
    })
  }

  async function handleRpc(
    bodyText: string,
    onInner: (req: {
      method: string
      path: string
      headers: Record<string, string>
      bodyBytes: Uint8Array
    }) => { statusCode?: number; json?: unknown },
  ): Promise<Response> {
    rpcCount += 1
    const outer = JSON.parse(bodyText) as {
      sessionId: string
      seq: number
      ciphertextBase64: string
    }
    const sess = sessions.get(outer.sessionId)
    if (!sess) {
      return Response.json({ error: "e2ee_session_expired" }, { status: 401 })
    }
    const reqAad = new Uint8Array(
      textEncoder.encode(`${PROTOCOL_TAG}|rpc-req|${GATEWAY_ID}|${sess.sessionId}|${outer.seq}`),
    )
    const plainBytes = new Uint8Array(
      await subtle.decrypt(
        { name: "AES-GCM", iv: makeIv(sess.c2gIvSalt, outer.seq), additionalData: reqAad },
        sess.c2gKey,
        unb64(outer.ciphertextBase64),
      ),
    )
    const innerReq = JSON.parse(textDecoder.decode(plainBytes)) as {
      method: string
      path: string
      headers: Record<string, string>
      bodyBase64: string
    }
    const innerResult = onInner({
      method: innerReq.method,
      path: innerReq.path,
      headers: innerReq.headers,
      bodyBytes: unb64(innerReq.bodyBase64 || ""),
    })

    sess.resSeq += 1
    const resSeq = sess.resSeq
    const resAad = new Uint8Array(
      textEncoder.encode(`${PROTOCOL_TAG}|rpc-res|${GATEWAY_ID}|${sess.sessionId}|${resSeq}`),
    )
    const innerPayload = textEncoder.encode(
      JSON.stringify({
        statusCode: innerResult.statusCode ?? 200,
        headers: { "content-type": "application/json" },
        bodyBase64: b64(textEncoder.encode(JSON.stringify(innerResult.json ?? { ok: true }))),
      }),
    )
    const resCipher = new Uint8Array(
      await subtle.encrypt(
        { name: "AES-GCM", iv: makeIv(sess.g2cIvSalt, resSeq), additionalData: resAad },
        sess.g2cKey,
        innerPayload,
      ),
    )
    return Response.json({
      version: 1,
      sessionId: sess.sessionId,
      seq: resSeq,
      ciphertextBase64: b64(resCipher),
    })
  }

  return {
    identityPub,
    sessions,
    getCounts: () => ({ handshakeCount, rpcCount }),
    handleHandshake,
    handleRpc,
  }
}

function setupMockLocation(t: TestContext, hostname: string, pathname: string) {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window")
  resetRelayE2eeStateForTest()
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: {
        origin: hostname === "relay.rcodex.org" ? "https://relay.rcodex.org" : `http://${hostname}:48787`,
        host: hostname === "relay.rcodex.org" ? "relay.rcodex.org" : `${hostname}:48787`,
        hostname,
        pathname,
        protocol: hostname === "relay.rcodex.org" ? "https:" : "http:",
      },
      localStorage: makeMemoryStorage(),
    },
  })
  t.after(() => {
    resetRelayE2eeStateForTest()
    if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow)
    else Reflect.deleteProperty(globalThis, "window")
  })
}

test("Relay prefix / hostname detection and ReplayWindow64 work as specified", () => {
  assert.equal(extractRelayGatewayId("/gw-1234567890abcdef/console"), GATEWAY_ID)
  assert.equal(extractRelayGatewayId("/console"), "")
  assert.equal(shouldDefaultE2eeForHost("relay.rcodex.org"), true)
  assert.equal(shouldDefaultE2eeForHost("127.0.0.1"), false)

  const win = new ReplayWindow64()
  assert.equal(win.canAccept(0), false)
  assert.equal(win.commit(2), true)
  assert.equal(win.commit(1), true)
  assert.equal(win.canAccept(1), false)
  assert.equal(win.commit(70), true)
  assert.equal(win.canAccept(5), false)
})

test("Console E2EE transport handles handshake, JSON/FormData RPC, 401 re-handshake and key mismatch", async (t) => {
  const gw = await createMockE2eeGateway()
  const storage = makeMemoryStorage()
  let lastInnerPath = ""
  let lastFormText = ""
  let forceExpiredOnce = false

  let sent = 0
  const transport = createConsoleE2eeTransport({
    basePath: PREFIX,
    storage,
    fetchImpl: async (input, init) => {
      const url = typeof input === "string" ? input : String(input)
      if (url === `${PREFIX}/e2ee/handshake`) {
        return gw.handleHandshake(String(init?.body || "{}"))
      }
      if (url === `${PREFIX}/e2ee/rpc`) {
        init?.onUploadProgress?.(0.5)
        if (forceExpiredOnce) {
          forceExpiredOnce = false
          gw.sessions.clear()
        }
        return gw.handleRpc(String(init?.body || "{}"), (req) => {
          lastInnerPath = req.path
          lastFormText = textDecoder.decode(req.bodyBytes)
          return { statusCode: 200, json: { path: req.path, ok: true } }
        })
      }
      throw new Error(`Unexpected plaintext fetch: ${url}`)
    },
  })

  const res = await transport.fetch(`${PREFIX}/console-api/overview`, { method: "GET" })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { path: "/console-api/overview", ok: true })
  assert.equal(lastInnerPath, "/console-api/overview")
  assert.equal(transport.getActiveSafetyNumber().length > 0, true)

  // FormData preserves multipart boundary inside encrypted body
  const form = new FormData()
  form.set("field", "value-123")
  const formRes = await transport.fetch(`${PREFIX}/sessions/upload`, { method: "POST", body: form })
  assert.equal(formRes.status, 200)
  assert.match(lastFormText, /value-123/)
  const direct = new FormData()
  direct.append("file", new Blob(["payload"]), "test.txt")
  await transport.fetch(`${PREFIX}/filesystem/workspace/upload?path=docs`, {
    method: "POST", body: direct, onUploadProgress: progress => { sent = progress },
  })
  assert.equal(sent, 0.5)
  assert.match(lastFormText, /name="file"; filename="test.txt"/)
  assert.equal(lastInnerPath, "/filesystem/workspace/upload?path=docs")

  // Expired E2EE session (401 e2ee_session_expired) triggers one silent re-handshake retry
  forceExpiredOnce = true
  const afterExpire = await transport.fetch(`${PREFIX}/sessions`, { method: "GET" })
  assert.equal(afterExpire.status, 200)
  assert.equal(gw.getCounts().handshakeCount, 2)

  // Key mismatch must block connection when onKeyMismatch returns false
  const gw2 = await createMockE2eeGateway()
  const mismatchTransport = createConsoleE2eeTransport({
    basePath: PREFIX,
    storage,
    onKeyMismatch: () => false,
    fetchImpl: async (input, init) => {
      const url = typeof input === "string" ? input : String(input)
      if (url === `${PREFIX}/e2ee/handshake`) {
        return gw2.handleHandshake(String(init?.body || "{}"))
      }
      throw new Error("Should not send RPC before mismatch resolved")
    },
  })
  await assert.rejects(mismatchTransport.fetch(`${PREFIX}/sessions`), { code: "E2EE_KEY_MISMATCH" })
  void t
})

test("relayFetch uses E2EE directly on relay.rcodex.org and lazy-upgrades on 426 for 127.0.0.1 with P2P 404 fallback", async (t) => {
  const gw = await createMockE2eeGateway()

  // 1) relay.rcodex.org -> goes straight to /e2ee/handshake + /e2ee/rpc
  setupMockLocation(t, "relay.rcodex.org", `${PREFIX}/console/`)
  const seenUrls: string[] = []
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    seenUrls.push(url)
    if (url === `${PREFIX}/e2ee/handshake`) return gw.handleHandshake(String(init?.body || "{}"))
    if (url === `${PREFIX}/e2ee/rpc`) {
      return gw.handleRpc(String(init?.body || "{}"), (req) => ({ json: { ok: true, path: req.path } }))
    }
    throw new Error(`relay.rcodex.org should never leak plaintext URL: ${url}`)
  })
  const relayRes = await requestJson<{ ok: boolean; path: string }>("/console-api/overview")
  assert.deepEqual(relayRes, { ok: true, path: "/console-api/overview" })
  assert.deepEqual(seenUrls, [`${PREFIX}/e2ee/handshake`, `${PREFIX}/e2ee/rpc`])

  // 2) 127.0.0.1 -> plaintext first -> 426 relay_e2ee_required upgrades -> P2P recovery 404 falls back to plaintext
  setupMockLocation(t, "127.0.0.1", `${PREFIX}/console/`)
  let mode: "p2p" | "relay_426" | "p2p_recovered" = "relay_426"
  const desktopUrls: string[] = []
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    desktopUrls.push(url)
    if (url === `${PREFIX}/e2ee/handshake`) {
      if (mode === "p2p_recovered") return Response.json({ error: "not_found" }, { status: 404 })
      return gw.handleHandshake(String(init?.body || "{}"))
    }
    if (url === `${PREFIX}/e2ee/rpc`) {
      if (mode === "p2p_recovered") return Response.json({ error: "not_found" }, { status: 404 })
      return gw.handleRpc(String(init?.body || "{}"), (req) => ({ json: { ok: true, via: "e2ee", path: req.path } }))
    }
    if (mode === "relay_426") {
      return Response.json(
        { error: "relay_e2ee_required", message: "当前 Relay 已启用端到端加密，请升级客户端后重试。" },
        { status: 426 },
      )
    }
    return Response.json({ ok: true, via: "p2p" })
  })

  // First call hits 426 -> upgrades -> succeeds via E2EE
  const firstForm = new FormData()
  firstForm.set("k", "v")
  const upgraded = await requestFormData<{ ok: boolean; via: string }>("/sessions/upload", firstForm)
  assert.equal(upgraded.via, "e2ee")

  // Next call skips plaintext probe and goes directly via E2EE
  const second = await requestJson<{ ok: boolean; via: string }>("/sessions")
  assert.equal(second.via, "e2ee")

  // P2P recovers -> outer /e2ee/rpc gets 404 not_found -> clears E2EE and falls back to plaintext P2P
  mode = "p2p_recovered"
  const recovered = await requestJson<{ ok: boolean; via: string }>("/sessions")
  assert.deepEqual(recovered, { ok: true, via: "p2p" })
  assert.equal(desktopUrls[0], `${PREFIX}/sessions/upload`)
})

test("E2eeRelayWebSocket negotiates encrypted /e2ee/ws stream and emits decrypted events", async () => {
  const gw = await createMockE2eeGateway()
  const subtle = globalThis.crypto.subtle
  let openedUrl = ""
  let sentToClientCount = 0

  class MockRawWebSocket extends EventTarget {
    readyState = 0
    url: string
    onopen: ((ev: Event) => unknown) | null = null
    onmessage: ((ev: MessageEvent) => unknown) | null = null
    onclose: ((ev: CloseEvent) => unknown) | null = null
    onerror: ((ev: Event) => unknown) | null = null
    private streamKeys: {
      c2gKey: CryptoKey
      g2cKey: CryptoKey
      c2gIvSalt: Uint8Array
      g2cIvSalt: Uint8Array
    } | null = null
    private streamNonce = ""
    private sessionId = ""
    private outSeq = 0

    constructor(url: string) {
      super()
      this.url = url
      openedUrl = url
      const parsed = new URL(url)
      this.sessionId = parsed.searchParams.get("sessionId") || ""
      this.streamNonce = parsed.searchParams.get("streamNonce") || ""
      queueMicrotask(() => {
        void this.initOpen()
      })
    }

    private async initOpen() {
      const sess = gw.sessions.get(this.sessionId)!
      const ikm = new Uint8Array(64)
      ikm.set(sess.c2gRaw, 0)
      ikm.set(sess.g2cRaw, 32)
      const hkdf = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"])
      const bits = new Uint8Array(
        await subtle.deriveBits(
          {
            name: "HKDF",
            hash: "SHA-256",
            salt: unb64u(this.streamNonce),
            info: textEncoder.encode(`${PROTOCOL_TAG}|ws-keys|${GATEWAY_ID}|${this.sessionId}`),
          },
          hkdf,
          72 * 8,
        ),
      )
      const [c2gKey, g2cKey] = await Promise.all([
        subtle.importKey("raw", bits.slice(0, 32), "AES-GCM", false, ["decrypt"]),
        subtle.importKey("raw", bits.slice(32, 64), "AES-GCM", false, ["encrypt"]),
      ])
      this.streamKeys = {
        c2gKey,
        g2cKey,
        c2gIvSalt: bits.slice(64, 68),
        g2cIvSalt: bits.slice(68, 72),
      }
      this.readyState = 1
      this.dispatchEvent(new Event("open"))
    }

    send(raw: string) {
      void this.handleClientFrame(raw)
    }

    private async handleClientFrame(raw: string) {
      const frame = JSON.parse(raw) as { seq: number; ciphertextBase64: string }
      const keys = this.streamKeys!
      const aad = new Uint8Array(
        textEncoder.encode(
          `${PROTOCOL_TAG}|ws-c2g|${GATEWAY_ID}|${this.sessionId}|${this.streamNonce}|${frame.seq}`,
        ),
      )
      const plain = new Uint8Array(
        await subtle.decrypt(
          { name: "AES-GCM", iv: makeIv(keys.c2gIvSalt, frame.seq), additionalData: aad },
          keys.c2gKey,
          unb64(frame.ciphertextBase64),
        ),
      )
      const msg = JSON.parse(textDecoder.decode(plain)) as { type: string; dataBase64?: string }
      if (msg.type === "open") {
        await this.sendServerInner({ type: "ready" })
      } else if (msg.type === "data") {
        await this.sendServerInner({ type: "data", binary: false, dataBase64: msg.dataBase64 })
      }
    }

    private async sendServerInner(payload: Record<string, unknown>) {
      const keys = this.streamKeys!
      this.outSeq += 1
      const seq = this.outSeq
      sentToClientCount += 1
      const aad = new Uint8Array(
        textEncoder.encode(
          `${PROTOCOL_TAG}|ws-g2c|${GATEWAY_ID}|${this.sessionId}|${this.streamNonce}|${seq}`,
        ),
      )
      const cipher = new Uint8Array(
        await subtle.encrypt(
          { name: "AES-GCM", iv: makeIv(keys.g2cIvSalt, seq), additionalData: aad },
          keys.g2cKey,
          textEncoder.encode(JSON.stringify(payload)),
        ),
      )
      this.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({ seq, ciphertextBase64: b64(cipher) }),
        }),
      )
    }

    close(code = 1000, reason = "") {
      this.readyState = 3
      this.dispatchEvent(new CloseEvent("close", { code, reason }))
    }
  }

  const transport = createConsoleE2eeTransport({
    basePath: PREFIX,
    storage: makeMemoryStorage(),
    WebSocketImpl: MockRawWebSocket as unknown as RelayE2eeWebSocketConstructor,
    fetchImpl: async (input, init) => {
      if (String(input) === `${PREFIX}/e2ee/handshake`) {
        return gw.handleHandshake(String(init?.body || "{}"))
      }
      throw new Error(`Unexpected fetch: ${String(input)}`)
    },
  })

  const ws = transport.createWebSocket(`wss://relay.rcodex.org${PREFIX}/console-ws?view=console`)
  const received = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("WebSocket echo timeout")), 3000)
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "ping" }))
    }
    ws.onmessage = (ev) => {
      clearTimeout(timer)
      resolve(String(ev.data))
    }
    ws.onerror = () => {
      clearTimeout(timer)
      reject(new Error("Unexpected WS error"))
    }
  })

  assert.match(openedUrl, new RegExp(`^wss://relay\\.rcodex\\.org/${GATEWAY_ID}/e2ee/ws\\?`))
  assert.deepEqual(JSON.parse(received), { type: "ping" })
  assert.equal(sentToClientCount, 2)
  ws.close(1000, "done")
})

test("shouldSkipPlaintextEventSource matches E2EE activation lifecycle and notifies listeners on upgrade", (t) => {
  // 1) 无 /gw-<id> 前缀：保留原生 SSE
  setupMockLocation(t, "127.0.0.1", "/console/")
  assert.equal(shouldSkipPlaintextEventSource(), false)

  // 2) relay.rcodex.org + /gw-<id>：默认直接跳过明文 EventSource
  setupMockLocation(t, "relay.rcodex.org", `${PREFIX}/console/`)
  assert.equal(shouldSkipPlaintextEventSource(), true)

  // 3) 127.0.0.1 + /gw-<id>：初始允许原生 SSE，升级 E2EE 后立即通知订阅者并跳过，P2P 回退后恢复
  setupMockLocation(t, "127.0.0.1", `${PREFIX}/console/`)
  assert.equal(shouldSkipPlaintextEventSource(), false)
  let upgradeNotified = 0
  const unsubscribe = subscribeRelayE2eeUpgrade(() => {
    upgradeNotified += 1
  })
  markRelayE2eeUpgraded(PREFIX)
  assert.equal(shouldSkipPlaintextEventSource(), true)
  assert.equal(upgradeNotified, 1)
  clearRelayE2eeUpgraded(PREFIX)
  assert.equal(shouldSkipPlaintextEventSource(), false)
  unsubscribe()
})
