part of '../p2p_probe_service.dart';

const int _stunBindingRequest = 0x0001;
const int _stunBindingSuccessResponse = 0x0101;
const int _stunAttrMappedAddress = 0x0001;
const int _stunAttrXorMappedAddress = 0x0020;
const int _stunMagicCookie = 0x2112a442;
const List<int> _stunMagicCookieBytes = <int>[0x21, 0x12, 0xa4, 0x42];

final RegExp _gatewayPathPattern = RegExp(r'^/(gw-[a-f0-9]{16})/?$');
final RegExp _hex32Pattern = RegExp(r'^[a-f0-9]{32}$');
final RegExp _hex64Pattern = RegExp(r'^[a-f0-9]{64}$');

class P2pProbePacket {
  const P2pProbePacket({
    required this.v,
    required this.t,
    required this.id,
    required this.seq,
    required this.ts,
    required this.mac,
  });

  final int v;
  final String t;
  final String id;
  final int seq;
  final int ts;
  final String mac;
}

/// 构造 RFC 5389 STUN Binding Request（20 字节）。
({Uint8List packet, Uint8List txId}) buildStunBindingRequest([
  Uint8List? txId,
]) {
  final effectiveTxId = txId ?? _randomBytes(12);
  if (effectiveTxId.length != 12) {
    throw ArgumentError.value(effectiveTxId.length, 'txId', '必须为 12 字节');
  }
  final packet = Uint8List(20);
  final view = ByteData.sublistView(packet);
  view.setUint16(0, _stunBindingRequest, Endian.big);
  view.setUint16(2, 0, Endian.big);
  view.setUint32(4, _stunMagicCookie, Endian.big);
  packet.setRange(8, 20, effectiveTxId);
  return (packet: packet, txId: effectiveTxId);
}

/// 解析 RFC 5389 Binding Success Response，优先提取 `XOR-MAPPED-ADDRESS`。
({String ip, int port, P2pCandidateFamily family})? parseStunBindingResponse(
  Uint8List packet,
  Uint8List expectedTxId,
) {
  if (packet.length < 20 || expectedTxId.length != 12) {
    return null;
  }
  final view = ByteData.sublistView(packet);
  if (view.getUint16(0, Endian.big) != _stunBindingSuccessResponse ||
      view.getUint32(4, Endian.big) != _stunMagicCookie) {
    return null;
  }
  for (var i = 0; i < 12; i += 1) {
    if (packet[8 + i] != expectedTxId[i]) return null;
  }

  final msgLength = view.getUint16(2, Endian.big);
  final end = min(packet.length, 20 + msgLength);
  var offset = 20;
  ({String ip, int port, P2pCandidateFamily family})? fallbackMapped;

  while (offset + 4 <= end) {
    final attrType = view.getUint16(offset, Endian.big);
    final attrLen = view.getUint16(offset + 2, Endian.big);
    final valueStart = offset + 4;
    if (valueStart + attrLen > end) break;
    final attrSlice = Uint8List.sublistView(
      packet,
      valueStart,
      valueStart + attrLen,
    );
    if (attrType == _stunAttrXorMappedAddress) {
      final decoded = _decodeMappedAttribute(attrSlice, true, expectedTxId);
      if (decoded != null) return decoded;
    } else if (attrType == _stunAttrMappedAddress && fallbackMapped == null) {
      fallbackMapped = _decodeMappedAttribute(attrSlice, false, expectedTxId);
    }
    offset = valueStart + ((attrLen + 3) ~/ 4) * 4;
  }
  return fallbackMapped;
}

