import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../theme/app_theme_tokens.dart';
import 'motion/morphing_download_icon.dart';

/// 紧凑文件浏览器顶部作用域分段选项卡条目。
class CompactFileScopeOption<T> {
  const CompactFileScopeOption({
    required this.value,
    required this.label,
  });

  final T value;
  final String label;
}

/// 紧凑作用域分段切换条（32px 高度，替代默认偏高的 Material SegmentedButton）。
class CompactFileScopeBar<T> extends StatelessWidget {
  const CompactFileScopeBar({
    super.key,
    required this.options,
    required this.selected,
    required this.onChanged,
  });

  final List<CompactFileScopeOption<T>> options;
  final T selected;
  final ValueChanged<T> onChanged;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 6, 12, 4),
      child: Container(
        height: 32,
        padding: const EdgeInsets.all(2),
        decoration: BoxDecoration(
          color: tokens.surfaceSoft,
          borderRadius: BorderRadius.circular(9),
          border: Border.all(
            color: tokens.border.withValues(alpha: 0.7),
            width: 0.8,
          ),
        ),
        child: Row(
          children: options.map((option) {
            final isSelected = option.value == selected;
            return Expanded(
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: isSelected ? null : () => onChanged(option.value),
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 140),
                  curve: Curves.easeOut,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: isSelected ? tokens.surface : Colors.transparent,
                    borderRadius: BorderRadius.circular(7),
                    border: isSelected
                        ? Border.all(
                            color: tokens.border.withValues(alpha: 0.8),
                            width: 0.6,
                          )
                        : null,
                  ),
                  child: Text(
                    option.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      fontSize: 12,
                      fontWeight: isSelected ? FontWeight.w600 : FontWeight.w500,
                      color: isSelected
                          ? tokens.textPrimary
                          : tokens.textSecondary,
                    ),
                  ),
                ),
              ),
            );
          }).toList(growable: false),
        ),
      ),
    );
  }
}

/// 紧凑目录路径栏：含返回上级图标按钮、等宽路径文本与条目数量。
class CompactFilePathBar extends StatelessWidget {
  const CompactFilePathBar({
    super.key,
    required this.pathDisplay,
    required this.canGoUp,
    required this.loading,
    this.upButtonKey,
    this.onGoUp,
    this.itemCount,
  });

  final String pathDisplay;
  final bool canGoUp;
  final bool loading;
  final Key? upButtonKey;
  final VoidCallback? onGoUp;
  final int? itemCount;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      margin: const EdgeInsets.fromLTRB(12, 2, 12, 4),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      constraints: const BoxConstraints(minHeight: 28),
      decoration: BoxDecoration(
        color: tokens.surfaceSoft.withValues(alpha: 0.75),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(
          color: tokens.border.withValues(alpha: 0.5),
          width: 0.7,
        ),
      ),
      child: Row(
        children: [
          if (canGoUp)
            Padding(
              padding: const EdgeInsets.only(right: 6),
              child: Tooltip(
                message: context.tr('上一级目录'),
                child: InkWell(
                  key: upButtonKey,
                  borderRadius: BorderRadius.circular(6),
                  onTap: loading ? null : onGoUp,
                  child: Container(
                    width: 22,
                    height: 22,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: tokens.surface,
                      borderRadius: BorderRadius.circular(6),
                      border: Border.all(
                        color: tokens.border.withValues(alpha: 0.7),
                        width: 0.7,
                      ),
                    ),
                    child: Icon(
                      Icons.arrow_upward_rounded,
                      size: 14,
                      color: loading ? tokens.textMuted : tokens.textPrimary,
                    ),
                  ),
                ),
              ),
            ),
          Expanded(
            child: Text(
              pathDisplay,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                fontSize: 11.5,
                color: tokens.textMuted,
                fontFamily: 'monospace',
              ),
            ),
          ),
          if (itemCount != null)
            Padding(
              padding: const EdgeInsets.only(left: 6),
              child: Text(
                '$itemCount',
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  fontSize: 10.5,
                  color: tokens.textMuted,
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// 目录条目超限截断提示条（紧凑样式）。
class CompactFileTruncatedBanner extends StatelessWidget {
  const CompactFileTruncatedBanner({
    super.key,
    required this.totalCount,
    required this.visibleCount,
  });

  final int totalCount;
  final int visibleCount;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      margin: const EdgeInsets.fromLTRB(12, 0, 12, 4),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: tokens.warning.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(
        context.tr(
          '当前目录条目较多（共 $totalCount 项），仅展示前 $visibleCount 项。',
        ),
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          fontSize: 11,
          color: tokens.warning,
        ),
      ),
    );
  }
}

