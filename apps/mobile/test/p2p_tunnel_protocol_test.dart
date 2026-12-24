import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/p2p_tunnel_protocol.dart';

void main() {
  test('X25519 密钥协商与 HKDF-SHA256 72 字节定向密钥派生字节级对齐', () async {
    final clientSeed = Uint8List.fromList(List<int>.generate(32, (i) => i + 1));
    final gatewaySeed = Uint8List.fromList(
      List<int>.generate(32, (i) => 200 - i),
    );
    final clientKp = await P2pTunnelKeyPair.fromSeed(clientSeed);
    final gatewayKp = await P2pTunnelKeyPair.fromSeed(gatewaySeed);

    expect(clientKp.publicKeyBytes.length, 32);
    expect(gatewayKp.publicKeyBytes.length, 32);
    expect(
      base64Decode(clientKp.publicKeyB64),
      equals(clientKp.publicKeyBytes),
    );

    final sharedC = await clientKp.computeSharedSecret(gatewayKp.publicKeyB64);
    final sharedG = await gatewayKp.computeSharedSecret(clientKp.publicKeyB64);
    expect(sharedC, equals(sharedG));
    expect(sharedC.length, 32);

    const sessionIdHex = '0123456789abcdef';
    final keysC = await deriveP2pTunnelSessionKeys(
      sharedSecret: sharedC,
      sessionIdHex: sessionIdHex,
    );
    final keysG = await deriveP2pTunnelSessionKeys(
      sharedSecret: sharedG,
      sessionIdHex: sessionIdHex,
    );

    expect(keysC.c2gKeyBytes, equals(keysG.c2gKeyBytes));
    expect(keysC.c2gIvSalt, equals(keysG.c2gIvSalt));
    expect(keysC.g2cKeyBytes, equals(keysG.g2cKeyBytes));
    expect(keysC.g2cIvSalt, equals(keysG.g2cIvSalt));
    expect(keysC.c2gKeyBytes, isNot(equals(keysC.g2cKeyBytes)));
    expect(keysC.c2gIvSalt, isNot(equals(keysC.g2cIvSalt)));

    // 拒绝全零低阶点公钥。
    final zeroPubB64 = base64Encode(Uint8List(32));
    await expectLater(
      () => clientKp.computeSharedSecret(zeroPubB64),
      throwsFormatException,
    );
  });

  test('22 字节外层头 AAD + 12 字节 Nonce + AES-256-GCM 加解密与篡改/防重放拦截', () async {
    final seedA = Uint8List.fromList(List<int>.generate(32, (i) => i + 10));
    final seedB = Uint8List.fromList(List<int>.generate(32, (i) => i + 50));
    final kpA = await P2pTunnelKeyPair.fromSeed(seedA);
    final kpB = await P2pTunnelKeyPair.fromSeed(seedB);
    final shared = await kpA.computeSharedSecret(kpB.publicKeyB64);
    const sessionIdHex = 'fedcba9876543210';
    final sessionIdBytes = parseP2pTunnelSessionId(sessionIdHex);
    final keys = await deriveP2pTunnelSessionKeys(
      sharedSecret: shared,
      sessionIdHex: sessionIdHex,
    );

    final payload = Uint8List.fromList(utf8.encode('hello-rudp-mux'));
    final datagram = await sealP2pTunnelPacket(
      keys: keys,
      direction: P2pTunnelDirection.clientToGateway,
      sessionIdBytes: sessionIdBytes,
      packetSeq: 1,
      frame: P2pStreamDataFrame(streamId: 7, streamSeq: 1, data: payload),
    );

    expect(datagram[0], 0x52); // 'R'
    expect(datagram[1], 0x54); // 'T'
    expect(datagram[2], 0x01);
    expect(datagram[3], 0x00);
    expect(datagram.sublist(4, 12), equals(sessionIdBytes));
    expect(datagram.length, 22 + 9 + payload.length + 16);
    expect(datagram.length, lessThanOrEqualTo(kP2pTunnelMaxDatagramBytes));

    final replayWindow = P2pReplayWindow256();
    final unsealed = await unsealP2pTunnelPacket(
      datagram: datagram,
      keys: keys,
      expectedDirection: P2pTunnelDirection.clientToGateway,
      expectedSessionIdBytes: sessionIdBytes,
      replayWindow: replayWindow,
    );
    expect(unsealed, isNotNull);
    expect(unsealed!.packetSeq, 1);
    expect(unsealed.frame, isA<P2pStreamDataFrame>());
    final dataFrame = unsealed.frame as P2pStreamDataFrame;
    expect(dataFrame.streamId, 7);
    expect(dataFrame.streamSeq, 1);
    expect(dataFrame.data, equals(payload));

    // 重放同 seq 报文必须被拦截。
    expect(
      await unsealP2pTunnelPacket(
        datagram: datagram,
        keys: keys,
        expectedDirection: P2pTunnelDirection.clientToGateway,
        expectedSessionIdBytes: sessionIdBytes,
        replayWindow: replayWindow,
      ),
      isNull,
    );

    // 方向不匹配必须被拦截。
    expect(
      await unsealP2pTunnelPacket(
        datagram: datagram,
        keys: keys,
        expectedDirection: P2pTunnelDirection.gatewayToClient,
        expectedSessionIdBytes: sessionIdBytes,
        replayWindow: P2pReplayWindow256(),
      ),
      isNull,
    );

    // 篡改保留字节（外层 AAD）或密文/tag 均必须验签失败，且不能污染防重放窗口。
    final freshWindow = P2pReplayWindow256();
    final tamperedHeader = Uint8List.fromList(datagram);
    tamperedHeader[20] = 0x01;
    expect(
      await unsealP2pTunnelPacket(
        datagram: tamperedHeader,
        keys: keys,
        expectedDirection: P2pTunnelDirection.clientToGateway,
        expectedSessionIdBytes: sessionIdBytes,
        replayWindow: freshWindow,
      ),
      isNull,
    );
    final tamperedCipher = Uint8List.fromList(datagram);
    tamperedCipher[25] ^= 0xFF;
    expect(
      await unsealP2pTunnelPacket(
        datagram: tamperedCipher,
        keys: keys,
        expectedDirection: P2pTunnelDirection.clientToGateway,
        expectedSessionIdBytes: sessionIdBytes,
        replayWindow: freshWindow,
      ),
      isNull,
    );
    expect(freshWindow.maxSeq, 0);
  });

  test('256-bit 滑动防重放窗口正确处理乱序、重复与超窗旧包', () {
    final w = P2pReplayWindow256();
    expect(w.canAccept(0), isFalse);
    expect(w.commit(0), isFalse);

    expect(w.commit(10), isTrue);
    expect(w.commit(10), isFalse);
    expect(w.commit(5), isTrue);
    expect(w.commit(5), isFalse);

    // 前跳 270 -> maxSeq=270，窗口仅覆盖 [15, 270]。
    expect(w.commit(270), isTrue);
    expect(w.canAccept(14), isFalse);
    expect(w.commit(14), isFalse);
    expect(w.commit(15), isTrue);
    expect(w.commit(15), isFalse);
    expect(w.commit(269), isTrue);
  });

  test('RUDP-Mux v1 全部 10 种帧编解码与载荷边界校验', () {
    final frames = <P2pTunnelFrame>[
      const P2pHelloFrame(tsMs: 0x12345678),
      const P2pHelloAckFrame(echoTsMs: 0x12345678),
      const P2pPingFrame(tsMs: 0x89ABCDEF),
      const P2pPongFrame(echoTsMs: 0x89ABCDEF),
      const P2pStreamOpenFrame(streamId: 42, streamSeq: 0),
      P2pStreamDataFrame(
        streamId: 42,
        streamSeq: 3,
        data: Uint8List.fromList(List<int>.generate(1140, (i) => i & 0xFF)),
      ),
      const P2pStreamFinFrame(streamId: 42, streamSeq: 4),
      const P2pStreamRstFrame(streamId: 42, reasonCode: 2),
      const P2pStreamAckFrame(
        streamId: 42,
        ackSeq: 4,
        sackMask: 0x00000005,
        recvWindowBytes: 72960,
      ),
      const P2pGoawayFrame(reasonCode: 1),
    ];

    for (final frame in frames) {
      final encoded = encodeP2pTunnelFrame(frame);
      final decoded = decodeP2pTunnelFrame(encoded);
      expect(decoded, isNotNull);
      expect(decoded!.type, frame.type);
    }

    // 超出 1140B 载荷上限必须拒绝。
    expect(
      () => encodeP2pTunnelFrame(
        P2pStreamDataFrame(
          streamId: 1,
          streamSeq: 1,
          data: Uint8List(kP2pTunnelMaxStreamDataBytes + 1),
        ),
      ),
      throwsArgumentError,
    );
    expect(
      decodeP2pTunnelFrame(
        Uint8List(9 + kP2pTunnelMaxStreamDataBytes + 1)..[0] = 0x06,
      ),
      isNull,
    );

    // STREAM_FIN 与 STREAM_DATA 的 streamSeq 必须 >= 1。
    expect(
      () => encodeP2pTunnelFrame(
        const P2pStreamFinFrame(streamId: 1, streamSeq: 0),
      ),
      throwsArgumentError,
    );
    expect(
      decodeP2pTunnelFrame(
        Uint8List.fromList([0x07, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]),
      ),
      isNull,
    );
  });

  test('Node↔Dart 跨语言黄金向量逐字节对齐', () async {
    String toHex(Uint8List bytes) =>
        bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
    Uint8List fromHex(String hex) => Uint8List.fromList(<int>[
      for (var i = 0; i < hex.length; i += 2)
        int.parse(hex.substring(i, i + 2), radix: 16),
    ]);

    final clientSeed = Uint8List.fromList(List<int>.generate(32, (i) => i + 1));
    final gatewaySeed = Uint8List.fromList(
      List<int>.generate(32, (i) => 200 - i),
    );
    final clientKp = await P2pTunnelKeyPair.fromSeed(clientSeed);
    final gatewayKp = await P2pTunnelKeyPair.fromSeed(gatewaySeed);

    expect(
      clientKp.publicKeyB64,
      'B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHw=',
    );
    expect(
      gatewayKp.publicKeyB64,
      'ja/P7q6QRe6aeNeKmfzzLneB5EHrBzCWw0K44tzDthI=',
    );

    final shared = await clientKp.computeSharedSecret(gatewayKp.publicKeyB64);
    const sessionIdHex = '0123456789abcdef';
    final keys = await deriveP2pTunnelSessionKeys(
      sharedSecret: shared,
      sessionIdHex: sessionIdHex,
    );
    expect(
      toHex(keys.c2gKeyBytes),
      '141966b35cb86a0ccd24e100f9bb174eac7b7169dbabcfd4eb6a165ef9340f38',
    );
    expect(toHex(keys.c2gIvSalt), '9a76808a');
    expect(
      toHex(keys.g2cKeyBytes),
      '3ee4899bc4cadae9f304055c46f0d36ab853d508d02c03b518964a325f010aef',
    );
    expect(toHex(keys.g2cIvSalt), '2db1ae80');

    final sessionIdBytes = parseP2pTunnelSessionId(sessionIdHex);
    const expectedPacketHex =
        '525401000123456789abcdef0000000000000001000094aadd71bdc760f22a7637c41d51966108bf14cadb644b58a5141989bc62babaaae03b470e06e4';

    final sealed = await sealP2pTunnelPacket(
      keys: keys,
      direction: P2pTunnelDirection.clientToGateway,
      sessionIdBytes: sessionIdBytes,
      packetSeq: 1,
      frame: P2pStreamDataFrame(
        streamId: 7,
        streamSeq: 1,
        data: Uint8List.fromList(utf8.encode('hello-rudp-mux')),
      ),
    );
    expect(toHex(sealed), expectedPacketHex);

    final unsealed = await unsealP2pTunnelPacket(
      datagram: fromHex(expectedPacketHex),
      keys: keys,
      expectedDirection: P2pTunnelDirection.clientToGateway,
      expectedSessionIdBytes: sessionIdBytes,
      replayWindow: P2pReplayWindow256(),
    );
    expect(unsealed, isNotNull);
    expect(unsealed!.packetSeq, 1);
    final frame = unsealed.frame as P2pStreamDataFrame;
    expect(frame.streamId, 7);
    expect(frame.streamSeq, 1);
    expect(utf8.decode(frame.data), 'hello-rudp-mux');
  });
}
