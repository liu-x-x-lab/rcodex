import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/botgroups/botgroup_ask_user_parser.dart';
import 'botgroup_ask_user_helpers.dart';

class AskCustomInputSection extends StatelessWidget {
  const AskCustomInputSection({
    super.key,
    required this.expanded,
    required this.submitting,
    required this.disabled,
    required this.controller,
    required this.errorText,
    required this.surface,
    required this.onToggleExpand,
    required this.onChanged,
    required this.onSubmit,
  });

  final bool expanded;
  final bool submitting;
  final bool disabled;
  final TextEditingController controller;
  final String? errorText;
  final AskCardSurfaceTokens surface;
  final VoidCallback onToggleExpand;
  final VoidCallback onChanged;
  final VoidCallback onSubmit;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    if (!expanded) {
      return Material(
        color: Colors.transparent,
        child: InkWell(
          key: const ValueKey('botgroup-ask-custom-option-btn'),
          borderRadius: BorderRadius.circular(10),
          onTap: disabled ? null : onToggleExpand,
          child: Container(
            constraints: const BoxConstraints(minHeight: 40),
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
            child: Row(
              children: [
                Icon(Icons.edit_outlined, size: 13.5, color: tokens.textMuted),
                const SizedBox(width: 6),
                Text(
                  context.tr('自定义回复…'),
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w500,
                    color: tokens.textMuted,
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    }

    final hasText = controller.text.trim().isNotEmpty;
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: surface.optionBg,
        borderRadius: BorderRadius.circular(11),
        border: Border.all(
          color: tokens.primary.withValues(alpha: 0.34),
          width: 0.85,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(Icons.edit_outlined, size: 15, color: tokens.primary),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  context.tr('自定义回复'),
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                    color: tokens.primary,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              TextButton(
                key: const ValueKey('botgroup-ask-custom-cancel-btn'),
                style: TextButton.styleFrom(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 2,
                  ),
                  minimumSize: Size.zero,
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                onPressed: submitting ? null : onToggleExpand,
                child: Text(context.tr('取消')),
              ),
            ],
          ),
          const SizedBox(height: 8),
          TextField(
            key: const ValueKey('botgroup-ask-custom-input'),
            controller: controller,
            enabled: !submitting,
            autofocus: true,
            minLines: 2,
            maxLines: 4,
            decoration: InputDecoration(
              hintText: context.tr('输入自定义方案或补充意见…'),
              isDense: true,
              filled: true,
              fillColor: surface.isDark
                  ? Colors.black.withValues(alpha: 0.24)
                  : Colors.white.withValues(alpha: 0.72),
              contentPadding: const EdgeInsets.symmetric(
                horizontal: 10,
                vertical: 9,
              ),
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(8),
                borderSide: BorderSide.none,
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(8),
                borderSide: BorderSide.none,
              ),
              focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(8),
                borderSide: BorderSide(color: tokens.primary, width: 1.5),
              ),
            ),
            onChanged: (_) => onChanged(),
          ),
          if (errorText != null) ...[
            const SizedBox(height: 6),
            Text(
              errorText!,
              style: Theme.of(
                context,
              ).textTheme.labelSmall?.copyWith(color: tokens.danger),
            ),
          ],
          const SizedBox(height: 8),
          SizedBox(
            height: 40,
            child: FilledButton(
              key: const ValueKey('botgroup-ask-custom-send-btn'),
              onPressed: (!hasText || disabled) ? null : onSubmit,
              style: FilledButton.styleFrom(
                backgroundColor: tokens.primary,
                foregroundColor: surface.onAccentFg,
                shape: const StadiumBorder(),
              ),
              child: submitting
                  ? SizedBox.square(
                      dimension: 16,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: surface.onAccentFg,
                      ),
                    )
                  : Text(context.tr('确认并发送')),
            ),
          ),
        ],
      ),
    );
  }
}

class AskOptionTile extends StatelessWidget {
  const AskOptionTile({
    super.key,
    required this.option,
    required this.display,
    required this.interactive,
    required this.resolved,
    required this.selected,
    required this.disabled,
    required this.surface,
    required this.reduceMotion,
    required this.onTap,
  });

