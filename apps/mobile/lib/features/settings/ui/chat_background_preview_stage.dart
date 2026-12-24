import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../utils/app_haptics.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_ambient_background.dart';
import '../state/chat_background_settings_controller.dart';

BoxDecoration _resolvePreviewBoxDecoration(
  AppThemeTokens pageTokens, {
  required bool isPageDark,
  required bool isPreviewDark,
}) {
  final (width, opacity, shadowAlpha, blur, offset) = switch ((
    isPageDark,
    isPreviewDark,
  )) {
    (false, false) => (0.5, 0.65, 0.04, 10.0, 3.0),
    (true, true) => (1.0, 0.85, 0.22, 12.0, 4.0),
    (false, true) => (0.5, 0.45, 0.14, 18.0, 6.0),
    (true, false) => (1.0, 0.90, 0.34, 18.0, 6.0),
  };
  final borderSide = BorderSide(
    width: width,
    color: pageTokens.border.withValues(alpha: opacity),
  );
  final shadow = BoxShadow(
    color: pageTokens.shadow.withValues(alpha: shadowAlpha),
    blurRadius: blur,
    offset: Offset(0, offset),
  );
  return BoxDecoration(
    borderRadius: BorderRadius.circular(22),
    border: Border.fromBorderSide(borderSide),
    boxShadow: [shadow],
  );
}

