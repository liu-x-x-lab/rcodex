part of 'provider_preset_quick_controller.dart';

extension ProviderPresetSubmission on ProviderPresetQuickController {
  Future<void> submit() async {
    if (submitting) return;
    final trimmedKey = apiKeyController.text.trim();
    final selected = orderedSelectedRuntimes;
    update(() {
      keyError = null;
      errorText = null;
    });
    if (trimmedKey.isEmpty) {
      update(() => keyError = AppText.current('请输入 API Key'));
      return;
    }
    if (selected.isEmpty) {
      update(() => errorText = AppText.current('请至少选择 1 个接入运行时'));
      return;
    }

    for (final rt in selected) {
      if (!mounted) return;
      final rawUrl = urlControllers[rt]?.text.trim() ?? '';
      if (!RegExp(r'^https?://\S+', caseSensitive: false).hasMatch(rawUrl)) {
        update(
          () => errorText = AppText.current('请输入有效的 http:// 或 https:// 接口地址'),
        );
        return;
      }
    }

    final isMulti = selected.length > 1;
    final reservedNames = <String>{};
    final created = <PresetQuickConnectCreatedItem>[];
    final failed = <String>[];

    update(() => phase = 'creating');
    for (final rt in selected) {
      if (!mounted) return;
      final baseUrl = urlControllers[rt]?.text.trim() ?? preset.baseUrl;
      final displayName = isMulti
          ? nextPresetDisplayName(
              preset,
              providers,
              runtime: rt,
              withRuntimeSuffix: true,
              reservedNames: reservedNames,
            )
          : (displayNameController.text.trim().isNotEmpty
                ? displayNameController.text.trim()
                : nextPresetDisplayName(preset, providers, runtime: rt));
      reservedNames.add(displayName);

      final draft = switch (rt) {
        PresetRuntimeKind.openAiCompatible => AgentProviderConfigDraft(
          type: AgentProviderType.openAiCompatible,
          displayName: displayName,
          providerName: providerNameController.text.trim().isNotEmpty
              ? providerNameController.text.trim()
              : preset.id,
          baseUrl: baseUrl,
          apiKey: trimmedKey,
          enabled: true,
        ),
        PresetRuntimeKind.claudeCode => AgentProviderConfigDraft(
          type: AgentProviderType.claudeCode,
          displayName: displayName,
          baseUrl: baseUrl,
          apiKey: trimmedKey,
          enabled: true,
        ),
        PresetRuntimeKind.piAgent => AgentProviderConfigDraft(
          type: AgentProviderType.piAgent,
          displayName: displayName,
          baseUrl: baseUrl,
          apiKey: trimmedKey,
          modelProvider: piProviderController.text.trim().isNotEmpty
              ? piProviderController.text.trim()
              : (preset
                        .runtimeEndpoints[PresetRuntimeKind.piAgent]
                        ?.modelProvider ??
                    'openai'),
          modelApi: piModelApi,
          enabled: true,
        ),
      };

      late final AgentProviderConfigModel createdProvider;
      try {
        createdProvider = await repository.create(namespaceId, config, draft);
      } catch (error) {
        failed.add('${rt.shortLabel}: ${_friendlyError(error, '创建模型源失败')}');
        continue;
      }

      if (autoFetch && rt != PresetRuntimeKind.claudeCode) {
        if (mounted) update(() => phase = 'fetching');
        try {
          final updated = await repository.refreshModels(
            namespaceId,
            config,
            createdProvider.id,
          );
          created.add(
            PresetQuickConnectCreatedItem(
              provider: updated,
              syncedModelCount: updated.models.length,
            ),
          );
        } catch (error) {
          created.add(
            PresetQuickConnectCreatedItem(
              provider: createdProvider,
              refreshError: _friendlyError(error, '拉取模型列表失败'),
            ),
          );
        } finally {
          if (mounted) update(() => phase = 'creating');
        }
      } else {
        created.add(PresetQuickConnectCreatedItem(provider: createdProvider));
      }
    }

    if (created.isNotEmpty) {
      try {
        await repository.loadModelCatalog(config, forceRefresh: true);
      } catch (_) {
        // 模型目录刷新失败不阻塞快速接入结果回传。
      }
    }

    if (!mounted) return;
    if (created.isEmpty) {
      update(() {
        phase = 'idle';
        errorText = failed.isNotEmpty
            ? failed.join('；')
            : AppText.current('创建模型源失败，请稍后重试');
      });
      return;
    }

    complete(PresetQuickConnectResult(created: created, failed: failed));
  }
}
