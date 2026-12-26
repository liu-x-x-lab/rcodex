import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';
import 'package:rcodex_protocol/models/leaderboard_settings.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';

import '../../../../l10n/app_text.dart';
import '../data/leaderboard_repository.dart';

/// 匿名统计与公开排行榜设置控制器（用量页与设置页共享同身份数据与写队列）。
class LeaderboardPublicProfileController extends ChangeNotifier {
  LeaderboardPublicProfileController({
    required this.namespaceId,
    required this.identityKey,
    required this.config,
    required this.repository,
    this.onAccountProfileMayHaveChanged,
    this.onJoinedPublicLeaderboard,
    this.onUnauthorized,
  }) {
    _invalidationSub = repository.invalidations.listen(_handleInvalidation);
    reportSettings = repository.peekUsageReport(identityKey);
  }

  final String namespaceId;
  final String identityKey;
  final AuthConfig config;
  final LeaderboardRepository repository;
  final Future<void> Function()? onAccountProfileMayHaveChanged;
  final Future<void> Function()? onJoinedPublicLeaderboard;
  final VoidCallback? onUnauthorized;

  StreamSubscription<LeaderboardInvalidationEvent>? _invalidationSub;

  UsageReportSettingsModel? reportSettings;
  LeaderboardBoardModel? latestBoardProbe;
  bool loading = false;
  bool saving = false;
  bool unsupported = false;
  bool bannerDismissed = false;
  bool bannerProbed = false;
  String? errorMessage;
  String? partialNotice;

  bool _disposed = false;

  bool get telemetryEnabled => reportSettings?.enabled == true;
  bool get lockedByEnv => reportSettings?.lockedByEnv == true;
  bool get publicOptIn => latestBoardProbe?.me?.publicOptIn == true;
  String? get currentPublicDisplayName =>
      latestBoardProbe?.me?.identity.displayName;

  /// 仅当状态已知、未被环境变量锁定、未公开且未永久关闭时在个人页展示轻引导横幅。
  bool get shouldShowPersonalOptInBanner {
    if (config.isDemo || !bannerProbed || bannerDismissed || unsupported) {
      return false;
    }
    final report = reportSettings;
    if (report == null || report.lockedByEnv) return false;
    if (!report.enabled) return true;
    return latestBoardProbe != null && latestBoardProbe!.me?.publicOptIn != true;
  }

  /// 个人页首帧后独立异步探测：绝不阻塞本地统计首屏，失败静默忽略。
  Future<void> probeForPersonalBanner() async {
    if (_disposed || config.isDemo) {
      bannerProbed = true;
      return;
    }
    bannerDismissed = await repository.isOptInBannerDismissed(
      namespaceId: namespaceId,
      config: config,
    );
    if (_disposed || bannerDismissed) {
      bannerProbed = true;
      _notify();
      return;
    }
    try {
      final report = await repository.fetchUsageReport(
        idKey: identityKey,
        config: config,
      );
      if (_disposed) return;
      reportSettings = report;
      if (!report.lockedByEnv && report.enabled) {
        try {
          latestBoardProbe = await repository.fetchBoard(
            idKey: identityKey,
            config: config,
            period: LeaderboardPeriod.today,
            page: 1,
          );
        } on GatewayApiException catch (err) {
          if (err.statusCode == 404) unsupported = true;
        } catch (_) {}
      }
    } on GatewayApiException catch (err) {
      if (err.statusCode == 404) unsupported = true;
    } catch (_) {
      // 探测失败不阻塞个人页，也不推断已同意。
    } finally {
      if (!_disposed) {
        bannerProbed = true;
        _notify();
      }
    }
  }

  Future<void> dismissBannerForever() async {
    bannerDismissed = true;
    _notify();
    await repository.dismissOptInBanner(
      namespaceId: namespaceId,
      config: config,
    );
  }

  /// 公开设置弹层打开时分别加载统计设置 R 与公开状态 B（独立探测，互不掩盖）。
  Future<void> loadSettings({bool forceRefresh = false}) async {
    if (_disposed) return;
    loading = true;
    errorMessage = null;
    partialNotice = null;
    _notify();

    try {
      final report = await repository.fetchUsageReport(
        idKey: identityKey,
        config: config,
        forceRefresh: forceRefresh,
      );
      if (_disposed) return;
      reportSettings = report;
      unsupported = false;
      if (report.enabled && !report.lockedByEnv) {
        try {
          latestBoardProbe = await repository.fetchBoard(
            idKey: identityKey,
            config: config,
            period: LeaderboardPeriod.today,
            page: 1,
            forceRefresh: forceRefresh,
          );
        } on GatewayApiException catch (err) {
          if (err.statusCode == 401) onUnauthorized?.call();
          if (err.statusCode == 404) {
            latestBoardProbe = null;
          }
        } catch (_) {}
      } else {
        latestBoardProbe = null;
      }
    } on GatewayApiException catch (err) {
      if (_disposed) return;
      if (err.statusCode == 401) onUnauthorized?.call();
      if (err.statusCode == 404) {
        unsupported = true;
      }
      errorMessage = err.message;
    } catch (_) {
      if (_disposed) return;
      errorMessage = AppText.current('暂时无法获取公开设置，请稍后重试。');
    } finally {
      if (!_disposed) {
        loading = false;
        _notify();
      }
    }
  }