/// 紧凑文件/目录行：目录仅展示进入箭头，文件展示类型图标、元信息与小尺寸下载按钮。
class CompactFileEntryTile extends StatelessWidget {
  const CompactFileEntryTile({
    super.key,
    required this.label,
    required this.isDirectory,
    required this.isImage,
    required this.isTextPreviewable,
    required this.onTap,
    this.subtitle,
    this.downloadButtonKey,
    this.onDownload,
    this.downloadState = const CompactDownloadVisualState.idle(),
    this.onOpenDownloaded,
  });

  final String label;
  final bool isDirectory;
  final bool isImage;
  final bool isTextPreviewable;
  final VoidCallback onTap;
  final String? subtitle;
  final Key? downloadButtonKey;
  final VoidCallback? onDownload;
  final CompactDownloadVisualState downloadState;
  final VoidCallback? onOpenDownloaded;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final IconData iconData;
    if (isDirectory) {
      iconData = Icons.folder_rounded;
    } else if (isImage) {
      iconData = Icons.image_outlined;
    } else if (isTextPreviewable) {
      iconData = Icons.description_outlined;
    } else {
      iconData = Icons.insert_drive_file_outlined;
    }

    final hasSubtitle = !isDirectory && subtitle != null && subtitle!.isNotEmpty;

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(6),
      child: Padding(
        padding: EdgeInsets.symmetric(
          horizontal: 8,
          vertical: hasSubtitle ? 5 : 7,
        ),
        child: Row(
          children: [
            SizedBox(
              width: 22,
              child: Icon(
                iconData,
                size: 17,
                color: isDirectory ? tokens.primary : tokens.textSecondary,
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      fontSize: 13,
                      height: 1.25,
                      fontWeight: isDirectory
                          ? FontWeight.w500
                          : FontWeight.w400,
                      color: tokens.textPrimary,
                    ),
                  ),
                  if (hasSubtitle) ...[
                    const SizedBox(height: 1),
                    Text(
                      subtitle!,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        fontSize: 11,
                        height: 1.2,
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(width: 4),
            if (isDirectory)
              Icon(
                Icons.chevron_right_rounded,
                size: 17,
                color: tokens.textMuted,
              )
            else
              MorphingDownloadIcon(
                buttonKey: downloadButtonKey,
                state: downloadState,
                onTap: onDownload,
                onOpenSaved: onOpenDownloaded ?? onTap,
              ),
          ],
        ),
      ),
    );
  }
}

/// 紧凑文件浏览器通用空态与异常重试容器。
class CompactFileListStateView extends StatelessWidget {
  const CompactFileListStateView.loading({super.key})
    : isLoading = true,
      error = null,
      onRetry = null,
      onRefresh = null;

  const CompactFileListStateView.error({
    super.key,
    required this.error,
    required this.onRetry,
  }) : isLoading = false,
       onRefresh = null;

  const CompactFileListStateView.empty({
    super.key,
    required this.onRefresh,
  }) : isLoading = false,
       error = null,
       onRetry = null;

  final bool isLoading;
  final String? error;
  final VoidCallback? onRetry;
  final Future<void> Function()? onRefresh;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    if (isLoading) {
      return const Center(
        child: SizedBox(
          width: 24,
          height: 24,
          child: CircularProgressIndicator(strokeWidth: 2.2),
        ),
      );
    }
    if (error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                error!,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 10),
              FilledButton(
                onPressed: onRetry,
                style: FilledButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                ),
                child: Text(context.tr('重试')),
              ),
            ],
          ),
        ),
      );
    }
    return RefreshIndicator(
      onRefresh: onRefresh ?? () async {},
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        children: [
          const SizedBox(height: 72),
          Icon(
            Icons.folder_open_rounded,
            size: 34,
            color: tokens.textMuted,
          ),
          const SizedBox(height: 8),
          Text(
            context.tr('当前目录暂无文件'),
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: tokens.textMuted,
            ),
          ),
        ],
      ),
    );
  }
}

/// 格式化紧凑时间戳（MM/dd HH:mm）。
String formatCompactFileDate(String? iso) {
  if (iso == null || iso.trim().isEmpty) return '';
  final dt = DateTime.tryParse(iso.trim())?.toLocal();
  if (dt == null) return '';
  final mo = dt.month.toString().padLeft(2, '0');
  final day = dt.day.toString().padLeft(2, '0');
  final hh = dt.hour.toString().padLeft(2, '0');
  final mm = dt.minute.toString().padLeft(2, '0');
  return '$mo/$day $hh:$mm';
}
