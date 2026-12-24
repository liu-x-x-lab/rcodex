part of 'botgroup_create_sheet_view.dart';

extension _CreatePickers on _BotGroupCreateSheetState {
  String? get _resolvedModelSummary {
    if ((_c.selectedModel ?? '').trim().isEmpty) return null;
    return describeBotGroupRouteModel(
      catalogProviders: _c.catalogProviders,
      providerConfigId: _c.selectedProviderConfigId ?? _c.selectedProvider,
      model: _c.selectedModel,
      emptyLabel: '',
    );
  }

  String? get _resolvedAutoRouteSummary {
    if ((_c.autoRouteModel ?? '').trim().isEmpty &&
        (_c.autoRouteProviderConfigId ?? '').trim().isEmpty) {
      return null;
    }
    return describeBotGroupRouteModel(
      catalogProviders: _c.catalogProviders,
      providerConfigId: _c.autoRouteProviderConfigId,
      model: _c.autoRouteModel,
      emptyLabel: '',
    );
  }

  Future<void> _pickDefaultModel() async {
    if (_c.isBusy || !_c.hasEnabledModel) return;
    final picked = await showBotGroupModelPickerSheet(
      context: context,
      catalogProviders: _c.catalogProviders,
      selectedProviderConfigId:
          _c.selectedProviderConfigId ?? _c.selectedProvider,
      selectedModel: _c.selectedModel,
    );
    if (picked == null || !mounted) return;
    _c.selectDefaultModel(picked);
  }

  Future<void> _pickAutoRouteModel() async {
    if (_c.isBusy || _c.loadingModelCatalog) return;
    final picked = await showBotGroupModelPickerSheet(
      context: context,
      catalogProviders: _c.catalogProviders,
      selectedProviderConfigId: _c.autoRouteProviderConfigId,
      selectedModel: _c.autoRouteModel,
    );
    if (picked == null || !mounted) return;
    _c.selectAutoRouteModel(picked);
  }

  Future<void> _pickWorkspace() => _c.pickWorkspace(
    (config, allowedRoots, defaultRoot) => AppRouter.openDirectoryPicker(
      context,
      (_) => DirectoryPickerScreen(
        config: config,
        gatewayApi: widget.gatewayApi,
        initialPath: _c.workspacePath.trim().isNotEmpty
            ? _c.workspacePath
            : defaultRoot,
        allowedRoots: allowedRoots,
        defaultRoot: defaultRoot,
      ),
    ),
  );

  Future<void> _openManualMemberPicker() async {
    if (_c.isBusy || _c.manualMembers.isEmpty) return;
    final pickedIds = await showBotGroupMemberPickerSheet(
      context,
      members: _c.manualMembers,
    );
    if (pickedIds == null || !mounted) return;
    _c.selectManualMembers(pickedIds);
  }
}
