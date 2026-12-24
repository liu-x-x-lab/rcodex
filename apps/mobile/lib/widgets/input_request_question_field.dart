import 'package:flutter/material.dart';

import '../features/session_detail/state/input_request_access.dart';
import '../l10n/app_text.dart';
import '../models/input_request.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';

class InputRequestQuestionField extends StatefulWidget {
  const InputRequestQuestionField({
    super.key,
    required this.question,
    required this.draft,
    required this.enabled,
    this.onChanged,
  });
  final InputRequestQuestionModel question;
  final InputAnswerDraft draft;
  final bool enabled;
  final VoidCallback? onChanged;

  @override
  State<InputRequestQuestionField> createState() =>
      _InputRequestQuestionFieldState();
}

class _InputRequestQuestionFieldState extends State<InputRequestQuestionField> {
  InputAnswerField get _value => widget.draft.field(widget.question.id);
  late final _text = TextEditingController(text: _value.text);

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  void _choose(InputAnswerMode mode, [String? option]) {
    setState(() {
      if (widget.question.multiSelect && mode != InputAnswerMode.skip) {
        if (mode == InputAnswerMode.option && option != null) {
          if (!_value.options.remove(option)) _value.options.add(option);
        } else {
          _value.includeText = !_value.includeText;
        }
      }
      _value.mode = mode;
      if (option != null) _value.option = option;
      widget.draft.changed();
    });
    widget.onChanged?.call();
  }

  Widget _choice(
    String label,
    InputAnswerMode mode, {
    String? option,
    String? description,
  }) {
    final multi = widget.question.multiSelect && mode != InputAnswerMode.skip;
    final selected = multi
        ? _value.mode != InputAnswerMode.skip &&
              (mode == InputAnswerMode.option
                  ? _value.options.contains(option)
                  : _value.includeText)
        : _value.mode == mode &&
              (mode != InputAnswerMode.option || _value.option == option);
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Semantics(
        checked: selected,
        inMutuallyExclusiveGroup: !multi,
        enabled: widget.enabled,
        child: Material(
          color: selected ? tokens.primarySoft : tokens.surfaceSoft,
          borderRadius: AppSettingsStyle.controlRadius,
          child: InkWell(
            borderRadius: AppSettingsStyle.controlRadius,
            onTap: widget.enabled ? () => _choose(mode, option) : null,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 48),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 10,
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(
                      multi
                          ? (selected
                                ? Icons.check_box
                                : Icons.check_box_outline_blank)
                          : (selected
                                ? Icons.radio_button_checked
                                : Icons.radio_button_off),
                      size: 22,
                      color: selected ? tokens.primary : tokens.textMuted,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(label),
                          if (description?.isNotEmpty ?? false) ...[
                            const SizedBox(height: 4),
                            Text(
                              description!,
                              style: Theme.of(context).textTheme.bodySmall,
                            ),
                          ],
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final question = widget.question;
    final allowsText = question.isOther || question.options.isEmpty;
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            question.question,
            style: Theme.of(context).textTheme.titleMedium,
          ),
          const SizedBox(height: 4),
          for (final option in question.options)
            _choice(
              option.label,
              InputAnswerMode.option,
              option: option.label,
              description: option.description,
            ),
          if (allowsText && question.options.isNotEmpty)
            _choice(context.tr('自己填写'), InputAnswerMode.text),
          if (allowsText &&
              (question.options.isEmpty ||
                  (question.multiSelect
                      ? _value.includeText &&
                            _value.mode != InputAnswerMode.skip
                      : _value.mode == InputAnswerMode.text)))
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: TextField(
                key: ValueKey('input-answer-${question.id}'),
                controller: _text,
                enabled: widget.enabled,
                obscureText: question.isSecret,
                enableSuggestions: !question.isSecret,
                autocorrect: !question.isSecret,
                minLines: question.isSecret ? 1 : 2,
                maxLines: question.isSecret ? 1 : 5,
                maxLength: 32768,
                decoration: InputDecoration(
                  hintText: context.tr('填写你的回答'),
                  counterText: '',
                ),
                onChanged: (text) {
                  final changedMode = _value.mode != InputAnswerMode.text;
                  _value.text = text;
                  if (question.multiSelect) _value.includeText = true;
                  _value.mode = InputAnswerMode.text;
                  widget.draft.changed();
                  widget.onChanged?.call();
                  if (changedMode) setState(() {});
                },
              ),
            ),
          _choice(context.tr('暂不回答'), InputAnswerMode.skip),
        ],
      ),
    );
  }
}
