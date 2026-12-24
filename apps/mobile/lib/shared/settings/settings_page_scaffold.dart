part of 'settings_panel_rows.dart';

class SettingsPageBody extends StatelessWidget {
  const SettingsPageBody({
    super.key,
    required this.children,
    this.onRefresh,
    this.controller,
    this.physics,
    this.topPadding,
    this.bottomPadding,
  });

  final List<Widget> children;
  final Future<void> Function()? onRefresh;
  final ScrollController? controller;
  final ScrollPhysics? physics;
  final double? topPadding;
  final double? bottomPadding;

  @override
  Widget build(BuildContext context) {
    final floatingInsets = AppFloatingBodyInsets.maybeOf(context);
    final navigationInset = floatingInsets?.topInset ?? 0;
    final availableWidth =
        MediaQuery.sizeOf(context).width -
        MediaQuery.paddingOf(context).horizontal;
    final horizontalPadding =
        ((availableWidth - AppSettingsStyle.contentMaxWidth) / 2).clamp(
          context.appDensityTokens.pageHorizontalInset(availableWidth),
          double.infinity,
        );
    final contentPadding = EdgeInsets.fromLTRB(
      horizontalPadding,
      topPadding ?? 8,
      horizontalPadding,
      bottomPadding ?? 24,
    );
    final effectivePhysics =
        physics ??
        (onRefresh == null ? null : const AlwaysScrollableScrollPhysics());
    final Widget list = navigationInset == 0
        ? ListView(
            controller: controller,
            physics: effectivePhysics,
            padding: contentPadding,
            children: children,
          )
        : _FloatingInsetScrollView(
            navigationInset: navigationInset,
            controller: controller,
            physics: effectivePhysics,
            slivers: [
              // 告知 viewport 顶部实际被导航占用的高度，ensureVisible 和键盘
              // 自动定位才能避开浮层；透明占位不拦截触摸，也不重复绘制背景。
              SliverPersistentHeader(
                pinned: true,
                delegate: _FloatingNavigationSpacer(navigationInset),
              ),
              SliverPadding(
                padding: contentPadding,
                sliver: SliverList.list(children: children),
              ),
            ],
          );

    return SafeArea(
      // 导航安全高度已放入可滚动内容，避免 SafeArea 再次补偿状态栏。
      top: navigationInset == 0,
      child: MediaQuery.removePadding(
        context: context,
        // 顶部高度已由 pinned sliver 消费，内层 shrinkWrap 列表不能再次
        // 继承 Scaffold 注入的导航 padding，否则会多出整条导航栏的空白。
        removeTop: navigationInset > 0,
        child: onRefresh == null
            ? list
            : RefreshIndicator(onRefresh: onRefresh!, child: list),
      ),
    );
  }
}

class _FloatingInsetScrollView extends CustomScrollView {
  const _FloatingInsetScrollView({
    required this.navigationInset,
    required super.controller,
    required super.physics,
    required super.slivers,
  });

  final double navigationInset;

  @override
  Widget buildViewport(
    BuildContext context,
    ViewportOffset offset,
    AxisDirection axisDirection,
    List<Widget> slivers,
  ) {
    return _FloatingInsetViewport(
      navigationInset: navigationInset,
      axisDirection: axisDirection,
      offset: offset,
      slivers: slivers,
    );
  }
}

class _FloatingInsetViewport extends Viewport {
  _FloatingInsetViewport({
    required this.navigationInset,
    required super.axisDirection,
    required super.offset,
    required super.slivers,
  });

  final double navigationInset;

  @override
  RenderViewport createRenderObject(BuildContext context) =>
      _FloatingInsetRenderViewport(
        navigationInset: navigationInset,
        axisDirection: axisDirection,
        crossAxisDirection: Viewport.getDefaultCrossAxisDirection(
          context,
          axisDirection,
        ),
        offset: offset,
        clipBehavior: clipBehavior,
      );

  @override
  void updateRenderObject(
    BuildContext context,
    covariant _FloatingInsetRenderViewport renderObject,
  ) {
    super.updateRenderObject(context, renderObject);
    renderObject.navigationInset = navigationInset;
  }
}

class _FloatingInsetRenderViewport extends RenderViewport {
  _FloatingInsetRenderViewport({
    required this.navigationInset,
    required super.axisDirection,
    required super.crossAxisDirection,
    required super.offset,
    super.clipBehavior,
  });

  double navigationInset;

  @override
  RevealedOffset getOffsetToReveal(
    RenderObject target,
    double alignment, {
    Rect? rect,
    Axis? axis,
  }) {
    final revealed = super.getOffsetToReveal(
      target,
      alignment,
      rect: rect,
      axis: axis,
    );
    final inset = navigationInset * (1.0 - alignment.clamp(0.0, 1.0));
    if (inset <= 0) {
      return revealed;
    }
    final adjustedOffset = (revealed.offset - inset).clamp(
      0.0,
      double.infinity,
    );
    final delta = revealed.offset - adjustedOffset;
    return RevealedOffset(
      offset: adjustedOffset,
      rect: revealed.rect.shift(Offset(0, delta)),
    );
  }
}

class _FloatingNavigationSpacer extends SliverPersistentHeaderDelegate {
  _FloatingNavigationSpacer(this.extent);

  final double extent;

  @override
  double get minExtent => extent;

  @override
  double get maxExtent => extent;

  @override
  Widget build(
    BuildContext context,
    double shrinkOffset,
    bool overlapsContent,
  ) => const IgnorePointer(child: SizedBox.expand());

  @override
  bool shouldRebuild(_FloatingNavigationSpacer oldDelegate) =>
      extent != oldDelegate.extent;
}

class SettingsBottomSheetFrame extends StatelessWidget {
  const SettingsBottomSheetFrame({
    super.key,
    required this.title,
    required this.child,
    this.subtitle,
    this.actions = const [],
    this.scrollable = true,
  });

  final String title;
  final String? subtitle;
  final Widget child;
  final List<Widget> actions;
  final bool scrollable;

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    final compact = media.size.width <= 380;
    final content = Padding(
      padding: EdgeInsets.fromLTRB(
        compact ? 16 : 20,
        4,
        compact ? 16 : 20,
        media.viewInsets.bottom + media.padding.bottom + 16,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AppSheetHeader(
            title: title,
            subtitle: subtitle,
            padding: const EdgeInsets.only(bottom: 16),
            trailing: actions.isEmpty
                ? null
                : Wrap(spacing: 8, children: actions),
          ),
          child,
        ],
      ),
    );

    return Theme(
      data: AppSettingsStyle.theme(Theme.of(context), context.appThemeTokens),
      child: scrollable ? SingleChildScrollView(child: content) : content,
    );
  }
}
