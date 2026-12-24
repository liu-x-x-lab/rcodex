import '../../theme/app_density_tokens.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';

import '../../widgets/app_dialog.dart';
import '../../widgets/app_sheet_content.dart';

import '../../l10n/app_text.dart';
import '../../theme/app_settings_style.dart';
import '../../theme/app_theme_tokens.dart';
import '../../widgets/app_floating_scaffold.dart';
import '../../widgets/settings_surface.dart';
import '../../di/app_scope.dart';

part 'settings_page_scaffold.dart';
part 'settings_row_shell.dart';
part 'settings_feedback_views.dart';

class SettingsSectionLabel extends StatelessWidget {
  const SettingsSectionLabel(this.label, {super.key});

  final String label;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: context.appDensityTokens.sectionLabelPadding,
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelMedium?.copyWith(
          fontSize: 12,
          fontWeight: FontWeight.w500,
          letterSpacing: 0.15,
          color: tokens.textMuted,
        ),
      ),
    );
  }
}

class SettingsSectionGap extends StatelessWidget {
  const SettingsSectionGap({super.key});

  @override
  Widget build(BuildContext context) {
    return SizedBox(height: context.appDensityTokens.sectionGap);
  }
}

class SettingsPanel extends StatelessWidget {
  const SettingsPanel({super.key, required this.children});

  final List<Widget> children;

  static bool _isIconRow(Widget widget) =>
      widget is SettingsInfoRow ||
      widget is SettingsActionRow ||
      widget is SettingsSwitchRow;

  static bool _isStructuredRow(Widget widget) =>
      _isIconRow(widget) || widget is SettingsFormBlock;

  static Widget _buildDivider(AppThemeTokens tokens, {required double indent}) {
    return Divider(
      height: 0.5,
      thickness: 0.5,
      indent: indent,
      endIndent: 16,
      color: tokens.border.withValues(alpha: 0.55),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    // 将显式 SettingsItemGap 与连续结构行统一折叠为单条 0.5px 细分割线，避免双线或空隙。
    final normalized = <Widget>[];
    var pendingExplicitGap = false;
    Widget? lastVisibleChild;

    for (final child in children) {
      if (child is SettingsItemGap) {
        if (lastVisibleChild != null) {
          pendingExplicitGap = true;
        }
        continue;
      }
      if (lastVisibleChild != null) {
        final shouldInsertDivider =
            pendingExplicitGap ||
            (_isStructuredRow(lastVisibleChild) && _isStructuredRow(child));
        if (shouldInsertDivider) {
          final indent = (_isIconRow(lastVisibleChild) || _isIconRow(child))
              ? (context.appDensityTokens.compact ? 48.0 : 58.0)
              : 16.0;
          normalized.add(_buildDivider(tokens, indent: indent));
        }
      }
      pendingExplicitGap = false;
      normalized.add(child);
      lastVisibleChild = child;
    }

    return SettingsSurface(
      borderRadius: BorderRadius.circular(context.appDensityTokens.panelRadius),
      padding: EdgeInsets.zero,
      child: _SettingsPanelScope(
        child: Column(mainAxisSize: MainAxisSize.min, children: normalized),
      ),
    );
  }
}

/// 组内采用 0.5px 细分割线，组外独立卡片之间保持 10dp 间距。
class SettingsItemGap extends StatelessWidget {
  const SettingsItemGap({super.key});

  @override
  Widget build(BuildContext context) {
    if (_SettingsPanelScope.contains(context)) {
      return Divider(
        height: 0.5,
        thickness: 0.5,
        indent: 16,
        endIndent: 16,
        color: context.appThemeTokens.border.withValues(alpha: 0.55),
      );
    }
    return const SizedBox(height: 10);
  }
}

class _SettingsPanelScope extends InheritedWidget {
  const _SettingsPanelScope({required super.child});

