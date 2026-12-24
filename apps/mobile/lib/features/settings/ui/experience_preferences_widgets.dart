import '../../../routing/app_router.dart';
import '../../../theme/app_theme_factory.dart';
import '../../../widgets/app_floating_app_bar.dart';
import '../../../widgets/app_toast.dart';
import '../../../widgets/settings_scaffold.dart';
import '../../../widgets/settings_ui.dart';
import 'package:flutter/material.dart';
import '../../../l10n/app_locale_preset.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_settings_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../theme/warm_paper_theme.dart';
import '../state/experience_preferences_controller.dart';

class LocalePresetTile extends StatelessWidget {
  const LocalePresetTile({
    super.key,
    required this.preset,
    required this.selected,
    required this.onTap,
  });

  final AppLocalePreset preset;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final title = switch (preset) {
      AppLocalePreset.system => context.tr('跟随系统'),
      AppLocalePreset.zh => '简体中文',
      AppLocalePreset.en => 'English',
    };
    return ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
      leading: Icon(
        selected
            ? Icons.radio_button_checked_rounded
            : Icons.radio_button_off_rounded,
        color: selected ? colorScheme.primary : colorScheme.onSurfaceVariant,
      ),
      title: Text(
        title,
        style: textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
      ),

      onTap: onTap,
    );
  }
}

class ThemePresetTile extends StatelessWidget {
  const ThemePresetTile({
    super.key,
    required this.preset,
    required this.selected,
    required this.onTap,
  });

  final AppThemePreset preset;
  final bool selected;
  final VoidCallback onTap;

