import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/botgroups/botgroup_ask_user_parser.dart';
import 'botgroup_ask_user_helpers.dart';
import 'botgroup_ask_option_widgets.dart';

Widget buildDismissedView(
  BuildContext context,
  ParsedAskUserDecision parsed,
  AppThemeTokens tokens,
  AskCardSurfaceTokens surface,
  bool reduceMotion,
  String? senderName,
  String promptPreview,
  bool expanded,
  VoidCallback onToggle,
) {
  final senderLabel = senderName?.trim() ?? '';
  final summary = senderLabel.isNotEmpty
      ? senderLabel
      : (promptPreview.isNotEmpty ? promptPreview : context.tr('已忽略'));

  return SizedBox(
    key: const ValueKey('botgroup-ask-user-card'),
    width: double.infinity,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 4),
        Semantics(
          button: true,
          expanded: expanded,
          label: '${context.tr('已忽略')} $summary',
          child: InkWell(
            key: const ValueKey('botgroup-ask-dismissed-row'),
            borderRadius: BorderRadius.circular(10),
            onTap: onToggle,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Align(
                alignment: Alignment.centerLeft,
                child: SizedBox(
                  height: 32,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 4),
                    child: Row(
                      children: [
                        Icon(
                          Icons.do_not_disturb_on_outlined,
                          size: 13.5,
                          color: tokens.textMuted,
                        ),
                        const SizedBox(width: 5),
                        Text(
                          context.tr('已忽略'),
                          style: Theme.of(context).textTheme.labelMedium
                              ?.copyWith(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: tokens.textMuted,
                              ),
                        ),
                        Expanded(
                          child: Text(
                            ' · $summary',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.labelMedium
                                ?.copyWith(
                                  fontSize: 12,
                                  color: tokens.textMuted,
                                ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        Text(
                          expanded ? context.tr('收起') : context.tr('展开'),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w500,
                                color: tokens.textMuted,
                              ),
                        ),
                        const SizedBox(width: 2),
                        AnimatedRotation(
                          turns: expanded ? 0.5 : 0,
                          duration: reduceMotion
                              ? Duration.zero
                              : const Duration(milliseconds: 180),
                          child: Icon(
                            Icons.keyboard_arrow_down_rounded,
                            size: 15,
                            color: tokens.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
        AnimatedSize(
          duration: reduceMotion
              ? Duration.zero
              : const Duration(milliseconds: 200),
          curve: Curves.easeOutCubic,
          alignment: Alignment.topCenter,
          child: expanded
              ? Container(
                  key: const ValueKey('botgroup-ask-dismissed-detail'),
                  margin: const EdgeInsets.only(top: 2),
                  padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
                  decoration: BoxDecoration(
                    color: surface.resolvedExpandedBg,
                    borderRadius: BorderRadius.circular(13),
                    border: Border.all(
                      color: surface.resolvedExpandedBorder,
                      width: 0.75,
                    ),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (senderLabel.isNotEmpty) ...[
                        Text(
                          senderLabel,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                fontSize: 11.5,
                                color: tokens.textMuted,
                              ),
                        ),
                        const SizedBox(height: 4),
                      ],
                      if (parsed.prompt.isNotEmpty)
                        Text(
                          parsed.prompt,
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(
                                fontSize: 13,
                                height: 1.4,
                                color: tokens.textSecondary,
                              ),
                        ),
                      if (parsed.options.isNotEmpty) ...[
                        const SizedBox(height: 8),
                        for (var i = 0; i < parsed.options.length; i += 1) ...[
                          if (i > 0) const SizedBox(height: 5),
                          AskOptionTile(
                            option: parsed.options[i],
                            display: parseAskOptionDisplay(
                              parsed.options[i].label,
                            ),
                            interactive: false,
                            resolved: true,
                            selected: false,
                            disabled: true,
                            surface: surface,
                            reduceMotion: reduceMotion,
                            onTap: () {},
                          ),
                        ],
                      ],
                    ],
                  ),
                )
              : const SizedBox.shrink(),
        ),
      ],
    ),
  );
}

Widget buildResolvedView(
  BuildContext context,
  ParsedAskUserDecision parsed,
  AppThemeTokens tokens,
  AskCardSurfaceTokens surface,
  bool reduceMotion,
  String? senderName,
  String summary,
  bool expanded,
  VoidCallback onToggle,
) {
  final successColor = tokens.success.withValues(alpha: 0.90);

  return SizedBox(
    key: const ValueKey('botgroup-ask-user-card'),
    width: double.infinity,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 4),
        Semantics(
          button: true,
          expanded: expanded,
          label: '${context.tr('已拍板')} $summary',
          child: InkWell(
            key: const ValueKey('botgroup-ask-resolved-row'),
            borderRadius: BorderRadius.circular(10),
            onTap: onToggle,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Align(
                alignment: Alignment.centerLeft,
                child: SizedBox(
                  height: 32,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 4),
                    child: Row(
                      children: [
                        Icon(
                          Icons.check_circle_outline_rounded,
                          size: 13.5,
                          color: successColor,
                        ),
                        const SizedBox(width: 5),
                        Text(
                          context.tr('已拍板'),
                          style: Theme.of(context).textTheme.labelMedium
                              ?.copyWith(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: successColor,
                              ),
                        ),
                        Expanded(
                          child: Text(
                            ' · $summary',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.labelMedium
                                ?.copyWith(
                                  fontSize: 12,
                                  color: tokens.textMuted,
                                ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        Text(
                          expanded ? context.tr('收起') : context.tr('展开'),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w500,
                                color: tokens.textMuted,
                              ),
                        ),
                        const SizedBox(width: 2),
                        AnimatedRotation(
                          turns: expanded ? 0.5 : 0,
                          duration: reduceMotion
                              ? Duration.zero
                              : const Duration(milliseconds: 180),
                          child: Icon(
                            Icons.keyboard_arrow_down_rounded,
                            size: 15,
                            color: tokens.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
        if (reduceMotion)
          if (expanded)
            Container(
              key: const ValueKey('botgroup-ask-resolved-detail'),
              margin: const EdgeInsets.only(top: 2),
              padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
              decoration: BoxDecoration(
                color: surface.resolvedExpandedBg,
                borderRadius: BorderRadius.circular(13),
                border: Border.all(
                  color: surface.resolvedExpandedBorder,
                  width: 0.75,
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (senderName != null && senderName.trim().isNotEmpty) ...[
                    Text(
                      senderName.trim(),
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        fontSize: 11.5,
                        color: tokens.textMuted,
                      ),
                    ),
                    const SizedBox(height: 4),
                  ],
                  if (parsed.prompt.isNotEmpty)
                    Text(
                      parsed.prompt,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        fontSize: 13,
                        height: 1.4,
                        color: tokens.textSecondary,
                      ),
                    ),
                  if (parsed.options.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    for (var i = 0; i < parsed.options.length; i += 1) ...[
                      if (i > 0) const SizedBox(height: 5),
                      AskOptionTile(
                        option: parsed.options[i],
                        display: parseAskOptionDisplay(parsed.options[i].label),
                        interactive: false,
                        resolved: true,
                        selected: false,
                        disabled: true,
                        surface: surface,
                        reduceMotion: reduceMotion,
                        onTap: () {},
                      ),
                    ],
                  ],
                ],
              ),
            )
          else
            const SizedBox.shrink()
        else
          AnimatedSize(
            duration: const Duration(milliseconds: 200),
            curve: Curves.easeOutCubic,
            alignment: Alignment.topCenter,
            child: expanded
                ? Container(
                    key: const ValueKey('botgroup-ask-resolved-detail'),
                    margin: const EdgeInsets.only(top: 2),
                    padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
                    decoration: BoxDecoration(
                      color: surface.resolvedExpandedBg,
                      borderRadius: BorderRadius.circular(13),
                      border: Border.all(
                        color: surface.resolvedExpandedBorder,
                        width: 0.75,
                      ),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (senderName != null &&
                            senderName.trim().isNotEmpty) ...[
                          Text(
                            senderName.trim(),
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(
                                  fontSize: 11.5,
                                  color: tokens.textMuted,
                                ),
                          ),
                          const SizedBox(height: 4),
                        ],
                        if (parsed.prompt.isNotEmpty)
                          Text(
                            parsed.prompt,
                            style: Theme.of(context).textTheme.bodyMedium
                                ?.copyWith(
                                  fontSize: 13,
                                  height: 1.4,
                                  color: tokens.textSecondary,
                                ),
                          ),
                        if (parsed.options.isNotEmpty) ...[
                          const SizedBox(height: 8),
                          for (
                            var i = 0;
                            i < parsed.options.length;
                            i += 1
                          ) ...[
                            if (i > 0) const SizedBox(height: 5),
                            AskOptionTile(
                              option: parsed.options[i],
                              display: parseAskOptionDisplay(
                                parsed.options[i].label,
                              ),
                              interactive: false,
                              resolved: true,
                              selected: false,
                              disabled: true,
                              surface: surface,
                              reduceMotion: reduceMotion,
                              onTap: () {},
                            ),
                          ],
                        ],
                      ],
                    ),
                  )
                : const SizedBox.shrink(),
          ),
      ],
    ),
  );
}
