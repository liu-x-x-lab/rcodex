import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey, hkdfSync, randomBytes } from "node:crypto";
import dgram from "node:dgram";
import { EventEmitter } from "node:events";
import http from "node:http";
import test from "node:test";
import { WebSocketServer } from "ws";
import { isStrictDirectLoopback } from "./gateway-loopback-origin.js";
import { buildStunBindingRequest } from "./p2p-probe.js";
import {
  P2pTunnelManager,
  P2pTunnelError,
  defaultP2pTunnelManager,
  parseP2pTunnelOfferRequest,
} from "./p2p-tunnel-manager.js";
import {
  ReplayWindow256,
  P2P_TUNNEL_FLAG_C2G,
  P2P_TUNNEL_FLAG_G2C,
  P2P_TUNNEL_MAX_PACKET_BYTES,
  P2P_TUNNEL_MAX_STREAM_DATA_BYTES,
  P2pGoawayReason,
  P2pStreamRstReason,
  P2pTunnelFrameType,
  X25519_SPKI_PREFIX,
  buildTunnelNonce,
  decodeTunnelFrame,
  deriveTunnelSessionKeys,
  deriveX25519SharedSecret,
  encodeTunnelFrame,
  generateX25519KeyPair,
  openTunnelPacket,
  parseTunnelPacketHeader,
  parseX25519PublicKeyB64,
  sealTunnelPacket,
  type P2pTunnelFrame,
} from "./p2p-tunnel-protocol.js";
import { P2P_TUNNEL_MAX_STREAMS_PER_SESSION } from "./p2p-tunnel-session.js";
import { handleConsoleApiRoutes } from "./routes/console-api-routes.js";
import { PROTECTED_PREFIXES } from "./routes/gateway-http-utils.js";

function createTestStunServer(): Promise<{
  port: number;
  close: () => Promise<void>;
}> {
  const socket = dgram.createSocket("udp4");
  socket.on("message", (msg, rinfo) => {
    if (msg.length < 20 || msg.readUInt16BE(0) !== 0x0001) return;
    const txId = msg.subarray(8, 20);
    const resp = Buffer.alloc(32);
    resp.writeUInt16BE(0x0101, 0);
    resp.writeUInt16BE(12, 2);
    resp.writeUInt32BE(0x2112a442, 4);
    txId.copy(resp, 8);
    resp.writeUInt16BE(0x0020, 20);
    resp.writeUInt16BE(8, 22);
    resp[24] = 0x00;
    resp[25] = 0x01;
    resp.writeUInt16BE(rinfo.port ^ 0x2112, 26);
    const octets = rinfo.address.split(".").map((s) => Number.parseInt(s, 10));
    const cookie = [0x21, 0x12, 0xa4, 0x42];
    for (let i = 0; i < 4; i += 1) {
      resp[28 + i] = (octets[i] ?? 0) ^ cookie[i]!;
    }
    socket.send(resp, rinfo.port, rinfo.address);
  });

  return new Promise((resolve, reject) => {
    socket.once("error", reject);
    socket.bind(0, "127.0.0.1", () => {
      resolve({
        port: socket.address().port,
        close: () => new Promise<void>((done) => socket.close(() => done())),
      });
    });
  });
}

function bindLoopbackUdp(): Promise<dgram.Socket> {
  const socket = dgram.createSocket("udp4");
  return new Promise((resolve, reject) => {
    socket.once("error", reject);
    socket.bind(0, "127.0.0.1", () => {
      socket.off("error", reject);
      resolve(socket);
    });
  });
}

function closeSocket(socket: dgram.Socket): Promise<void> {
  return new Promise((resolve) => {
    try {
      socket.close(() => resolve());
    } catch {
      resolve();
    }
  });
}

/**
 * 轻量模拟移动端 RUDP-Mux v1 客户端，支持丢包/乱序/端口迁移等测试。
 */
class TestRudpClient {
  socket!: dgram.Socket;
  readonly clientKeys = generateX25519KeyPair();
  sessionId = "";
  sessionIdBuf = Buffer.alloc(8);
  keys!: ReturnType<typeof deriveTunnelSessionKeys>;
  replay = new ReplayWindow256();
  c2gSeq = 1n;
  gatewayIp = "127.0.0.1";
  gatewayPort = 0;
  readonly receivedFrames: P2pTunnelFrame[] = [];
  readonly streamDataByStream = new Map<number, Map<number, Buffer>>();
  readonly streamExpectedSeq = new Map<number, number>();
  readonly streamFinSeq = new Map<number, number>();
  readonly streamRst = new Map<number, number>();
  readonly streamAcks = new Map<number, { ackSeq: number; sackMask: number; recvWindowBytes: number }>();
  goawayReason: number | undefined;
  connected = false;
  dropNextIncomingDataOnce = false;
  private droppedOnceDone = false;

  async init(): Promise<number> {
    this.socket = await bindLoopbackUdp();
    this.attachSocket();
    return this.socket.address().port;
  }

  async migratePort(): Promise<number> {
    const oldSocket = this.socket;
    this.socket = await bindLoopbackUdp();
    this.attachSocket();
    await closeSocket(oldSocket);
    return this.socket.address().port;
  }

  setupSession(sessionId: string, gatewayPublicKeyB64: string, gatewayPort: number): void {
    this.sessionId = sessionId;
    this.sessionIdBuf = Buffer.from(sessionId, "hex");
    this.gatewayPort = gatewayPort;
    const gwRaw = parseX25519PublicKeyB64(gatewayPublicKeyB64);
    const secret = deriveX25519SharedSecret(this.clientKeys.privateKey, gwRaw);
    this.keys = deriveTunnelSessionKeys(secret, sessionId);
  }

