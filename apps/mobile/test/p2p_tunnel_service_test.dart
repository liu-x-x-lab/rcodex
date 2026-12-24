import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_path_tracker.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_resolver.dart';
import 'package:remote_vibecoding_mobile/services/p2p_probe_service.dart';
import 'package:remote_vibecoding_mobile/services/p2p_tunnel_protocol.dart';
import 'package:remote_vibecoding_mobile/services/p2p_tunnel_service.dart';

// 空列表会回退到公网 STUN；本机隧道测试只探测回环地址。
const _localStun = [P2pStunServer(host: '127.0.0.1')];

class _OfferStubGatewayApi extends GatewayApi {
  const _OfferStubGatewayApi({
    required this.onOffer,
    this.onClose,
  });

  final Future<Map<String, dynamic>> Function(
    AuthConfig config,
    Map<String, dynamic> payload,
  ) onOffer;
  final Future<void> Function(AuthConfig config, String sessionId)? onClose;

  @override
  Future<Map<String, dynamic>> createP2pTunnelOffer(
    AuthConfig config,
    Map<String, dynamic> payload,
  ) {
    return onOffer(config, payload);
  }

  @override
  Future<void> closeP2pTunnel(AuthConfig config, String sessionId) async {
    await onClose?.call(config, sessionId);
  }
}

/// 轻量级模拟 Gateway RUDP-Mux 对端，用于验证跨协议端到端打洞、ARQ/SACK、NAT 漂移与断线恢复。
class _MockGatewayTunnelPeer {
  _MockGatewayTunnelPeer({
    required this.udpSocket,
    required this.sessionIdHex,
    required this.keys,
    this.dropEveryNthC2gStreamData,
    this.reorderC2gStreamData = false,
    this.respondToPing = true,
  }) : sessionIdBytes = parseP2pTunnelSessionId(sessionIdHex);

  final RawDatagramSocket udpSocket;
  final String sessionIdHex;
  final Uint8List sessionIdBytes;
  final P2pTunnelSessionKeys keys;
  int? dropEveryNthC2gStreamData;
  bool reorderC2gStreamData;
  bool respondToPing;

  final P2pReplayWindow256 replayWindow = P2pReplayWindow256();
  final Map<int, int> expectedSeqByStream = <int, int>{};
  final Map<int, Map<int, P2pTunnelFrame>> oooByStream =
      <int, Map<int, P2pTunnelFrame>>{};
  final Map<int, BytesBuilder> receivedPayloadByStream = <int, BytesBuilder>{};
  final Set<int> _respondedStreams = <int>{};
  final List<P2pTunnelFrame> receivedFrames = <P2pTunnelFrame>[];
  int _outSeq = 1;
  int _c2gDataCount = 0;
  final Set<int> _droppedOnce = <int>{};
  P2pStreamDataFrame? _heldForReorder;

  InternetAddress? peerAddress;
  int? peerPort;
  StreamSubscription<RawSocketEvent>? _sub;
  Future<void> _recvChain = Future<void>.value();
  Future<void> _sendChain = Future<void>.value();
  bool closed = false;

  /// 当客户端 TCP 流收到完整 HTTP 请求后，由测试回调自定义响应负载。
  Future<Uint8List> Function(int streamId, Uint8List requestBytes)? onHttpStream;

  void start() {
    _sub = udpSocket.listen((event) {
      if (event != RawSocketEvent.read || closed) return;
      while (true) {
        final d = udpSocket.receive();
        if (d == null) break;
        final copy = Uint8List.fromList(d.data);
        final addr = d.address;
        final port = d.port;
        _recvChain = _recvChain
            .then((_) => _onDatagram(copy, addr, port))
            .catchError((_) {});
      }
    });
  }

  Future<void> sendFrame(
    P2pTunnelFrame frame, {
    InternetAddress? overrideAddr,
    int? overridePort,
  }) {
    final addr = overrideAddr ?? peerAddress;
    final port = overridePort ?? peerPort;
    if (closed || addr == null || port == null) return Future<void>.value();
    _sendChain = _sendChain
        .then((_) async {
          if (closed) return;
          final seq = _outSeq++;
          final packet = await sealP2pTunnelPacket(
            keys: keys,
            direction: P2pTunnelDirection.gatewayToClient,
            sessionIdBytes: sessionIdBytes,
            packetSeq: seq,
            frame: frame,
          );
          if (!closed) {
            udpSocket.send(packet, addr, port);
          }
        })
        .catchError((_) {});
    return _sendChain;
  }

