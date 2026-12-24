import 'dart:convert';
import 'dart:io';
import 'package:shared_preferences/shared_preferences.dart';
import '../p2p_probe_service.dart';

typedef TcpServerBinder =
    Future<ServerSocket> Function(InternetAddress address, int port);

typedef P2pTunnelClock = DateTime Function();

/// P2P 自动打洞熔断后的默认静默冷却时长（24 小时）。
const Duration kP2pExhaustedCooldownDuration = Duration(hours: 24);

/// 持久化冷却记录最大条数（超出按最旧写入时间淘汰，防止本地存储无限增长）。
const int kP2pCooldownMaxEntries = 32;

class P2pCooldownRecord {
  const P2pCooldownRecord({required this.untilMs, this.networkKey = ''});

  final int untilMs;
  final String networkKey;

  DateTime get until => DateTime.fromMillisecondsSinceEpoch(untilMs, isUtc: true);

  Map<String, dynamic> toJson() => <String, dynamic>{
    'untilMs': untilMs,
    if (networkKey.isNotEmpty) 'networkKey': networkKey,
  };

  static P2pCooldownRecord? tryParse(Object? raw) {
    if (raw is! Map) return null;
    final untilMs = raw['untilMs'];
    if (untilMs is! int || untilMs <= 0) return null;
    final key = raw['networkKey'];
    return P2pCooldownRecord(
      untilMs: untilMs,
      networkKey: key is String ? key : '',
    );
  }
}

/// P2P 冷却状态存储接口，便于单测注入内存实现验证跨实例持久化。
abstract interface class P2pTunnelCooldownStore {
  Future<Map<String, P2pCooldownRecord>> load();
  Future<void> save(Map<String, P2pCooldownRecord> records);
}

class SharedPreferencesP2pTunnelCooldownStore
    implements P2pTunnelCooldownStore {
  const SharedPreferencesP2pTunnelCooldownStore();

  static const String storageKey = 'p2p_tunnel_exhausted_cooldown_v1';

  @override
  Future<Map<String, P2pCooldownRecord>> load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(storageKey);
      if (raw == null || raw.isEmpty) return const {};
      final decoded = jsonDecode(raw);
      if (decoded is! Map) return const {};
      final result = <String, P2pCooldownRecord>{};
      decoded.forEach((key, value) {
        if (key is! String || key.isEmpty) return;
        final record = P2pCooldownRecord.tryParse(value);
        if (record != null) result[key] = record;
      });
      return result;
    } catch (_) {
      return const {};
    }
  }

  @override
  Future<void> save(Map<String, P2pCooldownRecord> records) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (records.isEmpty) {
        await prefs.remove(storageKey);
        return;
      }
      final encoded = <String, dynamic>{
        for (final entry in records.entries) entry.key: entry.value.toJson(),
      };
      await prefs.setString(storageKey, jsonEncode(encoded));
    } catch (_) {
      // 冷却持久化属降噪增强，写入异常不阻塞主连接流程。
    }
  }
}

enum P2pTunnelState { disconnected, connecting, connected, reconnecting }

class P2pTunnelSnapshot {
  const P2pTunnelSnapshot({
    required this.state,
    this.localProxyBaseUrl,
    this.localPort,
    this.sessionId,
    this.peerFamily,
    this.natType = P2pNatType.unknown,
    this.rttMs,
    this.activeStreamCount = 0,
    this.configIdentity,
    this.lastError,
    this.lastDisconnectedReason,
    this.connectedAt,
    this.exhausted = false,
    this.cooldownUntil,
  });

  const P2pTunnelSnapshot.disconnected({
    this.configIdentity,
    this.lastError,
    this.lastDisconnectedReason,
    this.exhausted = false,
    this.cooldownUntil,
  }) : state = P2pTunnelState.disconnected,
       localProxyBaseUrl = null,
       localPort = null,
       sessionId = null,
       peerFamily = null,
       natType = P2pNatType.unknown,
       rttMs = null,
       activeStreamCount = 0,
       connectedAt = null;

  final P2pTunnelState state;
  final String? localProxyBaseUrl;
  final int? localPort;
  final String? sessionId;
  final P2pCandidateFamily? peerFamily;
  final P2pNatType natType;
  final int? rttMs;
  final int activeStreamCount;
  final String? configIdentity;
  final String? lastError;
  final String? lastDisconnectedReason;
  final DateTime? connectedAt;
  final bool exhausted;
  final DateTime? cooldownUntil;

  bool get isConnected =>
      state == P2pTunnelState.connected && localProxyBaseUrl != null;

  P2pTunnelSnapshot copyWith({
    P2pTunnelState? state,
    Object? localProxyBaseUrl = _unset,
    Object? localPort = _unset,
    Object? sessionId = _unset,
    Object? peerFamily = _unset,
    P2pNatType? natType,
    Object? rttMs = _unset,
    int? activeStreamCount,
    Object? configIdentity = _unset,
    Object? lastError = _unset,
    Object? lastDisconnectedReason = _unset,
    Object? connectedAt = _unset,
    bool? exhausted,
    Object? cooldownUntil = _unset,
  }) {
    return P2pTunnelSnapshot(
      state: state ?? this.state,
      localProxyBaseUrl: identical(localProxyBaseUrl, _unset)
          ? this.localProxyBaseUrl
          : localProxyBaseUrl as String?,
      localPort: identical(localPort, _unset)
          ? this.localPort
          : localPort as int?,
      sessionId: identical(sessionId, _unset)
          ? this.sessionId
          : sessionId as String?,
      peerFamily: identical(peerFamily, _unset)
          ? this.peerFamily
          : peerFamily as P2pCandidateFamily?,
      natType: natType ?? this.natType,
      rttMs: identical(rttMs, _unset) ? this.rttMs : rttMs as int?,
      activeStreamCount: activeStreamCount ?? this.activeStreamCount,
      configIdentity: identical(configIdentity, _unset)
          ? this.configIdentity
          : configIdentity as String?,
      lastError: identical(lastError, _unset)
          ? this.lastError
          : lastError as String?,
      lastDisconnectedReason: identical(lastDisconnectedReason, _unset)
          ? this.lastDisconnectedReason
          : lastDisconnectedReason as String?,
      connectedAt: identical(connectedAt, _unset)
          ? this.connectedAt
          : connectedAt as DateTime?,
      exhausted: exhausted ?? this.exhausted,
      cooldownUntil: identical(cooldownUntil, _unset)
          ? this.cooldownUntil
          : cooldownUntil as DateTime?,
    );
  }
}

const Object _unset = Object();

const List<Duration> kP2pTunnelReconnectDelays = <Duration>[
  Duration(seconds: 3),
  Duration(seconds: 10),
  Duration(seconds: 30),
];
