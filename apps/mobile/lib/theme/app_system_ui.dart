import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'app_theme_tokens.dart';

/// 统一管理 Android / iOS 状态栏与底部手势横条（Gesture Bar / Home Indicator）沉浸样式及安全区。
abstract final class AppSystemUi {
  /// 启动全屏 Edge-to-Edge 模式，使页面背景与底栏渐隐自然延伸至系统手势横条下方。
  static void enableEdgeToEdge() {
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  }

  /// 根据当前主题生成兼顾顶部状态栏与底部手势横条的透明沉浸式系统栏样式。
  static SystemUiOverlayStyle overlayStyleFor(AppThemeTokens tokens) {
    final isDark =
        ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
        Brightness.dark;
    final iconBrightness = isDark ? Brightness.light : Brightness.dark;
    return (isDark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark)
        .copyWith(
          statusBarColor: Colors.transparent,
          statusBarIconBrightness: iconBrightness,
          statusBarBrightness: isDark ? Brightness.dark : Brightness.light,
          systemStatusBarContrastEnforced: false,
          systemNavigationBarColor: Colors.transparent,
          systemNavigationBarDividerColor: Colors.transparent,
          systemNavigationBarIconBrightness: iconBrightness,
          systemNavigationBarContrastEnforced: false,
        );
  }

  /// 计算底部系统手势横条（Android Gesture Navigation / iOS Home Indicator）安全高度。
  /// 软键盘升起/收起期间按遮挡高度线性扣减安全区，避免在临界帧或最后一帧产生阶跃跳动。
  static double bottomSafeInset(BuildContext context) {
    final paddingBottom = MediaQuery.paddingOf(context).bottom;
    final viewPaddingBottom = MediaQuery.viewPaddingOf(context).bottom;
    final viewInsetsBottom = MediaQuery.viewInsetsOf(context).bottom;
    final scopeKeyboardVisible = AppKeyboardVisibilityScope.maybeVisibleOf(
      context,
    );
    final keyboardOpen = scopeKeyboardVisible ?? (viewInsetsBottom > 0);

    // 在 Scaffold.body 内 removeViewInsets 会扣减 viewPadding.bottom 并清零 viewInsets.bottom，
    // 但不会修改 padding.bottom；优先使用 viewPadding.bottom 以平滑跟随键盘过渡。
    final explicitBase = viewPaddingBottom > 0
        ? viewPaddingBottom
        : (keyboardOpen ? 0.0 : paddingBottom);
    final explicitRemaining = math.max(0.0, explicitBase - viewInsetsBottom);
    if (explicitRemaining > 0) {
      return explicitRemaining;
    }
    if (viewPaddingBottom > 0) {
      return 0;
    }
    // 部分 Android 全面屏手势模式隐藏了 navigationBars inset，但保留底部手势触发区。
    // 优先使用外层未被 Scaffold 清零的原始 viewInsets 线性扣减，避免关闭输入法最后一帧 0->20dp 猛跳。
    final scopedGestureRemaining =
        _AppKeyboardGestureInsetScope.maybeRemainingOf(context);
    if (scopedGestureRemaining != null) {
      return scopedGestureRemaining;
    }
    if (keyboardOpen) {
      return 0;
    }
    final gestureBottom = MediaQuery.systemGestureInsetsOf(context).bottom;
    if (gestureBottom > 0) {
      return math.max(0.0, math.min(gestureBottom, 20.0) - viewInsetsBottom);
    }
    return 0;
  }
}

/// 将外层原始 viewInsets 压平为布尔键盘可见态，避免 Scaffold.body 清零后无法感知键盘且不引发逐帧重建。
class AppKeyboardVisibilityScope extends InheritedWidget {
  const AppKeyboardVisibilityScope({
    super.key,
    required this.visible,
    required super.child,
  });

  final bool visible;

  static bool? maybeVisibleOf(BuildContext context) {
    return context
        .dependOnInheritedWidgetOfExactType<AppKeyboardVisibilityScope>()
        ?.visible;
  }

  static bool isVisibleOf(BuildContext context) {
    return maybeVisibleOf(context) ??
        (MediaQuery.viewInsetsOf(context).bottom > 0);
  }

  @override
  bool updateShouldNotify(AppKeyboardVisibilityScope oldWidget) {
    return oldWidget.visible != visible;
  }
}

/// 仅在隐藏全面屏手势导航栏且键盘高度 < 20dp 时通知订阅者，
/// 让键盘关闭最后 20dp 平滑补足手势安全区，同时键盘主体动画期间零重建。
class _AppKeyboardGestureInsetScope extends InheritedWidget {
  const _AppKeyboardGestureInsetScope({
    required this.remaining,
    required super.child,
  });

  final double remaining;

  static double? maybeRemainingOf(BuildContext context) {
    return context
        .dependOnInheritedWidgetOfExactType<_AppKeyboardGestureInsetScope>()
        ?.remaining;
  }

  @override
  bool updateShouldNotify(_AppKeyboardGestureInsetScope oldWidget) {
    return (oldWidget.remaining - remaining).abs() > 0.1;
  }
}

class AppViewportHeight extends InheritedWidget {
  const AppViewportHeight({
    super.key,
    required this.height,
    required super.child,
  });
  final double height;
  static double of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<AppViewportHeight>()?.height ??
      MediaQuery.sizeOf(context).height -
          MediaQuery.viewInsetsOf(context).bottom;
  @override
  // 只有跨过输入卡的两档临界值才需要重排，避免键盘每帧重建列表。
  bool updateShouldNotify(AppViewportHeight oldWidget) =>
      (height < 340) != (oldWidget.height < 340) ||
      (height < 460) != (oldWidget.height < 460);
}

class AppKeyboardVisibilityProvider extends StatelessWidget {
  const AppKeyboardVisibilityProvider({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    // 若外层容器（如 SessionsScreen）已提供未被 Scaffold 清零的键盘态，内层直接透传复用。
    if (AppKeyboardVisibilityScope.maybeVisibleOf(context) != null) {
      return child;
    }
    final viewInsetsBottom = MediaQuery.viewInsetsOf(context).bottom;
    final viewPaddingBottom = MediaQuery.viewPaddingOf(context).bottom;
    final paddingBottom = MediaQuery.paddingOf(context).bottom;
    final gestureBottom = MediaQuery.systemGestureInsetsOf(context).bottom;
    final gestureRemaining =
        (viewPaddingBottom == 0 && paddingBottom == 0 && gestureBottom > 0)
        ? math.max(0.0, math.min(gestureBottom, 20.0) - viewInsetsBottom)
        : 0.0;
    return AppKeyboardVisibilityScope(
      visible: viewInsetsBottom > 0,
      child: _AppKeyboardGestureInsetScope(
        remaining: gestureRemaining,
        // Scaffold 会消费 viewInsets，提前保存可见高度，仅输入卡订阅。
        child: AppViewportHeight(
          height: MediaQuery.sizeOf(context).height - viewInsetsBottom,
          child: child,
        ),
      ),
    );
  }
}
