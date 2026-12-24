import 'package:flutter/material.dart';

import 'desktop_controls.dart';
import 'desktop_icon.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';

/// 桌面端统一的侧向表单容器。
///
/// 内容区独立滚动，操作区固定在底部，避免长表单把提交按钮推出窗口。
final class DesktopFormDrawer extends StatelessWidget {
  const DesktopFormDrawer({
    super.key,
    required this.title,
    required this.child,
    this.subtitle,
    this.onClose,
    this.actions = const [],
    this.width = 440,
    this.headerActions = const [],
    this.padding = const EdgeInsets.fromLTRB(20, 4, 20, 20),
  });

  final String title;
  final String? subtitle;
  final Widget child;
  final VoidCallback? onClose;
  final List<Widget> actions;
  final double width;
  final List<Widget> headerActions;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: tokens.card,
        border: Border(left: BorderSide(color: tokens.borderSubtle)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: tokens.dark ? 0.32 : 0.08),
            blurRadius: 20,
            offset: const Offset(-4, 0),
          ),
        ],
      ),
      child: Material(
        color: Colors.transparent,
        child: ConstrainedBox(
          constraints: BoxConstraints(maxWidth: width),
          child: SafeArea(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SizedBox(
                  height: DesktopMetrics.header,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(20, 4, 12, 0),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                title,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: DesktopType.title,
                              ),
                              if (subtitle?.trim().isNotEmpty ?? false)
                                Text(
                                  subtitle!,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: DesktopType.caption.copyWith(
                                    color: tokens.textMuted,
                                  ),
                                ),
                            ],
                          ),
                        ),
                        ...headerActions,
                        if (onClose != null)
                          DesktopButton(
                            tooltip: '关闭',
                            height: DesktopMetrics.controlCompact,
                            padding: const EdgeInsets.symmetric(horizontal: 6),
                            onPressed: onClose,
                            child: const DesktopIcon(DesktopGlyph.close, size: 16),
                          ),
                      ],
                    ),
                  ),
                ),
                Divider(height: 1, color: tokens.borderSubtle),
                Expanded(
                  child: SingleChildScrollView(padding: padding, child: child),
                ),
                if (actions.isNotEmpty) ...[
                  Divider(height: 1, color: tokens.borderSubtle),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 12, 20, 12),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        for (
                          var actionIndex = 0;
                          actionIndex < actions.length;
                          actionIndex++
                        ) ...[
                          if (actionIndex > 0) const SizedBox(width: 8),
                          actions[actionIndex],
                        ],
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

final class DesktopFormSection extends StatelessWidget {
  const DesktopFormSection({
    super.key,
    required this.title,
    required this.child,
    this.detail,
  });

  final String title;
  final String? detail;
  final Widget child;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 16),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(title, style: DesktopType.ui),
        if (detail?.trim().isNotEmpty ?? false) ...[
          const SizedBox(height: 4),
          Text(
            detail!,
            style: DesktopType.caption.copyWith(
              color: RcodexDesktopTokens.of(context).textMuted,
            ),
          ),
        ],
        const SizedBox(height: 10),
        child,
      ],
    ),
  );
}
