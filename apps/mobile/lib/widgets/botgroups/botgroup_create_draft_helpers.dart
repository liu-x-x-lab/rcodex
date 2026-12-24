import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../theme/app_theme_tokens.dart';

export '../../features/botgroups/state/botgroup_create_drafts.dart';

/// 无启用模型顶部警告横幅（AI 创建与含新建成员的模板模式共用）。
class BotGroupNoModelBanner extends StatelessWidget {
  const BotGroupNoModelBanner({super.key});

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: tokens.warningSoft,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: tokens.warning.withValues(alpha: 0.35),
          width: 0.8,
        ),
      ),
      child: Row(
        children: [
          Icon(Icons.info_outline_rounded, size: 17, color: tokens.warning),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              context.tr('请先在模型配置中启用至少一个模型'),
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.warning,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// 轻量化双态分段胶囊（用于「隔离工作树 / 直改主目录」及「优先复用 / 全部新建」）。
class BotGroupMiniSegmentedPill<T> extends StatelessWidget {
  const BotGroupMiniSegmentedPill({
    super.key,
    required this.value,
    required this.options,
    required this.onChanged,
    this.disabled = false,
    this.onHighlightCard = false,
  });

  final T value;
  final List<({T value, String label, Key? key})> options;
  final ValueChanged<T> onChanged;
  final bool disabled;
  final bool onHighlightCard;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: onHighlightCard ? tokens.surface : tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final item in options)
            Flexible(
              child: GestureDetector(
                key: item.key,
                behavior: HitTestBehavior.opaque,
                onTap: disabled ? null : () => onChanged(item.value),
                child: AnimatedContainer(
                  duration: MediaQuery.disableAnimationsOf(context)
                      ? Duration.zero
                      : const Duration(milliseconds: 140),
                  height: 30,
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: value == item.value
                        ? (onHighlightCard
                              ? tokens.primarySoft
                              : tokens.surfaceRaised)
                        : Colors.transparent,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    item.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      fontWeight: value == item.value
                          ? FontWeight.w600
                          : FontWeight.w500,
                      color: value == item.value
                          ? (onHighlightCard
                                ? tokens.primary
                                : tokens.textPrimary)
                          : tokens.textMuted,
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// 绑定项目目录后浮现的「隔离工作树 / 直改主目录」双态选择条。
class BotGroupWorktreeToggleRow extends StatelessWidget {
  const BotGroupWorktreeToggleRow({
    super.key,
    required this.worktreeMode,
    required this.onChanged,
    this.disabled = false,
    this.onHighlightCard = false,
  });

  final String worktreeMode;
  final ValueChanged<String> onChanged;
  final bool disabled;
  final bool onHighlightCard;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
      decoration: BoxDecoration(
        color: onHighlightCard ? tokens.surface : tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              context.tr('变更策略'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                color: tokens.textSecondary,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
          const SizedBox(width: 8),
          BotGroupMiniSegmentedPill<String>(
            value: worktreeMode,
            disabled: disabled,
            onHighlightCard: onHighlightCard,
            options: [
              (
                value: 'isolated',
                label: context.tr('隔离工作树'),
                key: const ValueKey('botgroup-worktree-isolated'),
              ),
              (
                value: 'direct',
                label: context.tr('直改主目录'),
                key: const ValueKey('botgroup-worktree-direct'),
              ),
            ],
            onChanged: onChanged,
          ),
        ],
      ),
    );
  }
}

enum BotGroupBadgeTone { lead, reuse, create, neutral }

/// 零边框语义短标签（负责人 / 复用 / 将新建 / 可改文件 / 仅协作 / 官方 / 自定义）。
class BotGroupSemanticBadge extends StatelessWidget {
  const BotGroupSemanticBadge({
    super.key,
    required this.label,
    this.tone = BotGroupBadgeTone.neutral,
  });

  final String label;
  final BotGroupBadgeTone tone;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final (Color bg, Color fg) = switch (tone) {
      BotGroupBadgeTone.lead => (tokens.primary, tokens.surface),
      BotGroupBadgeTone.reuse => (
        tokens.success.withValues(alpha: 0.14),
        tokens.success,
      ),
      BotGroupBadgeTone.create => (tokens.primarySoft, tokens.primary),
      BotGroupBadgeTone.neutral => (tokens.surfaceRaised, tokens.textMuted),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: fg,
          fontWeight: FontWeight.w600,
          fontSize: 10.5,
        ),
      ),
    );
  }
}

/// 紧凑单行开关项（无废话副标题）。
class BotGroupCompactSwitchRow extends StatelessWidget {
  const BotGroupCompactSwitchRow({
    super.key,
    required this.icon,
    required this.label,
    required this.value,
    required this.onChanged,
    this.switchKey,
    this.disabled = false,
  });

  final IconData icon;
  final String label;
  final bool value;
  final ValueChanged<bool> onChanged;
  final Key? switchKey;
  final bool disabled;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Material(
      color: tokens.surfaceSoft,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: disabled ? null : () => onChanged(!value),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: tokens.border.withValues(alpha: 0.72),
              width: 0.8,
            ),
          ),
          child: Row(
            children: [
              Icon(icon, size: 17, color: tokens.textSecondary),
              const SizedBox(width: 9),
              Expanded(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: tokens.textPrimary,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
              Switch.adaptive(
                key: switchKey,
                value: value,
                onChanged: disabled ? null : onChanged,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