  final ParsedAskUserOption option;
  final ParsedAskOptionDisplay display;
  final bool interactive;
  final bool resolved;
  final bool selected;
  final bool disabled;
  final AskCardSurfaceTokens surface;
  final bool reduceMotion;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isHighRisk = isHighRiskAskOption(option.label);
    final activeAccent = isHighRisk ? tokens.warning : tokens.primary;
    final fillColor = selected
        ? (isHighRisk ? surface.optionHighRiskBg : surface.optionSelectedBg)
        : surface.optionBg;
    final borderColor = selected
        ? (isHighRisk
              ? surface.optionHighRiskBorder
              : surface.optionSelectedBorder)
        : Colors.transparent;

    final content = AnimatedContainer(
      duration: reduceMotion
          ? Duration.zero
          : const Duration(milliseconds: 160),
      curve: Curves.easeOutCubic,
      constraints: const BoxConstraints(minHeight: 44),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
      decoration: BoxDecoration(
        color: fillColor,
        borderRadius: BorderRadius.circular(11),
        border: Border.all(color: borderColor, width: 1.2),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (interactive || resolved) ...[
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: resolved
                  ? Text(
                      '${option.key}.',
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        fontSize: 12,
                        color: tokens.textMuted,
                        fontWeight: FontWeight.w600,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    )
                  : AnimatedContainer(
                      duration: reduceMotion
                          ? Duration.zero
                          : const Duration(milliseconds: 160),
                      width: 18,
                      height: 18,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: selected ? activeAccent : Colors.transparent,
                        border: Border.all(
                          color: selected
                              ? activeAccent
                              : surface.radioIdleBorder,
                          width: 1.5,
                        ),
                      ),
                      child: selected
                          ? Container(
                              width: 6.5,
                              height: 6.5,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: surface.onAccentFg,
                              ),
                            )
                          : null,
                    ),
            ),
            const SizedBox(width: 9),
          ] else ...[
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text(
                '${option.key}.',
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  fontSize: 12,
                  color: tokens.textMuted,
                  fontWeight: FontWeight.w700,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ),
            const SizedBox(width: 8),
          ],
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Flexible(
                      child: Text(
                        display.title.isNotEmpty ? display.title : option.label,
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          fontSize: 13.5,
                          height: 1.38,
                          fontWeight: selected
                              ? FontWeight.w600
                              : FontWeight.w500,
                          color: resolved
                              ? tokens.textSecondary
                              : tokens.textPrimary,
                        ),
                      ),
                    ),
                    if (display.isRecommended) ...[
                      const SizedBox(width: 6),
                      Container(
                        height: 18,
                        padding: const EdgeInsets.symmetric(horizontal: 6),
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: surface.recommendBg,
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          context.tr('推荐'),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                fontSize: 10.5,
                                height: 1.0,
                                fontWeight: FontWeight.w700,
                                color: surface.recommendFg,
                              ),
                        ),
                      ),
                    ],
                    if (isHighRisk) ...[
                      const SizedBox(width: 5),
                      Container(
                        height: 18,
                        padding: const EdgeInsets.symmetric(horizontal: 6),
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: tokens.warningSoft,
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          context.tr('高危'),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                fontSize: 10.5,
                                height: 1.0,
                                fontWeight: FontWeight.w700,
                                color: tokens.warning,
                              ),
                        ),
                      ),
                    ],
                  ],
                ),
                if (display.subtitle != null &&
                    display.subtitle!.isNotEmpty) ...[
                  const SizedBox(height: 2),
                  Text(
                    display.subtitle!,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      fontSize: 12,
                      height: 1.4,
                      color: selected ? tokens.textSecondary : tokens.textMuted,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );

    if (!interactive) return content;

    return Semantics(
      selected: selected,
      button: true,
      enabled: !disabled,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          key: ValueKey('botgroup-ask-option-${option.key}'),
          borderRadius: BorderRadius.circular(11),
          onTap: disabled ? null : onTap,
          child: content,
        ),
      ),
    );
  }
}
