import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pointycastle/ecc/api.dart' as pc_ecc;
import 'package:pointycastle/ecc/curves/secp256r1.dart';
import 'package:pointycastle/export.dart' as pc;
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/models/gateway_connection_qr.dart';
import 'package:remote_vibecoding_mobile/services/relay_e2ee_crypto.dart';
import 'package:remote_vibecoding_mobile/services/relay_e2ee_http_client.dart';
import 'package:remote_vibecoding_mobile/services/relay_e2ee_session.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _TestGatewayE2eePeer {
  _TestGatewayE2eePeer(this.gatewayId) {
    final domain = ECCurve_secp256r1();
    final rng = pc.FortunaRandom()..seed(pc.KeyParameter(randomSecureBytes(32)));
    final gen = pc.ECKeyGenerator()
      ..init(
        pc.ParametersWithRandom(pc.ECKeyGeneratorParameters(domain), rng),
      );
    final pair = gen.generateKeyPair();
    identityPriv = pair.privateKey;
    identityPub = encodeBase64UrlNoPad(
      pair.publicKey.Q!.getEncoded(false),
    );
  }

  final String gatewayId;
  late final pc_ecc.ECPrivateKey identityPriv;
  late final String identityPub;

  String? activeSessionId;
  RelayE2eeSessionKeys? activeKeys;
  int resSeq = 0;

  Future<Map<String, dynamic>> handleHandshake(Map<String, dynamic> req) async {
    final serverEphemeral = await RelayE2eeEphemeralKeyPair.generate();
    final clientPub = req['clientEphemeralPub'] as String;
    final clientNonce = req['clientNonce'] as String;
    final serverNonceBytes = randomSecureBytes(16);
    final serverNonce = encodeBase64UrlNoPad(serverNonceBytes);
    final sessionId = List.generate(
      16,
      (_) => randomSecureBytes(1)[0].toRadixString(16).padLeft(2, '0'),
    ).join();

    final sharedSecret = await serverEphemeral.computeSharedSecret(clientPub);
    activeSessionId = sessionId;
    activeKeys = await deriveRelayE2eeSessionKeys(
      sharedSecret: sharedSecret,
      clientNonceBytes: decodeBase64UrlNoPad(clientNonce),
      serverNonceBytes: serverNonceBytes,
      gatewayId: gatewayId,
      sessionId: sessionId,
    );
    resSeq = 0;

    final transcript = buildHandshakeTranscript(
      gatewayId: gatewayId,
      sessionId: sessionId,
      clientEphemeralPub: clientPub,
      clientNonce: clientNonce,
      serverEphemeralPub: serverEphemeral.publicKeyRawBase64Url,
      serverNonce: serverNonce,
    );
    final signature = _signP1363(transcript);
    final safetyNumber = await computeE2eeSafetyNumber(gatewayId, identityPub);

    return {
      'version': 1,
      'sessionId': sessionId,
      'gatewayId': gatewayId,
      'identityPub': identityPub,
      'safetyNumber': safetyNumber,
      'serverEphemeralPub': serverEphemeral.publicKeyRawBase64Url,
      'serverNonce': serverNonce,
      'expiresAt': DateTime.now()
          .toUtc()
          .add(const Duration(hours: 24))
          .toIso8601String(),
      'signature': signature,
    };
  }

  String _signP1363(Uint8List message) {
    final rng = pc.FortunaRandom()..seed(pc.KeyParameter(randomSecureBytes(32)));
    final signer = pc.ECDSASigner(pc.SHA256Digest())
      ..init(
        true,
        pc.ParametersWithRandom(
          pc.PrivateKeyParameter<pc_ecc.ECPrivateKey>(identityPriv),
          rng,
        ),
      );
    final sig = signer.generateSignature(message) as pc.ECSignature;
    final out = Uint8List(64);
    out.setRange(0, 32, _bigInt32(sig.r));
    out.setRange(32, 64, _bigInt32(sig.s));
    return encodeBase64UrlNoPad(out);
  }

  Uint8List _bigInt32(BigInt value) {
    final bytes = Uint8List(32);
    var v = value;
    for (var i = 31; i >= 0; i -= 1) {
      bytes[i] = (v & BigInt.from(0xff)).toInt();
      v = v >> 8;
    }
    return bytes;
  }
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    ServiceRegistry.relayE2eeKeyStore.clearMemoryCacheForTesting();
    ServiceRegistry.relayE2eeSession.clearAll();
  });

  test('Node.js 黄金向量在 Dart 侧完成验签、安全码一致与 AES-GCM 解密', () async {
    const gatewayId = 'gw-0123456789abcdef';
    const clientPub =
        'BOyIQytHsjMXJvs15jLEVcvAYxNa2SljiSCRAzGJWZD_aKzq8t0K0ShIT99Jl48moXFVineWwxaFvIA67WR4VwQ';
    const clientNonce = 'qBgv6H3ejsBdNEEluDH4ow';
    const sharedSecretBase64 = 'rudg3QwYaBs1UztRsfsOY0P5ypYQARa+uJ3Wa84rpGE=';
    const sessionId = 'ecf55aba2a662434ba0a2161aeb67fea';
    const identityPub =
        'BCqb7F3BIGhjW2T9uyONW_dbntooE4wiCLUiKoYCWt0xtsWjhDFhF9nOVJzSr22J0jPpaTgmlmInDGGZ0LEPHPI';
    const expectedSafety = 'D936-5038-1F93-BB79-7462-DA3A';
    const serverEphemeralPub =
        'BEakpJyGIZxxLMtthKzQfp1I6OLFqkGDLR6HCTdHMWM1MP3CHORripYPC5cTbdIXkQGulHuVVUYoRhMiwqdTwqE';
    const serverNonce = 'upKicFEnYH2XYefr88xZ7g';
    const signature =
        'i38t3ZkSHOJqMWoQM61HC5CADWHX0n52jyxc_4F9REYLw_nFSMgneH3oHIXDvAE8ABTcj-Bb8F-BsPLaGRAMRQ';
    const ciphertextBase64 =
        'bQHprWoBglvm36eaZDGnij8qX66vJpjV33FPez0fSC1vQWacBwIek9V6rP0KMnhGucC6IlVjLRP6B4XBiFg=';

    final safety = await computeE2eeSafetyNumber(gatewayId, identityPub);
    expect(safety, expectedSafety);

    final transcript = buildHandshakeTranscript(
      gatewayId: gatewayId,
      sessionId: sessionId,
      clientEphemeralPub: clientPub,
      clientNonce: clientNonce,
      serverEphemeralPub: serverEphemeralPub,
      serverNonce: serverNonce,
    );
    expect(
      await verifyE2eeHandshakeSignature(
        transcript: transcript,
        signatureBase64Url: signature,
        identityPubBase64Url: identityPub,
      ),
      isTrue,
    );

    // 篡改 1 字节签名必须验签失败
    final tamperedSig = decodeBase64UrlNoPad(signature);
    tamperedSig[0] ^= 0xff;
    expect(
      await verifyE2eeHandshakeSignature(
        transcript: transcript,
        signatureBase64Url: encodeBase64UrlNoPad(tamperedSig),
        identityPubBase64Url: identityPub,
      ),
      isFalse,
    );

    final keys = await deriveRelayE2eeSessionKeys(
      sharedSecret: Uint8List.fromList(base64Decode(sharedSecretBase64)),
      clientNonceBytes: decodeBase64UrlNoPad(clientNonce),
      serverNonceBytes: decodeBase64UrlNoPad(serverNonce),
      gatewayId: gatewayId,
      sessionId: sessionId,
    );
    final aad = buildEnvelopeAad(
      kind: 'rpc-res',
      gatewayId: gatewayId,
      sessionId: sessionId,
      seq: 1,
    );
    final decrypted = await decryptRelayE2eeAesGcm(
      key: keys.g2cKey,
      ivSalt: keys.g2cIvSalt,
      seq: 1,
      aad: aad,
      ciphertextWithTag: Uint8List.fromList(base64Decode(ciphertextBase64)),
    );
    expect(
      utf8.decode(decrypted),
      '{"ok":true,"secret":"cross-lang-node-to-dart"}',
    );
  });

  test('扫码 URI 正确提取带外 e2eePk 且局域网 /healthz 自动绑定公钥', () async {
    const gatewayId = 'gw-1122334455667788';
    const pubKey =
        'BCqb7F3BIGhjW2T9uyONW_dbntooE4wiCLUiKoYCWt0xtsWjhDFhF9nOVJzSr22J0jPpaTgmlmInDGGZ0LEPHPI';
    final qr = GatewayConnectionQrPayload.parse(
      'rcodex-gateway://login?baseUrl=https%3A%2F%2Frelay.rcodex.org%2F$gatewayId&pairingToken=pt-123&e2eePk=$pubKey',
    );
    expect(qr.e2eePk, pubKey);

    await ServiceRegistry.relayE2eeKeyStore.pinFromQrPayload(
      baseUrl: qr.baseUrl,
      e2eePublicKey: qr.e2eePk,
    );
    final pinned = await ServiceRegistry.relayE2eeKeyStore.getPinned(gatewayId);
    expect(pinned?.publicKey, pubKey);

    // Relay 自身的 /healthz 不可自动绑定未信任的公钥
    await ServiceRegistry.relayE2eeKeyStore.tryAutoPinFromHealthPayload(
      Uri.parse('https://relay.rcodex.org/gw-aabbccddeeff0011/healthz'),
      {
        'relayE2ee': {
          'gatewayId': 'gw-aabbccddeeff0011',
          'publicKey': pubKey,
        },
      },
    );
    expect(
      await ServiceRegistry.relayE2eeKeyStore.getPinned('gw-aabbccddeeff0011'),
      isNull,
    );

    // 局域网直连 /healthz 自动绑定公钥
    await ServiceRegistry.relayE2eeKeyStore.tryAutoPinFromHealthPayload(
      Uri.parse('http://192.168.1.10:8787/healthz'),
      {
        'relayE2ee': {
          'gatewayId': 'gw-aabbccddeeff0011',
          'publicKey': pubKey,
        },
      },
    );
    expect(
      (await ServiceRegistry.relayE2eeKeyStore.getPinned('gw-aabbccddeeff0011'))
          ?.publicKey,
      pubKey,
    );
  });

  test('RelayE2eeHttpClient 透传局域网、加密 Relay 请求、过期自动重握手并拦截密钥突变', () async {
    const gatewayId = 'gw-9988776655443322';
    var peer = _TestGatewayE2eePeer(gatewayId);
    var expiredOnce = false;
    final observedWirePaths = <String>[];
    final observedWireBodies = <String>[];

    final mockInner = MockClient((request) async {
      observedWirePaths.add(request.url.path);
      observedWireBodies.add(request.body);
      if (request.url.host == '192.168.1.20') {
        return http.Response('{"lan":true}', 200);
      }
      if (request.url.path == '/$gatewayId/e2ee/handshake') {
        final hs = await peer.handleHandshake(
          jsonDecode(request.body) as Map<String, dynamic>,
        );
        return http.Response(jsonEncode(hs), 200);
      }
      if (request.url.path == '/$gatewayId/e2ee/rpc') {
        if (!expiredOnce) {
          expiredOnce = true;
          return http.Response(
            jsonEncode({'error': 'e2ee_session_expired', 'message': 'expired'}),
            401,
          );
        }
        final env = jsonDecode(request.body) as Map<String, dynamic>;
        final seq = env['seq'] as int;
        final aad = buildEnvelopeAad(
          kind: 'rpc-req',
          gatewayId: gatewayId,
          sessionId: peer.activeSessionId!,
          seq: seq,
        );
        final plain = await decryptRelayE2eeAesGcm(
          key: peer.activeKeys!.c2gKey,
          ivSalt: peer.activeKeys!.c2gIvSalt,
          seq: seq,
          aad: aad,
          ciphertextWithTag: Uint8List.fromList(
            base64Decode(env['ciphertextBase64'] as String),
          ),
        );
        final innerReq = jsonDecode(utf8.decode(plain)) as Map<String, dynamic>;
        peer.resSeq += 1;
        final resAad = buildEnvelopeAad(
          kind: 'rpc-res',
          gatewayId: gatewayId,
          sessionId: peer.activeSessionId!,
          seq: peer.resSeq,
        );
        final innerRes = {
          'statusCode': 200,
          'headers': {'content-type': 'application/json'},
          'bodyBase64': base64Encode(
            utf8.encode(
              jsonEncode({
                'echoPath': innerReq['path'],
                'echoAuth': (innerReq['headers'] as Map)['authorization'],
                'echoBody': utf8.decode(
                  base64Decode(innerReq['bodyBase64'] as String),
                ),
              }),
            ),
          ),
        };
        final cipher = await encryptRelayE2eeAesGcm(
          key: peer.activeKeys!.g2cKey,
          ivSalt: peer.activeKeys!.g2cIvSalt,
          seq: peer.resSeq,
          aad: resAad,
          plaintext: Uint8List.fromList(utf8.encode(jsonEncode(innerRes))),
        );
        return http.Response(
          jsonEncode({
            'version': 1,
            'sessionId': peer.activeSessionId,
            'seq': peer.resSeq,
            'ciphertextBase64': base64Encode(cipher),
          }),
          200,
        );
      }
      return http.Response('not found', 404);
    });

    var verifyCount = 0;
    var mismatchCount = 0;
    final sessionManager = RelayE2eeSessionManager(
      keyStore: ServiceRegistry.relayE2eeKeyStore,
      onVerifySafetyNumber: ({
        required gatewayId,
        required safetyNumber,
        required publicKey,
      }) async {
        verifyCount += 1;
        return true;
      },
      onKeyMismatch: ({
        required gatewayId,
        required expectedSafetyNumber,
        required receivedSafetyNumber,
        required expectedPublicKey,
        required receivedPublicKey,
      }) async {
        mismatchCount += 1;
        return false;
      },
    );
    final client = RelayE2eeHttpClient(
      inner: mockInner,
      sessionManager: sessionManager,
    );

    // 1. 局域网直连透传
    final lanRes = await client.get(Uri.parse('http://192.168.1.20:8787/sessions'));
    expect(lanRes.statusCode, 200);
    expect(lanRes.body, '{"lan":true}');
    expect(verifyCount, 0);

    // 2. Relay 请求：自动握手 -> 首次遇到 401 e2ee_session_expired -> 自动重握手重试成功
    observedWirePaths.clear();
    observedWireBodies.clear();
    final relayRes = await client.post(
      Uri.parse('https://relay.rcodex.org/$gatewayId/sessions?limit=5'),
      headers: const {
        'Authorization': 'Bearer mobile-super-secret',
        'Content-Type': 'application/json',
      },
      body: '{"prompt":"mobile-secret-prompt"}',
    );
    expect(relayRes.statusCode, 200);
    expect(verifyCount, 1);
    expect(jsonDecode(relayRes.body), {
      'echoPath': '/sessions?limit=5',
      'echoAuth': 'Bearer mobile-super-secret',
      'echoBody': '{"prompt":"mobile-secret-prompt"}',
    });

    // 验证明文业务路径、Token、提示词未泄漏到 Relay 线缆
    final dump = '${observedWirePaths.join(' ')} ${observedWireBodies.join(' ')}';
    expect(dump.contains('mobile-super-secret'), isFalse);
    expect(dump.contains('mobile-secret-prompt'), isFalse);
    expect(dump.contains('/sessions?limit=5'), isFalse);

    // 3. Gateway 公钥突变时硬拦截
    sessionManager.clearAll();
    peer = _TestGatewayE2eePeer(gatewayId);
    await expectLater(
      () => client.get(Uri.parse('https://relay.rcodex.org/$gatewayId/sessions')),
      throwsA(
        isA<RelayE2eeException>().having(
          (e) => e.code,
          'code',
          'e2ee_key_mismatch',
        ),
      ),
    );
    expect(mismatchCount, 1);
  });

  test('RelayE2eeHttpClient 注入 accept-encoding: gzip 并透明解压 gzip/304 响应', () async {
    const gatewayId = 'gw-1122334455667788';
    final peer = _TestGatewayE2eePeer(gatewayId);
    String? observedAcceptEncoding;
    var callIndex = 0;

    final mockInner = MockClient((request) async {
      if (request.url.path == '/$gatewayId/e2ee/handshake') {
        final hs = await peer.handleHandshake(
          jsonDecode(request.body) as Map<String, dynamic>,
        );
        return http.Response(jsonEncode(hs), 200);
      }
      if (request.url.path == '/$gatewayId/e2ee/rpc') {
        final env = jsonDecode(request.body) as Map<String, dynamic>;
        final seq = env['seq'] as int;
        final aad = buildEnvelopeAad(
          kind: 'rpc-req',
          gatewayId: gatewayId,
          sessionId: peer.activeSessionId!,
          seq: seq,
        );
        final plain = await decryptRelayE2eeAesGcm(
          key: peer.activeKeys!.c2gKey,
          ivSalt: peer.activeKeys!.c2gIvSalt,
          seq: seq,
          aad: aad,
          ciphertextWithTag: Uint8List.fromList(
            base64Decode(env['ciphertextBase64'] as String),
          ),
        );
        final innerReq = jsonDecode(utf8.decode(plain)) as Map<String, dynamic>;
        final headers = (innerReq['headers'] as Map).cast<String, dynamic>();
        observedAcceptEncoding = headers['accept-encoding']?.toString();

        peer.resSeq += 1;
        callIndex += 1;
        final resAad = buildEnvelopeAad(
          kind: 'rpc-res',
          gatewayId: gatewayId,
          sessionId: peer.activeSessionId!,
          seq: peer.resSeq,
        );
        final innerRes = callIndex == 1
            ? {
                'statusCode': 200,
                'headers': {
                  'content-type': 'application/json',
                  'content-encoding': 'gzip',
                  'etag': '"etag-v1"',
                },
                'bodyBase64': base64Encode(
                  gzip.encode(utf8.encode('{"compressed":true,"count":42}')),
                ),
              }
            : {
                'statusCode': 304,
                'headers': {
                  'content-encoding': 'gzip',
                  'etag': '"etag-v1"',
                },
                'bodyBase64': '',
              };
        final cipher = await encryptRelayE2eeAesGcm(
          key: peer.activeKeys!.g2cKey,
          ivSalt: peer.activeKeys!.g2cIvSalt,
          seq: peer.resSeq,
          aad: resAad,
          plaintext: Uint8List.fromList(utf8.encode(jsonEncode(innerRes))),
        );
        return http.Response(
          jsonEncode({
            'version': 1,
            'sessionId': peer.activeSessionId,
            'seq': peer.resSeq,
            'ciphertextBase64': base64Encode(cipher),
          }),
          200,
        );
      }
      return http.Response('not found', 404);
    });

    final sessionManager = RelayE2eeSessionManager(
      keyStore: ServiceRegistry.relayE2eeKeyStore,
      onVerifySafetyNumber: ({
        required gatewayId,
        required safetyNumber,
        required publicKey,
      }) async => true,
      onKeyMismatch: ({
        required gatewayId,
        required expectedSafetyNumber,
        required receivedSafetyNumber,
        required expectedPublicKey,
        required receivedPublicKey,
      }) async => false,
    );
    final client = RelayE2eeHttpClient(
      inner: mockInner,
      sessionManager: sessionManager,
    );

    final firstRes = await client.get(
      Uri.parse('https://relay.rcodex.org/$gatewayId/sessions'),
    );
    expect(observedAcceptEncoding, contains('gzip'));
    expect(firstRes.statusCode, 200);
    expect(firstRes.headers.containsKey('content-encoding'), isFalse);
    expect(firstRes.headers['etag'], '"etag-v1"');
    expect(jsonDecode(firstRes.body), {'compressed': true, 'count': 42});

    final secondRes = await client.get(
      Uri.parse('https://relay.rcodex.org/$gatewayId/sessions'),
      headers: const {'If-None-Match': '"etag-v1"'},
    );
    expect(secondRes.statusCode, 304);
    expect(secondRes.bodyBytes, isEmpty);
    expect(secondRes.headers.containsKey('content-encoding'), isFalse);
  });
}
