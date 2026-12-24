import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/usage_text.dart';
import '../theme/app_theme_tokens.dart';
import 'session_runtime_control_panel.dart';

/// 根据推理强度关键字映射到 0~6 级精确档位，保证 low/medium/high/xhigh/max/ultra 各有不同点数。
int reasoningEffortIconLevel(String? effort) {
  final normalized = effort?.trim().toLowerCase() ?? '';
  if (normalized.isEmpty) return 0;
  switch (normalized) {
    case 'none':
    case 'off':
    case 'disabled':
      return 0;
    case 'minimal':
    case 'low':
      return 1;
    case 'medium':
      return 2;
    case 'high':
      return 3;
    case 'xhigh':
      return 4;
    case 'max':
      return 5;
    case 'ultra':
      return 6;
    default:
      return 2;
  }
}

/// 紧凑思考/头脑推理强度图标：以头脑轮廓表达思考语义，右侧以 2×3 点阵精确区分 0~6 级强度。
class SessionReasoningEffortIcon extends StatelessWidget {
  const SessionReasoningEffortIcon({
    super.key,
    required this.effort,
    this.size = 15,
    this.activeColor,
    this.inactiveColor,
  });

  final String? effort;
  final double size;
  final Color? activeColor;
  final Color? inactiveColor;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final normalized = effort?.trim().toLowerCase() ?? '';
    final level = reasoningEffortIconLevel(effort);
    final resolvedActive =
        activeColor ??
        (normalized == 'ultra'
            ? SessionRuntimeControlPanel.ultraAccent
            : tokens.accent);
    final resolvedInactive =
        inactiveColor ?? tokens.textMuted.withValues(alpha: 0.28);
    final iconColor = level == 0
        ? tokens.textMuted.withValues(alpha: 0.72)
        : level == 1
        ? resolvedActive.withValues(alpha: 0.84)
        : resolvedActive;
    final iconData = level <= 1
        ? Icons.psychology_outlined
        : Icons.psychology_rounded;

    return Semantics(
      label:
          '${context.tr('推理强度')}: ${UsageText.reasoningEffortDisplayName(effort)}',
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(iconData, size: size, color: iconColor),
          const SizedBox(width: 2),
          SizedBox(
            width: 7,
            height: size - 2,
            child: CustomPaint(
              painter: _ReasoningEffortDotsPainter(
                level: level,
                activeColor: resolvedActive,
                inactiveColor: resolvedInactive,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ReasoningEffortDotsPainter extends CustomPainter {
  const _ReasoningEffortDotsPainter({
    required this.level,
    required this.activeColor,
    required this.inactiveColor,
  });

  final int level;
  final Color activeColor;
  final Color inactiveColor;

  @override
  void paint(Canvas canvas, Size size) {
    const cols = 2;
    const rows = 3;
    final radius = (size.width / 5.2).clamp(1.0, 1.35);
    final colStep = cols > 1 ? size.width - radius * 2 : 0.0;
    final rowStep = rows > 1 ? (size.height - radius * 2) / (rows - 1) : 0.0;

    // 2 列 × 3 行：先从左列自下而上点亮 1~3 颗，再从右列自下而上点亮 4~6 颗（xhigh=4, max=5, ultra=6）。
    for (var i = 0; i < cols * rows; i += 1) {
      final col = i ~/ rows;
      final rowFromBottom = i % rows;
      final cx = radius + col * colStep;
      final cy = size.height - radius - rowFromBottom * rowStep;
      final paint = Paint()
        ..color = i < level ? activeColor : inactiveColor
        ..style = PaintingStyle.fill;
      canvas.drawCircle(Offset(cx, cy), radius, paint);
    }
  }

  @override
  bool shouldRepaint(covariant _ReasoningEffortDotsPainter oldDelegate) =>
      oldDelegate.level != level ||
      oldDelegate.activeColor != activeColor ||
      oldDelegate.inactiveColor != inactiveColor;
}
