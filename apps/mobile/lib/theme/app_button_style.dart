import 'package:flutter/material.dart';

import 'app_theme_tokens.dart';

/// 普通操作通过浅底色区分层级，页面和弹层共用，避免主题切换后重新出现描边。
abstract final class AppButtonStyle {
  // 不依赖 M3 的 scaledPadding。padded 将视觉胶囊以外的留白纳入热区。
  static const action = ButtonStyle(
    minimumSize: WidgetStatePropertyAll(Size(44, 44)),
    maximumSize: WidgetStatePropertyAll(Size(double.infinity, 48)),
    padding: WidgetStatePropertyAll(EdgeInsets.symmetric(horizontal: 16)),
    shape: WidgetStatePropertyAll(StadiumBorder()),
    visualDensity: VisualDensity.standard,
    tapTargetSize: MaterialTapTargetSize.padded,
    foregroundBuilder: _label,
  );

  static const compact = ButtonStyle(
    minimumSize: WidgetStatePropertyAll(Size(44, 36)),
    maximumSize: WidgetStatePropertyAll(Size(112, 40)),
    padding: WidgetStatePropertyAll(EdgeInsets.symmetric(horizontal: 10)),
    visualDensity: VisualDensity.standard,
    tapTargetSize: MaterialTapTargetSize.padded,
    foregroundBuilder: _label,
  );

  static Widget _label(
    BuildContext context,
    Set<WidgetState> states,
    Widget? child,
  ) => DefaultTextStyle.merge(
    maxLines: 1,
    softWrap: false,
    overflow: TextOverflow.ellipsis,
    child: child ?? const SizedBox.shrink(),
  );

  static ButtonStyle secondary(AppThemeTokens tokens) => ButtonStyle(
    side: const WidgetStatePropertyAll(BorderSide.none),
    backgroundColor: WidgetStatePropertyAll(tokens.surfaceSoft),
    foregroundColor: WidgetStateProperty.resolveWith(
      (states) => states.contains(WidgetState.disabled)
          ? tokens.textMuted
          : tokens.textPrimary,
    ),
    shape: const WidgetStatePropertyAll(StadiumBorder()),
    elevation: const WidgetStatePropertyAll(0),
  );
}
