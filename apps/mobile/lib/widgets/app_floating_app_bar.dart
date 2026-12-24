import '../theme/app_density_tokens.dart';
import 'package:flutter/material.dart';

import '../theme/app_floating_style.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_system_ui.dart';
import '../theme/app_theme_tokens.dart';

/// 页面只提供原有标题与操作；返回仍走 maybePop，保留未保存表单的拦截。
class AppFloatingAppBar extends StatelessWidget implements PreferredSizeWidget {
  const AppFloatingAppBar({
    super.key,
    required this.title,
    this.leading,
    this.actions = const [],
    this.bottom,
    this.automaticallyImplyLeading = true,
  });

  final Widget title;
  final Widget? leading;
  final List<Widget> actions;
  final PreferredSizeWidget? bottom;
  final bool automaticallyImplyLeading;

  @override
  Size get preferredSize => Size.fromHeight(
    AppFloatingStyle.toolbarHeight + (bottom?.preferredSize.height ?? 0),
  );

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final effectiveLeading =
        leading ??
        (automaticallyImplyLeading && Navigator.canPop(context)
            ? const BackButton()
            : null);
    final buttonTheme = IconButtonThemeData(
      style: IconButton.styleFrom(
        minimumSize: Size.square(context.appDensityTokens.controlHeight),
        maximumSize: Size.square(context.appDensityTokens.controlHeight),
        padding: EdgeInsets.zero,
        visualDensity: VisualDensity.standard,
      ),
    );
    return AppBar(
      automaticallyImplyLeading: false,
      toolbarHeight: context.appDensityTokens.floatingToolbarHeight,
      centerTitle: false,
      backgroundColor: tokens.pageBackground,
      surfaceTintColor: Colors.transparent,
      shadowColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      foregroundColor: tokens.textPrimary,
      systemOverlayStyle: AppSystemUi.overlayStyleFor(tokens),
      flexibleSpace: Stack(
        clipBehavior: Clip.none,
        children: [
          Positioned(
            left: 0,
            right: 0,
            bottom: -10,
            height: 10,
            child: IgnorePointer(
              child: DecoratedBox(
                key: const ValueKey('app-floating-app-bar-fade'),
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [
                      tokens.pageBackground,
                      tokens.pageBackground.withValues(alpha: 0),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
      leadingWidth: effectiveLeading == null ? 0 : 56,
      leading: effectiveLeading == null
          ? null
          : Center(
              child: IconButtonTheme(
                data: buttonTheme,
                child: effectiveLeading,
              ),
            ),
      titleSpacing: effectiveLeading == null
          ? AppFloatingStyle.navigationInset
          : 0,
      title: DefaultTextStyle.merge(
        style: TextStyle(
          fontSize: 16.5,
          fontWeight: FontWeight.w700,
          letterSpacing: -0.2,
          color: tokens.textPrimary,
        ),
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        child: title,
      ),
      actions: actions.isEmpty
          ? null
          : [
              Padding(
                padding: const EdgeInsetsDirectional.only(start: 4, end: 12),
                child: IconButtonTheme(
                  data: buttonTheme,
                  child: FilledButtonTheme(
                    data: FilledButtonThemeData(
                      style: FilledButton.styleFrom(
                        minimumSize: Size(
                          44,
                          context.appDensityTokens.actionButtonVisualHeight,
                        ),
                        fixedSize: Size.fromHeight(
                          context.appDensityTokens.actionButtonVisualHeight,
                        ),
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        shape: const StadiumBorder(),
                        tapTargetSize: MaterialTapTargetSize.padded,
                      ),
                    ),
                    child: MediaQuery.withClampedTextScaling(
                      maxScaleFactor: 1.15,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: actions,
                      ),
                    ),
                  ),
                ),
              ),
            ],
      bottom: bottom == null
          ? null
          : PreferredSize(
              preferredSize: bottom!.preferredSize,
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: AppLayoutTokens.spaceLg,
                ),
                child: bottom,
              ),
            ),
    );
  }
}