Widget buildBackgroundStage(
  ChatBackgroundSettingsController c,
  BuildContext context,
  ThemeData previewTheme,
  double previewHeight,
) {
  final currentDraft = c.currentDraft;
  final pageTokens = context.appThemeTokens;
  final isPageDark = Theme.of(context).brightness == Brightness.dark;
  final isPreviewDark = previewTheme.brightness == Brightness.dark;
  return Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      // 顶部两段式「浅色 / 深色」作用域分段槽
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 6, 16, 10),
        child: Container(
          height: 36,
          padding: const EdgeInsets.all(3),
          decoration: BoxDecoration(
            color: isPageDark
                ? pageTokens.surface
                : pageTokens.pageBackgroundAlt,
            borderRadius: BorderRadius.circular(14),
          ),
          child: Row(
            children: [
              Expanded(
                child: _BrightnessSlotSegment(
                  key: const ValueKey('chat-bg-slot-light'),
                  dotKey: const ValueKey('chat-bg-dirty-dot-light'),
                  label: context.tr('浅色'),
                  selected: c.editingBrightness == Brightness.light,
                  dirty: c.hasLightChanges,
                  selectedIcon: Icons.light_mode_rounded,
                  unselectedIcon: Icons.light_mode_outlined,
                  onTap: () {
                    if (c.editingBrightness == Brightness.light) {
                      return;
                    }
                    AppHaptics.tick();
                    c.edit(Brightness.light);
                  },
                ),
              ),
              Expanded(
                child: _BrightnessSlotSegment(
                  key: const ValueKey('chat-bg-slot-dark'),
                  dotKey: const ValueKey('chat-bg-dirty-dot-dark'),
                  label: context.tr('深色'),
                  selected: c.editingBrightness == Brightness.dark,
                  dirty: c.hasDarkChanges,
                  selectedIcon: Icons.dark_mode_rounded,
                  unselectedIcon: Icons.dark_mode_outlined,
                  onTap: () {
                    if (c.editingBrightness == Brightness.dark) {
                      return;
                    }
                    AppHaptics.tick();
                    c.edit(Brightness.dark);
                  },
                ),
              ),
            ],
          ),
        ),
      ),

      // 跨明暗独立主题隔离实时预览窗
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
        child: DecoratedBox(
          key: const ValueKey('chat-bg-live-preview'),
          decoration: _resolvePreviewBoxDecoration(
            pageTokens,
            isPageDark: isPageDark,
            isPreviewDark: isPreviewDark,
          ),
          child: SizedBox(
            height: previewHeight,
            child: ClipRRect(
              borderRadius: BorderRadius.circular(22),
              child: Theme(
                data: previewTheme,
                child: Builder(
                  builder: (previewCtx) {
                    final previewTokens = previewCtx.appThemeTokens;
                    return Stack(
                      fit: StackFit.expand,
                      children: [
                        AppAmbientBackground(configOverride: currentDraft),
                        Padding(
                          padding: const EdgeInsets.all(14),
                          child: LayoutBuilder(
                            builder: (context, c) => Center(
                              child: FittedBox(
                                fit: BoxFit.scaleDown,
                                child: SizedBox(
                                  width: c.maxWidth,
                                  child: Column(
                                    mainAxisSize: MainAxisSize.min,
                                    crossAxisAlignment:
                                        CrossAxisAlignment.stretch,
                                    children: [
                                      Align(
                                        alignment: Alignment.centerRight,
                                        child: Container(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 12,
                                            vertical: 9,
                                          ),
                                          decoration: BoxDecoration(
                                            color:
                                                (isPreviewDark
                                                        ? previewTokens
                                                              .surfaceSoft
                                                        : previewTokens
                                                              .primarySoft)
                                                    .withValues(alpha: 0.96),
                                            borderRadius: BorderRadius.circular(
                                              14,
                                            ),
                                          ),
                                          child: Text(
                                            previewCtx.tr('换个柔和一点的背景'),
                                            style: Theme.of(previewCtx)
                                                .textTheme
                                                .bodySmall
                                                ?.copyWith(
                                                  fontSize: 12.5,
                                                  color:
                                                      previewTokens.textPrimary,
                                                ),
                                          ),
                                        ),
                                      ),
                                      const SizedBox(height: 12),
                                      Text(
                                        previewCtx.tr('助手正在处理任务。'),
                                        style: Theme.of(previewCtx)
                                            .textTheme
                                            .bodySmall
                                            ?.copyWith(
                                              fontSize: 12.5,
                                              color: previewTokens.textPrimary,
                                              height: 1.45,
                                            ),
                                      ),
                                      const SizedBox(height: 8),
                                      Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          Icon(
                                            Icons.psychology_outlined,
                                            size: 13,
                                            color: previewTokens.textMuted,
                                          ),
                                          const SizedBox(width: 5),
                                          Text(
                                            previewCtx.tr('引用了 2 条记忆'),
                                            style: Theme.of(previewCtx)
                                                .textTheme
                                                .labelSmall
                                                ?.copyWith(
                                                  fontSize: 12,
                                                  fontWeight: FontWeight.w500,
                                                  color: previewTokens
                                                      .textSecondary,
                                                ),
                                          ),
                                          const SizedBox(width: 3),
                                          Icon(
                                            Icons.keyboard_arrow_down,
                                            size: 14,
                                            color: previewTokens.textMuted,
                                          ),
                                        ],
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    );
                  },
                ),
              ),
            ),
          ),
        ),
      ),

      // 蒙层浓度调节行（仅当前编辑槽选中图片背景时显示）
      if (currentDraft.kind != ChatBackgroundKind.defaultAmbient)
        Padding(
          key: const ValueKey('chat-bg-scrim-controls'),
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                context.tr('护眼蒙层'),
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: pageTokens.textPrimary,
                ),
              ),
              Container(
                height: 34,
                padding: const EdgeInsets.all(3),
                decoration: ShapeDecoration(
                  color: pageTokens.surfaceSoft,
                  shape: const StadiumBorder(),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    for (final level in ChatBackgroundScrimLevel.values)
                      _ScrimSegmentButton(
                        key: ValueKey('chat-bg-scrim-${level.storageValue}'),
                        label: level.label,
                        selected: currentDraft.scrimLevel == level,
                        onTap: () {
                          if (currentDraft.scrimLevel == level) {
                            return;
                          }
                          AppHaptics.tick();
                          c.select(currentDraft.copyWith(scrimLevel: level));
                        },
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
    ],
  );
}

class _BrightnessSlotSegment extends StatelessWidget {
  const _BrightnessSlotSegment({
    super.key,
    required this.dotKey,
    required this.label,
    required this.selected,
    required this.dirty,
    required this.selectedIcon,
    required this.unselectedIcon,
    required this.onTap,
  });

  final Key dotKey;
  final String label;
  final bool selected;
  final bool dirty;
  final IconData selectedIcon;
  final IconData unselectedIcon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final textColor = selected ? tokens.textPrimary : tokens.textMuted;

    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Container(
        height: 36,
        alignment: Alignment.center,
        decoration: selected
            ? BoxDecoration(
                color: isDark ? tokens.primarySoft : tokens.surface,
                borderRadius: BorderRadius.circular(11),
                boxShadow: [
                  BoxShadow(
                    color: tokens.shadow.withValues(
                      alpha: isDark ? 0.30 : 0.08,
                    ),
                    blurRadius: 8,
                    offset: const Offset(0, 2),
                  ),
                ],
              )
            : null,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              selected ? selectedIcon : unselectedIcon,
              size: 15,
              color: textColor,
            ),
            const SizedBox(width: 6),
            Text(
              label,
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                fontSize: 13.5,
                fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                color: textColor,
              ),
            ),
            if (dirty) ...[
              const SizedBox(width: 5),
              Container(
                key: dotKey,
                width: 6,
                height: 6,
                decoration: BoxDecoration(
                  color: tokens.primary,
                  shape: BoxShape.circle,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _ScrimSegmentButton extends StatelessWidget {
  const _ScrimSegmentButton({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return GestureDetector(
      onTap: onTap,
      child: Container(
        height: 28,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        alignment: Alignment.center,
        decoration: selected
            ? ShapeDecoration(
                color: tokens.surface,
                shape: const StadiumBorder(),
                shadows: [
                  BoxShadow(
                    color: tokens.shadow.withValues(alpha: 0.08),
                    blurRadius: 4,
                  ),
                ],
              )
            : null,
        child: Text(
          label,
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            fontSize: 12,
            fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
            color: selected ? tokens.textPrimary : tokens.textMuted,
          ),
        ),
      ),
    );
  }
}
