part of 'session_runtime_config_sheet_view.dart';

extension _RuntimeModels on _SessionRuntimeConfigSheetState {
  List<_ModelChoice> get _modelOptions {
    final options = <_ModelChoice>[];
    final seen = <String>{};

    void append({
      required String? value,
      required String? label,
      required String subtitle,
    }) {
      final model = _normalizeModel(value);
      if (model == null || seen.contains(model)) {
        return;
      }
      seen.add(model);
      options.add(
        _ModelChoice(
          id: model,
          label: compactModelLabel(_normalizeModel(label) ?? model),
          subtitle: subtitle,
        ),
      );
    }

    for (final model in _availableModels) {
      append(
        value: model.id,
        label: model.label,
        subtitle: _modelSourceLabel(model.source),
      );
    }

    // 当前会话可能使用过已下线或历史模型，只追加到末尾，避免点击选中后列表跳动。
    append(value: _model, label: _model, subtitle: AppText.current('当前会话模型'));

    return options;
  }

  String _modelSourceLabel(String source) {
    switch (source) {
      case 'codex':
        return AppText.current('Codex 模型列表');
      case 'config':
        return AppText.current('Gateway 模型列表');
      case 'history':
        return AppText.current('历史会话模型');
      default:
        return AppText.current('模型列表');
    }
  }

  RuntimeModelOptionModel? _findModelOption(
    String? model, [
    List<RuntimeModelOptionModel>? models,
  ]) {
    final normalizedModel = _normalizeModel(model);
    if (normalizedModel == null) {
      return null;
    }
    for (final item in models ?? _availableModels) {
      if (_normalizeModel(item.id) == normalizedModel) {
        return item;
      }
    }
    return null;
  }

  RuntimeModelOptionModel? _activeModelOption([
    List<RuntimeModelOptionModel>? models,
  ]) {
    final source = models ?? _availableModels;
    return _findModelOption(_model, source);
  }

  RuntimeModelOptionModel? get _activeSelectedModelOption =>
      _activeModelOption();
}

class _ModelChoice {
  const _ModelChoice({
    required this.id,
    required this.label,
    required this.subtitle,
  });

  final String id;
  final String label;
  final String subtitle;
}

class _ModelOptionTile extends StatelessWidget {
  const _ModelOptionTile({
    required this.label,
    required this.subtitle,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final String subtitle;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: InkWell(
        onTap: onTap,
        borderRadius: AppSettingsStyle.controlRadius,
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
          decoration: BoxDecoration(
            color: selected
                ? tokens.accentSoft.withValues(alpha: 0.56)
                : Colors.transparent,
            borderRadius: AppSettingsStyle.controlRadius,
          ),
          child: Row(
            children: [
              Icon(
                selected
                    ? Icons.radio_button_checked_rounded
                    : Icons.radio_button_unchecked_rounded,
                size: 19,
                color: selected ? tokens.accent : colorScheme.onSurfaceVariant,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        fontWeight: FontWeight.w600,
                        letterSpacing: 0,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ModelLoadingTile extends StatelessWidget {
  const _ModelLoadingTile();

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.fromLTRB(12, 11, 12, 11),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerHighest.withValues(alpha: 0.12),
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Row(
        children: [
          SizedBox(
            width: 18,
            height: 18,
            child: CircularProgressIndicator(
              strokeWidth: 2,
              color: colorScheme.primary,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              context.tr('正在读取模型列表'),
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: colorScheme.onSurfaceVariant,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ModelErrorTile extends StatelessWidget {
  const _ModelErrorTile({required this.message, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.fromLTRB(12, 10, 10, 10),
      decoration: BoxDecoration(
        color: colorScheme.errorContainer.withValues(alpha: 0.32),
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Row(
        children: [
          Icon(Icons.error_outline_rounded, size: 19, color: colorScheme.error),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              SessionText.modelFallbackNotice(message),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: colorScheme.onErrorContainer,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
          TextButton(onPressed: onRetry, child: Text(context.trCompact('重试'))),
        ],
      ),
    );
  }
}

class _EffortChip extends StatelessWidget {
  const _EffortChip({
    required this.label,
    required this.selected,
    required this.onSelected,
  });

  final String label;
  final bool selected;
  final VoidCallback onSelected;

  @override
  Widget build(BuildContext context) {
    return ChoiceChip(
      label: Text(label),
      selected: selected,
      onSelected: (_) => onSelected(),
    );
  }
}
