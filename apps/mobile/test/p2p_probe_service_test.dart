import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/services/p2p_probe_service.dart';

Uint8List _buildStunResponse({
  required Uint8List txId,
  required List<int> ipBytes,
  required int port,
  required int familyByte,
}) {
  final isV6 = familyByte == 0x02;
  final attrLen = isV6 ? 20 : 8;
  final packet = Uint8List(20 + 4 + attrLen);
  final view = ByteData.sublistView(packet);
  view.setUint16(0, 0x0101, Endian.big);
  view.setUint16(2, 4 + attrLen, Endian.big);
  view.setUint32(4, 0x2112a442, Endian.big);
  packet.setRange(8, 20, txId);

  view.setUint16(20, 0x0020, Endian.big); // XOR-MAPPED-ADDRESS
  view.setUint16(22, attrLen, Endian.big);
  packet[24] = 0;
  packet[25] = familyByte;
  view.setUint16(26, port ^ 0x2112, Endian.big);

  const cookie = <int>[0x21, 0x12, 0xa4, 0x42];
  for (var i = 0; i < ipBytes.length; i += 1) {
    final mask = i < 4 ? cookie[i] : txId[i - 4];
    packet[28 + i] = ipBytes[i] ^ mask;
  }
  return packet;
}

class _StubGatewayApi extends GatewayApi {
  const _StubGatewayApi(this.onProbe);

  final Future<Map<String, dynamic>> Function(
    AuthConfig config,
    Map<String, dynamic> payload,
  ) onProbe;

  @override
  Future<Map<String, dynamic>> probeP2p(
    AuthConfig config,
    Map<String, dynamic> payload,
  ) {
    return onProbe(config, payload);
  }
}

