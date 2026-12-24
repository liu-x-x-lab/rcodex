import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../theme/app_floating_style.dart';
import '../theme/app_theme_tokens.dart';

/// 目录固定靠左，Provider 与运行参数靠右；窄屏只压缩名称，不缩小字号。
class SessionCreationControls extends StatelessWidget {
  const SessionCreationControls({
    super.key,
    this.workspace,
    required this.provider,
    required this.runtime,
    this.floatingPills = false,
  });

  final Widget? workspace;
  final Widget? provider;
  final Widget runtime;

  /// 为真时为左右选型组包上 Tier A 独立小药丸，中间保持透明透出对话流。
  final bool floatingPills;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final trailingRow = Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (provider != null)
            Flexible(
              flex: 2,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 140),
                child: provider!,
              ),
            ),
          Flexible(flex: 5, child: runtime),
        ],
      );

      final Widget? leftWidget;
      final Widget rightWidget;
      if (!floatingPills) {
        leftWidget = workspace;
        rightWidget = trailingRow;
      } else {
        leftWidget = workspace == null
            ? null
            : _FloatingControlPill(child: workspace!);
        rightWidget = _FloatingControlPill(
          horizontalPadding: 8,
          child: trailingRow,
        );
      }

      return Row(
        key: const ValueKey('session-creation-controls'),
        children: [
          if (leftWidget != null)
            ConstrainedBox(
              constraints: BoxConstraints(
                maxWidth: (constraints.maxWidth * 0.34).clamp(84.0, 188.0),
              ),
              child: Align(
                alignment: Alignment.centerLeft,
                widthFactor: 1,
                child: leftWidget,
              ),
            ),
          const SizedBox(width: 8),
          Expanded(
            child: Align(alignment: Alignment.centerRight, child: rightWidget),
          ),
        ],
      );
    },
  );
}

class _FloatingControlPill extends StatelessWidget {
  const _FloatingControlPill({
    required this.child,
    this.horizontalPadding = 10,
  });

  final Widget child;
  final double horizontalPadding;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ListenableBuilder(
      listenable: AppScope.of(context).chatBackgroundSettings,
      builder: (context, inner) => DecoratedBox(
        decoration: AppFloatingStyle.floatingChip(tokens),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 30, maxHeight: 34),
          child: Padding(
            padding: EdgeInsets.symmetric(horizontal: horizontalPadding),
            child: Center(widthFactor: 1, child: inner),
          ),
        ),
      ),
      child: child,
    );
  }
}
