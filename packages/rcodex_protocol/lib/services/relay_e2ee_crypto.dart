import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'rcodex_crypto_engine.dart';

const int kRelayE2eeProtocolVersion = 1;
const String kRelayE2eeProtocolTag = 'rcodex-e2ee-v1';
const String kRelayE2eeHandshakePath = '/e2ee/handshake';
const String kRelayE2eeRpcPath = '/e2ee/rpc';
const String kRelayE2eeWsPath = '/e2ee/ws';

final RegExp _relayPrefixPattern = RegExp(r'^/(gw-[a-f0-9]{16})(?:/|$)');

class RelayE2eeTarget {
  const RelayE2eeTarget({
    required this.gatewayId,
    required this.relayBaseUri,
    required this.innerPathWithQuery,
    required this.innerPathname,
  });

  final String gatewayId;
  final Uri relayBaseUri;
  final String innerPathWithQuery;
  final String innerPathname;
}

RelayE2eeTarget? parseRelayE2eeTarget(Uri uri) {
  final match = _relayPrefixPattern.firstMatch(uri.path);
  if (match == null) {
    return null;
  }
  final gatewayId = match.group(1)!;
  final prefix = '/$gatewayId';
  var innerPathname = uri.path.substring(prefix.length);
  if (innerPathname.isEmpty) {
    innerPathname = '/';
  }
  final innerPathWithQuery = uri.hasQuery
      ? '$innerPathname?${uri.query}'
      : innerPathname;
  final relayBaseUri = Uri(
    scheme: uri.scheme,
    userInfo: uri.userInfo.isEmpty ? null : uri.userInfo,
    host: uri.host,
    port: uri.hasPort ? uri.port : null,
    path: prefix,
  );
  return RelayE2eeTarget(
    gatewayId: gatewayId,
    relayBaseUri: relayBaseUri,
    innerPathWithQuery: innerPathWithQuery,
    innerPathname: innerPathname,
  );
}

String? extractRelayGatewayIdFromBaseUrl(String baseUrl) {
  final uri = Uri.tryParse(baseUrl.trim());
  if (uri == null) {
    return null;
  }
  return parseRelayE2eeTarget(uri)?.gatewayId;
}

bool isPlaintextAllowedOverRelayPath(String pathname) {
  return pathname == '/healthz' ||
      pathname == kRelayE2eeHandshakePath ||
      pathname == kRelayE2eeRpcPath ||
      pathname == '/' ||
      pathname == '/console' ||
      pathname.startsWith('/console/');
}

String encodeBase64UrlNoPad(List<int> bytes) {
  return base64Url.encode(bytes).replaceAll('=', '');
}

Uint8List decodeBase64UrlNoPad(String value) {
  final normalized = base64Url.normalize(value.trim());
  return Uint8List.fromList(base64Url.decode(normalized));
}

Uint8List randomSecureBytes(int length) {
  final random = Random.secure();
  final bytes = Uint8List(length);
  for (var i = 0; i < length; i += 1) {
    bytes[i] = random.nextInt(256);
  }
  return bytes;
}

Future<String> computeE2eeSafetyNumber(
  String gatewayId,
  String identityPubBase64Url,
) async {
  final hash = await getRcodexCryptoEngine().sha256(
    data: utf8.encode('$gatewayId:$identityPubBase64Url'),
  );
  final buffer = StringBuffer();
  for (var i = 0; i < 12; i += 1) {
    if (i > 0 && i % 2 == 0) {
      buffer.write('-');
    }
    buffer.write(hash[i].toRadixString(16).padLeft(2, '0').toUpperCase());
  }
  return buffer.toString();
}

