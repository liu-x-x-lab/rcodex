import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';
import 'package:rcodex_protocol/models/leaderboard_settings.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';

import '../../../../l10n/app_text.dart';
import '../data/leaderboard_repository.dart';
import 'board_controller.dart';

enum LeaderboardBadgeFilter { all, unlocked, locked }

/// 成就馆控制器：按需拉取 v3 成就、筛选与最多 3 枚榜单佩戴（单飞乐观更新 + 版本回滚）。
class LeaderboardBadgesController extends ChangeNotifier {
  LeaderboardBadgesController({
    required this.identityKey,
    required this.config,
    required this.repository,
    this.onUnauthorized,
  }) {
    _invalidationSub = repository.invalidations.listen(_handleInvalidation);
    final peeked = repository.peekBadges(identityKey);
    if (peeked != null) {
      showcase = peeked;
      status = LeaderboardLoadStatus.ready;
    }
  }

  static const int maxEquippedBadges = 3;

  final String identityKey;
  final AuthConfig config;
  final LeaderboardRepository repository;
  final VoidCallback? onUnauthorized;

  StreamSubscription<LeaderboardInvalidationEvent>? _invalidationSub;

  LeaderboardBadgeShowcaseModel? showcase;
  LeaderboardLoadStatus status = LeaderboardLoadStatus.idle;
  LeaderboardBadgeFilter filter = LeaderboardBadgeFilter.all;
  String? errorMessage;
  bool telemetryDisabled = false;
  bool updatingPins = false;
  bool dirty = false;
  bool _active = false;
  bool _loadedOnce = false;

  /// 标记成就馆 Tab 当前是否处于前台可见态；切入时若已失效则自动强刷。
  void setActive(bool active) {
    if (_disposed) return;
    _active = active;
    if (active && (!_loadedOnce || dirty)) {
      _loadedOnce = true;
      final force = dirty;
      dirty = false;
      unawaited(load(forceRefresh: force));
    }
  }

  int _loadSeq = 0;
  int _pinVersion = 0;
  bool _disposed = false;

  List<LeaderboardMasteryBadgeModel> get filteredMasteryBadges {
    final list = showcase?.masteryBadges ?? const <LeaderboardMasteryBadgeModel>[];
    return switch (filter) {
      LeaderboardBadgeFilter.all => list,
      LeaderboardBadgeFilter.unlocked =>
        list.where((b) => b.unlocked).toList(growable: false),
      LeaderboardBadgeFilter.locked =>
        list.where((b) => !b.unlocked).toList(growable: false),
    };
  }

  List<LeaderboardChallengeBadgeModel> get filteredChallengeBadges {
    final list =
        showcase?.challengeBadges ?? const <LeaderboardChallengeBadgeModel>[];
    return switch (filter) {
      LeaderboardBadgeFilter.all => list,
      LeaderboardBadgeFilter.unlocked =>
        list.where((b) => b.unlocked).toList(growable: false),
      LeaderboardBadgeFilter.locked =>
        list.where((b) => !b.unlocked).toList(growable: false),
    };
  }

  void setFilter(LeaderboardBadgeFilter next) {
    if (filter == next) return;
    filter = next;
    _notify();
  }

  Future<void> load({bool forceRefresh = false}) async {
    if (_disposed) return;
    _loadedOnce = true;
    dirty = false;
    final seq = ++_loadSeq;
    if (showcase == null) {
      status = LeaderboardLoadStatus.loading;
    }
    telemetryDisabled = false;
    errorMessage = null;
    _notify();

    try {
      final fetched = await repository.fetchBadges(
        idKey: identityKey,
        config: config,
        forceRefresh: forceRefresh,
      );
      if (_disposed || seq != _loadSeq) return;
      showcase = fetched;
      telemetryDisabled = false;
      status = LeaderboardLoadStatus.ready;
      errorMessage = null;
      _notify();
    } on GatewayApiException catch (error) {
      if (_disposed || seq != _loadSeq) return;
      if (error.statusCode == 401) {
        onUnauthorized?.call();
      }
      if (error.statusCode == 409 && error.code == 'telemetry_disabled') {
        showcase = null;
        telemetryDisabled = true;
        status = LeaderboardLoadStatus.empty;
        errorMessage = null;
      } else if (error.statusCode == 404) {
        showcase = null;
        status = LeaderboardLoadStatus.unsupported;
        errorMessage = error.message;
      } else {
        status = showcase != null
            ? LeaderboardLoadStatus.stale
            : LeaderboardLoadStatus.error;
        errorMessage = error.message;
      }
      _notify();
    } catch (_) {
      if (_disposed || seq != _loadSeq) return;
      errorMessage = AppText.current('暂时无法加载成就数据，请稍后重试。');
      status = showcase != null
          ? LeaderboardLoadStatus.stale
          : LeaderboardLoadStatus.error;
      _notify();
    }
  }