  private attachSocket(): void {
    this.socket.on("message", (raw) => {
      const parsed = parseTunnelPacketHeader(raw);
      if (!parsed || parsed.flags !== P2P_TUNNEL_FLAG_G2C || parsed.sessionIdHex !== this.sessionId) {
        return;
      }
      if (!this.replay.check(parsed.packetSeq)) return;
      const plaintext = openTunnelPacket({
        key: this.keys.g2cKey,
        ivSalt: this.keys.g2cIvSalt,
        parsed,
      });
      if (!plaintext) return;
      this.replay.commit(parsed.packetSeq);

      const frame = decodeTunnelFrame(plaintext);
      if (!frame) return;

      if (
        this.dropNextIncomingDataOnce
        && !this.droppedOnceDone
        && frame.type === P2pTunnelFrameType.STREAM_DATA
      ) {
        this.droppedOnceDone = true;
        return;
      }

      this.receivedFrames.push(frame);

      if (frame.type === P2pTunnelFrameType.HELLO) {
        this.sendFrame({ type: P2pTunnelFrameType.HELLO_ACK, echoTsMs: frame.tsMs });
        this.connected = true;
      } else if (frame.type === P2pTunnelFrameType.HELLO_ACK) {
        this.connected = true;
      } else if (frame.type === P2pTunnelFrameType.PING) {
        this.sendFrame({ type: P2pTunnelFrameType.PONG, echoTsMs: frame.tsMs });
      } else if (frame.type === P2pTunnelFrameType.STREAM_DATA || frame.type === P2pTunnelFrameType.STREAM_FIN) {
        // FIN 也占用序号。前面的丢包补齐之前，累计 ACK 不能越过缺口。
        const fin = frame.type === P2pTunnelFrameType.STREAM_FIN;
        if (fin) this.streamFinSeq.set(frame.streamId, frame.streamSeq);
        let map = this.streamDataByStream.get(frame.streamId);
        if (!map) {
          map = new Map();
          this.streamDataByStream.set(frame.streamId, map);
        }
        if (!fin) map.set(frame.streamSeq, frame.data);
        let expected = this.streamExpectedSeq.get(frame.streamId) ?? 1;
        while (map.has(expected) || this.streamFinSeq.get(frame.streamId) === expected) {
          expected += 1;
        }
        this.streamExpectedSeq.set(frame.streamId, expected);
        let sackMask = 0;
        for (let i = 0; i < 32; i += 1) {
          if (map.has(expected + 1 + i) || this.streamFinSeq.get(frame.streamId) === expected + 1 + i) {
            sackMask = (sackMask | (1 << i)) >>> 0;
          }
        }
        this.sendFrame({
          type: P2pTunnelFrameType.STREAM_ACK,
          streamId: frame.streamId,
          ackSeq: expected,
          sackMask,
          recvWindowBytes: 72_960,
        });
      } else if (frame.type === P2pTunnelFrameType.STREAM_RST) {
        this.streamRst.set(frame.streamId, frame.reasonCode);
      } else if (frame.type === P2pTunnelFrameType.STREAM_ACK) {
        this.streamAcks.set(frame.streamId, {
          ackSeq: frame.ackSeq,
          sackMask: frame.sackMask,
          recvWindowBytes: frame.recvWindowBytes,
        });
      } else if (frame.type === P2pTunnelFrameType.GOAWAY) {
        this.goawayReason = frame.reasonCode;
      }
    });
  }

  sendFrame(frame: P2pTunnelFrame): void {
    const packet = sealTunnelPacket({
      key: this.keys.c2gKey,
      ivSalt: this.keys.c2gIvSalt,
      flags: P2P_TUNNEL_FLAG_C2G,
      sessionIdBuf: this.sessionIdBuf,
      packetSeq: this.c2gSeq++,
      plaintext: encodeTunnelFrame(frame),
    });
    this.socket.send(packet, this.gatewayPort, this.gatewayIp);
  }

  collectOrderedStreamBytes(streamId: number): Buffer {
    const map = this.streamDataByStream.get(streamId);
    if (!map) return Buffer.alloc(0);
    const parts: Buffer[] = [];
    for (let seq = 1; map.has(seq); seq += 1) {
      parts.push(map.get(seq)!);
    }
    return Buffer.concat(parts);
  }

  async close(): Promise<void> {
    await closeSocket(this.socket);
  }
}

async function waitUntil(
  predicate: () => boolean,
  timeoutMs = 3_000,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.fail(`等待超时: ${label}`);
}

