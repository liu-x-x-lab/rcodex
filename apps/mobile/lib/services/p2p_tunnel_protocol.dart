import 'dart:typed_data';

import 'package:rcodex_protocol/services/rcodex_crypto_engine.dart';

import 'p2p/p2p_tunnel_constants.dart';
import 'p2p/p2p_tunnel_crypto.dart';
import 'p2p/p2p_tunnel_frames.dart';

export 'p2p/p2p_tunnel_constants.dart';
export 'p2p/p2p_tunnel_crypto.dart';
export 'p2p/p2p_tunnel_frames.dart';

/// 构造 22 字节外层报文头（同时作为 AES-256-GCM AAD）。
Uint8List buildP2pTunnelHeader({
  required P2pTunnelDirection direction,
  required Uint8List sessionIdBytes,
  required int packetSeq,
}) {
  if (sessionIdBytes.length != kP2pTunnelSessionIdBytes) {
    throw ArgumentError.value(
      sessionIdBytes.length,
      'sessionIdBytes',
      '必须为 8 字节',
    );
  }
  if (packetSeq <= 0) {
    throw ArgumentError.value(packetSeq, 'packetSeq', '必须 >= 1');
  }
  final header = Uint8List(kP2pTunnelHeaderSize);
  header[0] = kP2pTunnelMagic0;
  header[1] = kP2pTunnelMagic1;
  header[2] = kP2pTunnelVersion;
  header[3] = direction.flag;
  header.setRange(4, 12, sessionIdBytes);
  final view = ByteData.sublistView(header);
  final hi = packetSeq ~/ 0x100000000;
  final lo = packetSeq & 0xFFFFFFFF;
  view.setUint32(12, hi, Endian.big);
  view.setUint32(16, lo, Endian.big);
  header[20] = 0x00;
  header[21] = 0x00;
  return header;
}

class P2pTunnelDecodedHeader {
  const P2pTunnelDecodedHeader({
    required this.direction,
    required this.sessionIdBytes,
    required this.packetSeq,
    required this.reserved,
  });

  final P2pTunnelDirection direction;
  final Uint8List sessionIdBytes;
  final int packetSeq;
  final int reserved;
}

P2pTunnelDecodedHeader? parseP2pTunnelHeader(Uint8List datagram) {
  if (datagram.length < kP2pTunnelMinDatagramBytes ||
      datagram.length > kP2pTunnelMaxDatagramBytes) {
    return null;
  }
  if (datagram[0] != kP2pTunnelMagic0 ||
      datagram[1] != kP2pTunnelMagic1 ||
      datagram[2] != kP2pTunnelVersion) {
    return null;
  }
  final direction = P2pTunnelDirection.fromFlag(datagram[3]);
  if (direction == null) return null;
  final view = ByteData.sublistView(datagram);
  final hi = view.getUint32(12, Endian.big);
  final lo = view.getUint32(16, Endian.big);
  // Dart int 在 64 位 VM 上可安全表示 2^53 以内递增序号；超过时拒绝避免精度丢失。
  if (hi > 0x001FFFFF) return null;
  final packetSeq = hi * 0x100000000 + lo;
  if (packetSeq <= 0) return null;
  final reserved = view.getUint16(20, Endian.big);
  if (reserved != 0) return null;
  return P2pTunnelDecodedHeader(
    direction: direction,
    sessionIdBytes: Uint8List.sublistView(datagram, 4, 12),
    packetSeq: packetSeq,
    reserved: reserved,
  );
}

/// 加密并封装单个 RUDP-Mux v1 UDP 报文（总长严格 <= 1200B）。
Future<Uint8List> sealP2pTunnelPacket({
  required P2pTunnelSessionKeys keys,
  required P2pTunnelDirection direction,
  required Uint8List sessionIdBytes,
  required int packetSeq,
  required P2pTunnelFrame frame,
}) async {
  final plaintext = encodeP2pTunnelFrame(frame);
  final totalLength =
      kP2pTunnelHeaderSize + plaintext.length + kP2pTunnelAuthTagSize;
  if (totalLength > kP2pTunnelMaxDatagramBytes) {
    throw ArgumentError(
      'Encoded P2P tunnel datagram exceeds $kP2pTunnelMaxDatagramBytes bytes ($totalLength)',
    );
  }
  final header = buildP2pTunnelHeader(
    direction: direction,
    sessionIdBytes: sessionIdBytes,
    packetSeq: packetSeq,
  );
  final key = direction == P2pTunnelDirection.clientToGateway
      ? keys.c2gKey
      : keys.g2cKey;
  final ivSalt = direction == P2pTunnelDirection.clientToGateway
      ? keys.c2gIvSalt
      : keys.g2cIvSalt;
  final nonce = buildP2pTunnelNonce(ivSalt, packetSeq);
  final box = await getRcodexCryptoEngine().aes256GcmEncrypt(
    key: key,
    nonce: nonce,
    aad: header,
    plaintext: plaintext,
  );
  final packet = Uint8List(totalLength)
    ..setAll(0, header)
    ..setAll(kP2pTunnelHeaderSize, box);
  return packet;
}

class P2pTunnelUnsealedPacket {
  const P2pTunnelUnsealedPacket({required this.packetSeq, required this.frame});

  final int packetSeq;
  final P2pTunnelFrame frame;
}

/// 校验头部、防重放窗口并解密单个 RUDP-Mux v1 UDP 报文。
/// 仅在 AEAD 验签通过后才提交防重放窗口，防止伪造大序号包污染窗口状态。
Future<P2pTunnelUnsealedPacket?> unsealP2pTunnelPacket({
  required Uint8List datagram,
  required P2pTunnelSessionKeys keys,
  required P2pTunnelDirection expectedDirection,
  required Uint8List expectedSessionIdBytes,
  required P2pReplayWindow256 replayWindow,
}) async {
  final header = parseP2pTunnelHeader(datagram);
  if (header == null) return null;
  if (header.direction != expectedDirection) return null;
  if (expectedSessionIdBytes.length != kP2pTunnelSessionIdBytes) return null;
  for (var i = 0; i < kP2pTunnelSessionIdBytes; i += 1) {
    if (header.sessionIdBytes[i] != expectedSessionIdBytes[i]) return null;
  }
  if (!replayWindow.canAccept(header.packetSeq)) return null;

  final aad = Uint8List.sublistView(datagram, 0, kP2pTunnelHeaderSize);
  final key = expectedDirection == P2pTunnelDirection.clientToGateway
      ? keys.c2gKey
      : keys.g2cKey;
  final ivSalt = expectedDirection == P2pTunnelDirection.clientToGateway
      ? keys.c2gIvSalt
      : keys.g2cIvSalt;
  final nonce = buildP2pTunnelNonce(ivSalt, header.packetSeq);

  final Uint8List plaintextList;
  try {
    plaintextList = await getRcodexCryptoEngine().aes256GcmDecrypt(
      key: key,
      nonce: nonce,
      aad: aad,
      ciphertextWithTag: Uint8List.sublistView(datagram, kP2pTunnelHeaderSize),
    );
  } catch (_) {
    return null;
  }

  final frame = decodeP2pTunnelFrame(plaintextList);
  if (frame == null) return null;
  if (!replayWindow.commit(header.packetSeq)) return null;
  return P2pTunnelUnsealedPacket(packetSeq: header.packetSeq, frame: frame);
}
