import 'dart:async';
import 'dart:collection';
import 'dart:convert';

import 'package:crypto/crypto.dart' show sha256;
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';
import 'package:rcodex_protocol/models/leaderboard_settings.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../../l10n/app_text.dart';
import 'leaderboard_demo.dart';

/// 演示模式下发起写入操作时抛出的局部提示异常。
class LeaderboardDemoReadOnlyException implements Exception {
  const LeaderboardDemoReadOnlyException();

  @override
  String toString() => AppText.current('演示模式下暂不可用，连接网关后即可使用');
}

/// 当写操作被更高优先级的撤榜/关闭统计意图抢占取消时抛出。
class LeaderboardWriteSupersededException implements Exception {
  const LeaderboardWriteSupersededException();
}

enum LeaderboardInvalidationKind {
  profileChanged,
  telemetryDisabled,
  telemetryEnabled,
  rankFrozen,
  synced,
  identityCleared,
}

class LeaderboardInvalidationEvent {
  const LeaderboardInvalidationEvent({
    required this.identityKey,
    required this.kind,
    this.rankStatus,
  });

  final String identityKey;
  final LeaderboardInvalidationKind kind;
  final LeaderboardRankStatusModel? rankStatus;
}

class _CacheEntry<T> {
  const _CacheEntry({required this.value, required this.storedAt});

  final T value;
  final DateTime storedAt;
}

/// 排行榜领域数据仓库：
/// - 按 namespaceId + 规范化网关地址 + 远程节点 + 用户名 + 会话代际隔离缓存（严禁在键中存明文 token）；
/// - 仅内存缓存（Board 30s / Report 30s / Showcase 60s / 旧版 404 负缓存 5m），遵守 no-store；
/// - 同键单飞合并、按身份串行写队列、撤榜优先取消未发公开写、事件去重与跨页失效广播；
/// - 演示模式（config.isDemo）在仓库层截断全部网络与写操作。
class LeaderboardRepository {
  LeaderboardRepository({
    GatewayApi? gatewayApi,
    DateTime Function()? clock,
    Future<SharedPreferences> Function()? preferencesProvider,
    this.boardTtl = const Duration(seconds: 30),
    this.reportTtl = const Duration(seconds: 30),
    this.badgesTtl = const Duration(seconds: 60),
    this.unsupportedTtl = const Duration(minutes: 5),
  }) : _gatewayApi = gatewayApi ?? const GatewayApi(),
       _clock = clock ?? DateTime.now,
       _preferencesProvider =
           preferencesProvider ?? SharedPreferences.getInstance;

  static const int maxBoardCacheEntriesPerIdentity = 15;
  static const int maxDedupEventsPerIdentity = 64;
  static const String _bannerDismissedPrefix =
      'rcodex_leaderboard_banner_dismissed_';

  final GatewayApi _gatewayApi;
  final DateTime Function() _clock;
  final Future<SharedPreferences> Function() _preferencesProvider;
  final Duration boardTtl;
  final Duration reportTtl;
  final Duration badgesTtl;
  final Duration unsupportedTtl;

  final Map<String, _CacheEntry<LeaderboardBoardModel>> _boardCache =
      <String, _CacheEntry<LeaderboardBoardModel>>{};
  final Map<String, _CacheEntry<UsageReportSettingsModel>> _reportCache =
      <String, _CacheEntry<UsageReportSettingsModel>>{};
  final Map<String, _CacheEntry<LeaderboardBadgeShowcaseModel>> _badgesCache =
      <String, _CacheEntry<LeaderboardBadgeShowcaseModel>>{};

  /// 独立记录 B 与 R 的旧版 404 负缓存截止时间。
  final Map<String, DateTime> _boardUnsupportedUntil = <String, DateTime>{};
  final Map<String, DateTime> _reportUnsupportedUntil = <String, DateTime>{};

  final Map<String, Future<Object?>> _inFlight = <String, Future<Object?>>{};
  final Map<String, Future<void>> _writeChains = <String, Future<void>>{};
  final Map<String, int> _writeGeneration = <String, int>{};
  final Map<String, LinkedHashSet<String>> _seenEventKeys =
      <String, LinkedHashSet<String>>{};

