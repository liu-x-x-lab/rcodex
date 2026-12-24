part of '../../../screens/taskbot_detail_screen.dart';

extension _TaskBotDetailInteractions on _TaskBotDetailPresentation {
  VoidCallback _pinAction(TaskBotModel bot) {
    final pins = _pins;
    final config = widget.config;
    return () {
      if (mounted &&
          pins == _pins &&
          config == widget.config &&
          bot.id == detailBot.id) {
        unawaited(pins.toggle(context, bot, widget.gatewayApi, config));
      }
    };
  }

  void _openInputRequest(InputRequestModel request) {
    if (_inputSheetOpen) return;
    final actions = detailActions;
    _inputSheetOpen = true;
    unawaited(
      showAppModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        builder: (_) => InputRequestBottomSheet(
          request: request,
          controller: actions.inputRequestController,
          onSubmit: actions.resolveInputRequest,
        ),
      ).whenComplete(() => _inputSheetOpen = false),
    );
  }

  String? get _workspaceLabel {
    final raw = detailBot.workspacePath?.trim() ?? '';
    if (raw.isEmpty) return null;
    final parts = raw
        .split(RegExp(r'[/\\]+'))
        .where((part) => part.isNotEmpty)
        .toList(growable: false);
    return parts.isEmpty ? raw : parts.last;
  }

  ValueChanged<TaskBotModel> _taskBotUpdateHandler() {
    final config = widget.config;
    final botId = detailBot.id;
    return (updated) {
      if (mounted && detailBot.id == botId && widget.config == config) {
        mutate(() => detailBot = updated);
        widget.onBotSettingsUpdated?.call(updated);
      }
    };
  }

  Future<void> _openSettings() async {
    final onUpdated = _taskBotUpdateHandler();
    final updated = await showTaskBotSettingsSheet(
      context,
      config: widget.config,
      gatewayApi: widget.gatewayApi,
      bot: detailBot,
    );
    if (updated != null) onUpdated(updated);
  }

  Future<void> _openAvatarStates() => showTaskBotAvatarStatesSheet(
    context,
    config: widget.config,
    bot: detailBot,
    api: widget.gatewayApi,
    onUpdated: _taskBotUpdateHandler(),
  );

  Future<void> _openWebhook() => showTaskBotWebhookSheet(
    context,
    config: widget.config,
    botId: detailBot.id,
    api: widget.gatewayApi,
  );

  Future<void> _openAvatarPicker() async {
    final updated = await showTaskBotAvatarPickerSheet(
      context,
      config: widget.config,
      bot: detailBot,
      gatewayApi: widget.gatewayApi,
    );
    if (updated != null && mounted) {
      _taskBotUpdateHandler()(updated);
    }
  }

  Future<void> _openDispatchGroup(String id, int seq) async {
    final epoch = targetEpoch;
    try {
      final groups = await widget.gatewayApi.fetchBotGroups(widget.config);
      if (!mounted || !context.mounted || !current(epoch)) return;
      final group = groups.firstWhere((g) => g.id == id);
      await AppRouter.openBotGroupDetail<void>(
        context,
        (_) => BotGroupDetailScreen(
          config: widget.config,
          initialGroup: group,
          initialMessageSeq: seq,
          namespaceId: widget.namespaceId,
          gatewayApi: widget.gatewayApi,
          gatewaySocket: widget.gatewaySocket,
        ),
      );
      if (mounted && current(epoch)) await loadChat(silent: true);
    } catch (_) {
      if (mounted && context.mounted && current(epoch)) {
        AppToast.showError(context, context.tr('无法打开协作群'));
      }
    }
  }

  Map<String, ({String? taskId, TaskBotPendingApproval request, String label})>
  _approvalRequests({bool includeHandled = false}) => taskBotApprovalRequests(
    detailView,
    detailBot.name,
    handledApprovals,
    includeHandled: includeHandled,
  );

  Future<void> _openApprovals() async {
    if (approvalSheet != null) return;
    final epoch = targetEpoch;
    final revision = approvalSheet = ValueNotifier<int>(0);
    approvalFailure = null;
    try {
      await showTaskBotApprovalSheet(
        context,
        revision: revision,
        postFrame: effects.binding.addPostFrameCallback,
        current: () => current(epoch),
        name: detailBot.name,
        requests: () => _approvalRequests(),
        busy: () => approvalBusy,
        failure: () => approvalFailure,
        resolve: (approval, decision) async {
          if (!current(epoch) ||
              approvalBusy ||
              !approval.canResolve(decision)) {
            return;
          }
          final entry = _approvalRequests()[approval.id];
          if (entry == null ||
              entry.request.command != approval.command ||
              entry.request.summary != approval.summary) {
            return;
          }
          approvalBusy = true;
          approvalFailure = null;
          refreshApprovalSheet();
          try {
            if (entry.request.requestMethod == 'computer-use-human-input') {
              await browser.approve(
                entry.request.sessionId,
                entry.request.approvalId,
                entry.request.itemId,
                decision,
              );
            } else if (entry.taskId == null) {
              await widget.gatewayApi.resolveTaskBotChatApproval(
                widget.config,
                widget.bot.id,
                entry.request.approvalId,
                decision: decision,
              );
            } else {
              await widget.gatewayApi.resolveTaskBotTaskApproval(
                widget.config,
                widget.bot.id,
                entry.taskId!,
                entry.request.approvalId,
                decision: decision,
              );
            }
            if (!current(epoch)) return;
            mutate(() => handledApprovals.add(approval.id));
            refreshApprovalSheet();
            await loadChat();
          } catch (e) {
            if (current(epoch)) {
              approvalFailure = e.toString().replaceFirst('Exception: ', '');
              unawaited(loadChat(silent: true));
            }
          } finally {
            if (current(epoch)) {
              approvalBusy = false;
              refreshApprovalSheet();
            }
          }
        },
      );
    } finally {
      approvalSheet = null;
      revision.dispose();
    }
  }
}