({String ip, int port, P2pCandidateFamily family})? _decodeMappedAttribute(
  Uint8List value,
  bool xor,
  Uint8List txId,
) {
  if (value.length < 8) return null;
  final view = ByteData.sublistView(value);
  final familyByte = value[1];
  final rawPort = view.getUint16(2, Endian.big);
  final port = xor ? (rawPort ^ 0x2112) : rawPort;
  if (port < 1 || port > 65535) return null;

  if (familyByte == 0x01 && value.length >= 8) {
    final octets = List<int>.generate(
      4,
      (i) => xor ? (value[4 + i] ^ _stunMagicCookieBytes[i]) : value[4 + i],
    );
    return (ip: octets.join('.'), port: port, family: P2pCandidateFamily.ipv4);
  }
  if (familyByte == 0x02 && value.length >= 20) {
    final decoded = Uint8List(16);
    for (var i = 0; i < 16; i += 1) {
      final maskByte = i < 4 ? _stunMagicCookieBytes[i] : txId[i - 4];
      decoded[i] = xor ? (value[4 + i] ^ maskByte) : value[4 + i];
    }
    final address = InternetAddress.fromRawAddress(
      decoded,
      type: InternetAddressType.IPv6,
    );
    return (ip: address.address, port: port, family: P2pCandidateFamily.ipv6);
  }
  return null;
}

String computeP2pProbeMac(
  List<int> hmacKeyBytes,
  int v,
  String t,
  String id,
  int seq,
  int ts,
) {
  final digest = Hmac(
    sha256,
    hmacKeyBytes,
  ).convert(utf8.encode('$v|$t|$id|$seq|$ts'));
  return digest.toString().substring(0, 32);
}

Uint8List buildSignedP2pPacket({
  required List<int> hmacKeyBytes,
  required String type,
  required String probeId,
  required int seq,
  required int ts,
}) {
  final mac = computeP2pProbeMac(hmacKeyBytes, 1, type, probeId, seq, ts);
  final payload = <String, dynamic>{
    'v': 1,
    't': type,
    'id': probeId,
    'seq': seq,
    'ts': ts,
    'mac': mac,
  };
  return Uint8List.fromList(utf8.encode(jsonEncode(payload)));
}

P2pProbePacket? verifySignedP2pPacket(
  Uint8List raw, {
  required String expectedProbeId,
  required List<int> hmacKeyBytes,
  String? expectedType,
}) {
  if (raw.isEmpty || raw.length > 512) return null;
  Object? decoded;
  try {
    decoded = jsonDecode(utf8.decode(raw));
  } catch (_) {
    return null;
  }
  if (decoded is! Map<String, dynamic>) return null;
  final v = decoded['v'];
  final t = decoded['t'];
  final id = decoded['id'];
  final seq = decoded['seq'];
  final ts = decoded['ts'];
  final mac = decoded['mac'];
  if (v != 1 ||
      (t != 'ping' && t != 'pong') ||
      (expectedType != null && t != expectedType) ||
      id != expectedProbeId ||
      seq is! int ||
      seq < 0 ||
      ts is! int ||
      ts < 0 ||
      mac is! String ||
      !_hex32Pattern.hasMatch(mac)) {
    return null;
  }
  final expectedMac = computeP2pProbeMac(hmacKeyBytes, 1, t, id, seq, ts);
  if (!_constantTimeAsciiEquals(mac, expectedMac)) {
    return null;
  }
  return P2pProbePacket(v: 1, t: t, id: id, seq: seq, ts: ts, mac: mac);
}

bool _constantTimeAsciiEquals(String a, String b) {
  if (a.length != b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i += 1) {
    diff |= a.codeUnitAt(i) ^ b.codeUnitAt(i);
  }
  return diff == 0;
}

List<int> _decodeHex(String hex) {
  final result = <int>[];
  for (var i = 0; i < hex.length; i += 2) {
    result.add(int.parse(hex.substring(i, i + 2), radix: 16));
  }
  return result;
}

Uint8List _randomBytes(int length) {
  final rng = Random.secure();
  return Uint8List.fromList(
    List<int>.generate(length, (_) => rng.nextInt(256)),
  );
}

String _bytesToHex(List<int> bytes) {
  final buffer = StringBuffer();
  for (final byte in bytes) {
    buffer.write(byte.toRadixString(16).padLeft(2, '0'));
  }
  return buffer.toString();
}

