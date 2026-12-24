import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';

import '../models/auth_config.dart';
import 'gateway_api.dart';
import 'gateway_api_exception.dart';
import 'gateway_endpoint.dart';
import 'p2p/p2p_probe_models.dart';

export 'p2p/p2p_probe_models.dart';

part 'p2p/p2p_probe_protocol.dart';
part 'p2p/p2p_probe_runner.dart';

class P2pBoundUdpSocket {
  P2pBoundUdpSocket(this.socket) {
    _subscription = socket.listen((event) {
      if (event != RawSocketEvent.read) return;
      while (true) {
        final datagram = socket.receive();
        if (datagram == null) break;
        onDatagram?.call(datagram);
      }
    });
  }

  final RawDatagramSocket socket;
  late final StreamSubscription<RawSocketEvent> _subscription;
  void Function(Datagram datagram)? onDatagram;

  int get port => socket.port;

  Future<void> dispose() async {
    onDatagram = null;
    await _subscription.cancel();
    socket.close();
  }
}

class P2pProbeService {
  P2pProbeService({
    this.gatewayApi = const GatewayApi(),
    UdpSocketBinder? socketBinder,
    NetworkInterfaceLister? interfaceLister,
    DnsLookupFn? dnsLookup,
    this.stunTimeoutMs = kP2pStunTimeoutMs,
  }) : _socketBinder = socketBinder ?? _defaultSocketBinder,
       _interfaceLister = interfaceLister ?? _defaultInterfaceLister,
       _dnsLookup = dnsLookup ?? _defaultDnsLookup;

  final GatewayApi gatewayApi;
  final UdpSocketBinder _socketBinder;
  final NetworkInterfaceLister _interfaceLister;
  final DnsLookupFn _dnsLookup;
  final int stunTimeoutMs;

  static Future<RawDatagramSocket> _defaultSocketBinder(
    InternetAddress address,
    int port,
  ) => RawDatagramSocket.bind(address, port);

  static Future<List<NetworkInterface>> _defaultInterfaceLister() =>
      NetworkInterface.list(includeLoopback: false, includeLinkLocal: false);

  static Future<List<InternetAddress>> _defaultDnsLookup(
    String host, {
    InternetAddressType type = InternetAddressType.any,
  }) => InternetAddress.lookup(host, type: type);

  Future<P2pProbeResult> runProbe(
    AuthConfig config, {
    String? stunHost,
    int stunPort = kP2pDefaultStunPort,
    List<P2pStunServer>? stunServers,
    int? timeoutMsOverride,
  }) => _runProbe(
    config,
    stunHost: stunHost,
    stunPort: stunPort,
    stunServers: stunServers,
    timeoutMsOverride: timeoutMsOverride,
  );

  /// 在既有 udp4/udp6 套接字上并发探测 STUN 并收集本机 host 候选（可被 P2P 隧道复用）。
  Future<P2pGatheredCandidates> gatherCandidatesOnSockets({
    required P2pBoundUdpSocket bound4,
    P2pBoundUdpSocket? bound6,
    required List<P2pStunServer> servers,
  }) async {
    final stunQueries = <Future<List<P2pProbeCandidate>>>[
      _queryStunServersOnSocket(
        bound: bound4,
        servers: servers,
        family: P2pCandidateFamily.ipv4,
      ),
      if (bound6 != null)
        _queryStunServersOnSocket(
          bound: bound6,
          servers: servers,
          family: P2pCandidateFamily.ipv6,
        ),
    ];
    final stunAndIfaces = await Future.wait<Object?>([
      Future.wait<List<P2pProbeCandidate>>(stunQueries),
      _collectHostCandidates(bound4.port, bound6?.port),
    ]);

    final rawSrflxResponses =
        (stunAndIfaces[0] as List<List<P2pProbeCandidate>>)
            .expand((list) => list)
            .toList();
    final hostCandidates = stunAndIfaces[1] as List<P2pProbeCandidate>;
    final clientStunOk = rawSrflxResponses.isNotEmpty;
    final clientNatType = classifyNatType(rawSrflxResponses);

    // srflx 优先排在 host 之前，防止 8 候选截断丢失公网映射地址。
    final clientCandidates = _dedupeAndCapCandidates([
      ...rawSrflxResponses,
      ...hostCandidates,
    ]);
    return P2pGatheredCandidates(
      clientCandidates: clientCandidates,
      rawSrflxResponses: rawSrflxResponses,
      clientStunOk: clientStunOk,
      clientNatType: clientNatType,
    );
  }