  final StreamController<LeaderboardInvalidationEvent> _invalidationController =
      StreamController<LeaderboardInvalidationEvent>.broadcast();

  Stream<LeaderboardInvalidationEvent> get invalidations =>
      _invalidationController.stream;

  DateTime now() => _clock();

  /// 构建不含明文 token 的稳定身份键（含会话代际指纹）。
  static String identityKey({
    required String namespaceId,
    required AuthConfig config,
    int sessionGeneration = 0,
  }) {
    final tokenTag = config.token.isEmpty
        ? 'anon'
        : sha256.convert(utf8.encode(config.token)).toString().substring(0, 12);
    final raw =
        '${namespaceId.trim()}|${config.baseUrl.trim()}|${config.activeRemoteNodeId?.trim() ?? ''}|${config.username.trim()}|$tokenTag|$sessionGeneration';
    return sha256.convert(utf8.encode(raw)).toString().substring(0, 24);
  }

  /// 仅按账号与节点持久化个人页引导横幅关闭状态（不含 token）。
  static String _bannerDismissedPrefKey(String namespaceId, AuthConfig config) {
    final raw =
        '${namespaceId.trim()}|${config.baseUrl.trim()}|${config.activeRemoteNodeId?.trim() ?? ''}|${config.username.trim()}';
    final digest = sha256.convert(utf8.encode(raw)).toString().substring(0, 24);
    return '$_bannerDismissedPrefix$digest';
  }

  int currentWriteGeneration(String idKey) => _writeGeneration[idKey] ?? 0;

  int bumpWriteGeneration(String idKey) {
    final next = (_writeGeneration[idKey] ?? 0) + 1;
    _writeGeneration[idKey] = next;
    return next;
  }

  Future<bool> isOptInBannerDismissed({
    required String namespaceId,
    required AuthConfig config,
  }) async {
    if (config.isDemo) return true;
    try {
      final prefs = await _preferencesProvider();
      return prefs.getBool(_bannerDismissedPrefKey(namespaceId, config)) ==
          true;
    } catch (_) {
      return false;
    }
  }

  Future<void> dismissOptInBanner({
    required String namespaceId,
    required AuthConfig config,
  }) async {
    if (config.isDemo) return;
    try {
      final prefs = await _preferencesProvider();
      await prefs.setBool(_bannerDismissedPrefKey(namespaceId, config), true);
    } catch (_) {}
  }

  String _boardKey(String idKey, LeaderboardPeriod period, int page) =>
      '$idKey|${period.apiValue}|$page|20';

  LeaderboardBoardModel? peekBoard({
    required String idKey,
    required LeaderboardPeriod period,
    int page = 1,
  }) => _boardCache[_boardKey(idKey, period, page)]?.value;

  UsageReportSettingsModel? peekUsageReport(String idKey) =>
      _reportCache[idKey]?.value;

  LeaderboardBadgeShowcaseModel? peekBadges(String idKey) =>
      _badgesCache[idKey]?.value;

  bool isBoardMarkedUnsupported(String idKey) {
    final until = _boardUnsupportedUntil[idKey];
    return until != null && _clock().isBefore(until);
  }

  bool isReportMarkedUnsupported(String idKey) {
    final until = _reportUnsupportedUntil[idKey];
    return until != null && _clock().isBefore(until);
  }

