import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import 'package:rcodex_protocol/contracts/gateway_transport.dart';

import '../di/service_registry.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import 'gateway_endpoint.dart';
import 'p2p_tunnel_service.dart';
import 'relay_e2ee_key_store.dart';

typedef GatewayProbe =
    Future<GatewayProbeResult> Function(String baseUrl, Duration timeout);
typedef GatewayProbeClock = DateTime Function();

class GatewayProbeResult {
  const GatewayProbeResult({
    required this.baseUrl,
    required this.reachable,
    this.latency,
    this.message,
  });

  final String baseUrl;
  final bool reachable;
  final Duration? latency;
  final String? message;
}

class GatewayConnectionSelfTest {
  const GatewayConnectionSelfTest({
    required this.primary,
    required this.lan,
    required this.recommendedBaseUrl,
  });

  final GatewayProbeResult primary;
  final GatewayProbeResult? lan;
  final String recommendedBaseUrl;
}

class GatewayConnectionResolver implements GatewayTransportResolver {
  const GatewayConnectionResolver({
    this._probe,
    this.keyStore,
    this.probeTimeout = const Duration(milliseconds: 1000),
    this.probeCacheTtl = const Duration(seconds: 2),
    this.unreachableProbeCacheTtl = const Duration(seconds: 15),
    this.clock = _systemClock,
    this.p2pTunnelService,
  });

  static const int _maxProbeCacheEntries = 32;
  static final Map<_GatewayProbeKey, Future<GatewayProbeResult>>
  _inFlightProbes = <_GatewayProbeKey, Future<GatewayProbeResult>>{};
  static final Map<_GatewayProbeKey, _GatewayProbeCacheEntry> _probeCache =
      <_GatewayProbeKey, _GatewayProbeCacheEntry>{};

  final GatewayProbe? _probe;
  final RelayE2eeKeyStore? keyStore;
  GatewayProbe get probe =>
      _probe ?? (keyStore == null ? _defaultProbe : _probeWithStore);
  Future<GatewayProbeResult> _probeWithStore(String url, Duration timeout) =>
      _defaultProbe(url, timeout, keyStore);
  final Duration probeTimeout;
  final Duration probeCacheTtl;
  final Duration unreachableProbeCacheTtl;
  final GatewayProbeClock clock;
  final P2pTunnelService? p2pTunnelService;

  P2pTunnelService get _p2pTunnel =>
      p2pTunnelService ?? ServiceRegistry.p2pTunnel;

  @override
  Future<AuthConfig> resolve(AuthConfig config) async {
    if (config.isDemo) {
      return config;
    }
    switch (config.connectionMode) {
      case GatewayConnectionMode.primaryOnly:
        return config.copyWith(baseUrl: config.baseUrl);
      case GatewayConnectionMode.lanOnly:
        final lanBaseUrl = config.lanBaseUrl?.trim();
        if (lanBaseUrl == null || lanBaseUrl.isEmpty) {
          throw Exception(AppText.current('已选择只用局域网，但还没有填写局域网地址。'));
        }
        return config.copyWith(
          baseUrl: GatewayEndpoint.normalizeBaseUrl(lanBaseUrl),
        );
      case GatewayConnectionMode.autoLan:
        // 三级选路：1. 局域网直连 -> 2. P2P 加密直连 -> 3. Relay/主地址兜底。
        final p2pLocalBaseUrl = _p2pTunnel.activeLocalBaseUrlFor(config);
        final lanBaseUrl = config.lanBaseUrl?.trim();
        if (lanBaseUrl != null && lanBaseUrl.isNotEmpty) {
          final normalizedLanBaseUrl = GatewayEndpoint.normalizeBaseUrl(
            lanBaseUrl,
          );
          final cached = _peekLanProbeCache(normalizedLanBaseUrl);
          if (cached != null && cached.expiresAt.isAfter(clock())) {
            if (cached.result.reachable) {
              return config.copyWith(baseUrl: normalizedLanBaseUrl);
            }
          } else if (p2pLocalBaseUrl != null &&
              p2pLocalBaseUrl.isNotEmpty &&
              cached != null &&
              !cached.result.reachable) {
            // 5G 下 P2P 已连通且已知 LAN 不可达，缓存过期后仅后台异步探测局域网恢复，不阻塞业务请求 1000ms。
            unawaited(_probeLanAddress(normalizedLanBaseUrl));
            return config.copyWith(baseUrl: p2pLocalBaseUrl);
          } else {
            final result = await _probeLanAddress(normalizedLanBaseUrl);
            if (result.reachable) {
              return config.copyWith(baseUrl: normalizedLanBaseUrl);
            }
          }
        }

        if (p2pLocalBaseUrl != null && p2pLocalBaseUrl.isNotEmpty) {
          return config.copyWith(baseUrl: p2pLocalBaseUrl);
        }

        return config.copyWith(baseUrl: config.baseUrl);
    }
  }

