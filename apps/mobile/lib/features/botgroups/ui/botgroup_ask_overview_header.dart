import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';

Widget buildAskOverviewHeader(
  BuildContext context, {
  required bool confirming,
  required String? senderName,
  required VoidCallback? onDismiss,
  required bool submitting,
  required bool dismissing,
}) {
  final tokens = context.appThemeTokens;
  return Row(
    children: [
      Icon(Icons.help_outline_rounded, size: 18, color: tokens.warning),
      const SizedBox(width: 8),
      Expanded(
        child: Text(
          confirming ? context.tr('确认拍板方案') : context.tr('待你拍板'),
          style: Theme.of(
            context,
          ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
        ),
      ),
      if (senderName != null && senderName.trim().isNotEmpty)
        Text(
          senderName.trim(),
          style: Theme.of(
            context,
          ).textTheme.labelMedium?.copyWith(color: tokens.textMuted),
        ),
      if (onDismiss != null) ...[
        const SizedBox(width: 4),
        TextButton(
          key: const ValueKey('botgroup-ask-overview-dismiss-btn'),
          style: TextButton.styleFrom(
            minimumSize: const Size(44, 44),
            padding: const EdgeInsets.symmetric(horizontal: 10),
            foregroundColor: tokens.textMuted,
          ),
          onPressed: (submitting || dismissing) ? null : onDismiss,
          child: Text(dismissing ? context.tr('忽略中…') : context.tr('忽略')),
        ),
      ],
    ],
  );
}
