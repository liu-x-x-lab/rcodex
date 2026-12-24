part of 'session_provider_selector_view.dart';

extension _ProviderItems on _SessionProviderSelectorState {
  void _emitProvider(
    AgentProviderConfigModel provider, {
    SessionProviderModelSelection? modelSelection,
  }) {
    widget.onChanged(
      SessionProviderSelection(
        provider: provider.sessionProvider,
        providerConfigId: provider.id,
        providerType: provider.type,
        label: provider.displayName,
        capabilities:
            modelSelection?.provider.capabilities ?? provider.capabilities,
        modelSelection: modelSelection,
        // 失效的默认值不能变成新会话的隐式模型选择。
        defaultModel: provider.models.contains(provider.defaultModel?.trim())
            ? provider.defaultModel!.trim()
            : null,
      ),
    );
  }

  Widget _buildSelector(BuildContext context) {
    if (widget.textOnly) {
      final selected = _providers
          .where((provider) => provider.id == _selectedConfigId)
          .firstOrNull;
      final label = _loading
          ? context.tr('正在加载 Provider...')
          : _error != null
          ? context.tr('Provider 加载失败')
          : selected?.displayName ??
                context.tr(
                  _selectedConfigId?.isNotEmpty == true
                      ? '原 Provider 不可用，请重新选择'
                      : '没有可用的 Provider',
                );
      return SessionProviderTextButton(
        label: label,
        loading: _loading || (_choosingModel && !_modelPickerOpen),
        retry: _error != null,
        onPressed: !widget.enabled || _loading || _choosingModel
            ? null
            : _error != null
            ? () => unawaited(_load(forceRefresh: true))
            : _providers.isEmpty
            ? null
            : () => unawaited(_chooseProvider()),
      );
    }
    if (_loading) {
      return _SelectorShell(
        compact: widget.compact,
        icon: const SizedBox.square(
          dimension: 16,
          child: CircularProgressIndicator(strokeWidth: 2),
        ),
        label: AppText.current('正在加载 Provider...'),
        // 空副标题保留结果行的高度，避免冷启动结果返回时弹层跳动。
        subtitle: '',
      );
    }
    if (_error != null) {
      return _SelectorShell(
        compact: widget.compact,
        icon: const Icon(Icons.error_outline_rounded, size: 18),
        label: AppText.current('Provider 加载失败'),
        trailing: IconButton(
          tooltip: AppText.current('重新加载'),
          onPressed: () => unawaited(_load(forceRefresh: true)),
          icon: const Icon(Icons.refresh_rounded, size: 18),
        ),
      );
    }
    final selected = _providers
        .where((provider) => provider.id == _selectedConfigId)
        .firstOrNull;
    if (selected == null) {
      return InkWell(
        key: const ValueKey('session-provider-selector'),
        borderRadius: AppSettingsStyle.controlRadius,
        onTap: widget.enabled && _providers.isNotEmpty
            ? () => unawaited(_chooseProvider())
            : null,
        child: _SelectorShell(
          compact: widget.compact,
          icon: const Icon(Icons.warning_amber_rounded, size: 18),
          label: AppText.current(
            _selectedConfigId?.isNotEmpty == true
                ? '原 Provider 不可用，请重新选择'
                : '没有可用的 Provider',
          ),
          trailing: _providers.isNotEmpty
              ? const Icon(Icons.expand_more_rounded, size: 20)
              : null,
        ),
      );
    }
    return Material(
      color: Colors.transparent,
      child: InkWell(
        key: const ValueKey('session-provider-selector'),
        onTap: widget.enabled ? () => unawaited(_chooseProvider()) : null,
        borderRadius: AppSettingsStyle.controlRadius,
        child: _SelectorShell(
          compact: widget.compact,
          icon: Icon(agentProviderTypeIcon(selected.type), size: 18),
          label: widget.loadModelCatalog == null
              ? selected.displayName
              : '${selected.displayName} / ${widget.selectedModel?.trim().isNotEmpty == true ? widget.selectedModel : context.tr('选择模型')}',
          subtitle: _modelLoadFailed
              ? context.tr('模型加载失败，请重试')
              : agentProviderTypeLabel(selected.type),
          trailing: _choosingModel && !_modelPickerOpen
              ? const SizedBox.square(
                  dimension: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.expand_more_rounded, size: 20),
        ),
      ),
    );
  }
}

class _SelectorShell extends StatelessWidget {
  const _SelectorShell({
    required this.compact,
    required this.icon,
    required this.label,
    this.subtitle,
    this.trailing,
  });

  final bool compact;
  final Widget icon;
  final String label;
  final String? subtitle;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final tokens = context.appThemeTokens;
    return Container(
      width: double.infinity,
      constraints: BoxConstraints(minHeight: compact ? 42 : 48),
      padding: EdgeInsets.symmetric(
        horizontal: compact ? 10 : 12,
        vertical: compact ? 7 : 9,
      ),
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Row(
        children: [
          icon,
          const SizedBox(width: 9),
          Expanded(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(
                    context,
                  ).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w700),
                ),
                if (subtitle != null && !compact)
                  Text(
                    subtitle!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: colors.onSurfaceVariant,
                    ),
                  ),
              ],
            ),
          ),
          ?trailing,
        ],
      ),
    );
  }
}
