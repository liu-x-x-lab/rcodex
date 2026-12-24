import 'dart:typed_data';

/// RUDP-Mux v1 协议常量（与 Gateway `p2p-tunnel-protocol.ts` 保持字节级一致）。
const int kP2pTunnelMagic0 = 0x52; // 'R'
const int kP2pTunnelMagic1 = 0x54; // 'T'
const int kP2pTunnelVersion = 0x01;
const int kP2pTunnelFlagC2G = 0x00;
const int kP2pTunnelFlagG2C = 0x01;
const int kP2pTunnelHeaderSize = 22;
const int kP2pTunnelAuthTagSize = 16;
const int kP2pTunnelMinDatagramBytes =
    kP2pTunnelHeaderSize + kP2pTunnelAuthTagSize;
const int kP2pTunnelMaxDatagramBytes = 1200;
const int kP2pTunnelMaxStreamDataBytes = 1140;
const int kP2pTunnelDefaultRecvWindowBytes = 64 * kP2pTunnelMaxStreamDataBytes;
const int kP2pTunnelMaxOutOfOrderFrames = 64;
const int kP2pTunnelMaxStreams = 64;
const int kP2pTunnelSessionIdBytes = 8;
const int kP2pTunnelPublicKeyBytes = 32;
const int kP2pTunnelIvSaltBytes = 4;
const int kP2pTunnelNonceBytes = 12;

const String kP2pTunnelHkdfSalt = 'rcodex-p2p-tunnel-salt-v1';
const String kP2pTunnelHkdfInfoPrefix = 'rcodex-p2p-tunnel-v1:';

final RegExp _sessionIdHexPattern = RegExp(r'^[0-9a-f]{16}$');

/// 校验并解析 16 位小写 hex 会话 ID 为 8 字节二进制。
Uint8List parseP2pTunnelSessionId(String sessionIdHex) {
  final normalized = sessionIdHex.trim();
  if (!_sessionIdHexPattern.hasMatch(normalized)) {
    throw FormatException('Invalid P2P tunnel sessionId: $sessionIdHex');
  }
  final out = Uint8List(kP2pTunnelSessionIdBytes);
  for (var i = 0; i < kP2pTunnelSessionIdBytes; i += 1) {
    out[i] = int.parse(normalized.substring(i * 2, i * 2 + 2), radix: 16);
  }
  return out;
}

String formatP2pTunnelSessionId(Uint8List sessionIdBytes) {
  if (sessionIdBytes.length != kP2pTunnelSessionIdBytes) {
    throw ArgumentError.value(
      sessionIdBytes.length,
      'sessionIdBytes',
      '必须为 8 字节',
    );
  }
  final buf = StringBuffer();
  for (final byte in sessionIdBytes) {
    buf.write(byte.toRadixString(16).padLeft(2, '0'));
  }
  return buf.toString();
}
