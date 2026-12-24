import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_protocol/services/rcodex_crypto_engine.dart';
import 'package:remote_vibecoding_mobile/services/ios_native_crypto_engine.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('rcodex/native_crypto');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  final engine = IosNativeCryptoEngine();
  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
    resetRcodexCryptoEngineForTest();
  });
  test('仅原生构建缺少注册时禁止回退', () {
    if (kRcodexNativeCryptoOnly) {
      expect(getRcodexCryptoEngine, throwsStateError);
    } else {
      expect(getRcodexCryptoEngine(), same(getRcodexCryptoEngine()));
    }
    setRcodexCryptoEngine(engine);
    expect(getRcodexCryptoEngine(), same(engine));
  });
  test('二进制密钥、载荷与认证错误跨通道映射', () async {
    final key = Uint8List(32)..[0] = 255;
    final nonce = Uint8List(12);
    final aad = Uint8List.fromList([0, 1]);
    final payload = Uint8List(17000);
    messenger.setMockMethodCallHandler(channel, (call) async {
      final args = call.arguments as Map;
      switch (call.method) {
        case 'x25519GenerateKeyPair':
          expect(args['seed'], isA<Uint8List>());
          expect(args['seed'], key);
          return {'privateKey': key, 'publicKey': Uint8List(32)};
        case 'aes256GcmEncrypt':
          expect(args, {
            'key': key,
            'nonce': nonce,
            'aad': aad,
            'plaintext': payload,
          });
          return Uint8List(17016);
        case 'aes256GcmDecrypt':
          expect(args['ciphertextWithTag'], hasLength(17016));
          throw PlatformException(code: 'AUTH_FAILED');
        case 'p256SharedSecret':
          throw PlatformException(code: 'INVALID_ARGUMENT');
        default:
          throw PlatformException(code: 'UNAVAILABLE');
      }
    });
    expect((await engine.x25519GenerateKeyPair(seed: key)).privateKey, key);
    final box = await engine.aes256GcmEncrypt(
      key: key,
      nonce: nonce,
      aad: aad,
      plaintext: payload,
    );
    await expectLater(
      engine.aes256GcmDecrypt(
        key: key,
        nonce: nonce,
        aad: aad,
        ciphertextWithTag: box,
      ),
      throwsFormatException,
    );
    await expectLater(
      engine.p256SharedSecret(privateKey: key, peerPublicKey: aad),
      throwsFormatException,
    );
    await expectLater(
      engine.sha256(data: aad),
      throwsA(isA<PlatformException>()),
    );
  });
}
