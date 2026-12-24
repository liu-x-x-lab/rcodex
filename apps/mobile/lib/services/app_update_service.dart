import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../di/platform_binding.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/diagnostics_info.dart';
import '../models/gateway_update_status.dart';
import '../models/update_manifest.dart';
import 'apk_update_installer.dart';
import 'gateway_api.dart';
import 'gateway_endpoint.dart';
import 'update_manifest_api.dart';

enum AppPackageDownloadPhase { idle, downloading, error, readyToInstall }

class AppVersionOverviewSnapshot {
  const AppVersionOverviewSnapshot({
    required this.scopeKey,
    this.diagnostics,
    this.appStatus,
    this.updateError,
    this.gatewayStatus,
    this.gatewayUpdate,
    this.gatewayError,
    required this.updatedAt,
  });

  final String scopeKey;
  final DiagnosticsInfoModel? diagnostics;
  final AppUpdateStatusModel? appStatus;
  final String? updateError;
  final GatewayUpdateStatus? gatewayStatus;
  final GatewayUpdateInfoModel? gatewayUpdate;
  final String? gatewayError;
  final DateTime updatedAt;
}

/// 全局应用更新发现与后台下载状态仓库：
/// - 生命周期独立于任何弹窗或版本详情页，弹窗关闭或页面切换时下载不中断；
/// - 同步维护各空间的最新版本快照，进入版本页时首帧直出已知版本，消除多重 Loading 闪烁；
/// - Android 端通过系统通知栏实时更新后台下载进度，完成后在合适时机唤起安装器。
class AppUpdateService extends ChangeNotifier {
  AppUpdateService({
    GatewayApi? gatewayApi,
    UpdateManifestApi? updateManifestApi,
    ApkUpdateInstaller? installer,
    Future<SharedPreferences> Function()? preferencesProvider,
    this.platformOverride,
    this.isAppResumed = PlatformBinding.isAppResumed,
  }) : _gatewayApi = gatewayApi ?? const GatewayApi(),
       _updateManifestApi = updateManifestApi ?? UpdateManifestApi(),
       _installer = installer ?? ApkUpdateInstaller(),
       _preferencesProvider =
           preferencesProvider ?? SharedPreferences.getInstance;

  final bool Function() isAppResumed;
  static const String _skippedVersionKey = 'skipped_app_update_version_v1';

  final GatewayApi _gatewayApi;
  final UpdateManifestApi _updateManifestApi;
  final ApkUpdateInstaller _installer;
  final Future<SharedPreferences> Function() _preferencesProvider;
  final TargetPlatform? platformOverride;

  final Map<String, AppVersionOverviewSnapshot> _overviewCache =
      <String, AppVersionOverviewSnapshot>{};

  AppUpdateStatusModel? _appStatus;
  String? _skippedVersion;
  bool _startupCheckCompleted = false;
  bool _promptDismissedThisSession = false;
  Future<void>? _startupCheckFuture;

  AppPackageDownloadPhase _phase = AppPackageDownloadPhase.idle;
  double? _progress;
  int _receivedBytes = 0;
  int? _totalBytes;
  String? _downloadError;
  String? _downloadedApkPath;
  String? _downloadedVersion;
  String? _activeDownloadUrl;
  DateTime _lastProgressNotifyAt = DateTime.fromMillisecondsSinceEpoch(0);
  int _lastNotifiedPercent = -2;

  AppUpdateStatusModel? get appStatus => _appStatus;
  String? get skippedVersion => _skippedVersion;
  AppPackageDownloadPhase get phase => _phase;
  double? get progress => _progress;
  int get receivedBytes => _receivedBytes;
  int? get totalBytes => _totalBytes;
  String? get downloadError => _downloadError;
  String? get downloadedApkPath => _downloadedApkPath;
  String? get downloadedVersion => _downloadedVersion;
  bool get isDownloading => _phase == AppPackageDownloadPhase.downloading;
  bool get isReadyToInstall =>
      _phase == AppPackageDownloadPhase.readyToInstall &&
      (_downloadedApkPath?.isNotEmpty ?? false);

  TargetPlatform get _effectivePlatform =>
      platformOverride ?? defaultTargetPlatform;

  bool get isAndroid => _effectivePlatform == TargetPlatform.android;

  static String scopeKeyFor(String namespaceId, AuthConfig config) {
    String normalizedBase;
    try {
      normalizedBase = GatewayEndpoint.normalizeBaseUrl(config.baseUrl);
    } catch (_) {
      normalizedBase = config.baseUrl.trim().replaceAll(RegExp(r'/+$'), '');
    }
    return '${namespaceId.trim()}|$normalizedBase|${config.username.trim().toLowerCase()}';
  }

  AppVersionOverviewSnapshot? cachedOverview(
    String namespaceId,
    AuthConfig config,
  ) {
    return _overviewCache[scopeKeyFor(namespaceId, config)];
  }

