import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../l10n/protocol_text.dart';
import 'relay_e2ee_crypto.dart';
import 'relay_e2ee_trust_store.dart';

typedef RelayE2eeVerifyCallback =
    Future<bool> Function({
      required String gatewayId,
      required String safetyNumber,
      required String publicKey,
    });

typedef RelayE2eeKeyMismatchCallback =
    Future<bool> Function({
      required String gatewayId,
      required String expectedSafetyNumber,
      required String receivedSafetyNumber,
      required String expectedPublicKey,
      required String receivedPublicKey,
    });

class RelayE2eeException implements Exception {
  RelayE2eeException(this.code, this.message);

  final String code;
  final String message;

  @override
  String toString() => message;
}

class RelayE2eeSession {
  RelayE2eeSession({
    required this.sessionId,
    required this.gatewayId,
    required this.relayBaseUri,
    required this.identityPub,
    required this.safetyNumber,
    required this.expiresAt,
    required this.keys,
  });

  final String sessionId;
  final String gatewayId;
  final Uri relayBaseUri;
  final String identityPub;
  final String safetyNumber;
  final DateTime expiresAt;
  final RelayE2eeSessionKeys keys;

  int _rpcReqSeq = 0;
  final RelayE2eeReplayWindow64 rpcResWindow = RelayE2eeReplayWindow64();

  int nextRpcReqSeq() {
    _rpcReqSeq += 1;
    return _rpcReqSeq;
  }

  bool get isExpired => DateTime.now()
      .toUtc()
      .add(const Duration(seconds: 30))
      .isAfter(expiresAt);
}

class RelayE2eeSessionManager {
  RelayE2eeSessionManager({
    required RelayE2eeTrustStore keyStore,
    this.onVerifySafetyNumber,
    this.onKeyMismatch,
  }) : _keyStore = keyStore;

  final RelayE2eeTrustStore _keyStore;
  RelayE2eeVerifyCallback? onVerifySafetyNumber;
  RelayE2eeKeyMismatchCallback? onKeyMismatch;

  final Map<String, RelayE2eeSession> _sessions = {};
  final Map<String, Future<RelayE2eeSession>> _inFlightHandshakes = {};

  void configureTrustCallbacks({
    RelayE2eeVerifyCallback? onVerifySafetyNumber,
    RelayE2eeKeyMismatchCallback? onKeyMismatch,
  }) {
    this.onVerifySafetyNumber = onVerifySafetyNumber;
    this.onKeyMismatch = onKeyMismatch;
  }

  void invalidate(Uri relayBaseUri, {String? sessionId}) {
    final key = _cacheKey(relayBaseUri);
    final current = _sessions[key];
    if (current != null &&
        (sessionId == null || current.sessionId == sessionId)) {
      _sessions.remove(key);
    }
  }

  void clearAll() {
    _sessions.clear();
    _inFlightHandshakes.clear();
  }

  Future<RelayE2eeSession> ensureSession({
    required RelayE2eeTarget target,
    required http.Client rawClient,
  }) async {
    final key = _cacheKey(target.relayBaseUri);
    final cached = _sessions[key];
    if (cached != null && !cached.isExpired) {
      return cached;
    }
    final existingHandshake = _inFlightHandshakes[key];
    if (existingHandshake != null) {
      return existingHandshake;
    }
    final future = _performHandshake(target: target, rawClient: rawClient)
        .whenComplete(() {
          _inFlightHandshakes.remove(key);
        });
    _inFlightHandshakes[key] = future;
    return future;
  }