  Future<LeaderboardBoardModel> fetchBoard({
    required String idKey,
    required AuthConfig config,
    LeaderboardPeriod period = LeaderboardPeriod.today,
    int page = 1,
    bool forceRefresh = false,
  }) async {
    if (config.isDemo) {
      return LeaderboardDemoFixtures.board(period: period, page: page);
    }
    final key = _boardKey(idKey, period, page);
    if (!forceRefresh) {
      if (isBoardMarkedUnsupported(idKey)) {
        throw GatewayApiException(
          statusCode: 404,
          code: 'leaderboard_unsupported',
          message: AppText.current('当前服务端暂未启用排行榜功能。'),
        );
      }
      final cached = _boardCache[key];
      if (cached != null && _clock().difference(cached.storedAt) < boardTtl) {
        return cached.value;
      }
    } else {
      _boardUnsupportedUntil.remove(idKey);
    }

    final flightKey = 'board|$key';
    final existing = _inFlight[flightKey];
    if (existing != null) {
      return await existing as LeaderboardBoardModel;
    }

    final future = _gatewayApi
        .fetchLeaderboardBoard(config, period: period, page: page, pageSize: 20)
        .then((board) {
          _boardUnsupportedUntil.remove(idKey);
          _putBoardCache(idKey, key, board);
          return board;
        })
        .catchError((Object error, StackTrace stack) {
          if (error is GatewayApiException && error.statusCode == 404) {
            _boardUnsupportedUntil[idKey] = _clock().add(unsupportedTtl);
          }
          Error.throwWithStackTrace(error, stack);
        });
    _inFlight[flightKey] = future;
    try {
      return await future;
    } finally {
      if (identical(_inFlight[flightKey], future)) {
        _inFlight.remove(flightKey);
      }
    }
  }

  Future<LeaderboardBadgeShowcaseModel> fetchBadges({
    required String idKey,
    required AuthConfig config,
    bool forceRefresh = false,
  }) async {
    if (config.isDemo) {
      return LeaderboardDemoFixtures.showcase();
    }
    if (!forceRefresh) {
      final cached = _badgesCache[idKey];
      if (cached != null && _clock().difference(cached.storedAt) < badgesTtl) {
        return cached.value;
      }
    }
    final flightKey = 'badges|$idKey';
    final existing = _inFlight[flightKey];
    if (existing != null) {
      return await existing as LeaderboardBadgeShowcaseModel;
    }
    final future = _gatewayApi.fetchLeaderboardBadges(config).then((showcase) {
      _badgesCache[idKey] = _CacheEntry(value: showcase, storedAt: _clock());
      return showcase;
    });
    _inFlight[flightKey] = future;
    try {
      return await future;
    } finally {
      if (identical(_inFlight[flightKey], future)) {
        _inFlight.remove(flightKey);
      }
    }
  }

  Future<UsageReportSettingsModel> fetchUsageReport({
    required String idKey,
    required AuthConfig config,
    bool forceRefresh = false,
  }) async {
    if (config.isDemo) {
      return LeaderboardDemoFixtures.usageReportSettings();
    }
    if (!forceRefresh) {
      if (isReportMarkedUnsupported(idKey)) {
        throw GatewayApiException(
          statusCode: 404,
          code: 'usage_report_unsupported',
          message: AppText.current('当前服务端暂未启用匿名统计设置。'),
        );
      }
      final cached = _reportCache[idKey];
      if (cached != null && _clock().difference(cached.storedAt) < reportTtl) {
        return cached.value;
      }
    } else {
      _reportUnsupportedUntil.remove(idKey);
    }

    final flightKey = 'report|$idKey';
    final existing = _inFlight[flightKey];
    if (existing != null) {
      return await existing as UsageReportSettingsModel;
    }
    final future = _gatewayApi
        .fetchUsageReportSettings(config)
        .then((settings) {
          _reportUnsupportedUntil.remove(idKey);
          _reportCache[idKey] = _CacheEntry(value: settings, storedAt: _clock());
          return settings;
        })
        .catchError((Object error, StackTrace stack) {
          if (error is GatewayApiException && error.statusCode == 404) {
            _reportUnsupportedUntil[idKey] = _clock().add(unsupportedTtl);
          }
          Error.throwWithStackTrace(error, stack);
        });
    _inFlight[flightKey] = future;
    try {
      return await future;
    } finally {
      if (identical(_inFlight[flightKey], future)) {
        _inFlight.remove(flightKey);
      }
    }
  }