  /// 显式确认后加入公开榜；若发生部分成功（统计已开但公开失败），自动回读真实开关状态并保留昵称草稿。
  Future<({bool ok, String? errorMessage})> joinLeaderboard({
    required String displayName,
    required String originalAccountName,
    required bool enableTelemetryIfNeeded,
  }) async {
    if (_disposed || saving) return (ok: false, errorMessage: null);
    if (config.isDemo) {
      return (
        ok: false,
        errorMessage: AppText.current('演示模式下暂不可用，连接网关后即可使用'),
      );
    }
    if (lockedByEnv) {
      return (
        ok: false,
        errorMessage: AppText.current('当前服务端已由环境变量锁定匿名统计设置。'),
      );
    }
    final patch = LeaderboardNameValidator.buildPublicProfilePatch(
      name: displayName,
      originalName: originalAccountName,
      enableTelemetry: enableTelemetryIfNeeded && !telemetryEnabled,
    );
    if (patch == null) {
      return (
        ok: false,
        errorMessage: AppText.current('昵称需为 2–24 个字符，且不能使用默认名「管理员」或受限词。'),
      );
    }

    saving = true;
    errorMessage = null;
    partialNotice = null;
    _notify();

    try {
      await repository.patchProfile(
        idKey: identityKey,
        config: config,
        input: patch,
      );
      if (_disposed) return (ok: true, errorMessage: null);
      if (patch.displayName != null) {
        await onAccountProfileMayHaveChanged?.call().catchError((_) {});
      }
      if (onJoinedPublicLeaderboard != null) {
        unawaited(onJoinedPublicLeaderboard!.call().catchError((_) {}));
      }
      await loadSettings(forceRefresh: true);
      return (ok: true, errorMessage: null);
    } on LeaderboardWriteSupersededException {
      return (ok: false, errorMessage: AppText.current('操作已被撤榜请求取消。'));
    } on GatewayApiException catch (err) {
      if (_disposed) return (ok: false, errorMessage: err.message);
      if (err.statusCode == 401) onUnauthorized?.call();
      // 部分成功保护：回读真实统计与公开开关状态，绝不假设两项均已回滚。
      await _reconcileAfterPartialFailure();
      errorMessage = err.message;
      return (ok: false, errorMessage: err.message);
    } catch (_) {
      if (_disposed) return (ok: false, errorMessage: null);
      await _reconcileAfterPartialFailure();
      final msg = AppText.current('加入公开榜失败，已刷新当前实际开关状态。');
      errorMessage = msg;
      return (ok: false, errorMessage: msg);
    } finally {
      if (!_disposed) {
        saving = false;
        _notify();
      }
    }
  }

  /// 仅撤出公开榜，不关闭匿名统计；优先抢占取消队列中未发送的公开写入。
  Future<({bool ok, String? errorMessage})> leaveLeaderboard() async {
    if (_disposed || saving) return (ok: false, errorMessage: null);
    if (config.isDemo) {
      return (
        ok: false,
        errorMessage: AppText.current('演示模式下暂不可用，连接网关后即可使用'),
      );
    }
    saving = true;
    errorMessage = null;
    partialNotice = null;
    _notify();
    try {
      await repository.patchProfile(
        idKey: identityKey,
        config: config,
        input: const LeaderboardProfilePatchInput(publicOptIn: false),
        preemptPrevious: true,
      );
      if (_disposed) return (ok: true, errorMessage: null);
      await loadSettings(forceRefresh: true);
      return (ok: true, errorMessage: null);
    } on GatewayApiException catch (err) {
      if (err.statusCode == 401) onUnauthorized?.call();
      errorMessage = err.message;
      return (ok: false, errorMessage: err.message);
    } catch (_) {
      final msg = AppText.current('撤出公开榜失败，请稍后重试。');
      errorMessage = msg;
      return (ok: false, errorMessage: msg);
    } finally {
      if (!_disposed) {
        saving = false;
        _notify();
      }
    }
  }

  /// 修改公开榜单昵称（可能同步回写账号昵称）。
  Future<({bool ok, String? errorMessage})> renamePublicDisplayName(
    String newName,
  ) async {
    if (_disposed || saving) return (ok: false, errorMessage: null);
    if (config.isDemo) {
      return (
        ok: false,
        errorMessage: AppText.current('演示模式下暂不可用，连接网关后即可使用'),
      );
    }
    if (!LeaderboardNameValidator.validPublicName(newName)) {
      return (
        ok: false,
        errorMessage: AppText.current('昵称需为 2–24 个字符，且不能使用默认名「管理员」或受限词。'),
      );
    }
    saving = true;
    errorMessage = null;
    _notify();
    try {
      await repository.patchProfile(
        idKey: identityKey,
        config: config,
        input: LeaderboardProfilePatchInput(displayName: newName.trim()),
      );
      if (_disposed) return (ok: true, errorMessage: null);
      await onAccountProfileMayHaveChanged?.call().catchError((_) {});
      await loadSettings(forceRefresh: true);
      return (ok: true, errorMessage: null);
    } on GatewayApiException catch (err) {
      if (err.statusCode == 401) onUnauthorized?.call();
      errorMessage = err.message;
      return (ok: false, errorMessage: err.message);
    } catch (_) {
      final msg = AppText.current('保存昵称失败，请稍后重试。');
      errorMessage = msg;
      return (ok: false, errorMessage: msg);
    } finally {
      if (!_disposed) {
        saving = false;
        _notify();
      }
    }
  }

