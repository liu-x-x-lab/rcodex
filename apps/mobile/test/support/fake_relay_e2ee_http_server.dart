import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:pointycastle/ecc/api.dart' as pc_ecc;
import 'package:pointycastle/ecc/curves/secp256r1.dart';
import 'package:pointycastle/export.dart' as pc;
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/services/relay_e2ee_crypto.dart';
import 'package:shared_preferences/shared_preferences.dart';

class DecryptedRelayRequest {
  const DecryptedRelayRequest({
    required this.method,
    required this.uri,
    required this.headers,
    required this.body,
  });

  final String method;
  final Uri uri;
  final Map<String, String> headers;
  final String body;
}

class DecryptedRelayResponse {
  const DecryptedRelayResponse({
    required this.statusCode,
    required this.body,
    this.headers = const {'content-type': 'application/json'},
  });

  final int statusCode;
  final String body;
  final Map<String, String> headers;
}

class FakeRelayE2eeHttpServer {
  FakeRelayE2eeHttpServer._(this.server, this.gatewayId);

  final HttpServer server;
  final String gatewayId;

  String get baseUrl => 'http://127.0.0.1:${server.port}/$gatewayId';

  static Future<FakeRelayE2eeHttpServer> start({
    required String gatewayId,
    required Future<DecryptedRelayResponse> Function(DecryptedRelayRequest req)
    onInnerRequest,
  }) async {
    SharedPreferences.setMockInitialValues({});
    ServiceRegistry.relayE2eeKeyStore.clearMemoryCacheForTesting();
    ServiceRegistry.relayE2eeSession.clearAll();
    ServiceRegistry.relayE2eeSession.configureTrustCallbacks();

    final domain = ECCurve_secp256r1();
    final rng = pc.FortunaRandom()..seed(pc.KeyParameter(randomSecureBytes(32)));
    final gen = pc.ECKeyGenerator()
      ..init(
        pc.ParametersWithRandom(pc.ECKeyGeneratorParameters(domain), rng),
      );
    final pair = gen.generateKeyPair();
    final identityPriv = pair.privateKey;
    final identityPub = encodeBase64UrlNoPad(
      pair.publicKey.Q!.getEncoded(false),
    );
    await ServiceRegistry.relayE2eeKeyStore.pin(
      gatewayId: gatewayId,
      publicKey: identityPub,
    );

    final sessions = <String, ({RelayE2eeSessionKeys keys, int resSeq})>{};
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);

