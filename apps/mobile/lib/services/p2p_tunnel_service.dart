import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';

import '../models/auth_config.dart';
import 'gateway_api.dart';
import 'gateway_endpoint.dart';
import 'p2p_probe_service.dart';
import 'p2p_tunnel_protocol.dart';
import 'p2p/p2p_active_tunnel_session.dart';
import 'p2p/p2p_tunnel_models.dart';

export 'p2p/p2p_tunnel_models.dart';

part 'p2p/p2p_tunnel_connector.dart';
part 'p2p/p2p_tunnel_cooldown.dart';

/// 客户端免端口加密 UDP 业务隧道管理器（RUDP-Mux v1）。
/// - 通过控制面直连（Relay/主地址）交换临时 X25519 公钥与打洞候选；
/// - 双向 HELLO/HELLO_ACK 确认后在 127.0.0.1:0 暴露透明 TCP 代理，业务层零改动复用；
/// - 断线立即关闭回环代理触发 Relay 秒切兜底，并按 3s→10s→30s→60s 指数退避后台重连。
class P2pTunnelService extends ChangeNotifier {
  P2pTunnelService({
    this.gatewayApi,
    this.probeService,
    UdpSocketBinder? socketBinder,
    TcpServerBinder? serverBinder,
    NetworkInterfaceLister? interfaceLister,
    DnsLookupFn? dnsLookup,
    P2pTunnelClock? clock,
    this.stunTimeout = const Duration(milliseconds: kP2pStunTimeoutMs),
    this.offerTimeout = const Duration(milliseconds: 6000),
    this.helloInterval = const Duration(milliseconds: 200),
    this.keepaliveInterval = const Duration(seconds: 15),
    this.pongTimeout = const Duration(seconds: 5),
    this.maxMissedPongs = 3,
    this.fastProbeTimeout = const Duration(milliseconds: 1500),
    this.arqTickInterval = const Duration(milliseconds: 20),
    this.delayedAckInterval = const Duration(milliseconds: 10),
    this.initialRtoMs = 250,
    this.maxRetransmissions = 8,
    this.reconnectDelays = kP2pTunnelReconnectDelays,
    this.maxAutoReconnectAttempts = 3,
    this.exhaustedCooldownDuration = kP2pExhaustedCooldownDuration,
    this.resumeCooldownResetDuration = kP2pExhaustedCooldownDuration,
    P2pTunnelCooldownStore? cooldownStore,
    this.stunServersOverride,
  }) : _socketBinder = socketBinder ?? _defaultUdpBinder,
       _serverBinder = serverBinder ?? _defaultServerBinder,
       _interfaceLister = interfaceLister ?? _defaultInterfaceLister,
       _dnsLookup = dnsLookup ?? _defaultDnsLookup,
       _clock = clock ?? DateTime.now,
       _cooldownStore =
           cooldownStore ?? const SharedPreferencesP2pTunnelCooldownStore();

  static Future<RawDatagramSocket> _defaultUdpBinder(
    InternetAddress address,
    int port,
  ) => RawDatagramSocket.bind(address, port);

  static Future<ServerSocket> _defaultServerBinder(
    InternetAddress address,
    int port,
  ) => ServerSocket.bind(address, port);

  static Future<List<NetworkInterface>> _defaultInterfaceLister() =>
      NetworkInterface.list(includeLoopback: false, includeLinkLocal: false);

  static Future<List<InternetAddress>> _defaultDnsLookup(
    String host, {
    InternetAddressType type = InternetAddressType.any,
  }) => InternetAddress.lookup(host, type: type);

  final GatewayApi? gatewayApi;
  GatewayApi get _api => gatewayApi ?? const GatewayApi();
  final UdpSocketBinder _socketBinder;
  final TcpServerBinder _serverBinder;
  final NetworkInterfaceLister _interfaceLister;
  final DnsLookupFn _dnsLookup;
  final P2pTunnelClock _clock;
  final P2pProbeService? probeService;

