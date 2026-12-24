import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../di/platform_binding.dart';
import '../theme/app_modal_style.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/app_haptics.dart';

enum AppAnchoredMenuHorizontalAlignment { start, end, auto }

enum PopoverMotion {
  instant,
  fade,
  scale;

  static PopoverMotion resolve({required bool disabled, required bool vivid}) =>
      disabled
      ? instant
      : vivid
      ? scale
      : fade;

  Duration get enter => switch (this) {
    instant => Duration.zero,
    fade => AppMotion.reducedCrossFade,
    scale => const Duration(milliseconds: 160),
  };
  Duration get exit =>
      this == instant ? Duration.zero : const Duration(milliseconds: 120);
}

class PopoverPlacement {
  const PopoverPlacement(
    this.left,
    this.edge,
    this.width,
    this.height,
    this.origin,
  );
  final double left, edge, width, height;
  final Alignment origin;
  bool get downward => origin.y < 0;

  static PopoverPlacement resolve(
    MediaQueryData media,
    Rect anchor, {
    bool preferAbove = false,
    AppAnchoredMenuHorizontalAlignment horizontalAlignment =
        AppAnchoredMenuHorizontalAlignment.auto,
    double minWidth = 0,
    double maxWidth = 280,
    double gap = AppModalStyle.popoverGap,
  }) {
    const inset = AppModalStyle.popoverSafeInset;
    final p = media.padding;
    final safeLeft = p.left + inset;
    final safeRight = math.max(safeLeft, media.size.width - p.right - inset);
    final top = p.top + inset;
    final bottom = math.max(
      top,
      media.size.height - math.max(p.bottom, media.viewInsets.bottom) - inset,
    );
    final width = math.min(
      math.min(math.max(anchor.width, minWidth), maxWidth),
      safeRight - safeLeft,
    );
    final right = switch (horizontalAlignment) {
      AppAnchoredMenuHorizontalAlignment.start => false,
      AppAnchoredMenuHorizontalAlignment.end => true,
      AppAnchoredMenuHorizontalAlignment.auto =>
        anchor.center.dx > (safeLeft + safeRight) / 2,
    };
    final left = (right ? anchor.right - width : anchor.left)
        .clamp(safeLeft, math.max(safeLeft, safeRight - width))
        .toDouble();
    final upper = (anchor.top - gap).clamp(top, bottom);
    final lower = (anchor.bottom + gap).clamp(top, bottom);
    final above = upper - top, below = bottom - lower;
    final down = preferAbove
        ? above < 160 && below > above
        : below >= 160 || below >= above;
    return PopoverPlacement(
      left,
      down ? lower : upper,
      width,
      math.min(AppModalStyle.popoverMaxHeight, down ? below : above),
      Alignment(right ? 1 : -1, down ? -1 : 1),
    );
  }
}

// 同一入口在路由进出场期间只允许一个菜单。
final _openAnchors = Expando<bool>();

