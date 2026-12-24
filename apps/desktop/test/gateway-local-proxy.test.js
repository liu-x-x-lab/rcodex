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
import { GatewayLocalProxy } from "../src/gateway-local-proxy.js";
import {
  buildEnvelopeAad,
  buildHandshakeTranscript,
  computeE2eeSafetyNumber,
  decryptAesGcmPayload,
  deriveSessionKeys,
  deriveWsStreamKeys,
  encryptAesGcmPayload,
  ReplayWindow64,
} from "../src/relay-e2ee-client.js";
import {
  computeWebSocketAccept,
  encodeWsClosePayload,
  encodeWsFrame,
  WS_OPCODE_CLOSE,
  WS_OPCODE_TEXT,
  WsFrameDecoder,
} from "../src/relay-ws-codec.js";

function attachEchoWebSocketServer(server, expectedPath) {
  const upgradeSockets = new Set();
  server.on("upgrade", (req, socket) => {
    if (expectedPath && req.url !== expectedPath) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    upgradeSockets.add(socket);
    socket.on("close", () => upgradeSockets.delete(socket));
    socket.on("end", () => {
      if (!socket.destroyed) socket.end();
    });
    socket.on("error", () => {});
    const key = req.headers["sec-websocket-key"];
    const accept = createHash("sha1")
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.on("data", (buf) => {
      if (buf.length >= 6 && (buf[0] & 0x0f) === 0x01) {
        const len = buf[1] & 0x7f;
        const mask = buf.subarray(2, 6);
        const text = Buffer.alloc(len);
        for (let i = 0; i < len; i += 1) text[i] = buf[6 + i] ^ mask[i % 4];
        const reply = Buffer.from(`echo:${text.toString("utf8")}`, "utf8");
        const out = Buffer.alloc(2 + reply.length);
        out[0] = 0x81;
        out[1] = reply.length;
        reply.copy(out, 2);
        socket.write(out);
      }
    });
  });
  return () => {
    for (const s of upgradeSockets) {
      if (!s.destroyed) s.destroy();
    }
    upgradeSockets.clear();
  };
}

test("GatewayLocalProxy 端口回退、幂等启动与未注册 /gw-* 403 拦截", async (t) => {
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, "127.0.0.1", resolve));
  const blockedPort = blocker.address().port;
  t.after(() => new Promise((resolve) => blocker.close(() => resolve())));

  const proxy = new GatewayLocalProxy({
    preferredPorts: [blockedPort, 0],
    relayHost: "127.0.0.1",
  });
  t.after(() => proxy.close());

  const first = await proxy.start();
  const second = await proxy.start();
  assert.equal(first.port, second.port);
  assert.notEqual(first.port, blockedPort);
  assert.equal(proxy.port, first.port);

  const gwUrl = proxy.registerRelayGateway("http://127.0.0.1/gw-0123456789abcdef");
  assert.equal(gwUrl, `${first.baseOrigin}/gw-0123456789abcdef`);

  const unregisteredRes = await fetch(`${first.baseOrigin}/gw-fedcba9876543210/console`);
  assert.equal(unregisteredRes.status, 403);

  const rootRes = await fetch(`${first.baseOrigin}/unknown`);
  assert.equal(rootRes.status, 403);
});

