import 'dart:ui' show DisplayFeatureType;

import 'package:flutter/widgets.dart';

import 'app_layout_tokens.dart';

enum AppWindowSizeClass { compact, medium, expanded }

enum AppWindowAspect { sizeClass, splitLayout, shortViewport }

class AppWindowLayout {
  const AppWindowLayout(this.size);
  final Size size;
  bool get useSplitPane => size.width >= AppLayoutTokens.splitWidth;
  bool get isUltraCompact => size.width < 360;
  bool get isShort => size.height < 560;
  AppWindowSizeClass get sizeClass => useSplitPane
      ? AppWindowSizeClass.expanded
      : size.width < 600
      ? AppWindowSizeClass.compact
      : AppWindowSizeClass.medium;
  double get sidePaneWidth {
    if (!useSplitPane) return 0;
    return size.width < 760
        ? 256
        : size.width < 960
        ? 272
        : 300;
  }

  static AppWindowLayout read(BuildContext context) =>
      AppWindowLayout(MediaQuery.sizeOf(context));

  static AppWindowLayout of(
    BuildContext context, [
    AppWindowAspect aspect = AppWindowAspect.splitLayout,
  ]) =>
      InheritedModel.inheritFrom<_WindowModel>(
        context,
        aspect: aspect,
      )?.layout ??
      read(context);
  static AppWindowSizeClass sizeClassOf(BuildContext context) =>
      of(context, AppWindowAspect.sizeClass).sizeClass;
}

class AppWindowLayoutScope extends StatelessWidget {
  const AppWindowLayoutScope({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    // 在 Navigator 上方统一移除分屏特征，避免 SDK 弹窗路由再次裁成半屏。保留相机孔和安全区。
    final media = MediaQuery.of(context);
    final features = media.displayFeatures;
    return MediaQuery(
      data: features.isEmpty
          ? media
          : media.copyWith(
              displayFeatures: features
                  .where(
                    (f) =>
                        f.type != DisplayFeatureType.fold &&
                        f.type != DisplayFeatureType.hinge,
                  )
                  .toList(),
            ),
      child: _WindowModel(layout: AppWindowLayout(media.size), child: child),
    );
  }
}

class _WindowModel extends InheritedModel<AppWindowAspect> {
  const _WindowModel({required this.layout, required super.child});
  final AppWindowLayout layout;

  @override
  bool updateShouldNotify(_WindowModel oldWidget) =>
      layout.size != oldWidget.layout.size;

  @override
  bool updateShouldNotifyDependent(
    _WindowModel oldWidget,
    Set<AppWindowAspect> dependencies,
  ) {
    final old = oldWidget.layout;
    return dependencies.any(
      (aspect) => switch (aspect) {
        AppWindowAspect.sizeClass =>
          old.sizeClass != layout.sizeClass ||
              old.isUltraCompact != layout.isUltraCompact,
        AppWindowAspect.splitLayout => old.size.width != layout.size.width,
        AppWindowAspect.shortViewport => old.isShort != layout.isShort,
      },
    );
  }
}

class AppPaneMetricsScope extends InheritedWidget {
  const AppPaneMetricsScope({
    super.key,
    required this.paneWidth,
    this.railVisible,
    required super.child,
  });
  final double paneWidth;
  // null 表示抽屉模式。
  final bool? railVisible;
  static AppPaneMetricsScope? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<AppPaneMetricsScope>();
  static double widthOf(BuildContext context) =>
      maybeOf(context)?.paneWidth ?? MediaQuery.sizeOf(context).width;

  @override
  bool updateShouldNotify(AppPaneMetricsScope oldWidget) =>
      oldWidget.paneWidth != paneWidth || oldWidget.railVisible != railVisible;
}

/// 始终保留同一层级，切宽仅改变约束，不迁移详情 State。
class AppReadingPane extends StatelessWidget {
  const AppReadingPane({
    super.key,
    required this.child,
    this.railVisible,
    this.consumeLeft = true,
  });
  final Widget child;
  final bool? railVisible;
  final bool consumeLeft;
  @override
  Widget build(BuildContext context) => SafeArea(
    top: false,
    bottom: false,
    left: consumeLeft,
    child: Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(
          maxWidth: AppLayoutTokens.conversationMaxWidth,
        ),
        child: LayoutBuilder(
          builder: (context, constraints) => AppPaneMetricsScope(
            paneWidth: constraints.maxWidth,
            railVisible: railVisible,
            child: child,
          ),
        ),
      ),
    ),
  );
}
