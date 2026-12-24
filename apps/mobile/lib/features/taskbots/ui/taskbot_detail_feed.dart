part of '../../../screens/taskbot_detail_screen.dart';

extension _TaskBotDetailFeed on _TaskBotDetailPresentation {
  Widget _buildMessageTile(BuildContext context, TaskBotChatMessage msg) {
    final epoch = targetEpoch;
    final tokens = context.appThemeTokens;
    return buildTaskBotMessageTile(
      context,
      msg,
      bot: widget.bot,
      receipt: queueDetail?.messageId == msg.id ? queueDetail?.receipt : null,
      tick: () => AppHaptics.tick(),
      interruptible: isViewInterruptible(detailView),
      reedit: () {
        if (current(epoch)) {
          MessageReeditScope.editFor(inputController, msg.content);
        }
      },
      dispatch: () async {
        if (!current(epoch)) return;
        if (await _dispatch.edit(context, msg) &&
            context.mounted &&
            current(epoch)) {
          AppToast.showSuccess(context, context.tr('已投放'));
          await loadChat(silent: true);
        }
      },
      attachments: () => TaskBotMessageFiles(
        key: ValueKey(msg.id),
        msg: msg,
        botId: detailBot.id,
        config: widget.config,
        namespaceId: widget.namespaceId,
        gatewayApi: widget.gatewayApi,
      ),
      markdown: () => MarkdownMessageContent(
        text: msg.content,
        foregroundColor: tokens.textPrimary,
        codeBackgroundColor: tokens.surfaceSoft,
        quoteAccentColor: tokens.primary,
        gatewayConfig: widget.config,
        taskBotId: detailBot.id,
        namespaceId: widget.namespaceId,
        gatewayApi: widget.gatewayApi,
        allowHtmlPreview:
            !msg.isUser &&
            (!(detailView?.thread.isBusy ?? false) ||
                msg != detailMessages.lastOrNull),
        // 正文区交由外层 SelectionArea 统一托管跨段落选区，不与单段 SelectableText 嵌套冲突。
        selectable: false,
      ),
    );
  }

