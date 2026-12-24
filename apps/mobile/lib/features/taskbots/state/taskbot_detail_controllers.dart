part of 'taskbot_detail_coordinator.dart';

extension TaskBotDetailControllers<T extends TaskBotDetailTarget>
    on TaskBotDetailCoordinator<T> {
  // 每次切换目标创建独立控制器，旧请求只持有已释放的实例。
  void _bindControllers() {
    final api = widget.gatewayApi;
    final config = widget.config;
    final botId = widget.bot.id;
    final errorToast = effects.error;
    detailActions = TaskBotActionController(
      api: api,
      config: config,
      botId: botId,
      view: () => detailView,
      haptic: () => AppHaptics.action(),
      stopHaptic: () => _awaitingFirstReplyHaptic = false,
      noticeToast: effects.notice,
      errorToast: errorToast,
      extracted: effects.extracted,
      confirmClear: effects.confirmClear,
      onCleared: () => widget.onBotUpdated?.call(
        TaskBotInteractionSnapshot(
          interactedAt: DateTime.now(),
          clearedPrivateChat: true,
        ),
      ),
      reload: loadChat,
    );
    detailModels = TaskBotModelConfigController(
      bot: () => detailBot,
      peek: () => _providerRepository.peekModelCatalog(config),
      load: _loadModelCatalog,
      save: ({required provider, providerConfigId, model, reasoningEffort}) =>
          widget.updateRuntime?.call(
            provider: provider,
            providerConfigId: providerConfigId,
            model: model,
            reasoningEffort: reasoningEffort,
          ) ??
          api.updateTaskBotRuntime(
            config,
            botId,
            provider: provider,
            providerConfigId: providerConfigId,
            model: model,
            reasoningEffort: reasoningEffort,
          ),
      onSaved: (bot) => detailBot = bot,
      sending: () => detailOutbound.sending,
      menuOpen: () => modelMenuController.isOpen,
      openMenu: () => modelMenuController.open(),
      closeMenu: () => modelMenuController.close(),
      errorToast: errorToast,
    );
    detailOutbound = TaskBotOutboundController(
      writer: effects.dependencies.attachmentWriteThrough,
      namespaceId: widget.namespaceId,
      api: api,
      config: config,
      bot: () => detailBot,
      providerId: () => detailModels.effectiveProviderConfigId,
      saving: () => detailModels.savingModel,
      readDraft: () => inputController.text,
      writeDraft: (text) => inputController.value = TextEditingValue(
        text: text,
        selection: TextSelection.collapsed(offset: text.length),
      ),
      errorToast: errorToast,
      limitToast: effects.limit,
      pick: effects.pick,
      beforeSend: () {
        updateScrollAnchor(autoFollow: true, unread: 0);
        final now = DateTime.now();
        _justSentAt = now;
        _lastInteractionAt = now;
        _lastCompletedAt = null;
        refreshAvatarState(now: now);
        _scheduleAvatarStateExpiry(const Duration(milliseconds: 2600));
        detailModels.cancelModelCloseTimer();
        if (modelMenuController.isOpen) {
          modelMenuController.close();
        }
      },
      scroll: () => effects.scroll(),
      onSent: (sentThread, current) async {
        final receipt = resolveTaskBotDeliveryReceipt(
          sentThread,
          fallbackWaitingApproval:
              (detailView?.thread.status == 'waiting_approval') ||
              (detailView?.thread.pendingApproval != null),
        );
        _firstReplyBaselineAssistantCount = detailMessages
            .where((m) => !m.isUser && m.content.trim().isNotEmpty)
            .length;
        _awaitingFirstReplyHaptic = true;
        final sent = sentThread.messages.lastOrNull;
        if (receipt != null) {
          // 旧网关只有线程级回执时只作短提示，避免错挂到上一条消息。
          if (sent == null || !sent.isUser || sent.deliveryMode == null) {
            effects.notice(receipt.text);
          } else if (sent.deliveryMode == 'queued' && !receipt.isSteered) {
            queueDetail = (messageId: sent.id, receipt: receipt);
          }
        }
        final now = DateTime.now().toUtc();
        widget.onBotInteracted?.call(now);
        widget.onBotUpdated?.call(
          TaskBotInteractionSnapshot(
            touchedPrivateChat: true,
            interactedAt: sent?.isUser == true
                ? DateTime.tryParse(sent?.createdAt ?? '') ?? now
                : now,
            lastMessagePreview: _formatOptimisticMessagePreview(
              current.content,
              current.pendingAttachments
                  .map((a) => a.name)
                  .toList(growable: false),
            ),
            lastMessageRole: 'user',
            activeTasks: detailBot.stats.activeTasks > 0
                ? detailBot.stats.activeTasks
                : 1,
          ),
        );
        await loadChat(scrollToBottom: true);
      },
    );
  }

  Future<RuntimeModelCatalogModel> _loadModelCatalog({
    bool forceRefresh = false,
  }) {
    if (widget.loadModelCatalog != null) {
      return widget.loadModelCatalog!(forceRefresh: forceRefresh);
    }
    return _providerRepository.loadModelCatalog(
      widget.config,
      forceRefresh: forceRefresh,
    );
  }

  String? _formatOptimisticMessagePreview(
    String content,
    List<String> attachmentNames,
  ) {
    final trimmed = content.trim();
    if (trimmed.isNotEmpty) return trimmed;
    if (attachmentNames.isEmpty) return null;
    final hasImage = attachmentNames.any(isSupportedSessionImageAttachment);
    return hasImage ? '[图片]' : '[文件]';
  }
}
