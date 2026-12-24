import assert from "node:assert/strict";
import { randomBytes, webcrypto } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import WebSocket, { WebSocketServer } from "ws";
import { GatewayRelayClient } from "./relay-client.js";
import {
  buildEnvelopeAad,
  buildHandshakeTranscript,
  computeE2eeSafetyNumber,
  generateE2eeIdentityKeyPair,
  isPlaintextAllowedOverRelay,
  RELAY_E2EE_PROTOCOL_TAG,
  RELAY_E2EE_PROTOCOL_VERSION,
  RelayE2eeError,
  RelayE2eeSessionManager,
  ReplayWindow64,
  verifyHandshakeTranscript,
} from "./relay-e2ee.js";
import { GATEWAY_RELAY_PROTOCOL_VERSION } from "./relay-protocol.js";

const subtle = webcrypto.subtle;

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function fromBase64Url(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

function buildIv(ivSalt: Uint8Array, seq: number): Uint8Array {
  const iv = new Uint8Array(12);
  iv.set(ivSalt, 0);
  const view = new DataView(iv.buffer);
  view.setBigUint64(4, BigInt(seq), false);
  return iv;
}

async function webCryptoDeriveKeyBlock(input: {
  ikm: Uint8Array;
  salt: Uint8Array;
  info: string;
}): Promise<{
  c2gKey: webcrypto.CryptoKey;
  g2cKey: webcrypto.CryptoKey;
  c2gRaw: Uint8Array;
  g2cRaw: Uint8Array;
  c2gIvSalt: Uint8Array;
  g2cIvSalt: Uint8Array;
}> {
  const hkdfKey = await subtle.importKey("raw", input.ikm, "HKDF", false, ["deriveBits"]);
  const bits = new Uint8Array(await subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: input.salt,
      info: new TextEncoder().encode(input.info),
    },
    hkdfKey,
    72 * 8,
  ));
  const c2gRaw = bits.slice(0, 32);
  const g2cRaw = bits.slice(32, 64);
  const c2gKey = await subtle.importKey("raw", c2gRaw, "AES-GCM", false, ["encrypt", "decrypt"]);
  const g2cKey = await subtle.importKey("raw", g2cRaw, "AES-GCM", false, ["encrypt", "decrypt"]);
  return {
    c2gKey,
    g2cKey,
    c2gRaw,
    g2cRaw,
    c2gIvSalt: bits.slice(64, 68),
    g2cIvSalt: bits.slice(68, 72),
  };
}

