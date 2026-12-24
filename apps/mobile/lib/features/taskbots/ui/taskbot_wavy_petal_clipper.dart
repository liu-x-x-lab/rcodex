import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/material.dart';

/// 9 态花瓣波动与不对称拉扯预设（严格对齐定稿原型 JELLY_STATE_PRESETS）。
class TaskBotJellyPreset {
  const TaskBotJellyPreset({
    required this.petal,
    required this.asym,
    required this.speed,
    required this.autoTugChance,
    required this.tugPower,
  });

  final double petal;
  final double asym;
  final double speed;
  final double autoTugChance;
  final double tugPower;

  static const idle = TaskBotJellyPreset(
    petal: 0.036,
    asym: 0.015,
    speed: 0.85,
    autoTugChance: 0.30,
    tugPower: 0.52,
  );
  static const warming = TaskBotJellyPreset(
    petal: 0.044,
    asym: 0.022,
    speed: 1.55,
    autoTugChance: 0.65,
    tugPower: 0.88,
  );
  static const thinking = TaskBotJellyPreset(
    petal: 0.042,
    asym: 0.020,
    speed: 1.20,
    autoTugChance: 0.52,
    tugPower: 0.76,
  );
  static const working = TaskBotJellyPreset(
    petal: 0.048,
    asym: 0.025,
    speed: 1.95,
    autoTugChance: 0.80,
    tugPower: 1.02,
  );
  static const patrolling = TaskBotJellyPreset(
    petal: 0.040,
    asym: 0.018,
    speed: 1.30,
    autoTugChance: 0.45,
    tugPower: 0.70,
  );
  static const waiting = TaskBotJellyPreset(
    petal: 0.045,
    asym: 0.023,
    speed: 1.45,
    autoTugChance: 0.68,
    tugPower: 0.92,
  );
  static const celebrating = TaskBotJellyPreset(
    petal: 0.054,
    asym: 0.028,
    speed: 2.35,
    autoTugChance: 0.92,
    tugPower: 1.22,
  );
  static const resting = TaskBotJellyPreset(
    petal: 0.024,
    asym: 0.008,
    speed: 0.22,
    autoTugChance: 0.0,
    tugPower: 0.0,
  );
  static const error = TaskBotJellyPreset(
    petal: 0.030,
    asym: 0.010,
    speed: 0.30,
    autoTugChance: 0.0,
    tugPower: 0.0,
  );

  static TaskBotJellyPreset forState(String stateKey) => switch (stateKey) {
    'warming' => warming,
    'thinking' => thinking,
    'working' => working,
    'patrolling' => patrolling,
    'waiting' => waiting,
    'celebrating' => celebrating,
    'resting' => resting,
    'error' => error,
    _ => idle,
  };
}

/// 管理员拍板定稿：中档收敛圆润 8 花瓣 + 18 节点低阻尼耦合质点弹簧物理引擎。
/// 仅驱动边缘 ClipPath 与描边/光晕，内部头像画面正向稳定不旋转。
class TaskBotWavyPetalEngine extends ChangeNotifier {
  TaskBotWavyPetalEngine({math.Random? random})
    : _random = random ?? math.Random();

  static const int nodeCount = 18;
  static const int sampleCount = 96;
  static const int petalCount = 8;
  static const double baseNorm = 0.428;

  // 定稿中档物理参数（k=190, c=4.4, coupling=64, 宽高斯核 σ²=0.44）。
  static const double stiffness = 190.0;
  static const double damping = 4.4;
  static const double coupling = 64.0;
  static const double pokeGain = 1.02;

  final math.Random _random;
  final Float64List _disp = Float64List(nodeCount);
  final Float64List _vel = Float64List(nodeCount);
  final Float64List _acc = Float64List(nodeCount);

  double _timeSec = 1.6;
  double _nextAutoTugIn = 0.45;
  double _rotationRad = 0.0;
  double _rotationSpeed = 0.0;
  double _petal = TaskBotJellyPreset.idle.petal;
  double _asym = TaskBotJellyPreset.idle.asym;
  double _speed = TaskBotJellyPreset.idle.speed;
  bool _activeMotion = false;
  double _ampMult = 1.0;
  double _warpMult = 1.0;
  int _version = 0;

  int get version => _version;
  double get timeSec => _timeSec;
  double get rotationRad => _rotationRad;

  void syncStaticMode({
    required String stateKey,
    required bool reduced,
    required bool disabled,
  }) {
    final preset = TaskBotJellyPreset.forState(stateKey);
    _petal = preset.petal;
    _asym = preset.asym;
    _speed = preset.speed;
    _rotationRad = 0.0;
    _rotationSpeed = 0.0;
    _activeMotion = false;
    _ampMult = disabled ? 0.65 : (reduced ? 0.78 : 1.0);
    _warpMult = disabled ? 0.70 : 1.0;
    for (var i = 0; i < nodeCount; i++) {
      _disp[i] = 0;
      _vel[i] = 0;
    }
    _version++;
  }

