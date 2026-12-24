part of 'token_usage_breakdown_chart.dart';

class _DonutWithLegend extends StatelessWidget {
  const _DonutWithLegend({
    required this.items,
    required this.total,
    required this.selectedIndex,
    required this.onToggleIndex,
    required this.interactive,
  });

  final List<_BreakdownItem> items;
  final int total;
  final int? selectedIndex;
  final ValueChanged<int?>? onToggleIndex;
  final bool interactive;

  int? _hitTestSector(Offset localPos, double dimension) {
    if (total <= 0) return null;
    final center = Offset(dimension / 2, dimension / 2);
    final delta = localPos - center;
    final dist = delta.distance;
    final radius = dimension / 2 - 12;
    // 点环心清除选中
    if (dist < radius - 18) return null;
    if (dist > radius + 18) return null;
    var angle = math.atan2(delta.dy, delta.dx) + math.pi / 2;
    if (angle < 0) angle += math.pi * 2;
    var acc = 0.0;
    for (var i = 0; i < items.length; i += 1) {
      if (items[i].value <= 0) continue;
      final sweep = items[i].value / total * math.pi * 2;
      if (angle >= acc && angle <= acc + sweep) {
        return i;
      }
      acc += sweep;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final disableAnim = AppMotion.isReduced(context);
    final selectedItem =
        selectedIndex != null &&
            selectedIndex! >= 0 &&
            selectedIndex! < items.length
        ? items[selectedIndex!]
        : null;
    final centerValue = selectedItem != null && total > 0
        ? '${(selectedItem.value * 100 / total).toStringAsFixed(selectedItem.value * 100 / total >= 10 ? 0 : 1)}%'
        : (total == 0 ? '0' : formatTokenCount(total));
    final centerSub = selectedItem != null
        ? (selectedItem.costUsd != null
              ? '${formatTokenCount(selectedItem.value)} · \$${selectedItem.costUsd!.toStringAsFixed(2)}'
              : formatTokenCount(selectedItem.value))
        : (total == 0 ? context.tr('暂无消耗') : context.tr('总量'));

    return RepaintBoundary(
      child: LayoutBuilder(
        builder: (context, constraints) {
          final textScale = MediaQuery.textScalerOf(context).scale(1);
          final compact = constraints.maxWidth < 330 || textScale > 1.25;
          final dimension = compact ? 136.0 : 148.0;
          final chart = TweenAnimationBuilder<double>(
            duration: disableAnim
                ? Duration.zero
                : const Duration(milliseconds: 240),
            tween: Tween(begin: 0, end: 1),
            builder: (context, progress, _) => GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTapUp: !interactive || onToggleIndex == null
                  ? null
                  : (details) => onToggleIndex!(
                      _hitTestSector(details.localPosition, dimension),
                    ),
              child: SizedBox.square(
                dimension: dimension,
                child: CustomPaint(
                  painter: _BreakdownRingPainter(
                    items: items,
                    total: total,
                    selectedIndex: selectedIndex,
                    progress: progress,
                    trackColor: tokens.border,
                    textColor: tokens.textPrimary,
                    mutedColor: tokens.textMuted,
                    centerValue: centerValue,
                    centerSub: centerSub,
                    textDirection: Directionality.of(context),
                    fontFamily: Theme.of(
                      context,
                    ).textTheme.bodyMedium?.fontFamily,
                  ),
                ),
              ),
            ),
          );
          final legend = Expanded(
            child: _BreakdownLegend(
              items: items,
              total: total,
              selectedIndex: selectedIndex,
              onToggleIndex: interactive ? onToggleIndex : null,
            ),
          );
          if (compact) {
            return Column(
              children: [
                chart,
                const SizedBox(height: 12),
                Row(children: [legend]),
              ],
            );
          }
          return Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [chart, const SizedBox(width: 18), legend],
          );
        },
      ),
    );
  }
}

class _BreakdownLegend extends StatelessWidget {
  const _BreakdownLegend({
    required this.items,
    required this.total,
    required this.selectedIndex,
    required this.onToggleIndex,
  });

  final List<_BreakdownItem> items;
  final int total;
  final int? selectedIndex;
  final ValueChanged<int?>? onToggleIndex;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    return Column(
      children: [
        for (var i = 0; i < items.length; i += 1) ...[
          if (i > 0)
            Divider(
              height: 0.5,
              thickness: 0.5,
              indent: 16,
              color: tokens.border.withValues(alpha: 0.55),
            ),
          Builder(
            builder: (context) {
              final item = items[i];
              final isSelected = selectedIndex == i;
              final dimmed = selectedIndex != null && !isSelected;
              final percent = total <= 0 ? 0 : item.value * 100 / total;
              final percentLabel = total <= 0
                  ? '0%'
                  : '${percent.toStringAsFixed(percent >= 10 ? 0 : 1)}%';
              final row = AnimatedOpacity(
                duration: const Duration(milliseconds: 140),
                opacity: dimmed ? 0.48 : 1.0,
                child: Container(
                  constraints: const BoxConstraints(minHeight: 38),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 6,
                    vertical: 7,
                  ),
                  decoration: isSelected
                      ? BoxDecoration(
                          color: tokens.surfaceSoft,
                          borderRadius: BorderRadius.circular(10),
                        )
                      : null,
                  child: Row(
                    children: [
                      Container(
                        width: 7,
                        height: 7,
                        decoration: BoxDecoration(
                          color: item.color,
                          shape: BoxShape.circle,
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          item.label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: textTheme.bodyMedium?.copyWith(
                            fontSize: 13,
                            fontWeight: isSelected
                                ? FontWeight.w700
                                : FontWeight.w500,
                            color: tokens.textPrimary,
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Flexible(
                        child: Wrap(
                          spacing: 8,
                          runSpacing: 2,
                          alignment: WrapAlignment.end,
                          children: [
                            Text(
                              percentLabel,
                              style: textTheme.labelSmall?.copyWith(
                                fontSize: 12,
                                color: tokens.textMuted,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                            Text(
                              formatTokenCount(item.value),
                              style: textTheme.bodySmall?.copyWith(
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: tokens.textPrimary,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              );
              if (onToggleIndex == null) return row;
              return GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => onToggleIndex!(i),
                child: row,
              );
            },
          ),
        ],
      ],
    );
  }
}
