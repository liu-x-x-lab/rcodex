import 'dart:async';

import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../features/settings/state/update_access.dart';
import '../l10n/app_text.dart';
import '../models/update_manifest.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_theme_tokens.dart';
import 'app_toast.dart';

/// 弹出原生应用更新提示弹窗：支持一键直接下载、实时进度展示、转入后台持续下载与完成后直达安装。
Future<void> showAppUpdateDialog(
  BuildContext context, {
  AppUpdateService? service,
  AppUpdateStatusModel? statusOverride,
}) async {
  final effectiveService = service ?? AppScope.read(context).appUpdate;
  final initialStatus = statusOverride ?? effectiveService.appStatus;
  if (!effectiveService.isAndroid || initialStatus == null) return;

  effectiveService.dismissSessionPrompt();

  await showDialog<void>(
    context: context,
    barrierDismissible: !initialStatus.forceUpgrade,
    builder: (dialogContext) =>
        _AppUpdateDialog(service: effectiveService, status: initialStatus),
  );
}

class _AppUpdateDialog extends StatelessWidget {
  const _AppUpdateDialog({required this.service, required this.status});

  final AppUpdateService service;
  final AppUpdateStatusModel status;

  Future<void> _handleInstallNow(BuildContext context) async {
    final ok = await service.installDownloadedApk();
    if (!ok && context.mounted) {
      final err = service.downloadError;
      if (err != null && err.isNotEmpty) {
        AppToast.showError(context, err);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;

    return ListenableBuilder(
      listenable: service,
      builder: (context, _) {
        final phase = service.phase;
        final isDownloading = phase == AppPackageDownloadPhase.downloading;
        final isReady = phase == AppPackageDownloadPhase.readyToInstall;
        final isError = phase == AppPackageDownloadPhase.error;

        return PopScope(
          canPop: !status.forceUpgrade || !isDownloading,
          child: AlertDialog(
            backgroundColor: tokens.surface,
            surfaceTintColor: Colors.transparent,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(AppLayoutTokens.radiusSheet),
            ),
            titlePadding: const EdgeInsets.fromLTRB(22, 20, 22, 8),
            contentPadding: const EdgeInsets.fromLTRB(22, 4, 22, 16),
            actionsPadding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
            title: Row(
              children: [
                Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: tokens.primarySoft,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Icon(
                    isReady
                        ? Icons.install_mobile_rounded
                        : Icons.system_update_rounded,
                    size: 20,
                    color: tokens.primary,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    isReady
                        ? context.tr('安装包已就绪')
                        : status.forceUpgrade
                        ? context.tr('需要更新版本')
                        : context.tr('发现新版本'),
                    style: textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                      color: tokens.textPrimary,
                    ),
                  ),
                ),
              ],
            ),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 9,
                  ),
                  decoration: BoxDecoration(
                    color: tokens.surfaceSoft,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(
                    '${status.currentVersion} -> ${status.latestVersion}',
                    style: textTheme.labelLarge?.copyWith(
                      fontWeight: FontWeight.w700,
                      color: tokens.primary,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                if (isDownloading) ...[
                  Text(
                    context.tr('正在下载安装包，可随时转入后台继续下载'),
                    style: textTheme.bodySmall?.copyWith(
                      color: tokens.textSecondary,
                      height: 1.4,
                    ),
                  ),
                  const SizedBox(height: 12),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(999),
                    child: LinearProgressIndicator(
                      key: const ValueKey('app-update-dialog-progress'),
                      minHeight: 7,
                      value: service.progress,
                      backgroundColor: tokens.surfaceSoft,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    service.progressText(),
                    style: textTheme.labelMedium?.copyWith(
                      color: tokens.textMuted,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ] else if (isReady) ...[
                  Text(
                    context.tr('新版本安装包已下载完成，点击立即安装即可完成更新。'),
                    style: textTheme.bodyMedium?.copyWith(
                      color: tokens.textSecondary,
                      height: 1.45,
                    ),
                  ),
                  if (service.downloadError != null &&
                      service.downloadError!.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Text(
                      service.downloadError!,
                      style: textTheme.bodySmall?.copyWith(
                        color: tokens.danger,
                      ),
                    ),
                  ],
                ] else if (isError) ...[
                  Text(
                    service.downloadError ?? context.tr('下载失败，请检查网络后重试。'),
                    style: textTheme.bodyMedium?.copyWith(
                      color: tokens.danger,
                      height: 1.45,
                    ),
                  ),
                ] else ...[
                  Text(
                    status.forceUpgrade
                        ? context.tr('当前版本低于最低兼容要求，建议立即下载并安装最新版本。')
                        : context.tr('已发布新版客户端，支持直接下载并支持转入后台持续下载。'),
                    style: textTheme.bodyMedium?.copyWith(
                      color: tokens.textSecondary,
                      height: 1.45,
                    ),
                  ),
                ],
              ],
            ),
            actions: [
              if (isDownloading) ...[
                FilledButton.tonal(
                  key: const ValueKey('app-update-background-button'),
                  onPressed: () {
                    Navigator.of(context).pop();
                    AppToast.show(
                      context,
                      context.tr('已转入后台继续下载，可在版本页或通知栏查看进度'),
                    );
                  },
                  child: Text(context.tr('后台下载')),
                ),
              ] else if (isReady) ...[
                if (!status.forceUpgrade)
                  TextButton(
                    onPressed: () => Navigator.of(context).pop(),
                    child: Text(context.tr('稍后')),
                  ),
                FilledButton(
                  key: const ValueKey('app-update-install-button'),
                  onPressed: () => unawaited(_handleInstallNow(context)),
                  child: Text(context.tr('立即安装')),
                ),
              ] else if (isError) ...[
                if (!status.forceUpgrade)
                  TextButton(
                    onPressed: () => Navigator.of(context).pop(),
                    child: Text(context.tr('关闭')),
                  ),
                FilledButton(
                  key: const ValueKey('app-update-retry-button'),
                  onPressed: () => unawaited(
                    service.startDownload(
                      url: status.apkUrl,
                      targetVersion: status.latestVersion,
                    ),
                  ),
                  child: Text(context.tr('重试下载')),
                ),
              ] else ...[
                if (!status.forceUpgrade) ...[
                  TextButton(
                    key: const ValueKey('app-update-skip-button'),
                    onPressed: () {
                      unawaited(service.skipVersion(status.latestVersion));
                      Navigator.of(context).pop();
                    },
                    child: Text(context.tr('跳过此版本')),
                  ),
                  TextButton(
                    onPressed: () => Navigator.of(context).pop(),
                    child: Text(context.tr('稍后再说')),
                  ),
                ],
                FilledButton(
                  key: const ValueKey('app-update-start-button'),
                  onPressed: () {
                    unawaited(
                      service.startDownload(
                        url: status.apkUrl,
                        targetVersion: status.latestVersion,
                      ),
                    );
                  },
                  child: Text(context.tr('立即更新')),
                ),
              ],
            ],
          ),
        );
      },
    );
  }
}