  static bool contains(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<_SettingsPanelScope>() != null;

  @override
  bool updateShouldNotify(_SettingsPanelScope oldWidget) => false;
}

class SettingsInfoRow extends StatelessWidget {
  const SettingsInfoRow({
    super.key,
    required this.icon,
    required this.title,
    this.subtitle,
    this.subtitleMaxLines,
    this.value,
    this.trailing,
  });

  final IconData icon;
  final String title;
  final String? subtitle;
  final int? subtitleMaxLines;
  final String? value;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return _SettingsRowShell(
      icon: icon,
      title: title,
      subtitle: subtitle,
      subtitleMaxLines: subtitleMaxLines,
      value: value,
      trailing: trailing,
    );
  }
}

class SettingsActionRow extends StatelessWidget {
  const SettingsActionRow({
    super.key,
    required this.icon,
    required this.title,
    required this.onTap,
    this.subtitle,
    this.subtitleMaxLines,
    this.value,
    this.trailing,
    this.destructive = false,
    this.showChevron = true,
    this.enabled = true,
    this.loading = false,
  });

  final IconData icon;
  final String title;
  final String? subtitle;
  final int? subtitleMaxLines;
  final String? value;
  final VoidCallback? onTap;
  final Widget? trailing;
  final bool destructive;
  final bool showChevron;
  final bool enabled;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final actionColor = destructive ? colorScheme.error : colorScheme.primary;
    final effectiveTrailing =
        trailing ??
        (loading
            ? SizedBox.square(
                dimension: 18,
                child: CircularProgressIndicator(
                  strokeWidth: 2,
                  color: actionColor,
                ),
              )
            : showChevron
            ? Icon(
                Icons.chevron_right_rounded,
                size: 18,
                color: destructive
                    ? colorScheme.error.withValues(alpha: 0.72)
                    : colorScheme.onSurfaceVariant,
              )
            : null);

    return _SettingsRowShell(
      icon: icon,
      title: title,
      subtitle: subtitle,
      subtitleMaxLines: subtitleMaxLines,
      value: value,
      trailing: effectiveTrailing,
      onTap: enabled && !loading ? onTap : null,
      destructive: destructive,
      enabled: enabled,
    );
  }
}

class SettingsSwitchRow extends StatelessWidget {
  const SettingsSwitchRow({
    super.key,
    required this.icon,
    required this.title,
    required this.value,
    required this.onChanged,
    this.subtitle,
    this.subtitleMaxLines,
    this.enabled = true,
  });

  final IconData icon;
  final String title;
  final String? subtitle;
  final int? subtitleMaxLines;
  final bool value;
  final ValueChanged<bool>? onChanged;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    return _SettingsRowShell(
      icon: icon,
      title: title,
      subtitle: subtitle,
      subtitleMaxLines: subtitleMaxLines,
      enabled: enabled,
      onTap: enabled && onChanged != null ? () => onChanged!(!value) : null,
      trailing: SizedBox(
        height: 44,
        child: Transform.scale(
          alignment: Alignment.centerRight,
          scale: context.appDensityTokens.switchScale,
          child: Switch(value: value, onChanged: enabled ? onChanged : null),
        ),
      ),
    );
  }
}

class SettingsFormBlock extends StatelessWidget {
  const SettingsFormBlock({
    super.key,
    required this.child,
    this.label,
    this.description,
    this.padding,
  });

  final Widget child;
  final String? label;
  final String? description;
  final EdgeInsetsGeometry? padding;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Padding(
      padding: padding ?? context.appDensityTokens.formBlockPadding,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (label != null) ...[
            Text(
              label!,
              style: Theme.of(
                context,
              ).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
            ),
            SizedBox(height: context.appDensityTokens.compact ? 4 : 6),
          ],
          child,
          if (description != null) ...[
            SizedBox(height: context.appDensityTokens.compact ? 4 : 6),
            Text(
              description!,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: colorScheme.onSurfaceVariant,
                height: 1.35,
              ),
            ),
          ],
        ],
      ),
    );
  }
}