  AppThemeTokens _tokens(BuildContext context) {
    return switch (preset) {
      AppThemePreset.system =>
        Theme.of(context).brightness == Brightness.dark
            ? AppThemeTokens.warmCharcoal
            : WarmPaperTheme.tokens,
      AppThemePreset.warmPaper => WarmPaperTheme.tokens,
      AppThemePreset.warmCharcoal => AppThemeTokens.warmCharcoal,
      AppThemePreset.professionalLight => AppThemeTokens.professionalLight,
      AppThemePreset.developerDark => AppThemeTokens.developerDark,
    };
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final tokens = _tokens(context);

    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 0, 14, 6),
      child: InkWell(
        borderRadius: AppSettingsStyle.controlRadius,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(10),
          child: Row(
            children: [
              Container(
                width: 52,
                height: 36,
                decoration: BoxDecoration(
                  color: tokens.pageBackground,
                  borderRadius: AppSettingsStyle.controlRadius,
                ),
                child: Center(
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _ThemeSwatch(color: tokens.primary),
                      const SizedBox(width: 4),
                      _ThemeSwatch(color: tokens.accent),
                      const SizedBox(width: 4),
                      _ThemeSwatch(color: tokens.warning),
                    ],
                  ),
                ),
              ),
              SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      context.tr(preset.label),
                      style: textTheme.bodyMedium?.copyWith(
                        color: selected ? colorScheme.primary : null,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              Icon(
                selected
                    ? Icons.radio_button_checked_rounded
                    : Icons.radio_button_off_rounded,
                color: selected ? colorScheme.primary : colorScheme.outline,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class TextScalePreview extends StatelessWidget {
  const TextScalePreview({super.key, required this.preset});

  final AppTextScalePreset preset;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final tokens = context.appThemeTokens;

    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 2, 14, 8),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: tokens.surfaceSoft,
          borderRadius: AppSettingsStyle.controlRadius,
        ),
        child: MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: TextScaler.linear(
              preset.scale.clamp(0.85, 1.25).toDouble(),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Align(
                alignment: Alignment.centerRight,
                child: Container(
                  decoration: BoxDecoration(
                    color: tokens.primarySoft,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  padding: const EdgeInsets.all(10),
                  child: Text(
                    context.tr('换个柔和一点的背景'),
                    style: textTheme.bodyMedium?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: tokens.surface,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Text(
                  context.tr('助手正在处理任务。'),
                  style: textTheme.bodyMedium?.copyWith(
                    color: colorScheme.onSurface,
                    height: 1.35,
                  ),
                ),
              ),
              const SizedBox(height: 12),
              MediaQuery.withClampedTextScaling(
                maxScaleFactor: 1.15,
                child: DecoratedBox(
                  decoration: ShapeDecoration(
                    color: colorScheme.primary,
                    shape: const StadiumBorder(),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 18,
                      vertical: 10,
                    ),
                    child: Text(
                      context.tr('发送'),
                      style: TextStyle(color: colorScheme.onPrimary),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ThemeSwatch extends StatelessWidget {
  const _ThemeSwatch({required this.color});

  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 10,
      height: 22,
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(999),
      ),
    );
  }
}

class MotionStyleSegmentedSection extends StatelessWidget {
  const MotionStyleSegmentedSection({
    super.key,
    required this.selected,
    required this.onSelect,
  });

  final AppMotionStylePreset selected;
  final ValueChanged<AppMotionStylePreset> onSelect;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final systemReduced = AppMotion.disabled(context);
    final compact = MediaQuery.sizeOf(context).width <= 380;

    return Padding(
      padding: EdgeInsets.fromLTRB(
        compact ? 12 : 14,
        compact ? 8 : 10,
        compact ? 12 : 14,
        compact ? 10 : 12,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                Icons.animation_rounded,
                color: Theme.of(context).colorScheme.primary,
                size: compact ? 18 : 20,
              ),
              const SizedBox(width: 10),
              Text(
                context.tr('动效风格'),
                style: textTheme.bodyMedium?.copyWith(
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.all(3),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(999),
            ),
            child: Row(
              children: [
                for (final preset in AppMotionStylePreset.values)
                  Expanded(
                    child: GestureDetector(
                      key: ValueKey('motion-style-${preset.storageValue}'),
                      behavior: HitTestBehavior.opaque,
                      onTap: () => onSelect(preset),
                      child: AnimatedContainer(
                        duration: AppMotion.resolveCrossFade(
                          context,
                          normal: AppMotion.fast,
                        ),
                        curve: AppMotion.snappyCurve,
                        padding: const EdgeInsets.symmetric(vertical: 8),
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: selected == preset
                              ? tokens.primary
                              : Colors.transparent,
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          context.tr(preset.label),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: textTheme.labelMedium?.copyWith(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w600,
                            color: selected == preset
                                ? Theme.of(context).colorScheme.onPrimary
                                : tokens.textSecondary,
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
          if (systemReduced) ...[
            const SizedBox(height: 8),
            Text(
              context.tr('已跟随系统减弱动态效果'),
              style: textTheme.bodySmall?.copyWith(
                fontSize: 12,
                color: tokens.textMuted,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

Future<void> choosePreference<T>(
  BuildContext context,
  AppTextScalePreset textScale,
  String title,
  List<T> options,
  T current,
  Future<void> Function(T) save,
  Widget Function(T, bool, VoidCallback) tile,
) async {
  var selected = current;
  var saving = false;
  await AppRouter.openPreferencePicker(
    context,
    (_) => StatefulBuilder(
      builder: (ctx, refresh) {
        final choice = selected;
        final optionsPanel = SettingsPanel(
          children: [
            for (final option in options)
              tile(option, option == selected, () async {
                if (saving || option == selected) return;
                final previous = selected;
                // 先同步刷新预览，再串行写入偏好，避免连续点击造成回写顺序颠倒。
                refresh(() {
                  selected = option;
                  saving = true;
                });
                try {
                  await save(option);
                } catch (_) {
                  if (ctx.mounted) {
                    refresh(() => selected = previous);
                    AppToast.showError(ctx, ctx.tr('保存失败，请重试。'));
                  }
                } finally {
                  saving = false;
                }
              }),
          ],
        );
        final page = SettingsScaffold(
          appBar: AppFloatingAppBar(title: Text(ctx.tr(title))),
          body: SettingsPageBody(
            children: [
              if (choice is AppThemePreset) TextScalePreview(preset: textScale),
              optionsPanel,
            ],
          ),
        );
        if (choice is! AppThemePreset) return page;
        final theme = switch (choice) {
          AppThemePreset.professionalLight =>
            AppThemeFactory.professionalLight(),
          AppThemePreset.developerDark => AppThemeFactory.developerDark(),
          AppThemePreset.warmPaper => AppThemeFactory.warmPaper(),
          AppThemePreset.warmCharcoal => AppThemeFactory.warmCharcoal(),
          AppThemePreset.system =>
            MediaQuery.platformBrightnessOf(ctx) == Brightness.dark
                ? AppThemeFactory.warmCharcoal()
                : AppThemeFactory.warmPaper(),
        };
        return Theme(data: theme, child: page);
      },
    ),
  );
}
