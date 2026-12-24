import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/taskbot.dart';
import '../../../theme/app_floating_style.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../state/taskbot_avatar_state_resolver.dart';
import 'taskbot_avatar_ring_tokens.dart';
import 'taskbot_companion_avatar.dart';

/// 空对话首屏 `EmptyHero 96dp` 主角视图，避开顶栏双头像重复。
class TaskBotEmptyHero extends StatelessWidget {
  const TaskBotEmptyHero({
    super.key,
    required this.bot,
    required this.avatarStateKey,
  });

  final TaskBotModel bot;
  final String avatarStateKey;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final style = TaskBotAvatarRingStyle.resolve(tokens, avatarStateKey);
    final stateLabel = context.tr(
      taskBotAvatarStateLabels[avatarStateKey] ?? '待机中',
    );
    final desc = bot.description.trim();

    return Padding(
      key: const ValueKey('taskbot-empty-intro'),
      padding: const EdgeInsets.only(top: 56, left: 24, right: 24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          TaskBotCompanionAvatar(
            avatar: bot.avatar,
            stateKey: avatarStateKey,
            size: 96,
            wavyPetal: true,
            strokeWidth: 2.6,
          ),
          const SizedBox(height: 14),
          Text(
            bot.name,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
              fontSize: 19,
              fontWeight: FontWeight.w700,
              letterSpacing: -0.2,
              color: tokens.textPrimary,
            ),
          ),
          const SizedBox(height: 8),
          DecoratedBox(
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(999),
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 4),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 6,
                    height: 6,
                    decoration: BoxDecoration(
                      color: style.ring,
                      shape: BoxShape.circle,
                    ),
                  ),
                  const SizedBox(width: 6),
                  Text(
                    stateLabel,
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      fontSize: 12,
                      fontWeight: FontWeight.w500,
                      color: tokens.textSecondary,
                    ),
                  ),
                ],
              ),
            ),
          ),
          if (desc.isNotEmpty) ...[
            const SizedBox(height: 10),
            Text(
              desc,
              textAlign: TextAlign.center,
              maxLines: 3,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: tokens.textSecondary),
            ),
          ],
        ],
      ),
    );
  }
}

/// Spotlight 放大聚焦浮层（零 `BackdropFilter` 静态淡幕 + 弹性 128dp 头像 + 状态浮卡）。
class TaskBotSpotlightOverlay extends StatelessWidget {
  const TaskBotSpotlightOverlay({
    super.key,
    required this.bot,
    required this.avatarStateKey,
    required this.stateDetail,
    required this.canScrollToTop,
    required this.onDismiss,
    required this.onScrollToTop,
    required this.onOpenAvatarPicker,
    this.onOpenAvatarStates,
  });

  final TaskBotModel bot;
  final String avatarStateKey;
  final String? stateDetail;
  final bool canScrollToTop;
  final VoidCallback onDismiss;
  final VoidCallback onScrollToTop;
  final VoidCallback onOpenAvatarPicker;
  final VoidCallback? onOpenAvatarStates;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark =
        ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
        Brightness.dark;
    final media = MediaQuery.of(context);
    final screenWidth = media.size.width;
    final safeTop = media.padding.top;
    final avatarSize = math.min(128.0, screenWidth * 0.36);
    final cardWidth = math.min(308.0, screenWidth - 32.0);
    final style = TaskBotAvatarRingStyle.resolve(tokens, avatarStateKey);
    final stateLabel = context.tr(
      taskBotAvatarStateLabels[avatarStateKey] ?? '待机中',
    );
    final detail = stateDetail?.trim();
    final stateText = (detail != null && detail.isNotEmpty)
        ? '$stateLabel · ${context.tr(detail)}'
        : stateLabel;
    final workspaceTail = bot.workspacePath?.trim().isNotEmpty == true
        ? bot.workspacePath!
              .trim()
              .split('/')
              .where((s) => s.isNotEmpty)
              .lastOrNull
        : null;
    final metaParts = <String>[
      if (bot.model?.trim().isNotEmpty == true) bot.model!.trim(),
      if (workspaceTail != null && workspaceTail.isNotEmpty) workspaceTail,
    ];
    final actionBg = isDark
        ? Color.lerp(tokens.surface, tokens.primary, 0.08)!
        : tokens.surfaceSoft;
    final dur = AppMotion.resolve(context, AppMotion.bouncyDuration);
    final curve = AppMotion.isReduced(context)
        ? Curves.easeOut
        : AppMotion.bouncyCurve;

