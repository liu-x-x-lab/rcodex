part of 'token_usage_heatmap_card.dart';

/// 分享海报内联缩略 12 周热力矩阵（满宽横向铺满，复用同一色阶）。
class TokenUsageHeatmapThumbnail extends StatelessWidget {
  const TokenUsageHeatmapThumbnail({
    super.key,
    required this.days,
    required this.brightness,
    this.height = 56,
  });

  final List<TokenUsageDailyActivityDayModel> days;
  final Brightness brightness;
  final double height;

  @override
  Widget build(BuildContext context) {
    final visible = days.length <= 84 ? days : days.sublist(days.length - 84);
    const cols = 12;
    return LayoutBuilder(
      builder: (context, constraints) {
        final layout = _HeatmapGridLayout.forThumbnail(
          constraints.maxWidth,
          height: height,
          cols: cols,
        );
        final usedHeight = layout.cellHeight * 7 + layout.gap * 6;
        return SizedBox(
          width: constraints.maxWidth,
          height: usedHeight,
          child: CustomPaint(
            painter: _HeatmapPainter(
              days: visible,
              cols: cols,
              selectedIndex: null,
              layout: layout,
              brightness: brightness,
              selectionColor: Colors.transparent,
              axisLabelColor: Colors.transparent,
              textDirection: Directionality.of(context),
              fontFamily: null,
              isEnglish: false,
              showAxes: false,
            ),
          ),
        );
      },
    );
  }
}

class _HeatmapGridLayout {
  const _HeatmapGridLayout({
    required this.cellWidth,
    required this.cellHeight,
    required this.gap,
    required this.cornerRadius,
    required this.leftAxisWidth,
    required this.topAxisHeight,
  });

  final double cellWidth;
  final double cellHeight;
  final double gap;
  final double cornerRadius;
  final double leftAxisWidth;
  final double topAxisHeight;

  factory _HeatmapGridLayout.forCard(double maxWidth, {int cols = 12}) {
    const leftAxisWidth = 24.0; // 18dp 星期列 + 6dp 间距
    const topAxisHeight = 14.0; // 14dp 跨月微标高度
    const gap = 3.5;
    final gridW = math.max(84.0, maxWidth - leftAxisWidth);
    final safeCols = cols.clamp(1, 12);
    final cellWidth = math.max(4.0, (gridW - (safeCols - 1) * gap) / safeCols);
    final cellHeight = cellWidth.clamp(12.0, 17.5);
    final radius = (math.min(cellWidth, cellHeight) * 0.28).clamp(3.0, 4.5);
    return _HeatmapGridLayout(
      cellWidth: cellWidth,
      cellHeight: cellHeight,
      gap: gap,
      cornerRadius: radius,
      leftAxisWidth: leftAxisWidth,
      topAxisHeight: topAxisHeight,
    );
  }

  factory _HeatmapGridLayout.forThumbnail(
    double maxWidth, {
    required double height,
    int cols = 12,
  }) {
    const gap = 3.0;
    final safeCols = cols.clamp(1, 12);
    final cellWidth = math.max(
      3.0,
      (maxWidth - (safeCols - 1) * gap) / safeCols,
    );
    final cellHeight = ((height - 6 * gap) / 7).clamp(6.0, 14.0);
    final radius = (math.min(cellWidth, cellHeight) * 0.28).clamp(2.0, 4.0);
    return _HeatmapGridLayout(
      cellWidth: cellWidth,
      cellHeight: cellHeight,
      gap: gap,
      cornerRadius: radius,
      leftAxisWidth: 0,
      topAxisHeight: 0,
    );
  }
}

class _HeatmapPainter extends CustomPainter {
  const _HeatmapPainter({
    required this.days,
    required this.cols,
    required this.selectedIndex,
    required this.layout,
    required this.brightness,
    required this.selectionColor,
    required this.axisLabelColor,
    required this.textDirection,
    required this.fontFamily,
    required this.isEnglish,
    required this.showAxes,
  });

  final List<TokenUsageDailyActivityDayModel> days;
  final int cols;
  final int? selectedIndex;
  final _HeatmapGridLayout layout;
  final Brightness brightness;
  final Color selectionColor;
  final Color axisLabelColor;
  final TextDirection textDirection;
  final String? fontFamily;
  final bool isEnglish;
  final bool showAxes;

