part of 'botgroup_create_controller.dart';

extension BotGroupCreateAi on BotGroupCreateController {
  // ==================== AI 创建流程 ====================

  void _replaceAiMembers(List<BotGroupAiMemberDraftItem> next) {
    for (final old in aiMembers) {
      old.dispose();
    }
    aiMembers = next;
  }

  Future<void> runAiGenerate() async {
    final config = this.config;
    final prompt = aiPromptController.text.trim();
    if (!_active ||
        isBusy ||
        config == null ||
        prompt.isEmpty ||
        !hasEnabledModel) {
      return;
    }

    final hadPreview = _pendingAiDraft != null;
    final cancellation = BotGroupAiDraftCancellation();
    _change(() {
      _aiDraftCancellation = cancellation;
      aiPhase = BotGroupAiPhase.generating;
      errorMessage = null;
    });

    try {
      final result = await gatewayApi.generateBotGroupAiDraft(
        config,
        prompt: prompt,
        workspacePath: _hasWorkspace ? workspacePath.trim() : null,
        preferReuseExisting: aiPreferReuseExisting,
        maxNewBots: botGroupMaxAiNewBots,
        provider: selectedProvider,
        providerConfigId: selectedProviderConfigId,
        model: selectedModel,
        reasoningEffort: _reasoningEffort,
        cancellation: cancellation,
      );
      // 取消后允许立即重新生成，旧请求的成功和异常都不能覆盖新草稿。
      if (!_active ||
          cancellation.isCancelled ||
          _aiDraftCancellation != cancellation) {
        return;
      }
      final nextMembers = buildAiPreviewMemberItems(
        result.draft,
        availableBots,
        _hasWorkspace,
      );
      _change(() {
        _aiDraftCancellation = null;
        _pendingAiDraft = result.draft;
        aiWarnings = result.warnings;
        aiGroupNameController.text = result.draft.name;
        aiWorktreeMode = result.draft.worktreeMode == 'direct'
            ? 'direct'
            : 'isolated';
        _replaceAiMembers(nextMembers);
        _aiClientRequestId = createBotGroupIdempotencyRequestId();
        _aiLastCommitNeedsFreshIdOnEdit = false;
        aiPhase = BotGroupAiPhase.preview;
      });
      onScrollToTop();
    } on BotGroupAiDraftCancelledException {
      if (!_active || _aiDraftCancellation != cancellation) return;
      _change(() {
        _aiDraftCancellation = null;
        aiPhase = hadPreview ? BotGroupAiPhase.preview : BotGroupAiPhase.idle;
      });
    } catch (error) {
      if (!_active || _aiDraftCancellation != cancellation) return;
      _change(() {
        _aiDraftCancellation = null;
        aiPhase = hadPreview ? BotGroupAiPhase.preview : BotGroupAiPhase.idle;
        errorMessage = _cleanError(error);
      });
    }
  }

  void cancelAiGenerating() {
    if (!_active || _aiDraftCancellation == null) return;
    _aiDraftCancellation?.cancel();
    _change(() {
      _aiDraftCancellation = null;
      aiPhase = _pendingAiDraft != null
          ? BotGroupAiPhase.preview
          : BotGroupAiPhase.idle;
    });
  }

  void _markAiDraftMutatedAfterFailure() {
    if (aiPhase == BotGroupAiPhase.commitFailed &&
        _aiLastCommitNeedsFreshIdOnEdit) {
      _aiClientRequestId = createBotGroupIdempotencyRequestId();
      _aiLastCommitNeedsFreshIdOnEdit = false;
    }
  }

  void toggleAiMemberSelected(BotGroupAiMemberDraftItem item, bool selected) {
    if (isBusy) return;
    final currentSelected = aiMembers.where((m) => m.selected).toList();
    if (!selected && currentSelected.length <= 1) {
      onNotice(AppText.current('至少保留 1 位群成员'));
      return;
    }
    if (selected) {
      if (currentSelected.length >= botGroupMaxMembers) {
        onNotice(AppText.current('协作群最多包含 12 位成员'));
        return;
      }
      final newCount = currentSelected.where((m) => !m.isReuse).length;
      if (!item.isReuse && newCount >= botGroupMaxAiNewBots) {
        onNotice(AppText.current('单次 AI 最多新建 6 位成员'));
        return;
      }
    }

    _change(() {
      _markAiDraftMutatedAfterFailure();
      errorMessage = null;
      item.selected = selected;
      if (!selected && item.isLead) {
        item.role = item.preservedWritableRole ?? 'specialist';
        for (final candidate in aiMembers) {
          if (candidate.selected && candidate != item) {
            candidate.preservedWritableRole = preservedWritableBotGroupRoleFor(
              candidate.role,
              candidate.preservedWritableRole,
            );
            candidate.role = 'lead';
            break;
          }
        }
      } else if (selected && item.isLead) {
        final hasOtherLead = aiMembers.any(
          (m) => m != item && m.selected && m.isLead,
        );
        if (hasOtherLead) {
          item.role = _hasWorkspace
              ? (item.preservedWritableRole ?? 'dev')
              : 'specialist';
        }
      }
    });
  }

