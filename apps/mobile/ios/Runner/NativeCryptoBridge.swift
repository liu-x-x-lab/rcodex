import Foundation
import CryptoKit
import Flutter

enum NativeCryptoBridge {
  enum Failure: Error { case invalid, authentication }

  static func register(_ messenger: FlutterBinaryMessenger) {
    let channel = FlutterMethodChannel(name: "rcodex/native_crypto", binaryMessenger: messenger)
    channel.setMethodCallHandler { call, result in
      let args = call.arguments as? [String: Any] ?? [:]
      let fields = args.compactMapValues { ($0 as? FlutterStandardTypedData)?.data }
      let length = args["outputLength"] as? Int
      let method = call.method
      guard args["seed"] == nil || fields["seed"] != nil else {
        result(invalidArgument())
        return
      }
      func execute() -> Any {
        do {
          let value = try perform(method, fields, outputLength: length)
          if let data = value as? Data { return FlutterStandardTypedData(bytes: data) }
          if let pair = value as? [String: Data] {
            return pair.mapValues { FlutterStandardTypedData(bytes: $0) }
          }
          return value
        } catch Failure.authentication {
          return FlutterError(code: "AUTH_FAILED", message: "Authentication failed", details: nil)
        } catch {
          return invalidArgument()
        }
      }
      // 小报文避免逐包调度，大附件只在主线程交付结果。
      if fields.values.reduce(0, { $0 + $1.count }) <= 16384 {
        result(execute())
      } else {
        DispatchQueue.global(qos: .userInitiated).async {
          let value = execute()
          DispatchQueue.main.async { result(value) }
        }
      }
    }
  }

  private static func invalidArgument() -> FlutterError {
    FlutterError(code: "INVALID_ARGUMENT", message: "Invalid crypto input", details: nil)
  }

  static func perform(_ method: String, _ fields: [String: Data], outputLength: Int? = nil) throws -> Any {
    func bytes(_ key: String, _ count: Int? = nil) throws -> Data {
      guard let data = fields[key], count == nil || data.count == count else { throw Failure.invalid }
      return data
    }
    func point(_ key: String) throws -> Data {
      let data = try bytes(key, 65)
      guard data.first == 4 else { throw Failure.invalid }
      return data
    }
    switch method {
    case "sha256":
      return Data(SHA256.hash(data: try bytes("data")))
    case "hkdfSha256":
      guard let size = outputLength, (1...8160).contains(size) else { throw Failure.invalid }
      let ikm = try bytes("ikm"), salt = try bytes("salt"), info = try bytes("info")
      if #available(iOS 14.0, *) {
        let key = HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: ikm),
          salt: salt, info: info, outputByteCount: size)
        return key.withUnsafeBytes { Data($0) }
      }
      return try hkdf13(ikm, salt, info, size)
    case "p256GenerateKeyPair":
      let key = P256.KeyAgreement.PrivateKey()
      return ["privateKey": key.rawRepresentation, "publicKey": key.publicKey.x963Representation]
    case "p256SharedSecret":
      let key = try P256.KeyAgreement.PrivateKey(rawRepresentation: bytes("privateKey", 32))
      let peer = try P256.KeyAgreement.PublicKey(x963Representation: point("peerPublicKey"))
      // 上层按协议单独派生，不能在此重复执行 HKDF。
      let secret = try key.sharedSecretFromKeyAgreement(with: peer)
      return secret.withUnsafeBytes { Data($0) }
    case "p256VerifyEcdsaSha256":
      do {
        let key = try P256.Signing.PublicKey(x963Representation: point("publicKey"))
        let sig = try P256.Signing.ECDSASignature(rawRepresentation: bytes("signature", 64))
        return key.isValidSignature(sig, for: try bytes("message"))
      } catch { return false }
    case "x25519GenerateKeyPair":
      let key: Curve25519.KeyAgreement.PrivateKey
      if fields["seed"] != nil {
        key = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: bytes("seed", 32))
      } else {
        key = Curve25519.KeyAgreement.PrivateKey()
      }
      return ["privateKey": key.rawRepresentation, "publicKey": key.publicKey.rawRepresentation]
    case "x25519SharedSecret":
      let key = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: bytes("privateKey", 32))
      let peer = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: bytes("peerPublicKey", 32))
      let secret = try key.sharedSecretFromKeyAgreement(with: peer)
      let raw = secret.withUnsafeBytes { Data($0) }
      guard raw.reduce(0, |) != 0 else { throw Failure.invalid }
      return raw
    case "aes256GcmEncrypt", "aes256GcmDecrypt":
      let key = SymmetricKey(data: try bytes("key", 32))
      let nonce = try AES.GCM.Nonce(data: bytes("nonce", 12))
      let aad = try bytes("aad")
      if method == "aes256GcmEncrypt" {
        let box = try AES.GCM.seal(bytes("plaintext"), using: key, nonce: nonce, authenticating: aad)
        // CryptoKit 密文可能保留切片偏移，返回从零开始的连续报文。
        return Data(box.ciphertext + box.tag)
      }
      let data = try bytes("ciphertextWithTag")
      guard data.count >= 16 else { throw Failure.authentication }
      do {
        let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: data.dropLast(16), tag: data.suffix(16))
        return try AES.GCM.open(box, using: key, authenticating: aad)
      } catch { throw Failure.authentication }
    default: return FlutterMethodNotImplemented
    }
  }

  // iOS 13 仅提供 HMAC。RFC 5869 的块计数器从 1 开始，最多 255 块。
  static func hkdf13(_ ikm: Data, _ salt: Data, _ info: Data, _ size: Int) throws -> Data {
    guard (1...8160).contains(size) else { throw Failure.invalid }
    let prk = HMAC<SHA256>.authenticationCode(for: ikm, using: SymmetricKey(data: salt))
    let key = SymmetricKey(data: Data(prk))
    var block = Data(), output = Data()
    for counter in 1...((size + 31) / 32) {
      block = Data(HMAC<SHA256>.authenticationCode(
        for: block + info + Data([UInt8(counter)]), using: key))
      output.append(block)
    }
    return Data(output.prefix(size))
  }
}