  /// 单独开启或关闭匿名统计（开启不隐式上榜；关闭后若远端撤榜不确定则提示待核对）。
  Future<({bool ok, String? errorMessage})> setTelemetryEnabled(
    bool enabled,
  ) async {
    if (_disposed || saving) return (ok: false, errorMessage: null);
    if (config.isDemo) {
      return (
        ok: false,
        errorMessage: AppText.current('演示模式下暂不可用，连接网关后即可使用'),
      );
    }
    if (lockedByEnv) {
      return (
        ok: false,
        errorMessage: AppText.current('当前服务端已由环境变量锁定匿名统计设置。'),
      );
    }
    saving = true;
    errorMessage = null;
    partialNotice = null;
    _notify();
    try {
      final updated = await repository.updateUsageReport(
        idKey: identityKey,
        config: config,
        patch: UsageReportPatchInput(enabled: enabled),
      );
      if (_disposed) return (ok: true, errorMessage: null);
      reportSettings = updated;
      if (!updated.enabled) {
        latestBoardProbe = null;
        partialNotice = AppText.current(
          '匿名统计已关闭，网关将同步撤出公开榜单；如远端存在延迟，可稍后核对。',
        );
      }
      return (ok: true, errorMessage: null);
    } on GatewayApiException catch (err) {
      if (err.statusCode == 401) onUnauthorized?.call();
      errorMessage = err.message;
      return (ok: false, errorMessage: err.message);
    } catch (_) {
      final msg = AppText.current('更新匿名统计开关失败，请稍后重试。');
      errorMessage = msg;
      return (ok: false, errorMessage: msg);
    } finally {
      if (!_disposed) {
        saving = false;
        _notify();
      }
    }
  }

  /// 单独调整自动上报频率（仅发送 tokenReportIntervalMinutes）。
  Future<({bool ok, String? errorMessage})> setReportIntervalMinutes(
    int minutes,
  ) async {
    if (_disposed || saving) return (ok: false, errorMessage: null);
    if (config.isDemo) {
      return (
        ok: false,
        errorMessage: AppText.current('演示模式下暂不可用，连接网关后即可使用'),
      );
    }
    if (lockedByEnv) {
      return (
        ok: false,
        errorMessage: AppText.current('当前服务端已由环境变量锁定匿名统计设置。'),
      );
    }
    saving = true;
    errorMessage = null;
    _notify();
    try {
      final updated = await repository.updateUsageReport(
        idKey: identityKey,
        config: config,
        patch: UsageReportPatchInput(tokenReportIntervalMinutes: minutes),
      );
      if (_disposed) return (ok: true, errorMessage: null);
      reportSettings = updated;
      return (ok: true, errorMessage: null);
    } on GatewayApiException catch (err) {
      if (err.statusCode == 401) onUnauthorized?.call();
      errorMessage = err.message;
      return (ok: false, errorMessage: err.message);
    } catch (_) {
      final msg = AppText.current('更新上报频率失败，请稍后重试。');
      errorMessage = msg;
      return (ok: false, errorMessage: msg);
    } finally {
      if (!_disposed) {
        saving = false;
        _notify();
      }
    }
  }

  Future<void> _reconcileAfterPartialFailure() async {
    try {
      final report = await repository.fetchUsageReport(
        idKey: identityKey,
        config: config,
        forceRefresh: true,
      );
      if (_disposed) return;
      reportSettings = report;
      if (report.enabled) {
        try {
          latestBoardProbe = await repository.fetchBoard(
            idKey: identityKey,
            config: config,
            period: LeaderboardPeriod.today,
            page: 1,
            forceRefresh: true,
          );
        } catch (_) {
          // 即使回读榜单失败且 latestBoardProbe 为空，仍需向用户提示部分成功状态。
        }
        if (latestBoardProbe?.me?.publicOptIn != true) {
          partialNotice = AppText.current('匿名统计已开启，但公开加入未完成；可保留昵称直接重试。');
        }
      }
    } catch (_) {}
  }

  void _handleInvalidation(LeaderboardInvalidationEvent event) {
    if (_disposed || event.identityKey != identityKey) return;
    if (event.kind == LeaderboardInvalidationKind.identityCleared) {
      reportSettings = null;
      latestBoardProbe = null;
      errorMessage = null;
      partialNotice = null;
      _notify();
    } else if (event.kind == LeaderboardInvalidationKind.telemetryDisabled) {
      latestBoardProbe = null;
      _notify();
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