Future<T?> showAppAnchoredMenu<T>({
  required BuildContext context,
  required Key menuKey,
  required WidgetBuilder builder,
  double? minWidth,
  double maxWidth = 280,
  bool preferAbove = false,
  AppAnchoredMenuHorizontalAlignment horizontalAlignment =
      AppAnchoredMenuHorizontalAlignment.auto,
  double gap = AppModalStyle.popoverGap,
  bool preserveKeyboardFocus = false,
  Rect? anchorRect,
  String? semanticLabel,
}) async {
  if (!context.mounted || _openAnchors[context] == true) return null;
  final navigator = Navigator.of(context, rootNavigator: true);
  final overlay = navigator.overlay!.context.findRenderObject()! as RenderBox;
  Rect? readAnchor() {
    if (!context.mounted || !overlay.attached) return null;
    if (anchorRect != null) return anchorRect;
    final box = context.findRenderObject();
    if (box is! RenderBox || !box.attached || !box.hasSize) return null;
    return box.localToGlobal(Offset.zero, ancestor: overlay) & box.size;
  }

  final anchor = readAnchor();
  if (anchor == null || !anchor.overlaps(Offset.zero & overlay.size)) {
    return null;
  }
  PopoverPlacement place(MediaQueryData media, Rect rect) =>
      PopoverPlacement.resolve(
        media,
        rect,
        preferAbove: preferAbove,
        horizontalAlignment: horizontalAlignment,
        minWidth: minWidth ?? 0,
        maxWidth: maxWidth,
        gap: gap,
      );
  final initial = MediaQuery.of(navigator.context).copyWith(size: overlay.size);
  final themes = InheritedTheme.capture(from: context, to: navigator.context);
  final motion = PopoverMotion.resolve(
    disabled: AppMotion.disabled(context) || AppMotion.isTestBinding,
    vivid: AppMotion.isVivid(context),
  );
  final keep =
      preserveKeyboardFocus &&
      !(initial.viewInsets.bottom > 0 && place(initial, anchor).height < 112);
  if (preserveKeyboardFocus && !keep) FocusScope.of(context).unfocus();
  final label = MaterialLocalizations.of(context).menuDismissLabel;
  final route = _MenuRoute<T>(
    motion: motion,
    keep: keep,
    label: label,
    pageBuilder: (ctx, animation, _) => themes.wrap(
      _MenuBody(
        initial: initial,
        readAnchor: readAnchor,
        place: place,
        animation: animation,
        motion: motion,
        menuKey: menuKey,
        keep: keep,
        builder: builder,
        semanticLabel: semanticLabel,
      ),
    ),
  );
  if (motion == PopoverMotion.scale) AppHaptics.tick();
  _openAnchors[context] = true;
  try {
    return await navigator.push(route);
  } finally {
    _openAnchors[context] = null;
  }
}

class _MenuRoute<T> extends RawDialogRoute<T> {
  _MenuRoute({
    required this.motion,
    required this.keep,
    required String label,
    required this.pageBuilder,
  }) : super(
         pageBuilder: pageBuilder,
         requestFocus: !keep,
         barrierColor: Colors.transparent,
         barrierLabel: label,
         transitionDuration: motion.enter,
         transitionBuilder: (_, _, _, child) => child,
         traversalEdgeBehavior: TraversalEdgeBehavior.closedLoop,
         directionalTraversalEdgeBehavior: TraversalEdgeBehavior.closedLoop,
       );
  final RoutePageBuilder pageBuilder;
  final PopoverMotion motion;
  final bool keep;
  @override
  Duration get reverseTransitionDuration => motion.exit;
  // 使用整个根 Overlay 坐标系，避免 RawDialogRoute 再按折痕切成半屏。
  @override
  Widget buildPage(
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
  ) => pageBuilder(context, animation, secondaryAnimation);
  @override
  Widget buildModalBarrier() => keep
      ? TextFieldTapRegion(child: super.buildModalBarrier())
      : super.buildModalBarrier();
}

class _MenuBody extends StatefulWidget {
  const _MenuBody({
    required this.initial,
    required this.readAnchor,
    required this.place,
    required this.animation,
    required this.motion,
    required this.menuKey,
    required this.keep,
    required this.builder,
    required this.semanticLabel,
  });
  final MediaQueryData initial;
  final Rect? Function() readAnchor;
  final PopoverPlacement Function(MediaQueryData, Rect) place;
  final Animation<double> animation;
  final PopoverMotion motion;
  final Key menuKey;
  final bool keep;
  final WidgetBuilder builder;
  final String? semanticLabel;
  @override
  State<_MenuBody> createState() => _MenuBodyState();
}

class _MenuBodyState extends State<_MenuBody> {
  Rect? last;
  double? initialX;
  @override
  void initState() {
    super.initState();
    PlatformBinding.addPostFrameCallback(_track);
    if (widget.keep) {
      PlatformBinding.current.focusManager.addEarlyKeyEventHandler(_keyboard);
    }
  }

  @override
  void dispose() {
    if (widget.keep) {
      PlatformBinding.current.focusManager.removeEarlyKeyEventHandler(
        _keyboard,
      );
    }
    super.dispose();
  }

