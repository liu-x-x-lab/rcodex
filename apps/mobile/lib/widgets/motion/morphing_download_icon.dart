import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../features/session_detail/state/preview_access.dart';
import '../../l10n/app_text.dart';
import '../../utils/app_haptics.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_toast.dart';
import 'rcodex_pressable.dart';

/// 紧凑文件行 30×30 原地下载按钮状态。
enum CompactDownloadPhase { idle, downloading, done, saved, error }

@immutable
class CompactDownloadVisualState {
  const CompactDownloadVisualState({
    this.phase = CompactDownloadPhase.idle,
    this.progress,
  });

  const CompactDownloadVisualState.idle()
    : phase = CompactDownloadPhase.idle,
      progress = null;

  final CompactDownloadPhase phase;
  final double? progress;
}

/// 严格锁死 30×30px 空间的原地变形下载按钮：
/// - [idle]：下载箭头 + 按压 0.88 微缩；
/// - [downloading]：平滑切出 22px 进度环（确定进度或不确定流光弧）+ 中心取消点；
/// - [done]：弹性绿色对勾 + 轻触感，1.2s 后自动转为 [saved]（已下载/打开图标）；
/// - [error]：±3px 轻抖 + 警示双震 + 重试箭头。
class MorphingDownloadIcon extends StatefulWidget {
  const MorphingDownloadIcon({
    super.key,
    required this.state,
    required this.onTap,
    this.buttonKey,
    this.onOpenSaved,
  });

  final CompactDownloadVisualState state;
  final VoidCallback? onTap;
  final VoidCallback? onOpenSaved;
  final Key? buttonKey;

  @override
  State<MorphingDownloadIcon> createState() => _MorphingDownloadIconState();
}

