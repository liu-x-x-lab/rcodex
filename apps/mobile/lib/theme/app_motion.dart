import '../di/platform_binding.dart';
import 'package:flutter/material.dart';

import 'app_theme_tokens.dart';

/// App 动效风格三档偏好：
/// - [vivid] 潮酷灵动（默认）：启用物理弹性、状态光环与仪式感微动效。
/// - [minimal] 极简克制：所有弹跳、粒子与大幅位移降级为 150ms Cross-fade。
/// - [system] 减弱动态：遵循系统动画开关，系统开启「减弱动态效果」时自动降级。
enum AppMotionStylePreset {
  vivid('vivid', '潮酷灵动', ''),
  minimal('minimal', '极简克制', ''),
  system('system', '减弱动态', '');

  const AppMotionStylePreset(this.storageValue, this.label, this.description);

  final String storageValue;
  final String label;
  final String description;

  static AppMotionStylePreset fromStorageValue(String? value) {
    final normalized = value?.trim();
    for (final preset in values) {
      if (preset.storageValue == normalized) {
        return preset;
      }
    }
    return AppMotionStylePreset.vivid;
  }
}

/// 方案 B 霓虹与微光色槽（直接透传当前主题的 [AppMotionVisualTokens]）。
@immutable
class AppMotionColors {
  const AppMotionColors({
    required this.workingStart,
    required this.workingEnd,
    required this.workingGlow,
    required this.successNeon,
    required this.errorNeon,
    required this.shimmerBase,
    required this.shimmerHighlight,
    required this.chargingAccent,
    required this.odometerUpGlow,
    required this.odometerDownGlow,
  });

  final Color workingStart;
  final Color workingEnd;
  final Color workingGlow;
  final Color successNeon;
  final Color errorNeon;
  final Color shimmerBase;
  final Color shimmerHighlight;
  final Color chargingAccent;
  final Color odometerUpGlow;
  final Color odometerDownGlow;

  static AppMotionColors of(BuildContext context) {
    final m = context.appThemeTokens.motion;
    return AppMotionColors(
      workingStart: m.opticalAccent,
      workingEnd: m.opticalAccentBright,
      workingGlow: m.opticalGlow,
      successNeon: m.ringSuccess,
      errorNeon: m.ringDanger,
      shimmerBase: m.shimmerBase,
      shimmerHighlight: m.shimmerHighlight,
      chargingAccent: m.chargeRingEnd,
      odometerUpGlow: m.ringSuccessGlow,
      odometerDownGlow: m.ringWarningGlow,
    );
  }
}

/// 全局动效令牌与降级策略。所有非业务计时动画都应从这里取值，并尊重系统减少动画与用户动效偏好。
abstract final class AppMotion {
  static const Duration fast = Duration(milliseconds: 120);
  static const Duration standard = Duration(milliseconds: 200);
  static const Duration spatial = Duration(milliseconds: 280);
  static const Duration emphasis = Duration(milliseconds: 420);

  /// 降级态统一 Cross-fade 时长（150ms）。
  static const Duration reducedCrossFade = Duration(milliseconds: 150);

  /// 方案 B 四档物理动效配方（精确对齐 UI 高保真原型节奏）。
  static const SpringDescription snappySpring = SpringDescription(
    mass: 1,
    stiffness: 480,
    damping: 42,
  );
  static const SpringDescription bouncySpring = SpringDescription(
    mass: 1,
    stiffness: 320,
    damping: 20,
  );
  static const SpringDescription dramaticSpring = SpringDescription(
    mass: 1,
    stiffness: 380,
    damping: 18,
  );

  static const Duration snappyDuration = Duration(milliseconds: 220);
  static const Duration bouncyDuration = Duration(milliseconds: 380);
  static const Duration dramaticDuration = Duration(milliseconds: 420);
  static const Duration ambientDuration = Duration(milliseconds: 2200);
  static const Duration shimmerDuration = Duration(milliseconds: 1900);
  static const Duration threeDotDuration = Duration(milliseconds: 1200);
  static const Duration heartbeatDuration = Duration(milliseconds: 2400);
  static const Duration sendingArcDuration = Duration(milliseconds: 1350);

  static const Curve enterCurve = Curves.easeOutCubic;
  static const Curve exitCurve = Curves.easeInCubic;
  static const Curve stateCurve = Curves.easeInOutCubic;
  static const Curve snappyCurve = Curves.easeOutCubic;
  static const Curve bouncyCurve = Cubic(0.34, 1.56, 0.64, 1.0);
  static const Curve ambientCurve = Curves.easeInOutSine;

  /// 全局动效风格监听源（由 AppAppearanceSettingsService 驱动）。
  static final ValueNotifier<AppMotionStylePreset> styleNotifier =
      ValueNotifier<AppMotionStylePreset>(AppMotionStylePreset.vivid);

  static AppMotionStylePreset get currentStyle => styleNotifier.value;

  /// WidgetTest 下默认暂停无限循环的纯装饰性呼吸/流光 Ticker，避免无关用例 `pumpAndSettle` 超时。
  static bool get isTestBinding => PlatformBinding.isAutomatedTestBinding();

  static bool shouldRunAmbientLoop(BuildContext context) {
    return !isReduced(context) && !isTestBinding;
  }

  static bool disabled(BuildContext context) {
    // 仅订阅 disableAnimations 维度，避免键盘 viewInsets 每帧变化触发全屏重建。
    return MediaQuery.maybeDisableAnimationsOf(context) ?? false;
  }

  /// 是否处于减弱/降级态（系统关闭动画，或用户显式选择「极简克制」）。
  static bool isReduced(BuildContext context) {
    return disabled(context) || currentStyle == AppMotionStylePreset.minimal;
  }

  /// 是否启用潮酷灵动表现（非降级且用户为「潮酷灵动」）。
  static bool isVivid(BuildContext context) {
    return !disabled(context) && currentStyle == AppMotionStylePreset.vivid;
  }

  static Duration resolve(BuildContext context, Duration duration) {
    if (disabled(context)) {
      return Duration.zero;
    }
    if (currentStyle == AppMotionStylePreset.minimal) {
      return duration == Duration.zero ? Duration.zero : reducedCrossFade;
    }
    return duration;
  }

  static Duration resolveCrossFade(
    BuildContext context, {
    Duration normal = snappyDuration,
  }) {
    if (disabled(context)) {
      return Duration.zero;
    }
    return isReduced(context) ? reducedCrossFade : normal;
  }
}

/// Android/Fuchsia 页面使用轻微横移与淡入；iOS 继续使用系统 Cupertino 转场。
class AppPageTransitionsBuilder extends PageTransitionsBuilder {
  const AppPageTransitionsBuilder();

  @override
  Widget buildTransitions<T>(
    PageRoute<T> route,
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    if (AppMotion.disabled(context) || route.isFirst) {
      return child;
    }
    final curvedAnimation = CurvedAnimation(
      parent: animation,
      curve: AppMotion.enterCurve,
      reverseCurve: AppMotion.exitCurve,
    );
    if (AppMotion.isReduced(context)) {
      return FadeTransition(opacity: curvedAnimation, child: child);
    }
    return FadeTransition(
      opacity: curvedAnimation,
      child: SlideTransition(
        position: Tween<Offset>(
          begin: const Offset(0.035, 0),
          end: Offset.zero,
        ).animate(curvedAnimation),
        child: child,
      ),
    );
  }
}