  /// 按同一身份串行执行写队列；支持预期代际检查以实现撤榜抢占取消未发公开写。
  Future<T> _enqueueWrite<T>(
    String idKey,
    Future<T> Function() action, {
    int? expectedGeneration,
  }) {
    final prev = _writeChains[idKey] ?? Future<void>.value();
    final completer = Completer<T>();
    final next = prev.then((_) async {
      if (expectedGeneration != null &&
          currentWriteGeneration(idKey) != expectedGeneration) {
        completer.completeError(const LeaderboardWriteSupersededException());
        return;
      }
      try {
        final result = await action();
        completer.complete(result);
      } catch (error, stack) {
        completer.completeError(error, stack);
      }
    });
    _writeChains[idKey] = next.catchError((_) {});
    return completer.future;
  }

  Future<LeaderboardProfileUpdateResultModel> patchProfile({
    required String idKey,
    required AuthConfig config,
    required LeaderboardProfilePatchInput input,
    bool preemptPrevious = false,
  }) async {
    if (config.isDemo) throw const LeaderboardDemoReadOnlyException();
    final expectedGen = preemptPrevious
        ? bumpWriteGeneration(idKey)
        : currentWriteGeneration(idKey);

    return _enqueueWrite(
      idKey,
      () async {
        final result = await _gatewayApi.patchLeaderboardProfile(config, input);
        invalidateIdentity(idKey);
        _invalidationController.add(
          LeaderboardInvalidationEvent(
            identityKey: idKey,
            kind: LeaderboardInvalidationKind.profileChanged,
          ),
        );
        return result;
      },
      expectedGeneration: preemptPrevious ? null : expectedGen,
    );
  }

  Future<UsageReportSettingsModel> updateUsageReport({
    required String idKey,
    required AuthConfig config,
    required UsageReportPatchInput patch,
  }) async {
    if (config.isDemo) throw const LeaderboardDemoReadOnlyException();
    final disabling = patch.enabled == false;
    if (disabling) {
      // 关闭统计抢占未发送的公开写入，并立即清除本地敏感成就/本人缓存。
      bumpWriteGeneration(idKey);
      clearSensitiveIdentityData(idKey);
    }
    return _enqueueWrite(idKey, () async {
      final result = await _gatewayApi.updateUsageReportSettings(config, patch);
      _reportCache[idKey] = _CacheEntry(value: result, storedAt: _clock());
      _clearBoardAndBadgesForIdentity(idKey);
      _invalidationController.add(
        LeaderboardInvalidationEvent(
          identityKey: idKey,
          kind: result.enabled
              ? LeaderboardInvalidationKind.telemetryEnabled
              : LeaderboardInvalidationKind.telemetryDisabled,
        ),
      );
      return result;
    });
  }

  Future<LeaderboardSyncResultModel> sync({
    required String idKey,
    required AuthConfig config,
  }) async {
    if (config.isDemo) throw const LeaderboardDemoReadOnlyException();
    return _enqueueWrite(idKey, () async {
      final result = await _gatewayApi.syncLeaderboard(config);
      _clearBoardAndBadgesForIdentity(idKey);
      _invalidationController.add(
        LeaderboardInvalidationEvent(
          identityKey: idKey,
          kind: LeaderboardInvalidationKind.synced,
        ),
      );
      return result;
    });
  }

  Future<LeaderboardFreezeResultModel> freezeRank({
    required String idKey,
    required AuthConfig config,
  }) async {
    if (config.isDemo) throw const LeaderboardDemoReadOnlyException();
    return _enqueueWrite(idKey, () async {
      final result = await _gatewayApi.freezeLeaderboardRank(config);
      _clearBoardAndBadgesForIdentity(idKey);
      _invalidationController.add(
        LeaderboardInvalidationEvent(
          identityKey: idKey,
          kind: LeaderboardInvalidationKind.rankFrozen,
          rankStatus: result.rank,
        ),
      );
      return result;
    });
  }

  /// 过滤已展示过的王冠易主事件（crownId + lostAt），每身份最多保留 64 条去重键。
  List<LeaderboardLostCrownEventModel> filterNewLostCrowns(
    String idKey,
    List<LeaderboardLostCrownEventModel> events,
  ) {
    final fresh = <LeaderboardLostCrownEventModel>[];
    for (final item in events) {
      if (_recordDedupEventKey(idKey, 'lost|${item.dedupKey}')) {
        fresh.add(item);
      }
    }
    return fresh;
  }