void main() {
  test('STUN Binding Request 构造与 IPv4/IPv6 XOR-MAPPED-ADDRESS 解析', () {
    final txId = Uint8List.fromList(List<int>.generate(12, (i) => i + 1));
    final (:packet, txId: outTxId) = buildStunBindingRequest(txId);
    expect(packet.length, 20);
    expect(outTxId, txId);
    final view = ByteData.sublistView(packet);
    expect(view.getUint16(0, Endian.big), 0x0001);
    expect(view.getUint32(4, Endian.big), 0x2112a442);

    final v4Resp = _buildStunResponse(
      txId: txId,
      ipBytes: [203, 0, 113, 42],
      port: 54321,
      familyByte: 0x01,
    );
    final parsedV4 = parseStunBindingResponse(v4Resp, txId);
    expect(parsedV4, isNotNull);
    expect(parsedV4!.ip, '203.0.113.42');
    expect(parsedV4.port, 54321);
    expect(parsedV4.family, P2pCandidateFamily.ipv4);

    final v6Bytes = InternetAddress('2001:db8::1').rawAddress;
    final v6Resp = _buildStunResponse(
      txId: txId,
      ipBytes: v6Bytes,
      port: 43210,
      familyByte: 0x02,
    );
    final parsedV6 = parseStunBindingResponse(v6Resp, txId);
    expect(parsedV6, isNotNull);
    expect(parsedV6!.ip, '2001:db8::1');
    expect(parsedV6.port, 43210);
    expect(parsedV6.family, P2pCandidateFamily.ipv6);

    final wrongTx = Uint8List.fromList(List<int>.filled(12, 9));
    expect(parseStunBindingResponse(v4Resp, wrongTx), isNull);
  });

  test('UDP 探测包 HMAC-SHA256 签名与验签防篡改', () {
    const probeId = '0123456789abcdef0123456789abcdef';
    final key = List<int>.generate(32, (i) => i + 1);
    final raw = buildSignedP2pPacket(
      hmacKeyBytes: key,
      type: 'ping',
      probeId: probeId,
      seq: 3,
      ts: 1733650000000,
    );
    final verified = verifySignedP2pPacket(
      raw,
      expectedProbeId: probeId,
      hmacKeyBytes: key,
      expectedType: 'ping',
    );
    expect(verified, isNotNull);
    expect(verified!.seq, 3);
    expect(verified.t, 'ping');

    expect(
      verifySignedP2pPacket(
        raw,
        expectedProbeId: probeId,
        hmacKeyBytes: key,
        expectedType: 'pong',
      ),
      isNull,
    );

    final decoded = jsonDecode(utf8.decode(raw)) as Map<String, dynamic>;
    decoded['seq'] = 99;
    final tampered = Uint8List.fromList(utf8.encode(jsonEncode(decoded)));
    expect(
      verifySignedP2pPacket(
        tampered,
        expectedProbeId: probeId,
        hmacKeyBytes: key,
      ),
      isNull,
    );
  });

  test('resolveStunServers 默认采用国内直连优先 STUN 列表并追加自定义 Relay 或支持覆盖', () {
    expect(
      kP2pDefaultStunServers.map((s) => '${s.host}:${s.port}').toList(),
      <String>[
        'stun.miwifi.com:3478',
        'stun.chat.bilibili.com:3478',
        'stun.hitv.com:3478',
        'stun.rcodex.org:3478',
      ],
    );

    final relayServers = resolveStunServers(
      const AuthConfig(
        baseUrl: 'https://relay.example.com/gw-0123456789abcdef',
        username: 'u',
        token: 't',
      ),
    );
    expect(relayServers.first.host, 'stun.miwifi.com');
    expect(relayServers.last.host, 'relay.example.com');
    expect(relayServers.length, 5);

    expect(
      resolveStunEndpoint(
        const AuthConfig(
          baseUrl: 'http://192.168.1.10:8787',
          username: 'u',
          token: 't',
        ),
      ).host,
      'stun.miwifi.com',
    );
    expect(
      resolveStunEndpoint(
        const AuthConfig(
          baseUrl: 'http://192.168.1.10:8787',
          username: 'u',
          token: 't',
        ),
        overrideStunHost: '127.0.0.1',
        overrideStunPort: 3479,
      ),
      (host: '127.0.0.1', port: 3479),
    );
  });

  test('classifyNatType 依据同族多 STUN 原始响应准确识别 cone / symmetric / unknown', () {
    expect(
      classifyNatType(const <P2pProbeCandidate>[
        P2pProbeCandidate(
          ip: '1.2.3.4',
          port: 50000,
          family: P2pCandidateFamily.ipv4,
          type: P2pCandidateType.srflx,
        ),
      ]),
      P2pNatType.unknown,
    );
    expect(
      classifyNatType(const <P2pProbeCandidate>[
        P2pProbeCandidate(
          ip: '1.2.3.4',
          port: 50000,
          family: P2pCandidateFamily.ipv4,
          type: P2pCandidateType.srflx,
        ),
        P2pProbeCandidate(
          ip: '1.2.3.4',
          port: 50000,
          family: P2pCandidateFamily.ipv4,
          type: P2pCandidateType.srflx,
        ),
      ]),
      P2pNatType.cone,
    );
    expect(
      classifyNatType(const <P2pProbeCandidate>[
        P2pProbeCandidate(
          ip: '1.2.3.4',
          port: 50000,
          family: P2pCandidateFamily.ipv4,
          type: P2pCandidateType.srflx,
        ),
        P2pProbeCandidate(
          ip: '1.2.3.4',
          port: 50001,
          family: P2pCandidateFamily.ipv4,
          type: P2pCandidateType.srflx,
        ),
      ]),
      P2pNatType.symmetric,
    );
  });

  test('computeMedianInt 正确计算奇偶数量中位数', () {
    expect(computeMedianInt([40, 10, 20]), 20);
    expect(computeMedianInt([10, 20, 30, 40]), 25);
  });

  test('runProbe 全流程通过本机 UDP 回环打洞并输出 RTT 与命中路径', () async {
    const probeId = 'abcdef0123456789abcdef0123456789';
    const hmacKeyHex =
        '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
    final hmacKeyBytes = List<int>.generate(32, (i) => i < 16 ? i * 17 : (i - 16) * 17);

    // 1. 启动本地 STUN mock server
    final stunSock = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(stunSock.close);
    stunSock.listen((event) {
      if (event != RawSocketEvent.read) return;
      while (true) {
        final d = stunSock.receive();
        if (d == null) break;
        if (d.data.length >= 20) {
          final txId = Uint8List.sublistView(d.data, 8, 20);
          final resp = _buildStunResponse(
            txId: txId,
            ipBytes: [127, 0, 0, 1],
            port: d.port,
            familyByte: 0x01,
          );
          stunSock.send(resp, d.address, d.port);
        }
      }
    });

    // 2. 启动本地 Gateway UDP responder
    final gwSock = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(gwSock.close);
    gwSock.listen((event) {
      if (event != RawSocketEvent.read) return;
      while (true) {
        final d = gwSock.receive();
        if (d == null) break;
        final pkt = verifySignedP2pPacket(
          d.data,
          expectedProbeId: probeId,
          hmacKeyBytes: hmacKeyBytes,
          expectedType: 'ping',
        );
        if (pkt != null) {
          final pong = buildSignedP2pPacket(
            hmacKeyBytes: hmacKeyBytes,
            type: 'pong',
            probeId: probeId,
            seq: pkt.seq,
            ts: pkt.ts,
          );
          gwSock.send(pong, d.address, d.port);
        }
      }
    });

    List<Map<String, dynamic>>? capturedClientCandidates;
    final api = _StubGatewayApi((config, payload) async {
      final raw = payload['clientCandidates'] as List<dynamic>;
      capturedClientCandidates = raw.cast<Map<String, dynamic>>();
      return <String, dynamic>{
        'ok': true,
        'probeId': probeId,
        'hmacKey': hmacKeyHex,
        'punchWindowMs': 1800,
        'stunHost': '127.0.0.1',
        'stunPort': stunSock.port,
        'stunOk': true,
        'gatewayCandidates': <Map<String, dynamic>>[
          <String, dynamic>{
            'ip': '127.0.0.1',
            'port': gwSock.port,
            'family': 'ipv4',
            'type': 'host',
          },
        ],
      };
    });

    final service = P2pProbeService(
      gatewayApi: api,
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeoutMs: 600,
    );
    final result = await service.runProbe(
      const AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'tester',
        token: 'tok',
      ),
      stunHost: '127.0.0.1',
      stunPort: stunSock.port,
    );

    expect(result.success, isTrue);
    expect(result.hitPath, P2pHitPath.lanDirect);
    expect(result.clientStunOk, isTrue);
    expect(result.gatewayStunOk, isTrue);
    expect(result.directRttMs, isNotNull);
    expect(result.relayRttMs, isNotNull);
    expect(capturedClientCandidates, isNotEmpty);
    expect(capturedClientCandidates!.first['type'], 'srflx');
  });

  test('runProbe 准确区分 stunBlocked / gatewayStunFailed / punchTimeout / busy', () async {
    const probeId = 'abcdef0123456789abcdef0123456789';
    const hmacKeyHex =
        '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

    // 静默端口：不回 STUN 也不回 pong
    final silentSock = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(silentSock.close);

    // 1. stunBlocked: 客户端 STUN 超时且无 UDP 回包
    final serviceStunBlocked = P2pProbeService(
      gatewayApi: _StubGatewayApi((config, payload) async => <String, dynamic>{
        'ok': true,
        'probeId': probeId,
        'hmacKey': hmacKeyHex,
        'punchWindowMs': 1500,
        'stunOk': false,
        'gatewayCandidates': <Map<String, dynamic>>[],
      }),
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeoutMs: 150,
    );
    final blockedRes = await serviceStunBlocked.runProbe(
      const AuthConfig(baseUrl: 'http://127.0.0.1:8787', username: 'u', token: 't'),
      stunHost: '127.0.0.1',
      stunPort: silentSock.port,
    );
    expect(blockedRes.success, isFalse);
    expect(blockedRes.failureReason, P2pFailureReason.stunBlocked);

    // 2. 启动 STUN mock 用于测试 gatewayStunFailed 与 punchTimeout
    final stunSock = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(stunSock.close);
    stunSock.listen((event) {
      if (event != RawSocketEvent.read) return;
      while (true) {
        final d = stunSock.receive();
        if (d == null) break;
        if (d.data.length >= 20) {
          final txId = Uint8List.sublistView(d.data, 8, 20);
          stunSock.send(
            _buildStunResponse(
              txId: txId,
              ipBytes: [127, 0, 0, 1],
              port: d.port,
              familyByte: 0x01,
            ),
            d.address,
            d.port,
          );
        }
      }
    });

    final serviceGwStunFail = P2pProbeService(
      gatewayApi: _StubGatewayApi((config, payload) async => <String, dynamic>{
        'ok': true,
        'probeId': probeId,
        'hmacKey': hmacKeyHex,
        'punchWindowMs': 1500,
        'stunOk': false,
        'gatewayCandidates': <Map<String, dynamic>>[],
      }),
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeoutMs: 400,
    );
    final gwFailRes = await serviceGwStunFail.runProbe(
      const AuthConfig(baseUrl: 'http://127.0.0.1:8787', username: 'u', token: 't'),
      stunHost: '127.0.0.1',
      stunPort: stunSock.port,
    );
    expect(gwFailRes.success, isFalse);
    expect(gwFailRes.failureReason, P2pFailureReason.gatewayStunFailed);

    final servicePunchTimeout = P2pProbeService(
      gatewayApi: _StubGatewayApi((config, payload) async => <String, dynamic>{
        'ok': true,
        'probeId': probeId,
        'hmacKey': hmacKeyHex,
        'punchWindowMs': 1500,
        'stunOk': true,
        'gatewayCandidates': <Map<String, dynamic>>[
          <String, dynamic>{
            'ip': '127.0.0.1',
            'port': silentSock.port,
            'family': 'ipv4',
            'type': 'srflx',
          },
        ],
      }),
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeoutMs: 400,
    );
    final timeoutRes = await servicePunchTimeout.runProbe(
      const AuthConfig(baseUrl: 'http://127.0.0.1:8787', username: 'u', token: 't'),
      stunHost: '127.0.0.1',
      stunPort: stunSock.port,
    );
    expect(timeoutRes.success, isFalse);
    expect(timeoutRes.failureReason, P2pFailureReason.punchTimeout);

    // 3. 429 busy
    final serviceBusy = P2pProbeService(
      gatewayApi: _StubGatewayApi((config, payload) async {
        throw const GatewayApiException(
          message: 'busy',
          statusCode: 429,
          code: 'p2p_probe_busy',
        );
      }),
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeoutMs: 150,
    );
    final busyRes = await serviceBusy.runProbe(
      const AuthConfig(baseUrl: 'http://127.0.0.1:8787', username: 'u', token: 't'),
      stunHost: '127.0.0.1',
      stunPort: silentSock.port,
    );
    expect(busyRes.success, isFalse);
    expect(busyRes.failureReason, P2pFailureReason.busy);
  });

  test('runProbe 并发探测多台 STUN 判定客户端与网关 NAT 类型并透传 stunServers', () async {
    const probeId = 'abcdef0123456789abcdef0123456789';
    const hmacKeyHex =
        '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
    final hmacKeyBytes = List<int>.generate(
      32,
      (i) => i < 16 ? i * 17 : (i - 16) * 17,
    );

    // 启动两台本地 STUN mock；portOffset2 可切换返回同端口（cone）或异端口（symmetric）
    var portOffset2 = 0;
    Future<RawDatagramSocket> startStunMock(int Function(int srcPort) mappedPort) async {
      final sock = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(sock.close);
      sock.listen((event) {
        if (event != RawSocketEvent.read) return;
        while (true) {
          final d = sock.receive();
          if (d == null) break;
          if (d.data.length >= 20) {
            final txId = Uint8List.sublistView(d.data, 8, 20);
            sock.send(
              _buildStunResponse(
                txId: txId,
                ipBytes: [127, 0, 0, 1],
                port: mappedPort(d.port),
                familyByte: 0x01,
              ),
              d.address,
              d.port,
            );
          }
        }
      });
      return sock;
    }

    final stun1 = await startStunMock((p) => p);
    final stun2 = await startStunMock((p) => p + portOffset2);

    final gwSock = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(gwSock.close);
    gwSock.listen((event) {
      if (event != RawSocketEvent.read) return;
      while (true) {
        final d = gwSock.receive();
        if (d == null) break;
        final pkt = verifySignedP2pPacket(
          d.data,
          expectedProbeId: probeId,
          hmacKeyBytes: hmacKeyBytes,
          expectedType: 'ping',
        );
        if (pkt != null) {
          gwSock.send(
            buildSignedP2pPacket(
              hmacKeyBytes: hmacKeyBytes,
              type: 'pong',
              probeId: probeId,
              seq: pkt.seq,
              ts: pkt.ts,
            ),
            d.address,
            d.port,
          );
        }
      }
    });

    List<Map<String, dynamic>>? capturedStunServers;
    List<Map<String, dynamic>>? capturedCandidates;
    final api = _StubGatewayApi((config, payload) async {
      capturedStunServers =
          (payload['stunServers'] as List<dynamic>).cast<Map<String, dynamic>>();
      capturedCandidates =
          (payload['clientCandidates'] as List<dynamic>).cast<Map<String, dynamic>>();
      return <String, dynamic>{
        'ok': true,
        'probeId': probeId,
        'hmacKey': hmacKeyHex,
        'punchWindowMs': 1500,
        'stunOk': true,
        'natType': 'cone',
        'gatewayCandidates': <Map<String, dynamic>>[
          <String, dynamic>{
            'ip': '127.0.0.1',
            'port': gwSock.port,
            'family': 'ipv4',
            'type': 'host',
          },
        ],
      };
    });

    final service = P2pProbeService(
      gatewayApi: api,
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeoutMs: 600,
    );
    final stunList = <P2pStunServer>[
      P2pStunServer(host: '127.0.0.1', port: stun1.port),
      P2pStunServer(host: '127.0.0.1', port: stun2.port),
    ];

    final coneRes = await service.runProbe(
      const AuthConfig(baseUrl: 'http://127.0.0.1:8787', username: 'u', token: 't'),
      stunServers: stunList,
    );
    expect(coneRes.success, isTrue);
    expect(coneRes.clientNatType, P2pNatType.cone);
    expect(coneRes.gatewayNatType, P2pNatType.cone);
    expect(capturedStunServers, hasLength(2));
    // 同 ip:port 应去重为 1 个 srflx 候选，避免打洞包发包冗余
    expect(capturedCandidates, hasLength(1));

    portOffset2 = 17;
    final symRes = await service.runProbe(
      const AuthConfig(baseUrl: 'http://127.0.0.1:8787', username: 'u', token: 't'),
      stunServers: stunList,
    );
    expect(symRes.success, isTrue);
    expect(symRes.clientNatType, P2pNatType.symmetric);
    expect(capturedCandidates, hasLength(2));
  });

  test('收到 Gateway 主动发来的 ping 时立即反打 ping，即使候选端口不可达也能双向采样成功', () async {
    const probeId = 'abcdef0123456789abcdef0123456789';
    const hmacKeyHex =
        '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
    final hmacKeyBytes = List<int>.generate(
      32,
      (i) => i < 16 ? i * 17 : (i - 16) * 17,
    );

    // 静默端口：模拟客户端首次发出的候选地址未打穿；
    final silentSock = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(silentSock.close);

    // 真实网关套接字：主动向客户端发 ping，并仅对收到的反打 ping 回复 pong。
    final gwSock = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(gwSock.close);
    var sawPongFromClient = false;
    var sawReversePingFromClient = false;
    gwSock.listen((event) {
      if (event != RawSocketEvent.read) return;
      while (true) {
        final d = gwSock.receive();
        if (d == null) break;
        final pkt = verifySignedP2pPacket(
          d.data,
          expectedProbeId: probeId,
          hmacKeyBytes: hmacKeyBytes,
        );
        if (pkt == null) continue;
        if (pkt.t == 'pong') {
          sawPongFromClient = true;
        } else if (pkt.t == 'ping') {
          sawReversePingFromClient = true;
          gwSock.send(
            buildSignedP2pPacket(
              hmacKeyBytes: hmacKeyBytes,
              type: 'pong',
              probeId: probeId,
              seq: pkt.seq,
              ts: pkt.ts,
            ),
            d.address,
            d.port,
          );
        }
      }
    });

    final stunSock = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(stunSock.close);
    stunSock.listen((event) {
      if (event != RawSocketEvent.read) return;
      while (true) {
        final d = stunSock.receive();
        if (d == null) break;
        if (d.data.length >= 20) {
          final txId = Uint8List.sublistView(d.data, 8, 20);
          stunSock.send(
            _buildStunResponse(
              txId: txId,
              ipBytes: [127, 0, 0, 1],
              port: d.port,
              familyByte: 0x01,
            ),
            d.address,
            d.port,
          );
        }
      }
    });

    final api = _StubGatewayApi((config, payload) async {
      final candidates = (payload['clientCandidates'] as List<dynamic>)
          .cast<Map<String, dynamic>>();
      final clientPort = candidates.first['port'] as int;
      // 模拟 Gateway 主动向客户端发 ping（来源端口是 gwSock.port，而非 gatewayCandidates 中的 silentSock.port）。
      Future<void>.delayed(const Duration(milliseconds: 50), () {
        gwSock.send(
          buildSignedP2pPacket(
            hmacKeyBytes: hmacKeyBytes,
            type: 'ping',
            probeId: probeId,
            seq: 1,
            ts: DateTime.now().millisecondsSinceEpoch,
          ),
          InternetAddress.loopbackIPv4,
          clientPort,
        );
      });
      return <String, dynamic>{
        'ok': true,
        'probeId': probeId,
        'hmacKey': hmacKeyHex,
        'punchWindowMs': 1500,
        'stunOk': true,
        'gatewayCandidates': <Map<String, dynamic>>[
          <String, dynamic>{
            'ip': '127.0.0.1',
            'port': silentSock.port,
            'family': 'ipv4',
            'type': 'srflx',
          },
        ],
      };
    });

    final service = P2pProbeService(
      gatewayApi: api,
      interfaceLister: () async => <NetworkInterface>[],
      stunTimeoutMs: 400,
    );
    final result = await service.runProbe(
      const AuthConfig(baseUrl: 'http://127.0.0.1:8787', username: 'u', token: 't'),
      stunHost: '127.0.0.1',
      stunPort: stunSock.port,
    );

    expect(result.success, isTrue);
    expect(result.directRttMs, isNotNull);
    expect(sawPongFromClient, isTrue);
    expect(sawReversePingFromClient, isTrue);
  });
}