  final Duration stunTimeout;
  final Duration offerTimeout;
  final Duration helloInterval;
  final Duration keepaliveInterval;
  final Duration pongTimeout;
  final int maxMissedPongs;
  final Duration fastProbeTimeout;
  final Duration arqTickInterval;
  final Duration delayedAckInterval;
  final int initialRtoMs;
  final int maxRetransmissions;
  final List<Duration> reconnectDelays;
  final int maxAutoReconnectAttempts;
  final Duration exhaustedCooldownDuration;
  final Duration resumeCooldownResetDuration;
  final P2pTunnelCooldownStore _cooldownStore;
  final List<P2pStunServer>? stunServersOverride;

  P2pProbeService get _effectiveProbeService =>
      probeService ??
      P2pProbeService(
        gatewayApi: _api,
        socketBinder: _socketBinder,
        interfaceLister: _interfaceLister,
        dnsLookup: _dnsLookup,
        stunTimeoutMs: stunTimeout.inMilliseconds,
      );

  P2pTunnelSnapshot _snapshot = const P2pTunnelSnapshot.disconnected();
  P2pTunnelSnapshot get snapshot => _snapshot;

  final Set<String> _issuedProxyUrls = <String>{};
  final Map<String, P2pCooldownRecord> _cooldownRecords =
      <String, P2pCooldownRecord>{};
  Future<void>? _cooldownLoadFuture;
  bool _cooldownsLoaded = false;
  int _generation = 0;
  int _reconnectAttempt = 0;
  DateTime? _pausedAt;
  bool _disposed = false;
  bool _autoReconnectEnabled = false;
  AuthConfig? _targetConfig;
  String? _targetIdentity;
  String? _lastSessionId;
  Future<void>? _connectInFlight;
  Future<bool>? _fastProbeInFlight;
  Timer? _reconnectTimer;
  P2pActiveTunnelSession? _session;

  /// 判断当前配置是否允许后台自动建立 P2P 加密隧道。
  static bool supportsAutoTunnel(AuthConfig config) {
    if (config.isDemo ||
        config.connectionMode != GatewayConnectionMode.autoLan) {
      return false;
    }
    return GatewayEndpoint.hasRelayGatewayPath(config.baseUrl);
  }

  /// 生成不包含敏感 Token 的配置身份标识，与 PathTracker 对齐。
  String identityFor(AuthConfig config) {
    final base = _normalizeOrTrim(config.baseUrl);
    final lan = config.lanBaseUrl?.trim() ?? '';
    final normalizedLan = lan.isEmpty ? '' : _normalizeOrTrim(lan);
    return <String>[
      base,
      normalizedLan,
      config.connectionMode.storageValue,
      config.username.trim(),
    ].join('\u001f');
  }

  String _normalizeOrTrim(String rawUrl) {
    try {
      return GatewayEndpoint.normalizeBaseUrl(rawUrl);
    } catch (_) {
      return rawUrl.trim();
    }
  }

  /// 若当前隧道已就绪且归属同一配置，返回本地透明代理根地址（`http://127.0.0.1:<port>`）。
  String? activeLocalBaseUrlFor(AuthConfig config) {
    final snap = _snapshot;
    if (!snap.isConnected) return null;
    if (snap.configIdentity != identityFor(config)) return null;
    return snap.localProxyBaseUrl;
  }

  /// 判断 `normalizedBaseUrl` 是否曾由本隧道服务签发，用于在隧道刚断开时触发回退 Relay 重试。
  bool isIssuedProxyBaseUrl(String normalizedBaseUrl) {
    return _issuedProxyUrls.contains(normalizedBaseUrl);
  }