  TransitionBuilder _feedBuilder(
    String avatarStateKey,
    VoidCallback openLiveSheet,
  ) {
    final context = this.context;
    final tokens = context.appThemeTokens;
    final view = detailView;
    final thread = view?.thread;
    final messages = detailMessages;
    final answeredTurns = {
      for (final m in messages)
        if (m.role == 'assistant') m.processTurnId,
    };
    final activeTasks = view?.activeTasks ?? const <TaskBotActiveTask>[];
    final persona = view?.personaState ?? widget.bot.personaState;

    final showPersonaGuide =
        widget.bot.memoryPolicy.autoPersonaBootstrap &&
        persona != null &&
        persona.isPending;

    final showOlderIndicator =
        (hasMoreMessages || loadedOlder) && widget.fetchChat == null;
    // 流水和计划浮条共用详情，旧弹层的取消动作不能作用于新智能体。
    final epoch = targetEpoch;

    Widget buildFeed(BuildContext context, Widget? child) {
      final isEmptyFeed =
          messages.isEmpty &&
          detailOutbound.pendingOutbound.isEmpty &&
          activeTasks.isEmpty &&
          thread?.pendingApproval == null &&
          view?.liveActivity == null;
      final headCards = <Widget>[];
      if (showOlderIndicator) {
        headCards.add(
          Center(
            key: const ValueKey('taskbot-older-indicator'),
            child: loadingOlder
                ? const OlderEventsLoadingIndicator()
                : olderFailed
                ? Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        context.tr('加载失败'),
                        style: Theme.of(
                          context,
                        ).textTheme.bodySmall?.copyWith(color: tokens.danger),
                      ),
                      TextButton(
                        onPressed: loadOlderMessages,
                        child: Text(context.tr('重试')),
                      ),
                    ],
                  )
                : OlderEventsLoadHeader(
                    loading: false,
                    hasMore: hasMoreMessages,
                    hasLoaded: loadedOlder,
                    onLoadOlderEvents: loadOlderMessages,
                  ),
          ),
        );
      }
      if (showPersonaGuide) {
        headCards.add(
          TaskBotPersonaGuideCard(
            key: const ValueKey('taskbot-persona-guide'),
            botName: widget.bot.name,
            personaState: persona,
            extracting: detailActions.extractingPersona,
            onStartChatGuide: () =>
                unawaited(detailActions.handlePersonaBootstrap('start')),
            onQuickExtract: () =>
                unawaited(detailActions.quickExtractPersona()),
            onDismiss: () =>
                unawaited(detailActions.handlePersonaBootstrap('dismiss')),
          ),
        );
      }

      final tailCards = <Widget>[];
      if (isEmptyFeed) {
        tailCards.add(
          ValueListenableBuilder<String>(
            valueListenable: avatarStateNotifier,
            builder: (ctx, stateKey, _) => TaskBotEmptyHero(
              bot: _pins.apply(detailBot),
              avatarStateKey: stateKey,
            ),
          ),
        );
      } else {
        // 发送回执到达前，上一轮活动留在本地待发消息之前。
        final activity = view?.liveActivity;
        if (activity != null) {
          tailCards.add(
            TaskBotLiveActivityCard(
              bot: detailBot,
              activity: activity,
              process: liveSheetNotifier.value.process,
              startedAt: liveStartedAt,
              onDetails: openLiveSheet,
            ),
          );
        }
        for (final item in detailOutbound.pendingOutbound) {
          tailCards.add(
            TaskBotPendingUserMessageCard(
              localId: item.localId,
              content: item.content,
              pendingImages: item.pendingAttachments
                  .where((e) => isSupportedSessionImageAttachment(e.name))
                  .toList(growable: false),
              attachmentNames: item.pendingAttachments
                  .where((e) => !isSupportedSessionImageAttachment(e.name))
                  .map((e) => e.name)
                  .toList(growable: false),
              uploadingAttachments: item.uploadingAttachments,
              failed: item.failed,
              errorMessage: item.errorMessage,
              onRetry: () =>
                  unawaited(detailOutbound.retryPendingOutbound(item.localId)),
              onEditToDraft: () =>
                  detailOutbound.editFailedOutbound(item.localId),
              onDismiss: () =>
                  detailOutbound.dismissFailedOutbound(item.localId),
            ),
          );
        }
        final approvals = _approvalRequests();
        if (approvals.isNotEmpty) {
          final first = approvals.values.first;
          tailCards.add(
            Material(
              key: ValueKey(
                first.taskId == null
                    ? 'taskbot-thread-approval-${first.request.approvalId}'
                    : 'taskbot-task-approval-${first.taskId}-${first.request.approvalId}',
              ),
              color: tokens.warningSoft,
              borderRadius: BorderRadius.circular(12),
              clipBehavior: Clip.antiAlias,
              child: ListTile(
                dense: true,
                leading: Icon(Icons.shield_outlined, color: tokens.warning),
                title: Text(
                  '${context.tr("待审批")} · ${approvals.length}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                trailing: const Icon(Icons.chevron_right),
                onTap: _openApprovals,
              ),
            ),
          );
        }
        for (final task in activeTasks) {
          if (task.pendingApproval == null &&
              task.status == 'awaiting_confirmation') {
            tailCards.add(
              TaskBotAwaitingConfirmationCard(
                key: ValueKey('taskbot-awaiting-${task.id}'),
                task: task,
                busy: detailActions.mutatingTask,
                onConfirm: (note) =>
                    unawaited(detailActions.confirmTask(task.id, note)),
                onRevise: (note) =>
                    unawaited(detailActions.reviseTask(task.id, note)),
                onCancel: () => unawaited(detailActions.cancelTask(task.id)),
              ),
            );
          }
        }
      }
      final totalFeedCount =
          headCards.length +
          (isEmptyFeed ? 0 : messages.length) +
          tailCards.length;
      // 按需按索引构建消息项，避免 build() 一次性全量解析全部历史 Markdown。
      Widget buildFeedItem(BuildContext ctx, int logicalIndex) {
        if (logicalIndex < headCards.length) {
          return headCards[logicalIndex];
        }
        final msgIndex = logicalIndex - headCards.length;
        if (!isEmptyFeed && msgIndex < messages.length) {
          final msg = messages[msgIndex];
          final turnId = msg.processTurnId;
          Widget message = msg.groupCallback == null
              ? _buildMessageTile(ctx, msg)
              : CallbackReceiptCard(
                  session: _dispatch,
                  message: msg,
                  open: _openDispatchGroup,
                );
          if (msg.groupDispatches.isNotEmpty) {
            message = Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                message,
                for (final proposal in msg.groupDispatches)
                  DispatchCard(
                    key: ValueKey(proposal.id),
                    session: _dispatch,
                    message: msg,
                    proposal: proposal,
                    open: _openDispatchGroup,
                    refresh: () => loadChat(silent: true),
                  ),
              ],
            );
          }
          final showProcess =
              turnId != null &&
              turnId != view?.liveActivity?.processTurnId &&
              (msg.role == 'assistant' ||
                  (msg.isUser && !answeredTurns.contains(turnId)));
          final process = showProcess
              ? TaskBotProcessView(
                  turn: detailProcesses.turn(turnId),
                  answer: msg.isUser ? null : msg.content,
                  bot: detailBot,
                )
              : null;
          return KeyedSubtree(
            key: ValueKey('taskbot-msg-${msg.id}'),
            child: process == null
                ? message
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (!msg.isUser) process,
                      message,
                      if (msg.isUser) process,
                    ],
                  ),
          );
        }
        final tailIndex =
            logicalIndex -
            headCards.length -
            (isEmptyFeed ? 0 : messages.length);
        return tailCards[tailIndex];
      }

      return buildTaskBotViewport(
        context,
        noContent: view == null && isEmptyFeed,
        isEmptyFeed: isEmptyFeed,
        epoch: epoch,
        dockHeight: dockHeightNotifier,
        totalFeedCount: totalFeedCount,
        buildFeedItem: buildFeedItem,
        historyCount: headCards.length + messages.length - appendedCount,
        tailCards: tailCards,
        appendedCount: appendedCount,
        pageSize: taskBotChatPageLimit,
        scrollController: scrollController,
        error: detailLoading ? null : detailError,
        retry: () => unawaited(loadChat()),
      );
    }

    return buildFeed;
  }
}
