import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../theme/app_floating_style.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import 'app_floating_bottom_bar.dart';

class SessionDrawerActionBar extends StatelessWidget {
  const SessionDrawerActionBar({
    super.key,
    required this.onCreate,
    this.creating = false,
    this.onImport,
    required this.onSettings,
    this.importing = false,
    this.primaryLabel,
    this.primaryButtonKey,
    this.showPrimaryButton = true,
    this.showImportButton = true,
  });

  final VoidCallback onCreate;
  final bool creating;
  final VoidCallback? onImport;
  final VoidCallback onSettings;
  final bool importing;
  final String? primaryLabel;
  final Key? primaryButtonKey;
  final bool showPrimaryButton;
  final bool showImportButton;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final colorScheme = Theme.of(context).colorScheme;
    final isDark =
        ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
        Brightness.dark;
    final primaryShadowAlpha = isDark ? 0.30 : 0.10;
    final secondaryShadowAlpha = isDark ? 0.18 : 0.06;
    final primaryBackground = isDark
        ? Color.lerp(tokens.surfaceRaised, Colors.white, 0.08)!
        : tokens.primary;
    final primaryForeground = isDark
        ? tokens.textPrimary
        : colorScheme.onPrimary;
    final primarySide = isDark
        ? BorderSide(color: Colors.white.withValues(alpha: 0.14), width: 0.6)
        : BorderSide.none;
    final effectiveLabel = primaryLabel ?? context.tr('新会话');
    final effectivePrimaryKey =
        primaryButtonKey ?? const ValueKey('session-drawer-create-session');

    return AppFloatingBottomBar(
      key: const ValueKey('session-drawer-primary-actions'),
      child: Row(
        children: [
          if (showPrimaryButton)
            // 主 CTA 占满左侧余宽；暗色主题采用克制暗玻璃胶囊避免大白条刺眼抢焦。
            Expanded(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(AppLayoutTokens.radiusPill),
                  boxShadow: [
                    BoxShadow(
                      color: isDark
                          ? Colors.black.withValues(alpha: primaryShadowAlpha)
                          : tokens.shadow.withValues(alpha: primaryShadowAlpha),
                      blurRadius: 12,
                      offset: const Offset(0, 3),
                    ),
                  ],
                ),
                child: FilledButton(
                  key: effectivePrimaryKey,
                  onPressed: creating ? null : onCreate,
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(
                      AppFloatingStyle.controlHeight,
                    ),
                    backgroundColor: primaryBackground,
                    foregroundColor: primaryForeground,
                    disabledBackgroundColor: tokens.surfaceSoft,
                    disabledForegroundColor: tokens.textMuted,
                    overlayColor: primaryForeground,
                    elevation: 0,
                    side: primarySide,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 10,
                    ),
                    shape: AppFloatingStyle.actionShape,
                  ),
                  child: AnimatedSwitcher(
                    duration: AppMotion.resolve(
                      context,
                      const Duration(milliseconds: 140),
                    ),
                    child: Row(
                      key: ValueKey<String>(effectiveLabel),
                      mainAxisAlignment: MainAxisAlignment.center,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (creating)
                          SizedBox.square(
                            dimension: 16,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: tokens.textMuted,
                            ),
                          )
                        else
                          const Icon(Icons.add_rounded, size: 20),
                        const SizedBox(width: 6),
                        Flexible(
                          child: Text(
                            effectiveLabel,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.labelLarge
                                ?.copyWith(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w600,
                                  color: creating
                                      ? tokens.textMuted
                                      : primaryForeground,
                                ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            )
          else
            const Spacer(),
          if (showImportButton && onImport != null) ...[
            const SizedBox(width: 8),
            _FooterIcon(
              actionKey: const ValueKey('session-drawer-import'),
              tooltip: context.tr('导入已有会话'),
              onPressed: importing ? null : onImport,
              isDark: isDark,
              shadowAlpha: secondaryShadowAlpha,
              icon: importing
                  ? const SizedBox.square(
                      dimension: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.input_rounded, size: 21),
            ),
          ],
          const SizedBox(width: 8),
          _FooterIcon(
            actionKey: const ValueKey('session-drawer-settings'),
            tooltip: context.tr('设置'),
            onPressed: onSettings,
            isDark: isDark,
            shadowAlpha: secondaryShadowAlpha,
            icon: const Icon(Icons.settings_outlined, size: 21),
          ),
        ],
      ),
    );
  }
}

class _FooterIcon extends StatelessWidget {
  const _FooterIcon({
    required this.actionKey,
    required this.tooltip,
    required this.onPressed,
    required this.isDark,
    required this.shadowAlpha,
    required this.icon,
  });

  final Key actionKey;
  final String tooltip;
  final VoidCallback? onPressed;
  final bool isDark;
  final double shadowAlpha;
  final Widget icon;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return DecoratedBox(
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        border: isDark
            ? Border.all(color: tokens.border.withValues(alpha: 0.65))
            : null,
        boxShadow: [
          BoxShadow(
            color: tokens.shadow.withValues(alpha: shadowAlpha),
            blurRadius: 12,
            offset: const Offset(0, 3),
          ),
        ],
      ),
      child: IconButton(
        key: actionKey,
        tooltip: tooltip,
        onPressed: onPressed,
        icon: icon,
        style: IconButton.styleFrom(
          minimumSize: const Size.square(AppFloatingStyle.controlHeight),
          maximumSize: const Size.square(AppFloatingStyle.controlHeight),
          padding: EdgeInsets.zero,
          foregroundColor: tokens.textSecondary,
          backgroundColor: tokens.surface,
          disabledForegroundColor: tokens.textMuted,
          disabledBackgroundColor: tokens.surfaceSoft,
          overlayColor: tokens.primary,
          elevation: 0,
          side: BorderSide.none,
          shape: const CircleBorder(),
        ),
      ),
    );
  }
}