  /// 确保后台与目标 Gateway 建立 P2P 加密隧道；同配置并发调用合并为单飞。
  Future<void> ensureConnected(AuthConfig config) async {
    if (_disposed) return;
    final identity = identityFor(config);
    if (_targetIdentity != identity) {
      await _resetForNewTarget(config, identity);
    } else {
      _targetConfig = config;
    }

    if (_snapshot.state == P2pTunnelState.connected &&
        _snapshot.configIdentity == identity &&
        _session != null) {
      return;
    }
    final activeCooldown = await _activeCooldownFor(identity);
    if (_disposed || _targetIdentity != identity) return;
    if (activeCooldown != null) {
      _autoReconnectEnabled = false;
      if (!_snapshot.exhausted ||
          _snapshot.configIdentity != identity ||
          _snapshot.cooldownUntil != activeCooldown.until) {
        _updateSnapshot(
          P2pTunnelSnapshot.disconnected(
            configIdentity: identity,
            lastDisconnectedReason: 'exhausted',
            exhausted: true,
            cooldownUntil: activeCooldown.until,
          ),
        );
      }
      return;
    }
    if (_targetIdentity == identity && _snapshot.exhausted) {
      // 冷却已过期或网络指纹变化被清除时允许重新发起探测；否则仍保持会话内熔断静默。
      final cooldownExpiredOrCleared =
          _snapshot.cooldownUntil != null &&
          !_cooldownRecords.containsKey(identity);
      if (!cooldownExpiredOrCleared) {
        return;
      }
      _reconnectAttempt = 0;
      _updateSnapshot(
        _snapshot.copyWith(
          exhausted: false,
          cooldownUntil: null,
          lastDisconnectedReason: null,
        ),
      );
    }
    if (_connectInFlight != null) {
      return _connectInFlight;
    }

    _autoReconnectEnabled = true;
    _reconnectTimer?.cancel();
    _reconnectTimer = null;

    final generation = _generation;
    final future = _startAndConnect(config, identity, generation);
    _connectInFlight = future;
    try {
      await future;
    } finally {
      if (identical(_connectInFlight, future)) {
        _connectInFlight = null;
      }
    }
  }

  /// 记录应用退后台时刻，供切回前台超过冷却时间后重置打洞熔断计数。
  void handleAppPaused() {
    if (_disposed) return;
    _pausedAt ??= _clock();
  }

  /// 网络重连或切换后重置当前网关的打洞熔断状态并立即重测。
  Future<void> handleNetworkReconnected(AuthConfig config) async {
    if (_disposed) return;
    final identity = identityFor(config);
    if (_targetIdentity == identity && _snapshot.exhausted) {
      return reconnectNow(config);
    }
    return Future<void>.value();
  }

  /// 前台恢复快速探活（1.5s 超时）：
  /// - 若已连接：立即发 PING 并限 1.5s 内收到 PONG，超时立即断开并切回 Relay 后后台重连；
  /// - 若已熔断：仅在退后台 >= 5 分钟时清零计数重测，否则保持静默 Relay；
  /// - 若处于等待重连或未连接：立即发起一轮连接。
  Future<bool> handleAppResumed(AuthConfig config) async {
    if (_disposed) return false;
    final pauseElapsed = _pausedAt == null
        ? Duration.zero
        : _clock().difference(_pausedAt!);
    _pausedAt = null;
    final identity = identityFor(config);
    if (_targetIdentity != identity) {
      await ensureConnected(config);
      return _snapshot.isConnected;
    }

    final session = _session;
    if (session != null &&
        _snapshot.state == P2pTunnelState.connected &&
        _snapshot.configIdentity == identity) {
      if (_fastProbeInFlight != null) {
        return _fastProbeInFlight!;
      }
      final generation = _generation;
      final probeFuture = _runFastProbe(session, config, identity, generation);
      _fastProbeInFlight = probeFuture;
      try {
        return await probeFuture;
      } finally {
        if (identical(_fastProbeInFlight, probeFuture)) {
          _fastProbeInFlight = null;
        }
      }
    }

    if (_snapshot.exhausted) {
      final activeCooldown = await _activeCooldownFor(identity);
      if (_disposed || _targetIdentity != identity) return false;
      // 冷却期未过保持静默 Relay；已过期或网络变化清除后允许重新探测。
      if (activeCooldown == null &&
          (pauseElapsed >= resumeCooldownResetDuration ||
              !_cooldownRecords.containsKey(identity))) {
        _reconnectAttempt = 0;
        _autoReconnectEnabled = true;
        _updateSnapshot(
          _snapshot.copyWith(
            exhausted: false,
            cooldownUntil: null,
            lastDisconnectedReason: null,
          ),
        );
        unawaited(ensureConnected(config));
      }
      return false;
    }

    // 未连接或正等待退避定时器时，回到前台立即触发重连。
    if (_snapshot.state != P2pTunnelState.connecting) {
      _reconnectAttempt = 0;
      unawaited(ensureConnected(config));
    }
    return false;
  }

