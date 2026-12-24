import assert from "node:assert/strict";
import {
  createECDH,
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
} from "node:crypto";
import http from "node:http";
import net from "node:net";
import test from "node:test";
import { gzipSync } from "node:zlib";
import {
  buildEnvelopeAad,
  buildHandshakeTranscript,
  computeE2eeSafetyNumber,
  decryptAesGcmPayload,
  deriveSessionKeys,
  deriveWsStreamKeys,
  encryptAesGcmPayload,
  RelayE2eeClient,
  RelayE2eeClientError,
  ReplayWindow64,
} from "../src/relay-e2ee-client.js";
import {
  computeWebSocketAccept,
  encodeWsClosePayload,
  encodeWsFrame,
  WS_OPCODE_BINARY,
  WS_OPCODE_CLOSE,
  WS_OPCODE_TEXT,
  WsFrameDecoder,
} from "../src/relay-ws-codec.js";

function exportP256PublicRawBase64Url(publicKey) {
  const jwk = publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x, "base64url");
  const y = Buffer.from(jwk.y, "base64url");
  const pad = (b) => (b.length === 32 ? b : Buffer.concat([Buffer.alloc(32 - b.length), b]));
  return Buffer.concat([Buffer.from([0x04]), pad(x), pad(y)]).toString("base64url");
}