test("X25519 + HKDF-SHA256 + AES-256-GCM 加解密、AAD 篡改拦截与低阶点拒绝", () => {
  const alice = generateX25519KeyPair();
  const bob = generateX25519KeyPair();
  assert.equal(alice.publicKeyRaw.length, 32);
  assert.equal(X25519_SPKI_PREFIX.toString("hex"), "302a300506032b656e032100");

  const secretA = deriveX25519SharedSecret(alice.privateKey, bob.publicKeyRaw);
  const secretB = deriveX25519SharedSecret(bob.privateKey, alice.publicKeyRaw);
  assert.ok(secretA.equals(secretB));

  assert.throws(() => parseX25519PublicKeyB64(Buffer.alloc(32, 0).toString("base64")));

  const sessionId = "0123456789abcdef";
  const keys = deriveTunnelSessionKeys(secretA, sessionId);
  const expectedOkm = Buffer.from(
    hkdfSync(
      "sha256",
      secretA,
      Buffer.from("rcodex-p2p-tunnel-salt-v1", "utf8"),
      Buffer.from(`rcodex-p2p-tunnel-v1:${sessionId}`, "utf8"),
      72,
    ),
  );
  assert.ok(keys.c2gKey.equals(expectedOkm.subarray(0, 32)));
  assert.ok(keys.c2gIvSalt.equals(expectedOkm.subarray(32, 36)));
  assert.ok(keys.g2cKey.equals(expectedOkm.subarray(36, 68)));
  assert.ok(keys.g2cIvSalt.equals(expectedOkm.subarray(68, 72)));

  const nonce = buildTunnelNonce(keys.c2gIvSalt, 42n);
  assert.equal(nonce.length, 12);
  assert.equal(nonce.readBigUInt64BE(4), 42n);

  const plaintext = encodeTunnelFrame({
    type: P2pTunnelFrameType.STREAM_DATA,
    streamId: 7,
    streamSeq: 1,
    data: Buffer.alloc(P2P_TUNNEL_MAX_STREAM_DATA_BYTES, 0x61),
  });
  const packet = sealTunnelPacket({
    key: keys.c2gKey,
    ivSalt: keys.c2gIvSalt,
    flags: P2P_TUNNEL_FLAG_C2G,
    sessionIdBuf: Buffer.from(sessionId, "hex"),
    packetSeq: 1n,
    plaintext,
  });
  assert.ok(packet.length <= P2P_TUNNEL_MAX_PACKET_BYTES);

  const parsed = parseTunnelPacketHeader(packet);
  assert.ok(parsed);
  const opened = openTunnelPacket({ key: keys.c2gKey, ivSalt: keys.c2gIvSalt, parsed });
  assert.ok(opened?.equals(plaintext));

  // 篡改外层头（AAD）或密文/标签均应验签失败返回 undefined。
  const tamperedHeader = Buffer.from(packet);
  tamperedHeader[20] = 0x01;
  assert.equal(parseTunnelPacketHeader(tamperedHeader), undefined);

  const tamperedSeq = Buffer.from(packet);
  tamperedSeq[19] ^= 0x02; // packetSeq 从 1 改为 3，触发 AAD/Nonce 验签失败
  const parsedTamperedSeq = parseTunnelPacketHeader(tamperedSeq);
  assert.ok(parsedTamperedSeq);
  assert.equal(
    openTunnelPacket({ key: keys.c2gKey, ivSalt: keys.c2gIvSalt, parsed: parsedTamperedSeq }),
    undefined,
  );

  const tamperedBody = Buffer.from(packet);
  tamperedBody[25] ^= 0xff;
  const parsedTamperedBody = parseTunnelPacketHeader(tamperedBody);
  assert.ok(parsedTamperedBody);
  assert.equal(
    openTunnelPacket({ key: keys.c2gKey, ivSalt: keys.c2gIvSalt, parsed: parsedTamperedBody }),
    undefined,
  );
});

test("ReplayWindow256 防重放滑动窗口与全 10 种 RUDP-Mux v1 帧编解码", () => {
  const replay = new ReplayWindow256();
  assert.equal(replay.check(0n), false);
  assert.equal(replay.commit(1n), true);
  assert.equal(replay.commit(1n), false);
  assert.equal(replay.commit(10n), true);
  assert.equal(replay.commit(5n), true);
  assert.equal(replay.commit(5n), false);
  assert.equal(replay.commit(300n), true);
  assert.equal(replay.commit(44n), false); // 300 - 44 = 256 >= 256 过期
  assert.equal(replay.commit(45n), true);  // 300 - 45 = 255 仍在窗口内

  const frames: P2pTunnelFrame[] = [
    { type: P2pTunnelFrameType.HELLO, tsMs: 123_456 },
    { type: P2pTunnelFrameType.HELLO_ACK, echoTsMs: 123_456 },
    { type: P2pTunnelFrameType.PING, tsMs: 789_012 },
    { type: P2pTunnelFrameType.PONG, echoTsMs: 789_012 },
    { type: P2pTunnelFrameType.STREAM_OPEN, streamId: 1, streamSeq: 0 },
    {
      type: P2pTunnelFrameType.STREAM_DATA,
      streamId: 1,
      streamSeq: 2,
      data: Buffer.from("hello-tunnel", "utf8"),
    },
    { type: P2pTunnelFrameType.STREAM_FIN, streamId: 1, streamSeq: 3 },
    {
      type: P2pTunnelFrameType.STREAM_RST,
      streamId: 2,
      reasonCode: P2pStreamRstReason.LIMIT_EXCEEDED,
    },
    {
      type: P2pTunnelFrameType.STREAM_ACK,
      streamId: 1,
      ackSeq: 3,
      sackMask: 0x8000_0005,
      recvWindowBytes: 72_960,
    },
    { type: P2pTunnelFrameType.GOAWAY, reasonCode: P2pGoawayReason.CLIENT_CLOSE },
  ];

  for (const frame of frames) {
    const encoded = encodeTunnelFrame(frame);
    const decoded = decodeTunnelFrame(encoded);
    assert.deepEqual(decoded, frame);
  }

  // 非法 streamSeq（OPEN!=0 / DATA<1 / FIN<1）与超长 DATA 应拒绝
  assert.equal(decodeTunnelFrame(Buffer.from([0x05, 0, 0, 0, 1, 0, 0, 0, 1])), undefined);
  assert.equal(decodeTunnelFrame(Buffer.from([0x06, 0, 0, 0, 1, 0, 0, 0, 0, 0x41])), undefined);
  assert.equal(decodeTunnelFrame(Buffer.from([0x07, 0, 0, 0, 1, 0, 0, 0, 0])), undefined);
});