Uint8List buildHandshakeTranscript({
  required String gatewayId,
  required String sessionId,
  required String clientEphemeralPub,
  required String clientNonce,
  required String serverEphemeralPub,
  required String serverNonce,
}) {
  return Uint8List.fromList(
    utf8.encode(
      [
        kRelayE2eeProtocolTag,
        'handshake',
        gatewayId,
        sessionId,
        clientEphemeralPub,
        clientNonce,
        serverEphemeralPub,
        serverNonce,
      ].join('|'),
    ),
  );
}

Uint8List buildEnvelopeAad({
  required String kind,
  required String gatewayId,
  required String sessionId,
  required int seq,
  String? streamNonce,
}) {
  final parts = <String>[kRelayE2eeProtocolTag, kind, gatewayId, sessionId];
  if (streamNonce != null) {
    parts.add(streamNonce);
  }
  parts.add(seq.toString());
  return Uint8List.fromList(utf8.encode(parts.join('|')));
}

Uint8List buildAesGcmNonce(Uint8List ivSalt, int seq) {
  if (ivSalt.length != 4 || seq <= 0) {
    throw ArgumentError('Invalid AES-GCM nonce parameters');
  }
  final nonce = Uint8List(12);
  nonce.setRange(0, 4, ivSalt);
  var remaining = BigInt.from(seq);
  for (var i = 11; i >= 4; i -= 1) {
    nonce[i] = (remaining & BigInt.from(0xff)).toInt();
    remaining = remaining >> 8;
  }
  return nonce;
}

class RelayE2eeReplayWindow64 {
  int _highestSeq = 0;
  BigInt _seenMask = BigInt.zero;

  bool canAccept(int seq) {
    if (seq <= 0) return false;
    if (seq > _highestSeq) return true;
    final offset = _highestSeq - seq;
    if (offset >= 64) return false;
    return (_seenMask & (BigInt.one << offset)) == BigInt.zero;
  }

  bool commit(int seq) {
    if (!canAccept(seq)) return false;
    if (seq > _highestSeq) {
      final shift = seq - _highestSeq;
      if (shift >= 64) {
        _seenMask = BigInt.one;
      } else {
        final mask64 = (BigInt.one << 64) - BigInt.one;
        _seenMask = ((_seenMask << shift) | BigInt.one) & mask64;
      }
      _highestSeq = seq;
      return true;
    }
    final offset = _highestSeq - seq;
    _seenMask |= BigInt.one << offset;
    return true;
  }
}

class RelayE2eeSessionKeys {
  const RelayE2eeSessionKeys({
    required this.c2gKey,
    required this.g2cKey,
    required this.c2gRaw,
    required this.g2cRaw,
    required this.c2gIvSalt,
    required this.g2cIvSalt,
  });

  final Uint8List c2gKey;
  final Uint8List g2cKey;
  final Uint8List c2gRaw;
  final Uint8List g2cRaw;
  final Uint8List c2gIvSalt;
  final Uint8List g2cIvSalt;
}

class RelayE2eeEphemeralKeyPair {
  RelayE2eeEphemeralKeyPair._(
    this._privateKeyRaw32,
    this.publicKeyRawBase64Url,
  );
  final Uint8List _privateKeyRaw32;
  final String publicKeyRawBase64Url;
  static Future<RelayE2eeEphemeralKeyPair> generate() async {
    final pair = await getRcodexCryptoEngine().p256GenerateKeyPair();
    return RelayE2eeEphemeralKeyPair._(
      pair.privateKey,
      encodeBase64UrlNoPad(pair.publicKey),
    );
  }

  Future<Uint8List> computeSharedSecret(
    String peerUncompressedBase64Url,
  ) async {
    final peerBytes = decodeBase64UrlNoPad(peerUncompressedBase64Url);
    if (peerBytes.length != 65 || peerBytes[0] != 0x04) {
      throw const FormatException('Invalid P-256 uncompressed public key');
    }
    return getRcodexCryptoEngine().p256SharedSecret(
      privateKey: _privateKeyRaw32,
      peerPublicKey: peerBytes,
    );
  }
}

