import '../di/app_scope.dart';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/app_modal_style.dart';
import '../theme/app_system_ui.dart';
import '../theme/app_theme_tokens.dart';

/// 统一弹窗顶部拖拽条与内容留白，键盘安全区仍只在外壳消耗一次。
class AppBottomSheetChrome extends StatelessWidget {
  const AppBottomSheetChrome({
    super.key,
    required this.child,
    this.showHandle = true,
  });

  final Widget child;
  final bool showHandle;

  @override
  Widget build(BuildContext context) {
    if (!showHandle) {
      return child;
    }
    final tokens = context.appThemeTokens;
    return Stack(
      fit: StackFit.passthrough,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: AppModalStyle.sheetContentTop),
          child: child,
        ),
        Positioned(
          top: AppModalStyle.sheetHandleTop,
          left: 0,
          right: 0,
          child: Center(
            child: Semantics(
              container: true,
              label: MaterialLocalizations.of(context).bottomSheetLabel,
              child: Container(
                key: const ValueKey('app-bottom-sheet-handle'),
                width: AppModalStyle.sheetHandleWidth,
                height: AppModalStyle.sheetHandleHeight,
                decoration: BoxDecoration(
                  color: AppModalStyle.handleColor(tokens),
                  borderRadius: BorderRadius.circular(999),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// 统一底部弹层入口：默认采用四周真悬浮 26dp 圆角容器，仅在显式传 fullWidth: true 时全宽贴边。
Future<T?> showAppModalBottomSheet<T>({
  required BuildContext context,
  required WidgetBuilder builder,
  Color? backgroundColor,
  String? barrierLabel,
  double? elevation,
  ShapeBorder? shape,
  Clip? clipBehavior,
  BoxConstraints? constraints,
  Color? barrierColor,
  bool isScrollControlled = false,
  double scrollControlDisabledMaxHeightRatio = 9.0 / 16.0,
  bool useRootNavigator = false,
  bool isDismissible = true,
  bool enableDrag = true,
  bool? showDragHandle,
  bool fullWidth = false,
  double horizontalInset = AppModalStyle.sheetHorizontalInset,
  double maxWidth = AppModalStyle.sheetMaxWidth,
  double? maxHeightRatio,
  bool useSafeArea = true,
  RouteSettings? routeSettings,
  AnimationController? transitionAnimationController,
  Offset? anchorPoint,
  AnimationStyle? sheetAnimationStyle,
  bool? requestFocus,
}) {
  final effectiveHorizontalInset = fullWidth ? 0.0 : horizontalInset;
  return showModalBottomSheet<T>(
    context: context,
    builder: (sheetContext) {
      final media = MediaQuery.of(sheetContext);
      final tokens = sheetContext.appThemeTokens;
      final inset =
          media.size.width < 360 &&
              effectiveHorizontalInset == AppModalStyle.sheetHorizontalInset
          ? 8.0
          : effectiveHorizontalInset;
      final bottomSafeArea = AppSystemUi.bottomSafeInset(sheetContext);
      final bottomOuterPadding =
          (inset == 8 ? 8 : AppModalStyle.sheetHorizontalInset) +
          bottomSafeArea +
          media.viewInsets.bottom;
      final availableHeight = math.max(
        0.0,
        media.size.height - media.padding.top - bottomOuterPadding,
      );
      final cappedMaxHeight = maxHeightRatio == null
          ? null
          : math.min(media.size.height * maxHeightRatio, availableHeight);
      return Align(
        alignment: Alignment.bottomCenter,
        heightFactor: 1,
        child: ConstrainedBox(
          constraints:
              constraints ??
              BoxConstraints(
                maxWidth: fullWidth ? double.infinity : maxWidth + 2 * inset,
              ),
          child: Padding(
            padding: EdgeInsets.fromLTRB(inset, 0, inset, bottomOuterPadding),
            // 已在表面外消耗键盘与底部安全区，正文的既有 Padding/SafeArea 不再重复补偿。
            child: MediaQuery(
              data: media.copyWith(
                padding: media.padding.copyWith(bottom: 0),
                viewPadding: media.viewPadding.copyWith(bottom: 0),
                viewInsets: media.viewInsets.copyWith(bottom: 0),
              ),
              child: Theme(
                data: AppModalStyle.contentTheme(
                  Theme.of(sheetContext),
                  tokens,
                ),
                child: ListenableBuilder(
                  listenable: AppScope.of(sheetContext).chatBackgroundSettings,
                  builder: (surfaceCtx, child) {
                    final Widget surface;
                    if (shape != null) {
                      surface = Material(
                        key: const ValueKey('app-modal-sheet-surface'),
                        color: backgroundColor ?? AppModalStyle.surface(tokens),
                        surfaceTintColor: Colors.transparent,
                        shadowColor: AppModalStyle.shadowColor(tokens),
                        elevation: elevation ?? AppModalStyle.elevation,
                        shape: shape,
                        clipBehavior: clipBehavior ?? Clip.antiAlias,
                        child: child,
                      );
                    } else {
                      surface = DecoratedBox(
                        key: const ValueKey('app-modal-sheet-surface'),
                        decoration: AppModalStyle.sheetDecoration(
                          tokens,
                          backgroundColor: backgroundColor,
                        ),
                        child: ClipRRect(
                          clipBehavior: clipBehavior ?? Clip.antiAlias,
                          borderRadius: BorderRadius.circular(
                            AppModalStyle.sheetOuterRadius,
                          ),
                          child: Material(
                            type: MaterialType.transparency,
                            child: child,
                          ),
                        ),
                      );
                    }
                    if (cappedMaxHeight == null) {
                      return surface;
                    }
                    return ConstrainedBox(
                      constraints: BoxConstraints(maxHeight: cappedMaxHeight),
                      child: surface,
                    );
                  },
                  child: SizedBox(
                    // 短内容也撑满当前悬浮容器宽度，宽屏仍受 constraints.maxWidth 居中约束。
                    width: double.infinity,
                    child: AppBottomSheetChrome(
                      showHandle: enableDrag && (showDragHandle ?? true),
                      child: Builder(builder: builder),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    },
    backgroundColor: Colors.transparent,
    barrierLabel: barrierLabel,
    elevation: 0,
    shape: const RoundedRectangleBorder(),
    clipBehavior: Clip.none,
    constraints: const BoxConstraints(maxWidth: double.infinity),
    barrierColor: barrierColor ?? AppModalStyle.barrier(context.appThemeTokens),
    isScrollControlled: isScrollControlled,
    scrollControlDisabledMaxHeightRatio: scrollControlDisabledMaxHeightRatio,
    useRootNavigator: useRootNavigator,
    isDismissible: isDismissible,
    enableDrag: enableDrag,
    // Material 默认拖拽条占 48dp 高度；视觉拖拽条由 AppBottomSheetChrome 提供。
    showDragHandle: false,
    useSafeArea: useSafeArea,
    routeSettings: routeSettings,
    transitionAnimationController: transitionAnimationController,
    anchorPoint: anchorPoint,
    sheetAnimationStyle:
        sheetAnimationStyle ?? AppModalStyle.sheetAnimationStyle(context),
    requestFocus: requestFocus,
  );
}
