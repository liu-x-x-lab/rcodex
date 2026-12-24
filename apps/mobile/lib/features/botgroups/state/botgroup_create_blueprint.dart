part of 'botgroup_create_controller.dart';

extension BotGroupCreateBlueprint on BotGroupCreateController {
  // ==================== 模板创建流程 ====================

  Future<void> loadBlueprintsIfNeeded({bool force = false}) async {
    final config = this.config;
    if (!_active || config == null) return;
    if (loadingBlueprints || (_blueprintsLoadedOnce && !force)) return;
    _change(() {
      loadingBlueprints = true;
      blueprintsError = null;
    });
    try {
      final list = await gatewayApi.listOrgBlueprints(config);
      if (!_active) return;
      _change(() {
        blueprints = list;
        _blueprintsLoadedOnce = true;
        loadingBlueprints = false;
      });
    } catch (error) {
      if (!_active) return;
      _change(() {
        loadingBlueprints = false;
        blueprintsError = _cleanError(error);
      });
    }
  }

  Future<void> selectBlueprint(OrgBlueprintSummaryModel item) async {
    final config = this.config;
    if (!_active || config == null || isBusy) return;
    _change(() {
      loadingBlueprintDetailId = item.id;
      errorMessage = null;
    });
    try {
      final detail = await gatewayApi.getOrgBlueprintDetail(config, item.id);
      if (!_active) return;
      _change(() {
        loadingBlueprintDetailId = null;
        selectedBlueprintDetail = detail;
        templateGroupNameController.text = detail.blueprint.name;
        templateWorktreeMode = detail.blueprint.defaultWorktreeMode;
        templateReuseStrategy = detail.reusableBots.isNotEmpty
            ? 'reuse'
            : 'create_new';
        _templateClientRequestId = createBotGroupIdempotencyRequestId();
      });
      onScrollToTop();
    } catch (error) {
      if (!_active) return;
      _change(() {
        loadingBlueprintDetailId = null;
        errorMessage = _cleanError(error);
      });
    }
  }

  Future<void> applySelectedBlueprint() async {
    final config = this.config;
    final detail = selectedBlueprintDetail;
    if (!_active || config == null || detail == null || isBusy) return;
    final bp = detail.blueprint;
    final groupName = templateGroupNameController.text.trim();
    if (groupName.isEmpty) {
      _change(() => errorMessage = AppText.current('请填写协作群名称'));
      return;
    }
    if (bp.requiresWorkspace && !_hasWorkspace) {
      _change(() => errorMessage = AppText.current('该模板需要绑定项目目录'));
      return;
    }

    final reqId =
        _templateClientRequestId ?? createBotGroupIdempotencyRequestId();
    _templateClientRequestId = reqId;

    _change(() {
      templateSubmitting = true;
      errorMessage = null;
    });

    try {
      final result = await gatewayApi.applyOrgBlueprint(
        config,
        bp.id,
        ApplyOrgBlueprintPayload(
          clientRequestId: reqId,
          groupName: groupName,
          description: bp.description,
          workspacePath: _hasWorkspace ? workspacePath.trim() : null,
          worktreeMode: _hasWorkspace ? templateWorktreeMode : null,
          reuseExistingStrategy: detail.reusableBots.isEmpty
              ? 'create_new'
              : templateReuseStrategy,
          provider: selectedProvider,
          providerConfigId: selectedProviderConfigId,
          model: selectedModel,
          reasoningEffort: _reasoningEffort,
        ),
      );
      if (!_active) return;
      onCreated(result);
    } catch (error) {
      if (!_active) return;
      _change(() {
        templateSubmitting = false;
        errorMessage = _formatCommitError(error);
      });
    }
  }
}
