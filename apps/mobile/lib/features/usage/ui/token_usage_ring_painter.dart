part of 'token_usage_breakdown_chart.dart';

class _BreakdownRingPainter extends CustomPainter {
  const _BreakdownRingPainter({
    required this.items,
    required this.total,
    required this.selectedIndex,
    required this.progress,
    required this.trackColor,
    required this.textColor,
    required this.mutedColor,
    required this.centerValue,
    required this.centerSub,
    required this.textDirection,
    required this.fontFamily,
  });

  final List<_BreakdownItem> items;
  final int total;
  final int? selectedIndex;
  final double progress;
  final Color trackColor;
  final Color textColor;
  final Color mutedColor;
  final String centerValue;
  final String centerSub;
  final TextDirection textDirection;
  final String? fontFamily;

  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero);
    final radius = math.min(size.width, size.height) / 2 - 12;
    const strokeWidth = 16.0;
    final basePaint = Paint()
      ..color = trackColor.withValues(alpha: 0.45)
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth;
    canvas.drawCircle(center, radius, basePaint);

    if (total > 0) {
      var start = -math.pi / 2;
      for (var i = 0; i < items.length; i += 1) {
        final item = items[i];
        if (item.value <= 0) continue;
        final sweep = item.value / total * math.pi * 2 * progress;
        final isSelected = selectedIndex == i;
        final dimmed = selectedIndex != null && !isSelected;
        final mid = start + sweep / 2;
        final popOffset = isSelected
            ? Offset(math.cos(mid) * 3.0, math.sin(mid) * 3.0)
            : Offset.zero;
        final arcRect = Rect.fromCircle(
          center: center + popOffset,
          radius: radius,
        );
        canvas.drawArc(
          arcRect,
          start,
          math.max(0, sweep - 0.025),
          false,
          Paint()
            ..color = dimmed ? item.color.withValues(alpha: 0.35) : item.color
            ..style = PaintingStyle.stroke
            ..strokeCap = StrokeCap.butt
            ..strokeWidth = isSelected ? strokeWidth + 2.0 : strokeWidth,
        );
        start += sweep;
      }
    }

    final valuePainter = _textPainter(
      centerValue,
      19,
      textColor,
      FontWeight.w800,
    );
    final labelPainter = _textPainter(centerSub, 10.5, mutedColor);
    valuePainter.paint(
      canvas,
      Offset(
        center.dx - valuePainter.width / 2,
        center.dy - valuePainter.height + 2,
      ),
    );
    labelPainter.paint(
      canvas,
      Offset(center.dx - labelPainter.width / 2, center.dy + 4),
    );
  }

  TextPainter _textPainter(
    String text,
    double fontSize,
    Color color, [
    FontWeight fontWeight = FontWeight.w400,
  ]) {
    return TextPainter(
      text: TextSpan(
        text: text,
        style: TextStyle(
          fontFamily: fontFamily,
          fontSize: fontSize,
          color: color,
          fontWeight: fontWeight,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
      textDirection: textDirection,
      maxLines: 1,
    )..layout();
  }

  @override
  bool shouldRepaint(covariant _BreakdownRingPainter oldDelegate) {
    return oldDelegate.total != total ||
        oldDelegate.progress != progress ||
        oldDelegate.items != items ||
        oldDelegate.selectedIndex != selectedIndex ||
        oldDelegate.centerValue != centerValue ||
        oldDelegate.centerSub != centerSub ||
        oldDelegate.trackColor != trackColor ||
        oldDelegate.textColor != textColor;
  }
}

class _BreakdownItem {
  const _BreakdownItem({
    required this.label,
    required this.value,
    required this.color,
    this.costUsd,
  });

  final String label;
  final int value;
  final Color color;
  final double? costUsd;
}
