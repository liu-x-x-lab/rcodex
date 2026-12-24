import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../theme/app_modal_style.dart';
import '../theme/app_theme_tokens.dart';
import 'app_modal_bottom_sheet.dart';

enum DeliveryChipKind { steered, fallback, queued }

class DeliveryChipItem {
  const DeliveryChipItem({
    required this.kind,
    required this.shortText,
    required this.fullText,
    required this.explanation,
  });

  final DeliveryChipKind kind;
  final String shortText;
  final String fullText;
  final String explanation;
}

/// 群聊与智能体共用的消息投递状态，点击查看投递时的说明。
class MessageDeliveryBadges extends StatelessWidget {
  const MessageDeliveryBadges({
    super.key,
    required this.keyPrefix,
    required this.chips,
  });

  final String keyPrefix;
  final List<DeliveryChipItem> chips;

  @override
  Widget build(BuildContext context) {
    if (chips.isEmpty) return const SizedBox.shrink();

    final tokens = context.appThemeTokens;
    final singleMode = chips.length == 1;
    final visibleChips = chips.take(2).toList(growable: false);
    final hiddenCount = chips.length - visibleChips.length;

    Color fgColor(DeliveryChipKind kind) => switch (kind) {
      DeliveryChipKind.steered => tokens.primary,
      DeliveryChipKind.fallback => tokens.warning,
      DeliveryChipKind.queued => tokens.textMuted,
    };

    Color bgColor(DeliveryChipKind kind) => switch (kind) {
      DeliveryChipKind.steered => tokens.primarySoft,
      DeliveryChipKind.fallback => tokens.warningSoft,
      DeliveryChipKind.queued => tokens.surfaceSoft,
    };

    return Padding(
      key: ValueKey('$keyPrefix-delivery-badges'),
      padding: const EdgeInsets.only(top: 5),
      child: Wrap(
        alignment: WrapAlignment.end,
        spacing: 6,
        runSpacing: 4,
        children: [
          for (final chip in visibleChips)
            InkWell(
              borderRadius: BorderRadius.circular(999),
              onTap: () => _showDeliveryDetailsSheet(context, chips),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: bgColor(chip.kind),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      chip.kind == DeliveryChipKind.steered
                          ? Icons.bolt_rounded
                          : Icons.hourglass_top_rounded,
                      size: 12,
                      color: fgColor(chip.kind),
                    ),
                    const SizedBox(width: 4),
                    Text(
                      singleMode ? chip.fullText : chip.shortText,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: fgColor(chip.kind),
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          if (hiddenCount > 0)
            InkWell(
              borderRadius: BorderRadius.circular(999),
              onTap: () => _showDeliveryDetailsSheet(context, chips),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: tokens.surfaceSoft,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  '+$hiddenCount',
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: tokens.textMuted,
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }

  Future<void> _showDeliveryDetailsSheet(
    BuildContext context,
    List<DeliveryChipItem> chips,
  ) {
    final tokens = context.appThemeTokens;
    return showAppModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      maxHeightRatio: AppModalStyle.lightMenuSheetMaxHeightRatio,
      builder: (sheetCtx) => SingleChildScrollView(
        key: ValueKey('$keyPrefix-delivery-details-sheet'),
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              context.tr('消息投递状态说明'),
              style: Theme.of(context).textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 12),
            for (var i = 0; i < chips.length; i += 1) ...[
              if (i > 0) const SizedBox(height: 10),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    chips[i].kind == DeliveryChipKind.steered
                        ? Icons.bolt_rounded
                        : Icons.hourglass_top_rounded,
                    size: 16,
                    color: chips[i].kind == DeliveryChipKind.steered
                        ? tokens.primary
                        : chips[i].kind == DeliveryChipKind.fallback
                        ? tokens.warning
                        : tokens.textMuted,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          chips[i].fullText,
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(fontWeight: FontWeight.w600),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          chips[i].explanation,
                          style: Theme.of(context).textTheme.bodySmall
                              ?.copyWith(color: tokens.textSecondary),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}
