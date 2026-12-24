import 'dart:io';

const int kP2pDefaultStunPort = 3478;
const int kP2pMaxClientCandidates = 8;
const int kP2pStunTimeoutMs = 1200;
const int kP2pStunFirstHitGraceMs = 250;
const int kP2pDefaultWindowMs = 3500;
const int kP2pPunchIntervalMs = 120;
const int kP2pSampleIntervalMs = 80;
const int kP2pExtraSamples = 3;

class P2pStunServer {
  const P2pStunServer({required this.host, this.port = kP2pDefaultStunPort});

  final String host;
  final int port;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'host': host,
    'port': port,
  };
}

/// 国内直连 STUN 优先（避开代理干扰），自建灰云 STUN 兜底。
const List<P2pStunServer> kP2pDefaultStunServers = <P2pStunServer>[
  P2pStunServer(host: 'stun.miwifi.com', port: kP2pDefaultStunPort),
  P2pStunServer(host: 'stun.chat.bilibili.com', port: kP2pDefaultStunPort),
  P2pStunServer(host: 'stun.hitv.com', port: kP2pDefaultStunPort),
  P2pStunServer(host: 'stun.rcodex.org', port: kP2pDefaultStunPort),
];

enum P2pCandidateFamily {
  ipv4('ipv4'),
  ipv6('ipv6');

  const P2pCandidateFamily(this.wireValue);
  final String wireValue;

  static P2pCandidateFamily? fromWire(String? raw) {
    return switch (raw) {
      'ipv4' => P2pCandidateFamily.ipv4,
      'ipv6' => P2pCandidateFamily.ipv6,
      _ => null,
    };
  }
}

enum P2pCandidateType {
  srflx('srflx'),
  host('host');

  const P2pCandidateType(this.wireValue);
  final String wireValue;

  static P2pCandidateType? fromWire(String? raw) {
    return switch (raw) {
      'srflx' => P2pCandidateType.srflx,
      'host' => P2pCandidateType.host,
      _ => null,
    };
  }
}

class P2pProbeCandidate {
  const P2pProbeCandidate({
    required this.ip,
    required this.port,
    required this.family,
    required this.type,
  });

  final String ip;
  final int port;
  final P2pCandidateFamily family;
  final P2pCandidateType type;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'ip': ip,
    'port': port,
    'family': family.wireValue,
    'type': type.wireValue,
  };

  static P2pProbeCandidate? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final ip = raw['ip']?.toString().trim() ?? '';
    final port = raw['port'] is int
        ? raw['port'] as int
        : int.tryParse(raw['port']?.toString() ?? '');
    final family = P2pCandidateFamily.fromWire(raw['family']?.toString());
    final type = P2pCandidateType.fromWire(raw['type']?.toString());
    if (ip.isEmpty ||
        port == null ||
        port < 1 ||
        port > 65535 ||
        family == null ||
        type == null) {
      return null;
    }
    return P2pProbeCandidate(ip: ip, port: port, family: family, type: type);
  }
}

enum P2pHitPath { ipv6Direct, ipv4HolePunch, lanDirect, unknown }

enum P2pNatType {
  cone('cone'),
  symmetric('symmetric'),
  unknown('unknown');

  const P2pNatType(this.wireValue);
  final String wireValue;

  static P2pNatType fromWire(String? raw) {
    return switch (raw) {
      'cone' => P2pNatType.cone,
      'symmetric' => P2pNatType.symmetric,
      _ => P2pNatType.unknown,
    };
  }
}

enum P2pFailureReason {
  stunBlocked('stun_blocked'),
  gatewayStunFailed('gateway_stun_failed'),
  punchTimeout('punch_timeout'),
  busy('p2p_probe_busy'),
  signalFailed('signal_failed');

  const P2pFailureReason(this.code);
  final String code;
}

class P2pProbeResult {
  const P2pProbeResult({
    required this.success,
    required this.hitPath,
    this.directRttMs,
    this.relayRttMs,
    this.failureReason,
    this.errorMessage,
    this.stunHost,
    this.stunPort,
    this.clientStunOk = false,
    this.gatewayStunOk = false,
    this.clientNatType = P2pNatType.unknown,
    this.gatewayNatType = P2pNatType.unknown,
    this.clientCandidateCount = 0,
    this.gatewayCandidateCount = 0,
    required this.testedAt,
  });

  final bool success;
  final P2pHitPath hitPath;
  final int? directRttMs;
  final int? relayRttMs;
  final P2pFailureReason? failureReason;
  final String? errorMessage;
  final String? stunHost;
  final int? stunPort;
  final bool clientStunOk;
  final bool gatewayStunOk;
  final P2pNatType clientNatType;
  final P2pNatType gatewayNatType;
  final int clientCandidateCount;
  final int gatewayCandidateCount;
  final DateTime testedAt;

  String? get failureCode => failureReason?.code;
}

typedef UdpSocketBinder =
    Future<RawDatagramSocket> Function(InternetAddress address, int port);
typedef NetworkInterfaceLister = Future<List<NetworkInterface>> Function();
typedef DnsLookupFn =
    Future<List<InternetAddress>> Function(
      String host, {
      InternetAddressType type,
    });

class P2pGatheredCandidates {
  const P2pGatheredCandidates({
    required this.clientCandidates,
    required this.rawSrflxResponses,
    required this.clientStunOk,
    required this.clientNatType,
  });

  final List<P2pProbeCandidate> clientCandidates;
  final List<P2pProbeCandidate> rawSrflxResponses;
  final bool clientStunOk;
  final P2pNatType clientNatType;
}