class _MorphingDownloadIconState extends State<MorphingDownloadIcon>
    with TickerProviderStateMixin {
  late final AnimationController _spinController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  );
  late final AnimationController _errorShakeController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 300),
  );

  @override
  void initState() {
    super.initState();
  }

  @override
  void didUpdateWidget(covariant MorphingDownloadIcon oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.state.phase != widget.state.phase &&
        widget.state.phase == CompactDownloadPhase.error &&
        !AppMotion.isReduced(context)) {
      _errorShakeController.forward(from: 0);
    }
    _syncLoops();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncLoops();
  }

  void _syncLoops() {
    final indeterminate =
        widget.state.phase == CompactDownloadPhase.downloading &&
        widget.state.progress == null &&
        !AppMotion.isReduced(context);
    if (indeterminate) {
      if (!_spinController.isAnimating) {
        _spinController.repeat();
      }
    } else {
      _spinController.stop();
    }
  }

  @override
  void dispose() {
    _spinController.dispose();
    _errorShakeController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final motion = tokens.motion;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final phase = widget.state.phase;
    final reduced = AppMotion.isReduced(context);

    final String tooltip = switch (phase) {
      CompactDownloadPhase.idle => context.tr('下载'),
      CompactDownloadPhase.downloading => context.tr('取消下载'),
      CompactDownloadPhase.done || CompactDownloadPhase.saved => context.tr('已下载'),
      CompactDownloadPhase.error => context.tr('重试下载'),
    };

    final VoidCallback? effectiveTap = switch (phase) {
      CompactDownloadPhase.saved => widget.onOpenSaved ?? widget.onTap,
      _ => widget.onTap,
    };

    final Widget iconCore = switch (phase) {
      CompactDownloadPhase.idle => Icon(
        Icons.download_rounded,
        key: const ValueKey('dl-idle'),
        size: 17,
        color: tokens.textSecondary,
      ),
      CompactDownloadPhase.downloading => RepaintBoundary(
        key: const ValueKey('dl-progress'),
        child: SizedBox.square(
          dimension: 22,
          child: AnimatedBuilder(
            animation: _spinController,
            builder: (context, _) {
              return CustomPaint(
                painter: _RingProgressPainter(
                  progress: widget.state.progress,
                  spin: _spinController.value,
                  trackColor: tokens.border.withValues(
                    alpha: isDark ? 0.65 : 0.72,
                  ),
                  arcColor: motion.opticalAccent,
                  dotColor: tokens.textSecondary,
                ),
              );
            },
          ),
        ),
      ),
      CompactDownloadPhase.done => Icon(
        Icons.check_circle_rounded,
        key: const ValueKey('dl-done'),
        size: 18,
        color: motion.ringSuccess,
      ),
      CompactDownloadPhase.saved => Icon(
        Icons.file_open_outlined,
        key: const ValueKey('dl-saved'),
        size: 17,
        color: motion.ringSuccess.withValues(alpha: 0.88),
      ),
      CompactDownloadPhase.error => Icon(
        Icons.refresh_rounded,
        key: const ValueKey('dl-error'),
        size: 17,
        color: motion.ringDanger,
      ),
    };

    return Tooltip(
      message: tooltip,
      child: SizedBox(
        width: 30,
        height: 30,
        child: RcodexPressable(
          enabled: effectiveTap != null,
          pressedScale: 0.88,
          onTap: effectiveTap,
          child: AnimatedBuilder(
            animation: _errorShakeController,
            builder: (context, child) {
              final dx = _errorShakeController.isAnimating
                  ? math.sin(_errorShakeController.value * math.pi * 4) *
                        3.0 *
                        (1.0 - _errorShakeController.value)
                  : 0.0;
              return Transform.translate(offset: Offset(dx, 0), child: child);
            },
            child: Center(
              // 保留外层 buttonKey 与语义按钮，兼容既有测试与无障碍定位。
              child: IconButton(
                key: widget.buttonKey,
                onPressed: effectiveTap,
                padding: EdgeInsets.zero,
                constraints: const BoxConstraints.tightFor(
                  width: 30,
                  height: 30,
                ),
                visualDensity: VisualDensity.compact,
                icon: AnimatedSwitcher(
                  duration: AppMotion.resolveCrossFade(
                    context,
                    normal: AppMotion.bouncyDuration,
                  ),
                  switchInCurve: reduced
                      ? Curves.easeOut
                      : (phase == CompactDownloadPhase.done
                            ? AppMotion.bouncyCurve
                            : AppMotion.snappyCurve),
                  switchOutCurve: AppMotion.exitCurve,
                  transitionBuilder: (child, animation) => FadeTransition(
                    opacity: animation,
                    child: ScaleTransition(
                      scale: reduced
                          ? const AlwaysStoppedAnimation<double>(1.0)
                          : Tween<double>(begin: 0.5, end: 1.0).animate(
                              animation,
                            ),
                      child: child,
                    ),
                  ),
                  child: iconCore,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _RingProgressPainter extends CustomPainter {
  const _RingProgressPainter({
    required this.progress,
    required this.spin,
    required this.trackColor,
    required this.arcColor,
    required this.dotColor,
  });

  final double? progress;
  final double spin;
  final Color trackColor;
  final Color arcColor;
  final Color dotColor;

  @override
  void paint(Canvas canvas, Size size) {
    final center = (Offset.zero & size).center;
    final radius = (size.shortestSide - 2.2) / 2;
    final trackPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.0
      ..color = trackColor;
    canvas.drawCircle(center, radius, trackPaint);

    final arcPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.2
      ..strokeCap = StrokeCap.round
      ..color = arcColor;

    final rect = Rect.fromCircle(center: center, radius: radius);
    if (progress != null) {
      final sweep = (progress!.clamp(0.05, 1.0)) * math.pi * 2;
      canvas.drawArc(rect, -math.pi / 2, sweep, false, arcPaint);
    } else {
      final start = -math.pi / 2 + spin * math.pi * 2;
      final sweepAngle = math.pi * (120 / 180);
      final gradient = SweepGradient(
        startAngle: 0,
        endAngle: sweepAngle,
        colors: [
          arcColor.withValues(alpha: 0.15),
          arcColor,
        ],
        transform: GradientRotation(start),
      );
      arcPaint.shader = gradient.createShader(rect);
      canvas.drawArc(rect, start, sweepAngle, false, arcPaint);
    }

    // 中心 6×6dp 微型取消指示方点
    final cancelPaint = Paint()..color = dotColor.withValues(alpha: 0.78);
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromCenter(center: center, width: 6, height: 6),
        const Radius.circular(1.5),
      ),
      cancelPaint,
    );
  }

  @override
  bool shouldRepaint(covariant _RingProgressPainter oldDelegate) {
    return oldDelegate.progress != progress ||
        oldDelegate.spin != spin ||
        oldDelegate.trackColor != trackColor ||
        oldDelegate.arcColor != arcColor;
  }
}

/// 紧凑文件页通用原地并发安全下载控制器（防重复并发下载、支持点击取消、自动回收临时文件）。
class CompactFileInlineDownloadController extends ChangeNotifier {
  final Map<String, CompactDownloadVisualState> _states =
      <String, CompactDownloadVisualState>{};
  final Map<String, SessionFileDownloadCancellation> _cancellations =
      <String, SessionFileDownloadCancellation>{};
  final Map<String, Timer> _doneTimers = <String, Timer>{};
  bool _disposed = false;

  CompactDownloadVisualState stateFor(String key) =>
      _states[key] ?? const CompactDownloadVisualState.idle();

  Future<void> triggerOrCancel({
    required BuildContext context,
    required String key,
    required String fileName,
    required Future<DownloadedSessionFile> Function(
      SessionFileDownloadCancellation cancellation,
      void Function(int received, int? total) onProgress,
    ) download,
  }) async {
    final current = stateFor(key);
    if (current.phase == CompactDownloadPhase.downloading) {
      _cancellations[key]?.cancel();
      _cancellations.remove(key);
      _states[key] = const CompactDownloadVisualState.idle();
      notifyListeners();
      return;
    }

    _doneTimers.remove(key)?.cancel();
    final cancellation = SessionFileDownloadCancellation();
    _cancellations[key] = cancellation;
    _states[key] = const CompactDownloadVisualState(
      phase: CompactDownloadPhase.downloading,
      progress: null,
    );
    notifyListeners();

    DownloadedSessionFile? downloaded;
    try {
      downloaded = await download(cancellation, (received, total) {
        if (_disposed || cancellation.isCancelled) return;
        final ratio = (total != null && total > 0)
            ? (received / total).clamp(0.0, 1.0)
            : null;
        _states[key] = CompactDownloadVisualState(
          phase: CompactDownloadPhase.downloading,
          progress: ratio,
        );
        notifyListeners();
      });

      if (_disposed || cancellation.isCancelled) {
        await downloaded.dispose();
        return;
      }

      final resolvedName = fileName.trim().isEmpty ? 'download' : fileName.trim();
      final saved = await SessionFileSaveService().save(
        resolvedName,
        downloaded.file,
      );
      if (_disposed) return;
      if (!saved) {
        _states[key] = const CompactDownloadVisualState.idle();
        notifyListeners();
        return;
      }

      AppHaptics.confirm();
      _states[key] = const CompactDownloadVisualState(
        phase: CompactDownloadPhase.done,
        progress: 1.0,
      );
      notifyListeners();
      if (context.mounted) {
        AppToast.showSuccess(context, context.tr('文件已保存。'));
      }
      _doneTimers[key] = Timer(const Duration(milliseconds: 1200), () {
        if (_disposed) return;
        _states[key] = const CompactDownloadVisualState(
          phase: CompactDownloadPhase.saved,
        );
        notifyListeners();
      });
    } catch (error) {
      if (_disposed || cancellation.isCancelled) return;
      AppHaptics.warning();
      _states[key] = const CompactDownloadVisualState(
        phase: CompactDownloadPhase.error,
      );
      notifyListeners();
      if (context.mounted) {
        AppToast.showError(
          context,
          error.toString().replaceFirst('Exception: ', ''),
        );
      }
    } finally {
      _cancellations.remove(key);
      await downloaded?.dispose();
    }
  }

  @override
  void dispose() {
    _disposed = true;
    for (final timer in _doneTimers.values) {
      timer.cancel();
    }
    _doneTimers.clear();
    for (final cancellation in _cancellations.values) {
      cancellation.cancel();
    }
    _cancellations.clear();
    super.dispose();
  }
}
