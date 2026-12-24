part of 'taskbot_model_selector.dart';

class _EffortControl extends StatefulWidget {
  const _EffortControl({
    super.key,
    required this.model,
    required this.efforts,
    required this.effort,
    required this.onChanged,
  });
  final RuntimeModelOptionModel model;
  final List<String> efforts;
  final String? effort;
  final ValueChanged<String?> onChanged;

  @override
  State<_EffortControl> createState() => _EffortControlState();
}

class _EffortControlState extends State<_EffortControl> {
  int? _preview;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final options = [
      SessionRuntimeReasoningOption(value: null, label: context.tr('默认')),
      for (final value in widget.efforts)
        SessionRuntimeReasoningOption(
          value: value,
          label: reasoningEffortLabelForModel(widget.model, value),
        ),
    ];
    final current = widget.efforts.contains(widget.effort)
        ? widget.effort
        : null;
    final previewOpt = _preview == null
        ? options.firstWhere((o) => o.value == current)
        : options[_preview!];
    final previewVal = previewOpt.value;
    final isUltra = previewVal?.toLowerCase() == 'ultra';
    final activeAccent = isUltra
        ? SessionRuntimeControlPanel.ultraAccent
        : SessionRuntimeControlPanel.standardAccent;
    final valueLabel = (previewVal == null || previewVal.isEmpty)
        ? previewOpt.label
        : UsageText.reasoningEffortToken(previewVal);

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        const SizedBox(height: 6),
        Divider(
          height: 1,
          thickness: 1,
          color: tokens.border.withValues(alpha: isDark ? 0.45 : 0.6),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(2, 8, 2, 0),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      context.tr('推理等级'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: tokens.textSecondary,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  Flexible(
                    flex: 0,
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 110),
                      child: Text(
                        valueLabel,
                        key: const ValueKey('taskbot-reasoning-value'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        textAlign: TextAlign.end,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          fontWeight: FontWeight.w800,
                          color: previewVal != null
                              ? (isUltra && isDark
                                    ? const Color(0xFFC084FC)
                                    : activeAccent)
                              : tokens.textSecondary,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              SessionRuntimeReasoningSlider(
                options: options,
                selectedEffort: current,
                activeColor: activeAccent,
                gradientColors: isUltra
                    ? SessionRuntimeUnifiedPanel.ultraGradient
                    : SessionRuntimeUnifiedPanel.standardGradient,
                alwaysShowParticles: true,
                compact: true,
                fastEnabled: false,
                enabled: true,
                onPreviewIndex: (index) => setState(() => _preview = index),
                onChanged: (value) {
                  setState(() => _preview = null);
                  widget.onChanged(value);
                },
              ),
            ],
          ),
        ),
      ],
    );
  }
}
