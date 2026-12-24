import 'package:flutter/services.dart';
import 'package:rcodex_protocol/services/rcodex_crypto_engine.dart';

class IosNativeCryptoEngine implements RcodexCryptoEngine {
  static const _channel = MethodChannel('rcodex/native_crypto');
  Future<T> _call<T>(String method, Map<String, Object> args) async {
    try {
      final result = await _channel.invokeMethod<T>(method, args);
      if (result == null) throw StateError('Missing crypto result');
      return result;
    } on PlatformException catch (e) {
      if (e.code == 'AUTH_FAILED' || e.code == 'INVALID_ARGUMENT') {
        throw FormatException('Invalid crypto input: $method');
      }
      rethrow;
    }
  }

  @override
  Future<Uint8List> sha256({required Uint8List data}) async {
    final value = await _call<Uint8List>('sha256', <String, Object>{
      'data': data,
    });
    return value;
  }

  @override
  Future<Uint8List> hkdfSha256({
    required Uint8List ikm,
    required Uint8List salt,
    required Uint8List info,
    required int outputLength,
  }) async {
    final value = await _call<Uint8List>('hkdfSha256', <String, Object>{
      'ikm': ikm,
      'salt': salt,
      'info': info,
      'outputLength': outputLength,
    });
    return value;
  }

  @override
  Future<RawKeyPair> p256GenerateKeyPair() async {
    final value = await _call<Map<Object?, Object?>>(
      'p256GenerateKeyPair',
      <String, Object>{},
    );
    return (
      privateKey: value['privateKey'] as Uint8List,
      publicKey: value['publicKey'] as Uint8List,
    );
  }

  @override
  Future<Uint8List> p256SharedSecret({
    required Uint8List privateKey,
    required Uint8List peerPublicKey,
  }) async {
    final value = await _call<Uint8List>('p256SharedSecret', <String, Object>{
      'privateKey': privateKey,
      'peerPublicKey': peerPublicKey,
    });
    return value;
  }

  @override
  Future<bool> p256VerifyEcdsaSha256({
    required Uint8List message,
    required Uint8List signature,
    required Uint8List publicKey,
  }) async {
    final value = await _call<bool>('p256VerifyEcdsaSha256', <String, Object>{
      'message': message,
      'signature': signature,
      'publicKey': publicKey,
    });
    return value;
  }

  @override
  Future<RawKeyPair> x25519GenerateKeyPair({Uint8List? seed}) async {
    final value = await _call<Map<Object?, Object?>>(
      'x25519GenerateKeyPair',
      <String, Object>{'seed': ?seed},
    );
    return (
      privateKey: value['privateKey'] as Uint8List,
      publicKey: value['publicKey'] as Uint8List,
    );
  }

  @override
  Future<Uint8List> x25519SharedSecret({
    required Uint8List privateKey,
    required Uint8List peerPublicKey,
  }) async {
    final value = await _call<Uint8List>('x25519SharedSecret', <String, Object>{
      'privateKey': privateKey,
      'peerPublicKey': peerPublicKey,
    });
    return value;
  }

  @override
  Future<Uint8List> aes256GcmEncrypt({
    required Uint8List key,
    required Uint8List nonce,
    required Uint8List aad,
    required Uint8List plaintext,
  }) async {
    final value = await _call<Uint8List>('aes256GcmEncrypt', <String, Object>{
      'key': key,
      'nonce': nonce,
      'aad': aad,
      'plaintext': plaintext,
    });
    return value;
  }

  @override
  Future<Uint8List> aes256GcmDecrypt({
    required Uint8List key,
    required Uint8List nonce,
    required Uint8List aad,
    required Uint8List ciphertextWithTag,
  }) async {
    final value = await _call<Uint8List>('aes256GcmDecrypt', <String, Object>{
      'key': key,
      'nonce': nonce,
      'aad': aad,
      'ciphertextWithTag': ciphertextWithTag,
    });
    return value;
  }
}
