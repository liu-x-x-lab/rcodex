import '../theme/app_density_tokens.dart';
import 'package:flutter/material.dart';

import 'app_floating_app_bar.dart';

class AppFloatingScaffold extends StatelessWidget {
  const AppFloatingScaffold({
    super.key,
    this.appBar,
    required this.body,
    this.scrollBodyBehindAppBar = false,
    this.backgroundColor,
    this.bottomNavigationBar,
  });

  final AppFloatingAppBar? appBar;
  final Color? backgroundColor;
  final Widget? bottomNavigationBar;
  final Widget body;
  final bool scrollBodyBehindAppBar;
  double _height(BuildContext context) =>
      context.appDensityTokens.floatingToolbarHeight +
      (appBar?.bottom?.preferredSize.height ?? 0);

  @override
  Widget build(BuildContext context) => Scaffold(
    extendBodyBehindAppBar: scrollBodyBehindAppBar && appBar != null,
    backgroundColor: backgroundColor,
    bottomNavigationBar: bottomNavigationBar,
    appBar: appBar == null
        ? null
        : PreferredSize(
            preferredSize: Size.fromHeight(_height(context)),
            child: appBar!,
          ),
    body: AppFloatingBodyInsets(
      // 留白加在滚动内容上，让第一项可点击，之后正文仍能经过导航下方。
      topInset: scrollBodyBehindAppBar && appBar != null
          ? MediaQuery.paddingOf(context).top + _height(context)
          : 0,
      child: body,
    ),
  );
}

class AppFloatingBodyInsets extends InheritedWidget {
  const AppFloatingBodyInsets({
    super.key,
    required this.topInset,
    required super.child,
  });

  final double topInset;

  static AppFloatingBodyInsets? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<AppFloatingBodyInsets>();

  @override
  bool updateShouldNotify(AppFloatingBodyInsets oldWidget) =>
      topInset != oldWidget.topInset;
}
