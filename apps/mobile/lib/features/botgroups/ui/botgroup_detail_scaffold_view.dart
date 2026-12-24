part of '../../../screens/botgroup_detail_screen.dart';

extension _BotGroupDetailScaffoldView on _BotGroupDetailPresentation {
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    // 悬浮顶栏启用 extendBodyBehindAppBar 后，首屏顶部/空态需避让状态栏与胶囊工具栏高度。
    final topBarInset =
        MediaQuery.paddingOf(context).top + AppFloatingStyle.toolbarHeight + 8;
    final showDiversityHint =
        detailChat.group.diversityHint?.trim().isNotEmpty == true;
    final hasTopBanners = showDiversityHint;

    return TaskBotAvatarScope(
      config: widget.config,
      child: Stack(
        fit: StackFit.expand,
        children: [
          // 复用会话与智能体同款氛围背景，键盘弹起时背景尺寸稳定零重绘。
          const AppAmbientBackground(),
          Scaffold(
            extendBodyBehindAppBar: true,
            backgroundColor: Colors.transparent,
            appBar: BotGroupDetailAppBar(
              group: detailChat.group,
              ready: todos.change?.ready ?? 0,
              interrupted: (todos.change?.interrupted ?? 0) > 0,
              onOpenTodos: () => unawaited(
                showGroupTodos(context, todos, locate, _openEditGroup),
              ),
              titleAccessory: widget.titleAccessory,
              onOpenSessionList: widget.onOpenSessionList,
              onScrollToTop: _scrollToTop,
              onOpenMembers: () => unawaited(
                showBotGroupMembersSheet(
                  context,
                  config: widget.config,
                  group: detailChat.group,
                  onMentionMember: _insertMemberMention,
                ),
              ),
              onOpenFiles: () => unawaited(
                AppRouter.openBotGroupFiles(
                  context,
                  (_) => BotGroupFilesScreen(
                    config: widget.config,
                    group: detailChat.group,
                    namespaceId: widget.namespaceId,
                    gatewayApi: widget.gatewayApi,
                  ),
                ),
              ),
              onOpenSchedules: () => unawaited(
                showTargetSchedulesSheet(
                  context,
                  config: widget.config,
                  namespaceId: widget.namespaceId,
                  mode: TargetScheduleMode.botgroup,
                  targetId: detailChat.group.id,
                  targetName: detailChat.group.name,
                  gatewayApi: widget.gatewayApi,
                  onUpdated: () => unawaited(syncIncremental()),
                ),
              ),
              onResetContext: () => unawaited(_resetContext()),
              onEditGroup: () => unawaited(_openEditGroup()),
              onDeleteGroup: () => unawaited(_confirmDeleteGroup()),
            ),
            body: Column(
              children: [
                if (hasTopBanners) SizedBox(height: topBarInset),
                if (showDiversityHint)
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 14,
                      vertical: 6,
                    ),
                    color: tokens.warningSoft,
                    child: Text(
                      detailChat.group.diversityHint!.trim(),
                      style: Theme.of(
                        context,
                      ).textTheme.labelSmall?.copyWith(color: tokens.warning),
                    ),
                  ),
                Expanded(
                  child: LayoutBuilder(
                    builder: (context, viewportConstraints) => Stack(
                      key: _listViewportKey,
                      fit: StackFit.expand,
                      children: [
                        ListenableBuilder(
                          listenable: Listenable.merge([
                            detailAsk,
                            detailOutbound.feedRevision,
                            detailTrace.callbackRevision,
                          ]),
                          builder: (context, _) {
                            final chat = detailChat;
                            final ask = detailAsk;
                            final lastUserSeq = detailChat.lastUserMessageSeq();
                            final pendingAsks = detailChat.resolvePendingAsks();
                            final pendingAskSet = {
                              for (final item in pendingAsks) item.seq,
                            };

                            return buildBotGroupFeed(
                              context,
                              chat: chat,
                              outbound: detailOutbound,
                              activities: liveActivities,
                              entrances: _entrances,
                              epoch: activeGroupEpoch,
                              config: widget.config,
                              senderName: _dependencies.accountProfile
                                  .effectiveDisplayNameFor(widget.config),
                              hasTopBanners: hasTopBanners,
                              topBarInset: topBarInset,
                              dockHeightNotifier: dockHeightNotifier,
                              scrollController: scrollController,
                              loading: detailLoading,
                              loadingOlder: loadingOlder,
                              hasMore: hasMore,
                              error: detailError,
                              loadFull: () => unawaited(loadFull()),
                              loadOlder: () => unawaited(loadOlder()),
                              openLive: (id) =>
                                  unawaited(_openLiveSheet(initialBotId: id)),
                              buildMessage: (msg) {
                                final isPendingAsk = pendingAskSet.contains(
                                  msg.seq,
                                );
                                final card = BotGroupMessageCard(
                                  key: ValueKey('botgroup-msg-${msg.seq}'),
                                  message: msg,
                                  groupId: detailChat.group.id,
                                  gatewayConfig: widget.config,
                                  namespaceId: widget.namespaceId,
                                  gatewayApi: widget.gatewayApi,
                                  members: detailChat.group.members,
                                  allMessages: detailChat.messages,
                                  liveActivities: liveActivities,
                                  lastUserMessageSeq: lastUserSeq,
                                  askSending: ask.sendingAskSeqs.contains(
                                    msg.seq,
                                  ),
                                  askDismissing: ask.dismissingAskSeqs.contains(
                                    msg.seq,
                                  ),
                                  highlighted: highlightedMessageSeq == msg.seq,
                                  memoryCaptureOverride: msg.id.isNotEmpty
                                      ? memoryCapturesByTurnId[msg.id]
                                      : null,
                                  onConfirmAskReply: (text) => ask.sendAskReply(
                                    text,
                                    askSeq: msg.seq,
                                    askId: msg.id,
                                  ),
                                  onDismissAsk: () =>
                                      unawaited(ask.dismissAsk(msg.seq)),
                                  onPrefillDraft: (text) {
                                    if (chat.isCurrent()) {
                                      _prefillDraftAndFocus(
                                        text,
                                        askTarget: PendingAskReplyTarget(
                                          seq: msg.seq,
                                          id: msg.id.isNotEmpty ? msg.id : null,
                                          senderName: msg.senderName,
                                          question: msg.askUserQuestion,
                                        ),
                                      );
                                    }
                                  },
                                  onOpenLiveDetail: (botId) => unawaited(
                                    _openLiveSheet(initialBotId: botId),
                                  ),
                                  onJumpToReply: (seq) =>
                                      unawaited(_jumpToMessageSeq(seq)),
                                  onMentionAvatar: () {
                                    AppHaptics.tick();
                                    _appendMentionFromMessage(msg);
                                  },
                                  onLongPressMessage: () => unawaited(
                                    _showMessageLongPressMenu(
                                      msg,
                                      isPendingAsk: isPendingAsk,
                                    ),
                                  ),
                                );
                                if (msg.seq <= 0) return card;
                                return KeyedSubtree(
                                  key: _keyForMessage(msg.seq),
                                  child: withDispatchedSource(
                                    context,
                                    msg,
                                    card,
                                    task: detailTrace.callbacks[msg.seq],
                                    receipts: detailTrace.receipts,
                                    messages: () => chat.messages,
                                    current: chat.isCurrent,
                                    jump: _jumpToMessageSeq,
                                    replyTo: _returnReply,
                                    openSource: _openSource,
                                  ),
                                );
                              },
                            );
                          },
                        ),
                        Positioned.fill(
                          child: ListenableBuilder(
                            listenable: Listenable.merge([
                              detailAsk,
                              detailOutbound,
                              detailTrace,
                            ]),
                            builder: (context, _) {
                              final actions = _pendingActions();
                              final chat = detailChat;
                              return buildBotGroupDock(
                                context,
                                chat: chat,
                                outbound: detailOutbound,
                                ask: detailAsk,
                                trace: detailTrace,
                                activities: liveActivities,
                                actions: actions,
                                composerController: _composerController,
                                composerFocusNode: _composerFocusNode,
                                mentionPopupVisibleNotifier:
                                    mentionPopupVisibleNotifier,
                                dockHeightNotifier: dockHeightNotifier,
                                scrollAnchorNotifier: scrollAnchorNotifier,
                                viewportConstraints: viewportConstraints,
                                handleDockHeightChanged:
                                    _handleDockHeightChanged,
                                openLiveSheet: _openLiveSheet,
                                openCapsule: _openCapsule,
                                syncIncremental: syncIncremental,
                                jumpToMessageSeq: _jumpToMessageSeq,
                                scrollToBottom: () => _scrollToBottom(),
                                tick: () => AppHaptics.tick(),
                                prefillDraftAndFocus: (text, {askTarget}) {
                                  if (chat.isCurrent()) {
                                    _prefillDraftAndFocus(
                                      text,
                                      askTarget: askTarget,
                                    );
                                  }
                                },
                                openInputRequest: _openInputRequest,
                                focusAsk: (seq) => detailAsk.focus(seq),
                              );
                            },
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
