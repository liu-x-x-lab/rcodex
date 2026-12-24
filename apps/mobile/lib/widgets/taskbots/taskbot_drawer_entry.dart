import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../l10n/domains/bot_memory_text.dart';
import '../../theme/app_settings_style.dart';
import '../../theme/app_theme_tokens.dart';

/// 侧栏一级「小助手」入口，与会话分区同级，展示数量及待确认/运行中提示。
class TaskBotDrawerEntry extends StatelessWidget {
  const TaskBotDrawerEntry({
    super.key,
    required this.botCount,
    required this.awaitingConfirmationCount,
    required this.activeTaskCount,
    required this.loading,
    required this.onTap,
  });

  final int botCount;
  final int awaitingConfirmationCount;
  final int activeTaskCount;
  final bool loading;
  final VoidCallback onTap;

  String _subtitle(BuildContext context) {
    if (loading && botCount == 0) {
      return context.tr('正在加载智能体…');
    }
    if (botCount == 0) {
      return context.tr('查看和管理所有智能体');
    }
    final parts = <String>[BotMemoryText.agentCount(botCount)];
    if (awaitingConfirmationCount > 0) {
      parts.add('$awaitingConfirmationCount ${context.tr('待确认')}');
    } else if (activeTaskCount > 0) {
      parts.add('$activeTaskCount ${context.tr('运行中')}');
    }
    return parts.join(' · ');
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final hasPending = awaitingConfirmationCount > 0;
    final hasRunning = activeTaskCount > 0;

    return Material(
      key: const ValueKey('drawer-taskbots-entry'),
      color: tokens.surfaceSoft,
      borderRadius: AppSettingsStyle.controlRadius,
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        borderRadius: AppSettingsStyle.controlRadius,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
          child: Row(
            children: [
              Container(
                width: 32,
                height: 32,
                decoration: BoxDecoration(
                  color: tokens.primary.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(9),
                ),
                alignment: Alignment.center,
                child: Icon(
                  Icons.smart_toy_rounded,
                  size: 19,
                  color: tokens.primary,
                ),
              ),
              const SizedBox(width: 11),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Flexible(
                          child: Text(
                            context.tr('智能体'),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.titleSmall
                                ?.copyWith(fontWeight: FontWeight.w700),
                          ),
                        ),
                        if (hasPending) ...[
                          const SizedBox(width: 6),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 1,
                            ),
                            decoration: BoxDecoration(
                              color: tokens.warning.withValues(alpha: 0.18),
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              '$awaitingConfirmationCount',
                              style: Theme.of(context).textTheme.labelSmall
                                  ?.copyWith(
                                    color: tokens.warning,
                                    fontWeight: FontWeight.w700,
                                  ),
                            ),
                          ),
                        ] else if (hasRunning) ...[
                          const SizedBox(width: 6),
                          Container(
                            width: 7,
                            height: 7,
                            decoration: BoxDecoration(
                              color: tokens.primary,
                              shape: BoxShape.circle,
                            ),
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 2),
                    Text(
                      _subtitle(context),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 4),
              Icon(Icons.chevron_right_rounded, color: tokens.textMuted),
            ],
          ),
        ),
      ),
    );
  }
}