  /// 向指定方向施加宽核果冻拉扯冲量，带动相邻 2~3 片花瓣温柔联动回弹。
  void tugAtAngle(double angleRad, {double strength = 1.0}) {
    final gain = strength * pokeGain;
    for (var i = 0; i < nodeCount; i++) {
      final theta = (i / nodeCount) * math.pi * 2;
      final diff = math.atan2(
        math.sin(theta - angleRad),
        math.cos(theta - angleRad),
      );
      final localPull = math.exp(-(diff * diff) / 0.44);
      final waistPinch = math.exp(-math.pow(diff.abs() - 1.35, 2) / 0.38);
      final oppositeRecoil = math.exp(-math.pow(diff.abs() - math.pi, 2) / 0.62);
      _vel[i] +=
          (localPull * 1.10 - waistPinch * 0.38 + oppositeRecoil * 0.22) * gain;
    }
  }

  void triggerImpulse(double amount) {
    final a1 = _random.nextDouble() * math.pi * 2;
    final a2 = a1 + 1.55 + _random.nextDouble() * 1.2;
    tugAtAngle(a1, strength: amount * 1.25);
    tugAtAngle(a2, strength: -amount * 0.65);
  }

  /// 步进一帧（最大 dt 钳位 0.033s 防切后台回来后弹簧爆炸）。
  void step(double dtSec, {required String stateKey, required bool vivid}) {
    final dt = dtSec.clamp(0.0, 0.033);
    final tgt = TaskBotJellyPreset.forState(stateKey);
    final lerpFactor = (dt * 6.5).clamp(0.0, 1.0);
    final prevPetal = _petal;
    final prevAsym = _asym;
    final prevSpeed = _speed;
    _petal += (tgt.petal - _petal) * lerpFactor;
    _asym += (tgt.asym - _asym) * lerpFactor;
    _speed += (tgt.speed - _speed) * lerpFactor;
    _activeMotion = vivid;
    _ampMult = vivid ? 1.0 : 0.78;
    _warpMult = 1.0;

    var changed =
        vivid ||
        (_petal - prevPetal).abs() > 1e-5 ||
        (_asym - prevAsym).abs() > 1e-5 ||
        (_speed - prevSpeed).abs() > 1e-5;

    if (vivid) {
      _timeSec += dt * _speed;
      // 执行中/预热时由 Q 弹花瓣轮廓自身平滑旋转（内部头像画面保持正向不转），替代外圈旋转弧。
      final targetRotSpeed = switch (stateKey) {
        'working' => 1.45,
        'warming' => 1.05,
        _ => 0.0,
      };
      _rotationSpeed += (targetRotSpeed - _rotationSpeed) * lerpFactor;
      if (_rotationSpeed.abs() > 1e-4) {
        _rotationRad = (_rotationRad + dt * _rotationSpeed) % (math.pi * 2);
      } else {
        _rotationSpeed = 0.0;
      }
      _nextAutoTugIn -= dt;
      if (_nextAutoTugIn <= 0) {
        if (_random.nextDouble() < tgt.autoTugChance) {
          final angle = _random.nextDouble() * math.pi * 2;
          tugAtAngle(
            angle,
            strength: tgt.tugPower * (0.8 + _random.nextDouble() * 0.55),
          );
        }
        _nextAutoTugIn = 0.55 + _random.nextDouble() * 0.95;
      }

      // 3 次子步积分保证高刚度 k=190 下数值稳定、Q 弹干脆。
      final subDt = dt / 3.0;
      for (var s = 0; s < 3; s++) {
        for (var i = 0; i < nodeCount; i++) {
          final prev = _disp[(i - 1 + nodeCount) % nodeCount];
          final next = _disp[(i + 1) % nodeCount];
          final neighborForce = coupling * (prev + next - 2 * _disp[i]);
          _acc[i] = -stiffness * _disp[i] - damping * _vel[i] + neighborForce;
        }
        for (var i = 0; i < nodeCount; i++) {
          _vel[i] += _acc[i] * subDt;
          _disp[i] += _vel[i] * subDt;
        }
      }
    } else {
      for (var i = 0; i < nodeCount; i++) {
        if (_disp[i].abs() > 1e-5 || _vel[i] != 0) {
          changed = true;
        }
        _disp[i] = _disp[i].abs() <= 1e-5 ? 0 : _disp[i] * 0.84;
        _vel[i] = 0;
      }
    }

    if (!changed) return;
    _version++;
    notifyListeners();
  }

  double _sampleSpring(double theta) {
    final norm = ((theta / (math.pi * 2)) % 1.0 + 1.0) % 1.0;
    final u = norm * nodeCount;
    final i1 = u.floor() % nodeCount;
    final f = u - u.floor();
    final i0 = (i1 - 1 + nodeCount) % nodeCount;
    final i2 = (i1 + 1) % nodeCount;
    final i3 = (i1 + 2) % nodeCount;
    final v0 = _disp[i0];
    final v1 = _disp[i1];
    final v2 = _disp[i2];
    final v3 = _disp[i3];
    // Catmull-Rom 1D 样条插值。
    return 0.5 *
        ((2 * v1) +
            (-v0 + v2) * f +
            (2 * v0 - 5 * v1 + 4 * v2 - v3) * f * f +
            (-v0 + 3 * v1 - 3 * v2 + v3) * f * f * f);
  }