test("GatewayLocalProxy：Token 嗅探、SSE 零缓冲、WS 转发与 P2P→Relay 故障秒切", async (t) => {
  const gatewayId = "gw-0123456789abcdef";
  const relayPaths = [];
  const p2pPaths = [];
  const relayProxyMarkers = [];
  const p2pProxyMarkers = [];

  // Mock Relay HTTP+WS 服务端（保留 /gw-<id> 前缀）
  const relayServer = http.createServer((req, res) => {
    relayPaths.push(req.url);
    relayProxyMarkers.push(req.headers["x-rcodex-desktop-proxy"]);
    if (req.url === `/${gatewayId}/auth/login`) {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, token: "login-token-123" }));
      return;
    }
    if (req.url === `/${gatewayId}/sessions`) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ via: "relay" }));
      return;
    }
    if (req.url === `/${gatewayId}/sse`) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.write("data: chunk1\n\n");
      setTimeout(() => {
        res.write("data: chunk2\n\n");
        res.end();
      }, 150);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const closeRelayWs = attachEchoWebSocketServer(relayServer, `/${gatewayId}/ws`);
  await new Promise((resolve) => relayServer.listen(0, "127.0.0.1", resolve));
  const relayPort = relayServer.address().port;
  t.after(
    () =>
      new Promise((resolve) => {
        closeRelayWs();
        relayServer.closeAllConnections?.();
        relayServer.close(() => resolve());
      }),
  );

  // Mock P2P 本地隧道转发口（剥离 /gw-<id> 前缀）
  const p2pTargetServer = http.createServer((req, res) => {
    p2pPaths.push(req.url);
    p2pProxyMarkers.push(req.headers["x-rcodex-desktop-proxy"]);
    if (req.url === "/sessions") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ via: "p2p" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const closeP2pWs = attachEchoWebSocketServer(p2pTargetServer, "/ws");
  await new Promise((resolve) => p2pTargetServer.listen(0, "127.0.0.1", resolve));
  const p2pTargetPort = p2pTargetServer.address().port;
  t.after(
    () =>
      new Promise((resolve) => {
        closeP2pWs();
        p2pTargetServer.closeAllConnections?.();
        p2pTargetServer.close(() => resolve());
      }),
  );

  // 构造可控 Stub TunnelClient
  const sniffedTokens = [];
  let stubTunnelPort = null;
  let stubState = "disconnected";
  let fastProbeCount = 0;
  let reconnectCount = 0;
  let clearedCount = 0;

  const proxy = new GatewayLocalProxy({
    preferredPorts: [0],
    relayHost: "127.0.0.1",
    createTunnelClient: ({ gatewayId: id, onStateChange }) => ({
      get tunnelPort() {
        return stubTunnelPort;
      },
      getSnapshot() {
        return {
          gatewayId: id,
          state: stubState,
          peerFamily: stubState === "connected" ? "ipv6" : null,
          rttMs: stubState === "connected" ? 18 : null,
          activeStreams: 0,
          hasAuthToken: sniffedTokens.length > 0,
          lastError: null,
        };
      },
      setAuthToken(token) {
        sniffedTokens.push(token);
        onStateChange(this.getSnapshot());
      },
      clearAuthToken() {
        clearedCount += 1;
        stubTunnelPort = null;
        stubState = "disconnected";
      },
      async reconnectNow() {
        reconnectCount += 1;
      },
      async fastProbe() {
        fastProbeCount += 1;
        return false;
      },
      async close() {
        stubTunnelPort = null;
        stubState = "disconnected";
      },
    }),
  });
  t.after(() => proxy.close());

  const { baseOrigin } = await proxy.start();
  const proxyPrefix = proxy.registerRelayGateway(`http://127.0.0.1:${relayPort}/${gatewayId}`);

  // 1) 未连 P2P 时走 Relay，且自动从 /auth/login 嗅探 token
  const loginRes = await fetch(`${proxyPrefix}/auth/login`, {
    method: "POST",
    headers: { "X-RCodex-Desktop-Proxy": "0" },
  });
  assert.equal(loginRes.status, 200);
  await loginRes.text();
  assert.equal(sniffedTokens[0], "login-token-123");
  assert.equal(relayProxyMarkers[0], "1");

  // 2) SSE 零缓冲：首块应在远端关闭前（<100ms）到达客户端
  const sseStart = Date.now();
  const sseRes = await fetch(`${proxyPrefix}/sse`);
  const reader = sseRes.body.getReader();
  const firstChunk = await reader.read();
  const firstElapsed = Date.now() - sseStart;
  assert.ok(firstElapsed < 120, `SSE 首包被缓冲，耗时 ${firstElapsed}ms`);
  assert.match(Buffer.from(firstChunk.value).toString("utf8"), /data: chunk1/);
  await reader.cancel();

  // 3) P2P 连通后自动切至 P2P（剥离 /gw-<id> 前缀），并嗅探 Bearer Header
  stubTunnelPort = p2pTargetPort;
  stubState = "connected";
  const p2pRes = await fetch(`${proxyPrefix}/sessions`, {
    headers: { authorization: "Bearer header-token-456" },
  });
  assert.deepEqual(await p2pRes.json(), { via: "p2p" });
  assert.equal(p2pPaths[0], "/sessions");
  assert.equal(p2pProxyMarkers[0], "1");
  assert.equal(sniffedTokens[1], "header-token-456");

  // 4) WebSocket Upgrade 经 P2P 通道成功回环
  const wsOverP2p = net.connect({ host: "127.0.0.1", port: proxy.port });
  const wsReply = await new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    let upgraded = false;
    wsOverP2p.on("error", reject);
    wsOverP2p.on("connect", () => {
      const key = randomBytes(16).toString("base64");
      wsOverP2p.write(
        `GET /${gatewayId}/ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
        + `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    wsOverP2p.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded && buf.toString("utf8").includes("\r\n\r\n")) {
        upgraded = true;
        const msg = Buffer.from("hi", "utf8");
        const mask = Buffer.from([1, 2, 3, 4]);
        const frame = Buffer.alloc(6 + msg.length);
        frame[0] = 0x81;
        frame[1] = 0x80 | msg.length;
        mask.copy(frame, 2);
        for (let i = 0; i < msg.length; i += 1) frame[6 + i] = msg[i] ^ mask[i % 4];
        wsOverP2p.write(frame);
        return;
      }
      if (buf.toString("utf8").includes("echo:hi")) {
        resolve("echo:hi");
      }
    });
  });
  assert.equal(wsReply, "echo:hi");
  wsOverP2p.destroy();

  // 5) P2P 隧道端口突然不可达（拒绝连接），请求在响应头未发出前自动秒切 Relay 重试一次并触发 fastProbe
  await new Promise((resolve) => {
    closeP2pWs();
    p2pTargetServer.closeAllConnections?.();
    p2pTargetServer.close(resolve);
  });
  const failoverRes = await fetch(`${proxyPrefix}/sessions`);
  assert.equal(failoverRes.status, 200);
  assert.deepEqual(await failoverRes.json(), { via: "relay" });
  assert.ok(relayPaths.includes(`/${gatewayId}/sessions`));
  assert.equal(fastProbeCount, 1);

  // 6) reconnectP2p / disconnectGateway
  await proxy.reconnectP2p(gatewayId);
  assert.equal(reconnectCount, 1);
  await proxy.disconnectGateway(gatewayId);
  assert.equal(clearedCount, 1);
  assert.equal(proxy.getSnapshot(gatewayId).state, "disconnected");
  assert.ok(baseOrigin.startsWith("http://127.0.0.1:"));
});