  /// 清零退避计数并立即触发重连/打洞（保留上一条 sessionId 作为 replaceSessionId）。
  Future<void> reconnectNow(AuthConfig config) async {
    if (_disposed) return;
    final identity = identityFor(config);
    if (_targetIdentity != identity) {
      return ensureConnected(config);
    }
    if (_snapshot.state == P2pTunnelState.connecting &&
        _connectInFlight != null) {
      return _connectInFlight;
    }

    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    _reconnectAttempt = 0;
    _pausedAt = null;
    _autoReconnectEnabled = true;
    await _ensureCooldownsLoaded();
    _clearCooldown(identity);
    if (_snapshot.exhausted || _snapshot.cooldownUntil != null) {
      _updateSnapshot(
        _snapshot.copyWith(
          exhausted: false,
          cooldownUntil: null,
          lastDisconnectedReason: null,
        ),
      );
    }

    final existingSession = _session;
    if (existingSession != null) {
      _generation += 1;
      _session = null;
      await existingSession.closeGracefully(P2pGoawayReason.clientClose);
      if (_disposed) return;
    }

    return ensureConnected(config);
  }

  Future<bool> _runFastProbe(
    P2pActiveTunnelSession session,
    AuthConfig config,
    String identity,
    int generation,
  ) async {
    final ok = await session.probeAlive(fastProbeTimeout);
    if (_disposed || generation != _generation) return false;
    if (ok) return true;
    await _handleSessionBroken(
      config: config,
      identity: identity,
      generation: generation,
      reason: 'resume_probe_timeout',
      scheduleReconnect: true,
    );
    return false;
  }

  /// 报告本地代理上的业务请求发生传输异常，触发快速探活或回退。
  void reportProxyTransportFailure(AuthConfig config, String usedBaseUrl) {
    if (_disposed) return;
    if (!isIssuedProxyBaseUrl(usedBaseUrl)) return;
    final session = _session;
    if (session != null && _snapshot.isConnected) {
      unawaited(handleAppResumed(config));
    }
  }

  /// 仅当当前目标匹配 `config` 时主动停用隧道（用于页面切换/配置变更）。
  Future<void> stopIfConfigMatches(AuthConfig config) async {
    if (_targetIdentity == identityFor(config)) {
      await disconnect(reason: 'config_changed');
    }
  }

  /// 主动断开隧道并取消自动重连（发送 GOAWAY + 调用 DELETE /p2p/tunnel/:sessionId）。
  Future<void> disconnect({String reason = 'client_close'}) async {
    _generation += 1;
    _autoReconnectEnabled = false;
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    _reconnectAttempt = 0;
    _pausedAt = null;
    final prevConfig = _targetConfig;
    final session = _session;
    _session = null;
    _targetConfig = null;
    _targetIdentity = null;
    _lastSessionId = null;

    if (session != null) {
      await session.closeGracefully(P2pGoawayReason.clientClose);
      if (prevConfig != null && session.sessionId.isNotEmpty) {
        unawaited(
          _api.closeP2pTunnel(prevConfig, session.sessionId).catchError((_) {}),
        );
      }
    }

    _updateSnapshot(
      P2pTunnelSnapshot.disconnected(lastDisconnectedReason: reason),
    );
  }

  @override
  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    await disconnect(reason: 'disposed');
    super.dispose();
  }

  Future<void> _resetForNewTarget(AuthConfig config, String identity) async {
    _generation += 1;
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    _reconnectAttempt = 0;
    _pausedAt = null;
    final prevConfig = _targetConfig;
    final prevSession = _session;
    _session = null;
    _targetConfig = config;
    _targetIdentity = identity;
    _lastSessionId = null;

    if (prevSession != null) {
      await prevSession.closeGracefully(P2pGoawayReason.clientClose);
      if (prevConfig != null && prevSession.sessionId.isNotEmpty) {
        unawaited(
          _api
              .closeP2pTunnel(prevConfig, prevSession.sessionId)
              .catchError((_) {}),
        );
      }
    }
  }

  void _recordIssuedProxyUrl(String proxyBaseUrl) {
    if (_issuedProxyUrls.length >= 16) {
      _issuedProxyUrls.remove(_issuedProxyUrls.first);
    }
    _issuedProxyUrls.add(proxyBaseUrl);
  }

  void _updateSnapshot(P2pTunnelSnapshot next) {
    _snapshot = next;
    if (!_disposed) {
      notifyListeners();
    }
  }
}
