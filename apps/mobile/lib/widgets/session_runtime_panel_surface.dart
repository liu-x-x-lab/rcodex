import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_window_layout.dart';
import '../theme/app_modal_style.dart';
import '../theme/app_theme_tokens.dart';

/// 恢复 Scaffold 正文移除的键盘边距，让锚定浮层随真实视口变化重建。
class SessionRuntimePanelViewport extends StatefulWidget {
  const SessionRuntimePanelViewport({
    super.key,
    required this.builder,
    this.controllers = const [],
  });
  final List<MenuController> controllers;

  final WidgetBuilder builder;
  @override
  State<SessionRuntimePanelViewport> createState() => _PanelViewportState();
}

class _PanelViewportState extends State<SessionRuntimePanelViewport> {
  AppWindowLayout? previous;
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final window = AppWindowLayout.of(context);
    if (previous != null && previous!.size.width != window.size.width) {
      for (final controller in widget.controllers) {
        if (controller.isOpen) {
          AppScope.read(context).binding.addPostFrameCallback((_) {
            if (mounted && controller.isOpen) controller.close();
          });
        }
      }
    }
    previous = window;
  }

  @override
  Widget build(BuildContext context) {
    final inherited = MediaQuery.of(context);
    return MediaQuery.fromView(
      view: View.of(context),
      child: Builder(
        builder: (viewportContext) {
          final viewport = MediaQuery.of(viewportContext);
          return MediaQuery(
            // 保留应用字号与减少动画设置，只恢复平台安全区和键盘信息。
            data: inherited.copyWith(
              padding: viewport.padding,
              viewPadding: viewport.viewPadding,
              viewInsets: viewport.viewInsets,
            ),
            child: Builder(builder: widget.builder),
          );
        },
      ),
    );
  }
}

/// 模型与思考强度共用全局悬浮材质，切换内容时保持圆角和表面一致。
class SessionRuntimePanelSurface extends StatelessWidget {
  const SessionRuntimePanelSurface({
    super.key,
    required this.child,
    this.decorate = true,
    this.contentPadding = padding,
  });

  static const borderRadius = BorderRadius.all(
    Radius.circular(AppLayoutTokens.radiusSheet),
  );
  static const padding = EdgeInsets.fromLTRB(12, 4, 12, 12);

  final Widget child;
  final bool decorate;
  final EdgeInsets contentPadding;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final content = Padding(padding: contentPadding, child: child);
    return SizedBox(
      width: double.infinity,
      child: decorate
          ? DecoratedBox(
              key: const ValueKey('session-runtime-menu-background'),
              decoration: AppModalStyle.menuDecoration(tokens),
              child: content,
            )
          : content,
    );
  }
}
