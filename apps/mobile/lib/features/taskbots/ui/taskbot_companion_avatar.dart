import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';

import '../../../di/app_scope.dart';
import '../../../models/taskbot.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import 'taskbot_avatar_ring_tokens.dart';
import 'taskbot_companion_avatar_rings.dart';
import 'taskbot_wavy_petal_clipper.dart';

/// 单智能体居中主角头像组件：
/// - `wavyPetal: true`：定稿收敛不对称 8 花瓣 Q 弹边缘裁切（图像自身正向不旋转），
///   用于 `Stage 64dp` / `EmptyHero 96dp` / `Spotlight 128dp`；
/// - `wavyPetal: false`：干净纯圆头像（`Compact 32dp`）；
/// - 全部循环 Ticker 受 [AppMotion.shouldRunAmbientLoop] 与前后台生命周期双重守卫。
class TaskBotCompanionAvatar extends StatefulWidget {
  const TaskBotCompanionAvatar({
    super.key,
    required this.avatar,
    required this.stateKey,
    required this.size,
    this.wavyPetal = true,
    this.strokeWidth = 2.1,
    this.chargeProgress = 0,
    this.impulseToken = 0,
    this.active = true,
  });

  final TaskBotAvatarConfig avatar;
  final String stateKey;
  final double size;
  final bool wavyPetal;
  final double strokeWidth;
  final double chargeProgress;
  final int impulseToken;

  /// 为 false 时（如隐藏的 Stage/Compact 交叉淡出副本）停止并释放全部循环 Ticker 防空转。
  final bool active;

  @override
  State<TaskBotCompanionAvatar> createState() => _TaskBotCompanionAvatarState();
}

