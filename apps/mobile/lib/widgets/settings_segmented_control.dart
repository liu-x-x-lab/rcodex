import 'package:flutter/material.dart';

import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';

/// 有限选项的胶囊选择。空间不足时纵排，保留完整标签与触控面积。
class SettingsSegmentedControl<T> extends StatelessWidget {
  const SettingsSegmentedControl({
    super.key,
    required this.segments,
    required this.selected,
    required this.onSelectionChanged,
    this.compact = false,
  });

  final List<ButtonSegment<T>> segments;
  final Set<T> selected;
  final ValueChanged<Set<T>>? onSelectionChanged;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final outerRadius = compact
        ? BorderRadius.circular(14)
        : AppSettingsStyle.panelRadius;
    final innerShape = compact
        ? RoundedRectangleBorder(borderRadius: BorderRadius.circular(11))
        : const StadiumBorder();
    final minItemSize = compact ? const Size(44, 44) : const Size(48, 48);
    final itemPadding = compact
        ? const EdgeInsets.symmetric(horizontal: 10, vertical: 8)
        : const EdgeInsets.symmetric(horizontal: 12, vertical: 12);
    return Material(
      color: tokens.surfaceSoft,
      borderRadius: outerRadius,
      child: Padding(
        padding: EdgeInsets.all(compact ? 3 : 4),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final scale = MediaQuery.textScalerOf(context).scale(1);
            final count = constraints.maxWidth / segments.length >= 80 * scale
                ? segments.length
                : 1;
            final width = (constraints.maxWidth - (count - 1) * 4) / count;
            return Wrap(
              spacing: 4,
              runSpacing: 4,
              children: [
                for (final segment in segments)
                  SizedBox(
                    width: width,
                    child: Semantics(
                      selected: selected.contains(segment.value),
                      child: TextButton(
                        onPressed: segment.enabled && onSelectionChanged != null
                            ? () => onSelectionChanged!({segment.value})
                            : null,
                        style: TextButton.styleFrom(
                          backgroundColor: selected.contains(segment.value)
                              ? tokens.surface
                              : Colors.transparent,
                          foregroundColor: selected.contains(segment.value)
                              ? tokens.textPrimary
                              : tokens.textSecondary,
                          shape: innerShape,
                          minimumSize: minItemSize,
                          padding: itemPadding,
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                          textStyle: compact
                              ? Theme.of(context).textTheme.labelMedium?.copyWith(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w600,
                                )
                              : null,
                        ),
                        child: DefaultTextStyle.merge(
                          textAlign: TextAlign.center,
                          child:
                              segment.label ??
                              segment.icon ??
                              const SizedBox.shrink(),
                        ),
                      ),
                    ),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }
}