  @override
  void paint(Canvas canvas, Size size) {
    if (days.isEmpty) return;
    final stepX = layout.cellWidth + layout.gap;
    final stepY = layout.cellHeight + layout.gap;
    final radius = Radius.circular(layout.cornerRadius);
    final maxTokens = days.fold<int>(0, (best, d) => math.max(best, d.tokens));

    if (showAxes) {
      _paintMonthLabels(canvas, size, stepX);
      _paintWeekdayLabels(canvas, stepY);
    }

    for (var i = 0; i < days.length; i += 1) {
      final col = i ~/ 7;
      final row = i % 7;
      if (col >= cols) break;
      final rect = Rect.fromLTWH(
        layout.leftAxisWidth + col * stepX,
        layout.topAxisHeight + row * stepY,
        layout.cellWidth,
        layout.cellHeight,
      );
      final rrect = RRect.fromRectAndRadius(rect, radius);
      final tokens = days[i].tokens;
      final level = tokens <= 0 || maxTokens <= 0
          ? 0
          : ((tokens / maxTokens) * 4).ceil().clamp(1, 4);
      canvas.drawRRect(
        rrect,
        Paint()..color = tokenUsageHeatmapLevelColor(level, brightness),
      );
      if (selectedIndex == i) {
        canvas.drawRRect(
          RRect.fromRectAndRadius(rect.inflate(0.75), radius),
          Paint()
            ..color = selectionColor
            ..style = PaintingStyle.stroke
            ..strokeWidth = 1.5,
        );
      }
    }
  }

  void _paintMonthLabels(Canvas canvas, Size size, double stepX) {
    const enMonths = <String>[
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    int? prevMonth;
    var lastPaintedRight = -100.0;
    for (var col = 0; col < cols; col += 1) {
      final dayIdx = col * 7;
      if (dayIdx >= days.length) break;
      final parsed = DateTime.tryParse(days[dayIdx].date);
      if (parsed == null) continue;
      final month = parsed.month;
      final changed = prevMonth == null || month != prevMonth;
      prevMonth = month;
      if (!changed) continue;
      final label = isEnglish ? enMonths[month - 1] : '$month月';
      final painter = _axisTextPainter(label);
      final x = layout.leftAxisWidth + col * stepX;
      if (x - lastPaintedRight < 6.0 || x + painter.width > size.width + 1.0) {
        continue;
      }
      // 跳过仅露出 1 列就立刻切入下个月的拥挤首列月标
      if (col == 0 && cols > 1 && dayIdx + 7 < days.length) {
        final nextParsed = DateTime.tryParse(days[dayIdx + 7].date);
        if (nextParsed != null &&
            nextParsed.month != month &&
            stepX < painter.width + 6.0) {
          continue;
        }
      }
      painter.paint(canvas, Offset(x, 0));
      lastPaintedRight = x + painter.width;
    }
  }

  void _paintWeekdayLabels(Canvas canvas, double stepY) {
    // 同一行内跨 12 列日期相隔 7 天，故整行对应同一星期几；若日期可解析则准确对齐 一/四/日。
    final rowWeekday = <int, int>{};
    for (var row = 0; row < 7 && row < days.length; row += 1) {
      final parsed = DateTime.tryParse(days[row].date);
      if (parsed != null) rowWeekday[row] = parsed.weekday;
    }
    final useParsed = rowWeekday.length == 7;
    for (var row = 0; row < 7; row += 1) {
      String? label;
      if (useParsed) {
        label = switch (rowWeekday[row]) {
          DateTime.monday => isEnglish ? 'M' : '一',
          DateTime.thursday => isEnglish ? 'Th' : '四',
          DateTime.sunday => isEnglish ? 'Su' : '日',
          _ => null,
        };
      } else {
        label = switch (row) {
          0 => isEnglish ? 'M' : '一',
          3 => isEnglish ? 'Th' : '四',
          6 => isEnglish ? 'Su' : '日',
          _ => null,
        };
      }
      if (label == null) continue;
      final painter = _axisTextPainter(label);
      final y =
          layout.topAxisHeight +
          row * stepY +
          (layout.cellHeight - painter.height) / 2;
      painter.paint(canvas, Offset(0, y));
    }
  }

  TextPainter _axisTextPainter(String text) {
    return TextPainter(
      text: TextSpan(
        text: text,
        style: TextStyle(
          fontFamily: fontFamily,
          fontSize: 10,
          height: 1.1,
          fontWeight: FontWeight.w500,
          color: axisLabelColor,
        ),
      ),
      textDirection: textDirection,
      maxLines: 1,
    )..layout();
  }

  @override
  bool shouldRepaint(covariant _HeatmapPainter oldDelegate) {
    return oldDelegate.days != days ||
        oldDelegate.cols != cols ||
        oldDelegate.selectedIndex != selectedIndex ||
        oldDelegate.layout.cellWidth != layout.cellWidth ||
        oldDelegate.layout.cellHeight != layout.cellHeight ||
        oldDelegate.layout.leftAxisWidth != layout.leftAxisWidth ||
        oldDelegate.layout.topAxisHeight != layout.topAxisHeight ||
        oldDelegate.brightness != brightness ||
        oldDelegate.selectionColor != selectionColor ||
        oldDelegate.isEnglish != isEnglish ||
        oldDelegate.showAxes != showAxes;
  }
}