  void saveOverviewSnapshot({
    required String namespaceId,
    required AuthConfig config,
    DiagnosticsInfoModel? diagnostics,
    AppUpdateStatusModel? appStatus,
    String? updateError,
    GatewayUpdateStatus? gatewayStatus,
    GatewayUpdateInfoModel? gatewayUpdate,
    String? gatewayError,
  }) {
    final key = scopeKeyFor(namespaceId, config);
    final prev = _overviewCache[key];
    _overviewCache[key] = AppVersionOverviewSnapshot(
      scopeKey: key,
      diagnostics: diagnostics ?? prev?.diagnostics,
      appStatus: appStatus ?? prev?.appStatus,
      updateError: updateError,
      gatewayStatus: gatewayStatus ?? prev?.gatewayStatus,
      gatewayUpdate: gatewayUpdate ?? prev?.gatewayUpdate,
      gatewayError: gatewayError,
      updatedAt: DateTime.now(),
    );
    if (appStatus != null) {
      _appStatus = appStatus;
    }
  }

  bool get shouldShowAutoDialog {
    final status = _appStatus;
    if (status == null || _promptDismissedThisSession) return false;
    // iOS 通过系统分发渠道升级，强制升级标志也不能绕过平台限制。
    if (!isAndroid || status.apkUrl.trim().isEmpty) return false;
    if (status.forceUpgrade) return true;
    if (!status.hasUpdate) return false;
    if (_skippedVersion != null &&
        _skippedVersion == status.latestVersion.trim()) {
      return false;
    }
    return true;
  }

  void dismissSessionPrompt() {
    _promptDismissedThisSession = true;
  }

  Future<void> skipVersion(String version) async {
    final normalized = version.trim();
    if (normalized.isEmpty) return;
    _skippedVersion = normalized;
    _promptDismissedThisSession = true;
    try {
      final prefs = await _preferencesProvider();
      await prefs.setString(_skippedVersionKey, normalized);
    } catch (_) {}
    notifyListeners();
  }

  /// 应用进入主壳后静默检测一次新版本（异常静默，不干扰首屏使用与链路追踪）。
  Future<AppUpdateStatusModel?> checkOnStartup(
    AuthConfig config, {
    required String namespaceId,
    bool force = false,
  }) async {
    if (!force && _startupCheckCompleted) {
      return _appStatus;
    }
    if (!force && _startupCheckFuture != null) {
      await _startupCheckFuture;
      return _appStatus;
    }

    final future = _runStartupCheck(config, namespaceId: namespaceId);
    _startupCheckFuture = future;
    try {
      await future;
    } finally {
      if (identical(_startupCheckFuture, future)) {
        _startupCheckFuture = null;
      }
    }
    return _appStatus;
  }

  Future<void> _runStartupCheck(
    AuthConfig config, {
    required String namespaceId,
  }) async {
    try {
      final prefs = await _preferencesProvider();
      _skippedVersion = prefs.getString(_skippedVersionKey)?.trim();
    } catch (_) {}

    try {
      final diagnostics = await _gatewayApi.fetchDiagnostics(config);
      AppUpdateStatusModel? status;
      String? updateErr;
      if (diagnostics.updateSourceUrl.trim().isNotEmpty) {
        try {
          final manifest = await _updateManifestApi.fetchManifest(
            diagnostics.updateSourceUrl,
          );
          status = await _updateManifestApi.buildAppStatus(manifest);
        } catch (error) {
          updateErr = error.toString().replaceFirst('Exception: ', '');
        }
      }
      saveOverviewSnapshot(
        namespaceId: namespaceId,
        config: config,
        diagnostics: diagnostics,
        appStatus: status,
        updateError: updateErr,
      );
      _startupCheckCompleted = true;
      notifyListeners();
    } catch (_) {
      // 启动检查失败静默跳过，避免断网或测试桩环境打扰用户。
      _startupCheckCompleted = true;
    }
  }