test("GatewayLocalProxy：Relay 强制 E2EE 时透明切换 /e2ee/rpc 与 /e2ee/ws，且显式 /e2ee/* 直通 Relay", async (t) => {
  const gatewayId = "gw-e2ee000011112222";
  const idPair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = idPair.publicKey.export({ format: "jwk" });
  const pad32 = (b) => (b.length === 32 ? b : Buffer.concat([Buffer.alloc(32 - b.length), b]));
  const identityPub = Buffer.concat([
    Buffer.from([0x04]),
    pad32(Buffer.from(jwk.x, "base64url")),
    pad32(Buffer.from(jwk.y, "base64url")),
  ]).toString("base64url");

  const sessions = new Map();
  const wsSockets = new Set();
  const seenOuterPaths = [];
  const p2pSeenPaths = [];
  const sniffedTokens = [];
  let stubTunnelPort = null;

  const relayServer = http.createServer(async (req, res) => {
    seenOuterPaths.push(`${req.method} ${req.url}`);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString("utf8");

    if (req.url === `/${gatewayId}/console`) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<html>console</html>");
      return;
    }

    if (req.url === `/${gatewayId}/e2ee/handshake` && req.method === "POST") {
      const body = JSON.parse(bodyText);
      const clientNonceBytes = Buffer.from(body.clientNonce, "base64url");
      const serverNonceBytes = randomBytes(16);
      const serverNonce = serverNonceBytes.toString("base64url");
      const ecdh = createECDH("prime256v1");
      ecdh.generateKeys();
      const sharedSecret = ecdh.computeSecret(Buffer.from(body.clientEphemeralPub, "base64url"));
      const serverEphemeralPub = ecdh.getPublicKey().toString("base64url");
      const sessionId = randomBytes(16).toString("hex");
      const keys = deriveSessionKeys({
        sharedSecret,
        clientNonceBytes,
        serverNonceBytes,
        gatewayId,
        sessionId,
      });
      const signature = cryptoSign(
        "sha256",
        buildHandshakeTranscript({
          gatewayId,
          sessionId,
          clientEphemeralPub: body.clientEphemeralPub,
          clientNonce: body.clientNonce,
          serverEphemeralPub,
          serverNonce,
        }),
        { key: idPair.privateKey, dsaEncoding: "ieee-p1363" },
      ).toString("base64url");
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
      const env = JSON.parse(bodyText);
      const sess = sessions.get(env.sessionId);
      assert.ok(sess && sess.reqWindow.commit(env.seq));
      const inner = JSON.parse(
        decryptAesGcmPayload({
          key: sess.keys.c2gKey,
          ivSalt: sess.keys.c2gIvSalt,
          seq: env.seq,
          aad: buildEnvelopeAad({ kind: "rpc-req", gatewayId, sessionId: env.sessionId, seq: env.seq }),
          ciphertextWithTag: Buffer.from(env.ciphertextBase64, "base64"),
        }).toString("utf8"),
      );
      let innerStatus = 200;
      let innerBody = {};
      if (inner.method === "POST" && inner.path === "/auth/login") {
        assert.equal(inner.headers["x-rcodex-desktop-proxy"], "1");
        innerBody = { ok: true, token: "e2ee-sniffed-token" };
      } else if (inner.method === "GET" && inner.path === "/sessions") {
        innerBody = { via: "relay-e2ee", auth: inner.headers.authorization || "" };
      } else {
        innerStatus = 404;
      }

      sess.resSeq += 1;
      const cipher = encryptAesGcmPayload({
        key: sess.keys.g2cKey,
        ivSalt: sess.keys.g2cIvSalt,
        seq: sess.resSeq,
        aad: buildEnvelopeAad({ kind: "rpc-res", gatewayId, sessionId: env.sessionId, seq: sess.resSeq }),
        plaintext: Buffer.from(
          JSON.stringify({
            statusCode: innerStatus,
            headers: { "content-type": "application/json" },
            bodyBase64: Buffer.from(JSON.stringify(innerBody), "utf8").toString("base64"),
          }),
          "utf8",
        ),
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        version: 1,
        sessionId: env.sessionId,
        seq: sess.resSeq,
        ciphertextBase64: cipher.toString("base64"),
      }));
      return;
    }

    res.writeHead(426, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "relay_e2ee_required", message: "当前 Relay 已启用端到端加密，请升级客户端后重试。" }));
  });

  relayServer.on("upgrade", (req, socket) => {
    seenOuterPaths.push(`WS ${req.url}`);
    wsSockets.add(socket);
    socket.on("close", () => wsSockets.delete(socket));
    socket.on("error", () => {});
    const parsed = new URL(req.url, "http://127.0.0.1");
    const accept = computeWebSocketAccept(req.headers["sec-websocket-key"]);
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    if (parsed.pathname !== `/${gatewayId}/e2ee/ws`) {
      socket.write(encodeWsFrame({
        opcode: WS_OPCODE_CLOSE,
        payload: encodeWsClosePayload(4426, "relay_e2ee_required"),
        masked: false,
      }));
      socket.end();
      return;
    }
    const sessionId = parsed.searchParams.get("sessionId") || "";
    const streamNonce = parsed.searchParams.get("streamNonce") || "";
    const sess = sessions.get(sessionId);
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
        aad: buildEnvelopeAad({ kind: "ws-g2c", gatewayId, sessionId, streamNonce, seq: outSeq }),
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
        const msg = JSON.parse(
          decryptAesGcmPayload({
            key: streamKeys.c2gKey,
            ivSalt: streamKeys.c2gIvSalt,
            seq: outer.seq,
            aad: buildEnvelopeAad({ kind: "ws-c2g", gatewayId, sessionId, streamNonce, seq: outer.seq }),
            ciphertextWithTag: Buffer.from(outer.ciphertextBase64, "base64"),
          }).toString("utf8"),
        );
        if (msg.type === "open") {
          sendEnc({ type: "ready" });
        } else if (msg.type === "data") {
          const text = Buffer.from(msg.dataBase64, "base64").toString("utf8");
          sendEnc({ type: "data", binary: false, dataBase64: Buffer.from(`e2ee-echo:${text}`).toString("base64") });
        }
      }
    });
  });

  await new Promise((resolve) => relayServer.listen(0, "127.0.0.1", resolve));
  const relayPort = relayServer.address().port;
  t.after(
    () =>
      new Promise((resolve) => {
        for (const s of wsSockets) s.destroy();
        wsSockets.clear();
        relayServer.closeAllConnections?.();
        relayServer.close(resolve);
      }),
  );

  // Mock P2P 服务：用于验证显式 /e2ee/* 不误进 P2P，且 P2P 直连仍保持原生 SSE 流式透传
  const p2pServer = http.createServer((req, res) => {
    p2pSeenPaths.push(req.url);
    if (req.url === "/sse-p2p") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.write("data: p2p-sse-chunk\n\n");
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => p2pServer.listen(0, "127.0.0.1", resolve));
  const p2pPort = p2pServer.address().port;
  t.after(
    () =>
      new Promise((resolve) => {
        p2pServer.closeAllConnections?.();
        p2pServer.close(resolve);
      }),
  );

  const proxy = new GatewayLocalProxy({
    preferredPorts: [0],
    relayHost: "127.0.0.1",
    createTunnelClient: ({ gatewayId: id }) => ({
      get tunnelPort() {
        return stubTunnelPort;
      },
      getSnapshot: () => ({
        gatewayId: id,
        state: stubTunnelPort ? "connected" : "disconnected",
        peerFamily: null,
        rttMs: null,
        activeStreams: 0,
        hasAuthToken: sniffedTokens.length > 0,
        lastError: null,
      }),
      setAuthToken: (tok) => sniffedTokens.push(tok),
      clearAuthToken: () => {},
      reconnectNow: async () => {},
      fastProbe: async () => false,
      close: async () => {},
    }),
  });
  t.after(() => proxy.close());

  await proxy.start();
  const proxyPrefix = proxy.registerRelayGateway(`http://127.0.0.1:${relayPort}/${gatewayId}`);

  // 1) 白名单静态壳直出 Relay 200
  const consoleRes = await fetch(`${proxyPrefix}/console`);
  assert.equal(consoleRes.status, 200);
  await consoleRes.text();

  // 2) 冷启动 POST /auth/login 遇到 426 自动完成握手并经 /e2ee/rpc 返回 200 且嗅探 token
  const loginRes = await fetch(`${proxyPrefix}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "demo" }),
  });
  assert.equal(loginRes.status, 200);
  assert.deepEqual(await loginRes.json(), { ok: true, token: "e2ee-sniffed-token" });
  assert.equal(sniffedTokens[0], "e2ee-sniffed-token");
  assert.equal(proxy.getE2eeSnapshot(gatewayId).enabled, true);

  // 3) 后续业务 GET /sessions 直接走 /e2ee/rpc（不再产生明文请求）
  const sessRes = await fetch(`${proxyPrefix}/sessions`, {
    headers: { authorization: "Bearer header-tok" },
  });
  assert.equal(sessRes.status, 200);
  assert.deepEqual(await sessRes.json(), { via: "relay-e2ee", auth: "Bearer header-tok" });
  assert.equal(seenOuterPaths.includes(`GET /${gatewayId}/sessions`), false);

  // 4) 本地明文 WebSocket 通过 GatewayLocalProxy 自动桥接到 Relay /e2ee/ws
  const wsSock = net.connect({ host: "127.0.0.1", port: proxy.port });
  const wsReply = await new Promise((resolve, reject) => {
    let headerDone = false;
    let buf = Buffer.alloc(0);
    const decoder = new WsFrameDecoder({ expectMasked: false });
    wsSock.on("error", reject);
    wsSock.on("connect", () => {
      const key = randomBytes(16).toString("base64");
      wsSock.write(
        `GET /${gatewayId}/ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
        + `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    wsSock.on("data", (chunk) => {
      if (!headerDone) {
        buf = Buffer.concat([buf, chunk]);
        const idx = buf.indexOf("\r\n\r\n");
        if (idx < 0) return;
        headerDone = true;
        wsSock.write(encodeWsFrame({ opcode: WS_OPCODE_TEXT, payload: Buffer.from("ping-e2ee"), masked: true }));
        const leftover = buf.subarray(idx + 4);
        if (leftover.length > 0) {
          for (const evt of decoder.push(leftover)) {
            if (evt.type === "message") resolve(evt.data.toString("utf8"));
          }
        }
        return;
      }
      for (const evt of decoder.push(chunk)) {
        if (evt.type === "message") resolve(evt.data.toString("utf8"));
      }
    });
  });
  wsSock.destroy();
  assert.equal(wsReply, "e2ee-echo:ping-e2ee");

  // 4.5) Relay E2EE 兜底拦截 SSE (Accept: text/event-stream) 立即返回 406，不挂起 /e2ee/rpc
  const rpcCountBeforeSse = seenOuterPaths.filter((p) => p === `POST /${gatewayId}/e2ee/rpc`).length;
  const blockedSse = await fetch(`${proxyPrefix}/sse-events`, {
    headers: { accept: "text/event-stream" },
  });
  assert.equal(blockedSse.status, 406);
  const blockedSseBody = await blockedSse.json();
  assert.equal(blockedSseBody.error, "relay_e2ee_sse_unsupported");
  assert.equal(
    seenOuterPaths.filter((p) => p === `POST /${gatewayId}/e2ee/rpc`).length,
    rpcCountBeforeSse,
  );

  // 5) 即使 P2P 已连上，Console 显式发来的 /e2ee/handshake 也直接进 Relay 而不误走 P2P；
  //    同时 P2P 直连下的原生 SSE 流式透传保持不受影响
  stubTunnelPort = p2pPort;
  const p2pSse = await fetch(`${proxyPrefix}/sse-p2p`, {
    headers: { accept: "text/event-stream" },
  });
  assert.equal(p2pSse.status, 200);
  assert.match(await p2pSse.text(), /data: p2p-sse-chunk/);

  const directHandshake = await fetch(`${proxyPrefix}/e2ee/handshake`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: 1, clientEphemeralPub: identityPub, clientNonce: randomBytes(16).toString("base64url") }),
  });
  assert.equal(directHandshake.status, 200);
  await directHandshake.text();
  assert.deepEqual(p2pSeenPaths, ["/sse-p2p"]);
});

test("双地址固定入口切换上游并保留查询参数，清空局域网解除中继覆盖", async (t) => {
  const upstream = async (label) => {
    const server = http.createServer((req, res) => res.end(label + req.url));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    return `http://127.0.0.1:${server.address().port}`;
  };
  const origin = await upstream("primary");
  const lanOrigin = await upstream("lan");
  const proxy = new GatewayLocalProxy({
    preferredPorts: [0],
    createTunnelClient: () => ({
      tunnelPort: Number(new URL(origin).port),
      clearAuthToken() {},
      close: async () => {},
    }),
  });
  await proxy.start();
  t.after(() => proxy.close());
  const profile = { origin, lanOrigin, connectionMode: "auto" };
  const base = proxy.registerProfile(profile, true);
  const read = async () => (await fetch(base + "/healthz?q=1")).text();
  assert.equal(await read(), "lan/healthz?q=1");
  assert.equal(proxy.registerProfile(profile, false), base);
  assert.equal(await read(), "primary/healthz?q=1");
  const relay = "https://relay.rcodex.org/gw-1234567890abcdef";
  const relayBase = proxy.registerProfile({ ...profile, origin: relay }, true);
  assert.equal(await (await fetch(relayBase + "/healthz")).text(), "lan/healthz");
  assert.equal(proxy.registerRelayGateway(relay), relayBase);
  // 通过本地隧道检查清空后的去向，避免请求公网。
  assert.equal(await (await fetch(relayBase + "/healthz")).text(), "primary/healthz");
});