  _GatewayProbeKey _probeKey(String baseUrl) => _GatewayProbeKey(
    baseUrl: baseUrl,
    timeout: probeTimeout,
    // 缓存按实际存储隔离，避免每次读取方法形成不同的闭包标识。
    probe: _probe ?? _defaultProbe,
    keyStore: keyStore,
    cacheTtl: probeCacheTtl,
    unreachableCacheTtl: unreachableProbeCacheTtl,
    clock: clock,
  );

  _GatewayProbeCacheEntry? _peekLanProbeCache(String baseUrl) {
    return _probeCache[_probeKey(baseUrl)];
  }

  Future<GatewayProbeResult> _probeLanAddress(String baseUrl) {
    final now = clock();
    final key = _probeKey(baseUrl);
    final cached = _probeCache[key];
    if (cached != null && cached.expiresAt.isAfter(now)) {
      return Future<GatewayProbeResult>.value(cached.result);
    }

    final inFlight = _inFlightProbes[key];
    if (inFlight != null) {
      return inFlight;
    }

    late final Future<GatewayProbeResult> nextProbe;
    nextProbe = probe(baseUrl, probeTimeout)
        .then((result) {
          final completedAt = clock();
          final ttl = result.reachable
              ? probeCacheTtl
              : (unreachableProbeCacheTtl > probeCacheTtl
                    ? unreachableProbeCacheTtl
                    : probeCacheTtl);
          _probeCache[key] = _GatewayProbeCacheEntry(
            result: result,
            expiresAt: completedAt.add(ttl),
          );
          _pruneProbeCache();
          return result;
        })
        .whenComplete(() {
          if (identical(_inFlightProbes[key], nextProbe)) {
            _inFlightProbes.remove(key);
          }
        });
    _inFlightProbes[key] = nextProbe;
    return nextProbe;
  }

  void _pruneProbeCache() {
    if (_probeCache.length <= _maxProbeCacheEntries) {
      return;
    }
    final entries = _probeCache.entries.toList()
      ..sort(
        (left, right) => left.value.expiresAt.compareTo(right.value.expiresAt),
      );
    for (final entry in entries.take(
      _probeCache.length - _maxProbeCacheEntries,
    )) {
      _probeCache.remove(entry.key);
    }
  }

  @override
  bool isP2pDirectConfig(AuthConfig original, AuthConfig selected) {
    if (original.connectionMode != GatewayConnectionMode.autoLan) {
      return false;
    }
    try {
      final selectedNormalized = GatewayEndpoint.normalizeBaseUrl(
        selected.baseUrl,
      );
      final originalNormalized = GatewayEndpoint.normalizeBaseUrl(
        original.baseUrl,
      );
      if (selectedNormalized == originalNormalized) return false;
      final lanBaseUrl = original.lanBaseUrl?.trim();
      if (lanBaseUrl != null &&
          lanBaseUrl.isNotEmpty &&
          GatewayEndpoint.normalizeBaseUrl(lanBaseUrl) == selectedNormalized) {
        return false;
      }
      return _p2pTunnel.isIssuedProxyBaseUrl(selectedNormalized);
    } catch (_) {
      return false;
    }
  }

  @override
  void reportSelectedTransportFailure(
    AuthConfig original,
    AuthConfig selected,
  ) {
    if (isP2pDirectConfig(original, selected)) {
      _p2pTunnel.reportProxyTransportFailure(original, selected.baseUrl);
    }
  }