function createMockE2eeServer({ gatewayId, onInnerHttp, onInnerWsMessage }) {
  let identityPair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  let identityPub = exportP256PublicRawBase64Url(identityPair.publicKey);
  const sessions = new Map();
  const wsSockets = new Set();
  const seenOuterPaths = [];
  let handshakeCount = 0;

  const server = http.createServer(async (req, res) => {
    seenOuterPaths.push(req.url);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const rawBody = Buffer.concat(chunks).toString("utf8");

    if (req.url === `/${gatewayId}/e2ee/handshake` && req.method === "POST") {
      handshakeCount += 1;
      const body = JSON.parse(rawBody);
      const clientPoint = Buffer.from(body.clientEphemeralPub, "base64url");
      const clientNonceBytes = Buffer.from(body.clientNonce, "base64url");
      const ecdh = createECDH("prime256v1");
      ecdh.generateKeys();
      const sharedSecret = ecdh.computeSecret(clientPoint);
      const serverEphemeralPub = ecdh.getPublicKey().toString("base64url");
      const serverNonceBytes = randomBytes(16);
      const serverNonce = serverNonceBytes.toString("base64url");
      const sessionId = randomBytes(16).toString("hex");
      const keys = deriveSessionKeys({
        sharedSecret,
        clientNonceBytes,
        serverNonceBytes,
        gatewayId,
        sessionId,
      });
      const transcript = buildHandshakeTranscript({
        gatewayId,
        sessionId,
        clientEphemeralPub: body.clientEphemeralPub,
        clientNonce: body.clientNonce,
        serverEphemeralPub,
        serverNonce,
      });
      const signature = cryptoSign("sha256", transcript, {
        key: identityPair.privateKey,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url");
      sessions.set(sessionId, { keys, resSeq: 0, reqWindow: new ReplayWindow64() });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        version: 1,
        sessionId,
        gatewayId,
        identityPub,
        safetyNumber: computeE2eeSafetyNumber(gatewayId, identityPub),
        serverEphemeralPub,
        serverNonce,
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        signature,
      }));
      return;
    }

    if (req.url === `/${gatewayId}/e2ee/rpc` && req.method === "POST") {
      const env = JSON.parse(rawBody);
      const sess = sessions.get(env.sessionId);
      if (!sess) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "e2ee_session_expired" }));
        return;
      }
      assert.ok(sess.reqWindow.commit(env.seq), `RPC 请求序号重放: ${env.seq}`);
      const innerBuf = decryptAesGcmPayload({
        key: sess.keys.c2gKey,
        ivSalt: sess.keys.c2gIvSalt,
        seq: env.seq,
        aad: buildEnvelopeAad({ kind: "rpc-req", gatewayId, sessionId: env.sessionId, seq: env.seq }),
        ciphertextWithTag: Buffer.from(env.ciphertextBase64, "base64"),
      });
      const innerReq = JSON.parse(innerBuf.toString("utf8"));
      const innerRes = await onInnerHttp(innerReq);
      sess.resSeq += 1;
      const resSeq = sess.resSeq;
      const resPlain = Buffer.from(
        JSON.stringify({
          statusCode: innerRes.statusCode ?? 200,
          headers: innerRes.headers ?? { "content-type": "application/json" },
          bodyBase64: Buffer.from(innerRes.body ?? "").toString("base64"),
        }),
        "utf8",
      );
      const cipher = encryptAesGcmPayload({
        key: sess.keys.g2cKey,
        ivSalt: sess.keys.g2cIvSalt,
        seq: resSeq,
        aad: buildEnvelopeAad({ kind: "rpc-res", gatewayId, sessionId: env.sessionId, seq: resSeq }),
        plaintext: resPlain,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        version: 1,
        sessionId: env.sessionId,
        seq: resSeq,
        ciphertextBase64: cipher.toString("base64"),
      }));
      return;
    }

    res.writeHead(426, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "relay_e2ee_required", message: "当前 Relay 已启用端到端加密，请升级客户端后重试。" }));
  });

  server.on("upgrade", (req, socket) => {
    seenOuterPaths.push(req.url);
    wsSockets.add(socket);
    socket.on("close", () => wsSockets.delete(socket));
    const url = new URL(req.url, "http://127.0.0.1");
    const key = req.headers["sec-websocket-key"];
    const accept = computeWebSocketAccept(key);
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );

    if (url.pathname !== `/${gatewayId}/e2ee/ws`) {
      socket.write(
        encodeWsFrame({
          opcode: WS_OPCODE_CLOSE,
          payload: encodeWsClosePayload(4426, "relay_e2ee_required"),
          masked: false,
        }),
      );
      socket.end();
      return;
    }

    const sessionId = url.searchParams.get("sessionId") || "";
    const streamNonce = url.searchParams.get("streamNonce") || "";
    const sess = sessions.get(sessionId);
    if (!sess) {
      socket.write(
        encodeWsFrame({
          opcode: WS_OPCODE_CLOSE,
          payload: encodeWsClosePayload(4401, "e2ee_session_expired"),
          masked: false,
        }),
      );
      socket.end();
      return;
    }

    const streamKeys = deriveWsStreamKeys({
      sessionKeys: sess.keys,
      streamNonceBytes: Buffer.from(streamNonce, "base64url"),
      gatewayId,
      sessionId,
    });
    const decoder = new WsFrameDecoder({ expectMasked: true });
    let inSeq = 0;
    let outSeq = 0;
    const sendEnc = (obj) => {
      outSeq += 1;
      const cipher = encryptAesGcmPayload({
        key: streamKeys.g2cKey,
        ivSalt: streamKeys.g2cIvSalt,
        seq: outSeq,
        aad: buildEnvelopeAad({
          kind: "ws-g2c",
          gatewayId,
          sessionId,
          streamNonce,
          seq: outSeq,
        }),
        plaintext: Buffer.from(JSON.stringify(obj), "utf8"),
      });
      socket.write(
        encodeWsFrame({
          opcode: WS_OPCODE_TEXT,
          payload: Buffer.from(JSON.stringify({ seq: outSeq, ciphertextBase64: cipher.toString("base64") })),
          masked: false,
        }),
      );
    };

    socket.on("data", (chunk) => {
      for (const evt of decoder.push(chunk)) {
        if (evt.type === "close") {
          socket.end();
          return;
        }
        if (evt.type !== "message") continue;
        const outer = JSON.parse(evt.data.toString("utf8"));
        assert.equal(outer.seq, inSeq + 1);
        inSeq = outer.seq;
        const plain = decryptAesGcmPayload({
          key: streamKeys.c2gKey,
          ivSalt: streamKeys.c2gIvSalt,
          seq: outer.seq,
          aad: buildEnvelopeAad({
            kind: "ws-c2g",
            gatewayId,
            sessionId,
            streamNonce,
            seq: outer.seq,
          }),
          ciphertextWithTag: Buffer.from(outer.ciphertextBase64, "base64"),
        });
        const msg = JSON.parse(plain.toString("utf8"));
        if (msg.type === "open") {
          sendEnc({ type: "ready" });
        } else if (msg.type === "data") {
          onInnerWsMessage?.(msg, sendEnc);
        } else if (msg.type === "close") {
          sendEnc({ type: "close", code: 1000, reason: "server_ack_close" });
          socket.write(
            encodeWsFrame({
              opcode: WS_OPCODE_CLOSE,
              payload: encodeWsClosePayload(1000, "e2ee_stream_closed"),
              masked: false,
            }),
          );
          socket.end();
        }
      }
    });
  });

  return {
    server,
    seenOuterPaths,
    getHandshakeCount: () => handshakeCount,
    expireSessions: () => sessions.clear(),
    rotateIdentityKey: () => {
      identityPair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      identityPub = exportP256PublicRawBase64Url(identityPair.publicKey);
    },
    closeAllWs: () => {
      for (const s of wsSockets) s.destroy();
      wsSockets.clear();
    },
  };
}

