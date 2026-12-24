import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import 'session_split_pane.dart';
import '../l10n/app_text.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/app_window_layout.dart';

/// 抽屉和常驻列表共享业务状态。右侧详情的祖先和槽位始终相同。
class SessionWindowShell extends StatefulWidget {
  const SessionWindowShell({
    super.key,
    required this.scaffoldKey,
    required this.sidebar,
    required this.onRailShown,
    required this.onDrawerChanged,
    required this.child,
  });
  final GlobalKey<ScaffoldState> scaffoldKey;
  final WidgetBuilder sidebar;
  final VoidCallback onRailShown;
  final ValueChanged<bool> onDrawerChanged;
  final Widget child;

  @override
  SessionWindowShellState createState() => SessionWindowShellState();
}

class SessionWindowShellState extends State<SessionWindowShell> {
  bool split = false;
  bool collapsed = false;
  bool closing = false;

  void toggle() {
    if (split) {
      setState(() => collapsed = !collapsed);
    } else {
      widget.scaffoldKey.currentState?.openDrawer();
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final next = AppWindowLayout.of(context).useSplitPane;
    if (next == split) return;
    split = next;
    if (!split) {
      collapsed = false;
      return;
    }
    AppScope.read(context).binding.addPostFrameCallback((_) {
      if (mounted && split && !collapsed && !closing) widget.onRailShown();
    });
    // DrawerController 卸载后 closeDrawer 不再更新 Scaffold 的恢复标记。
    // 只留一帧空壳清除标记，不同时挂载两份列表或重复绑定 ScrollController。
    if (widget.scaffoldKey.currentState?.isDrawerOpen == true) {
      closing = true;
      AppScope.read(context).binding.addPostFrameCallback((_) {
        if (!mounted) return;
        widget.scaffoldKey.currentState?.closeDrawer();
        setState(() => closing = false);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final window = AppWindowLayout.of(context);
    final width = window.size.width;
    final tokens = context.appThemeTokens;
    final dark =
        ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
        Brightness.dark;
    final railColor = Color.lerp(
      tokens.pageBackground,
      dark ? Colors.black : tokens.surfaceRaised,
      dark ? .25 : .45,
    )!;
    final visible = split && !collapsed;
    final drawerWidth = window.isUltraCompact
        ? (width * .86).clamp(0.0, 300.0)
        : (width * .8).clamp(300.0, 340.0);
    return Scaffold(
      key: widget.scaffoldKey,
      drawerScrimColor: closing
          ? Colors.transparent
          : Colors.black.withValues(alpha: dark ? 0.56 : .34),
      drawer: split
          ? (closing ? const SizedBox.shrink() : null)
          : Drawer(
              width: drawerWidth,
              backgroundColor: tokens.pageBackground,
              surfaceTintColor: Colors.transparent,
              child: Builder(builder: widget.sidebar),
            ),
      drawerEnableOpenDragGesture: !split,
      drawerEdgeDragWidth: window.isUltraCompact
          ? 48
          : (width * .22).clamp(56.0, 96.0),
      onDrawerChanged: widget.onDrawerChanged,
      // 从 Scaffold 下方消费安全区，避免把已扣除的键盘高度重新传入详情。
      body: Builder(
        builder: (context) => SessionSplitPane(
          window: window,
          visible: visible,
          collapse: () {
            if (split && !collapsed) toggle();
          },
          sidebar: ColoredBox(
            color: railColor,
            child: MediaQuery.removePadding(
              context: context,
              removeRight: true,
              child: SessionRailStyle(
                background: railColor,
                selected: dark
                    ? Color.lerp(tokens.surface, tokens.surfaceRaised, .45)!
                    : tokens.surface,
                child: Builder(builder: widget.sidebar),
              ),
            ),
          ),
          child: MediaQuery.removePadding(
            context: context,
            removeLeft: visible,
            child: AppReadingPane(
              railVisible: split ? visible : null,
              child: widget.child,
            ),
          ),
        ),
      ),
    );
  }
}

String sessionMenuLabel(BuildContext context) =>
    switch (AppPaneMetricsScope.maybeOf(context)?.railVisible) {
      true => context.tr('收起侧栏'),
      false => context.tr('展开侧栏'),
      null => context.tr('会话列表'),
    };

class SessionMenuIcon extends StatelessWidget {
  const SessionMenuIcon({super.key});
  @override
  Widget build(BuildContext context) {
    final visible = AppPaneMetricsScope.maybeOf(context)?.railVisible;
    return AnimatedSwitcher(
      duration: AppMotion.resolve(context, const Duration(milliseconds: 160)),
      transitionBuilder: (child, animation) => FadeTransition(
        opacity: animation,
        child: ScaleTransition(
          scale: Tween(begin: .92, end: 1.0).animate(animation),
          child: child,
        ),
      ),
      child: Icon(
        switch (visible) {
          null => Icons.menu_rounded,
          true => Icons.view_sidebar_outlined,
          false => Icons.last_page_rounded,
        },
        size: 20,
        key: ValueKey(visible),
      ),
    );
  }
}

/// 选中行与头像镂空共用同一实底，手机抽屉不受常驻侧栏样式影响。
class SessionRailStyle extends InheritedWidget {
  const SessionRailStyle({
    super.key,
    required this.background,
    required this.selected,
    required super.child,
  });
  final Color background;
  final Color selected;
  static SessionRailStyle? of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<SessionRailStyle>();
  @override
  bool updateShouldNotify(SessionRailStyle oldWidget) =>
      oldWidget.background != background || oldWidget.selected != selected;
}