  Future<void> _onDatagram(
    Uint8List data,
    InternetAddress addr,
    int port,
  ) async {
    final unsealed = await unsealP2pTunnelPacket(
      datagram: data,
      keys: keys,
      expectedDirection: P2pTunnelDirection.clientToGateway,
      expectedSessionIdBytes: sessionIdBytes,
      replayWindow: replayWindow,
    );
    if (unsealed == null || closed) return;
    peerAddress = addr;
    peerPort = port;
    final frame = unsealed.frame;
    receivedFrames.add(frame);

    switch (frame) {
      case P2pHelloFrame(:final tsMs):
        await sendFrame(P2pHelloAckFrame(echoTsMs: tsMs));
        return;
      case P2pHelloAckFrame():
        return;
      case P2pPingFrame(:final tsMs):
        if (respondToPing) {
          await sendFrame(P2pPongFrame(echoTsMs: tsMs));
        }
        return;
      case P2pPongFrame():
        return;
      case P2pStreamOpenFrame(:final streamId):
        expectedSeqByStream.putIfAbsent(streamId, () => 1);
        oooByStream.putIfAbsent(streamId, () => <int, P2pTunnelFrame>{});
        receivedPayloadByStream.putIfAbsent(streamId, () => BytesBuilder());
        await _sendAck(streamId);
        return;
      case P2pStreamDataFrame(:final streamId, :final streamSeq):
        _c2gDataCount += 1;
        final dropNth = dropEveryNthC2gStreamData;
        if (dropNth != null &&
            _c2gDataCount % dropNth == 0 &&
            _droppedOnce.add(streamSeq)) {
          // 模拟首次丢包，等待快速重传或 ARQ 补传。
          return;
        }
        if (reorderC2gStreamData &&
            streamSeq == 1 &&
            _heldForReorder == null) {
          _heldForReorder = frame;
          return;
        }
        await _acceptStreamFrame(streamId, streamSeq, frame);
        if (_heldForReorder != null && streamSeq >= 2) {
          final held = _heldForReorder!;
          _heldForReorder = null;
          await _acceptStreamFrame(held.streamId, held.streamSeq, held);
        }
        return;
      case P2pStreamFinFrame(:final streamId, :final streamSeq):
        await _acceptStreamFrame(streamId, streamSeq, frame);
        return;
      case P2pStreamRstFrame():
      case P2pStreamAckFrame():
      case P2pGoawayFrame():
        return;
    }
  }

  Future<void> _acceptStreamFrame(
    int streamId,
    int streamSeq,
    P2pTunnelFrame frame,
  ) async {
    var expected = expectedSeqByStream[streamId] ?? 1;
    final ooo = oooByStream.putIfAbsent(streamId, () => <int, P2pTunnelFrame>{});
    final builder = receivedPayloadByStream.putIfAbsent(
      streamId,
      () => BytesBuilder(),
    );

    if (streamSeq == expected) {
      await _deliverOne(streamId, frame, builder);
      expected += 1;
      while (ooo.containsKey(expected)) {
        final next = ooo.remove(expected)!;
        await _deliverOne(streamId, next, builder);
        expected += 1;
      }
      expectedSeqByStream[streamId] = expected;
    } else if (streamSeq > expected) {
      ooo[streamSeq] = frame;
    }
    await _sendAck(streamId);
  }

  Future<void> _deliverOne(
    int streamId,
    P2pTunnelFrame frame,
    BytesBuilder builder,
  ) async {
    if (frame is P2pStreamDataFrame) {
      builder.add(frame.data);
    }
    final handler = onHttpStream;
    if (handler != null && !_respondedStreams.contains(streamId)) {
      final currentBytes = builder.toBytes();
      final ready =
          frame is P2pStreamFinFrame || _isCompleteHttpRequest(currentBytes);
      if (ready) {
        _respondedStreams.add(streamId);
        final respBytes = await handler(streamId, currentBytes);
        if (respBytes.isNotEmpty) {
          var seq = 1;
          for (var offset = 0; offset < respBytes.length;) {
            final end = min(
              respBytes.length,
              offset + kP2pTunnelMaxStreamDataBytes,
            );
            await sendFrame(
              P2pStreamDataFrame(
                streamId: streamId,
                streamSeq: seq++,
                data: Uint8List.fromList(respBytes.sublist(offset, end)),
              ),
            );
            offset = end;
          }
          await sendFrame(P2pStreamFinFrame(streamId: streamId, streamSeq: seq));
        }
      }
    }
  }

  bool _isCompleteHttpRequest(Uint8List bytes) {
    final text = latin1.decode(bytes, allowInvalid: true);
    final headerEnd = text.indexOf('\r\n\r\n');
    if (headerEnd < 0) return false;
    final headerPart = text.substring(0, headerEnd);
    final match = RegExp(
      r'content-length:\s*(\d+)',
      caseSensitive: false,
    ).firstMatch(headerPart);
    final contentLength = match == null ? 0 : int.parse(match.group(1)!);
    return bytes.length >= headerEnd + 4 + contentLength;
  }

  Future<void> _sendAck(int streamId) async {
    final expected = expectedSeqByStream[streamId] ?? 1;
    final ooo = oooByStream[streamId] ?? const <int, P2pTunnelFrame>{};
    var mask = 0;
    for (var i = 0; i < 32; i += 1) {
      if (ooo.containsKey(expected + 1 + i)) {
        mask |= 1 << i;
      }
    }
    await sendFrame(
      P2pStreamAckFrame(
        streamId: streamId,
        ackSeq: expected,
        sackMask: mask,
        recvWindowBytes: kP2pTunnelDefaultRecvWindowBytes,
      ),
    );
  }

  Future<void> dispose() async {
    closed = true;
    await _sub?.cancel();
    udpSocket.close();
  }
}

