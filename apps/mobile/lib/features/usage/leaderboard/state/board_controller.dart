import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';

import '../../../../l10n/app_text.dart';
import '../../../../l10n/domains/leaderboard_translations.dart';
import '../data/leaderboard_repository.dart';

/// 排行榜/成就馆统一视图状态枚举。
enum LeaderboardLoadStatus {
  idle,
  loading,
  ready,
  empty,
  stale,
  error,
  unsupported,
}

/// 排行榜状态控制器：管理周期、分页、立即同步（60s 冷却）、休假冻结与定位我。
class LeaderboardBoardController extends ChangeNotifier {
  LeaderboardBoardController({
    required this.identityKey,
    required this.config,
    required this.repository,
    this.onLostCrowns,
    this.onNewlyUnlockedBadges,
    this.onUnauthorized,
  }) {
    _invalidationSub = repository.invalidations.listen(_handleInvalidation);
    final peeked = repository.peekBoard(
      idKey: identityKey,
      period: period,
      page: page,
    );
    if (peeked != null) {
      board = peeked;
      status = peeked.items.isEmpty
          ? LeaderboardLoadStatus.empty
          : LeaderboardLoadStatus.ready;
      _applyServerCooldown(peeked.syncCooldownRemainingSec);
    }
  }

  final String identityKey;
  final AuthConfig config;
  final LeaderboardRepository repository;
  final ValueChanged<List<LeaderboardLostCrownEventModel>>? onLostCrowns;
  final ValueChanged<List<LeaderboardBadgeSummaryModel>>? onNewlyUnlockedBadges;
  final VoidCallback? onUnauthorized;

  StreamSubscription<LeaderboardInvalidationEvent>? _invalidationSub;
  Timer? _cooldownTimer;

  LeaderboardPeriod period = LeaderboardPeriod.today;
  int page = 1;
  LeaderboardBoardModel? board;
  LeaderboardLoadStatus status = LeaderboardLoadStatus.idle;
  String? errorMessage;
  bool syncing = false;
  bool freezing = false;
  bool locatingMe = false;
  bool dirty = false;
  bool _active = false;
  bool _loadedOnce = false;

  /// 标记排行榜 Tab 当前是否处于前台可见态；切入时若已失效则自动强刷。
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

  /// 使用绝对截止时间计算冷却倒计时，应用恢复时重新计算，严禁每秒发请求。
  DateTime? _cooldownUntil;
  int _loadSeq = 0;
  bool _disposed = false;

  int get syncCooldownSeconds {
    final until = _cooldownUntil;
    if (until == null) return 0;
    final diffMs = until.difference(repository.now()).inMilliseconds;
    if (diffMs <= 0) return 0;
    return (diffMs / 1000).ceil();
  }

  bool get canSync =>
      !config.isDemo &&
      board?.telemetryEnabled == true &&
      board?.lockedByEnv != true &&
      !syncing &&
      syncCooldownSeconds == 0;

  bool get canLocateMe {
    final me = board?.me;
    if (me == null || !me.publicOptIn) return false;
    final rank = me.rank;
    return rank != null && rank >= 1 && rank <= 100;
  }

  Future<void> load({bool forceRefresh = false}) async {
    if (_disposed) return;
    _loadedOnce = true;
    dirty = false;
    final seq = ++_loadSeq;
    final currentPeriod = period;
    final currentPage = page;

    if (board == null) {
      status = LeaderboardLoadStatus.loading;
    }
    errorMessage = null;
    _notify();

    try {
      final fetched = await repository.fetchBoard(
        idKey: identityKey,
        config: config,
        period: currentPeriod,
        page: currentPage,
        forceRefresh: forceRefresh,
      );
      if (_disposed || seq != _loadSeq) return;
      board = fetched;
      errorMessage = null;
      status = fetched.items.isEmpty
          ? LeaderboardLoadStatus.empty
          : LeaderboardLoadStatus.ready;
      _applyServerCooldown(fetched.syncCooldownRemainingSec);
      _notify();

      if (fetched.me != null && fetched.lostCrowns.isNotEmpty) {
        final fresh = repository.filterNewLostCrowns(
          identityKey,
          fetched.lostCrowns,
        );
        if (fresh.isNotEmpty) {
          onLostCrowns?.call(fresh);
        }
      }
    } on GatewayApiException catch (error) {
      if (_disposed || seq != _loadSeq) return;
      if (error.statusCode == 401) {
        onUnauthorized?.call();
      }
      if (error.statusCode == 404) {
        board = null;
        status = LeaderboardLoadStatus.unsupported;
        errorMessage = error.message;
      } else if (board != null) {
        status = LeaderboardLoadStatus.stale;
        errorMessage = error.message;
      } else {
        status = LeaderboardLoadStatus.error;
        errorMessage = error.message;
      }
      _notify();
    } catch (_) {
      if (_disposed || seq != _loadSeq) return;
      errorMessage = AppText.current('暂时无法连接榜单服务，请稍后重试。');
      status = board != null
          ? LeaderboardLoadStatus.stale
          : LeaderboardLoadStatus.error;
      _notify();
    }
  }