  /// 切换某枚已解锁徽章的榜单佩戴状态（最多 3 枚；第 4 枚本地拦截不发请求；失败按版本回滚）。
  Future<({bool ok, String? errorMessage, bool limitReached})> togglePin(
    String badgeId,
  ) async {
    if (_disposed || updatingPins) {
      return (ok: false, errorMessage: null, limitReached: false);
    }
    if (config.isDemo) {
      return (
        ok: false,
        errorMessage: AppText.current('演示模式下暂不可用，连接网关后即可使用'),
        limitReached: false,
      );
    }
    final current = showcase;
    if (current == null) {
      return (ok: false, errorMessage: null, limitReached: false);
    }
    final unlockedIds = <String>{
      for (final m in current.masteryBadges)
        if (m.unlocked) m.id,
      for (final c in current.challengeBadges)
        if (c.unlocked) c.id,
    };
    if (!unlockedIds.contains(badgeId)) {
      return (
        ok: false,
        errorMessage: AppText.current('仅已解锁的徽章可展示在榜单上'),
        limitReached: false,
      );
    }

    final previousIds = List<String>.from(current.equippedIds);
    final nextIds = <String>[];
    if (previousIds.contains(badgeId)) {
      for (final id in previousIds) {
        if (id != badgeId && !nextIds.contains(id)) nextIds.add(id);
      }
    } else {
      for (final id in previousIds) {
        if (!nextIds.contains(id)) nextIds.add(id);
      }
      if (nextIds.length >= maxEquippedBadges) {
        return (
          ok: false,
          errorMessage: AppText.current('最多展示 3 枚，请先取消一枚'),
          limitReached: true,
        );
      }
      nextIds.add(badgeId);
    }

    final version = ++_pinVersion;
    updatingPins = true;
    showcase = current.copyWith(equippedIds: nextIds);
    _notify();

    try {
      final result = await repository.patchProfile(
        idKey: identityKey,
        config: config,
        input: LeaderboardProfilePatchInput(equippedBadgeIds: nextIds),
      );
      if (_disposed) return (ok: true, errorMessage: null, limitReached: false);
      if (result.equippedBadgeIds != null) {
        if (version == _pinVersion && showcase != null) {
          showcase = showcase!.copyWith(equippedIds: result.equippedBadgeIds);
        }
      } else {
        await load(forceRefresh: true);
      }
      return (ok: true, errorMessage: null, limitReached: false);
    } on GatewayApiException catch (error) {
      if (!_disposed && version == _pinVersion) {
        showcase = current.copyWith(equippedIds: previousIds);
      }
      if (error.statusCode == 401) onUnauthorized?.call();
      return (ok: false, errorMessage: error.message, limitReached: false);
    } catch (_) {
      if (!_disposed && version == _pinVersion) {
        showcase = current.copyWith(equippedIds: previousIds);
      }
      return (
        ok: false,
        errorMessage: AppText.current('保存佩戴失败，请稍后重试。'),
        limitReached: false,
      );
    } finally {
      if (!_disposed) {
        updatingPins = false;
        _notify();
      }
    }
  }

  void _handleInvalidation(LeaderboardInvalidationEvent event) {
    if (_disposed || event.identityKey != identityKey) return;
    switch (event.kind) {
      case LeaderboardInvalidationKind.telemetryDisabled:
        _loadSeq += 1;
        _pinVersion += 1;
        showcase = null;
        telemetryDisabled = true;
        status = LeaderboardLoadStatus.empty;
        errorMessage = null;
        _notify();
      case LeaderboardInvalidationKind.rankFrozen:
        if (event.rankStatus != null && showcase != null) {
          showcase = showcase!.copyWith(rankStatus: event.rankStatus);
          _notify();
        }
      case LeaderboardInvalidationKind.identityCleared:
        _loadSeq += 1;
        _pinVersion += 1;
        showcase = null;
        telemetryDisabled = false;
        status = LeaderboardLoadStatus.idle;
        errorMessage = null;
        _notify();
      case LeaderboardInvalidationKind.profileChanged:
      case LeaderboardInvalidationKind.telemetryEnabled:
      case LeaderboardInvalidationKind.synced:
        dirty = true;
        if (_active) {
          dirty = false;
          unawaited(load(forceRefresh: true));
        } else {
          _notify();
        }
    }
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    unawaited(_invalidationSub?.cancel());
    super.dispose();
  }
}