    server.listen((request) async {
      final rawBody = await utf8.decoder.bind(request).join();
      if (request.uri.path == '/$gatewayId/e2ee/handshake') {
        final payload = jsonDecode(rawBody) as Map<String, dynamic>;
        final serverEphemeral = await RelayE2eeEphemeralKeyPair.generate();
        final clientPub = payload['clientEphemeralPub'] as String;
        final clientNonce = payload['clientNonce'] as String;
        final serverNonceBytes = randomSecureBytes(16);
        final serverNonce = encodeBase64UrlNoPad(serverNonceBytes);
        final sessionId = List.generate(
          16,
          (_) => randomSecureBytes(1)[0].toRadixString(16).padLeft(2, '0'),
        ).join();
        final sharedSecret = await serverEphemeral.computeSharedSecret(clientPub);
        final keys = await deriveRelayE2eeSessionKeys(
          sharedSecret: sharedSecret,
          clientNonceBytes: decodeBase64UrlNoPad(clientNonce),
          serverNonceBytes: serverNonceBytes,
          gatewayId: gatewayId,
          sessionId: sessionId,
        );
        sessions[sessionId] = (keys: keys, resSeq: 0);
        final transcript = buildHandshakeTranscript(
          gatewayId: gatewayId,
          sessionId: sessionId,
          clientEphemeralPub: clientPub,
          clientNonce: clientNonce,
          serverEphemeralPub: serverEphemeral.publicKeyRawBase64Url,
          serverNonce: serverNonce,
        );
        final signature = _signP1363(identityPriv, transcript);
        final safetyNumber = await computeE2eeSafetyNumber(
          gatewayId,
          identityPub,
        );
        request.response.statusCode = 200;
        request.response.headers.contentType = ContentType.json;
        request.response.write(
          jsonEncode({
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
          }),
        );
        await request.response.close();
        return;
      }

      if (request.uri.path == '/$gatewayId/e2ee/rpc') {
        final env = jsonDecode(rawBody) as Map<String, dynamic>;
        final sessionId = env['sessionId'] as String;
        final session = sessions[sessionId]!;
        final seq = env['seq'] as int;
        final reqAad = buildEnvelopeAad(
          kind: 'rpc-req',
          gatewayId: gatewayId,
          sessionId: sessionId,
          seq: seq,
        );
        final plain = await decryptRelayE2eeAesGcm(
          key: session.keys.c2gKey,
          ivSalt: session.keys.c2gIvSalt,
          seq: seq,
          aad: reqAad,
          ciphertextWithTag: Uint8List.fromList(
            base64Decode(env['ciphertextBase64'] as String),
          ),
        );
        final innerJson = jsonDecode(utf8.decode(plain)) as Map<String, dynamic>;
        final innerHeaders = <String, String>{};
        final rawHeaders = innerJson['headers'];
        if (rawHeaders is Map) {
          rawHeaders.forEach((k, v) {
            innerHeaders[k.toString().toLowerCase()] = v.toString();
          });
        }
        final innerBodyBase64 = innerJson['bodyBase64']?.toString() ?? '';
        final innerRes = await onInnerRequest(
          DecryptedRelayRequest(
            method: innerJson['method'] as String,
            uri: Uri.parse('http://127.0.0.1${innerJson['path']}'),
            headers: innerHeaders,
            body: innerBodyBase64.isEmpty
                ? ''
                : utf8.decode(base64Decode(innerBodyBase64)),
          ),
        );
        final nextSeq = session.resSeq + 1;
        sessions[sessionId] = (keys: session.keys, resSeq: nextSeq);
        final resAad = buildEnvelopeAad(
          kind: 'rpc-res',
          gatewayId: gatewayId,
          sessionId: sessionId,
          seq: nextSeq,
        );
        final cipher = await encryptRelayE2eeAesGcm(
          key: session.keys.g2cKey,
          ivSalt: session.keys.g2cIvSalt,
          seq: nextSeq,
          aad: resAad,
          plaintext: Uint8List.fromList(
            utf8.encode(
              jsonEncode({
                'statusCode': innerRes.statusCode,
                'headers': innerRes.headers,
                'bodyBase64': base64Encode(utf8.encode(innerRes.body)),
              }),
            ),
          ),
        );
        request.response.statusCode = 200;
        request.response.headers.contentType = ContentType.json;
        request.response.write(
          jsonEncode({
            'version': 1,
            'sessionId': sessionId,
            'seq': nextSeq,
            'ciphertextBase64': base64Encode(cipher),
          }),
        );
        await request.response.close();
        return;
      }

      request.response.statusCode = 426;
      request.response.write(jsonEncode({'error': 'relay_e2ee_required'}));
      await request.response.close();
    });

    return FakeRelayE2eeHttpServer._(server, gatewayId);
  }

  Future<void> close() async {
    ServiceRegistry.relayE2eeSession.clearAll();
    await server.close(force: true);
  }

  static String _signP1363(pc_ecc.ECPrivateKey priv, Uint8List message) {
    final rng = pc.FortunaRandom()..seed(pc.KeyParameter(randomSecureBytes(32)));
    final signer = pc.ECDSASigner(pc.SHA256Digest())
      ..init(
        true,
        pc.ParametersWithRandom(
          pc.PrivateKeyParameter<pc_ecc.ECPrivateKey>(priv),
          rng,
        ),
      );
    final sig = signer.generateSignature(message) as pc.ECSignature;
    final out = Uint8List(64);
    out.setRange(0, 32, _bigInt32(sig.r));
    out.setRange(32, 64, _bigInt32(sig.s));
    return encodeBase64UrlNoPad(out);
  }

  static Uint8List _bigInt32(BigInt value) {
    final bytes = Uint8List(32);
    var v = value;
    for (var i = 31; i >= 0; i -= 1) {
      bytes[i] = (v & BigInt.from(0xff)).toInt();
      v = v >> 8;
    }
    return bytes;
  }
}