  /// 启动或重试后台 APK 流式下载，下载过程中可通过通知栏和页面持续观察进度。
  Future<void> startDownload({
    required String url,
    required String targetVersion,
    bool autoInstallIfForeground = true,
  }) async {
    final trimmedUrl = url.trim();
    final trimmedVersion = targetVersion.trim();
    if (_phase == AppPackageDownloadPhase.downloading) {
      return;
    }
    if (_phase == AppPackageDownloadPhase.readyToInstall &&
        _activeDownloadUrl == trimmedUrl &&
        _downloadedVersion == trimmedVersion &&
        (_downloadedApkPath?.isNotEmpty ?? false)) {
      await installDownloadedApk();
      return;
    }

    _activeDownloadUrl = trimmedUrl;
    _downloadedVersion = trimmedVersion;
    _downloadedApkPath = null;
    _downloadError = null;
    _receivedBytes = 0;
    _totalBytes = null;
    _progress = null;
    _phase = AppPackageDownloadPhase.downloading;
    _lastNotifiedPercent = -2;
    _lastProgressNotifyAt = DateTime.fromMillisecondsSinceEpoch(0);
    notifyListeners();

    if (isAndroid) {
      unawaited(
        _installer.notifyDownloadProgress(
          title: AppText.current('正在下载更新'),
          body: trimmedVersion.isNotEmpty
              ? 'v$trimmedVersion · ${AppText.current('准备下载...')}'
              : AppText.current('准备下载...'),
          progressPercent: -1,
        ),
      );
    }

    try {
      final apkFile = await _installer.downloadApkFile(
        trimmedUrl,
        onProgress: (received, total) {
          _receivedBytes = received;
          _totalBytes = total;
          if (total != null && total > 0) {
            _progress = (received / total).clamp(0.0, 1.0).toDouble();
          }
          final now = DateTime.now();
          final percent = _progress == null ? null : (_progress! * 100).round();
          final shouldEmitUi =
              now.difference(_lastProgressNotifyAt) >=
                  const Duration(milliseconds: 140) ||
              (percent != null && percent == 100);
          if (shouldEmitUi) {
            _lastProgressNotifyAt = now;
            notifyListeners();
          }
          if (isAndroid &&
              percent != null &&
              (percent - _lastNotifiedPercent >= 5 || percent == 100)) {
            _lastNotifiedPercent = percent;
            unawaited(
              _installer.notifyDownloadProgress(
                title: trimmedVersion.isNotEmpty
                    ? '${AppText.current('正在下载更新')} v$trimmedVersion'
                    : AppText.current('正在下载更新'),
                body: _formatProgressSummary(received, total, percent),
                progressPercent: percent,
              ),
            );
          }
        },
      );

      _downloadedApkPath = apkFile.path;
      _progress = 1.0;
      _phase = AppPackageDownloadPhase.readyToInstall;
      _downloadError = null;
      notifyListeners();

      if (isAndroid) {
        unawaited(
          _installer.notifyDownloadComplete(
            title: AppText.current('新版本已下载完成'),
            body: trimmedVersion.isNotEmpty
                ? 'v$trimmedVersion · ${AppText.current('点击继续安装')}'
                : AppText.current('点击继续安装'),
            apkPath: apkFile.path,
          ),
        );
      }

      if (autoInstallIfForeground && isAndroid && isAppResumed()) {
        await installDownloadedApk(silentPermissionError: true);
      }
    } on ApkUpdateException catch (error) {
      _phase = AppPackageDownloadPhase.error;
      _downloadError = AppText.current(error.message);
      if (isAndroid) {
        unawaited(_installer.cancelDownloadNotification());
      }
      notifyListeners();
    } catch (error) {
      _phase = AppPackageDownloadPhase.error;
      _downloadError = error.toString().replaceFirst('Exception: ', '');
      if (isAndroid) {
        unawaited(_installer.cancelDownloadNotification());
      }
      notifyListeners();
    }
  }

  Future<bool> installDownloadedApk({
    bool silentPermissionError = false,
  }) async {
    final path = _downloadedApkPath?.trim() ?? '';
    if (path.isEmpty) return false;
    try {
      await _installer.installApkFile(path);
      return true;
    } on ApkUpdateException catch (error) {
      _downloadError = AppText.current(error.message);
      if (!silentPermissionError) {
        notifyListeners();
      } else {
        notifyListeners();
      }
      return false;
    } catch (error) {
      _downloadError = error.toString().replaceFirst('Exception: ', '');
      notifyListeners();
      return false;
    }
  }

  static String formatBytes(int bytes) {
    if (bytes < 1024 * 1024) {
      return '${(bytes / 1024).toStringAsFixed(0)} KB';
    }
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  static String _formatProgressSummary(int received, int? total, int? percent) {
    final receivedLabel = formatBytes(received);
    if (total != null && total > 0 && percent != null) {
      return '$percent% · $receivedLabel / ${formatBytes(total)}';
    }
    return receivedLabel;
  }

  String progressText() {
    final percent = _progress == null ? null : (_progress! * 100).round();
    if (_receivedBytes <= 0) {
      return AppText.current('准备下载...');
    }
    return _formatProgressSummary(_receivedBytes, _totalBytes, percent);
  }

  @visibleForTesting
  void resetForTest() {
    _overviewCache.clear();
    _appStatus = null;
    _skippedVersion = null;
    _startupCheckCompleted = false;
    _promptDismissedThisSession = false;
    _startupCheckFuture = null;
    _phase = AppPackageDownloadPhase.idle;
    _progress = null;
    _receivedBytes = 0;
    _totalBytes = null;
    _downloadError = null;
    _downloadedApkPath = null;
    _downloadedVersion = null;
    _activeDownloadUrl = null;
    notifyListeners();
  }
}