test("加密 UDP 隧道端到端：打洞握手、乱序丢包下 HTTP+WebSocket 转发、NAT 漂移、流上限与篡改静默丢弃", async (t) => {
  const stun = await createTestStunServer();
  t.after(() => stun.close());

  let looksDirect: boolean | undefined;
  const httpServer = http.createServer((req, res) => {
    if (req.url === "/hello") {
      res.writeHead(200, { "content-type": "application/json", connection: "close" });
      res.end(JSON.stringify({ ok: true, via: "p2p-tunnel" }));
      return;
    }
    if (req.url === "/big") {
      looksDirect = isStrictDirectLoopback(req);
      const payload = Buffer.alloc(18_000, 0x4b);
      res.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-length": String(payload.length),
        connection: "close",
      });
      res.end(payload);
      return;
    }
    res.writeHead(404, { connection: "close" });
    res.end("not-found");
  });

  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });
  wss.on("connection", (ws) => {
    ws.on("message", (msg) => {
      ws.send(`echo:${msg.toString()}`);
    });
  });

  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  const targetPort = (httpServer.address() as { port: number }).port;
  t.after(
    () =>
      new Promise<void>((resolve) => {
        wss.close(() => httpServer.close(() => resolve()));
      }),
  );

  const manager = new P2pTunnelManager({
    stunTimeoutMs: 500,
    stunGraceMs: 50,
    sessionDefaults: {
      punchIntervalMs: 50,
      initialRtoMs: 80,
      minRtoMs: 80,
      keepaliveIntervalMs: 5_000,
    },
  });
  t.after(() => manager.disposeAll());

  const client = new TestRudpClient();
  const clientPort = await client.init();
  t.after(() => client.close());

  const offer = await manager.createOffer(
    {
      clientPublicKeyRaw: client.clientKeys.publicKeyRaw,
      stunServers: [{ host: "127.0.0.1", port: stun.port }],
      clientCandidates: [{ ip: "127.0.0.1", port: clientPort, family: "ipv4", type: "host" }],
      timeoutMs: 3_000,
    },
    targetPort,
  );

  const gwV4Candidate = offer.gatewayCandidates.find((c) => c.family === "ipv4");
  assert.ok(gwV4Candidate);
  client.setupSession(offer.sessionId, offer.gatewayPublicKeyB64, gwV4Candidate.port);

  // 发送 HELLO 触发握手（并等待隧道进入 connected）
  client.sendFrame({ type: P2pTunnelFrameType.HELLO, tsMs: 100 });
  const session = manager.getSession(offer.sessionId)!;
  await waitUntil(() => session.state === "connected" && client.connected, 2_000, "tunnel connected");

  // 1) 篡改报文应被静默丢弃（零反射）
  const beforeBytesOut = session.bytesOut;
  client.socket.send(Buffer.from("RT\x01\x00invalid-tamper"), gwV4Candidate.port, "127.0.0.1");
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(session.bytesOut, beforeBytesOut);

  // 2) HTTP 请求：故意先发 seq=2 再发 seq=1 模拟乱序 + 客户端接收丢包 1 次验证下行 ARQ 重传
  client.dropNextIncomingDataOnce = true;
  client.sendFrame({ type: P2pTunnelFrameType.STREAM_OPEN, streamId: 1, streamSeq: 0 });
  const httpPart1 = Buffer.from("GET /big HTTP/1.1\r\nHost: 127.0.0.1\r\n");
  const httpPart2 = Buffer.from("Connection: close\r\n\r\n");
  client.sendFrame({
    type: P2pTunnelFrameType.STREAM_DATA,
    streamId: 1,
    streamSeq: 2,
    data: httpPart2,
  });
  client.sendFrame({
    type: P2pTunnelFrameType.STREAM_DATA,
    streamId: 1,
    streamSeq: 1,
    data: httpPart1,
  });
  client.sendFrame({ type: P2pTunnelFrameType.STREAM_FIN, streamId: 1, streamSeq: 3 });

  await waitUntil(
    () => {
      const fin = client.streamFinSeq.get(1);
      const expected = client.streamExpectedSeq.get(1) ?? 1;
      return fin !== undefined && expected >= fin + 1;
    },
    3_000,
    "HTTP /big response complete over lossy/reordered UDP",
  );

  const rawHttpResp = client.collectOrderedStreamBytes(1);
  const headerEnd = rawHttpResp.indexOf("\r\n\r\n");
  assert.ok(headerEnd > 0);
  const headersText = rawHttpResp.subarray(0, headerEnd).toString("utf8");
  const bodyBuf = rawHttpResp.subarray(headerEnd + 4);
  assert.match(headersText, /^HTTP\/1\.1 200 OK/);
  assert.equal(looksDirect, false);
  assert.equal(bodyBuf.length, 18_000);
  assert.ok(bodyBuf.every((b) => b === 0x4b));

  // 3) NAT 端口漂移迁移测试：客户端切换本地 UDP 端口继续发送请求
  const newPort = await client.migratePort();
  assert.notEqual(newPort, clientPort);

  client.sendFrame({ type: P2pTunnelFrameType.STREAM_OPEN, streamId: 2, streamSeq: 0 });
  client.sendFrame({
    type: P2pTunnelFrameType.STREAM_DATA,
    streamId: 2,
    streamSeq: 1,
    data: Buffer.from("GET /hello HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"),
  });
  client.sendFrame({ type: P2pTunnelFrameType.STREAM_FIN, streamId: 2, streamSeq: 2 });

  await waitUntil(
    () => (client.streamExpectedSeq.get(2) ?? 1) > (client.streamFinSeq.get(2) ?? Number.MAX_SAFE_INTEGER),
    2_000,
    "HTTP /hello after NAT port migration",
  );
  const helloResp = client.collectOrderedStreamBytes(2).toString("utf8");
  assert.match(helloResp, /"via":"p2p-tunnel"/);

  // 4) WebSocket 升级与双向消息帧透传
  const wsKey = randomBytes(16).toString("base64");
  const wsUpgradeReq = [
    "GET /ws HTTP/1.1",
    "Host: 127.0.0.1",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Key: ${wsKey}`,
    "Sec-WebSocket-Version: 13",
    "",
    "",
  ].join("\r\n");

  client.sendFrame({ type: P2pTunnelFrameType.STREAM_OPEN, streamId: 3, streamSeq: 0 });
  client.sendFrame({
    type: P2pTunnelFrameType.STREAM_DATA,
    streamId: 3,
    streamSeq: 1,
    data: Buffer.from(wsUpgradeReq, "utf8"),
  });

  await waitUntil(
    () => client.collectOrderedStreamBytes(3).toString("utf8").includes("101 Switching Protocols"),
    2_000,
    "WebSocket 101 Switching Protocols",
  );

  // 发送客户端掩码 WebSocket text frame: "hi"
  const wsMask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
  const wsPayload = Buffer.from("hi", "utf8");
  const wsClientFrame = Buffer.alloc(6 + wsPayload.length);
  wsClientFrame[0] = 0x81; // FIN + text
  wsClientFrame[1] = 0x80 | wsPayload.length;
  wsMask.copy(wsClientFrame, 2);
  for (let i = 0; i < wsPayload.length; i += 1) {
    wsClientFrame[6 + i] = wsPayload[i]! ^ wsMask[i % 4]!;
  }
  client.sendFrame({
    type: P2pTunnelFrameType.STREAM_DATA,
    streamId: 3,
    streamSeq: 2,
    data: wsClientFrame,
  });

  await waitUntil(
    () => client.collectOrderedStreamBytes(3).toString("utf8").includes("echo:hi"),
    2_000,
    "WebSocket echo response over tunnel",
  );

  // 5) 单隧道并发流上限（64）拦截验证：打开 64 条活跃流后，第 65 条返回 STREAM_RST(3)
  for (let i = 10; i < 10 + (P2P_TUNNEL_MAX_STREAMS_PER_SESSION - 1); i += 1) {
    client.sendFrame({ type: P2pTunnelFrameType.STREAM_OPEN, streamId: i, streamSeq: 0 });
  }
  await waitUntil(
    () => session.activeStreams === P2P_TUNNEL_MAX_STREAMS_PER_SESSION,
    2_000,
    "64 active streams",
  );
  client.sendFrame({ type: P2pTunnelFrameType.STREAM_OPEN, streamId: 999, streamSeq: 0 });
  await waitUntil(
    () => client.streamRst.get(999) === P2pStreamRstReason.LIMIT_EXCEEDED,
    2_000,
    "65th stream rejected with STREAM_RST(3)",
  );

  // 6) 主动关闭隧道触发 GOAWAY(0)
  manager.closeSession(offer.sessionId);
  await waitUntil(
    () => client.goawayReason === P2pGoawayReason.CLIENT_CLOSE,
    2_000,
    "GOAWAY on closeSession",
  );
});

test("背压流控：对端通告 recvWindowBytes=0 暂停发送并触发 TCP pause，窗口重开后恢复发送", async (t) => {
  const stun = await createTestStunServer();
  t.after(() => stun.close());

  const httpServer = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/octet-stream", connection: "close" });
    res.end(Buffer.alloc(10_000, 0x5a));
  });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  const targetPort = (httpServer.address() as { port: number }).port;
  t.after(() => new Promise<void>((resolve) => httpServer.close(() => resolve())));

  const manager = new P2pTunnelManager({
    stunTimeoutMs: 500,
    stunGraceMs: 50,
    sessionDefaults: {
      punchIntervalMs: 40,
      initialRtoMs: 120,
      recvWindowMaxBytes: 4_000,
    },
  });
  t.after(() => manager.disposeAll());

  const client = new TestRudpClient();
  const clientPort = await client.init();
  t.after(() => client.close());

  const offer = await manager.createOffer(
    {
      clientPublicKeyRaw: client.clientKeys.publicKeyRaw,
      stunServers: [{ host: "127.0.0.1", port: stun.port }],
      clientCandidates: [{ ip: "127.0.0.1", port: clientPort, family: "ipv4", type: "host" }],
      timeoutMs: 2_000,
    },
    targetPort,
  );
  const gwV4 = offer.gatewayCandidates.find((c) => c.family === "ipv4")!;
  client.setupSession(offer.sessionId, offer.gatewayPublicKeyB64, gwV4.port);
  client.sendFrame({ type: P2pTunnelFrameType.HELLO, tsMs: 1 });
  const session = manager.getSession(offer.sessionId)!;
  await waitUntil(() => session.state === "connected", 2_000, "connected");

  // 劫持客户端 ACK，先通告 0 窗口
  client.sendFrame({ type: P2pTunnelFrameType.STREAM_OPEN, streamId: 1, streamSeq: 0 });
  await waitUntil(() => client.streamAcks.has(1), 2_000, "stream 1 open ack");
  client.sendFrame({
    type: P2pTunnelFrameType.STREAM_ACK,
    streamId: 1,
    ackSeq: 1,
    sackMask: 0,
    recvWindowBytes: 0,
  });
  await new Promise((r) => setTimeout(r, 30));

  client.sendFrame({
    type: P2pTunnelFrameType.STREAM_DATA,
    streamId: 1,
    streamSeq: 1,
    data: Buffer.from("GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"),
  });
  client.sendFrame({ type: P2pTunnelFrameType.STREAM_FIN, streamId: 1, streamSeq: 2 });

  // 0 窗口期间不应收到完整响应
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(client.streamFinSeq.get(1), undefined);

  // 重新打开接收窗口，应立即恢复下发并完成传输
  client.sendFrame({
    type: P2pTunnelFrameType.STREAM_ACK,
    streamId: 1,
    ackSeq: 1,
    sackMask: 0,
    recvWindowBytes: 72_960,
  });
  await waitUntil(
    () => (client.streamExpectedSeq.get(1) ?? 1) > (client.streamFinSeq.get(1) ?? Number.MAX_SAFE_INTEGER),
    3_000,
    "stream 1 completes after window reopen",
  );
  assert.ok(client.collectOrderedStreamBytes(1).length > 10_000);
});

test("保活超时（连续 3 次未回 PONG）自动回收会话", async (t) => {
  const stun = await createTestStunServer();
  t.after(() => stun.close());

  const manager = new P2pTunnelManager({
    stunTimeoutMs: 500,
    stunGraceMs: 50,
    sessionDefaults: {
      punchIntervalMs: 40,
      keepaliveIntervalMs: 40,
      maxMissedKeepalives: 3,
      idleTimeoutMs: 60_000,
    },
  });
  t.after(() => manager.disposeAll());

  const clientKeys = generateX25519KeyPair();
  const clientSocket = await bindLoopbackUdp();
  t.after(() => closeSocket(clientSocket));

  const offer = await manager.createOffer(
    {
      clientPublicKeyRaw: clientKeys.publicKeyRaw,
      stunServers: [{ host: "127.0.0.1", port: stun.port }],
      clientCandidates: [
        { ip: "127.0.0.1", port: clientSocket.address().port, family: "ipv4", type: "host" },
      ],
      timeoutMs: 1_500,
    },
    8787,
  );

  const gwCandidate = offer.gatewayCandidates.find((c) => c.family === "ipv4")!;
  const secret = deriveX25519SharedSecret(
    clientKeys.privateKey,
    parseX25519PublicKeyB64(offer.gatewayPublicKeyB64),
  );
  const keys = deriveTunnelSessionKeys(secret, offer.sessionId);
  const sessionIdBuf = Buffer.from(offer.sessionId, "hex");

  // 仅回一次 HELLO_ACK 进入 connected，之后静默不回 PING 的 PONG
  const ack = sealTunnelPacket({
    key: keys.c2gKey,
    ivSalt: keys.c2gIvSalt,
    flags: P2P_TUNNEL_FLAG_C2G,
    sessionIdBuf,
    packetSeq: 1n,
    plaintext: encodeTunnelFrame({ type: P2pTunnelFrameType.HELLO_ACK, echoTsMs: 1 }),
  });
  clientSocket.send(ack, gwCandidate.port, "127.0.0.1");

  await waitUntil(() => manager.activeCount === 0, 2_000, "keepalive timeout closes session");
});

test("HTTP 路由 /p2p/tunnel/* 鉴权保护、STUN 失败 502、并发上限 429 与状态查询", async (t) => {
  t.after(() => defaultP2pTunnelManager.disposeAll());
  assert.ok(PROTECTED_PREFIXES.includes("/p2p"));

  const stun = await createTestStunServer();
  t.after(() => stun.close());

  const invokeRoute = async (
    method: string,
    pathname: string,
    body?: unknown,
    authorizedAsUser = true,
  ) => {
    const req = new EventEmitter() as http.IncomingMessage;
    req.headers = { host: "127.0.0.1:8787" };
    req.method = method;
    req.url = pathname;

    let statusCode = 0;
    const headers: Record<string, unknown> = {};
    const chunks: Buffer[] = [];
    const res = {
      get statusCode() { return statusCode; },
      set statusCode(v: number) { statusCode = v; },
      writeHead(code: number, extra?: Record<string, unknown>) {
        statusCode = code;
        if (extra) {
          for (const [k, v] of Object.entries(extra)) {
            headers[k.toLowerCase()] = v;
          }
        }
        return this;
      },
      setHeader(name: string, value: unknown) {
        headers[name.toLowerCase()] = value;
      },
      getHeader(name: string) {
        return headers[name.toLowerCase()];
      },
      end(chunk?: Buffer | string) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      },
    } as unknown as http.ServerResponse;

    const handledPromise = handleConsoleApiRoutes(
      {
        req,
        res,
        url: pathname,
        requestUrl: new URL(`http://127.0.0.1:8787${pathname}`),
        pathname,
        method,
        authorizedAsUser,
        authorizedAsBoard: false,
      },
      {
        config: { port: 8787 } as never,
        sessionManager: { listSessions: () => [] } as never,
        unifiedProviderService: { getAllProviders: () => [] } as never,
        consoleDashboard: {} as never,
        filesystemRootsStore: {} as never,
        workspaceGitStatusService: {} as never,
        workspaceGitBrowserService: {} as never,
        workspaceGitHistoryService: {} as never,
        sessionImportJobService: {} as never,
      } as never,
    );

    if (body !== undefined) {
      queueMicrotask(() => {
        req.emit("data", Buffer.from(JSON.stringify(body), "utf8"));
        req.emit("end");
      });
    }
    const handled = await handledPromise;
    assert.equal(handled, true);
    return {
      statusCode,
      headers,
      body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>,
    };
  };

  // 未认证请求返回 401
  const unauth = await invokeRoute("GET", "/p2p/tunnel/status", undefined, false);
  assert.equal(unauth.statusCode, 401);

  // 非法参数返回 400
  const invalidKey = await invokeRoute("POST", "/p2p/tunnel/offer", {
    clientPublicKeyB64: "invalid",
    clientCandidates: [],
  });
  assert.equal(invalidKey.statusCode, 400);
  assert.equal(invalidKey.body.error, "p2p_tunnel_invalid_request");

  // 不可达 STUN（且本地无公网地址时）返回 502 p2p_tunnel_stun_failed（若运行机含公网 IPv6 则跳过此断言）
  const localManager = new P2pTunnelManager({ stunTimeoutMs: 250, stunGraceMs: 0 });
  t.after(() => localManager.disposeAll());
  try {
    await localManager.createOffer(
      {
        clientPublicKeyRaw: generateX25519KeyPair().publicKeyRaw,
        stunServers: [{ host: "127.0.0.1", port: 1 }],
        clientCandidates: [],
        timeoutMs: 1_500,
      },
      8787,
    );
  } catch (err) {
    assert.ok(err instanceof P2pTunnelError);
    assert.equal(err.statusCode, 502);
    assert.equal(err.code, "p2p_tunnel_stun_failed");
  }

  // 成功创建 4 个并发会话后，第 5 个返回 429 p2p_tunnel_busy
  const createdIds: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const clientKeys = generateX25519KeyPair();
    const res = await invokeRoute("POST", "/p2p/tunnel/offer", {
      clientPublicKeyB64: clientKeys.publicKeyB64,
      stunServers: [{ host: "127.0.0.1", port: stun.port }],
      clientCandidates: [],
      timeoutMs: 5_000,
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.match(String(res.body.sessionId), /^[0-9a-f]{16}$/);
    assert.equal(res.body.keepaliveIntervalMs, 15_000);
    assert.equal(res.body.idleTimeoutMs, 120_000);
    createdIds.push(String(res.body.sessionId));
  }

  const busy = await invokeRoute("POST", "/p2p/tunnel/offer", {
    clientPublicKeyB64: generateX25519KeyPair().publicKeyB64,
    stunServers: [{ host: "127.0.0.1", port: stun.port }],
    clientCandidates: [],
    timeoutMs: 5_000,
  });
  assert.equal(busy.statusCode, 429);
  assert.equal(busy.body.error, "p2p_tunnel_busy");

  // GET /p2p/tunnel/status 校验字段脱敏
  const status = await invokeRoute("GET", "/p2p/tunnel/status");
  assert.equal(status.statusCode, 200);
  assert.equal(status.body.activeCount, 4);
  assert.equal(status.body.maxSessions, 4);
  assert.equal((status.body.sessions as unknown[]).length, 4);

  // DELETE /p2p/tunnel/:sessionId 释放槽位并允许再次建连
  const del = await invokeRoute("DELETE", `/p2p/tunnel/${createdIds[0]}`);
  assert.equal(del.statusCode, 200);
  assert.deepEqual(del.body, { ok: true });

  const afterDel = await invokeRoute("POST", "/p2p/tunnel/offer", {
    clientPublicKeyB64: generateX25519KeyPair().publicKeyB64,
    stunServers: [{ host: "127.0.0.1", port: stun.port }],
    clientCandidates: [],
    timeoutMs: 5_000,
  });
  assert.equal(afterDel.statusCode, 200);

  // 防御未使用的 import 告警
  assert.equal(typeof buildStunBindingRequest, "function");
});