Future<bool> verifyE2eeHandshakeSignature({
  required Uint8List transcript,
  required String signatureBase64Url,
  required String identityPubBase64Url,
}) async {
  try {
    return await getRcodexCryptoEngine().p256VerifyEcdsaSha256(
      message: transcript,
      signature: decodeBase64UrlNoPad(signatureBase64Url),
      publicKey: decodeBase64UrlNoPad(identityPubBase64Url),
    );
  } on FormatException {
    return false;
  }
}

Future<RelayE2eeSessionKeys> deriveRelayE2eeSessionKeys({
  required Uint8List sharedSecret,
  required Uint8List clientNonceBytes,
  required Uint8List serverNonceBytes,
  required String gatewayId,
  required String sessionId,
}) async {
  final nonceConcat = Uint8List(
    clientNonceBytes.length + serverNonceBytes.length,
  );
  nonceConcat.setRange(0, clientNonceBytes.length, clientNonceBytes);
  nonceConcat.setRange(
    clientNonceBytes.length,
    nonceConcat.length,
    serverNonceBytes,
  );
  final saltHash = await getRcodexCryptoEngine().sha256(data: nonceConcat);
  return _deriveKeyBlock(
    ikm: sharedSecret,
    salt: saltHash,
    info: utf8.encode('$kRelayE2eeProtocolTag|keys|$gatewayId|$sessionId'),
  );
}

Future<RelayE2eeSessionKeys> deriveRelayE2eeWsKeys({
  required RelayE2eeSessionKeys sessionKeys,
  required Uint8List streamNonceBytes,
  required String gatewayId,
  required String sessionId,
}) async {
  final ikm = Uint8List(64);
  ikm.setRange(0, 32, sessionKeys.c2gRaw);
  ikm.setRange(32, 64, sessionKeys.g2cRaw);
  return _deriveKeyBlock(
    ikm: ikm,
    salt: streamNonceBytes,
    info: utf8.encode('$kRelayE2eeProtocolTag|ws-keys|$gatewayId|$sessionId'),
  );
}

Future<RelayE2eeSessionKeys> _deriveKeyBlock({
  required Uint8List ikm,
  required Uint8List salt,
  required Uint8List info,
}) async {
  final bytes = await getRcodexCryptoEngine().hkdfSha256(
    ikm: ikm,
    salt: salt,
    info: info,
    outputLength: 72,
  );
  final c2gRaw = Uint8List.fromList(bytes.sublist(0, 32));
  final g2cRaw = Uint8List.fromList(bytes.sublist(32, 64));
  return RelayE2eeSessionKeys(
    c2gKey: c2gRaw,
    g2cKey: g2cRaw,
    c2gRaw: c2gRaw,
    g2cRaw: g2cRaw,
    c2gIvSalt: Uint8List.fromList(bytes.sublist(64, 68)),
    g2cIvSalt: Uint8List.fromList(bytes.sublist(68, 72)),
  );
}

Future<Uint8List> encryptRelayE2eeAesGcm({
  required Uint8List key,
  required Uint8List ivSalt,
  required int seq,
  required Uint8List aad,
  required Uint8List plaintext,
}) async {
  return getRcodexCryptoEngine().aes256GcmEncrypt(
    key: key,
    nonce: buildAesGcmNonce(ivSalt, seq),
    aad: aad,
    plaintext: plaintext,
  );
}

Future<Uint8List> decryptRelayE2eeAesGcm({
  required Uint8List key,
  required Uint8List ivSalt,
  required int seq,
  required Uint8List aad,
  required Uint8List ciphertextWithTag,
}) async {
  if (ciphertextWithTag.length < 16) {
    throw const FormatException('Ciphertext too short');
  }
  return getRcodexCryptoEngine().aes256GcmDecrypt(
    key: key,
    nonce: buildAesGcmNonce(ivSalt, seq),
    aad: aad,
    ciphertextWithTag: ciphertextWithTag,
  );
}