class _TaskBotCompanionAvatarState extends State<TaskBotCompanionAvatar>
    with TickerProviderStateMixin, WidgetsBindingObserver {
  final TaskBotWavyPetalEngine _jellyEngine = TaskBotWavyPetalEngine();
  Ticker? _jellyTicker;
  Duration? _lastTick;
  WidgetsBinding? _binding;
  bool _appResumed = true;
  bool _lastRunAmbient = false;

  late final AnimationController _ambientController = AnimationController(
    vsync: this,
    duration: AppMotion.ambientDuration,
  );
  late final AnimationController _spinController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1800),
  );
  late final AnimationController _oneShotController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 420),
  );
  late final AnimationController _sweepController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 680),
  );

  @override
  void initState() {
    super.initState();
    _jellyEngine.syncStaticMode(
      stateKey: widget.stateKey,
      reduced: false,
      disabled: false,
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final nextBinding = AppScope.read(context).binding;
    if (!identical(_binding, nextBinding)) {
      _binding?.removeObserver(this);
      _binding = nextBinding;
      _binding?.addObserver(this);
    }
    _syncLoops(triggerStateTransition: false);
  }

  @override
  void didUpdateWidget(covariant TaskBotCompanionAvatar oldWidget) {
    super.didUpdateWidget(oldWidget);
    final stateChanged = oldWidget.stateKey != widget.stateKey;
    final impulseChanged = oldWidget.impulseToken != widget.impulseToken;
    final activeChanged = oldWidget.active != widget.active;
    if (stateChanged ||
        oldWidget.wavyPetal != widget.wavyPetal ||
        impulseChanged ||
        activeChanged) {
      _syncLoops(triggerStateTransition: stateChanged && widget.active);
      if (impulseChanged &&
          widget.active &&
          _lastRunAmbient &&
          widget.wavyPetal) {
        _jellyEngine.triggerImpulse(1.25);
      }
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final resumed = state == AppLifecycleState.resumed;
    if (_appResumed == resumed) return;
    _appResumed = resumed;
    if (mounted) _syncLoops(triggerStateTransition: false);
  }

  void _syncLoops({required bool triggerStateTransition}) {
    final runAmbient =
        widget.active &&
        AppMotion.shouldRunAmbientLoop(context) &&
        _appResumed;
    final reduced = AppMotion.isReduced(context);
    final disabled = AppMotion.disabled(context);
    _lastRunAmbient = runAmbient;

    if (!runAmbient || !widget.wavyPetal) {
      _jellyTicker?.stop();
      _jellyTicker?.dispose();
      _jellyTicker = null;
      _lastTick = null;
      _jellyEngine.syncStaticMode(
        stateKey: widget.stateKey,
        reduced: reduced,
        disabled: disabled,
      );
    } else {
      _jellyTicker ??= createTicker(_onJellyTick);
      if (!_jellyTicker!.isActive) {
        _lastTick = null;
        _jellyTicker!.start();
      }
    }

    if (!runAmbient) {
      _ambientController.stop();
      _spinController.stop();
      _oneShotController.stop();
      _sweepController.stop();
      _ambientController.value = 0;
      _spinController.value = 0;
      _oneShotController.value = 1;
      _sweepController.value = 0;
      return;
    }

    // 按当前 9 态精准启停循环 Ticker，避免静止态空转耗电。
    switch (widget.stateKey) {
      case 'thinking':
        _ambientController.duration = AppMotion.ambientDuration;
        if (!_ambientController.isAnimating) {
          _ambientController.repeat(reverse: true);
        }
        _spinController.stop();
      case 'patrolling':
        _ambientController.duration = AppMotion.heartbeatDuration;
        if (!_ambientController.isAnimating) _ambientController.repeat();
        _spinController.stop();
      case 'waiting':
        _ambientController.duration = const Duration(milliseconds: 1800);
        if (!_ambientController.isAnimating) {
          _ambientController.repeat(reverse: true);
        }
        _spinController.stop();
      case 'working':
        if (widget.wavyPetal) {
          _spinController.stop();
        } else {
          _spinController.duration = const Duration(milliseconds: 1800);
          if (!_spinController.isAnimating) _spinController.repeat();
        }
        _ambientController.stop();
      case 'warming':
        if (widget.wavyPetal) {
          _spinController.stop();
        } else {
          _spinController.duration = AppMotion.sendingArcDuration;
          if (!_spinController.isAnimating) _spinController.repeat();
        }
        _ambientController.stop();
      default:
        _ambientController.stop();
        _spinController.stop();
    }

    if (triggerStateTransition) {
      final strongImpulse = switch (widget.stateKey) {
        'warming' => 0.90,
        'waiting' => 0.85,
        'celebrating' => 1.35,
        'working' => 0.65,
        'error' => 0.60,
        _ => 0.35,
      };
      if (widget.wavyPetal) {
        _jellyEngine.triggerImpulse(strongImpulse);
      }
      if (widget.stateKey == 'warming' ||
          widget.stateKey == 'waiting' ||
          widget.stateKey == 'celebrating' ||
          widget.stateKey == 'error') {
        _oneShotController.duration = switch (widget.stateKey) {
          'celebrating' => const Duration(milliseconds: 420),
          'error' => const Duration(milliseconds: 280),
          _ => const Duration(milliseconds: 340),
        };
        _oneShotController.forward(from: 0);
      }
      if (widget.stateKey == 'celebrating') {
        _sweepController.forward(from: 0);
      }
    }
  }

  void _onJellyTick(Duration elapsed) {
    final prev = _lastTick;
    _lastTick = elapsed;
    if (prev == null) return;
    final dtSec = (elapsed - prev).inMicroseconds / 1000000.0;
    _jellyEngine.step(
      dtSec,
      stateKey: widget.stateKey,
      vivid: AppMotion.isVivid(context),
    );
  }

  @override
  void dispose() {
    _binding?.removeObserver(this);
    _jellyTicker?.dispose();
    _ambientController.dispose();
    _spinController.dispose();
    _oneShotController.dispose();
    _sweepController.dispose();
    _jellyEngine.dispose();
    super.dispose();
  }

  double _computeScale() {
    final vivid = _lastRunAmbient && AppMotion.isVivid(context);
    if (!vivid) return 1.0;
    final oneShot = _oneShotController.value;
    switch (widget.stateKey) {
      case 'warming':
        if (oneShot < 1.0) {
          return oneShot < 0.45
              ? 1.0 + 0.12 * (oneShot / 0.45)
              : 1.12 - 0.08 * ((oneShot - 0.45) / 0.55);
        }
        return 1.04;
      case 'thinking':
        return 1.02 + 0.03 * _ambientController.value;
      case 'working':
        return 1.06;
      case 'patrolling':
        return 1.02;
      case 'waiting':
        if (oneShot < 1.0) {
          return oneShot < 0.45
              ? 1.0 + 0.10 * (oneShot / 0.45)
              : 1.10 - 0.06 * ((oneShot - 0.45) / 0.55);
        }
        return 1.04;
      case 'celebrating':
        if (oneShot < 1.0) {
          if (oneShot < 0.40) return 1.0 + 0.16 * (oneShot / 0.40);
          if (oneShot < 0.72) return 1.16 - 0.19 * ((oneShot - 0.40) / 0.32);
          return 0.97 + 0.03 * ((oneShot - 0.72) / 0.28);
        }
        return 1.0;
      case 'resting':
        return 0.94;
      default:
        return 1.0;
    }
  }

  double _computeShakeX() {
    final vivid = _lastRunAmbient && AppMotion.isVivid(context);
    if (!vivid || widget.stateKey != 'error' || _oneShotController.value >= 1) {
      return 0;
    }
    final t = _oneShotController.value;
    if (t < 0.22) return -4.0 * (t / 0.22);
    if (t < 0.48) return -4.0 + 8.0 * ((t - 0.22) / 0.26);
    if (t < 0.74) return 4.0 - 6.0 * ((t - 0.48) / 0.26);
    return -2.0 * (1.0 - (t - 0.74) / 0.26);
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final style = TaskBotAvatarRingStyle.resolve(tokens, widget.stateKey);
    final isResting = widget.stateKey == 'resting';
    final vivid = _lastRunAmbient && AppMotion.isVivid(context);

    final avatarCore = TaskBotAvatar(
      avatar: widget.avatar,
      size: widget.size,
      stateKey: widget.stateKey,
      circular: !widget.wavyPetal,
      showAccessory: false,
      clipByParent: widget.wavyPetal,
    );

    return RepaintBoundary(
      child: AnimatedBuilder(
        animation: Listenable.merge([
          _ambientController,
          _spinController,
          _oneShotController,
          _sweepController,
          _jellyEngine,
        ]),
        builder: (context, _) {
          final ringOpacity = isResting
              ? 0.65
              : (vivid && widget.stateKey == 'thinking'
                    ? 0.65 + 0.35 * _ambientController.value
                    : 0.94);

          final Widget content = widget.wavyPetal
              ? CustomPaint(
                  painter: TaskBotWavyPetalBorderPainter(
                    engine: _jellyEngine,
                    version: _jellyEngine.version,
                    cutoutColor: style.cutout,
                    ringColor: style.ring,
                    ringOpacity: ringOpacity,
                    strokeWidth: widget.strokeWidth,
                    drawAura: true,
                  ),
                  child: SizedBox.square(
                    dimension: widget.size,
                    child: ClipPath(
                      clipper: TaskBotWavyPetalClipper(
                        engine: _jellyEngine,
                        version: _jellyEngine.version,
                      ),
                      child: Stack(
                        fit: StackFit.expand,
                        children: [
                          avatarCore,
                          if (vivid &&
                              widget.stateKey == 'celebrating' &&
                              _sweepController.isAnimating)
                            TaskBotSweepLightOverlay(
                              progress: _sweepController.value,
                              color: tokens.motion.sweepLight,
                            ),
                        ],
                      ),
                    ),
                  ),
                )
              : DecoratedBox(
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(
                      color: style.ring.withValues(alpha: ringOpacity),
                      width: widget.strokeWidth,
                    ),
                    boxShadow: isResting
                        ? null
                        : [BoxShadow(color: style.glow, blurRadius: 8)],
                  ),
                  child: Padding(
                    padding: EdgeInsets.all(widget.strokeWidth),
                    child: avatarCore,
                  ),
                );

          return Opacity(
            opacity: (vivid && isResting) ? 0.86 : 1.0,
            child: Transform.translate(
              offset: Offset(_computeShakeX(), 0),
              child: Transform.scale(
                scale: _computeScale(),
                child: SizedBox.square(
                  dimension: widget.size + (widget.wavyPetal ? 8 : 4),
                  child: Stack(
                    alignment: Alignment.center,
                    clipBehavior: Clip.none,
                    children: [
                      if (vivid && widget.stateKey == 'patrolling')
                        TaskBotRadarPulseRing(
                          size: widget.size,
                          progress: _ambientController.value,
                          color: style.ring,
                        ),
                      if (vivid &&
                          !widget.wavyPetal &&
                          (widget.stateKey == 'working' ||
                              widget.stateKey == 'warming'))
                        TaskBotSpinningArcRing(
                          size: widget.size + (widget.wavyPetal ? 8 : 2),
                          progress: _spinController.value,
                          startColor: widget.stateKey == 'working'
                              ? style.ring
                              : style.secondary,
                          endColor: widget.stateKey == 'working'
                              ? style.secondary
                              : style.ring.withValues(alpha: 0.15),
                          strokeWidth: widget.strokeWidth + 0.4,
                        ),
                      content,
                      if (widget.chargeProgress > 0)
                        TaskBotLongPressChargeRing(
                          size: widget.size + 12,
                          progress: widget.chargeProgress.clamp(0.0, 1.0),
                          startColor: tokens.motion.chargeRingStart,
                          endColor: tokens.motion.chargeRingEnd,
                        ),
                    ],
                  ),
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}