test("ReplayWindow64 严格防重放并允许 64 窗口内小幅乱序", () => {
  const win = new ReplayWindow64();
  assert.equal(win.canAccept(0), false);
  assert.equal(win.canAccept(-1), false);
  assert.equal(win.commit(5), true);
  assert.equal(win.commit(5), false);
  assert.equal(win.commit(3), true);
  assert.equal(win.commit(3), false);
  assert.equal(win.commit(70), true);
  // 距离 highest=70 已超过 64（70 - 6 = 64）
  assert.equal(win.canAccept(6), false);
  assert.equal(win.canAccept(7), true);
});

test("RelayE2eeClient：426 自动握手、并发复用会话、会话过期重握、TOFU 防篡改与 gzip 透传", async (t) => {
  const gatewayId = "gw-0123456789abcdef";
  const mock = createMockE2eeServer({
    gatewayId,
    onInnerHttp: (inner) => {
      if (inner.path === "/compressed") {
        const gz = gzipSync(Buffer.from(JSON.stringify({ hello: "e2ee-gzip", path: inner.path })));
        return {
          statusCode: 200,
          headers: { "content-type": "application/json", "content-encoding": "gzip" },
          body: gz,
        };
      }
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          echoedPath: inner.path,
          method: inner.method,
          auth: inner.headers.authorization || "",
        }),
      };
    },
  });

  await new Promise((resolve) => mock.server.listen(0, "127.0.0.1", resolve));
  const port = mock.server.address().port;
  t.after(
    () =>
      new Promise((resolve) => {
        mock.closeAllWs();
        mock.server.closeAllConnections?.();
        mock.server.close(resolve);
      }),
  );

  const client = new RelayE2eeClient({
    gatewayId,
    relayOrigin: `http://127.0.0.1:${port}/${gatewayId}`,
  });
  t.after(() => client.close());

  // 1) 冷启动首次发业务请求触发 426 -> 自动握手 -> /e2ee/rpc 重试成功
  const first = await client.fetchJson(`http://127.0.0.1:${port}/${gatewayId}/p2p/tunnel/offer`, {
    method: "POST",
    headers: { authorization: "Bearer secret-jwt", "content-type": "application/json" },
    body: JSON.stringify({ clientPublicKeyB64: "abc" }),
  });
  assert.equal(first.status, 200);
  assert.equal(first.json.echoedPath, "/p2p/tunnel/offer");
  assert.equal(first.json.auth, "Bearer secret-jwt");
  assert.equal(client.isEnabled(), true);
  assert.match(client.getSafetyNumber(), /^[0-9A-F]{4}(?:-[0-9A-F]{4}){5}$/);
  assert.equal(mock.getHandshakeCount(), 1);

  // 2) 并发 RPC 复用同一次握手与同一会话
  const [r1, r2] = await Promise.all([
    client.forwardHttpRequest({ method: "GET", path: "/sessions?limit=10", headers: {} }),
    client.forwardHttpRequest({ method: "GET", path: "/compressed", headers: { "accept-encoding": "gzip" } }),
  ]);
  assert.equal(JSON.parse(r1.body.toString("utf8")).echoedPath, "/sessions?limit=10");
  assert.equal(r2.headers["content-encoding"], "gzip");
  assert.equal(mock.getHandshakeCount(), 1);

  // 3) 服务端会话过期返回 401 e2ee_session_expired -> 自动重握并重试一次成功
  mock.expireSessions();
  const afterExpire = await client.fetchJson("/sessions", { method: "GET" });
  assert.equal(afterExpire.status, 200);
  assert.equal(mock.getHandshakeCount(), 2);

  // 4) 若网关公钥意外变更（疑似中间人/身份切换）-> TOFU 严格拦截
  mock.expireSessions();
  mock.rotateIdentityKey();
  await assert.rejects(
    () => client.fetchJson("/sessions", { method: "GET" }),
    (err) => err instanceof RelayE2eeClientError && err.code === "e2ee_identity_mismatch",
  );
});

