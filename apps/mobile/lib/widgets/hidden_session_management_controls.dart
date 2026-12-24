import 'package:flutter/material.dart';

import '../l10n/domains/session_text.dart';
import '../theme/app_system_ui.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/app_settings_style.dart';

class HiddenSessionSelectionIndicator extends StatelessWidget {
  const HiddenSessionSelectionIndicator({
    super.key,
    required this.selected,
    required this.enabled,
  });

  final bool selected;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    if (!enabled) {
      return Icon(Icons.block_rounded, size: 22, color: tokens.textMuted);
    }
    if (!selected) {
      return Icon(Icons.circle_outlined, size: 22, color: tokens.textMuted);
    }
    return DecoratedBox(
      decoration: BoxDecoration(color: tokens.primary, shape: BoxShape.circle),
      child: const SizedBox.square(
        dimension: 22,
        child: Icon(Icons.check_rounded, size: 16, color: Colors.white),
      ),
    );
  }
}

class HiddenSessionBatchDeleteBar extends StatelessWidget {
  const HiddenSessionBatchDeleteBar({
    super.key,
    required this.selectedCount,
    required this.deleting,
    required this.onDelete,
  });

  final int selectedCount;
  final bool deleting;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final colorScheme = Theme.of(context).colorScheme;
    final bottomSafe = AppSystemUi.bottomSafeInset(context);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: tokens.surface,
        borderRadius: AppSettingsStyle.panelRadius,
      ),
      child: Padding(
        padding: EdgeInsets.fromLTRB(12, 8, 12, 12 + bottomSafe),
        child: SizedBox(
          width: double.infinity,
          child: FilledButton.icon(
            key: const ValueKey('hidden-session-batch-delete'),
            style: FilledButton.styleFrom(
              backgroundColor: colorScheme.error,
              foregroundColor: colorScheme.onError,
            ),
            onPressed: selectedCount == 0 || deleting ? null : onDelete,
            icon: deleting
                ? const SizedBox.square(
                    dimension: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.delete_outline_rounded),
            label: Text(SessionText.hiddenDeleteCount(selectedCount)),
          ),
        ),
      ),
    );
  }
}
