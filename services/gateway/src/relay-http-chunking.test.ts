import assert from "node:assert/strict";
import { createHash, diffieHellman, generateKeyPairSync } from "node:crypto";
import { EventEmitter } from "node:events";
import http from "node:http";
import test from "node:test";
import WebSocket from "ws";

import { GatewayRelayClient } from "./relay-client.js";
import {
  buildEnvelopeAad,
  decryptAesGcmPayload,
  deriveSessionKeys,
  encryptAesGcmPayload,
  exportP256PublicKeyRawBase64Url,
  generateE2eeIdentityKeyPair,
  importP256PublicKeyFromRawBase64Url,
  RELAY_E2EE_PROTOCOL_VERSION,
} from "./relay-e2ee.js";
import {
  GATEWAY_RELAY_CAPABILITY_HTTP_CHUNKED,
  GATEWAY_RELAY_CAPABILITY_HTTP_INLINE_SMALL,
  GATEWAY_RELAY_HTTP_CHUNK_BYTES,
  GATEWAY_RELAY_PROTOCOL_VERSION,
  type GatewayRelayFrame,
} from "./relay-protocol.js";

class MockRelaySocket extends EventEmitter {
  readyState = WebSocket.OPEN;
  bufferedAmount = 0;
  readonly sent: GatewayRelayFrame[] = [];

  send(raw: string): void {
    this.sent.push(JSON.parse(raw) as GatewayRelayFrame);
  }

  close(code = 1000, reason = ""): void {
    this.readyState = WebSocket.CLOSED;
    this.emit("close", code, Buffer.from(reason));
  }

  emitFrame(frame: GatewayRelayFrame): void {
    this.emit("message", Buffer.from(JSON.stringify(frame), "utf8"), false);
  }
}

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 5_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = fn();
    if (val !== undefined) return val;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("waitFor timed out");
}