test("RelayE2eeClient：/e2ee/ws 双向文本与二进制加密桥接及 4401 过期重连", async (t) => {
  const gatewayId = "gw-abcdef0123456789";
  const mock = createMockE2eeServer({
    gatewayId,
    onInnerHttp: () => ({ statusCode: 200, body: "{}" }),
    onInnerWsMessage: (msg, sendEnc) => {
      const buf = Buffer.from(msg.dataBase64, "base64");
      sendEnc({
        type: "data",
        binary: Boolean(msg.binary),
        dataBase64: Buffer.concat([Buffer.from("gw:"), buf]).toString("base64"),
      });
    },
  });

  await new Promise((resolve) => mock.server.listen(0, "127.0.0.1", resolve));
  const port = mock.server.address().port;

  const client = new RelayE2eeClient({
    gatewayId,
    relayOrigin: `http://127.0.0.1:${port}/${gatewayId}`,
    enabled: true,
  });

  const localWsServer = http.createServer();
  localWsServer.on("upgrade", (req, socket, head) => {
    void client.bridgeWebSocket({ req, clientSocket: socket, head, innerPath: "/ws?token=abc" });
  });
  await new Promise((resolve) => localWsServer.listen(0, "127.0.0.1", resolve));
  const localPort = localWsServer.address().port;

  t.after(
    () =>
      new Promise((resolve) => {
        client.close();
        mock.closeAllWs();
        localWsServer.closeAllConnections?.();
        localWsServer.close(() => {
          mock.server.closeAllConnections?.();
          mock.server.close(resolve);
        });
      }),
  );

  // 先建立一次会话，再故意使服务端会话过期，验证 bridgeWebSocket 在收到 4401 后自动重握连上
  await client.ensureSession();
  mock.expireSessions();

  const sock = net.connect({ host: "127.0.0.1", port: localPort });
  const received = await new Promise((resolve, reject) => {
    let headerDone = false;
    let buf = Buffer.alloc(0);
    const decoder = new WsFrameDecoder({ expectMasked: false });
    const msgs = [];
    sock.on("error", reject);
    sock.on("connect", () => {
      const key = randomBytes(16).toString("base64");
      sock.write(
        "GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
        + `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    sock.on("data", (chunk) => {
      if (!headerDone) {
        buf = Buffer.concat([buf, chunk]);
        const idx = buf.indexOf("\r\n\r\n");
        if (idx < 0) return;
        headerDone = true;
        assert.match(buf.subarray(0, idx).toString("latin1"), /HTTP\/1\.1 101/);
        const leftover = buf.subarray(idx + 4);
        sock.write(encodeWsFrame({ opcode: WS_OPCODE_TEXT, payload: Buffer.from("hello"), masked: true }));
        sock.write(encodeWsFrame({ opcode: WS_OPCODE_BINARY, payload: Buffer.from([1, 2, 3]), masked: true }));
        if (leftover.length > 0) {
          for (const evt of decoder.push(leftover)) {
            if (evt.type === "message") msgs.push(evt);
          }
        }
        return;
      }
      for (const evt of decoder.push(chunk)) {
        if (evt.type === "message") {
          msgs.push(evt);
          if (msgs.length === 2) {
            resolve(msgs);
          }
        }
      }
    });
  });
  sock.destroy();

  assert.equal(received[0].binary, false);
  assert.equal(received[0].data.toString("utf8"), "gw:hello");
  assert.equal(received[1].binary, true);
  assert.deepEqual(received[1].data, Buffer.from([0x67, 0x77, 0x3a, 1, 2, 3]));
  assert.equal(mock.getHandshakeCount(), 2);
});