  Future<void> selectPeriod(LeaderboardPeriod next) async {
    if (period == next && page == 1 && status != LeaderboardLoadStatus.idle) {
      return;
    }
    period = next;
    page = 1;
    final peeked = repository.peekBoard(
      idKey: identityKey,
      period: period,
      page: 1,
    );
    board = peeked;
    status = peeked != null
        ? (peeked.items.isEmpty
              ? LeaderboardLoadStatus.empty
              : LeaderboardLoadStatus.ready)
        : LeaderboardLoadStatus.loading;
    errorMessage = null;
    _notify();
    await load();
  }

  Future<void> goToPage(int nextPage) async {
    final maxPages = board?.totalPages ?? 5;
    final clamped = nextPage.clamp(1, maxPages);
    if (clamped == page && status == LeaderboardLoadStatus.ready) return;
    page = clamped;
    final peeked = repository.peekBoard(
      idKey: identityKey,
      period: period,
      page: page,
    );
    if (peeked != null) {
      board = peeked;
    }
    _notify();
    await load();
  }

  /// 手动立即同步：请求发出前后端会落冷却，429 按 retryAfterSec 对齐，未知失败亦重读确认。
  Future<({bool ok, String? errorMessage})> syncNow() async {
    if (_disposed || syncing) return (ok: false, errorMessage: null);
    if (config.isDemo) {
      return (
        ok: false,
        errorMessage: AppText.current('演示模式下暂不可用，连接网关后即可使用'),
      );
    }
    if (syncCooldownSeconds > 0) {
      return (
        ok: false,
        errorMessage: LeaderboardText.syncCooldownMessage(syncCooldownSeconds),
      );
    }
    syncing = true;
    _notify();
    try {
      final result = await repository.sync(idKey: identityKey, config: config);
      if (_disposed) return (ok: true, errorMessage: null);
      _startCooldownSeconds(60);
      await load(forceRefresh: true);
      if (_disposed) return (ok: true, errorMessage: null);

      final freshLost = repository.filterNewLostCrowns(
        identityKey,
        result.lostCrowns,
      );
      if (freshLost.isNotEmpty) onLostCrowns?.call(freshLost);

      final freshBadges = repository.filterNewUnlockedBadges(
        identityKey,
        result.newlyUnlockedBadges,
        result.syncedAt,
      );
      if (freshBadges.isNotEmpty) onNewlyUnlockedBadges?.call(freshBadges);
      return (ok: true, errorMessage: null);
    } on GatewayApiException catch (error) {
      if (_disposed) return (ok: false, errorMessage: error.message);
      if (error.statusCode == 401) {
        onUnauthorized?.call();
      } else if (error.statusCode == 429) {
        _startCooldownSeconds(error.retryAfterSec ?? 60);
      } else {
        // 同步接口在转发上游前已写入冷却，失败时重读确认，避免误以为可连点。
        await load(forceRefresh: true);
        if (syncCooldownSeconds == 0) {
          _startCooldownSeconds(60);
        }
      }
      return (ok: false, errorMessage: error.message);
    } catch (_) {
      if (_disposed) return (ok: false, errorMessage: null);
      await load(forceRefresh: true);
      if (syncCooldownSeconds == 0) {
        _startCooldownSeconds(60);
      }
      return (ok: false, errorMessage: AppText.current('同步失败，请稍后重试。'));
    } finally {
      if (!_disposed) {
        syncing = false;
        _notify();
      }
    }
  }

