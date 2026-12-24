import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/usage_text.dart';
import '../../../models/token_usage_dashboard.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/settings_surface.dart';
import '../../../widgets/token_usage_drawer_summary.dart';
part 'token_usage_heatmap_grid.dart';

/// 暖纸浅色 / 暖炭深色 5 级热力图翡翠色阶（与原型 ui-mobile-usage-bento-prototype.html 保持一致）。
Color tokenUsageHeatmapLevelColor(int level, Brightness brightness) {
  const lightPalette = <Color>[
    Color(0xFFEEEDE8),
    Color(0xFFC5E8D5),
    Color(0xFF7FD1A7),
    Color(0xFF39A970),
    Color(0xFF1F7A4D),
  ];
  const darkPalette = <Color>[
    Color(0xFF282825),
    Color(0xFF1A3A2B),
    Color(0xFF225D42),
    Color(0xFF2B8D5E),
    Color(0xFF4ADE80),
  ];
  final idx = level.clamp(0, 4);
  return brightness == Brightness.dark ? darkPalette[idx] : lightPalette[idx];
}

/// 12 周活跃热力图（③，满宽固定 84 天，左侧星期轴 + 顶部跨月微标）
class TokenUsageHeatmapCard extends StatefulWidget {
  const TokenUsageHeatmapCard({super.key, required this.activity});

  final TokenUsageDailyActivityModel activity;

  @override
  State<TokenUsageHeatmapCard> createState() => _TokenUsageHeatmapCardState();
}

class _TokenUsageHeatmapCardState extends State<TokenUsageHeatmapCard> {
  int? _selectedIndex;

  List<TokenUsageDailyActivityDayModel> get _days {
    final raw = widget.activity.days;
    if (raw.length <= 84) return raw;
    return raw.sublist(raw.length - 84);
  }