void main() {
  const relayConfig = AuthConfig(
    baseUrl: 'https://relay.rcodex.org/gw-0123456789abcdef',
    lanBaseUrl: 'http://192.168.1.99:8787',
    connectionMode: GatewayConnectionMode.autoLan,
    username: 'tester',
    token: 'tok',
  );

  test('UDP 加密隧道握手建连并经 127.0.0.1 透明代理承载多帧 HTTP 请求响应', () async {
    final gwUdp = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    _MockGatewayTunnelPeer? peer;
    const sessionId = 'abcdef0123456789';

    final api = _OfferStubGatewayApi(
      onOffer: (config, payload) async {
        // 验证控制面信令传入了原始公钥与候选，并未经过 P2P 代理。
        expect(payload['clientPublicKeyB64'], isA<String>());
        final clientPub = payload['clientPublicKeyB64'] as String;
        final gwKp = await P2pTunnelKeyPair.generate();
        final shared = await gwKp.computeSharedSecret(clientPub);
        final keys = await deriveP2pTunnelSessionKeys(
          sharedSecret: shared,
          sessionIdHex: sessionId,
        );
        peer = _MockGatewayTunnelPeer(
          udpSocket: gwUdp,
          sessionIdHex: sessionId,
          keys: keys,
        );
        peer!.onHttpStream = (streamId, reqBytes) async {
          final reqText = utf8.decode(reqBytes);
          expect(reqText, contains('POST /echo HTTP/1.1'));
          final body = jsonEncode({'ok': true, 'len': reqBytes.length});
          return Uint8List.fromList(
            utf8.encode(
              'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n$body',
            ),
          );
        };
        peer!.start();

        return <String, dynamic>{
          'sessionId': sessionId,
          'gatewayPublicKeyB64': gwKp.publicKeyB64,
          'expiresAt': DateTime.now().millisecondsSinceEpoch + 3600000,
          'keepaliveIntervalMs': 15000,
          'idleTimeoutMs': 120000,
          'natType': 'cone',
          'gatewayCandidates': <Map<String, dynamic>>[
            <String, dynamic>{
              'ip': '127.0.0.1',
              'port': gwUdp.port,
              'family': 'ipv4',
              'type': 'host',
            },
          ],
        };
      },
    );

    final tunnel = P2pTunnelService(
      gatewayApi: api,
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeout: const Duration(milliseconds: 50),
      stunServersOverride: _localStun,
      offerTimeout: const Duration(seconds: 2),
      helloInterval: const Duration(milliseconds: 50),
    );
    addTearDown(() async {
      await tunnel.dispose();
      await peer?.dispose();
    });

    await tunnel.ensureConnected(relayConfig);
    expect(tunnel.snapshot.state, P2pTunnelState.connected);
    // 握手确认锁定后客户端应立即补发 1 帧 PING 促使对端离开 punching。
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(peer!.receivedFrames.whereType<P2pPingFrame>().isNotEmpty, isTrue);
    expect(tunnel.snapshot.localProxyBaseUrl, startsWith('http://127.0.0.1:'));
    expect(tunnel.snapshot.peerFamily, P2pCandidateFamily.ipv4);

    // 通过透明回环代理发送超过 1140B（需多分片）的 HTTP POST。
    final largePayload = List<int>.filled(2600, 0x41);
    final resp = await http.post(
      Uri.parse('${tunnel.snapshot.localProxyBaseUrl}/echo'),
      headers: {'Connection': 'close'},
      body: largePayload,
    );
    expect(resp.statusCode, 200);
    final decoded = jsonDecode(resp.body) as Map<String, dynamic>;
    expect(decoded['ok'], isTrue);
    expect(decoded['len'], greaterThan(2600));
  });

  test('丢包与乱序下 ARQ 重传 + SACK 恢复并保证上层 TCP 字节流完全一致', () async {
    final gwUdp = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    _MockGatewayTunnelPeer? peer;
    const sessionId = '1122334455667788';

    final api = _OfferStubGatewayApi(
      onOffer: (config, payload) async {
        final gwKp = await P2pTunnelKeyPair.generate();
        final shared = await gwKp.computeSharedSecret(
          payload['clientPublicKeyB64'] as String,
        );
        final keys = await deriveP2pTunnelSessionKeys(
          sharedSecret: shared,
          sessionIdHex: sessionId,
        );
        peer = _MockGatewayTunnelPeer(
          udpSocket: gwUdp,
          sessionIdHex: sessionId,
          keys: keys,
          dropEveryNthC2gStreamData: 2,
          reorderC2gStreamData: true,
        );
        peer!.onHttpStream = (streamId, reqBytes) async {
          final body = utf8.decode(reqBytes).split('\r\n\r\n').last;
          final respBody = jsonEncode({'echoLen': body.length});
          // 回程故意乱序先发 seq=2 再发 seq=1 验证客户端乱序重组。
          final fullResp = utf8.encode(
            'HTTP/1.1 200 OK\r\nContent-Length: ${respBody.length}\r\nConnection: close\r\n\r\n$respBody',
          );
          if (fullResp.length > 20) {
            unawaited(() async {
              final part1 = Uint8List.fromList(fullResp.sublist(0, 20));
              final part2 = Uint8List.fromList(fullResp.sublist(20));
              await peer!.sendFrame(
                P2pStreamDataFrame(
                  streamId: streamId,
                  streamSeq: 2,
                  data: part2,
                ),
              );
              await peer!.sendFrame(
                P2pStreamDataFrame(
                  streamId: streamId,
                  streamSeq: 1,
                  data: part1,
                ),
              );
              await peer!.sendFrame(
                P2pStreamFinFrame(streamId: streamId, streamSeq: 3),
              );
            }());
          }
          // 返回空让 onHttpStream 不重复发包。
          return Uint8List(0);
        };
        // 重写 onHttpStream 的外层发送仅在 respBytes 非空时发送，故这里直接走自定义发送。
        final originalHandler = peer!.onHttpStream!;
        peer!.onHttpStream = (streamId, reqBytes) async {
          await originalHandler(streamId, reqBytes);
          return Uint8List(0);
        };
        peer!.start();
        return <String, dynamic>{
          'sessionId': sessionId,
          'gatewayPublicKeyB64': gwKp.publicKeyB64,
          'expiresAt': DateTime.now().millisecondsSinceEpoch + 3600000,
          'keepaliveIntervalMs': 15000,
          'idleTimeoutMs': 120000,
          'natType': 'cone',
          'gatewayCandidates': <Map<String, dynamic>>[
            <String, dynamic>{
              'ip': '127.0.0.1',
              'port': gwUdp.port,
              'family': 'ipv4',
              'type': 'host',
            },
          ],
        };
      },
    );

    final tunnel = P2pTunnelService(
      gatewayApi: api,
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeout: const Duration(milliseconds: 50),
      stunServersOverride: _localStun,
      offerTimeout: const Duration(seconds: 2),
      helloInterval: const Duration(milliseconds: 40),
      initialRtoMs: 80,
      arqTickInterval: const Duration(milliseconds: 15),
    );
    addTearDown(() async {
      await tunnel.dispose();
      await peer?.dispose();
    });

    await tunnel.ensureConnected(relayConfig);

    // 客户端发 5KB（约 5 个 STREAM_DATA 分片），触发第 2/4 片丢包 + seq=1 乱序延迟，验证重传恢复。
    final bodyStr = 'X' * 5000;
    final resp = await http.post(
      Uri.parse('${tunnel.snapshot.localProxyBaseUrl}/upload'),
      headers: {'Connection': 'close'},
      body: bodyStr,
    );
    expect(resp.statusCode, 200);
    expect(resp.body, '{"echoLen":5000}');
  });

  test('保活连续 3 次未回 PONG 断开并进入指数退避重连，切回 Relay 兜底', () async {
    final gwUdp = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    _MockGatewayTunnelPeer? peer;
    var offerCalls = 0;

    final api = _OfferStubGatewayApi(
      onOffer: (config, payload) async {
        offerCalls += 1;
        final gwKp = await P2pTunnelKeyPair.generate();
        final shared = await gwKp.computeSharedSecret(
          payload['clientPublicKeyB64'] as String,
        );
        const sessionId = 'aabbccddeeff0011';
        final keys = await deriveP2pTunnelSessionKeys(
          sharedSecret: shared,
          sessionIdHex: sessionId,
        );
        await peer?.dispose();
        peer = _MockGatewayTunnelPeer(
          udpSocket: gwUdp,
          sessionIdHex: sessionId,
          keys: keys,
          respondToPing: false, // 模拟链路黑洞，PONG 不通
        )..start();
        return <String, dynamic>{
          'sessionId': sessionId,
          'gatewayPublicKeyB64': gwKp.publicKeyB64,
          'expiresAt': DateTime.now().millisecondsSinceEpoch + 3600000,
          'keepaliveIntervalMs': 15000,
          'idleTimeoutMs': 120000,
          'natType': 'cone',
          'gatewayCandidates': <Map<String, dynamic>>[
            <String, dynamic>{
              'ip': '127.0.0.1',
              'port': gwUdp.port,
              'family': 'ipv4',
              'type': 'host',
            },
          ],
        };
      },
    );

    final tunnel = P2pTunnelService(
      gatewayApi: api,
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeout: const Duration(milliseconds: 30),
      stunServersOverride: _localStun,
      offerTimeout: const Duration(seconds: 2),
      helloInterval: const Duration(milliseconds: 30),
      keepaliveInterval: const Duration(milliseconds: 40),
      pongTimeout: const Duration(milliseconds: 25),
      maxMissedPongs: 3,
      reconnectDelays: const <Duration>[
        Duration(milliseconds: 80),
        Duration(milliseconds: 160),
      ],
    );
    addTearDown(() async {
      await tunnel.dispose();
      await peer?.dispose();
    });

    final resolver = GatewayConnectionResolver(
      probe: (baseUrl, timeout) async =>
          GatewayProbeResult(baseUrl: baseUrl, reachable: false),
      p2pTunnelService: tunnel,
    );

    await tunnel.ensureConnected(relayConfig);
    expect(tunnel.snapshot.isConnected, isTrue);
    final resolvedP2p = await resolver.resolve(relayConfig);
    expect(resolvedP2p.baseUrl, tunnel.snapshot.localProxyBaseUrl);

    // 等待 3 次保活超时触发断开。
    final deadline = DateTime.now().add(const Duration(seconds: 2));
    while (tunnel.snapshot.state == P2pTunnelState.connected &&
        DateTime.now().isBefore(deadline)) {
      await Future<void>.delayed(const Duration(milliseconds: 20));
    }
    expect(tunnel.snapshot.state, P2pTunnelState.reconnecting);
    expect(tunnel.snapshot.lastDisconnectedReason, 'keepalive_timeout');
    expect(tunnel.snapshot.localProxyBaseUrl, isNull);

    // 断开瞬间三级选路立切回 Relay 兜底。
    final resolvedRelay = await resolver.resolve(relayConfig);
    expect(resolvedRelay.baseUrl, relayConfig.baseUrl);
    expect(offerCalls, 1);

    // 验证后台指数退避自动发起重连。
    await Future<void>.delayed(const Duration(milliseconds: 180));
    expect(offerCalls, greaterThanOrEqualTo(2));
  });

  test('前台恢复快速探活 1.5s 超时立即断开并切回 Relay', () async {
    final gwUdp = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    _MockGatewayTunnelPeer? peer;
    const sessionId = '0099887766554433';

    final api = _OfferStubGatewayApi(
      onOffer: (config, payload) async {
        final gwKp = await P2pTunnelKeyPair.generate();
        final shared = await gwKp.computeSharedSecret(
          payload['clientPublicKeyB64'] as String,
        );
        final keys = await deriveP2pTunnelSessionKeys(
          sharedSecret: shared,
          sessionIdHex: sessionId,
        );
        peer = _MockGatewayTunnelPeer(
          udpSocket: gwUdp,
          sessionIdHex: sessionId,
          keys: keys,
          respondToPing: true,
        )..start();
        return <String, dynamic>{
          'sessionId': sessionId,
          'gatewayPublicKeyB64': gwKp.publicKeyB64,
          'expiresAt': DateTime.now().millisecondsSinceEpoch + 3600000,
          'keepaliveIntervalMs': 15000,
          'idleTimeoutMs': 120000,
          'natType': 'cone',
          'gatewayCandidates': <Map<String, dynamic>>[
            <String, dynamic>{
              'ip': '127.0.0.1',
              'port': gwUdp.port,
              'family': 'ipv4',
              'type': 'host',
            },
          ],
        };
      },
    );

    final tunnel = P2pTunnelService(
      gatewayApi: api,
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeout: const Duration(milliseconds: 30),
      stunServersOverride: _localStun,
      offerTimeout: const Duration(seconds: 2),
      helloInterval: const Duration(milliseconds: 30),
      fastProbeTimeout: const Duration(milliseconds: 80),
      reconnectDelays: const <Duration>[Duration(seconds: 30)],
    );
    addTearDown(() async {
      await tunnel.dispose();
      await peer?.dispose();
    });

    await tunnel.ensureConnected(relayConfig);
    expect(await tunnel.handleAppResumed(relayConfig), isTrue);
    expect(tunnel.snapshot.isConnected, isTrue);

    // 切网导致对端不再回 PONG -> 探活超时立即判定断线。
    peer!.respondToPing = false;
    expect(await tunnel.handleAppResumed(relayConfig), isFalse);
    expect(tunnel.snapshot.state, P2pTunnelState.reconnecting);
    expect(tunnel.snapshot.lastDisconnectedReason, 'resume_probe_timeout');
  });

  test('NAT 端口漂移平滑更新对端端口且拒收未授权伪造报文', () async {
    final gwUdp = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    final migratedUdp = await RawDatagramSocket.bind(
      InternetAddress.loopbackIPv4,
      0,
    );
    _MockGatewayTunnelPeer? peer;
    const sessionId = '445566778899aabb';
    late P2pTunnelSessionKeys sharedKeys;

    final api = _OfferStubGatewayApi(
      onOffer: (config, payload) async {
        final gwKp = await P2pTunnelKeyPair.generate();
        final shared = await gwKp.computeSharedSecret(
          payload['clientPublicKeyB64'] as String,
        );
        sharedKeys = await deriveP2pTunnelSessionKeys(
          sharedSecret: shared,
          sessionIdHex: sessionId,
        );
        peer = _MockGatewayTunnelPeer(
          udpSocket: gwUdp,
          sessionIdHex: sessionId,
          keys: sharedKeys,
        )..start();
        return <String, dynamic>{
          'sessionId': sessionId,
          'gatewayPublicKeyB64': gwKp.publicKeyB64,
          'expiresAt': DateTime.now().millisecondsSinceEpoch + 3600000,
          'keepaliveIntervalMs': 15000,
          'idleTimeoutMs': 120000,
          'natType': 'cone',
          'gatewayCandidates': <Map<String, dynamic>>[
            <String, dynamic>{
              'ip': '127.0.0.1',
              'port': gwUdp.port,
              'family': 'ipv4',
              'type': 'host',
            },
          ],
        };
      },
    );

    final tunnel = P2pTunnelService(
      gatewayApi: api,
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeout: const Duration(milliseconds: 30),
      stunServersOverride: _localStun,
      offerTimeout: const Duration(seconds: 2),
      helloInterval: const Duration(milliseconds: 30),
      fastProbeTimeout: const Duration(milliseconds: 300),
    );
    addTearDown(() async {
      await tunnel.dispose();
      await peer?.dispose();
      migratedUdp.close();
    });

    await tunnel.ensureConnected(relayConfig);
    final clientAddr = peer!.peerAddress!;
    final clientPort = peer!.peerPort!;

    // 1. 从未授权端口发送篡改报文，不应劫持对端地址。
    final spoofed = Uint8List.fromList(List<int>.filled(64, 0x55));
    migratedUdp.send(spoofed, clientAddr, clientPort);
    await Future<void>.delayed(const Duration(milliseconds: 30));

    // 2. 用合法会话密钥从新端口发送 AEAD 合法报文（模拟 NAT 重绑定端口漂移）。
    final migratedPeer = _MockGatewayTunnelPeer(
      udpSocket: migratedUdp,
      sessionIdHex: sessionId,
      keys: sharedKeys,
    );
    migratedPeer.peerAddress = clientAddr;
    migratedPeer.peerPort = clientPort;
    migratedPeer._outSeq = 100;
    migratedPeer.start();
    addTearDown(migratedPeer.dispose);

    await migratedPeer.sendFrame(const P2pPingFrame(tsMs: 12345));
    await Future<void>.delayed(const Duration(milliseconds: 50));

    // 客户端回的 PONG 应自动发往 migratedUdp，而非旧 gwUdp。
    expect(
      migratedPeer.receivedFrames.whereType<P2pPongFrame>().isNotEmpty,
      isTrue,
    );
  });

  test('三级选路与运行中 P2P 隧道突然中断时 GatewayApi 自动无感回退 Relay', () async {
    // 启动两个本地 HTTP server 分别模拟「P2P 关闭后故障」与「Relay 兜底成功」。
    final fallbackServer = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(fallbackServer.close);
    fallbackServer.listen((request) async {
      request.response.statusCode = 200;
      request.response.headers.contentType = ContentType.json;
      request.response.write(
        jsonEncode({
          'gatewayName': 'Fallback',
          'gatewayVersion': '2.0.1',
          'timestamp': '2026-12-08T12:00:00Z',
          'sessionCount': 0,
          'runningCount': 0,
          'pendingApprovalCount': 0,
          'allowedFilesystemRoots': <String>[],
          'agentProviders': {'items': <Map<String, dynamic>>[]},
        }),
      );
      await request.response.close();
    });

    final gwUdp = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    _MockGatewayTunnelPeer? peer;
    const sessionId = '1234567890abcdef';
    final primaryUrl = 'http://127.0.0.1:${fallbackServer.port}';
    final testConfig = AuthConfig(
      baseUrl: primaryUrl,
      lanBaseUrl: 'http://192.168.1.99:8787',
      connectionMode: GatewayConnectionMode.autoLan,
      username: 'tester',
      token: 'tok',
    );

    var closedSessionId = '';
    final offerApi = _OfferStubGatewayApi(
      onClose: (config, sid) async {
        closedSessionId = sid;
      },
      onOffer: (config, payload) async {
        final gwKp = await P2pTunnelKeyPair.generate();
        final shared = await gwKp.computeSharedSecret(
          payload['clientPublicKeyB64'] as String,
        );
        final keys = await deriveP2pTunnelSessionKeys(
          sharedSecret: shared,
          sessionIdHex: sessionId,
        );
        peer = _MockGatewayTunnelPeer(
          udpSocket: gwUdp,
          sessionIdHex: sessionId,
          keys: keys,
        )..start();
        return <String, dynamic>{
          'sessionId': sessionId,
          'gatewayPublicKeyB64': gwKp.publicKeyB64,
          'expiresAt': DateTime.now().millisecondsSinceEpoch + 3600000,
          'keepaliveIntervalMs': 15000,
          'idleTimeoutMs': 120000,
          'natType': 'cone',
          'gatewayCandidates': <Map<String, dynamic>>[
            <String, dynamic>{
              'ip': '127.0.0.1',
              'port': gwUdp.port,
              'family': 'ipv4',
              'type': 'host',
            },
          ],
        };
      },
    );

    final tunnel = P2pTunnelService(
      gatewayApi: offerApi,
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeout: const Duration(milliseconds: 30),
      stunServersOverride: _localStun,
      offerTimeout: const Duration(seconds: 2),
      helloInterval: const Duration(milliseconds: 30),
    );
    addTearDown(() async {
      await tunnel.dispose();
      await peer?.dispose();
    });

    await tunnel.ensureConnected(testConfig);
    expect(tunnel.snapshot.isConnected, isTrue);

    final tracker = GatewayConnectionPathTracker();
    final resolver = GatewayConnectionResolver(
      probe: (baseUrl, timeout) async =>
          GatewayProbeResult(baseUrl: baseUrl, reachable: false),
      p2pTunnelService: tunnel,
    );
    final api = GatewayApi(
      resolver: resolver,
      connectionPathTracker: tracker,
      requestTimeout: const Duration(seconds: 2),
    );

    // 模拟 P2P 本地代理端口虽被选路但突然断链，验证 shouldRetryPrimary 触发直接切到主地址成功返回。
    final selectedP2p = await resolver.resolve(testConfig);
    expect(selectedP2p.baseUrl, tunnel.snapshot.localProxyBaseUrl);
    expect(resolver.shouldRetryPrimary(testConfig, selectedP2p), isTrue);

    await tunnel.disconnect(reason: 'simulated_drop');
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(closedSessionId, sessionId);
    final diag = await api.fetchDiagnostics(testConfig);
    expect(diag.gatewayName, 'Fallback');
    expect(tracker.value.kind, GatewayConnectionPathKind.primaryDirect);
  });

  test('P2P 已连通时 LAN 不可达缓存 15s 且过期后台异步刷新，不阻塞 5G 请求', () async {
    final gwUdp = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    _MockGatewayTunnelPeer? peer;
    const sessionId = '5566778899aabbcc';

    final offerApi = _OfferStubGatewayApi(
      onOffer: (config, payload) async {
        final gwKp = await P2pTunnelKeyPair.generate();
        final shared = await gwKp.computeSharedSecret(
          payload['clientPublicKeyB64'] as String,
        );
        final keys = await deriveP2pTunnelSessionKeys(
          sharedSecret: shared,
          sessionIdHex: sessionId,
        );
        peer = _MockGatewayTunnelPeer(
          udpSocket: gwUdp,
          sessionIdHex: sessionId,
          keys: keys,
        )..start();
        return <String, dynamic>{
          'sessionId': sessionId,
          'gatewayPublicKeyB64': gwKp.publicKeyB64,
          'expiresAt': DateTime.now().millisecondsSinceEpoch + 3600000,
          'keepaliveIntervalMs': 15000,
          'idleTimeoutMs': 120000,
          'natType': 'cone',
          'gatewayCandidates': <Map<String, dynamic>>[
            <String, dynamic>{
              'ip': '127.0.0.1',
              'port': gwUdp.port,
              'family': 'ipv4',
              'type': 'host',
            },
          ],
        };
      },
    );

    final tunnel = P2pTunnelService(
      gatewayApi: offerApi,
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeout: const Duration(milliseconds: 30),
      stunServersOverride: _localStun,
      offerTimeout: const Duration(seconds: 2),
      helloInterval: const Duration(milliseconds: 30),
    );
    addTearDown(() async {
      await tunnel.dispose();
      await peer?.dispose();
    });

    await tunnel.ensureConnected(relayConfig);
    final p2pUrl = tunnel.snapshot.localProxyBaseUrl!;

    var now = DateTime.utc(2026, 12, 8, 12);
    var probeCalls = 0;
    var lanReachable = false;
    final slowProbeCompleter = Completer<GatewayProbeResult>();
    final resolver = GatewayConnectionResolver(
      probe: (baseUrl, timeout) async {
        probeCalls += 1;
        if (probeCalls == 2) {
          return slowProbeCompleter.future;
        }
        return GatewayProbeResult(baseUrl: baseUrl, reachable: lanReachable);
      },
      clock: () => now,
      probeCacheTtl: const Duration(seconds: 2),
      unreachableProbeCacheTtl: const Duration(seconds: 15),
      p2pTunnelService: tunnel,
    );

    // 1. 初次探测 LAN 不可达，走 P2P。
    expect((await resolver.resolve(relayConfig)).baseUrl, p2pUrl);
    expect(probeCalls, 1);

    // 2. 10 秒内（< 15s）命中不可达缓存，不再探测。
    now = now.add(const Duration(seconds: 10));
    expect((await resolver.resolve(relayConfig)).baseUrl, p2pUrl);
    expect(probeCalls, 1);

    // 3. 16 秒（> 15s）缓存过期：即使第 2 次探测挂起，resolve 也立即返回 P2P，不阻塞。
    now = now.add(const Duration(seconds: 6));
    expect((await resolver.resolve(relayConfig)).baseUrl, p2pUrl);
    expect(probeCalls, 2);

    // 4. 后台探测返回 LAN 恢复可达后，下一次请求直接切回局域网直连。
    lanReachable = true;
    slowProbeCompleter.complete(
      GatewayProbeResult(baseUrl: relayConfig.lanBaseUrl!, reachable: true),
    );
    await Future<void>.delayed(Duration.zero);
    expect(
      (await resolver.resolve(relayConfig)).baseUrl,
      'http://192.168.1.99:8787',
    );
  });

  test('reconnectNow 立即清零退避并携带 replaceSessionId，主动 disconnect 后清空', () async {
    final gwUdp = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    _MockGatewayTunnelPeer? peer;
    final recordedReplaceIds = <String?>[];
    var seqCounter = 0;

    final api = _OfferStubGatewayApi(
      onOffer: (config, payload) async {
        seqCounter += 1;
        recordedReplaceIds.add(payload['replaceSessionId'] as String?);
        final sessionId = 'aa0000000000000$seqCounter';
        final gwKp = await P2pTunnelKeyPair.generate();
        final shared = await gwKp.computeSharedSecret(
          payload['clientPublicKeyB64'] as String,
        );
        final keys = await deriveP2pTunnelSessionKeys(
          sharedSecret: shared,
          sessionIdHex: sessionId,
        );
        await peer?.dispose();
        final nextUdp = await RawDatagramSocket.bind(
          InternetAddress.loopbackIPv4,
          0,
        );
        peer = _MockGatewayTunnelPeer(
          udpSocket: nextUdp,
          sessionIdHex: sessionId,
          keys: keys,
        )..start();
        return <String, dynamic>{
          'sessionId': sessionId,
          'gatewayPublicKeyB64': gwKp.publicKeyB64,
          'expiresAt': DateTime.now().millisecondsSinceEpoch + 3600000,
          'keepaliveIntervalMs': 15000,
          'idleTimeoutMs': 120000,
          'natType': 'cone',
          'gatewayCandidates': <Map<String, dynamic>>[
            <String, dynamic>{
              'ip': '127.0.0.1',
              'port': nextUdp.port,
              'family': 'ipv4',
              'type': 'host',
            },
          ],
        };
      },
    );

    final tunnel = P2pTunnelService(
      gatewayApi: api,
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeout: const Duration(milliseconds: 30),
      stunServersOverride: _localStun,
      offerTimeout: const Duration(seconds: 2),
      helloInterval: const Duration(milliseconds: 30),
      reconnectDelays: const <Duration>[Duration(seconds: 60)],
    );
    addTearDown(() async {
      gwUdp.close();
      await tunnel.dispose();
      await peer?.dispose();
    });

    await tunnel.ensureConnected(relayConfig);
    expect(tunnel.snapshot.sessionId, 'aa00000000000001');
    expect(recordedReplaceIds, <String?>[null]);

    // 触发 reconnectNow：即使长退避也可立即重连，且携带上一条 sessionId 作为 replaceSessionId。
    await tunnel.reconnectNow(relayConfig);
    expect(tunnel.snapshot.state, P2pTunnelState.connected);
    expect(tunnel.snapshot.sessionId, 'aa00000000000002');
    expect(recordedReplaceIds, <String?>[null, 'aa00000000000001']);

    // 主动 disconnect 后再连不再携带旧 replaceSessionId。
    await tunnel.disconnect(reason: 'manual_stop');
    await tunnel.ensureConnected(relayConfig);
    expect(tunnel.snapshot.sessionId, 'aa00000000000003');
    expect(recordedReplaceIds, <String?>[
      null,
      'aa00000000000001',
      null,
    ]);
  });

  test('打洞自动重试达 3 次上限后熔断停止定时器，仅手动/网络重连/后台超 5 分钟可重置', () async {
    var now = DateTime.utc(2026, 12, 10, 8, 0, 0);
    var offerCalls = 0;

    final api = _OfferStubGatewayApi(
      onOffer: (config, payload) async {
        offerCalls += 1;
        throw StateError('symmetric_nat_timeout');
      },
    );

    final tunnel = P2pTunnelService(
      gatewayApi: api,
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeout: const Duration(milliseconds: 20),
      stunServersOverride: _localStun,
      reconnectDelays: const <Duration>[
        Duration(milliseconds: 15),
        Duration(milliseconds: 15),
        Duration(milliseconds: 15),
      ],
      maxAutoReconnectAttempts: 3,
      exhaustedCooldownDuration: const Duration(minutes: 5),
      resumeCooldownResetDuration: const Duration(minutes: 5),
      clock: () => now,
    );
    addTearDown(tunnel.dispose);

    // 首次发起 + 自动退避重试最多 3 次 -> 共 4 次失败后进入 exhausted 熔断态。
    await tunnel.ensureConnected(relayConfig);
    final deadline = DateTime.now().add(const Duration(seconds: 2));
    while (!tunnel.snapshot.exhausted && DateTime.now().isBefore(deadline)) {
      await Future<void>.delayed(const Duration(milliseconds: 15));
    }

    expect(offerCalls, 4);
    expect(tunnel.snapshot.state, P2pTunnelState.disconnected);
    expect(tunnel.snapshot.exhausted, isTrue);
    expect(tunnel.snapshot.lastDisconnectedReason, 'exhausted');

    // 同目标重复 ensureConnected 不应唤醒；后台切回不足 5 分钟也不唤醒。
    await tunnel.ensureConnected(relayConfig);
    tunnel.handleAppPaused();
    now = now.add(const Duration(minutes: 4, seconds: 59));
    expect(await tunnel.handleAppResumed(relayConfig), isFalse);
    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(offerCalls, 4);
    expect(tunnel.snapshot.exhausted, isTrue);

    // 后台超过 5 分钟切回前台，清零熔断计数并重新发起探测。
    tunnel.handleAppPaused();
    now = now.add(const Duration(minutes: 5));
    await tunnel.handleAppResumed(relayConfig);
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(offerCalls, greaterThan(4));

    // 等待再次熔断，验证网络重连与手动重试同样能清零熔断恢复。
    final deadline2 = DateTime.now().add(const Duration(seconds: 2));
    while (!tunnel.snapshot.exhausted && DateTime.now().isBefore(deadline2)) {
      await Future<void>.delayed(const Duration(milliseconds: 15));
    }
    final afterSecondExhaust = offerCalls;
    await tunnel.handleNetworkReconnected(relayConfig);
    expect(offerCalls, greaterThan(afterSecondExhaust));
  });

  test('exhausted 24h 冷却跨实例持久化，过期及手动/切网可清除', () async {
    var now = DateTime.utc(2026, 12, 24, 12, 0, 0);
    var offerCalls = 0;
    final store = _MemoryP2pCooldownStore();

    P2pTunnelService buildTunnel() => P2pTunnelService(
      gatewayApi: _OfferStubGatewayApi(
        onOffer: (_, _) async {
          offerCalls += 1;
          throw StateError('symmetric_nat_timeout');
        },
      ),
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeout: const Duration(milliseconds: 20),
      stunServersOverride: _localStun,
      reconnectDelays: const <Duration>[
        Duration(milliseconds: 10),
        Duration(milliseconds: 10),
        Duration(milliseconds: 10),
      ],
      maxAutoReconnectAttempts: 3,
      cooldownStore: store,
      clock: () => now,
    );

    final first = buildTunnel();
    addTearDown(first.dispose);
    await first.ensureConnected(relayConfig);
    final deadline = DateTime.now().add(const Duration(seconds: 2));
    while (!first.snapshot.exhausted && DateTime.now().isBefore(deadline)) {
      await Future<void>.delayed(const Duration(milliseconds: 10));
    }
    expect(first.snapshot.exhausted, isTrue);
    expect(offerCalls, 4);

    // 模拟重启 App：新建实例共享 store，在 24h 冷却期内静默不重打。
    final restarted = buildTunnel();
    addTearDown(restarted.dispose);
    now = now.add(const Duration(hours: 23, minutes: 59));
    await restarted.ensureConnected(relayConfig);
    expect(restarted.snapshot.exhausted, isTrue);
    expect(offerCalls, 4);

    // 手动 reconnectNow 立即清零冷却并重测。
    await restarted.reconnectNow(relayConfig);
    expect(offerCalls, 5);
    expect(store.data, isEmpty);

    // 等待再次熔断后推进超过 24h，自动解除冷却重测。
    final deadline2 = DateTime.now().add(const Duration(seconds: 2));
    while (!restarted.snapshot.exhausted && DateTime.now().isBefore(deadline2)) {
      await Future<void>.delayed(const Duration(milliseconds: 10));
    }
    final afterExhaust2 = offerCalls;
    now = now.add(const Duration(hours: 24, minutes: 1));
    await restarted.ensureConnected(relayConfig);
    expect(offerCalls, greaterThan(afterExhaust2));
  });
}

class _MemoryP2pCooldownStore implements P2pTunnelCooldownStore {
  Map<String, P2pCooldownRecord> data = <String, P2pCooldownRecord>{};

  @override
  Future<Map<String, P2pCooldownRecord>> load() async =>
      Map<String, P2pCooldownRecord>.of(data);

  @override
  Future<void> save(Map<String, P2pCooldownRecord> records) async {
    data = Map<String, P2pCooldownRecord>.of(records);
  }
}
