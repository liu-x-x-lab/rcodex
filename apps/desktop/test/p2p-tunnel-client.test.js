import assert from "node:assert/strict";
import {
  createECDH,
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
} from "node:crypto";
import dgram from "node:dgram";
import http from "node:http";
import net from "node:net";
import test from "node:test";
import { P2pTunnelClient } from "../src/p2p-tunnel-client.js";
import {
  buildEnvelopeAad,
  buildHandshakeTranscript,
  computeE2eeSafetyNumber,
  decryptAesGcmPayload,
  deriveSessionKeys,
  encryptAesGcmPayload,
  ReplayWindow64,
} from "../src/relay-e2ee-client.js";
import {
  P2P_TUNNEL_FLAG_C2G,
  P2P_TUNNEL_FLAG_G2C,
  P2P_TUNNEL_MAX_STREAM_DATA_BYTES,
  P2pTunnelFrameType,
  ReplayWindow256,
  decodeTunnelFrame,
  deriveTunnelSessionKeys,
  deriveX25519SharedSecret,
  encodeTunnelFrame,
  generateX25519KeyPair,
  openTunnelPacket,
  parseTunnelPacketHeader,
  parseX25519PublicKeyB64,
  sealTunnelPacket,
} from "../src/p2p-tunnel-protocol.js";

async function waitUntil(predicate, timeoutMs = 4000, label = "condition") {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.fail(`等待超时: ${label}`);
}

/**
 * 模拟 Gateway RUDP-Mux v1 服务端会话（支持故意丢 HELLO_ACK、乱序/丢包与后端 TCP 转发）。
 */