  @override
  void didUpdateWidget(covariant TokenUsageHeatmapCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.activity != widget.activity) {
      _selectedIndex = null;
    }
  }

  void _handleTap(Offset localPosition, Size gridSize) {
    final days = _days;
    if (days.isEmpty) return;
    final cols = (days.length / 7).ceil().clamp(1, 12);
    final layout = _HeatmapGridLayout.forCard(gridSize.width, cols: cols);
    final dx = localPosition.dx - layout.leftAxisWidth;
    final dy = localPosition.dy - layout.topAxisHeight;
    if (dx < 0 || dy < 0) {
      if (_selectedIndex != null) setState(() => _selectedIndex = null);
      return;
    }
    final stepX = layout.cellWidth + layout.gap;
    final stepY = layout.cellHeight + layout.gap;
    final col = dx ~/ stepX;
    final row = dy ~/ stepY;
    if (col < 0 || col >= cols || row < 0 || row >= 7) {
      if (_selectedIndex != null) setState(() => _selectedIndex = null);
      return;
    }
    // 命中格子间距或越界空白时取消选中
    final inCellX = dx - col * stepX <= layout.cellWidth;
    final inCellY = dy - row * stepY <= layout.cellHeight;
    final index = col * 7 + row;
    if (!inCellX || !inCellY || index >= days.length) {
      if (_selectedIndex != null) setState(() => _selectedIndex = null);
      return;
    }
    HapticFeedback.selectionClick();
    setState(() {
      _selectedIndex = _selectedIndex == index ? null : index;
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final brightness = Theme.of(context).brightness;
    final days = _days;
    final cols = days.isEmpty ? 12 : (days.length / 7).ceil().clamp(1, 12);
    final readout = _buildReadout(
      context,
      _selectedIndex != null &&
              _selectedIndex! >= 0 &&
              _selectedIndex! < days.length
          ? days[_selectedIndex!]
          : null,
    );
    final selectedDay =
        _selectedIndex != null &&
            _selectedIndex! >= 0 &&
            _selectedIndex! < days.length
        ? days[_selectedIndex!]
        : null;

    return SettingsSurface(
      key: const ValueKey('token-usage-heatmap-card'),
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.fromLTRB(14, 13, 14, 12),
      child: GestureDetector(
        behavior: HitTestBehavior.translucent,
        onTap: _selectedIndex == null
            ? null
            : () => setState(() => _selectedIndex = null),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Text(
                  context.tr('12 周活跃热力'),
                  style: textTheme.titleSmall?.copyWith(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: tokens.textPrimary,
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    readout,
                    key: const ValueKey('token-usage-heatmap-readout'),
                    textAlign: TextAlign.end,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: textTheme.labelSmall?.copyWith(
                      fontSize: 11.5,
                      fontWeight: selectedDay != null
                          ? FontWeight.w700
                          : FontWeight.w500,
                      color: selectedDay != null
                          ? tokens.primary
                          : tokens.textMuted,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            LayoutBuilder(
              builder: (context, constraints) {
                final layout = _HeatmapGridLayout.forCard(
                  constraints.maxWidth,
                  cols: cols,
                );
                final gridHeight =
                    layout.topAxisHeight +
                    layout.cellHeight * 7 +
                    layout.gap * 6;
                final size = Size(constraints.maxWidth, gridHeight);
                return GestureDetector(
                  key: const ValueKey('token-usage-heatmap-grid'),
                  behavior: HitTestBehavior.opaque,
                  onTapUp: (details) => _handleTap(details.localPosition, size),
                  child: Semantics(
                    label: context.tr('12 周活跃热力'),
                    child: RepaintBoundary(
                      child: SizedBox(
                        width: constraints.maxWidth,
                        height: gridHeight,
                        child: CustomPaint(
                          painter: _HeatmapPainter(
                            days: days,
                            cols: cols,
                            selectedIndex: _selectedIndex,
                            layout: layout,
                            brightness: brightness,
                            selectionColor: tokens.primary,
                            axisLabelColor: tokens.textMuted,
                            textDirection: Directionality.of(context),
                            fontFamily: textTheme.labelSmall?.fontFamily,
                            isEnglish: AppText.isCurrentEnglish,
                            showAxes: true,
                          ),
                        ),
                      ),
                    ),
                  ),
                );
              },
            ),
            const SizedBox(height: 9),
            Row(
              children: [
                Expanded(
                  child: Text(
                    UsageText.tokenUsageHeatmapSpan(days.length),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: textTheme.labelSmall?.copyWith(
                      fontSize: 11,
                      color: tokens.textMuted,
                    ),
                  ),
                ),
                Text(
                  context.tr('少'),
                  style: textTheme.labelSmall?.copyWith(
                    fontSize: 10.5,
                    color: tokens.textMuted,
                  ),
                ),
                const SizedBox(width: 4),
                for (var level = 0; level <= 4; level += 1) ...[
                  Container(
                    width: 8,
                    height: 8,
                    margin: const EdgeInsets.symmetric(horizontal: 1.5),
                    decoration: BoxDecoration(
                      color: tokenUsageHeatmapLevelColor(level, brightness),
                      borderRadius: BorderRadius.circular(2),
                    ),
                  ),
                ],
                const SizedBox(width: 4),
                Text(
                  context.tr('多'),
                  style: textTheme.labelSmall?.copyWith(
                    fontSize: 10.5,
                    color: tokens.textMuted,
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  String _buildReadout(
    BuildContext context,
    TokenUsageDailyActivityDayModel? selected,
  ) {
    if (selected != null) {
      final dateLabel = _shortDate(selected.date);
      if (selected.tokens <= 0) {
        return '$dateLabel · ${context.tr('无消耗')}';
      }
      if (selected.sessionCount > 0) {
        return '$dateLabel · ${formatTokenCount(selected.tokens)} · ${UsageText.tokenUsageSessionCount(selected.sessionCount)}';
      }
      return '$dateLabel · ${formatTokenCount(selected.tokens)}';
    }
    final peak = widget.activity.peakDay;
    if (peak != null && peak.tokens > 0) {
      return '${context.tr('最高单日')} ${_shortDate(peak.date)} · ${formatTokenCount(peak.tokens)}';
    }
    return '';
  }

  static String _shortDate(String iso) {
    final parts = iso.split('-');
    if (parts.length == 3) {
      final m = int.tryParse(parts[1]);
      final d = int.tryParse(parts[2]);
      if (m != null && d != null) return '$m/$d';
    }
    return iso;
  }
}
