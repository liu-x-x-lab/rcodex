import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/usage_text.dart';
import 'settings_ui.dart';

class VersionActionPanel extends StatelessWidget {
  const VersionActionPanel({
    super.key,
    this.showPackage = true,
    this.packageLabel = '安装包',
    required this.onDownloadPackage,
    this.unavailableText,
    this.isPackageDownloading = false,
    this.isPackageReadyToInstall = false,
    this.packageDownloadProgress,
    this.packageDownloadSummary,
    required this.onOpenReleaseNotes,
    required this.onOpenGatewayUpgrade,
    this.openingReleaseNotes = false,
    this.openingGatewayUpgrade = false,
  });

  final bool showPackage;
  final String packageLabel;
  final VoidCallback? onDownloadPackage;
  final String? unavailableText;
  final bool isPackageDownloading;
  final bool isPackageReadyToInstall;
  final double? packageDownloadProgress;
  final String? packageDownloadSummary;
  final VoidCallback? onOpenReleaseNotes;
  final VoidCallback? onOpenGatewayUpgrade;
  final bool openingReleaseNotes;
  final bool openingGatewayUpgrade;

  @override
  Widget build(BuildContext context) {
    final progress = packageDownloadProgress?.clamp(0.0, 1.0).toDouble();
    final progressPercent = progress == null ? null : (progress * 100).round();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (showPackage) ...[
          if (onDownloadPackage == null && !isPackageReadyToInstall)
            _VersionDownloadUnavailableRow(
              packageLabel: packageLabel,
              text: unavailableText,
            )
          else ...[
            FilledButton.icon(
              onPressed: isPackageDownloading ? null : onDownloadPackage,
              icon: isPackageDownloading
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2.2),
                    )
                  : Icon(
                      isPackageReadyToInstall
                          ? Icons.install_mobile_rounded
                          : Icons.download_rounded,
                    ),
              label: Text(
                isPackageDownloading
                    ? UsageText.packageDownloadProgress(
                        packageLabel,
                        progressPercent,
                      )
                    : isPackageReadyToInstall
                    ? context.tr('立即安装')
                    : packageLabel == '安装包' || packageLabel == 'app'
                    ? context.tr('下载更新')
                    : UsageText.downloadPackage(packageLabel),
              ),
            ),
            if (isPackageDownloading) ...[
              const SizedBox(height: 8),
              LinearProgressIndicator(value: progress),
              if ((packageDownloadSummary ?? '').trim().isNotEmpty) ...[
                const SizedBox(height: 4),
                Text(
                  '${packageDownloadSummary!} · ${context.tr('离开当前页面仍会继续下载')}',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ],
            ],
          ],
          const SizedBox(height: 8),
        ],
        SettingsPanel(
          children: [
            _VersionActionRow(
              icon: Icons.article_outlined,
              label: context.trCompact('更新说明'),
              onTap: onOpenReleaseNotes,
              loading: openingReleaseNotes,
            ),
            const SettingsItemGap(),
            _VersionActionRow(
              icon: Icons.dns_outlined,
              label: context.trCompact('服务端升级指引'),
              onTap: onOpenGatewayUpgrade,
              loading: openingGatewayUpgrade,
            ),
          ],
        ),
      ],
    );
  }
}

class _VersionDownloadUnavailableRow extends StatelessWidget {
  const _VersionDownloadUnavailableRow({required this.packageLabel, this.text});

  final String packageLabel;
  final String? text;

  @override
  Widget build(BuildContext context) {
    return SettingsNotice(
      message: text ?? UsageText.packageUnavailable(packageLabel),
    );
  }
}

class _VersionActionRow extends StatelessWidget {
  const _VersionActionRow({
    required this.icon,
    required this.label,
    required this.onTap,
    this.loading = false,
  });

  final IconData icon;
  final String label;
  final VoidCallback? onTap;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    return SettingsActionRow(
      icon: icon,
      title: label,
      onTap: onTap,
      enabled: onTap != null,
      loading: loading,
    );
  }
}