  /// 同一 P2pBoundUdpSocket 上并发探测多个 STUN 服务器（按 txId 分发响应，首中后宽限 250ms 提前结束）。
  Future<List<P2pProbeCandidate>> _queryStunServersOnSocket({
    required P2pBoundUdpSocket bound,
    required List<P2pStunServer> servers,
    required P2pCandidateFamily family,
  }) async {
    if (servers.isEmpty) return const <P2pProbeCandidate>[];
    final expectedType = family == P2pCandidateFamily.ipv4
        ? InternetAddressType.IPv4
        : InternetAddressType.IPv6;

    final resolvedEntries =
        await Future.wait<({P2pStunServer server, InternetAddress address})?>(
          servers.map((server) async {
            final literal = InternetAddress.tryParse(server.host);
            if (literal != null) {
              return literal.type == expectedType
                  ? (server: server, address: literal)
                  : null;
            }
            try {
              final list = await _dnsLookup(
                server.host,
                type: expectedType,
              ).timeout(const Duration(milliseconds: 600));
              if (list.isEmpty) return null;
              return (server: server, address: list.first);
            } catch (_) {
              return null;
            }
          }),
        );

    final targets = resolvedEntries
        .whereType<({P2pStunServer server, InternetAddress address})>()
        .toList();
    if (targets.isEmpty) return const <P2pProbeCandidate>[];

    final completer = Completer<List<P2pProbeCandidate>>();
    final collected = <P2pProbeCandidate>[];
    final pendingByTxHex =
        <
          String,
          ({
            P2pStunServer server,
            InternetAddress address,
            Uint8List packet,
            Uint8List txId,
          })
        >{};
    Timer? retryTimer;
    Timer? graceTimer;
    Timer? timeoutTimer;

    void finish() {
      if (completer.isCompleted) return;
      retryTimer?.cancel();
      graceTimer?.cancel();
      timeoutTimer?.cancel();
      pendingByTxHex.clear();
      completer.complete(List<P2pProbeCandidate>.unmodifiable(collected));
    }

    for (final target in targets) {
      late Uint8List txId;
      late String txHex;
      do {
        txId = _randomBytes(12);
        txHex = _bytesToHex(txId);
      } while (pendingByTxHex.containsKey(txHex));
      final (:packet, txId: _) = buildStunBindingRequest(txId);
      pendingByTxHex[txHex] = (
        server: target.server,
        address: target.address,
        packet: packet,
        txId: txId,
      );
    }

    bound.onDatagram = (datagram) {
      if (completer.isCompleted || datagram.data.length < 20) return;
      final respTxHex = _bytesToHex(
        Uint8List.sublistView(datagram.data, 8, 20),
      );
      final entry = pendingByTxHex[respTxHex];
      if (entry == null) return;
      final parsed = parseStunBindingResponse(datagram.data, entry.txId);
      if (parsed == null) return;

      pendingByTxHex.remove(respTxHex);
      collected.add(
        P2pProbeCandidate(
          ip: parsed.ip,
          port: parsed.port,
          family: parsed.family,
          type: P2pCandidateType.srflx,
        ),
      );
      if (pendingByTxHex.isEmpty) {
        finish();
        return;
      }
      // 首个 STUN 命中后宽限 250ms 收集其余快速响应，用于交叉判定 NAT 类型并提前收口。
      graceTimer ??= Timer(
        const Duration(milliseconds: kP2pStunFirstHitGraceMs),
        finish,
      );
    };

    void sendPending() {
      if (completer.isCompleted) return;
      for (final entry in pendingByTxHex.values) {
        try {
          bound.socket.send(entry.packet, entry.address, entry.server.port);
        } catch (_) {}
      }
    }

    sendPending();
    retryTimer = Timer(
      Duration(milliseconds: max(100, (stunTimeoutMs * 0.38).floor())),
      sendPending,
    );
    timeoutTimer = Timer(Duration(milliseconds: stunTimeoutMs), finish);

    try {
      return await completer.future;
    } finally {
      retryTimer.cancel();
      graceTimer?.cancel();
      timeoutTimer.cancel();
      bound.onDatagram = null;
    }
  }

  Future<List<P2pProbeCandidate>> _collectHostCandidates(
    int ipv4Port,
    int? ipv6Port,
  ) async {
    final results = <P2pProbeCandidate>[];
    try {
      final interfaces = await _interfaceLister();
      for (final iface in interfaces) {
        for (final addr in iface.addresses) {
          if (!_isAllowedCandidateAddress(addr)) continue;
          if (addr.type == InternetAddressType.IPv4) {
            results.add(
              P2pProbeCandidate(
                ip: addr.address,
                port: ipv4Port,
                family: P2pCandidateFamily.ipv4,
                type: P2pCandidateType.host,
              ),
            );
          } else if (addr.type == InternetAddressType.IPv6 &&
              ipv6Port != null) {
            final clean = addr.address.split('%').first.trim();
            if (clean.isEmpty) continue;
            results.add(
              P2pProbeCandidate(
                ip: clean,
                port: ipv6Port,
                family: P2pCandidateFamily.ipv6,
                type: P2pCandidateType.host,
              ),
            );
          }
        }
      }
    } catch (_) {
      // 无法列举本机网卡时优雅降级为空，不影响 srflx 探测
    }
    return results;
  }

  List<P2pProbeCandidate> _dedupeAndCapCandidates(
    List<P2pProbeCandidate> input,
  ) {
    final seen = <String>{};
    final results = <P2pProbeCandidate>[];
    for (final c in input) {
      final key = '${c.family.wireValue}:${c.ip}:${c.port}';
      if (seen.add(key)) {
        results.add(c);
        if (results.length >= kP2pMaxClientCandidates) break;
      }
    }
    return results;
  }
}
