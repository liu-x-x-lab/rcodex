import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../theme/app_floating_style.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import 'motion/agent_avatar_badge.dart';

/// 计算悬浮胶囊在当前主题与叠加色调下的实底切割色，用于 Facepile 头像 1.5dp 镂空描边。
Color resolveFloatingCapsuleCutoutColor(
  AppThemeTokens tokens, {
  required bool isDark,
  Color? tintAccent,
  double? tintAlpha,
}) {
  final base = !isDark
      ? tokens.surface
      : (tokens.surfaceRaised != tokens.surface
            ? tokens.surfaceRaised
            : Color.lerp(tokens.surface, Colors.white, 0.055)!);
  if (tintAccent == null) return base;
  final effectiveAlpha = tintAlpha ?? (isDark ? 0.16 : 0.12);
  return Color.alphaBlend(tintAccent.withValues(alpha: effectiveAlpha), base);
}

/// 底部靠左控宽悬浮胶囊外壳（36/32dp 视觉高 + 44/40dp 垂直热区 + RepaintBoundary）。
class FloatingLiveCapsuleShell extends StatelessWidget {
  const FloatingLiveCapsuleShell({
    super.key,
    required this.materialKey,
    required this.semanticsLabel,
    required this.minWidth,
    required this.maxWidth,
    required this.visualHeight,
    required this.hitHeight,
    required this.innerPadding,
    required this.child,
    this.semanticsButton = true,
    this.embedded = false,
    this.tintAccent,
    this.tintAlpha,
    this.borderAlpha,
    this.onTap,
  });

  final Key materialKey;
  final String semanticsLabel;
  final double minWidth;
  final double maxWidth;
  final double visualHeight;
  final double hitHeight;
  final EdgeInsetsGeometry innerPadding;
  final Widget child;
  final bool semanticsButton;
  final bool embedded;
  final Color? tintAccent;
  final double? tintAlpha;
  final double? borderAlpha;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final effectiveMinWidth = math.min(minWidth, maxWidth);

    return RepaintBoundary(
      child: Padding(
        padding: embedded
            ? EdgeInsets.zero
            : const EdgeInsets.fromLTRB(12, 4, 12, 2),
        child: Align(
          alignment: Alignment.centerLeft,
          widthFactor: 1,
          child: Semantics(
            button: semanticsButton,
            label: semanticsLabel,
            child: GestureDetector(
              // 透明 44/40dp 垂直触控热区仅包裹胶囊自身横向宽度，不侵占右侧留白。
              behavior: HitTestBehavior.opaque,
              excludeFromSemantics: true,
              onTap: onTap,
              child: SizedBox(
                height: hitHeight,
                child: Center(
                  widthFactor: 1,
                  child: ConstrainedBox(
                    constraints: BoxConstraints(
                      minWidth: effectiveMinWidth,
                      maxWidth: maxWidth,
                    ),
                    child: ListenableBuilder(
                      listenable: AppScope.of(context).chatBackgroundSettings,
                      builder: (context, capsuleChild) => DecoratedBox(
                        decoration: AppFloatingStyle.floatingChip(
                          tokens,
                          tintAccent: tintAccent,
                          tintAlpha: tintAlpha,
                          borderAlpha: borderAlpha,
                        ),
                        child: Material(
                          key: materialKey,
                          type: MaterialType.transparency,
                          shape: const StadiumBorder(),
                          clipBehavior: Clip.antiAlias,
                          child: capsuleChild,
                        ),
                      ),
                      child: InkWell(
                        customBorder: const StadiumBorder(),
                        onTap: onTap,
                        child: SizedBox(
                          height: visualHeight,
                          child: Padding(padding: innerPadding, child: child),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 胶囊领衔圆形头像：
/// - 常规 1~2 并发使用 [AgentAvatarBadge] 呼吸环并保留镂空底托；
/// - ≥3 并发、减弱动效或待审批态收敛为克制静态微环（零模糊光晕，隔离重绘）。
class LiveCapsuleLeadAvatar extends StatelessWidget {
  const LiveCapsuleLeadAvatar({
    super.key,
    required this.avatarSize,
    required this.cutoutColor,
    required this.isWaiting,
    required this.restrainedRing,
    required this.avatarBuilder,
  });

  final double avatarSize;
  final Color cutoutColor;
  final bool isWaiting;
  final bool restrainedRing;
  final Widget Function(double innerSize) avatarBuilder;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final reduced = AppMotion.isReduced(context);
    final useRestrained = isWaiting || restrainedRing || reduced;

    if (useRestrained) {
      final ringColor = isWaiting
          ? tokens.warning.withValues(alpha: 0.95)
          : tokens.motion.opticalAccent.withValues(alpha: 0.80);
      final innerSize = avatarSize - 3.0;
      return SizedBox.square(
        dimension: avatarSize + 3.0,
        child: Center(
          child: Container(
            width: avatarSize + 3.0,
            height: avatarSize + 3.0,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              border: Border.all(color: ringColor, width: 1.5),
            ),
            padding: const EdgeInsets.all(0.5),
            child: Container(
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: cutoutColor,
                border: Border.all(color: cutoutColor, width: 1.0),
              ),
              child: ClipOval(child: avatarBuilder(innerSize)),
            ),
          ),
        ),
      );
    }

    final badgeInnerSize = avatarSize - 4.0;
    return SizedBox.square(
      dimension: avatarSize + 2.5,
      child: Stack(
        alignment: Alignment.center,
        clipBehavior: Clip.none,
        children: [
          // 与胶囊底色一致的圆形镂空底托，防止叠放第 2 位头像从呼吸环间隙透出。
          Container(
            width: avatarSize,
            height: avatarSize,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: cutoutColor,
            ),
          ),
          AgentAvatarBadge(
            size: badgeInnerSize,
            state: AgentPresenceState.working,
            cutoutColor: cutoutColor,
            child: ClipOval(child: avatarBuilder(badgeInnerSize)),
          ),
        ],
      ),
    );
  }
}
