import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey } from "node:crypto";
import test from "node:test";
import {
  P2P_TUNNEL_FLAG_C2G,
  P2P_TUNNEL_MAX_PACKET_BYTES,
  P2P_TUNNEL_MAX_STREAM_DATA_BYTES,
  P2pGoawayReason,
  P2pStreamRstReason,
  P2pTunnelFrameType,
  ReplayWindow256,
  X25519_SPKI_PREFIX,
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

test("Desktop 协议与 Gateway RFC 7748 黄金测试向量 100% 字节级一致", () => {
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

  assert.equal(clientPubRaw.toString("base64"), "B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHw=");
  assert.equal(gatewayPubRaw.toString("base64"), "ja/P7q6QRe6aeNeKmfzzLneB5EHrBzCWw0K44tzDthI=");

  const shared = deriveX25519SharedSecret(clientPriv, gatewayPubRaw);
  const keys = deriveTunnelSessionKeys(shared, "0123456789abcdef");

  assert.equal(
    keys.c2gKey.toString("hex"),
    "141966b35cb86a0ccd24e100f9bb174eac7b7169dbabcfd4eb6a165ef9340f38",
  );
  assert.equal(keys.c2gIvSalt.toString("hex"), "9a76808a");
  assert.equal(
    keys.g2cKey.toString("hex"),
    "3ee4899bc4cadae9f304055c46f0d36ab853d508d02c03b518964a325f010aef",
  );
  assert.equal(keys.g2cIvSalt.toString("hex"), "2db1ae80");

  const frame = {
    type: P2pTunnelFrameType.STREAM_DATA,
    streamId: 7,
    streamSeq: 1,
    data: Buffer.from("hello-rudp-mux", "utf8"),
  };
  const packet = sealTunnelPacket({
    key: keys.c2gKey,
    ivSalt: keys.c2gIvSalt,
    flags: P2P_TUNNEL_FLAG_C2G,
    sessionIdBuf: Buffer.from("0123456789abcdef", "hex"),
    packetSeq: 1n,
    plaintext: encodeTunnelFrame(frame),
  });
  assert.equal(
    packet.toString("hex"),
    "525401000123456789abcdef0000000000000001000094aadd71bdc760f22a7637c41d51966108bf14cadb644b58a5141989bc62babaaae03b470e06e4",
  );

  const parsed = parseTunnelPacketHeader(packet);
  assert.ok(parsed);
  const opened = openTunnelPacket({ key: keys.c2gKey, ivSalt: keys.c2gIvSalt, parsed });
  assert.deepEqual(decodeTunnelFrame(opened), frame);
});

test("X25519 全零低阶点拒绝、AAD 篡改拦截、ReplayWindow256 与 10 种帧编解码", () => {
  assert.throws(() => parseX25519PublicKeyB64(Buffer.alloc(32, 0).toString("base64")));

  const a = generateX25519KeyPair();
  const b = generateX25519KeyPair();
  const secret = deriveX25519SharedSecret(a.privateKey, b.publicKeyRaw);
  const keys = deriveTunnelSessionKeys(secret, "fedcba9876543210");

  const packet = sealTunnelPacket({
    key: keys.c2gKey,
    ivSalt: keys.c2gIvSalt,
    flags: P2P_TUNNEL_FLAG_C2G,
    sessionIdBuf: Buffer.from("fedcba9876543210", "hex"),
    packetSeq: 1n,
    plaintext: encodeTunnelFrame({
      type: P2pTunnelFrameType.STREAM_DATA,
      streamId: 1,
      streamSeq: 1,
      data: Buffer.alloc(P2P_TUNNEL_MAX_STREAM_DATA_BYTES, 0x7a),
    }),
  });
  assert.ok(packet.length <= P2P_TUNNEL_MAX_PACKET_BYTES);

  const tampered = Buffer.from(packet);
  tampered[19] ^= 0x02;
  const parsedTampered = parseTunnelPacketHeader(tampered);
  assert.ok(parsedTampered);
  assert.equal(openTunnelPacket({ key: keys.c2gKey, ivSalt: keys.c2gIvSalt, parsed: parsedTampered }), undefined);

  const replay = new ReplayWindow256();
  assert.equal(replay.commit(1n), true);
  assert.equal(replay.commit(1n), false);
  assert.equal(replay.commit(300n), true);
  assert.equal(replay.commit(44n), false);
  assert.equal(replay.commit(45n), true);

  const frames = [
    { type: P2pTunnelFrameType.HELLO, tsMs: 111 },
    { type: P2pTunnelFrameType.HELLO_ACK, echoTsMs: 111 },
    { type: P2pTunnelFrameType.PING, tsMs: 222 },
    { type: P2pTunnelFrameType.PONG, echoTsMs: 222 },
    { type: P2pTunnelFrameType.STREAM_OPEN, streamId: 1, streamSeq: 0 },
    { type: P2pTunnelFrameType.STREAM_DATA, streamId: 1, streamSeq: 1, data: Buffer.from("abc") },
    { type: P2pTunnelFrameType.STREAM_FIN, streamId: 1, streamSeq: 2 },
    { type: P2pTunnelFrameType.STREAM_RST, streamId: 1, reasonCode: P2pStreamRstReason.TIMEOUT },
    {
      type: P2pTunnelFrameType.STREAM_ACK,
      streamId: 1,
      ackSeq: 2,
      sackMask: 0x80000001,
      recvWindowBytes: 72960,
    },
    { type: P2pTunnelFrameType.GOAWAY, reasonCode: P2pGoawayReason.CLIENT_CLOSE },
  ];
  for (const frame of frames) {
    assert.deepEqual(decodeTunnelFrame(encodeTunnelFrame(frame)), frame);
  }
});
