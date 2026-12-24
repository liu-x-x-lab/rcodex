import XCTest
@testable import Runner

final class RunnerTests: XCTestCase {
  func testMediaCacheAgeBudgetAndFormat() throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let now = Date()
    try MediaPickerBridge.prune(folder)
    defer { try? FileManager.default.removeItem(at: folder) }
    for seconds in [10, 20, 90000] {
      let file = folder.appendingPathComponent(String(seconds))
      try Data([1, 2]).write(to: file)
      try FileManager.default.setAttributes([.modificationDate: now.addingTimeInterval(-Double(seconds))],
                                            ofItemAtPath: file.path)
    }
    try MediaPickerBridge.prune(folder, now: now)
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: folder.path).count, 2)
    try MediaPickerBridge.prune(folder, now: now, budget: 2)
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: folder.path), ["10"])
    XCTAssertEqual(MediaPickerBridge.suffix(type: "com.compuserve.gif", preserve: true, fits: false), "gif")
    XCTAssertEqual(MediaPickerBridge.suffix(type: "public.heic", preserve: true, fits: true), "jpg")
    XCTAssertEqual(MediaPickerBridge.suffix(type: "public.png", preserve: false, fits: true), "png")
  }

  func testLiveRouteRejectsAmbiguousTargets() throws {
    let base = "rcodex://live-activity?targetType=botgroup&targetId=g-1"
    let route = LiveRoute.parse(try XCTUnwrap(URL(string: base)))
    XCTAssertEqual(route?["targetType"] as? String, "botgroup")
    for suffix in ["&targetId=g-2", "&unknown=test", "&gatewayId=..", "&gatewayId=a%2Fb", "#fragment"] {
      XCTAssertNil(LiveRoute.parse(try XCTUnwrap(URL(string: base + suffix))))
    }
  }

  @available(iOS 16.2, *)
  func testRichLiveActivity() throws {
    let attrs = try JSONDecoder().decode(RcodexTaskAttributes.self,
      from: Data(#"{"targetType":"botgroup","targetId":"g","title":"设计","spaceName":"工作区"}"#.utf8))
    let json = #"{"status":"waiting_decision","phaseLabel":"等待拍板","updatedAtEpochSec":123,"actorName":"产品","activeWorkers":2,"pendingCount":3,"stepCurrent":1,"stepTotal":4}"#
    let state = try JSONDecoder().decode(RcodexTaskAttributes.ContentState.self, from: Data(json.utf8))
    XCTAssertEqual(attrs.spaceName, "工作区")
    XCTAssertEqual(state.actorName, "产品")
    XCTAssertEqual(state.activeWorkers, 2)
    XCTAssertEqual(state.pendingCount, 3)
    XCTAssertEqual(state.stepCurrent, 1)
    XCTAssertEqual(state.stepTotal, 4)
    XCTAssertNil(state.shortElapsedLabel)
  }

  @available(iOS 16.2, *)
  func testLiveElapsedTime() throws {
    var state = try JSONDecoder().decode(RcodexTaskAttributes.ContentState.self,
      from: Data(#"{"status":"running","phaseLabel":"执行命令","startedAtEpochSec":100,"updatedAtEpochSec":238}"#.utf8))
    XCTAssertEqual(state.startedAtEpochSec, 100)
    XCTAssertNil(state.elapsedLabel)
    state.status = .completed
    XCTAssertEqual(state.elapsedLabel, "2m18s")
    XCTAssertEqual(state.shortElapsedLabel, "2m")
    state.updatedAtEpochSec = 3700
    XCTAssertNil(state.shortElapsedLabel)
    state.status = .failed
    state.updatedAtEpochSec = 145
    XCTAssertEqual(state.elapsedLabel, "45s")
    XCTAssertEqual(state.shortElapsedLabel, "45s")
    state.updatedAtEpochSec = 99
    XCTAssertNil(state.elapsedLabel)
  }

  @available(iOS 16.2, *)
  func testLivePayloadWithoutProgress() throws {
    let attributes = try JSONDecoder().decode(RcodexTaskAttributes.self,
      from: Data(#"{"targetType":"session","targetId":"s1","title":"会话任务"}"#.utf8))
    let state = try JSONDecoder().decode(RcodexTaskAttributes.ContentState.self,
      from: Data(#"{"status":"waiting_decision","phaseLabel":"等待拍板","updatedAtEpochSec":123}"#.utf8))
    XCTAssertNil(attributes.spaceName)
    XCTAssertNil(state.actorName)
    XCTAssertNil(state.pendingCount)
    XCTAssertNil(state.stepCurrent)
    XCTAssertNil(state.stepTotal)
    XCTAssertNil(state.activeWorkers)
    XCTAssertNil(state.startedAtEpochSec)
    XCTAssertNil(state.progress)
    XCTAssertEqual(state.status, .waitingDecision)
    XCTAssertEqual(LiveRoute.parse(try XCTUnwrap(attributes.url))?["targetId"] as? String, "s1")
  }
}

extension RunnerTests {
  private func raw(_ method: String, _ fields: [String: Data], size: Int? = nil) throws -> Data {
    // 让预期的原生错误直接传给 XCTAssertThrowsError，避免 XCTUnwrap 先记录失败。
    let value = try NativeCryptoBridge.perform(method, fields, outputLength: size)
    return try XCTUnwrap(value as? Data)
  }

  // 固定值与 p2p_tunnel_protocol_test.dart 一致，验证原始共享密钥和两个方向的密钥块。
  func testTunnelKeys() throws {
    let pair = try XCTUnwrap(NativeCryptoBridge.perform("x25519GenerateKeyPair",
      ["seed": Data((1...32).map { UInt8($0) })]) as? [String: Data])
    XCTAssertEqual(pair["publicKey"]?.base64EncodedString(), "B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHw=")
    let key = try XCTUnwrap(pair["privateKey"])
    let peer = Data(base64Encoded: "ja/P7q6QRe6aeNeKmfzzLneB5EHrBzCWw0K44tzDthI=")!
    let shared = try raw("x25519SharedSecret", ["privateKey": key, "peerPublicKey": peer])
    XCTAssertEqual(shared.base64EncodedString(), "xZo8quBEIkGfaIBDplIMxQN+vNuV5L2tpxOwzSkaJ3M=")
    XCTAssertThrowsError(try raw("x25519SharedSecret", ["privateKey": key, "peerPublicKey": Data(count: 32)]))
    let salt = Data("rcodex-p2p-tunnel-salt-v1".utf8)
    let info = Data("rcodex-p2p-tunnel-v1:0123456789abcdef".utf8)
    let fields = ["ikm": shared, "salt": salt, "info": info]
    let block = try raw("hkdfSha256", fields, size: 72)
    XCTAssertEqual(block.base64EncodedString(), "FBlms1y4agzNJOEA+bsXTqx7cWnbq8/U62oWXvk0DziadoCKPuSJm8TK2unzBAVcRvDTarhT1QjQLAO1GJZKMl8BCu8tsa6A")
    let legacyBlock = try NativeCryptoBridge.hkdf13(shared, salt, info, 72)
    XCTAssertEqual(legacyBlock.startIndex, 0)
    XCTAssertEqual(legacyBlock, block)
    XCTAssertEqual(try NativeCryptoBridge.hkdf13(shared, salt, info, 8160).count, 8160)
    for size in [0, 8161] { XCTAssertThrowsError(try raw("hkdfSha256", fields, size: size)) }
  }

  // RelayE2eeNativeClientTest.kt 的握手与 RPC 响应。标量 1 与服务端公钥的 ECDH 输出为其 X 坐标。
  func testRelayInterop() throws {
    let peer = Data(base64Encoded: "BAhASJvK9RbzpvlhZT7aNSYwtdmzGMQ6EgMWy1GxiQqMO5rPeylOMYDfRVIEjGBjzfezcQy7KqovSB4nRBZpS6Q=")!
    let one = Data(count: 31) + Data([1])
    XCTAssertEqual(try raw("p256SharedSecret", ["privateKey": one, "peerPublicKey": peer]),
      peer.subdata(in: 1..<33))
    XCTAssertThrowsError(try raw("p256SharedSecret", ["privateKey": one, "peerPublicKey": Data(count: 65)]))
    var verify = [
      "message": Data("rcodex-e2ee-v1|handshake|gw-0123456789abcdef|sess-interop-001|BE18WAzXyqPu6gViK8sCmfJyYWY4FpEalurSWdwWHMCC2Bb2M2xDyDV6ngG3IqPsp09gdfNAralhbZV-1ug19go|ABEiM0RVZneImaq7zN3u_w|BAhASJvK9RbzpvlhZT7aNSYwtdmzGMQ6EgMWy1GxiQqMO5rPeylOMYDfRVIEjGBjzfezcQy7KqovSB4nRBZpS6Q|_-7dzLuqmYh3ZlVEMyIRAA".utf8),
      "signature": Data(base64Encoded: "SYtHpxXQwqY9A7OwG3BgPORl4Wgkb8n0tAxZMKu7KJhf8/jO9mHY7G1v34YO8pBnHFnWQ/Cb5HcLu2rnXZZMiA==")!,
      "publicKey": Data(base64Encoded: "BPzJauASjCufVj7XelJiHel1cVlXN/2VY4XnLc4S+1TkxkKpqxGGyk1G/CflW8DHBgQ+uuEcNiWPuYDRCXdsoLc=")!
    ]
    XCTAssertEqual(try NativeCryptoBridge.perform("p256VerifyEcdsaSha256", verify) as? Bool, true)
    verify["signature"] = Data(count: 64)
    XCTAssertEqual(try NativeCryptoBridge.perform("p256VerifyEcdsaSha256", verify) as? Bool, false)
    let salt = try raw("sha256", ["data": Data(base64Encoded: "ABEiM0RVZneImaq7zN3u///u3cy7qpmId2ZVRDMiEQA=")!])
    let keys = try raw("hkdfSha256", [
      "ikm": Data(base64Encoded: "6h4Mjw/mIyItOA0KbuAB0lbUSVWDPRCNqu59uTgkzKg=")!, "salt": salt, "info": Data("rcodex-e2ee-v1|keys|gw-0123456789abcdef|sess-interop-001".utf8)
    ], size: 72)
    XCTAssertEqual(keys.base64EncodedString(), "m52I0JRuHgdvuT9OOc7cnjGXRJlHPLVJlepaqUizZfNslYHGbUYloz0vMwhvDgYsVH+nqNzTp+iSJAXyqtEYbO3CrPnTHAVM")
    var packet = [
      "key": keys.subdata(in: 32..<64),
      "nonce": keys.subdata(in: 68..<72) + Data(count: 7) + Data([1]),
      "aad": Data("rcodex-e2ee-v1|rpc-res|gw-0123456789abcdef|sess-interop-001|1".utf8)
    ]
    let plain = Data(#"{"statusCode":200,"headers":{},"bodyBase64":"e30="}"#.utf8)
    packet["plaintext"] = plain
    var box = try raw("aes256GcmEncrypt", packet)
    XCTAssertEqual(box.startIndex, 0)
    XCTAssertEqual(box.base64EncodedString(), "58eBilIemrdgQ6JHR6jGwLGq7KHmmLsucmJVJm1UKIyVJuCJGIglaHy9H9gAdfkx/xKIuzfddifWYmB3B55WBtZKTw==")
    packet["ciphertextWithTag"] = box
    XCTAssertEqual(try raw("aes256GcmDecrypt", packet), plain)
    box[box.startIndex] ^= 1
    packet["ciphertextWithTag"] = box
    XCTAssertThrowsError(try raw("aes256GcmDecrypt", packet))
  }
}
