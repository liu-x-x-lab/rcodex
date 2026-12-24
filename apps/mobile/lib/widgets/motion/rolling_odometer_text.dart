import 'dart:async';

import 'package:flutter/material.dart';

import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';

/// 机械里程表滚动文本（UI 标尺：320ms 变化数字位 ±100% 行高滚动 + 300ms 胶囊背光微闪）：
/// - 静态/首次渲染时输出单个 [Text]，保持零额外布局节点与完整测试/语义兼容；
/// - 数值变化时仅让发生变化的数字位垂直滚动就位，符号 `$ . , K M` 固定不动；
/// - 配合 [FontFeature.tabularFigures()]，涨绿/跌琥珀胶囊背光微闪 300ms 后渐隐。
class RollingOdometerText extends StatefulWidget {
  const RollingOdometerText({
    super.key,
    required this.text,
    this.numericValue,
    this.style,
    this.textKey,
    this.maxLines = 1,
    this.overflow = TextOverflow.ellipsis,
    this.isTokenMetric = false,
    this.flashPadding = const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
  });

  final String text;
  final double? numericValue;
  final TextStyle? style;
  final Key? textKey;
  final int maxLines;
  final TextOverflow overflow;
  final bool isTokenMetric;
  final EdgeInsets flashPadding;

  @override
  State<RollingOdometerText> createState() => _RollingOdometerTextState();
}

class _RollingOdometerTextState extends State<RollingOdometerText>
    with SingleTickerProviderStateMixin {
  late final AnimationController _rollController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 320),
  );

  String _previousText = '';
  double? _previousNumeric;
  int _direction = 1;
  bool _rolling = false;
  Color? _flashBg;
  Timer? _flashTimer;

  @override
  void initState() {
    super.initState();
    _previousText = widget.text;
    _previousNumeric = widget.numericValue;
    _rollController.addStatusListener((status) {
      if (status == AnimationStatus.completed && mounted) {
        setState(() {
          _rolling = false;
          _previousText = widget.text;
        });
      }
    });
  }

  @override
  void didUpdateWidget(covariant RollingOdometerText oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.text == widget.text) return;

    final prevVal = _previousNumeric;
    final nextVal = widget.numericValue;
    if (prevVal != null &&
        nextVal != null &&
        prevVal.isFinite &&
        nextVal.isFinite &&
        nextVal != prevVal) {
      _direction = nextVal > prevVal ? 1 : -1;
      final motion = context.appThemeTokens.motion;
      _flashBg = widget.isTokenMetric
          ? motion.opticalAccent.withValues(alpha: 0.14)
          : (nextVal > prevVal ? motion.ringSuccessGlow : motion.ringWarningGlow);
      _flashTimer?.cancel();
      _flashTimer = Timer(const Duration(milliseconds: 300), () {
        if (mounted) {
          setState(() => _flashBg = null);
        }
      });
    } else {
      _direction = 1;
    }
    _previousNumeric = nextVal;

    if (AppMotion.isReduced(context) ||
        oldWidget.text == '--' ||
        widget.text == '--') {
      _previousText = widget.text;
      _rolling = false;
      return;
    }

    _previousText = oldWidget.text;
    _rolling = true;
    _rollController.duration = const Duration(milliseconds: 320);
    _rollController.forward(from: 0);
  }

  @override
  void dispose() {
    _flashTimer?.cancel();
    _rollController.dispose();
    super.dispose();
  }

  bool _isDigit(String ch) =>
      ch.codeUnitAt(0) >= 48 && ch.codeUnitAt(0) <= 57;

  @override
  Widget build(BuildContext context) {
    final baseStyle = (widget.style ?? const TextStyle()).copyWith(
      fontFeatures: const [FontFeature.tabularFigures()],
    );
    final lineHeight = (baseStyle.fontSize ?? 14) * (baseStyle.height ?? 1.25);

    final Widget core;
    if (!_rolling) {
      core = Text(
        widget.text,
        key: widget.textKey,
        maxLines: widget.maxLines,
        overflow: widget.overflow,
        style: baseStyle,
      );
    } else {
      final nextChars = widget.text.split('');
      final prevPadded = _previousText.padLeft(nextChars.length, ' ');

      core = AnimatedBuilder(
        animation: _rollController,
        builder: (context, _) {
          final t = AppMotion.bouncyCurve
              .transform(_rollController.value.clamp(0.0, 1.0));
          final fadeOut = (1.0 - _rollController.value * 1.4).clamp(0.0, 1.0);
          final fadeIn = (_rollController.value * 1.3).clamp(0.0, 1.0);

          return Row(
            key: widget.textKey,
            mainAxisSize: MainAxisSize.min,
            children: [
              for (var i = 0; i < nextChars.length; i += 1)
                () {
                  final nextCh = nextChars[i];
                  final prevCh = prevPadded[i];
                  final changed =
                      prevCh != nextCh && (_isDigit(nextCh) || _isDigit(prevCh));
                  if (!changed) {
                    return Text(nextCh, style: baseStyle);
                  }
                  return ClipRect(
                    child: Stack(
                      alignment: Alignment.center,
                      children: [
                        if (prevCh != ' ')
                          Opacity(
                            opacity: fadeOut,
                            child: Transform.translate(
                              offset: Offset(0, -lineHeight * _direction * t),
                              child: Text(prevCh, style: baseStyle),
                            ),
                          ),
                        Opacity(
                          opacity: fadeIn,
                          child: Transform.translate(
                            offset: Offset(
                              0,
                              lineHeight * _direction * (1.0 - t),
                            ),
                            child: Text(nextCh, style: baseStyle),
                          ),
                        ),
                      ],
                    ),
                  );
                }(),
            ],
          );
        },
      );
    }

    if (_flashBg == null && !_rolling) {
      return core;
    }

    return AnimatedContainer(
      duration: AppMotion.resolveCrossFade(
        context,
        normal: const Duration(milliseconds: 300),
      ),
      padding: _flashBg != null ? widget.flashPadding : EdgeInsets.zero,
      decoration: BoxDecoration(
        color: _flashBg ?? Colors.transparent,
        borderRadius: BorderRadius.circular(6),
      ),
      child: core,
    );
  }
}