test("GatewayRelayClient 协商 http-chunked-v1 并对 4 MiB E2EE 响应按 256 KiB 分片传输，不再触发 8 MiB 背压", async () => {
  const payloadBytes = 4 * 1024 * 1024;
  const rawDownload = Buffer.alloc(payloadBytes);
  for (let i = 0; i < payloadBytes; i += 1) {
    rawDownload[i] = (i * 31) % 251;
  }
  const expectedSha = createHash("sha256").update(rawDownload).digest("hex");

  const localServer = http.createServer((req, res) => {
    if (req.url === "/download-4m") {
      res.writeHead(206, {
        "content-type": "application/octet-stream",
        "content-range": `bytes 0-${payloadBytes - 1}/${payloadBytes}`,
        etag: '"v1"',
      });
      res.end(rawDownload);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => localServer.listen(0, "127.0.0.1", resolve));
  const address = localServer.address();
  assert.ok(address && typeof address !== "string");

  const gatewayId = "gw-1234567890abcdef";
  const identity = generateE2eeIdentityKeyPair();
  const mockSocket = new MockRelaySocket();
  const client = new GatewayRelayClient(
    {
      relayUrl: "wss://relay.example.com/relay/gateway",
      gatewayId,
      gatewayToken: "token-1234567890abcdef",
      gatewayVersion: "1.5.52",
      gatewayPort: address.port,
      e2eeIdentity: identity,
      requireE2ee: true,
    },
    () => mockSocket as unknown as WebSocket,
  );

  try {
    client.start();
    mockSocket.emit("open");

    const registerFrame = await waitFor(() =>
      mockSocket.sent.find((f) => f.type === "gateway-register"),
    );
    assert.deepEqual(registerFrame.payload.capabilities, [
      GATEWAY_RELAY_CAPABILITY_HTTP_CHUNKED,
      GATEWAY_RELAY_CAPABILITY_HTTP_INLINE_SMALL,
    ]);

    mockSocket.emitFrame({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "gateway-ready",
      payload: {
        gatewayId,
        capabilities: [GATEWAY_RELAY_CAPABILITY_HTTP_CHUNKED],
      },
    });

    // 1. E2EE 握手（经分片请求路径）
    const clientEphemeral = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const clientNonceBytes = Buffer.alloc(16, 7);
    const clientNonce = clientNonceBytes.toString("base64url");
    const handshakeBody = Buffer.from(JSON.stringify({
      version: RELAY_E2EE_PROTOCOL_VERSION,
      clientEphemeralPub: exportP256PublicKeyRawBase64Url(clientEphemeral.publicKey),
      clientNonce,
    }), "utf8");

    mockSocket.emitFrame({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "http-request-start",
      requestId: "req-hs-001",
      payload: {
        method: "POST",
        path: "/e2ee/handshake",
        headers: { "content-type": "application/json" },
      },
    });
    mockSocket.emitFrame({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "http-request-chunk",
      requestId: "req-hs-001",
      payload: { seq: 0, dataBase64: handshakeBody.toString("base64") },
    });
    mockSocket.emitFrame({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "http-request-end",
      requestId: "req-hs-001",
      payload: {},
    });

    const hsRes = await waitFor(() =>
      mockSocket.sent.find((f) => f.requestId === "req-hs-001" && f.type === "http-response"),
    );
    assert.equal(hsRes.payload.statusCode, 200);
    const hsJson = JSON.parse(
      Buffer.from(String(hsRes.payload.bodyBase64), "base64").toString("utf8"),
    ) as {
      sessionId: string;
      serverEphemeralPub: string;
      serverNonce: string;
    };

    const serverPubKey = importP256PublicKeyFromRawBase64Url(hsJson.serverEphemeralPub);
    const sharedSecret = diffieHellman({
      privateKey: clientEphemeral.privateKey,
      publicKey: serverPubKey,
    });
    const keys = deriveSessionKeys({
      sharedSecret,
      clientNonceBytes,
      serverNonceBytes: Buffer.from(hsJson.serverNonce, "base64url"),
      gatewayId,
      sessionId: hsJson.sessionId,
    });

    // 2. 经 E2EE RPC 请求 4 MiB 文件分片
    const reqAad = buildEnvelopeAad({
      kind: "rpc-req",
      gatewayId,
      sessionId: hsJson.sessionId,
      seq: 1,
    });
    const innerReqPlaintext = Buffer.from(JSON.stringify({
      method: "GET",
      path: "/download-4m",
      headers: {},
      bodyBase64: "",
    }), "utf8");
    const reqCipher = encryptAesGcmPayload({
      key: keys.c2gKey,
      ivSalt: keys.c2gIvSalt,
      seq: 1,
      aad: reqAad,
      plaintext: innerReqPlaintext,
    });
    const rpcBody = Buffer.from(JSON.stringify({
      version: RELAY_E2EE_PROTOCOL_VERSION,
      sessionId: hsJson.sessionId,
      seq: 1,
      ciphertextBase64: reqCipher.toString("base64"),
    }), "utf8");

    mockSocket.emitFrame({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "http-request-start",
      requestId: "req-dl-4m",
      payload: {
        method: "POST",
        path: "/e2ee/rpc",
        headers: { "content-type": "application/json" },
      },
    });
    mockSocket.emitFrame({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "http-request-chunk",
      requestId: "req-dl-4m",
      payload: { seq: 0, dataBase64: rpcBody.toString("base64") },
    });
    mockSocket.emitFrame({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "http-request-end",
      requestId: "req-dl-4m",
      payload: {},
    });

    await waitFor(() =>
      mockSocket.sent.find((f) => f.requestId === "req-dl-4m" && f.type === "http-response-end"),
    );

    const startFrame = mockSocket.sent.find(
      (f) => f.requestId === "req-dl-4m" && f.type === "http-response-start",
    );
    assert.ok(startFrame);
    assert.equal(startFrame.payload.statusCode, 200);

    const chunkFrames = mockSocket.sent.filter(
      (f) => f.requestId === "req-dl-4m" && f.type === "http-response-chunk",
    );
    assert.ok(chunkFrames.length > 20, `预期分片数 > 20，实际 ${chunkFrames.length}`);
    chunkFrames.forEach((frame, index) => {
      assert.equal(frame.payload.seq, index);
      const raw = Buffer.from(String(frame.payload.dataBase64), "base64");
      assert.ok(raw.length <= GATEWAY_RELAY_HTTP_CHUNK_BYTES);
    });

    const outerEnvelopeBytes = Buffer.concat(
      chunkFrames.map((f) => Buffer.from(String(f.payload.dataBase64), "base64")),
    );
    const outerEnvelope = JSON.parse(outerEnvelopeBytes.toString("utf8")) as {
      sessionId: string;
      seq: number;
      ciphertextBase64: string;
    };
    const resAad = buildEnvelopeAad({
      kind: "rpc-res",
      gatewayId,
      sessionId: outerEnvelope.sessionId,
      seq: outerEnvelope.seq,
    });
    const innerResPlaintext = decryptAesGcmPayload({
      key: keys.g2cKey,
      ivSalt: keys.g2cIvSalt,
      seq: outerEnvelope.seq,
      aad: resAad,
      ciphertextWithTag: Buffer.from(outerEnvelope.ciphertextBase64, "base64"),
    });
    const innerRes = JSON.parse(innerResPlaintext.toString("utf8")) as {
      statusCode: number;
      bodyBase64: string;
    };
    assert.equal(innerRes.statusCode, 206);
    const decodedDownload = Buffer.from(innerRes.bodyBase64, "base64");
    assert.equal(decodedDownload.length, payloadBytes);
    assert.equal(createHash("sha256").update(decodedDownload).digest("hex"), expectedSha);
  } finally {
    await client.stop();
    localServer.close();
  }
});

test("GatewayRelayClient 拒绝乱序分片请求并返回 400", async () => {
  const gatewayId = "gw-1234567890abcdef";
  const mockSocket = new MockRelaySocket();
  const client = new GatewayRelayClient(
    {
      relayUrl: "wss://relay.example.com/relay/gateway",
      gatewayId,
      gatewayToken: "token-1234567890abcdef",
      gatewayVersion: "1.5.52",
      gatewayPort: 1,
      requireE2ee: false,
    },
    () => mockSocket as unknown as WebSocket,
  );

  try {
    client.start();
    mockSocket.emit("open");
    mockSocket.emitFrame({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "gateway-ready",
      payload: { gatewayId, capabilities: [GATEWAY_RELAY_CAPABILITY_HTTP_CHUNKED] },
    });

    mockSocket.emitFrame({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "http-request-start",
      requestId: "req-bad-seq",
      payload: { method: "POST", path: "/healthz", headers: {} },
    });
    mockSocket.emitFrame({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "http-request-chunk",
      requestId: "req-bad-seq",
      payload: { seq: 2, dataBase64: Buffer.from("oops").toString("base64") },
    });

    const errRes = await waitFor(() =>
      mockSocket.sent.find((f) => f.requestId === "req-bad-seq" && f.type === "http-response"),
    );
    assert.equal(errRes.payload.statusCode, 400);
  } finally {
    await client.stop();
  }
});

test("GatewayRelayClient 支持 http-request-start(end:true) 单帧请求与 1.5 MiB 流式响应", async () => {
  const bigBody = Buffer.alloc(1_500 * 1024, 0x7a);
  const localServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.from(c)));
    req.on("end", () => {
      if (req.url === "/inline-get") {
        res.writeHead(200, { "content-type": "application/octet-stream" });
        res.end(bigBody);
        return;
      }
      if (req.url === "/inline-post") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ received: Buffer.concat(chunks).toString("utf8") }));
        return;
      }
      res.writeHead(404).end();
    });
  });
  await new Promise<void>((resolve) => localServer.listen(0, "127.0.0.1", resolve));
  const address = localServer.address();
  assert.ok(address && typeof address !== "string");

  const gatewayId = "gw-1234567890abcdef";
  const mockSocket = new MockRelaySocket();
  const client = new GatewayRelayClient(
    {
      relayUrl: "wss://relay.example.com/relay/gateway",
      gatewayId,
      gatewayToken: "token-1234567890abcdef",
      gatewayVersion: "2.0.5",
      gatewayPort: address.port,
      requireE2ee: false,
    },
    () => mockSocket as unknown as WebSocket,
  );

  try {
    client.start();
    mockSocket.emit("open");
    mockSocket.emitFrame({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "gateway-ready",
      payload: {
        gatewayId,
        capabilities: [
          GATEWAY_RELAY_CAPABILITY_HTTP_CHUNKED,
          GATEWAY_RELAY_CAPABILITY_HTTP_INLINE_SMALL,
        ],
      },
    });

    // 1. 单帧 GET（无 bodyBase64，end: true）触发 1.5 MiB 流式分片回传
    mockSocket.emitFrame({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "http-request-start",
      requestId: "req-inline-get",
      payload: { method: "GET", path: "/inline-get", headers: {}, end: true },
    });
    await waitFor(() =>
      mockSocket.sent.find((f) => f.requestId === "req-inline-get" && f.type === "http-response-end"),
    );
    const getChunks = mockSocket.sent
      .filter((f) => f.requestId === "req-inline-get" && f.type === "http-response-chunk")
      .map((f) => Buffer.from(String(f.payload.dataBase64), "base64"));
    assert.equal(Buffer.concat(getChunks).length, bigBody.length);

    // 2. 单帧 POST（内联 bodyBase64 + end: true），无需等待 http-request-end
    const postPayload = '{"ping":"pong"}';
    mockSocket.emitFrame({
      version: GATEWAY_RELAY_PROTOCOL_VERSION,
      type: "http-request-start",
      requestId: "req-inline-post",
      payload: {
        method: "POST",
        path: "/inline-post",
        headers: {
          "content-type": "application/json",
          "content-length": String(Buffer.byteLength(postPayload)),
        },
        bodyBase64: Buffer.from(postPayload, "utf8").toString("base64"),
        end: true,
      },
    });
    await waitFor(() =>
      mockSocket.sent.find((f) => f.requestId === "req-inline-post" && f.type === "http-response-end"),
    );
    const postChunks = mockSocket.sent
      .filter((f) => f.requestId === "req-inline-post" && f.type === "http-response-chunk")
      .map((f) => Buffer.from(String(f.payload.dataBase64), "base64"));
    assert.deepEqual(
      JSON.parse(Buffer.concat(postChunks).toString("utf8")),
      { received: postPayload },
    );
  } finally {
    await client.stop();
    localServer.close();
  }
});