test("跨语言固定黄金测试向量：RFC 7748 X25519 + HKDF-SHA256 + AES-256-GCM + RUDP-Mux v1", () => {
  const X25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b656e04220420", "hex");
  const clientSeed = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1));
  const gatewaySeed = Buffer.from(Array.from({ length: 32 }, (_, i) => 200 - i));

  const clientPriv = createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, clientSeed]),
    format: "der",
    type: "pkcs8",
  });
  const gatewayPriv = createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, gatewaySeed]),
    format: "der",
    type: "pkcs8",
  });

  const clientPubRaw = createPublicKey(clientPriv)
    .export({ format: "der", type: "spki" })
    .subarray(X25519_SPKI_PREFIX.length);
  const gatewayPubRaw = createPublicKey(gatewayPriv)
    .export({ format: "der", type: "spki" })
    .subarray(X25519_SPKI_PREFIX.length);

  const clientPubB64 = clientPubRaw.toString("base64");
  const gatewayPubB64 = gatewayPubRaw.toString("base64");

  const secretC2G = deriveX25519SharedSecret(clientPriv, gatewayPubRaw);
  const secretG2C = deriveX25519SharedSecret(gatewayPriv, clientPubRaw);
  assert.ok(secretC2G.equals(secretG2C));

  const sessionId = "0123456789abcdef";
  const keys = deriveTunnelSessionKeys(secretC2G, sessionId);

  const frame: P2pTunnelFrame = {
    type: P2pTunnelFrameType.STREAM_DATA,
    streamId: 7,
    streamSeq: 1,
    data: Buffer.from("hello-rudp-mux", "utf8"),
  };
  const plaintext = encodeTunnelFrame(frame);
  const packet = sealTunnelPacket({
    key: keys.c2gKey,
    ivSalt: keys.c2gIvSalt,
    flags: P2P_TUNNEL_FLAG_C2G,
    sessionIdBuf: Buffer.from(sessionId, "hex"),
    packetSeq: 1n,
    plaintext,
  });

  const vector = {
    clientPubB64,
    gatewayPubB64,
    c2gKeyHex: keys.c2gKey.toString("hex"),
    c2gIvSaltHex: keys.c2gIvSalt.toString("hex"),
    g2cKeyHex: keys.g2cKey.toString("hex"),
    g2cIvSaltHex: keys.g2cIvSalt.toString("hex"),
    packetHex: packet.toString("hex"),
  };
  console.info("[p2p-tunnel-golden-vector]", JSON.stringify(vector));

  assert.equal(vector.clientPubB64, "B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHw=");
  assert.equal(vector.gatewayPubB64, "ja/P7q6QRe6aeNeKmfzzLneB5EHrBzCWw0K44tzDthI=");
  assert.equal(
    vector.c2gKeyHex,
    "141966b35cb86a0ccd24e100f9bb174eac7b7169dbabcfd4eb6a165ef9340f38",
  );
  assert.equal(vector.c2gIvSaltHex, "9a76808a");
  assert.equal(
    vector.g2cKeyHex,
    "3ee4899bc4cadae9f304055c46f0d36ab853d508d02c03b518964a325f010aef",
  );
  assert.equal(vector.g2cIvSaltHex, "2db1ae80");
  assert.equal(
    vector.packetHex,
    "525401000123456789abcdef0000000000000001000094aadd71bdc760f22a7637c41d51966108bf14cadb644b58a5141989bc62babaaae03b470e06e4",
  );

  const parsed = parseTunnelPacketHeader(packet);
  assert.ok(parsed);
  const opened = openTunnelPacket({
    key: keys.c2gKey,
    ivSalt: keys.c2gIvSalt,
    parsed,
  });
  assert.ok(opened);
  assert.deepEqual(decodeTunnelFrame(opened), frame);
});