  /// 计算指定角度的归一化半径（锁定 `[0.362, 0.488]`，保证人脸绝不裁切且饱满圆润）。
  double radiusAt(double theta, {bool includeSpring = true}) {
    final petalAmp = _petal * _ampMult;
    final asymAmp = _asym * _ampMult;
    final warpGain = _warpMult;
    final t = _timeSec;

    final warpedTheta =
        theta +
        (0.075 * math.sin(2 * theta + t * 0.85 + 0.5) +
                0.045 * math.cos(3 * theta - t * 1.15 + 2.1)) *
            warpGain;
    final env = (0.98 +
            0.18 * math.sin(2 * theta - t * 1.05 + 0.8) +
            0.10 * math.cos(3 * theta + t * 1.42 + 3.1))
        .clamp(0.74, 1.24);
    final petalWave = math.cos(petalCount * warpedTheta + t * 0.72) * petalAmp * env;
    final asymTug =
        (math.sin(2 * theta + t * 1.22 + 0.3) * 0.58 +
                math.sin(3 * theta - t * 1.56 + 2.4) * 0.32 +
                math.cos(4 * theta + t * 0.92 + 4.2) * 0.10) *
            asymAmp;
    final springTerm = (includeSpring && _activeMotion)
        ? _sampleSpring(theta)
        : 0.0;
    return (baseNorm + petalWave + asymTug + springTerm).clamp(0.362, 0.488);
  }

  /// 生成与画幅同源的闭合花瓣路径（可选外扩 [expandNorm] 用于光晕与描边）。
  Path buildPath(Size size, {double expandPx = 0, bool auraBoost = false}) {
    final path = Path();
    final cx = size.width / 2;
    final cy = size.height / 2;
    final dim = math.min(size.width, size.height);
    for (var i = 0; i < sampleCount; i++) {
      final theta = (i / sampleCount) * math.pi * 2;
      final contourTheta = theta - _rotationRad;
      final rNorm = radiusAt(contourTheta);
      var r = rNorm * dim + expandPx;
      if (auraBoost && _activeMotion) {
        final s = _sampleSpring(contourTheta);
        if (s > 0) r += s * dim * 0.44;
      }
      final x = cx + math.cos(theta) * r;
      final y = cy + math.sin(theta) * r;
      if (i == 0) {
        path.moveTo(x, y);
      } else {
        path.lineTo(x, y);
      }
    }
    path.close();
    return path;
  }
}

/// 裁切头像画像为定稿收敛不对称 8 花瓣剪影（图像自身正向不旋转）。
class TaskBotWavyPetalClipper extends CustomClipper<Path> {
  const TaskBotWavyPetalClipper({
    required this.engine,
    required this.version,
  });

  final TaskBotWavyPetalEngine engine;
  final int version;

  @override
  Path getClip(Size size) => engine.buildPath(size);

  @override
  bool shouldReclip(covariant TaskBotWavyPetalClipper oldClipper) =>
      oldClipper.version != version || !identical(oldClipper.engine, engine);
}

/// 与 [TaskBotWavyPetalClipper] 同源的贴边切口描边、语义花瓣环与底层柔晕绘制器。
class TaskBotWavyPetalBorderPainter extends CustomPainter {
  const TaskBotWavyPetalBorderPainter({
    required this.engine,
    required this.version,
    required this.cutoutColor,
    required this.ringColor,
    required this.ringOpacity,
    required this.strokeWidth,
    this.drawAura = true,
  });

  final TaskBotWavyPetalEngine engine;
  final int version;
  final Color cutoutColor;
  final Color ringColor;
  final double ringOpacity;
  final double strokeWidth;
  final bool drawAura;

  @override
  void paint(Canvas canvas, Size size) {
    final basePath = engine.buildPath(size);

    if (drawAura && ringOpacity > 0.01) {
      final auraPath = engine.buildPath(
        size,
        expandPx: math.max(2.5, size.shortestSide * 0.045),
        auraBoost: true,
      );
      canvas.drawPath(
        auraPath,
        Paint()
          ..style = PaintingStyle.fill
          ..color = ringColor.withValues(alpha: 0.14 * ringOpacity),
      );
    }

    // 切口描边避免多彩真人头像与语义环边缘混色。
    canvas.drawPath(
      basePath,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeJoin = StrokeJoin.round
        ..strokeWidth = strokeWidth + 1.4
        ..color = cutoutColor,
    );

    if (ringOpacity > 0.01) {
      canvas.drawPath(
        basePath,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeJoin = StrokeJoin.round
          ..strokeWidth = strokeWidth
          ..color = ringColor.withValues(alpha: ringOpacity),
      );
    }
  }

  @override
  bool shouldRepaint(covariant TaskBotWavyPetalBorderPainter oldDelegate) =>
      oldDelegate.version != version ||
      oldDelegate.cutoutColor != cutoutColor ||
      oldDelegate.ringColor != ringColor ||
      oldDelegate.ringOpacity != ringOpacity ||
      oldDelegate.strokeWidth != strokeWidth ||
      oldDelegate.drawAura != drawAura;
}