  /// 过滤已展示过的新解锁/晋升徽章事件（id + stage + syncedAt）。
  List<LeaderboardBadgeSummaryModel> filterNewUnlockedBadges(
    String idKey,
    List<LeaderboardBadgeSummaryModel> badges,
    String? syncedAt,
  ) {
    final stamp = syncedAt ?? '';
    final fresh = <LeaderboardBadgeSummaryModel>[];
    for (final badge in badges) {
      final key = 'badge|${badge.id}|${badge.stage ?? 0}|$stamp';
      if (_recordDedupEventKey(idKey, key)) {
        fresh.add(badge);
      }
    }
    return fresh;
  }

  bool _recordDedupEventKey(String idKey, String eventKey) {
    final set = _seenEventKeys.putIfAbsent(
      idKey,
      () => LinkedHashSet<String>(),
    );
    if (set.contains(eventKey)) return false;
    set.add(eventKey);
    while (set.length > maxDedupEventsPerIdentity) {
      set.remove(set.first);
    }
    return true;
  }

  void invalidateIdentity(String idKey) {
    _reportCache.remove(idKey);
    _clearBoardAndBadgesForIdentity(idKey);
  }

  /// 账号头像缩略图后台同步成功后失效当前身份榜单缓存并通知订阅者静默刷新。
  void notifyAvatarSynced(String idKey) {
    _clearBoardAndBadgesForIdentity(idKey);
    if (!_invalidationController.isClosed) {
      _invalidationController.add(
        LeaderboardInvalidationEvent(
          identityKey: idKey,
          kind: LeaderboardInvalidationKind.profileChanged,
        ),
      );
    }
  }

  /// 关闭统计时立即清理本人、成就、事件记录与相关缓存。
  void clearSensitiveIdentityData(String idKey) {
    _badgesCache.remove(idKey);
    _seenEventKeys.remove(idKey);
    final boardKeys = _boardCache.keys
        .where((k) => k.startsWith('$idKey|'))
        .toList(growable: false);
    for (final k in boardKeys) {
      final entry = _boardCache[k];
      if (entry != null) {
        _boardCache[k] = _CacheEntry(
          value: entry.value.copyWith(
            clearMe: true,
            telemetryEnabled: false,
            lostCrowns: const <LeaderboardLostCrownEventModel>[],
          ),
          storedAt: entry.storedAt,
        );
      }
    }
  }

  /// 切换身份或登出时清空全部内存缓存并通知订阅者。
  void clearIdentity(String idKey) {
    bumpWriteGeneration(idKey);
    _reportCache.remove(idKey);
    _boardUnsupportedUntil.remove(idKey);
    _reportUnsupportedUntil.remove(idKey);
    _seenEventKeys.remove(idKey);
    _clearBoardAndBadgesForIdentity(idKey);
    _invalidationController.add(
      LeaderboardInvalidationEvent(
        identityKey: idKey,
        kind: LeaderboardInvalidationKind.identityCleared,
      ),
    );
  }

  void _clearBoardAndBadgesForIdentity(String idKey) {
    _badgesCache.remove(idKey);
    _boardCache.removeWhere((k, _) => k.startsWith('$idKey|'));
  }

  void _putBoardCache(String idKey, String key, LeaderboardBoardModel board) {
    _boardCache.remove(key);
    _boardCache[key] = _CacheEntry(value: board, storedAt: _clock());
    final keysForIdentity = _boardCache.keys
        .where((k) => k.startsWith('$idKey|'))
        .toList(growable: false);
    if (keysForIdentity.length > maxBoardCacheEntriesPerIdentity) {
      final overflow = keysForIdentity.length - maxBoardCacheEntriesPerIdentity;
      for (var i = 0; i < overflow; i += 1) {
        _boardCache.remove(keysForIdentity[i]);
      }
    }
  }

  void dispose() {
    unawaited(_invalidationController.close());
  }
}