  /// 休假冻结（确认弹窗后调用；409 立即刷新；超时先回读确认再允许下一次操作）。
  Future<({bool ok, String? errorMessage})> freezeRank() async {
    if (_disposed || freezing) return (ok: false, errorMessage: null);
    if (config.isDemo) {
      return (
        ok: false,
        errorMessage: AppText.current('演示模式下暂不可用，连接网关后即可使用'),
      );
    }
    final me = board?.me;
    if (me == null ||
        !me.publicOptIn ||
        me.rankStatus.freeze.active ||
        me.rankStatus.freeze.quotaRemaining <= 0) {
      return (ok: false, errorMessage: AppText.current('当前暂不满足休假冻结条件'));
    }
    freezing = true;
    _notify();
    try {
      final result = await repository.freezeRank(
        idKey: identityKey,
        config: config,
      );
      if (_disposed) return (ok: true, errorMessage: null);
      if (board != null && board!.me != null) {
        board = board!.copyWith(
          me: board!.me!.copyWith(rankStatus: result.rank),
        );
      }
      _notify();
      return (ok: true, errorMessage: null);
    } on GatewayApiException catch (error) {
      if (_disposed) return (ok: false, errorMessage: error.message);
      if (error.statusCode == 401) {
        onUnauthorized?.call();
      } else if (error.statusCode == 409) {
        await load(forceRefresh: true);
      }
      return (ok: false, errorMessage: error.message);
    } catch (_) {
      if (_disposed) return (ok: false, errorMessage: null);
      await load(forceRefresh: true);
      return (ok: false, errorMessage: AppText.current('开启休假冻结失败，已刷新最新状态。'));
    } finally {
      if (!_disposed) {
        freezing = false;
        _notify();
      }
    }
  }

  /// 定位本人所在页与行索引（仅 rank∈[1,100]，排名漂移最多补查一次）。
  Future<int?> locateMe() async {
    if (_disposed || locatingMe || !canLocateMe) return null;
    locatingMe = true;
    _notify();
    try {
      for (var attempt = 0; attempt < 2; attempt += 1) {
        final rank = board?.me?.rank;
        if (rank == null || rank < 1 || rank > 100) return null;
        final targetPage = ((rank - 1) ~/ 20) + 1;
        if (page != targetPage || board == null) {
          page = targetPage;
          await load(forceRefresh: attempt > 0);
        } else if (attempt > 0) {
          await load(forceRefresh: true);
        }
        if (_disposed) return null;
        final idx = board?.items.indexWhere((row) => row.isMe) ?? -1;
        if (idx >= 0) return idx;
      }
      return null;
    } finally {
      if (!_disposed) {
        locatingMe = false;
        _notify();
      }
    }
  }

  /// 应用从后台切回前台时重算冷却剩余秒数。
  void onAppResumed() {
    if (_disposed) return;
    if (syncCooldownSeconds == 0) {
      _cooldownUntil = null;
      _cooldownTimer?.cancel();
      _cooldownTimer = null;
    }
    _notify();
  }

  void _applyServerCooldown(int seconds) {
    if (seconds > 0) {
      _startCooldownSeconds(seconds);
    }
  }

  void _startCooldownSeconds(int seconds) {
    final safe = seconds.clamp(1, 3600);
    _cooldownUntil = repository.now().add(Duration(seconds: safe));
    _cooldownTimer?.cancel();
    _cooldownTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (_disposed || syncCooldownSeconds <= 0) {
        timer.cancel();
        _cooldownTimer = null;
        _cooldownUntil = null;
      }
      _notify();
    });
  }

  void _handleInvalidation(LeaderboardInvalidationEvent event) {
    if (_disposed || event.identityKey != identityKey) return;
    switch (event.kind) {
      case LeaderboardInvalidationKind.telemetryDisabled:
        _loadSeq += 1;
        _cooldownTimer?.cancel();
        _cooldownTimer = null;
        _cooldownUntil = null;
        if (board != null) {
          board = board!.copyWith(
            clearMe: true,
            telemetryEnabled: false,
            lostCrowns: const <LeaderboardLostCrownEventModel>[],
          );
        }
        _notify();
      case LeaderboardInvalidationKind.rankFrozen:
        if (event.rankStatus != null && board != null && board!.me != null) {
          board = board!.copyWith(
            me: board!.me!.copyWith(rankStatus: event.rankStatus),
          );
          _notify();
        }
      case LeaderboardInvalidationKind.identityCleared:
        _loadSeq += 1;
        board = null;
        status = LeaderboardLoadStatus.idle;
        errorMessage = null;
        _cooldownTimer?.cancel();
        _cooldownTimer = null;
        _cooldownUntil = null;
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
    _cooldownTimer?.cancel();
    unawaited(_invalidationSub?.cancel());
    super.dispose();
  }
}
