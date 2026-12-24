import 'package:flutter/foundation.dart';
import '../../../models/remote_document.dart';
import 'dart:async';
import '../../../l10n/app_text.dart';
import '../../../models/gateway_namespace.dart';
import '../../../models/update_manifest.dart';
import '../../../services/app_update_service.dart';

import '../../../services/gateway_api.dart';
import '../../../services/update_manifest_api.dart';
import '../../shared/state/target_controller.dart';

export '../../../services/gateway_api.dart' show GatewayApi;
export '../../../services/app_update_service.dart' show AppUpdateService;
export '../../../services/app_usage_report_service.dart'
    show loadPlatformUsageSnapshot;
export '../../../services/update_manifest_api.dart' show UpdateManifestApi;

class VersionUpgradeController extends TargetController {
  VersionUpgradeController({
    required this.namespace,
    required this.gatewayApi,
    required this.updateManifestApi,
    required this.updateService,
    required this.success,
    required this.failure,
  });
  final GatewayNamespace? namespace;
  final GatewayApi gatewayApi;
  final UpdateManifestApi? updateManifestApi;
  final AppUpdateService updateService;
  final ValueChanged<String> failure, success;
  late final UpdateManifestApi _manifest =
      updateManifestApi ?? UpdateManifestApi();
  bool loading = false;
  bool openingDetail = false;
  String? openingDocumentUrl;
  static const publicSource = 'https://dl.rcodex.org/rcodex/version.json';
  static const releaseNotes =
      'https://dl.rcodex.org/rcodex/releases/latest.html';
  bool checkFailed = false;
  AppUpdateStatusModel? appUpdateStatus;

  @override
  void onStart() {
    final space = namespace;
    if (space != null && !space.isDemo) {
      appUpdateStatus = updateService
          .cachedOverview(space.id, space.config)
          ?.appStatus;
    }
    loadVersionInfo();
  }

  Future<void> loadVersionInfo() async {
    if (!active || loading) return;
    final space = namespace;
    // 登录检查已缓存空间自定义源；关于页不发起任何 Gateway 诊断。
    final connected = space != null && !space.isDemo;
    final preferred = connected
        ? updateService
              .cachedOverview(space.id, space.config)
              ?.diagnostics
              ?.updateSourceUrl
              .trim()
        : null;
    change(() {
      loading = true;
      checkFailed = false;
    });
    try {
      for (final source in {
        if (preferred != null && preferred.isNotEmpty) preferred,
        publicSource,
      }) {
        try {
          final manifest = await _manifest.fetchManifest(source);
          if (!active) return;
          final status = await _manifest.buildAppStatus(manifest);
          if (!active) return;
          if (UpdateManifestApi.compareAppVersions(
                status.latestVersion,
                status.currentVersion,
              ) ==
              null) {
            continue;
          }
          appUpdateStatus = status;
          if (connected) {
            updateService.saveOverviewSnapshot(
              namespaceId: space.id,
              config: space.config,
              appStatus: status,
            );
          }
          return;
        } catch (_) {
          if (!active) return;
        }
      }
      checkFailed = true;
    } finally {
      if (active) change(() => loading = false);
    }
  }

  Future<void> downloadOrInstallPackage(String url) async {
    if (!active || !isAndroidAppUpdate) return;
    if (updateService.isDownloading) {
      return;
    }
    if (updateService.isReadyToInstall) {
      final ok = await updateService.installDownloadedApk();
      if (!active) return;
      if (!ok && (updateService.downloadError?.isNotEmpty ?? false)) {
        failure(updateService.downloadError!);
      }
      return;
    }

    await updateService.startDownload(
      url: url,
      targetVersion: appUpdateStatus?.latestVersion ?? '',
    );
    if (!active) return;
    if (updateService.phase == AppPackageDownloadPhase.error &&
        (updateService.downloadError?.isNotEmpty ?? false)) {
      failure(updateService.downloadError!);
    } else if (updateService.phase == AppPackageDownloadPhase.readyToInstall) {
      success(AppText.current('安装包下载完成，请继续安装。'));
    }
  }

  Future<void> openDetail(
    Future<void> Function() action, {
    String? documentUrl,
  }) async {
    if (!active) return;
    // 互斥状态覆盖请求、导航和返回，
    // 防止慢网络连续点击或切换入口后把多个页面压入同一个导航栈。
    if (openingDetail) return;
    change(() {
      openingDetail = true;
      openingDocumentUrl = documentUrl;
    });
    try {
      await action();
    } catch (error) {
      if (active) failure(error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (active) {
        change(() {
          openingDetail = false;
          openingDocumentUrl = null;
        });
      }
    }
  }

  Future<RemoteDocumentModel> document(String url) =>
      gatewayApi.fetchRenderedDocument(namespace!.config, url: url);
  bool get isAndroidAppUpdate => updateService.isAndroid;
}
