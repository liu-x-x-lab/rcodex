import 'dart:async';

import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../theme/app_motion.dart';

class OlderEventsLoadHeader extends StatelessWidget {
  const OlderEventsLoadHeader({
    super.key,
    required this.loading,
    required this.hasMore,
    required this.hasLoaded,
    this.onLoadOlderEvents,
  });

  final bool loading;
  final bool hasMore;
  final bool hasLoaded;
  final Future<void> Function()? onLoadOlderEvents;

  @override
  Widget build(BuildContext context) {
    if (!loading && !hasMore && !hasLoaded) {
      // 历史分页状态未知时也占同样高度，避免首页结果到达后正文整体下移。
      return const SizedBox(height: 44);
    }
    final colorScheme = Theme.of(context).colorScheme;
    final state = loading
        ? const SizedBox(
            key: ValueKey('older-events-loading-placeholder'),
            width: 36,
            height: 36,
          )
        : hasMore
        ? _buildAction(
            context,
            stateKey: const ValueKey('older-events-idle-state'),
            label: context.tr('轻触或下拉，回看更早消息'),
            icon: Container(
              key: const ValueKey('older-events-idle-icon'),
              width: 32,
              height: 32,
              decoration: BoxDecoration(
                color: colorScheme.primary.withValues(alpha: 0.08),
                shape: BoxShape.circle,
              ),
              child: Icon(
                Icons.history_rounded,
                size: 19,
                color: colorScheme.primary.withValues(alpha: 0.82),
              ),
            ),
            textColor: colorScheme.onSurfaceVariant.withValues(alpha: 0.68),
          )
        : Semantics(
            key: const ValueKey('older-events-complete-state'),
            label: context.tr('已到最早消息'),
            excludeSemantics: true,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  Icons.done_rounded,
                  key: const ValueKey('older-events-complete-icon'),
                  size: 17,
                  color: colorScheme.onSurfaceVariant.withValues(alpha: 0.42),
                ),
                const SizedBox(width: 6),
                Text(
                  context.tr('已到最早消息'),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    fontSize: 12,
                    fontWeight: FontWeight.w400,
                    color: colorScheme.onSurfaceVariant.withValues(alpha: 0.48),
                  ),
                ),
              ],
            ),
          );
    return SizedBox(
      height: 44,
      child: Center(
        child: AnimatedSwitcher(
          duration: const Duration(milliseconds: 140),
          child: state,
        ),
      ),
    );
  }

  Widget _buildAction(
    BuildContext context, {
    required Key stateKey,
    required String label,
    required Widget icon,
    required Color textColor,
  }) {
    // 点击和下拉共用页面层的单飞入口，组件本身不维护第二套加载状态。
    final callback = onLoadOlderEvents;
    return Semantics(
      key: stateKey,
      button: true,
      enabled: callback != null,
      label: label,
      excludeSemantics: true,
      child: Material(
        type: MaterialType.transparency,
        child: InkWell(
          key: const ValueKey('older-events-action'),
          onTap: callback == null ? null : () => unawaited(callback()),
          borderRadius: BorderRadius.circular(22),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  icon,
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w500,
                        color: textColor,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 固定在消息视口顶部，避免历史前插后的滚动锚点把加载状态一起移出屏幕。
class OlderEventsLoadingIndicator extends StatelessWidget {
  const OlderEventsLoadingIndicator({super.key, this.label = '正在加载更早消息…'});

  final String label;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Semantics(
      label: context.tr(label),
      liveRegion: true,
      excludeSemantics: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            key: const ValueKey('older-events-loading-spinner'),
            width: 36,
            height: 36,
            decoration: BoxDecoration(
              color: colorScheme.surfaceContainerHighest.withValues(
                alpha: 0.94,
              ),
              shape: BoxShape.circle,
              boxShadow: [
                BoxShadow(
                  color: colorScheme.shadow.withValues(alpha: 0.10),
                  blurRadius: 10,
                  offset: const Offset(0, 3),
                ),
              ],
            ),
            child: Center(
              child: SizedBox(
                key: const ValueKey('older-events-loading-ring'),
                width: 22,
                height: 22,
                child: CircularProgressIndicator(
                  value: AppMotion.isReduced(context) ? 0.75 : null,
                  strokeWidth: 2,
                  color: colorScheme.primary,
                  backgroundColor: colorScheme.primary.withValues(alpha: 0.16),
                ),
              ),
            ),
          ),
          const SizedBox(width: 7),
          Flexible(
            child: Text(
              context.tr(label),
              key: const ValueKey('older-events-loading-label'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                // 圆环承担主要反馈，文字只提供低对比度的辅助说明。
                fontSize: 12,
                fontWeight: FontWeight.w400,
                color: colorScheme.onSurfaceVariant.withValues(alpha: 0.52),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