/// 解析多 STUN 探测列表：默认返回国内直连优先 + 自建兜底列表，支持单点/列表覆盖。
List<P2pStunServer> resolveStunServers(
  AuthConfig config, {
  String? overrideStunHost,
  int overrideStunPort = kP2pDefaultStunPort,
  List<P2pStunServer>? stunServersOverride,
}) {
  if (stunServersOverride != null && stunServersOverride.isNotEmpty) {
    return stunServersOverride;
  }
  final custom = overrideStunHost?.trim() ?? '';
  if (custom.isNotEmpty) {
    return <P2pStunServer>[P2pStunServer(host: custom, port: overrideStunPort)];
  }
  final uri = Uri.tryParse(config.baseUrl.trim());
  if (uri != null &&
      uri.host.isNotEmpty &&
      uri.host.toLowerCase() != GatewayEndpoint.relayHost &&
      _gatewayPathPattern.hasMatch(uri.path)) {
    final customHost = uri.host;
    final alreadyIncluded = kP2pDefaultStunServers.any(
      (s) => s.host.toLowerCase() == customHost.toLowerCase(),
    );
    if (!alreadyIncluded) {
      return <P2pStunServer>[
        ...kP2pDefaultStunServers,
        P2pStunServer(host: customHost, port: overrideStunPort),
      ];
    }
  }
  return kP2pDefaultStunServers;
}

/// 优先从 Relay URL 推导 STUN 主机，非 Relay 直连场景回退默认 STUN 列表首项。
({String host, int port}) resolveStunEndpoint(
  AuthConfig config, {
  String? overrideStunHost,
  int overrideStunPort = kP2pDefaultStunPort,
}) {
  final servers = resolveStunServers(
    config,
    overrideStunHost: overrideStunHost,
    overrideStunPort: overrideStunPort,
  );
  final first = servers.first;
  return (host: first.host, port: first.port);
}

/// 根据同族至少 2 个 STUN 服务器的原始映射结果判定 NAT 类型（去重前调用）。
P2pNatType classifyNatType(List<P2pProbeCandidate> rawSrflxResponses) {
  for (final family in <P2pCandidateFamily>[
    P2pCandidateFamily.ipv4,
    P2pCandidateFamily.ipv6,
  ]) {
    final sameFamily = rawSrflxResponses
        .where((c) => c.type == P2pCandidateType.srflx && c.family == family)
        .toList();
    if (sameFamily.length < 2) continue;
    final uniqueEndpoints = sameFamily.map((c) => '${c.ip}:${c.port}').toSet();
    return uniqueEndpoints.length == 1 ? P2pNatType.cone : P2pNatType.symmetric;
  }
  return P2pNatType.unknown;
}

bool _isAllowedCandidateAddress(InternetAddress address) {
  if (address.isLoopback || address.isMulticast || address.isLinkLocal) {
    return false;
  }
  final raw = address.address.split('%').first.trim();
  if (raw.isEmpty || raw == '0.0.0.0' || raw == '::') {
    return false;
  }
  if (address.type == InternetAddressType.IPv4) {
    if (raw.startsWith('169.254.')) return false;
  } else if (address.type == InternetAddressType.IPv6) {
    if (raw.toLowerCase().startsWith('fe80:')) return false;
  }
  return true;
}

bool _isPrivateAddress(String rawIp) {
  final addr = InternetAddress.tryParse(rawIp.split('%').first.trim());
  if (addr == null) return false;
  final raw = addr.address;
  if (addr.type == InternetAddressType.IPv4) {
    final parts = raw.split('.').map(int.parse).toList();
    if (parts.length != 4) return false;
    if (parts[0] == 10 || parts[0] == 127) return true;
    if (parts[0] == 192 && parts[1] == 168) return true;
    if (parts[0] == 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    return false;
  }
  final lower = raw.toLowerCase();
  return lower == '::1' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80:');
}

int computeMedianInt(List<int> values) {
  final sorted = [...values]..sort();
  if (sorted.isEmpty) return 0;
  final mid = sorted.length ~/ 2;
  if (sorted.length.isOdd) return sorted[mid];
  return ((sorted[mid - 1] + sorted[mid]) / 2).round();
}