  @override
  bool shouldRetryPrimary(AuthConfig original, AuthConfig selected) {
    if (original.connectionMode != GatewayConnectionMode.autoLan) {
      return false;
    }

    if (isP2pDirectConfig(original, selected)) {
      return true;
    }

    final lanBaseUrl = original.lanBaseUrl?.trim();
    if (lanBaseUrl == null || lanBaseUrl.isEmpty) {
      return false;
    }

    return GatewayEndpoint.normalizeBaseUrl(lanBaseUrl) == selected.baseUrl &&
        GatewayEndpoint.normalizeBaseUrl(original.baseUrl) != selected.baseUrl;
  }

  @override
  AuthConfig primaryConfig(AuthConfig config) {
    return config.copyWith(
      baseUrl: GatewayEndpoint.normalizeBaseUrl(config.baseUrl),
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
  }

  Future<GatewayConnectionSelfTest> selfTest(AuthConfig config) async {
    final primaryBaseUrl = GatewayEndpoint.normalizeBaseUrl(config.baseUrl);
    final lanBaseUrl = config.lanBaseUrl?.trim();
    final primaryResult = await probe(
      primaryBaseUrl,
      const Duration(seconds: 3),
    );
    GatewayProbeResult? lanResult;
    if (lanBaseUrl != null && lanBaseUrl.isNotEmpty) {
      lanResult = await probe(
        GatewayEndpoint.normalizeBaseUrl(lanBaseUrl),
        const Duration(seconds: 3),
      );
    }

    final recommendedBaseUrl = lanResult?.reachable == true
        ? lanResult!.baseUrl
        : primaryBaseUrl;

    return GatewayConnectionSelfTest(
      primary: primaryResult,
      lan: lanResult,
      recommendedBaseUrl: recommendedBaseUrl,
    );
  }
}

class _GatewayProbeKey {
  const _GatewayProbeKey({
    required this.baseUrl,
    required this.timeout,
    required this.probe,
    required this.keyStore,
    required this.cacheTtl,
    required this.unreachableCacheTtl,
    required this.clock,
  });

  final String baseUrl;
  final Duration timeout;
  final GatewayProbe probe;
  final RelayE2eeKeyStore? keyStore;
  final Duration cacheTtl;
  final Duration unreachableCacheTtl;
  final GatewayProbeClock clock;

  @override
  bool operator ==(Object other) {
    return other is _GatewayProbeKey &&
        other.baseUrl == baseUrl &&
        other.timeout == timeout &&
        identical(other.probe, probe) &&
        identical(other.keyStore, keyStore) &&
        other.cacheTtl == cacheTtl &&
        other.unreachableCacheTtl == unreachableCacheTtl &&
        identical(other.clock, clock);
  }

  @override
  int get hashCode => Object.hash(
    baseUrl,
    timeout,
    identityHashCode(probe),
    identityHashCode(keyStore),
    cacheTtl,
    unreachableCacheTtl,
    identityHashCode(clock),
  );
}

class _GatewayProbeCacheEntry {
  const _GatewayProbeCacheEntry({
    required this.result,
    required this.expiresAt,
  });

  final GatewayProbeResult result;
  final DateTime expiresAt;
}

DateTime _systemClock() => DateTime.now();

Future<GatewayProbeResult> _defaultProbe(
  String baseUrl,
  Duration timeout, [
  RelayE2eeKeyStore? keyStore,
]) async {
  final normalizedBaseUrl = GatewayEndpoint.normalizeBaseUrl(baseUrl);
  final stopwatch = Stopwatch()..start();
  try {
    final healthUri = GatewayEndpoint.healthUri(normalizedBaseUrl);
    final response = await http.get(healthUri).timeout(timeout);
    stopwatch.stop();
    final reachable = response.statusCode >= 200 && response.statusCode < 400;
    if (response.statusCode == 200) {
      try {
        final decoded = jsonDecode(response.body);
        if (decoded is Map<String, dynamic>) {
          await (keyStore ?? ServiceRegistry.relayE2eeKeyStore)
              .tryAutoPinFromHealthPayload(healthUri, decoded);
        }
      } catch (_) {}
    }
    return GatewayProbeResult(
      baseUrl: normalizedBaseUrl,
      reachable: reachable,
      latency: stopwatch.elapsed,
      message: reachable ? null : 'HTTP ${response.statusCode}',
    );
  } catch (error) {
    stopwatch.stop();
    return GatewayProbeResult(
      baseUrl: normalizedBaseUrl,
      reachable: false,
      latency: stopwatch.elapsed,
      message: error.toString().replaceFirst('Exception: ', ''),
    );
  }
}