  void promoteAiLead(BotGroupAiMemberDraftItem target) {
    if (isBusy || !target.selected || target.isLead) return;
    _change(() {
      _markAiDraftMutatedAfterFailure();
      errorMessage = null;
      for (final m in aiMembers) {
        if (m == target) {
          m.preservedWritableRole = preservedWritableBotGroupRoleFor(
            m.role,
            m.preservedWritableRole,
          );
          m.role = 'lead';
        } else if (m.isLead) {
          m.role = _hasWorkspace
              ? (m.preservedWritableRole ?? 'dev')
              : 'specialist';
        }
      }
    });
  }

  void toggleAiMemberWritable(
    BotGroupAiMemberDraftItem target,
    bool allowWrite,
  ) {
    if (isBusy || !target.selected || target.isLead) return;
    _change(() {
      _markAiDraftMutatedAfterFailure();
      errorMessage = null;
      if (allowWrite) {
        final restored =
            (target.role == 'ops' || target.preservedWritableRole == 'ops')
            ? 'ops'
            : 'dev';
        target.role = restored;
        target.preservedWritableRole = restored;
      } else {
        target.preservedWritableRole = preservedWritableBotGroupRoleFor(
          target.role,
          target.preservedWritableRole,
        );
        target.role = 'specialist';
      }
    });
  }

  Future<void> commitAiGroup() async {
    final config = this.config;
    final draft = _pendingAiDraft;
    if (!_active || config == null || draft == null || isBusy) return;

    final groupName = aiGroupNameController.text.trim();
    if (groupName.isEmpty) {
      _change(() => errorMessage = AppText.current('请填写协作群名称'));
      return;
    }
    final selected = aiMembers.where((m) => m.selected).toList(growable: false);
    if (selected.isEmpty) {
      _change(() => errorMessage = AppText.current('请至少选择 1 位群成员'));
      return;
    }

    // 兜底保障唯一负责人。
    if (!selected.any((m) => m.isLead)) {
      selected.first.role = 'lead';
    }

    final reqId = _aiClientRequestId ?? createBotGroupIdempotencyRequestId();
    _aiClientRequestId = reqId;

    _change(() {
      aiPhase = BotGroupAiPhase.creating;
      errorMessage = null;
    });

    final memberPayloads = selected
        .map((m) {
          final focus = m.focusController.text.trim();
          if (m.isReuse && m.existingBotId != null) {
            return BotGroupAiCommitMemberPayload.reuse(
              botId: m.existingBotId!,
              role: m.role,
              handle: m.handle,
              focus: focus,
            );
          }
          final botDraft = m.newBotDraft;
          return BotGroupAiCommitMemberPayload.create(
            role: m.role,
            handle: m.handle,
            focus: focus,
            bot: TaskBotCreatePayload(
              name: botDraft?.name.trim().isNotEmpty == true
                  ? botDraft!.name.trim()
                  : m.name,
              description:
                  botDraft?.description ?? (focus.isEmpty ? null : focus),
              avatar: botDraft?.avatar ?? m.avatar,
              template: botDraft?.template,
              executionMode: botDraft?.executionMode ?? 'plan-then-execute',
              identity: botDraft?.identity,
              soul: botDraft?.soul,
              workspacePath: _hasWorkspace ? workspacePath.trim() : null,
              worktreeMode: _hasWorkspace ? aiWorktreeMode : null,
              provider: selectedProvider,
              providerConfigId: selectedProviderConfigId,
              model: selectedModel,
              reasoningEffort: _reasoningEffort,
            ),
          );
        })
        .toList(growable: false);

    try {
      final result = await gatewayApi.commitBotGroupAi(
        config,
        BotGroupAiCommitPayload(
          clientRequestId: reqId,
          name: groupName,
          description: draft.description,
          workspacePath: _hasWorkspace ? workspacePath.trim() : null,
          worktreeMode: _hasWorkspace ? aiWorktreeMode : null,
          guidelines: draft.guidelines,
          members: memberPayloads,
        ),
      );
      if (!_active) return;
      onCreated(result);
    } catch (error) {
      if (!_active) return;
      _change(() {
        aiPhase = BotGroupAiPhase.commitFailed;
        errorMessage = _formatCommitError(error);
        if (error is BotGroupAiCommitException &&
            (error.rolledBack == true ||
                (error.statusCode != null &&
                    error.statusCode! >= 400 &&
                    error.statusCode! < 500))) {
          _aiLastCommitNeedsFreshIdOnEdit = true;
        }
      });
    }
  }
}
