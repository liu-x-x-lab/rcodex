import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../l10n/domains/session_text.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/running_mascot_indicator.dart';

class SessionListLoadingView extends StatelessWidget {
  const SessionListLoadingView({super.key});

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final tokens = context.appThemeTokens;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(
            color: tokens.surfaceSoft,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Row(
            children: [
              const RunningMascotIndicator(size: 44),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      context.tr('正在加载任务'),
                      style: textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      context.tr('请稍等。'),
                      style: textTheme.bodyMedium?.copyWith(height: 1.4),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        const SessionCardSkeleton(),
        const SessionCardSkeleton(),
        const SessionCardSkeleton(),
      ],
    );
  }
}

class SessionCardSkeleton extends StatelessWidget {
  const SessionCardSkeleton({super.key});

  @override
  Widget build(BuildContext context) {
    final surfaceColor = Theme.of(context).colorScheme.surfaceContainerHigh;

    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Padding(
        padding: const EdgeInsets.all(4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Container(
                    height: 18,
                    decoration: BoxDecoration(
                      color: surfaceColor,
                      borderRadius: BorderRadius.circular(999),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Container(
                  width: 74,
                  height: 28,
                  decoration: BoxDecoration(
                    color: surfaceColor,
                    borderRadius: BorderRadius.circular(999),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),
            Container(
              width: double.infinity,
              height: 14,
              decoration: BoxDecoration(
                color: surfaceColor,
                borderRadius: BorderRadius.circular(999),
              ),
            ),
            const SizedBox(height: 10),
            FractionallySizedBox(
              widthFactor: 0.76,
              child: Container(
                height: 14,
                decoration: BoxDecoration(
                  color: surfaceColor,
                  borderRadius: BorderRadius.circular(999),
                ),
              ),
            ),
            const SizedBox(height: 14),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: List.generate(
                3,
                (index) => Container(
                  width: 72 + (index * 18),
                  height: 30,
                  decoration: BoxDecoration(
                    color: surfaceColor,
                    borderRadius: BorderRadius.circular(999),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class HiddenSessionSectionHeader extends StatelessWidget {
  const HiddenSessionSectionHeader({
    super.key,
    required this.count,
    required this.hasMore,
    required this.expanded,
    required this.managementMode,
    required this.selectedCount,
    required this.allSelected,
    required this.canManage,
    required this.onManage,
    required this.onCloseManagement,
    required this.onToggleAll,
    required this.onToggleExpanded,
  });

  final int count;
  final bool hasMore;
  final bool expanded;
  final bool managementMode;
  final int selectedCount;
  final bool allSelected;
  final bool canManage;
  final VoidCallback onManage;
  final VoidCallback onCloseManagement;
  final VoidCallback onToggleAll;
  final VoidCallback onToggleExpanded;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.only(top: 4, bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (managementMode)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(
                children: [
                  IconButton(
                    key: const ValueKey('hidden-session-management-close'),
                    tooltip: context.tr('关闭管理'),
                    visualDensity: VisualDensity.compact,
                    onPressed: onCloseManagement,
                    icon: const Icon(Icons.close_rounded),
                  ),
                  const SizedBox(width: 2),
                  Expanded(
                    child: Text(
                      SessionText.hiddenSelectedCount(selectedCount),
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  TextButton(
                    key: const ValueKey('hidden-session-management-select-all'),
                    onPressed: canManage ? onToggleAll : null,
                    child: Text(context.tr(allSelected ? '取消全选' : '全选')),
                  ),
                ],
              ),
            )
          else
            Row(
              children: [
                Expanded(
                  child: InkWell(
                    borderRadius: BorderRadius.circular(8),
                    onTap: onToggleExpanded,
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            SessionText.hiddenTasksLoaded(count, hasMore: hasMore),
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                          const SizedBox(height: 4),
                          Text(
                            context.tr('较久的任务可以先收起；需要时可恢复或彻底删除。'),
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                TextButton(
                  key: const ValueKey('hidden-session-management-open'),
                  onPressed: canManage ? onManage : null,
                  child: Text(context.tr('管理')),
                ),
                IconButton(
                  tooltip: context.tr(expanded ? '收起隐藏任务' : '展开隐藏任务'),
                  visualDensity: VisualDensity.compact,
                  onPressed: onToggleExpanded,
                  icon: Icon(
                    expanded
                        ? Icons.keyboard_arrow_up_rounded
                        : Icons.keyboard_arrow_down_rounded,
                    color: tokens.textMuted,
                  ),
                ),
              ],
            ),
        ],
      ),
    );
  }
}

class HiddenSessionTypeHeader extends StatelessWidget {
  const HiddenSessionTypeHeader({
    super.key,
    required this.icon,
    required this.title,
  });

  final IconData icon;
  final String title;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        children: [
          Icon(icon, size: 16, color: tokens.textMuted),
          const SizedBox(width: 7),
          Text(
            title,
            style: Theme.of(context).textTheme.labelLarge?.copyWith(
              color: tokens.textMuted,
              fontWeight: FontWeight.w700,
            ),
          ),
        ],
      ),
    );
  }
}
