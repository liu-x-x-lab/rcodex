import 'package:flutter/material.dart';

import '../../theme/app_settings_style.dart';
import '../../theme/app_theme_tokens.dart';
import '../chat_message_region.dart';

/// 小助手列表加载骨架屏。
class TaskBotListSkeleton extends StatelessWidget {
  const TaskBotListSkeleton({super.key, this.itemCount = 5});

  final int itemCount;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return PulseSkeleton(
      child: ListView.separated(
        key: const ValueKey('taskbots-list-skeleton'),
        physics: const NeverScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        itemCount: itemCount,
        separatorBuilder: (_, _) => const SizedBox(height: 10),
        itemBuilder: (context, index) {
          return Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: AppSettingsStyle.controlRadius,
            ),
            child: Row(
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    color: tokens.textMuted.withValues(alpha: 0.16),
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      SkeletonBar(
                        widthFactor: index.isEven ? 0.52 : 0.66,
                        height: 12,
                      ),
                      const SizedBox(height: 8),
                      const SkeletonBar(widthFactor: 0.84, height: 9),
                      const SizedBox(height: 6),
                      const SkeletonBar(widthFactor: 0.42, height: 9),
                    ],
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}
