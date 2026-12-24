import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../theme/app_floating_style.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_theme_tokens.dart';

class AppFloatingSurface extends StatelessWidget {
  const AppFloatingSurface({
    super.key,
    required this.child,
    this.circular = false,
  });

  final Widget child;
  final bool circular;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: AppScope.of(context).chatBackgroundSettings,
    builder: (context, child) => DecoratedBox(
      decoration: AppFloatingStyle.surface(
        context.appThemeTokens,
        circular: circular,
      ),
      child: circular
          ? SizedBox.square(
              dimension: AppFloatingStyle.controlHeight,
              child: child,
            )
          : SizedBox(height: AppFloatingStyle.controlHeight, child: child),
    ),
    child: child,
  );
}

class AppFloatingEdgeFade extends StatelessWidget {
  const AppFloatingEdgeFade({super.key, this.fromBottom = false});

  final bool fromBottom;

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: AppFloatingStyle.edgeFade(
      context.appThemeTokens,
      fromBottom: fromBottom,
    ),
  );
}

/// 三端（研发会话 / 智能体 / 协作群）共用的 Tier C「回到底部 / 回到最新」动作药丸。
/// 视觉高度锁定 36dp，外扩透明触控区至 44dp 并隔离点击穿透。
class AppFloatingJumpBottomButton extends StatelessWidget {
  const AppFloatingJumpBottomButton({
    super.key,
    this.buttonKey,
    required this.label,
    required this.onPressed,
    this.hasUnread = false,
  });

  final Key? buttonKey;
  final String label;
  final VoidCallback onPressed;
  final bool hasUnread;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final foreground = hasUnread
        ? Theme.of(context).colorScheme.onPrimary
        : tokens.textPrimary;

    return ListenableBuilder(
      listenable: AppScope.of(context).chatBackgroundSettings,
      builder: (context, _) {
        final decoration = AppFloatingStyle.jumpBottom(
          tokens,
          hasUnread: hasUnread,
        );
        return Semantics(
          button: true,
          label: label,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            excludeFromSemantics: true,
            onTap: onPressed,
            child: SizedBox(
              height: 44,
              child: Center(
                widthFactor: 1,
                child: DecoratedBox(
                  decoration: decoration,
                  child: FilledButton(
                    key: buttonKey,
                    onPressed: onPressed,
                    style: FilledButton.styleFrom(
                      backgroundColor: Colors.transparent,
                      foregroundColor: foreground,
                      shadowColor: Colors.transparent,
                      surfaceTintColor: Colors.transparent,
                      elevation: 0,
                      minimumSize: const Size(0, 36),
                      maximumSize: const Size(double.infinity, 36),
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      shape: const StadiumBorder(),
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      visualDensity: VisualDensity.standard,
                      textStyle: Theme.of(context).textTheme.labelMedium
                          ?.copyWith(
                            fontSize: 12.5,
                            height: 1.2,
                            fontWeight: FontWeight.w600,
                          ),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.arrow_downward_rounded,
                          size: 15,
                          color: foreground,
                        ),
                        const SizedBox(width: 5),
                        Text(
                          label,
                          maxLines: 1,
                          softWrap: false,
                          style: Theme.of(context).textTheme.labelMedium
                              ?.copyWith(
                                fontSize: 12.5,
                                height: 1.2,
                                fontWeight: FontWeight.w600,
                                color: foreground,
                              ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

enum _FloatingBottomSlot { dock, askStrip, jumpButton }

/// 在同一帧布局内同步定位底部悬浮 Dock、待拍板条（可选）与回到底部按钮（可选）。
///
/// 由 `CustomMultiChildLayout` 依据 Dock 实测高度在 `performLayout` 当帧定位，
/// 彻底消除 `AnimatedSize` 或键盘切换时的跨帧位置滞后与幽灵重叠，同时透传空白手势。
class FloatingBottomOverlayLayout extends StatelessWidget {
  const FloatingBottomOverlayLayout({
    super.key,
    required this.dock,
    this.askStrip,
    this.jumpButton,
    this.horizontalInset = AppLayoutTokens.spaceLg,
  });

  final Widget dock;
  final Widget? askStrip;
  final Widget? jumpButton;
  final double horizontalInset;

  @override
  Widget build(BuildContext context) {
    return CustomMultiChildLayout(
      delegate: _FloatingBottomOverlayDelegate(
        horizontalInset: horizontalInset,
      ),
      children: [
        LayoutId(id: _FloatingBottomSlot.dock, child: dock),
        if (askStrip != null)
          LayoutId(id: _FloatingBottomSlot.askStrip, child: askStrip!),
        if (jumpButton != null)
          LayoutId(id: _FloatingBottomSlot.jumpButton, child: jumpButton!),
      ],
    );
  }
}

class _FloatingBottomOverlayDelegate extends MultiChildLayoutDelegate {
  _FloatingBottomOverlayDelegate({required this.horizontalInset});

  final double horizontalInset;

  @override
  void performLayout(Size size) {
    final dockSize = layoutChild(
      _FloatingBottomSlot.dock,
      BoxConstraints(
        minWidth: size.width,
        maxWidth: size.width,
        maxHeight: size.height,
      ),
    );
    positionChild(
      _FloatingBottomSlot.dock,
      Offset(0, size.height - dockSize.height),
    );

    var anchorBottomY = size.height - dockSize.height;
    final hasAsk = hasChild(_FloatingBottomSlot.askStrip);
    if (hasAsk) {
      final stripWidth = (size.width - horizontalInset * 2).clamp(
        0.0,
        size.width,
      );
      final askSize = layoutChild(
        _FloatingBottomSlot.askStrip,
        BoxConstraints(
          minWidth: stripWidth,
          maxWidth: stripWidth,
          maxHeight: math.max(0.0, anchorBottomY - 10),
        ),
      );
      anchorBottomY = size.height - dockSize.height - 10 - askSize.height;
      positionChild(
        _FloatingBottomSlot.askStrip,
        Offset(horizontalInset, anchorBottomY),
      );
    }

    if (hasChild(_FloatingBottomSlot.jumpButton)) {
      final jumpSize = layoutChild(
        _FloatingBottomSlot.jumpButton,
        BoxConstraints.loose(size),
      );
      // AppFloatingJumpBottomButton 外层含 44dp 触控盒，内嵌 36dp 视觉药丸有 4dp 下边距。
      final bottomGap = hasAsk ? 4.0 : 8.0;
      positionChild(
        _FloatingBottomSlot.jumpButton,
        Offset(
          math.max(0.0, size.width - horizontalInset - jumpSize.width),
          anchorBottomY - bottomGap - jumpSize.height,
        ),
      );
    }
  }

  @override
  bool shouldRelayout(covariant _FloatingBottomOverlayDelegate oldDelegate) =>
      oldDelegate.horizontalInset != horizontalInset;
}
