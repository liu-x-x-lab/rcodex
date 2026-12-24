import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/gateway_namespace.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_theme_tokens.dart';

export 'gateway_namespace_quick_switch_menu.dart';

class GatewayNamespaceQuickSwitchButton extends StatelessWidget {
  const GatewayNamespaceQuickSwitchButton({
    super.key,
    required this.namespace,
    required this.enabled,
    required this.onPressed,
  });

  final GatewayNamespace namespace;
  final bool enabled;
  final ValueChanged<BuildContext> onPressed;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark =
        ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
        Brightness.dark;
    return Tooltip(
      message: '${context.tr('切换空间')} · ${namespace.name}',
      child: TextButton(
        key: const ValueKey('gateway-namespace-quick-switch'),
        onPressed: enabled ? () => onPressed(context) : null,
        style: TextButton.styleFrom(
          foregroundColor: tokens.textPrimary,
          disabledForegroundColor: tokens.textMuted,
          backgroundColor: isDark
              ? Colors.white.withValues(alpha: 0.045)
              : tokens.surfaceSoft.withValues(alpha: 0.85),
          side: BorderSide.none,
          overlayColor: tokens.textPrimary,
          minimumSize: const Size(48, 40),
          padding: const EdgeInsets.fromLTRB(12, 7, 0, 7),
          alignment: Alignment.centerLeft,
          shape: RoundedRectangleBorder(
            borderRadius: AppLayoutTokens.controlRadius,
          ),
        ),
        child: Row(
          children: [
            Icon(Icons.layers_outlined, size: 17, color: tokens.textMuted),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                namespace.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelLarge?.copyWith(
                  fontSize: 13.5,
                  color: enabled ? tokens.textPrimary : tokens.textMuted,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            const SizedBox(width: 4),
            SizedBox(
              width: 32,
              child: Center(
                child: Icon(
                  Icons.keyboard_arrow_down_rounded,
                  size: 18,
                  color: tokens.textMuted,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
