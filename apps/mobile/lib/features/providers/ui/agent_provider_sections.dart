part of '../../../screens/agent_provider_list_screen.dart';

extension on _AgentProviderListScreenState {
  Widget _buildBody() {
    if (_c.loading) {
      return SettingsLoadingState(label: AppText.current('正在加载模型服务...'));
    }
    if (_c.error != null) {
      return SettingsErrorState(
        title: AppText.current('无法加载模型服务'),
        message: _c.error,
        onRetry: () => unawaited(_c.load(forceRefresh: true)),
      );
    }

    final ordered = [
      ..._c.providers.where((p) => p.enabled),
      ..._c.providers.where((p) => !p.enabled),
    ];
    return SettingsPageBody(
      onRefresh: () => _c.load(forceRefresh: true, refreshQuota: true),
      children: [
        if (_c.providers.isEmpty)
          _EmptyProviderState(onAdd: () => unawaited(_addProvider()))
        else
          Material(
            color: context.appThemeTokens.surface,
            borderRadius: BorderRadius.circular(20),
            clipBehavior: Clip.antiAlias,
            child: ListView.separated(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              itemCount: _c.providers.length,
              separatorBuilder: (_, _) => const Divider(
                height: 0.5,
                thickness: 0.5,
                indent: 64,
                endIndent: 16,
              ),
              itemBuilder: (context, index) {
                final provider = ordered[index];
                final runtime = _c.runtimesById[provider.type.wireValue];
                return AgentProviderCard(
                  provider: provider,

                  codexQuotas: _c.quotaByProvider[provider.id] ?? const [],
                  quotaFailed: _c.quota?.error != null,
                  antigravitySummary: _c.antigravityByProviderId[provider.id],
                  runtimeSummary: runtime,
                  onOpenRuntime: runtime != null ? _openCliRuntimes : null,
                  onTap: () => unawaited(
                    _openProvider(type: provider.type, provider: provider),
                  ),
                );
              },
            ),
          ),
        const SizedBox(height: 22),
        if (_c.providers.isNotEmpty)
          ListTile(
            tileColor: context.appThemeTokens.surface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(20),
            ),
            title: Text(context.tr('添加更多模型服务')),
            subtitle: Text('${context.tr('官方直连')} · ${context.tr('第三方中转')}'),
            trailing: Icon(
              Icons.chevron_right,
              color: context.appThemeTokens.textMuted,
            ),
            onTap: _addProvider,
          ),
        const SettingsSectionGap(),
        ListTile(
          title: Text(context.tr('协作默认模型')),
          trailing: const Icon(Icons.chevron_right),
          onTap: () {
            final section = CollaborationModelSection(
              namespaceId: widget.namespaceId,
              config: widget.config,
              gatewayApi: widget.gatewayApi,
              providerRepository: _c.repository,
            );
            AppRouter.pushPage<void>(
              context,
              (ctx) => SettingsScaffold(
                appBar: AppFloatingAppBar(title: Text(ctx.tr('协作默认模型'))),
                body: SettingsPageBody(children: [section]),
              ),
            );
          },
        ),
      ],
    );
  }

  Widget _buildPresetsSection(
    BuildContext context,
    ValueChanged<ProviderPreset> connect,
    ValueChanged<AgentProviderConfigModel> manage,
  ) {
    final textTheme = Theme.of(context).textTheme;
    final domestic = domesticProviderPresets;
    final relay = relayProviderPresets;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 12),
        Text(
          '${AppText.current('官方直连')} (${domestic.length})',
          style: textTheme.labelLarge?.copyWith(fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 8),
        for (var i = 0; i < domestic.length; i++) ...[
          if (i > 0) const SizedBox(height: 8),
          ProviderPresetCard(
            preset: domestic[i],
            connectedProviders: findProvidersForPreset(
              domestic[i],
              _c.providers,
            ),
            onQuickEnable: () => connect(domestic[i]),
            onManageProvider: manage,
          ),
        ],
        const SizedBox(height: 16),
        Text(
          '${AppText.current('第三方中转')} (${relay.length})',
          style: textTheme.labelLarge?.copyWith(fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 8),
        for (var i = 0; i < relay.length; i++) ...[
          if (i > 0) const SizedBox(height: 8),
          ProviderPresetCard(
            preset: relay[i],
            connectedProviders: findProvidersForPreset(relay[i], _c.providers),
            onQuickEnable: () => connect(relay[i]),
            onManageProvider: manage,
          ),
        ],
      ],
    );
  }
}

class _EmptyProviderState extends StatelessWidget {
  const _EmptyProviderState({required this.onAdd});

  final VoidCallback onAdd;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 32),
      child: Column(
        children: [
          Icon(Icons.hub_outlined, size: 42, color: colors.primary),
          const SizedBox(height: 12),
          Text(
            AppText.current('还没有模型服务'),
            style: Theme.of(
              context,
            ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 6),
          Text(
            AppText.current('添加后即可在新建研发会话时选择。'),
            style: Theme.of(
              context,
            ).textTheme.bodySmall?.copyWith(color: colors.onSurfaceVariant),
          ),
          const SizedBox(height: 16),
          FilledButton.icon(
            onPressed: onAdd,
            icon: const Icon(Icons.add_rounded),
            label: Text(AppText.current('新增模型服务')),
          ),
        ],
      ),
    );
  }
}
