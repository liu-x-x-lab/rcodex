import '../theme/app_density_tokens.dart';
import 'package:flutter/material.dart';

import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';
import 'app_floating_app_bar.dart';
import 'app_floating_scaffold.dart';

/// 仅覆盖设置页面的组件主题，保留会话正文、编辑器等场景各自的密度。
class SettingsScaffold extends StatelessWidget {
  const SettingsScaffold({
    super.key,
    this.appBar,
    required this.body,
    this.scrollBodyBehindAppBar = false,
    this.backgroundColor,
    this.bottomNavigationBar,
  });

  final AppFloatingAppBar? appBar;
  final Widget body;
  final bool scrollBodyBehindAppBar;
  final Color? backgroundColor;
  final Widget? bottomNavigationBar;

  @override
  Widget build(BuildContext context) => Theme(
    data: context.appDensityTokens.apply(
      AppSettingsStyle.theme(Theme.of(context), context.appThemeTokens),
    ),
    child: AppFloatingScaffold(
      appBar: appBar,
      body: body,
      scrollBodyBehindAppBar: scrollBodyBehindAppBar,
      backgroundColor: backgroundColor,
      bottomNavigationBar: bottomNavigationBar,
    ),
  );
}
