import 'package:flutter/material.dart';
import '../theme/app_modal_style.dart';
import '../theme/app_theme_tokens.dart';

/// 行点击与辅助功能共用一次性提交锁，避免退场动画期间重复 pop。
class AppAnchoredMenuList extends StatefulWidget {
  const AppAnchoredMenuList({super.key, required this.children});
  final List<Widget> children;
  static void select<T>(BuildContext context, T value) {
    final state = context.findAncestorStateOfType<_MenuListState>();
    if (state?._dismissed == true ||
        ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    state?._dismissed = true;
    Navigator.pop(context, value);
  }

  @override
  State<AppAnchoredMenuList> createState() => _MenuListState();
}

class _MenuListState extends State<AppAnchoredMenuList> {
  bool _dismissed = false;
  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    primary: false,
    padding: AppModalStyle.popoverPadding,
    child: Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (i, item) in widget.children.indexed) ...[
          if (i > 0 && item is AppAnchoredMenuItem)
            SizedBox(height: item.subtitle == null ? 2 : 3),
          item,
        ],
      ],
    ),
  );
}

class AppAnchoredMenuHeader extends StatelessWidget {
  const AppAnchoredMenuHeader(this.label, {super.key});
  final String label;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
    child: Text(
      label,
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: TextStyle(
        fontSize: 12,
        height: 1.34,
        fontWeight: FontWeight.w500,
        color: context.appThemeTokens.textMuted,
        fontFeatures: const [FontFeature.tabularFigures()],
      ),
    ),
  );
}

class AppAnchoredMenuDivider extends StatelessWidget {
  const AppAnchoredMenuDivider({super.key});
  @override
  Widget build(BuildContext context) => Divider(
    height: 9,
    thickness: .75,
    indent: 10,
    endIndent: 10,
    color: AppModalStyle.innerDividerColor(context.appThemeTokens),
  );
}

class AppAnchoredMenuItem<T> extends StatelessWidget {
  const AppAnchoredMenuItem({
    super.key,
    required this.title,
    required this.icon,
    required this.value,
    this.subtitle,
    this.selected = false,
    this.enabled = true,
    this.warning = false,
    this.destructive = false,
  });
  final T value;
  final String title;
  final String? subtitle;
  final Widget icon;
  final bool selected, enabled, warning, destructive;
  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final dark = AppModalStyle.isDark(t);
    final amber = dark ? t.warning : Color.lerp(t.warning, t.textPrimary, .28)!;
    final accent = warning
        ? amber
        : destructive
        ? t.danger
        : t.primary;
    final ink = dark
        ? Colors.white.withValues(alpha: .07)
        : t.textPrimary.withValues(alpha: .05);
    final radius = BorderRadius.circular(AppModalStyle.popoverItemRadius);
    final hasDetail = subtitle?.trim().isNotEmpty == true;
    final fill = !enabled || !selected
        ? Colors.transparent
        : warning
        ? t.warningSoft
        : dark
        ? Colors.white.withValues(alpha: .09)
        : t.primarySoft;
    return Semantics(
      enabled: enabled,
      selected: selected,
      button: true,
      child: Material(
        color: fill,
        borderRadius: radius,
        child: InkWell(
          borderRadius: radius,
          hoverColor: ink,
          highlightColor: destructive ? t.dangerSoft : ink,
          onTap: enabled
              ? () => AppAnchoredMenuList.select(context, value)
              : null,
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: hasDetail ? 52 : 44),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
              child: Row(
                crossAxisAlignment: hasDetail
                    ? CrossAxisAlignment.start
                    : CrossAxisAlignment.center,
                children: [
                  SizedBox.square(
                    dimension: 20,
                    child: Center(
                      child: IconTheme(
                        data: IconThemeData(
                          size: 18,
                          color: !enabled
                              ? t.textMuted.withValues(alpha: .45)
                              : warning
                              ? t.warning
                              : selected || destructive
                              ? accent
                              : t.textSecondary,
                        ),
                        child: icon,
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 14,
                            height: 1.3,
                            fontWeight: selected || hasDetail
                                ? FontWeight.w600
                                : FontWeight.w500,
                            color: !enabled
                                ? t.textPrimary.withValues(alpha: .4)
                                : warning || destructive
                                ? accent
                                : t.textPrimary,
                          ),
                        ),
                        if (hasDetail) ...[
                          const SizedBox(height: 2),
                          Text(
                            subtitle!,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 12,
                              height: 1.2,
                              color: !enabled
                                  ? t.danger.withValues(alpha: .72)
                                  : selected || warning
                                  ? t.textSecondary
                                  : t.textMuted,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  if (selected)
                    SizedBox.square(
                      dimension: 20,
                      child: Icon(Icons.check_rounded, size: 17, color: accent),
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

class AppAnchoredMenuSwitchItem extends StatelessWidget {
  const AppAnchoredMenuSwitchItem({
    super.key,
    required this.title,
    required this.value,
    required this.onChanged,
    this.hint,
  });
  final String title;
  final String? hint;
  final bool value;
  final ValueChanged<bool>? onChanged;
  @override
  Widget build(BuildContext context) => MergeSemantics(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        InkWell(
          onTap: onChanged == null ? null : () => onChanged!(!value),
          borderRadius: BorderRadius.circular(AppModalStyle.popoverItemRadius),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontWeight: FontWeight.w600,
                        fontSize: 14,
                        color: context.appThemeTokens.textPrimary,
                      ),
                    ),
                  ),
                  Transform.scale(
                    scale: .86,
                    child: Switch.adaptive(value: value, onChanged: onChanged),
                  ),
                ],
              ),
            ),
          ),
        ),
        if (hint != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(10, 2, 10, 6),
            child: Text(
              hint!,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 11.5,
                color: context.appThemeTokens.textMuted,
              ),
            ),
          ),
      ],
    ),
  );
}
