import 'dart:typed_data';

typedef RawKeyPair = ({Uint8List privateKey, Uint8List publicKey});

/// 协议层只传原始字节。ECDH 不做派生，GCM 输出密文后紧跟 16 字节标签。
abstract interface class RcodexCryptoEngine {
  Future<Uint8List> sha256({required Uint8List data});
  Future<Uint8List> hkdfSha256({
    required Uint8List ikm,
    required Uint8List salt,
    required Uint8List info,
    required int outputLength,
  });
  Future<RawKeyPair> p256GenerateKeyPair();
  Future<Uint8List> p256SharedSecret({
    required Uint8List privateKey,
    required Uint8List peerPublicKey,
  });
  Future<bool> p256VerifyEcdsaSha256({
    required Uint8List message,
    required Uint8List signature,
    required Uint8List publicKey,
  });
  Future<RawKeyPair> x25519GenerateKeyPair({Uint8List? seed});
  Future<Uint8List> x25519SharedSecret({
    required Uint8List privateKey,
    required Uint8List peerPublicKey,
  });
  Future<Uint8List> aes256GcmEncrypt({
    required Uint8List key,
    required Uint8List nonce,
    required Uint8List aad,
    required Uint8List plaintext,
  });
  Future<Uint8List> aes256GcmDecrypt({
    required Uint8List key,
    required Uint8List nonce,
    required Uint8List aad,
    required Uint8List ciphertextWithTag,
  });
}

const kRcodexNativeCryptoOnly = bool.fromEnvironment(
  'RCODEX_NATIVE_CRYPTO_ONLY',
);
RcodexCryptoEngine? _engine;
void setRcodexCryptoEngine(RcodexCryptoEngine engine) => _engine = engine;
void resetRcodexCryptoEngineForTest() => _engine = null;

RcodexCryptoEngine getRcodexCryptoEngine() {
  final registered = _engine;
  if (registered != null) return registered;
  // 由各平台入口显式注册。协议层不能导入备选实现，否则它会进入 iOS 编译图。
  throw StateError(
    kRcodexNativeCryptoOnly
        ? 'Native crypto engine not registered'
        : 'Crypto engine not registered',
  );
}