test("[P0] replaceSessionId 校验与满额热替换旧会话避免 429 p2p_tunnel_busy", async (t) => {
  const stun = await createTestStunServer();
  t.after(() => stun.close());

  assert.throws(
    () =>
      parseP2pTunnelOfferRequest({
        clientPublicKeyB64: generateX25519KeyPair().publicKeyB64,
        clientCandidates: [],
        replaceSessionId: "not-16-hex",
      }),
    (err: unknown) =>
      err instanceof P2pTunnelError
      && err.statusCode === 400
      && err.code === "p2p_tunnel_invalid_request",
  );

  const emptyAllowed = parseP2pTunnelOfferRequest({
    clientPublicKeyB64: generateX25519KeyPair().publicKeyB64,
    clientCandidates: [],
    replaceSessionId: "   ",
  });
  assert.equal(emptyAllowed.replaceSessionId, undefined);

  const manager = new P2pTunnelManager({
    maxSessions: 4,
    stunTimeoutMs: 400,
    stunGraceMs: 20,
  });
  t.after(() => manager.disposeAll());

  const sessionIds: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const offer = await manager.createOffer(
      {
        clientPublicKeyRaw: generateX25519KeyPair().publicKeyRaw,
        stunServers: [{ host: "127.0.0.1", port: stun.port }],
        clientCandidates: [],
        timeoutMs: 5_000,
      },
      8787,
    );
    sessionIds.push(offer.sessionId);
  }
  assert.equal(manager.activeCount, 4);

  // 未携带 replaceSessionId 时满额拒绝 429
  await assert.rejects(
    () =>
      manager.createOffer(
        {
          clientPublicKeyRaw: generateX25519KeyPair().publicKeyRaw,
          stunServers: [{ host: "127.0.0.1", port: stun.port }],
          clientCandidates: [],
          timeoutMs: 5_000,
        },
        8787,
      ),
    (err: unknown) =>
      err instanceof P2pTunnelError && err.statusCode === 429 && err.code === "p2p_tunnel_busy",
  );

  // 携带 replaceSessionId 立即释放旧会话并成功创建新会话，总并发保持 4
  const replacedOffer = await manager.createOffer(
    {
      clientPublicKeyRaw: generateX25519KeyPair().publicKeyRaw,
      stunServers: [{ host: "127.0.0.1", port: stun.port }],
      clientCandidates: [],
      timeoutMs: 5_000,
      replaceSessionId: sessionIds[1],
    },
    8787,
  );
  assert.notEqual(replacedOffer.sessionId, sessionIds[1]);
  assert.equal(manager.getSession(sessionIds[1]!), undefined);
  assert.equal(manager.activeCount, 4);
});

test("[P1] 双端具备公网 IPv6 时跳过 STUN 快速返回 offer（消除冷启动拖尾）", async (t) => {
  const manager = new P2pTunnelManager({
    stunTimeoutMs: 2_000,
    stunGraceMs: 200,
    collectHostCandidates: (_v4Port, v6Port) => [
      { ip: "2409:8a50:4a4:5281::d0e", port: v6Port ?? 49123, family: "ipv6", type: "host" },
    ],
  });
  t.after(() => manager.disposeAll());

  const startedAt = Date.now();
  const offer = await manager.createOffer(
    {
      clientPublicKeyRaw: generateX25519KeyPair().publicKeyRaw,
      stunServers: [{ host: "127.0.0.1", port: 1 }],
      clientCandidates: [
        { ip: "2409:8a50:4a4:1234::1", port: 51234, family: "ipv6", type: "host" },
      ],
      timeoutMs: 3_000,
    },
    8787,
  );
  const elapsedMs = Date.now() - startedAt;
  assert.ok(elapsedMs < 300, `expected <300ms fast path, got ${elapsedMs}ms`);
  assert.ok(offer.gatewayCandidates.some((c) => c.ip === "2409:8a50:4a4:5281::d0e"));
});
