import 'dart:math';
import 'dart:typed_data';

import 'package:cryptography/cryptography.dart';
import 'package:pointycastle/ecc/api.dart' as pc_ecc;
import 'package:pointycastle/ecc/curves/secp256r1.dart';
import 'package:pointycastle/export.dart' as pc;

import 'rcodex_crypto_engine.dart';

RcodexCryptoEngine createPureDartCryptoEngine() => PureDartCryptoEngine();

class PureDartCryptoEngine implements RcodexCryptoEngine {
  @override
  Future<Uint8List> sha256({required Uint8List data}) async =>
      Uint8List.fromList((await Sha256().hash(data)).bytes);
  @override
  Future<Uint8List> hkdfSha256({
    required Uint8List ikm,
    required Uint8List salt,
    required Uint8List info,
    required int outputLength,
  }) async {
    if (outputLength < 1 || outputLength > 8160) {
      throw const FormatException('Invalid HKDF length');
    }
    final key = await Hkdf(
      hmac: Hmac.sha256(),
      outputLength: outputLength,
    ).deriveKey(secretKey: SecretKey(ikm), nonce: salt, info: info);
    return Uint8List.fromList(await key.extractBytes());
  }

  @override
  Future<RawKeyPair> p256GenerateKeyPair() async {
    final random = Random.secure();
    final domain = ECCurve_secp256r1();
    final secureRandom = pc.FortunaRandom()
      ..seed(
        pc.KeyParameter(
          Uint8List.fromList(List.generate(32, (_) => random.nextInt(256))),
        ),
      );
    final generator = pc.ECKeyGenerator()
      ..init(
        pc.ParametersWithRandom(
          pc.ECKeyGeneratorParameters(domain),
          secureRandom,
        ),
      );
    final pair = generator.generateKeyPair();
    final priv = pair.privateKey;
    final pub = pair.publicKey;
    final uncompressed = pub.Q!.getEncoded(false);
    if (uncompressed.length != 65 || uncompressed[0] != 0x04) {
      throw StateError('Generated invalid P-256 ephemeral public key');
    }

    return (
      privateKey: _bigIntToFixedBytes(priv.d!, 32),
      publicKey: uncompressed,
    );
  }

  @override
  Future<Uint8List> p256SharedSecret({
    required Uint8List privateKey,
    required Uint8List peerPublicKey,
  }) async {
    final peerBytes = peerPublicKey;
    if (peerBytes.length != 65 || peerBytes[0] != 0x04) {
      throw const FormatException('Invalid P-256 uncompressed public key');
    }
    final domain = ECCurve_secp256r1();
    final peerPoint = domain.curve.decodePoint(peerBytes);
    if (peerPoint == null || peerPoint.isInfinity) {
      throw const FormatException('Invalid P-256 curve point');
    }
    final agreement = pc.ECDHBasicAgreement()
      ..init(pc_ecc.ECPrivateKey(_bytesToBigInt(privateKey), domain));
    final sharedInt = agreement.calculateAgreement(
      pc_ecc.ECPublicKey(peerPoint, domain),
    );
    return _bigIntToFixedBytes(sharedInt, 32);
  }

  @override
  Future<bool> p256VerifyEcdsaSha256({
    required Uint8List message,
    required Uint8List signature,
    required Uint8List publicKey,
  }) async {
    try {
      final sigBytes = signature;
      final pubBytes = publicKey;
      final transcript = message;
      if (sigBytes.length != 64) {
        return false;
      }

      if (pubBytes.length != 65 || pubBytes[0] != 0x04) {
        return false;
      }
      final domain = ECCurve_secp256r1();
      final point = domain.curve.decodePoint(pubBytes);
      if (point == null || point.isInfinity) {
        return false;
      }
      final r = _bytesToBigInt(sigBytes.sublist(0, 32));
      final s = _bytesToBigInt(sigBytes.sublist(32, 64));
      if (r <= BigInt.zero ||
          r >= domain.n ||
          s <= BigInt.zero ||
          s >= domain.n) {
        return false;
      }
      final signer = pc.ECDSASigner(pc.SHA256Digest())
        ..init(
          false,
          pc.PublicKeyParameter<pc_ecc.ECPublicKey>(
            pc_ecc.ECPublicKey(point, domain),
          ),
        );
      return signer.verifySignature(transcript, pc.ECSignature(r, s));
    } catch (_) {
      return false;
    }
  }

  @override
  Future<RawKeyPair> x25519GenerateKeyPair({Uint8List? seed}) async {
    final x = X25519();
    final pair = await (seed == null
        ? x.newKeyPair()
        : x.newKeyPairFromSeed(seed));
    return (
      privateKey: Uint8List.fromList(await pair.extractPrivateKeyBytes()),
      publicKey: Uint8List.fromList((await pair.extractPublicKey()).bytes),
    );
  }

  @override
  Future<Uint8List> x25519SharedSecret({
    required Uint8List privateKey,
    required Uint8List peerPublicKey,
  }) async {
    final x = X25519();
    final shared = await x.sharedSecretKey(
      keyPair: await x.newKeyPairFromSeed(privateKey),
      remotePublicKey: SimplePublicKey(peerPublicKey, type: KeyPairType.x25519),
    );
    final bytes = Uint8List.fromList(await shared.extractBytes());
    if (bytes.fold<int>(0, (a, b) => a | b) == 0) {
      throw const FormatException('Low-order X25519 public key rejected');
    }
    return bytes;
  }

  @override
  Future<Uint8List> aes256GcmEncrypt({
    required Uint8List key,
    required Uint8List nonce,
    required Uint8List aad,
    required Uint8List plaintext,
  }) async {
    final cipher = AesGcm.with256bits();
    final secretBox = await cipher.encrypt(
      plaintext,
      secretKey: SecretKey(key),
      nonce: nonce,
      aad: aad,
    );
    final output = Uint8List(
      secretBox.cipherText.length + secretBox.mac.bytes.length,
    );
    output.setRange(0, secretBox.cipherText.length, secretBox.cipherText);
    output.setRange(
      secretBox.cipherText.length,
      output.length,
      secretBox.mac.bytes,
    );
    return output;
  }

  @override
  Future<Uint8List> aes256GcmDecrypt({
    required Uint8List key,
    required Uint8List nonce,
    required Uint8List aad,
    required Uint8List ciphertextWithTag,
  }) async {
    if (ciphertextWithTag.length < 16) {
      throw const FormatException('Ciphertext too short');
    }
    final splitAt = ciphertextWithTag.length - 16;
    final secretBox = SecretBox(
      ciphertextWithTag.sublist(0, splitAt),
      nonce: nonce,
      mac: Mac(ciphertextWithTag.sublist(splitAt)),
    );
    final cipher = AesGcm.with256bits();
    final plaintext = await cipher.decrypt(
      secretBox,
      secretKey: SecretKey(key),
      aad: aad,
    );
    return Uint8List.fromList(plaintext);
  }
}

Uint8List _bigIntToFixedBytes(BigInt value, int length) {
  final bytes = Uint8List(length);
  var remaining = value;
  for (var i = length - 1; i >= 0; i -= 1) {
    bytes[i] = (remaining & BigInt.from(0xff)).toInt();
    remaining = remaining >> 8;
  }
  if (remaining != BigInt.zero) {
    throw ArgumentError('BigInt exceeds $length bytes');
  }
  return bytes;
}

BigInt _bytesToBigInt(Uint8List bytes) {
  var result = BigInt.zero;
  for (final byte in bytes) {
    result = (result << 8) | BigInt.from(byte);
  }
  return result;
}
