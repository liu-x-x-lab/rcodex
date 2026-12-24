part of 'botgroup_create_controller.dart';

extension BotGroupCreateSelection on BotGroupCreateController {
  void selectDefaultModel(SessionProviderModelSelection picked) {
    _change(() {
      selectedProvider = picked.provider.provider;
      selectedProviderConfigId =
          picked.provider.providerConfigId ?? picked.provider.provider;
      selectedModel = picked.model.id;
      if (picked.model.supportedReasoningEfforts.isEmpty) {
        _reasoningEffort = null;
      } else if (_reasoningEffort == null ||
          !picked.model.supportedReasoningEfforts.contains(_reasoningEffort)) {
        _reasoningEffort = picked.model.defaultReasoningEffort;
      }
      errorMessage = null;
    });
  }

  void selectAutoRouteModel(SessionProviderModelSelection picked) {
    _change(() {
      autoRouteProviderConfigId =
          picked.provider.providerConfigId ?? picked.provider.provider;
      autoRouteModel = picked.model.id;
      errorMessage = null;
    });
  }

  Future<void> pickWorkspace(
    Future<String?> Function(AuthConfig, List<String>, String) open,
  ) async {
    final config = this.config;
    if (!_active || config == null || pickingDirectory || isBusy) return;
    _change(() => pickingDirectory = true);
    var allowedRoots = const <String>[];
    var defaultRoot = defaultWorkspaceRoot ?? '';
    try {
      final roots = await gatewayApi.fetchWorkspaceRoots(config);
      allowedRoots = roots.roots;
      if (roots.defaultRoot.trim().isNotEmpty) {
        defaultRoot = roots.defaultRoot;
      }
    } catch (_) {
      // 忽略根目录预加载失败，允许在目录选择器内浏览或输入路径。
    }
    try {
      if (!_active) return;
      final picked = await open(config, allowedRoots, defaultRoot);
      if (picked != null && picked.trim().isNotEmpty && _active) {
        _change(() {
          workspacePath = WorkspaceRootsModel.workspaceInputPath(picked.trim());
          errorMessage = null;
        });
      }
    } finally {
      _change(() => pickingDirectory = false);
    }
  }

  void clearWorkspace() {
    if (isBusy) return;
    _change(() {
      workspacePath = '';
      // 无工作区时非负责人可写角色收口为只读协作。
      for (final item in aiMembers) {
        if (!item.isLead && isWritableBotGroupRole(item.role)) {
          item.role = 'specialist';
        }
      }
      for (final item in manualMembers) {
        if (!item.isLead && isWritableBotGroupRole(item.role)) {
          item.role = 'specialist';
        }
      }
      errorMessage = null;
    });
  }
}
