import 'dart:convert';
import 'dart:typed_data';

import 'package:rcodex_protocol/services/rcodex_crypto_engine.dart';

import 'p2p_tunnel_constants.dart';

/// X25519 临时密钥对封装（统一使用 32 字节原始公钥标准 Base64）。
class P2pTunnelKeyPair {
  P2pTunnelKeyPair._(this._privateKeyRaw32, this.publicKeyBytes)
    : publicKeyB64 = base64Encode(publicKeyBytes);
  final Uint8List _privateKeyRaw32;
  final Uint8List publicKeyBytes;
  final String publicKeyB64;
  static Future<P2pTunnelKeyPair> generate() => _create(null);
  static Future<P2pTunnelKeyPair> fromSeed(Uint8List seed32) async {
    if (seed32.length != 32) throw ArgumentError('Invalid seed');
    return _create(seed32);
  }

  static Future<P2pTunnelKeyPair> _create(Uint8List? seed) async {
    final pair = await getRcodexCryptoEngine().x25519GenerateKeyPair(
      seed: seed,
    );
    return P2pTunnelKeyPair._(pair.privateKey, pair.publicKey);
  }

  Future<Uint8List> computeSharedSecret(String peerPublicKeyB64) async {
    final Uint8List peerBytes;
    try {
      peerBytes = Uint8List.fromList(base64Decode(peerPublicKeyB64.trim()));
    } catch (_) {
      throw const FormatException('Invalid peer X25519 public key base64');
    }
    if (peerBytes.length != kP2pTunnelPublicKeyBytes) {
      throw const FormatException('Peer X25519 public key must be 32 bytes');
    }
    final secretBytes = await getRcodexCryptoEngine().x25519SharedSecret(
      privateKey: _privateKeyRaw32,
      peerPublicKey: peerBytes,
    );
    return secretBytes;
  }
}

/// 隧道双向 AES-256-GCM 密钥与 4 字节 IV salt。
class P2pTunnelSessionKeys {
  const P2pTunnelSessionKeys({
    required this.c2gKey,
    required this.c2gIvSalt,
    required this.g2cKey,
    required this.g2cIvSalt,
    required this.c2gKeyBytes,
    required this.g2cKeyBytes,
  });

  final Uint8List c2gKey;
  final Uint8List c2gIvSalt;
  final Uint8List g2cKey;
  final Uint8List g2cIvSalt;
  final Uint8List c2gKeyBytes;
  final Uint8List g2cKeyBytes;
}

/// HKDF-SHA256 派生 72 字节定向密钥材料：
/// `[0..32) c2gKey | [32..36) c2gIvSalt | [36..68) g2cKey | [68..72) g2cIvSalt`。
Future<P2pTunnelSessionKeys> deriveP2pTunnelSessionKeys({
  required Uint8List sharedSecret,
  required String sessionIdHex,
}) async {
  parseP2pTunnelSessionId(sessionIdHex);
  final normalizedId = sessionIdHex.trim();
  final bytes = await getRcodexCryptoEngine().hkdfSha256(
    ikm: sharedSecret,
    salt: utf8.encode(kP2pTunnelHkdfSalt),
    info: utf8.encode('$kP2pTunnelHkdfInfoPrefix$normalizedId'),
    outputLength: 72,
  );
  final c2gKeyBytes = Uint8List.fromList(bytes.sublist(0, 32));
  final c2gIvSalt = Uint8List.fromList(bytes.sublist(32, 36));
  final g2cKeyBytes = Uint8List.fromList(bytes.sublist(36, 68));
  final g2cIvSalt = Uint8List.fromList(bytes.sublist(68, 72));
  return P2pTunnelSessionKeys(
    c2gKey: c2gKeyBytes,
    c2gIvSalt: c2gIvSalt,
    g2cKey: g2cKeyBytes,
    g2cIvSalt: g2cIvSalt,
    c2gKeyBytes: c2gKeyBytes,
    g2cKeyBytes: g2cKeyBytes,
  );
}

/// 构造 12 字节 Nonce = `ivSalt(4B) || uint64be(packetSeq)(8B)`。
Uint8List buildP2pTunnelNonce(Uint8List ivSalt, int packetSeq) {
  if (ivSalt.length != kP2pTunnelIvSaltBytes || packetSeq <= 0) {
    throw ArgumentError('Invalid P2P tunnel nonce parameters');
  }
  final nonce = Uint8List(kP2pTunnelNonceBytes);
  nonce.setRange(0, kP2pTunnelIvSaltBytes, ivSalt);
  final view = ByteData.sublistView(nonce);
  final hi = packetSeq ~/ 0x100000000;
  final lo = packetSeq & 0xFFFFFFFF;
  view.setUint32(4, hi, Endian.big);
  view.setUint32(8, lo, Endian.big);
  return nonce;
}

/// 256-bit 滑动防重放窗口（记录 `maxSeq` 与 256-bit 位图）。
class P2pReplayWindow256 {
  static final BigInt _mask256 = (BigInt.one << 256) - BigInt.one;

  int _maxSeq = 0;
  BigInt _bitmap = BigInt.zero;

  int get maxSeq => _maxSeq;

  bool canAccept(int seq) {
    if (seq <= 0) return false;
    if (seq > _maxSeq) return true;
    final offset = _maxSeq - seq;
    if (offset >= 256) return false;
    return (_bitmap & (BigInt.one << offset)) == BigInt.zero;
  }

  bool commit(int seq) {
    if (!canAccept(seq)) return false;
    if (seq > _maxSeq) {
      final shift = seq - _maxSeq;
      if (shift >= 256) {
        _bitmap = BigInt.one;
      } else {
        _bitmap = ((_bitmap << shift) | BigInt.one) & _mask256;
      }
      _maxSeq = seq;
      return true;
    }
    final offset = _maxSeq - seq;
    _bitmap |= BigInt.one << offset;
    return true;
  }
}
