part of 'taskbot_create_controller.dart';

extension TaskBotCreateSubmission on TaskBotCreateController {
  Future<void> runAiGenerateAndCreate() async {
    final config = auth;
    final prompt = aiPromptController.text.trim();
    if (!_active ||
        isBusy ||
        config == null ||
        prompt.isEmpty ||
        !hasEnabledModel) {
      return;
    }

    final cancellation = TaskBotAiDraftCancellation();
    change(() {
      _aiDraftCancellation = cancellation;
      aiPhase = TaskBotAiDraftPhase.generating;
      errorMessage = null;
    });

    try {
      final draftResult = await gatewayApi.generateTaskBotAiDraft(
        config,
        prompt: prompt,
        workspacePath: workspacePath.trim().isNotEmpty ? workspacePath : null,
        provider: selectedProvider,
        providerConfigId: selectedProviderConfigId,
        model: selectedModel,
        reasoningEffort: reasoningEffort,
        cancellation: cancellation,
      );
      if (!_active || cancellation.isCancelled) return;
      // 生成和提交之间不发出空闲通知，避免监听者重复提交。
      pendingAiDraft = draftResult.draft;
      _aiDraftCancellation = null;
      aiPhase = TaskBotAiDraftPhase.idle;
      await commitPendingAiDraft();
    } on TaskBotAiDraftCancelledException {
      if (!_active || _aiDraftCancellation != cancellation) return;
      change(() {
        _aiDraftCancellation = null;
        aiPhase = TaskBotAiDraftPhase.idle;
      });
    } catch (error) {
      if (!_active || _aiDraftCancellation != cancellation) return;
      change(() {
        _aiDraftCancellation = null;
        aiPhase = TaskBotAiDraftPhase.idle;
        errorMessage = _cleanError(error);
      });
    }
  }

  void cancelAiGeneration() {
    if (!_active || aiPhase != TaskBotAiDraftPhase.generating) return;
    _aiDraftCancellation?.cancel();
    if (_active) {
      change(() {
        _aiDraftCancellation = null;
        aiPhase = TaskBotAiDraftPhase.idle;
      });
    }
  }

  Future<void> commitPendingAiDraft() async {
    final config = auth;
    final draft = pendingAiDraft;
    if (!_active || isBusy || config == null || draft == null) return;
    change(() {
      aiPhase = TaskBotAiDraftPhase.creating;
      errorMessage = null;
    });
    try {
      final result = await gatewayApi.createTaskBot(
        config,
        TaskBotCreatePayload(
          name: draft.name,
          description: draft.description,
          avatar: draft.avatar,
          template: draft.template,
          executionMode: draft.executionMode ?? 'plan-then-execute',
          identity: draft.identity,
          soul: draft.soul,
          workspacePath: workspacePath.trim().isNotEmpty ? workspacePath : null,
          provider: selectedProvider,
          providerConfigId: selectedProviderConfigId,
          model: selectedModel,
          reasoningEffort: reasoningEffort,
        ),
      );
      if (!_active) return;
      onCreated(result);
    } catch (error) {
      if (!_active) return;
      change(() {
        aiPhase = TaskBotAiDraftPhase.commitFailed;
        errorMessage = _cleanError(error);
      });
    }
  }

  Future<void> submitTemplateOrManual({bool fromTemplate = false}) async {
    final config = auth;
    if (!_active || config == null || isBusy) return;
    final name = manualNameController.text.trim();
    if (name.isEmpty) {
      change(() => errorMessage = AppText.current('请填写智能体名称'));
      return;
    }

    change(() {
      manualSubmitting = true;
      errorMessage = null;
    });

    try {
      final result = await gatewayApi.createTaskBot(
        config,
        TaskBotCreatePayload(
          name: name,
          description: manualDescController.text,
          avatar: avatar,
          template: fromTemplate ? null : selectedTemplateSlug,
          roleTemplateId: fromTemplate
              ? selectedTemplate?.id
              : selectedRoleTemplateId,
          executionMode: executionMode,
          permissionMode: permissionMode,
          worktreeMode: workspacePath.trim().isNotEmpty ? worktreeMode : null,
          workspacePath: workspacePath.trim().isNotEmpty ? workspacePath : null,
          provider: selectedProvider,
          providerConfigId: selectedProviderConfigId,
          model: selectedModel,
          reasoningEffort: reasoningEffort,
          identity: manualIdentityController.text,
          soul: manualSoulController.text,
        ),
      );
      if (!_active) return;
      onCreated(result);
    } catch (error) {
      if (!_active) return;
      change(() {
        manualSubmitting = false;
        errorMessage = _cleanError(error);
      });
    }
  }
}
