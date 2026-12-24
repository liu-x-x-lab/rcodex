import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/botgroups/botgroup_ask_user_parser.dart';
import 'botgroup_ask_user_helpers.dart';
import 'botgroup_ask_option_widgets.dart';

Widget buildPendingAskView(
  BuildContext context,
  ParsedAskUserDecision parsed,
  AppThemeTokens tokens,
  AskCardSurfaceTokens surface,
  bool reduceMotion,
  bool busy, {
  required String? senderName,
  required bool dismissing,
  required VoidCallback? onDismiss,
  required ValueChanged<String> onPrefillReply,
  required String? selectedKey,
  required bool customExpanded,
  required bool customSubmitting,
  required TextEditingController customController,
  required String? customError,
  required ValueChanged<String> onSelect,
  required VoidCallback onToggleExpand,
  required VoidCallback onChanged,
  required VoidCallback onSubmit,
  required Widget Function(ParsedAskUserOption) actionBar,
}) {
  ParsedAskUserOption? selectedOption;
  if (parsed.interactiveChoices && selectedKey != null) {
    for (final opt in parsed.options) {
      if (opt.key == selectedKey) {
        selectedOption = opt;
        break;
      }
    }
  }

  return Container(
    key: const ValueKey('botgroup-ask-user-card'),
    width: double.infinity,
    margin: const EdgeInsets.only(top: 6),
    padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
    decoration: BoxDecoration(
      color: surface.pendingBg,
      borderRadius: BorderRadius.circular(14),
      border: Border.all(color: surface.pendingBorder, width: 0.8),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Container(
              width: 20,
              height: 20,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: tokens.warning.withValues(alpha: 0.14),
                borderRadius: BorderRadius.circular(6),
              ),
              child: Icon(
                Icons.how_to_vote_rounded,
                size: 13,
                color: tokens.warning,
              ),
            ),
            const SizedBox(width: 7),
            Text(
              context.tr('待你拍板'),
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                fontSize: 12.5,
                color: tokens.warning,
                fontWeight: FontWeight.w700,
              ),
            ),
            if (senderName != null && senderName.trim().isNotEmpty) ...[
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  senderName.trim(),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    fontSize: 11.5,
                    color: tokens.textMuted,
                  ),
                ),
              ),
            ] else
              const Spacer(),
            if (busy)
              Text(
                dismissing ? context.tr('忽略中…') : context.tr('发送中…'),
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  fontSize: 11,
                  color: dismissing ? tokens.textMuted : tokens.warning,
                  fontWeight: FontWeight.w600,
                ),
              )
            else if (onDismiss != null)
              Material(
                color: Colors.transparent,
                child: InkWell(
                  key: const ValueKey('botgroup-ask-dismiss-btn'),
                  borderRadius: BorderRadius.circular(8),
                  onTap: onDismiss,
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(
                      minWidth: 44,
                      minHeight: 44,
                    ),
                    child: Center(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 6),
                        child: Text(
                          context.tr('忽略'),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                fontSize: 11.5,
                                color: tokens.textMuted,
                                fontWeight: FontWeight.w500,
                              ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
        if (parsed.prompt.isNotEmpty) ...[
          const SizedBox(height: 6),
          Text(
            parsed.prompt,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              fontSize: 13.5,
              height: 1.45,
              fontWeight: FontWeight.w500,
              color: tokens.textPrimary,
            ),
          ),
        ],
        if (parsed.options.isNotEmpty) ...[
          const SizedBox(height: 8),
          for (var i = 0; i < parsed.options.length; i += 1) ...[
            if (i > 0) const SizedBox(height: 6),
            AskOptionTile(
              option: parsed.options[i],
              display: parseAskOptionDisplay(parsed.options[i].label),
              interactive: parsed.interactiveChoices,
              resolved: false,
              selected: selectedOption?.key == parsed.options[i].key,
              disabled: busy,
              surface: surface,
              reduceMotion: reduceMotion,
              onTap: () => onSelect(parsed.options[i].key),
            ),
          ],
        ],
        const SizedBox(height: 6),
        AskCustomInputSection(
          expanded: customExpanded,
          submitting: customSubmitting,
          disabled: busy,
          controller: customController,
          errorText: customError,
          surface: surface,
          onToggleExpand: onToggleExpand,
          onChanged: onChanged,
          onSubmit: onSubmit,
        ),
        if (reduceMotion)
          (selectedOption != null && !customExpanded)
              ? actionBar(selectedOption)
              : const SizedBox.shrink()
        else
          AnimatedSize(
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
            alignment: Alignment.topCenter,
            child: (selectedOption != null && !customExpanded)
                ? actionBar(selectedOption)
                : const SizedBox.shrink(),
          ),
        if (!parsed.interactiveChoices) ...[
          const SizedBox(height: 8),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              key: const ValueKey('botgroup-ask-template-btn'),
              onPressed: busy
                  ? null
                  : () => onPrefillReply(formatBotGroupAskTemplate(parsed)),
              icon: const Icon(Icons.edit_note_rounded, size: 18),
              label: Text(context.tr('填入模板')),
              style: OutlinedButton.styleFrom(
                minimumSize: const Size.fromHeight(44),
                foregroundColor: tokens.primary,
                side: BorderSide(color: tokens.primary.withValues(alpha: 0.45)),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                ),
              ),
            ),
          ),
        ],
      ],
    ),
  );
}