    return Stack(
      key: const ValueKey('taskbot-spotlight-overlay'),
      fit: StackFit.expand,
      children: [
        GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onDismiss,
          child: ColoredBox(
            color: isDark
                ? Colors.black.withValues(alpha: 0.56)
                : const Color(0xFF141413).withValues(alpha: 0.28),
          ),
        ),
        Positioned(
          top: safeTop + 56,
          left: 0,
          right: 0,
          child: SingleChildScrollView(
            padding: const EdgeInsets.only(bottom: 24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                GestureDetector(
                  key: const ValueKey('taskbot-spotlight-avatar'),
                  onTap: onDismiss,
                  child: TweenAnimationBuilder<double>(
                    tween: Tween<double>(begin: 0.50, end: 1.0),
                    duration: dur,
                    curve: curve,
                    builder: (context, scale, child) =>
                        Transform.scale(scale: scale, child: child),
                    child: TaskBotCompanionAvatar(
                      avatar: bot.avatar,
                      stateKey: avatarStateKey,
                      size: avatarSize,
                      wavyPetal: true,
                      strokeWidth: 3.0,
                    ),
                  ),
                ),
                const SizedBox(height: 22),
                TweenAnimationBuilder<double>(
                  tween: Tween<double>(begin: 0.0, end: 1.0),
                  duration: AppMotion.resolve(
                    context,
                    const Duration(milliseconds: 220),
                  ),
                  curve: AppMotion.enterCurve,
                  builder: (context, t, child) => Opacity(
                    opacity: t.clamp(0.0, 1.0),
                    child: Transform.translate(
                      offset: Offset(0, 10 * (1 - t)),
                      child: child,
                    ),
                  ),
                  child: GestureDetector(
                    onTap: () {},
                    child: Container(
                      key: const ValueKey('taskbot-spotlight-card'),
                      width: cardWidth,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 18,
                        vertical: 16,
                      ),
                      decoration: AppFloatingStyle.panel(tokens),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            bot.name,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            textAlign: TextAlign.center,
                            style: Theme.of(context).textTheme.titleMedium
                                ?.copyWith(
                                  fontSize: 16,
                                  fontWeight: FontWeight.w600,
                                  height: 1.3,
                                  color: tokens.textPrimary,
                                ),
                          ),
                          const SizedBox(height: 6),
                          DecoratedBox(
                            decoration: BoxDecoration(
                              color: tokens.surfaceSoft,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 4,
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Container(
                                    width: 6,
                                    height: 6,
                                    decoration: BoxDecoration(
                                      color: style.ring,
                                      shape: BoxShape.circle,
                                    ),
                                  ),
                                  const SizedBox(width: 6),
                                  Flexible(
                                    child: Text(
                                      stateText,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: Theme.of(context)
                                          .textTheme
                                          .labelMedium
                                          ?.copyWith(
                                            fontSize: 12,
                                            fontWeight: FontWeight.w500,
                                            color: tokens.textSecondary,
                                          ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                          if (metaParts.isNotEmpty) ...[
                            const SizedBox(height: 8),
                            Text(
                              metaParts.join(' · '),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              textAlign: TextAlign.center,
                              style: Theme.of(context).textTheme.bodySmall
                                  ?.copyWith(
                                    fontSize: 12,
                                    color: tokens.textSecondary,
                                    fontFeatures: const [
                                      FontFeature.tabularFigures(),
                                    ],
                                  ),
                            ),
                          ],
                          const SizedBox(height: 14),
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            alignment: WrapAlignment.center,
                            children: [
                              _SpotlightActionPill(
                                buttonKey: const ValueKey(
                                  'taskbot-spotlight-scroll-top',
                                ),
                                icon: Icons.vertical_align_top_rounded,
                                label: context.tr('回顶部'),
                                background: actionBg,
                                foreground: tokens.textPrimary,
                                enabled: canScrollToTop,
                                onTap: () {
                                  onDismiss();
                                  onScrollToTop();
                                },
                              ),
                              _SpotlightActionPill(
                                buttonKey: const ValueKey(
                                  'taskbot-spotlight-change-avatar',
                                ),
                                icon: Icons.face_retouching_natural_rounded,
                                label: context.tr('换头像'),
                                background: actionBg,
                                foreground: tokens.textPrimary,
                                enabled: true,
                                onTap: () {
                                  onDismiss();
                                  onOpenAvatarPicker();
                                },
                              ),
                              if (onOpenAvatarStates != null)
                                _SpotlightActionPill(
                                  buttonKey: const ValueKey(
                                    'taskbot-spotlight-avatar-states',
                                  ),
                                  icon: Icons.auto_awesome_outlined,
                                  label: context.tr('状态图'),
                                  background: actionBg,
                                  foreground: tokens.textPrimary,
                                  enabled: true,
                                  onTap: () {
                                    onDismiss();
                                    onOpenAvatarStates!();
                                  },
                                ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class _SpotlightActionPill extends StatelessWidget {
  const _SpotlightActionPill({
    this.buttonKey,
    required this.icon,
    required this.label,
    required this.background,
    required this.foreground,
    required this.enabled,
    required this.onTap,
  });

  final Key? buttonKey;
  final IconData icon;
  final String label;
  final Color background;
  final Color foreground;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Opacity(
      opacity: enabled ? 1.0 : 0.42,
      child: Material(
        color: background,
        borderRadius: BorderRadius.circular(999),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          key: buttonKey,
          onTap: enabled ? onTap : null,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(icon, size: 17, color: foreground),
                  const SizedBox(width: 6),
                  Text(
                    label,
                    maxLines: 1,
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: foreground,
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