  Future<RelayE2eeSession> _performHandshake({
    required RelayE2eeTarget target,
    required http.Client rawClient,
  }) async {
    final clientEphemeral = await RelayE2eeEphemeralKeyPair.generate();
    final clientNonceBytes = randomSecureBytes(16);
    final clientNonce = encodeBase64UrlNoPad(clientNonceBytes);

    final handshakeUri = target.relayBaseUri.replace(
      path: '${target.relayBaseUri.path}$kRelayE2eeHandshakePath',
    );
    final response = await rawClient.post(
      handshakeUri,
      headers: const {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: jsonEncode({
        'version': kRelayE2eeProtocolVersion,
        'clientEphemeralPub': clientEphemeral.publicKeyRawBase64Url,
        'clientNonce': clientNonce,
      }),
    );

    Map<String, dynamic> body = const {};
    try {
      final decoded = jsonDecode(response.body);
      if (decoded is Map<String, dynamic>) {
        body = decoded;
      }
    } catch (_) {}

    if (response.statusCode != 200) {
      throw RelayE2eeException(
        body['error']?.toString() ?? 'e2ee_handshake_failed',
        body['message']?.toString() ??
            ProtocolText.current('端到端加密握手失败，请确认 Gateway 已升级。'),
      );
    }

    final version = body['version'];
    final sessionId = body['sessionId']?.toString() ?? '';
    final responseGatewayId = body['gatewayId']?.toString() ?? '';
    final identityPub = body['identityPub']?.toString() ?? '';
    final serverSafetyNumber = body['safetyNumber']?.toString() ?? '';
    final serverEphemeralPub = body['serverEphemeralPub']?.toString() ?? '';
    final serverNonce = body['serverNonce']?.toString() ?? '';
    final signature = body['signature']?.toString() ?? '';
    final expiresAtRaw = body['expiresAt']?.toString() ?? '';

    if (version != kRelayE2eeProtocolVersion ||
        responseGatewayId != target.gatewayId ||
        sessionId.isEmpty ||
        identityPub.isEmpty ||
        serverEphemeralPub.isEmpty ||
        serverNonce.isEmpty ||
        signature.isEmpty) {
      throw RelayE2eeException(
        'e2ee_handshake_invalid',
        ProtocolText.current('Gateway 返回了无效的端到端加密握手数据。'),
      );
    }

    final computedSafetyNumber = await computeE2eeSafetyNumber(
      target.gatewayId,
      identityPub,
    );
    if (serverSafetyNumber.isNotEmpty &&
        serverSafetyNumber != computedSafetyNumber) {
      throw RelayE2eeException(
        'e2ee_safety_number_mismatch',
        ProtocolText.current('端到端加密安全码校验不一致。'),
      );
    }

    final transcript = buildHandshakeTranscript(
      gatewayId: target.gatewayId,
      sessionId: sessionId,
      clientEphemeralPub: clientEphemeral.publicKeyRawBase64Url,
      clientNonce: clientNonce,
      serverEphemeralPub: serverEphemeralPub,
      serverNonce: serverNonce,
    );
    final verified = await verifyE2eeHandshakeSignature(
      transcript: transcript,
      signatureBase64Url: signature,
      identityPubBase64Url: identityPub,
    );
    if (!verified) {
      throw RelayE2eeException(
        'e2ee_signature_invalid',
        ProtocolText.current('Gateway 身份签名校验失败，连接已拒绝。'),
      );
    }

    await _verifyAndPinIdentity(
      gatewayId: target.gatewayId,
      identityPub: identityPub,
      safetyNumber: computedSafetyNumber,
    );

    final sharedSecret = await clientEphemeral.computeSharedSecret(
      serverEphemeralPub,
    );
    final serverNonceBytes = decodeBase64UrlNoPad(serverNonce);
    final keys = await deriveRelayE2eeSessionKeys(
      sharedSecret: sharedSecret,
      clientNonceBytes: clientNonceBytes,
      serverNonceBytes: serverNonceBytes,
      gatewayId: target.gatewayId,
      sessionId: sessionId,
    );

    final expiresAt =
        DateTime.tryParse(expiresAtRaw)?.toUtc() ??
        DateTime.now().toUtc().add(const Duration(hours: 23));
    final session = RelayE2eeSession(
      sessionId: sessionId,
      gatewayId: target.gatewayId,
      relayBaseUri: target.relayBaseUri,
      identityPub: identityPub,
      safetyNumber: computedSafetyNumber,
      expiresAt: expiresAt,
      keys: keys,
    );
    _sessions[_cacheKey(target.relayBaseUri)] = session;
    return session;
  }

  Future<void> _verifyAndPinIdentity({
    required String gatewayId,
    required String identityPub,
    required String safetyNumber,
  }) async {
    final pinned = await _keyStore.getPinned(gatewayId);
    if (pinned != null) {
      if (pinned.publicKey == identityPub) {
        return;
      }
      final allowReset = await onKeyMismatch?.call(
        gatewayId: gatewayId,
        expectedSafetyNumber: pinned.safetyNumber,
        receivedSafetyNumber: safetyNumber,
        expectedPublicKey: pinned.publicKey,
        receivedPublicKey: identityPub,
      );
      if (allowReset != true) {
        throw RelayE2eeException(
          'e2ee_key_mismatch',
          ProtocolText.current('检测到 Gateway 身份密钥变更，已拦截当前远程连接。'),
        );
      }
      await _keyStore.pin(
        gatewayId: gatewayId,
        publicKey: identityPub,
        safetyNumber: safetyNumber,
      );
      return;
    }

    if (onVerifySafetyNumber != null) {
      final trusted = await onVerifySafetyNumber!(
        gatewayId: gatewayId,
        safetyNumber: safetyNumber,
        publicKey: identityPub,
      );
      if (!trusted) {
        throw RelayE2eeException(
          'e2ee_trust_cancelled',
          ProtocolText.current('已取消安全码确认，远程加密连接未建立。'),
        );
      }
    }
    await _keyStore.pin(
      gatewayId: gatewayId,
      publicKey: identityPub,
      safetyNumber: safetyNumber,
    );
  }

  String _cacheKey(Uri relayBaseUri) =>
      '${relayBaseUri.scheme}://${relayBaseUri.authority}${relayBaseUri.path}';
}