  KeyEventResult _keyboard(KeyEvent event) {
    if (!mounted ||
        event is! KeyDownEvent ||
        ModalRoute.of(context)?.isCurrent != true) {
      return KeyEventResult.ignored;
    }
    final key = event.logicalKey;
    if (key == LogicalKeyboardKey.escape) {
      Navigator.pop(context);
      return KeyEventResult.handled;
    }
    // 触屏打开时保留编辑焦点，仅在用户明确进行键盘导航时进入菜单。
    final scope = FocusScope.of(context);
    if (!scope.hasFocus &&
        (key == LogicalKeyboardKey.tab ||
            key == LogicalKeyboardKey.arrowDown ||
            key == LogicalKeyboardKey.arrowUp)) {
      final nodes = scope.traversalDescendants;
      if (nodes.isNotEmpty) {
        final backwards =
            key == LogicalKeyboardKey.arrowUp ||
            PlatformBinding.current.keyboard.isShiftPressed;
        (backwards ? nodes.last : nodes.first).requestFocus();
        return KeyEventResult.handled;
      }
    }
    return KeyEventResult.ignored;
  }

  // 只观察已有帧，不主动请求下一帧；锚点被替换或滚出屏幕时只关闭自身。
  void _track(Duration _) {
    if (!mounted) return;
    final route = ModalRoute.of(context)!;
    if (!route.isActive) return;
    final overlay =
        Navigator.of(context).overlay!.context.findRenderObject()! as RenderBox;
    final media = MediaQuery.of(context).copyWith(size: overlay.size);
    final rect = widget.readAnchor();
    if (rect == null ||
        !rect.overlaps(Offset.zero & media.size) ||
        media.size != widget.initial.size ||
        (initialX != null && (rect.center.dx - initialX!).abs() > 1)) {
      if (route.isCurrent) {
        Navigator.pop(context);
      } else {
        Navigator.of(context).removeRoute(route);
      }
      return;
    }
    if (rect != last) setState(() => last = rect);
    PlatformBinding.addPostFrameCallback(_track);
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: _layout);

  Widget _layout(BuildContext context, BoxConstraints bounds) {
    // 根 Overlay 的实际约束可能比设备窗口小，安全边与锚点必须在同一坐标系。
    final media = MediaQuery.of(context).copyWith(size: bounds.biggest);
    final rect = widget.readAnchor();
    if (rect == null) return const SizedBox.shrink();
    initialX ??= rect.center.dx;
    last = rect;
    final p = widget.place(media, rect);
    final decoration = AppModalStyle.popoverDecoration(
      context.appThemeTokens,
      downward: p.downward,
    );
    Widget panel = DecoratedBox(
      key: widget.menuKey,
      decoration: decoration,
      child: Material(
        type: MaterialType.transparency,
        borderRadius: BorderRadius.circular(AppModalStyle.popoverOuterRadius),
        clipBehavior: Clip.antiAlias,
        child: Builder(builder: widget.builder),
      ),
    );
    if (widget.keep) panel = TextFieldTapRegion(child: panel);
    if (widget.motion != PopoverMotion.instant) {
      panel = AnimatedBuilder(
        animation: widget.animation,
        child: panel,
        builder: (context, child) {
          final reverse = widget.animation.status == AnimationStatus.reverse;
          final scale = widget.motion == PopoverMotion.scale;
          final curve = scale
              ? (reverse ? AppMotion.exitCurve.flipped : AppMotion.snappyCurve)
              : (reverse ? Curves.easeIn.flipped : Curves.easeOut);
          final value = curve.transform(widget.animation.value);
          return Opacity(
            opacity: value,
            child: scale
                ? Transform.scale(
                    alignment: p.origin,
                    scale: 1 - (1 - value) * (reverse ? .04 : .08),
                    child: child,
                  )
                : child,
          );
        },
      );
    }
    return Semantics(
      scopesRoute: true,
      explicitChildNodes: true,
      label: widget.semanticLabel,
      child: Stack(
        children: [
          Positioned(
            left: p.left,
            top: p.downward ? p.edge : null,
            bottom: p.downward ? null : media.size.height - p.edge,
            width: p.width,
            child: ConstrainedBox(
              constraints: BoxConstraints(maxHeight: p.height),
              child: panel,
            ),
          ),
        ],
      ),
    );
  }
}