function createMockGatewayUdpPeer({ targetPort, dropFirstHelloAck = false, dropOneG2cData = false }) {
  const gwKeys = generateX25519KeyPair();
  const socket = dgram.createSocket("udp4");
  let sessionId = "";
  let sessionIdBuf = Buffer.alloc(8);
  let keys;
  let replay = new ReplayWindow256();
  let g2cSeq = 1n;
  let peerAddress = "";
  let peerPort = 0;
  let droppedHelloAck = false;
  let droppedG2cData = false;
  let dropPing = false;
  let closed = false;
  const goaways = [];
  const streams = new Map();

  const sendFrame = (frame, addr = peerAddress, port = peerPort) => {
    if (closed || !addr || !port) return;
    if (dropOneG2cData && !droppedG2cData && frame.type === P2pTunnelFrameType.STREAM_DATA) {
      droppedG2cData = true;
      return;
    }
    const packet = sealTunnelPacket({
      key: keys.g2cKey,
      ivSalt: keys.g2cIvSalt,
      flags: P2P_TUNNEL_FLAG_G2C,
      sessionIdBuf,
      packetSeq: g2cSeq++,
      plaintext: encodeTunnelFrame(frame),
    });
    socket.send(packet, port, addr);
  };

  socket.on("message", (raw, rinfo) => {
    if (!keys) return;
    const parsed = parseTunnelPacketHeader(raw);
    if (!parsed || parsed.flags !== P2P_TUNNEL_FLAG_C2G || parsed.sessionIdHex !== sessionId) {
      return;
    }
    if (!replay.check(parsed.packetSeq)) return;
    const plaintext = openTunnelPacket({ key: keys.c2gKey, ivSalt: keys.c2gIvSalt, parsed });
    if (!plaintext) return;
    replay.commit(parsed.packetSeq);

    const frame = decodeTunnelFrame(plaintext);
    if (!frame) return;
    peerAddress = rinfo.address;
    peerPort = rinfo.port;

    if (frame.type === P2pTunnelFrameType.HELLO) {
      if (dropFirstHelloAck && !droppedHelloAck) {
        droppedHelloAck = true;
        return;
      }
      sendFrame({ type: P2pTunnelFrameType.HELLO_ACK, echoTsMs: frame.tsMs });
      return;
    }

    if (frame.type === P2pTunnelFrameType.PING) {
      if (!dropPing) {
        sendFrame({ type: P2pTunnelFrameType.PONG, echoTsMs: frame.tsMs });
      }
      return;
    }

    if (frame.type === P2pTunnelFrameType.GOAWAY) {
      goaways.push(frame.reasonCode);
      return;
    }

    if (frame.type === P2pTunnelFrameType.STREAM_OPEN) {
      if (streams.has(frame.streamId)) {
        const existing = streams.get(frame.streamId);
        sendFrame({
          type: P2pTunnelFrameType.STREAM_ACK,
          streamId: frame.streamId,
          ackSeq: existing.recvNextSeq,
          sackMask: 0,
          recvWindowBytes: 72_960,
        });
        return;
      }
      const tcpSocket = net.createConnection({ host: "127.0.0.1", port: targetPort });
      const st = {
        streamId: frame.streamId,
        tcpSocket,
        recvNextSeq: 1,
        recvOoo: new Map(),
        sendNextSeq: 1,
        sendUnacked: new Map(),
      };
      streams.set(frame.streamId, st);

      tcpSocket.on("data", (chunk) => {
        for (let off = 0; off < chunk.length; off += P2P_TUNNEL_MAX_STREAM_DATA_BYTES) {
          const slice = Buffer.from(
            chunk.subarray(off, Math.min(chunk.length, off + P2P_TUNNEL_MAX_STREAM_DATA_BYTES)),
          );
          const seq = st.sendNextSeq++;
          const dataFrame = {
            type: P2pTunnelFrameType.STREAM_DATA,
            streamId: st.streamId,
            streamSeq: seq,
            data: slice,
          };
          st.sendUnacked.set(seq, dataFrame);
          sendFrame(dataFrame);
        }
      });
      tcpSocket.on("end", () => {
        const seq = st.sendNextSeq++;
        const finFrame = { type: P2pTunnelFrameType.STREAM_FIN, streamId: st.streamId, streamSeq: seq };
        st.sendUnacked.set(seq, finFrame);
        sendFrame(finFrame);
      });
      tcpSocket.on("error", () => {});

      sendFrame({
        type: P2pTunnelFrameType.STREAM_ACK,
        streamId: frame.streamId,
        ackSeq: 1,
        sackMask: 0,
        recvWindowBytes: 72_960,
      });
      return;
    }

    if (frame.type === P2pTunnelFrameType.STREAM_DATA) {
      const st = streams.get(frame.streamId);
      if (!st) return;
      if (frame.streamSeq === st.recvNextSeq) {
        st.tcpSocket.write(frame.data);
        st.recvNextSeq += 1;
        while (st.recvOoo.has(st.recvNextSeq)) {
          const next = st.recvOoo.get(st.recvNextSeq);
          st.recvOoo.delete(st.recvNextSeq);
          st.recvNextSeq += 1;
          if (next.type === "data") st.tcpSocket.write(next.data);
          else st.tcpSocket.end();
        }
      } else if (frame.streamSeq > st.recvNextSeq) {
        st.recvOoo.set(frame.streamSeq, { type: "data", data: frame.data });
      }
      sendFrame({
        type: P2pTunnelFrameType.STREAM_ACK,
        streamId: frame.streamId,
        ackSeq: st.recvNextSeq,
        sackMask: 0,
        recvWindowBytes: 72_960,
      });
      return;
    }

    if (frame.type === P2pTunnelFrameType.STREAM_FIN) {
      const st = streams.get(frame.streamId);
      if (!st) return;
      if (frame.streamSeq === st.recvNextSeq) {
        st.recvNextSeq += 1;
        st.tcpSocket.end();
      } else if (frame.streamSeq > st.recvNextSeq) {
        st.recvOoo.set(frame.streamSeq, { type: "fin" });
      }
      sendFrame({
        type: P2pTunnelFrameType.STREAM_ACK,
        streamId: frame.streamId,
        ackSeq: st.recvNextSeq,
        sackMask: 0,
        recvWindowBytes: 72_960,
      });
      return;
    }

    if (frame.type === P2pTunnelFrameType.STREAM_ACK) {
      const st = streams.get(frame.streamId);
      if (!st) return;
      for (const seq of [...st.sendUnacked.keys()]) {
        if (seq < frame.ackSeq) {
          st.sendUnacked.delete(seq);
        }
      }
      // 简单重传首个缺失帧以响应客户端 SACK/ACK
      if (st.sendUnacked.has(frame.ackSeq)) {
        sendFrame(st.sendUnacked.get(frame.ackSeq));
      }
    }
  });

  return {
    async start() {
      await new Promise((resolve) => socket.bind(0, "127.0.0.1", resolve));
      return socket.address().port;
    },
    acceptOffer(clientPublicKeyB64) {
      sessionId = randomBytes(8).toString("hex");
      sessionIdBuf = Buffer.from(sessionId, "hex");
      replay = new ReplayWindow256();
      g2cSeq = 1n;
      const secret = deriveX25519SharedSecret(
        gwKeys.privateKey,
        parseX25519PublicKeyB64(clientPublicKeyB64),
      );
      keys = deriveTunnelSessionKeys(secret, sessionId);
      return {
        sessionId,
        gatewayPublicKeyB64: gwKeys.publicKeyB64,
        expiresAt: Date.now() + 3600_000,
        keepaliveIntervalMs: 15_000,
        idleTimeoutMs: 120_000,
        natType: "cone",
        gatewayCandidates: [
          { ip: "127.0.0.1", port: socket.address().port, family: "ipv4", type: "host" },
        ],
      };
    },
    sendHelloTo(clientPort) {
      sendFrame({ type: P2pTunnelFrameType.HELLO, tsMs: 100 }, "127.0.0.1", clientPort);
    },
    setDropPing(v) {
      dropPing = v;
    },
    get goaways() {
      return goaways;
    },
    async close() {
      closed = true;
      for (const st of streams.values()) st.tcpSocket.destroy();
      streams.clear();
      await new Promise((resolve) => socket.close(() => resolve()));
    },
  };
}