async function performWebCryptoHandshake(
  gatewayId: string,
  sendHandshake: (payload: unknown) => Promise<Record<string, unknown>>,
) {
  const clientEcdh = await subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const clientEphemeralRaw = new Uint8Array(await subtle.exportKey("raw", clientEcdh.publicKey));
  const clientEphemeralPub = toBase64Url(clientEphemeralRaw);
  const clientNonceBytes = new Uint8Array(randomBytes(16));
  const clientNonce = toBase64Url(clientNonceBytes);

  const response = await sendHandshake({
    version: RELAY_E2EE_PROTOCOL_VERSION,
    clientEphemeralPub,
    clientNonce,
  });

  const sessionId = String(response.sessionId);
  const serverEphemeralPub = String(response.serverEphemeralPub);
  const serverNonce = String(response.serverNonce);
  const identityPub = String(response.identityPub);
  const signature = String(response.signature);

  assert.equal(response.gatewayId, gatewayId);
  assert.equal(response.safetyNumber, computeE2eeSafetyNumber(gatewayId, identityPub));

  // 使用 WebCrypto 验证 Gateway ECDSA P-256 IEEE P1363 签名
  const identityKey = await subtle.importKey(
    "raw",
    fromBase64Url(identityPub),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const transcript = buildHandshakeTranscript({
    gatewayId,
    sessionId,
    clientEphemeralPub,
    clientNonce,
    serverEphemeralPub,
    serverNonce,
  });
  const verified = await subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    identityKey,
    fromBase64Url(signature),
    transcript,
  );
  assert.equal(verified, true);
  assert.equal(verifyHandshakeTranscript(transcript, signature, identityPub), true);

  const serverEphemeralKey = await subtle.importKey(
    "raw",
    fromBase64Url(serverEphemeralPub),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sharedSecret = new Uint8Array(await subtle.deriveBits(
    { name: "ECDH", public: serverEphemeralKey },
    clientEcdh.privateKey,
    256,
  ));
  const nonceConcat = new Uint8Array(32);
  nonceConcat.set(clientNonceBytes, 0);
  nonceConcat.set(fromBase64Url(serverNonce), 16);
  const salt = new Uint8Array(await subtle.digest("SHA-256", nonceConcat));
  const keys = await webCryptoDeriveKeyBlock({
    ikm: sharedSecret,
    salt,
    info: `${RELAY_E2EE_PROTOCOL_TAG}|keys|${gatewayId}|${sessionId}`,
  });

  return { sessionId, identityPub, safetyNumber: String(response.safetyNumber), keys };
}

test("ReplayWindow64 支持乱序并发窗口并拒绝重放和过旧序号", () => {
  const window = new ReplayWindow64();
  assert.equal(window.canAccept(0), false);
  assert.equal(window.canAccept(-1), false);
  assert.equal(window.commit(5), true);
  assert.equal(window.commit(3), true);
  assert.equal(window.commit(4), true);
  assert.equal(window.commit(3), false);
  assert.equal(window.commit(5), false);
  assert.equal(window.commit(1), true);
  assert.equal(window.commit(70), true);
  // 70 - 6 = 64，已滑出 64 位窗口
  assert.equal(window.commit(6), false);
  assert.equal(window.commit(7), true);
});

test("isPlaintextAllowedOverRelay 严格放行静态壳与协议入口并拒绝业务路由", () => {
  assert.equal(isPlaintextAllowedOverRelay("/healthz"), true);
  assert.equal(isPlaintextAllowedOverRelay("/e2ee/handshake"), true);
  assert.equal(isPlaintextAllowedOverRelay("/e2ee/rpc"), true);
  assert.equal(isPlaintextAllowedOverRelay("/"), true);
  assert.equal(isPlaintextAllowedOverRelay("/console"), true);
  assert.equal(isPlaintextAllowedOverRelay("/console/console.js"), true);
  assert.equal(isPlaintextAllowedOverRelay("/console-v2"), true);
  assert.equal(isPlaintextAllowedOverRelay("/console-v2/assets/index.js"), true);
  assert.equal(isPlaintextAllowedOverRelay("/console-v1"), true);
  assert.equal(isPlaintextAllowedOverRelay("/console-v1/console/console.css"), true);
  assert.equal(isPlaintextAllowedOverRelay("/console-api/overview"), false);
  assert.equal(isPlaintextAllowedOverRelay("/sessions"), false);
  assert.equal(isPlaintextAllowedOverRelay("/api/auth"), false);
  assert.equal(isPlaintextAllowedOverRelay("/ws"), false);
});

test("Node.js Gateway 与 WebCrypto 客户端可完成握手、乱序并发加解密与篡改拦截", async () => {
  const gatewayId = "gw-1122334455667788";
  const identity = generateE2eeIdentityKeyPair();
  const manager = new RelayE2eeSessionManager({ gatewayId, identity });

  const client = await performWebCryptoHandshake(gatewayId, async (payload) => (
    manager.handleHandshake(payload) as unknown as Record<string, unknown>
  ));

  // 模拟客户端并发发出 seq=2 再发 seq=1（乱序抵达）
  const encryptRpc = async (seq: number, text: string) => {
    const aad = buildEnvelopeAad({
      kind: "rpc-req",
      gatewayId,
      sessionId: client.sessionId,
      seq,
    });
    const cipher = new Uint8Array(await subtle.encrypt(
      { name: "AES-GCM", iv: buildIv(client.keys.c2gIvSalt, seq), additionalData: aad },
      client.keys.c2gKey,
      new TextEncoder().encode(text),
    ));
    return {
      version: 1,
      sessionId: client.sessionId,
      seq,
      ciphertextBase64: Buffer.from(cipher).toString("base64"),
    };
  };

  const env2 = await encryptRpc(2, JSON.stringify({ seq: 2, secret: "hello-2" }));
  const env1 = await encryptRpc(1, JSON.stringify({ seq: 1, secret: "hello-1" }));

  const dec2 = manager.decryptRpcRequest(env2);
  assert.equal(dec2.plaintext.toString("utf8"), JSON.stringify({ seq: 2, secret: "hello-2" }));
  const dec1 = manager.decryptRpcRequest(env1);
  assert.equal(dec1.plaintext.toString("utf8"), JSON.stringify({ seq: 1, secret: "hello-1" }));

  // 重放拦截
  assert.throws(
    () => manager.decryptRpcRequest(env1),
    (error: unknown) => error instanceof RelayE2eeError && error.code === "e2ee_replay_detected",
  );

  // 篡改密文不推进防重放窗口，且被拒
  const env3 = await encryptRpc(3, "valid-3");
  const tamperedBytes = Buffer.from(env3.ciphertextBase64, "base64");
  tamperedBytes[0] = tamperedBytes[0]! ^ 0xff;
  assert.throws(
    () => manager.decryptRpcRequest({ ...env3, ciphertextBase64: tamperedBytes.toString("base64") }),
    (error: unknown) => error instanceof RelayE2eeError && error.code === "e2ee_decrypt_failed",
  );
  // 合法的 seq=3 依然可以被接受（未被伪造包污染窗口）
  assert.equal(manager.decryptRpcRequest(env3).plaintext.toString("utf8"), "valid-3");

  // 服务端响应加密 -> WebCrypto 解密
  const resEnvelope = manager.encryptRpcResponse(dec1.session, Buffer.from("gateway-secret-reply", "utf8"));
  const resAad = buildEnvelopeAad({
    kind: "rpc-res",
    gatewayId,
    sessionId: client.sessionId,
    seq: resEnvelope.seq,
  });
  const decryptedReply = new Uint8Array(await subtle.decrypt(
    { name: "AES-GCM", iv: buildIv(client.keys.g2cIvSalt, resEnvelope.seq), additionalData: resAad },
    client.keys.g2cKey,
    Buffer.from(resEnvelope.ciphertextBase64, "base64"),
  ));
  assert.equal(new TextDecoder().decode(decryptedReply), "gateway-secret-reply");
});

test("RelayE2eeSessionManager 强制握手限流、LRU 淘汰与 TTL 过期", async () => {
  let fakeNow = 1_700_000_000_000;
  const gatewayId = "gw-aabbccddeeff0011";
  const manager = new RelayE2eeSessionManager({
    gatewayId,
    identity: generateE2eeIdentityKeyPair(),
    maxSessions: 2,
    idleTtlMs: 10_000,
    handshakeMaxPerWindow: 3,
    handshakeWindowMs: 60_000,
    now: () => fakeNow,
  });

  const makeReq = async () => {
    const pair = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    return {
      version: 1,
      clientEphemeralPub: toBase64Url(new Uint8Array(await subtle.exportKey("raw", pair.publicKey))),
      clientNonce: toBase64Url(new Uint8Array(randomBytes(16))),
    };
  };

  const s1 = manager.handleHandshake(await makeReq());
  const s2 = manager.handleHandshake(await makeReq());
  const s3 = manager.handleHandshake(await makeReq());
  assert.equal(manager.getActiveSessionCount(), 2);
  // 第 4 次握手触发滑动窗口限流
  await assert.rejects(
    async () => manager.handleHandshake(await makeReq()),
    (error: unknown) => error instanceof RelayE2eeError && error.statusCode === 429 && error.code === "e2ee_handshake_rate_limited",
  );
  // s1 已被 LRU 淘汰，尝试打开 WS 返回过期
  assert.throws(
    () => manager.openWsStream(s1.sessionId, toBase64Url(new Uint8Array(randomBytes(16)))),
    (error: unknown) => error instanceof RelayE2eeError && error.statusCode === 401 && error.code === "e2ee_session_expired",
  );
  // s2 / s3 仍可用，但超过空闲 TTL 后过期
  const wsNonce = toBase64Url(new Uint8Array(randomBytes(16)));
  manager.openWsStream(s2.sessionId, wsNonce);
  // 复用同一 streamNonce 被拒
  assert.throws(
    () => manager.openWsStream(s2.sessionId, wsNonce),
    (error: unknown) => error instanceof RelayE2eeError && error.code === "e2ee_replay_detected",
  );
  fakeNow += 11_000;
  assert.throws(
    () => manager.openWsStream(s3.sessionId, toBase64Url(new Uint8Array(randomBytes(16)))),
    (error: unknown) => error instanceof RelayE2eeError && error.statusCode === 401 && error.code === "e2ee_session_expired",
  );
});

for (const computerStream of [false, true]) test(`GatewayRelayClient ${computerStream ? "VM独立流" : "普通流"} 端到端加密转发 HTTP RPC 与 WebSocket，并拦截明文降级`, async () => {
  const innerWsPath = computerStream ? "/computer-use/sessions/task-e2ee/stream?token=ws-secret-token" : "/ws?token=ws-secret-token";
  const gatewayId = "gw-9988776655443322";
  const identity = generateE2eeIdentityKeyPair();
  let observedAuthHeader = "";
  let observedForwardedFor = "";
  let observedWsPath = "";

  const loopbackServer = http.createServer((req, res) => {
    if (req.url === "/healthz") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.url === "/sessions?secret=1") {
      observedAuthHeader = String(req.headers.authorization ?? "");
      observedForwardedFor = String(req.headers["x-forwarded-for"] ?? "");
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      req.on("end", () => {
        res.writeHead(201, { "content-type": "application/json" });
        res.end(JSON.stringify({
          echoed: Buffer.concat(chunks).toString("utf8"),
          secretReply: "top-secret-code-diff",
        }));
      });
      return;
    }
    if (req.url === "/sessions") {
      const etag = 'W/"e2ee-test-etag"';
      if (req.headers["if-none-match"] === etag) {
        res.writeHead(304, { ETag: etag, Vary: "Accept-Encoding" });
        res.end();
        return;
      }
      const raw = Buffer.from(JSON.stringify({ items: Array.from({ length: 30 }, (_, i) => `item-${i}-${"z".repeat(40)}`) }), "utf8");
      if (String(req.headers["accept-encoding"] ?? "").includes("gzip")) {
        res.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "content-encoding": "gzip",
          etag,
          vary: "Accept-Encoding",
        });
        res.end(gzipSync(raw));
        return;
      }
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", etag, vary: "Accept-Encoding" });
      res.end(raw);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const loopbackWs = new WebSocketServer({ server: loopbackServer });
  loopbackWs.on("connection", (ws, req) => {
    observedWsPath = req.url ?? "";
    ws.on("message", (data, isBinary) => {
      ws.send(`loopback-echo:${Buffer.from(data as Buffer).toString("utf8")}`, { binary: isBinary });
    });
  });
  await new Promise<void>((resolve) => loopbackServer.listen(0, "127.0.0.1", resolve));
  const loopbackPort = (loopbackServer.address() as AddressInfo).port;

  // 模拟 Relay 服务端，记录经过 Relay 的所有原始帧文本以验证零知识
  const relayObservedFrames: string[] = [];
  const relayServer = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => relayServer.once("listening", resolve));
  const relayPort = (relayServer.address() as AddressInfo).port;

  const pendingResponses = new Map<string, (frame: Record<string, unknown>) => void>();
  const streamFrames: Array<Record<string, unknown>> = [];
  let streamNotify: (() => void) | undefined;
  let gatewaySocket: WebSocket | undefined;
  let readyResolve: (() => void) | undefined;
  const readyPromise = new Promise<void>((resolve) => {
    readyResolve = resolve;
  });

  relayServer.on("connection", (socket) => {
    gatewaySocket = socket;
    socket.on("message", (raw) => {
      const text = Buffer.from(raw as Buffer).toString("utf8");
      relayObservedFrames.push(text);
      const frame = JSON.parse(text) as Record<string, unknown>;
      if (frame.type === "gateway-register") {
        socket.send(JSON.stringify({
          version: GATEWAY_RELAY_PROTOCOL_VERSION,
          type: "gateway-ready",
          payload: { gatewayId },
        }));
        readyResolve?.();
        return;
      }
      if (frame.type === "http-response" && typeof frame.requestId === "string") {
        pendingResponses.get(frame.requestId)?.(frame);
        pendingResponses.delete(frame.requestId);
        return;
      }
      if (frame.type === "stream-data" || frame.type === "stream-close") {
        streamFrames.push(frame);
        streamNotify?.();
        streamNotify = undefined;
      }
    });
  });

  const sendRelayHttp = (input: {
    requestId: string;
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
  }) => new Promise<Record<string, unknown>>((resolve) => {
    pendingResponses.set(input.requestId, resolve);
    gatewaySocket!.send(JSON.stringify({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "http-request",
      requestId: input.requestId,
      payload: {
        method: input.method,
        path: input.path,
        headers: input.headers ?? {},
        bodyBase64: input.body ? Buffer.from(input.body, "utf8").toString("base64") : "",
      },
    }));
  });

  const nextStreamFrame = async () => {
    while (streamFrames.length === 0) {
      await new Promise<void>((resolve) => {
        streamNotify = resolve;
      });
    }
    return streamFrames.shift()!;
  };

  const client = new GatewayRelayClient({
    relayUrl: `ws://127.0.0.1:${relayPort}`,
    gatewayId,
    gatewayToken: "token-value-12345678",
    gatewayVersion: "1.5.51",
    gatewayPort: loopbackPort,
    e2eeIdentity: identity,
  });
  client.start();

  try {
    await readyPromise;

    // 1. 明文业务 HTTP 必须被严格防降级拦截（426）
    const blockedHttp = await sendRelayHttp({
      requestId: "req-plain-block",
      method: "GET",
      path: "/sessions?secret=1",
    });
    const blockedPayload = blockedHttp.payload as { statusCode: number; bodyBase64: string };
    assert.equal(blockedPayload.statusCode, 426);
    assert.equal(
      JSON.parse(Buffer.from(blockedPayload.bodyBase64, "base64").toString("utf8")).error,
      "relay_e2ee_required",
    );

    // 2. /healthz 明文探针正常放行
    const healthRes = await sendRelayHttp({
      requestId: "req-health",
      method: "GET",
      path: "/healthz",
    });
    assert.equal((healthRes.payload as { statusCode: number }).statusCode, 200);

    // 3. 明文业务 WS 必须被 4426 关闭拦截
    gatewaySocket!.send(JSON.stringify({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "stream-open",
      streamId: "stream-plain-block",
      payload: { path: "/ws?token=plain", headers: {} },
    }));
    const blockedWs = await nextStreamFrame();
    assert.equal(blockedWs.type, "stream-close");
    assert.equal((blockedWs.payload as { code: number }).code, 4426);

    // 4. WebCrypto 端到端加密握手 + RPC 调用
    const session = await performWebCryptoHandshake(gatewayId, async (payload) => {
      const res = await sendRelayHttp({
        requestId: "req-handshake",
        method: "POST",
        path: "/e2ee/handshake",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const resPayload = res.payload as { statusCode: number; bodyBase64: string };
      assert.equal(resPayload.statusCode, 200);
      return JSON.parse(Buffer.from(resPayload.bodyBase64, "base64").toString("utf8"));
    });

    const innerRpcReq = {
      method: "POST",
      path: "/sessions?secret=1",
      headers: {
        authorization: "Bearer super-secret-bearer-token",
        "x-forwarded-for": "1.2.3.4", // 试图伪造，应被外层可信头覆盖
      },
      bodyBase64: Buffer.from("confidential-prompt-payload", "utf8").toString("base64"),
    };
    const reqAad = buildEnvelopeAad({
      kind: "rpc-req",
      gatewayId,
      sessionId: session.sessionId,
      seq: 1,
    });
    const reqCipher = new Uint8Array(await subtle.encrypt(
      { name: "AES-GCM", iv: buildIv(session.keys.c2gIvSalt, 1), additionalData: reqAad },
      session.keys.c2gKey,
      new TextEncoder().encode(JSON.stringify(innerRpcReq)),
    ));
    relayObservedFrames.length = 0;
    const rpcOuterRes = await sendRelayHttp({
      requestId: "req-e2ee-rpc",
      method: "POST",
      path: "/e2ee/rpc",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "203.0.113.9",
      },
      body: JSON.stringify({
        version: 1,
        sessionId: session.sessionId,
        seq: 1,
        ciphertextBase64: Buffer.from(reqCipher).toString("base64"),
      }),
    });
    const rpcOuterPayload = rpcOuterRes.payload as { statusCode: number; bodyBase64: string };
    assert.equal(rpcOuterPayload.statusCode, 200);
    const rpcEnvelope = JSON.parse(Buffer.from(rpcOuterPayload.bodyBase64, "base64").toString("utf8"));
    const resAad = buildEnvelopeAad({
      kind: "rpc-res",
      gatewayId,
      sessionId: session.sessionId,
      seq: rpcEnvelope.seq,
    });
    const innerResBytes = new Uint8Array(await subtle.decrypt(
      { name: "AES-GCM", iv: buildIv(session.keys.g2cIvSalt, rpcEnvelope.seq), additionalData: resAad },
      session.keys.g2cKey,
      Buffer.from(rpcEnvelope.ciphertextBase64, "base64"),
    ));
    const innerRes = JSON.parse(new TextDecoder().decode(innerResBytes));
    assert.equal(innerRes.statusCode, 201);
    assert.deepEqual(
      JSON.parse(Buffer.from(innerRes.bodyBase64, "base64").toString("utf8")),
      { echoed: "confidential-prompt-payload", secretReply: "top-secret-code-diff" },
    );
    assert.equal(observedAuthHeader, "Bearer super-secret-bearer-token");
    assert.equal(observedForwardedFor, "203.0.113.9");

    // 零知识校验：Relay 侧看到的所有帧中不包含任何明文敏感信息
    const relayWireDump = relayObservedFrames.join("\n");
    assert.equal(relayWireDump.includes("super-secret-bearer-token"), false);
    assert.equal(relayWireDump.includes("confidential-prompt-payload"), false);
    assert.equal(relayWireDump.includes("top-secret-code-diff"), false);
    assert.equal(relayWireDump.includes("/sessions?secret=1"), false);

    // 5. 端到端加密 WebSocket (/e2ee/ws) 双向通信与零知识校验
    const streamNonceBytes = new Uint8Array(randomBytes(16));
    const streamNonce = toBase64Url(streamNonceBytes);
    const ikm = new Uint8Array(64);
    ikm.set(session.keys.c2gRaw, 0);
    ikm.set(session.keys.g2cRaw, 32);
    const wsKeys = await webCryptoDeriveKeyBlock({
      ikm,
      salt: streamNonceBytes,
      info: `${RELAY_E2EE_PROTOCOL_TAG}|ws-keys|${gatewayId}|${session.sessionId}`,
    });

    const encryptWsC2g = async (seq: number, payload: Record<string, unknown>) => {
      const aad = buildEnvelopeAad({
        kind: "ws-c2g",
        gatewayId,
        sessionId: session.sessionId,
        streamNonce,
        seq,
      });
      const cipher = new Uint8Array(await subtle.encrypt(
        { name: "AES-GCM", iv: buildIv(wsKeys.c2gIvSalt, seq), additionalData: aad },
        wsKeys.c2gKey,
        new TextEncoder().encode(JSON.stringify(payload)),
      ));
      return Buffer.from(JSON.stringify({
        seq,
        ciphertextBase64: Buffer.from(cipher).toString("base64"),
      }), "utf8").toString("base64");
    };

    const decryptWsG2c = async (frame: Record<string, unknown>) => {
      const outer = JSON.parse(
        Buffer.from((frame.payload as { dataBase64: string }).dataBase64, "base64").toString("utf8"),
      ) as { seq: number; ciphertextBase64: string };
      const aad = buildEnvelopeAad({
        kind: "ws-g2c",
        gatewayId,
        sessionId: session.sessionId,
        streamNonce,
        seq: outer.seq,
      });
      const plain = new Uint8Array(await subtle.decrypt(
        { name: "AES-GCM", iv: buildIv(wsKeys.g2cIvSalt, outer.seq), additionalData: aad },
        wsKeys.g2cKey,
        Buffer.from(outer.ciphertextBase64, "base64"),
      ));
      return JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
    };

    relayObservedFrames.length = 0;
    gatewaySocket!.send(JSON.stringify({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "stream-open",
      streamId: "stream-e2ee-1",
      payload: {
        path: `/e2ee/ws?sessionId=${session.sessionId}&streamNonce=${streamNonce}`,
        headers: {},
      },
    }));
    gatewaySocket!.send(JSON.stringify({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "stream-data",
      streamId: "stream-e2ee-1",
      payload: {
        binary: false,
        dataBase64: await encryptWsC2g(1, {
          type: "open",
          path: innerWsPath,
          headers: {},
        }),
      },
    }));

    const readyFrame = await nextStreamFrame();
    assert.equal(readyFrame.type, "stream-data");
    assert.deepEqual(await decryptWsG2c(readyFrame), { type: "ready" });
    assert.equal(observedWsPath, innerWsPath);

    gatewaySocket!.send(JSON.stringify({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "stream-data",
      streamId: "stream-e2ee-1",
      payload: {
        binary: false,
        dataBase64: await encryptWsC2g(2, {
          type: "data",
          binary: false,
          dataBase64: Buffer.from("live-stream-secret-msg", "utf8").toString("base64"),
        }),
      },
    }));

    const echoFrame = await nextStreamFrame();
    assert.equal(echoFrame.type, "stream-data");
    const decryptedEcho = await decryptWsG2c(echoFrame);
    assert.equal(decryptedEcho.type, "data");
    assert.equal(
      Buffer.from(String(decryptedEcho.dataBase64), "base64").toString("utf8"),
      "loopback-echo:live-stream-secret-msg",
    );

    const wsWireDump = relayObservedFrames.join("\n");
    assert.equal(wsWireDump.includes("ws-secret-token"), false);
    assert.equal(wsWireDump.includes("live-stream-secret-msg"), false);
    assert.equal(wsWireDump.includes("task-e2ee"), false);

    // 6. E2EE RPC 透传 accept-encoding: gzip 与 if-none-match -> 304（向后兼容未携带该头的客户端）
    const callE2eeGet = async (seq: number, headers: Record<string, string>) => {
      const aad = buildEnvelopeAad({
        kind: "rpc-req",
        gatewayId,
        sessionId: session.sessionId,
        seq,
      });
      const cipher = new Uint8Array(await subtle.encrypt(
        { name: "AES-GCM", iv: buildIv(session.keys.c2gIvSalt, seq), additionalData: aad },
        session.keys.c2gKey,
        new TextEncoder().encode(JSON.stringify({
          method: "GET",
          path: "/sessions",
          headers,
          bodyBase64: "",
        })),
      ));
      const outerRes = await sendRelayHttp({
        requestId: `req-e2ee-gz-${seq}`,
        method: "POST",
        path: "/e2ee/rpc",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          version: 1,
          sessionId: session.sessionId,
          seq,
          ciphertextBase64: Buffer.from(cipher).toString("base64"),
        }),
      });
      const outerPayload = outerRes.payload as { statusCode: number; bodyBase64: string };
      assert.equal(outerPayload.statusCode, 200);
      const envelope = JSON.parse(Buffer.from(outerPayload.bodyBase64, "base64").toString("utf8"));
      const resAadLocal = buildEnvelopeAad({
        kind: "rpc-res",
        gatewayId,
        sessionId: session.sessionId,
        seq: envelope.seq,
      });
      const plainBytes = new Uint8Array(await subtle.decrypt(
        { name: "AES-GCM", iv: buildIv(session.keys.g2cIvSalt, envelope.seq), additionalData: resAadLocal },
        session.keys.g2cKey,
        Buffer.from(envelope.ciphertextBase64, "base64"),
      ));
      return JSON.parse(new TextDecoder().decode(plainBytes)) as {
        statusCode: number;
        headers: Record<string, string>;
        bodyBase64: string;
      };
    };

    const gzRpcRes = await callE2eeGet(2, { "accept-encoding": "gzip" });
    assert.equal(gzRpcRes.statusCode, 200);
    assert.equal(gzRpcRes.headers["content-encoding"], "gzip");
    assert.equal(gzRpcRes.headers.etag, 'W/"e2ee-test-etag"');
    assert.equal(
      JSON.parse(gunzipSync(Buffer.from(gzRpcRes.bodyBase64, "base64")).toString("utf8")).items.length,
      30,
    );

    const legacyRpcRes = await callE2eeGet(3, {});
    assert.equal(legacyRpcRes.statusCode, 200);
    assert.equal(legacyRpcRes.headers["content-encoding"], undefined);
    assert.equal(
      JSON.parse(Buffer.from(legacyRpcRes.bodyBase64, "base64").toString("utf8")).items.length,
      30,
    );

    const notModifiedRpcRes = await callE2eeGet(4, {
      "accept-encoding": "gzip",
      "if-none-match": 'W/"e2ee-test-etag"',
    });
    assert.equal(notModifiedRpcRes.statusCode, 304);
    assert.equal(notModifiedRpcRes.bodyBase64, "");
    assert.equal(notModifiedRpcRes.headers.etag, 'W/"e2ee-test-etag"');
  } finally {
    await client.stop();
    await new Promise<void>((resolve) => relayServer.close(() => resolve()));
    await new Promise<void>((resolve) => loopbackWs.close(() => resolve()));
    await new Promise<void>((resolve) => loopbackServer.close(() => resolve()));
  }
});