test("P2pTunnelClient：打洞（HELLO_ACK 丢包后 PING 防半开）、丢包下 HTTP/SSE/WS 回环、replaceSessionId 与 fastProbe", async (t) => {
  const httpServer = http.createServer((req, res) => {
    if (req.url === "/big") {
      const payload = Buffer.alloc(16_000, 0x4d);
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(payload.length) });
      res.end(payload);
      return;
    }
    if (req.url === "/sse") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.write("data: first\n\n");
      setTimeout(() => {
        res.write("data: second\n\n");
        res.end();
      }, 40);
      return;
    }
    res.writeHead(200);
    res.end("ok");
  });

  // 纯 Node 原生 RFC 6455 WebSocket echo，零外部依赖
  httpServer.on("upgrade", (req, socket) => {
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
        const textBuf = Buffer.alloc(len);
        for (let i = 0; i < len; i += 1) textBuf[i] = buf[6 + i] ^ mask[i % 4];
        const reply = Buffer.from(`ws:${textBuf.toString("utf8")}`, "utf8");
        const out = Buffer.alloc(2 + reply.length);
        out[0] = 0x81;
        out[1] = reply.length;
        reply.copy(out, 2);
        socket.write(out);
      }
    });
  });

  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const targetPort = httpServer.address().port;
  t.after(
    () =>
      new Promise((resolve) => {
        httpServer.closeAllConnections?.();
        httpServer.close(() => resolve());
      }),
  );

  const peer = createMockGatewayUdpPeer({
    targetPort,
    dropFirstHelloAck: true,
    dropOneG2cData: true,
  });
  await peer.start();
  t.after(() => peer.close());

  const offerRequests = [];
  const offerSessionIds = [];
  const deletePaths = [];
  const helloTimers = new Set();
  t.after(() => {
    for (const timer of helloTimers) clearTimeout(timer);
    helloTimers.clear();
  });
  const client = new P2pTunnelClient({
    gatewayId: "gw-0123456789abcdef",
    relayOrigin: "https://relay.rcodex.org/gw-0123456789abcdef",
    stunServers: [],
    stunTimeoutMs: 100,
    punchIntervalMs: 30,
    offerTimeoutMs: 2000,
    initialRtoMs: 60,
    minRtoMs: 50,
    fastProbeTimeoutMs: 120,
    reconnectDelaysMs: [50, 100],
    networkInterfacesFn: () => ({
      lo0: [{ address: "127.0.0.1", family: "IPv4", internal: false }],
    }),
    controlFetch: async (urlStr, opts) => {
      if (opts.method === "POST") {
        const parsed = JSON.parse(opts.body);
        offerRequests.push(parsed);
        const offer = peer.acceptOffer(parsed.clientPublicKeyB64);
        offerSessionIds.push(offer.sessionId);
        // 触发 Gateway 主动发 HELLO 测试服务端→客户端路径与客户端 HELLO_ACK+PING
        const helloTimer = setTimeout(() => {
          helloTimers.delete(helloTimer);
          peer.sendHelloTo(parsed.clientCandidates[0].port);
        }, 20);
        helloTimers.add(helloTimer);
        return { status: 200, json: offer };
      }
      if (opts.method === "DELETE") {
        deletePaths.push(new URL(urlStr).pathname);
        return { status: 200, json: { ok: true } };
      }
      return { status: 404 };
    },
  });
  t.after(() => client.close());

  client.setAuthToken("secret-token-should-not-leak");
  await waitUntil(() => client.getSnapshot().state === "connected", 3000, "client connected");
  const tunnelPort = client.tunnelPort;
  assert.ok(tunnelPort > 0);

  // 1) 大报文（触发丢包 + ARQ + flush+end 防截断）
  const bigRes = await fetch(`http://127.0.0.1:${tunnelPort}/big`);
  const bigBuf = Buffer.from(await bigRes.arrayBuffer());
  assert.equal(bigBuf.length, 16_000);
  assert.ok(bigBuf.every((b) => b === 0x4d));

  // 2) SSE 流式透传
  const sseRes = await fetch(`http://127.0.0.1:${tunnelPort}/sse`);
  const sseText = await sseRes.text();
  assert.match(sseText, /data: first/);
  assert.match(sseText, /data: second/);

  // 3) WebSocket Upgrade + 收发
  const wsSocket = net.connect({ host: "127.0.0.1", port: tunnelPort });
  const wsEcho = await new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    let upgraded = false;
    wsSocket.on("error", reject);
    wsSocket.on("connect", () => {
      const key = randomBytes(16).toString("base64");
      wsSocket.write(
        "GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
        + `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    wsSocket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded && buffer.toString("utf8").includes("\r\n\r\n")) {
        upgraded = true;
        const msg = Buffer.from("ping", "utf8");
        const mask = Buffer.from([1, 2, 3, 4]);
        const frame = Buffer.alloc(6 + msg.length);
        frame[0] = 0x81;
        frame[1] = 0x80 | msg.length;
        mask.copy(frame, 2);
        for (let i = 0; i < msg.length; i += 1) frame[6 + i] = msg[i] ^ mask[i % 4];
        wsSocket.write(frame);
        return;
      }
      if (buffer.toString("utf8").includes("ws:ping")) {
        resolve("ws:ping");
      }
    });
  });
  assert.equal(wsEcho, "ws:ping");
  wsSocket.destroy();

  // 4) fastProbe 超时触发断开并带 replaceSessionId 重连
  assert.equal(await client.fastProbe(), true);
  peer.setDropPing(true);
  assert.equal(await client.fastProbe(), false);
  peer.setDropPing(false);

  await waitUntil(() => offerRequests.length >= 2 && client.getSnapshot().state === "connected", 4000, "reconnected");
  assert.equal(offerRequests[1].replaceSessionId, offerSessionIds[0]);

  // 5) close() 发 GOAWAY 并调 DELETE
  await client.close("test_done");
  await waitUntil(() => peer.goaways.length > 0 && deletePaths.length > 0, 2000, "goaway and delete");
  assert.match(deletePaths[0], /^\/gw-0123456789abcdef\/p2p\/tunnel\/[0-9a-f]{16}$/);
});

test("P2pTunnelClient：Relay 强制 E2EE 返回 426 时自动握手并经 /e2ee/rpc 完成 Offer 与 DELETE", async (t) => {
  const gatewayId = "gw-e2ee0123456789ab";
  const httpTarget = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, path: req.url }));
  });
  await new Promise((resolve) => httpTarget.listen(0, "127.0.0.1", resolve));
  const targetPort = httpTarget.address().port;
  t.after(() => new Promise((resolve) => httpTarget.close(resolve)));

  const peer = createMockGatewayUdpPeer({ targetPort });
  await peer.start();
  t.after(() => peer.close());

  const idPair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = idPair.publicKey.export({ format: "jwk" });
  const pad32 = (b) => (b.length === 32 ? b : Buffer.concat([Buffer.alloc(32 - b.length), b]));
  const identityPub = Buffer.concat([
    Buffer.from([0x04]),
    pad32(Buffer.from(jwk.x, "base64url")),
    pad32(Buffer.from(jwk.y, "base64url")),
  ]).toString("base64url");

  const sessions = new Map();
  const seenOuterRoutes = [];
  const innerRoutes = [];

  const relayServer = http.createServer(async (req, res) => {
    seenOuterRoutes.push(`${req.method} ${req.url}`);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString("utf8");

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
      innerRoutes.push(`${inner.method} ${inner.path}`);
      let innerStatus = 404;
      let innerBody = {};
      if (inner.method === "POST" && inner.path === "/p2p/tunnel/offer") {
        const parsedOffer = JSON.parse(Buffer.from(inner.bodyBase64, "base64").toString("utf8"));
        innerStatus = 200;
        innerBody = peer.acceptOffer(parsedOffer.clientPublicKeyB64);
      } else if (inner.method === "DELETE" && inner.path.startsWith("/p2p/tunnel/")) {
        innerStatus = 200;
        innerBody = { ok: true };
      }

      sess.resSeq += 1;
      const resPlain = Buffer.from(
        JSON.stringify({
          statusCode: innerStatus,
          headers: { "content-type": "application/json" },
          bodyBase64: Buffer.from(JSON.stringify(innerBody), "utf8").toString("base64"),
        }),
        "utf8",
      );
      const resCipher = encryptAesGcmPayload({
        key: sess.keys.g2cKey,
        ivSalt: sess.keys.g2cIvSalt,
        seq: sess.resSeq,
        aad: buildEnvelopeAad({ kind: "rpc-res", gatewayId, sessionId: env.sessionId, seq: sess.resSeq }),
        plaintext: resPlain,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        version: 1,
        sessionId: env.sessionId,
        seq: sess.resSeq,
        ciphertextBase64: resCipher.toString("base64"),
      }));
      return;
    }

    res.writeHead(426, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "relay_e2ee_required" }));
  });

  await new Promise((resolve) => relayServer.listen(0, "127.0.0.1", resolve));
  const relayPort = relayServer.address().port;
  t.after(() => new Promise((resolve) => relayServer.close(resolve)));

  const client = new P2pTunnelClient({
    gatewayId,
    relayOrigin: `http://127.0.0.1:${relayPort}/${gatewayId}`,
    stunServers: [],
    stunTimeoutMs: 150,
    stunGraceMs: 50,
    offerTimeoutMs: 1500,
    punchIntervalMs: 30,
  });
  t.after(() => client.close());

  client.setAuthToken("e2ee-p2p-token");
  await waitUntil(() => client.getSnapshot().state === "connected", 3000, "p2p connected over e2ee relay");

  const res = await fetch(`http://127.0.0.1:${client.tunnelPort}/hello-p2p`);
  assert.deepEqual(await res.json(), { ok: true, path: "/hello-p2p" });

  await client.close("done");
  await waitUntil(() => innerRoutes.some((r) => r.startsWith("DELETE /p2p/tunnel/")), 2000, "encrypted delete");

  assert.equal(seenOuterRoutes[0], `POST /${gatewayId}/p2p/tunnel/offer`);
  assert.equal(seenOuterRoutes[1], `POST /${gatewayId}/e2ee/handshake`);
  assert.equal(seenOuterRoutes[2], `POST /${gatewayId}/e2ee/rpc`);
  assert.equal(seenOuterRoutes[3], `POST /${gatewayId}/e2ee/rpc`);
  assert.equal(innerRoutes[0], "POST /p2p/tunnel/offer");
  assert.match(innerRoutes[1], /^DELETE \/p2p\/tunnel\/[0-9a-f]{16}$/);
});
