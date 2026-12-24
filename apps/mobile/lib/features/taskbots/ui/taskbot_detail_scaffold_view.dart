part of '../../../screens/taskbot_detail_screen.dart';

extension _TaskBotDetailScaffoldView on _TaskBotDetailPresentation {
  Widget build(BuildContext context) {
    final view = detailView;
    final thread = view?.thread;
    final messages = detailMessages;

    final activeTasks = view?.activeTasks ?? const <TaskBotActiveTask>[];

    final heartbeat = view?.heartbeat ?? detailBot.heartbeat;
    final heartbeatState = view?.heartbeatState ?? detailBot.heartbeatState;
    final scheduleSummary = view?.scheduleSummary ?? detailBot.scheduleSummary;

    final isBusy = thread?.isBusy ?? false;
    final isWaitingApproval =
        (thread?.status == 'waiting_approval') ||
        (thread?.pendingApproval != null);
    final canInterrupt = isViewInterruptible(view);
    final avatarStateKey = avatarStateNotifier.value;
    final isEmptyFeed =
        messages.isEmpty &&
        detailOutbound.pendingOutbound.isEmpty &&
        activeTasks.isEmpty &&
        thread?.pendingApproval == null &&
        view?.liveActivity == null;
    final canScrollToTop = !isEmptyFeed;
    final pinnedBot = _pins.apply(detailBot);

    final epoch = targetEpoch;
    void openLiveSheet() {
      if (!current(epoch) || detailView?.liveActivity == null) return;
      unawaited(
        showTaskBotLiveSheet(
          context,
          snapshotListenable: liveSheetNotifier,
          onCancelTask: (id) async {
            if (current(epoch) && detailView?.liveActivity?.taskId == id) {
              await detailActions.cancelTask(id);
            }
          },
        ),
      );
    }

    final showJumpOverlay =
        !(detailLoading && view == null) &&
        !(detailError != null && view == null) &&
        (messages.isNotEmpty ||
            activeTasks.isNotEmpty ||
            thread?.pendingApproval != null ||
            view?.liveActivity != null);
    return ListenableBuilder(
      listenable: Listenable.merge([detailActions, detailOutbound]),
      builder: (context, child) => MessageReeditScope(
        controller: inputController,
        target: targetEpoch,
        running: canInterrupt,
        blocked: detailOutbound.sending || detailActions.interrupting,
        stop: detailActions.interruptChat,
        child: child!,
      ),
      child: AppKeyboardVisibilityProvider(
        child: TaskBotAvatarScope(
          config: widget.config,
          child: ValueListenableBuilder<TaskBotHeaderMode>(
            valueListenable: centerStage.modeNotifier,
            builder: (context, headerMode, scaffoldStack) => PopScope(
              canPop: headerMode != TaskBotHeaderMode.spotlight,
              onPopInvokedWithResult: (didPop, _) {
                if (!didPop &&
                    centerStage.mode == TaskBotHeaderMode.spotlight) {
                  centerStage.closeSpotlight();
                }
              },
              child: scaffoldStack!,
            ),
            child: Stack(
              fit: StackFit.expand,
              children: [
                // 复用新建会话与会话详情同款氛围背景，键盘弹出时背景尺寸稳定零重绘。
                const AppAmbientBackground(),
                Scaffold(
                  extendBodyBehindAppBar: true,
                  backgroundColor: Colors.transparent,
                  appBar: TaskBotDetailAppBar(
                    bot: pinnedBot,
                    onTogglePin: _pinAction(pinnedBot),
                    avatarStateKey: avatarStateKey,
                    heartbeatEnabled: heartbeat?.enabled == true,
                    heartbeatRunning: heartbeatState?.running == true,
                    heartbeatEveryMinutes: heartbeat?.everyMinutes,
                    scheduleSummary: scheduleSummary,
                    canClearChat: messages.isNotEmpty && !isBusy,
                    onOpenSessionList: widget.onOpenSessionList,
                    onScrollToTop: _scrollToTop,
                    onAvatarTap: centerStage.openSpotlight,
                    onOpenWorklogs: () => unawaited(
                      AppRouter.openTaskBotWorklogs(
                        context,
                        (_) => TaskBotWorklogsScreen(
                          config: widget.config,
                          bot: detailBot,
                          gatewayApi: widget.gatewayApi,
                        ),
                      ),
                    ),
                    onOpenBrain: () => unawaited(
                      showTaskBotBrainSheet(
                        context,
                        config: widget.config,
                        bot: detailBot,
                        gatewayApi: widget.gatewayApi,
                        onUpdated: () => unawaited(loadChat(silent: true)),
                      ),
                    ),
                    onOpenHeartbeat: () => unawaited(
                      showTaskBotHeartbeatSheet(
                        context,
                        config: widget.config,
                        bot: detailBot,
                        gatewayApi: widget.gatewayApi,
                        onBotUpdated: (updated) {
                          if (mounted) mutate(() => detailBot = updated);
                        },
                        onUpdated: () => unawaited(loadChat(silent: true)),
                      ),
                    ),
                    onOpenSchedules: () => unawaited(
                      showTargetSchedulesSheet(
                        context,
                        config: widget.config,
                        namespaceId: widget.namespaceId,
                        mode: TargetScheduleMode.taskbot,
                        targetId: detailBot.id,
                        targetName: detailBot.name,
                        gatewayApi: widget.gatewayApi,
                        onUpdated: () => unawaited(loadChat(silent: true)),
                      ),
                    ),
                    onOpenFiles: () => unawaited(
                      AppRouter.openTaskBotFiles(
                        context,
                        (_) => TaskBotFilesScreen(
                          config: widget.config,
                          bot: detailBot,
                          gatewayApi: widget.gatewayApi,
                        ),
                      ),
                    ),
                    onOpenAvatarPicker: () => unawaited(_openAvatarPicker()),
                    onOpenSettings: () => unawaited(_openSettings()),
                    onOpenAvatarStates: () => unawaited(_openAvatarStates()),
                    onOpenWebhook: () => unawaited(_openWebhook()),
                    onClearChat: () => unawaited(detailActions.clearChat()),
                    showCenterSlot: false,
                    showEdgeFade: false,
                  ),
                  // 将 LayoutBuilder 下沉到仅包裹 jumpButton，并分别隔离列表与输入栏重绘层，
                  // 彻底消除软键盘弹收动画与输入光标闪烁引发的整页掉帧。
                  body: Stack(
                    fit: StackFit.expand,
                    children: [
                      Positioned.fill(
                        child: RepaintBoundary(
                          // 仅让列表容器读取顶栏安全区，避免关闭输入法末尾 padding.bottom 变化触发整页与输入栏重建。
                          child: ListenableBuilder(
                            listenable: Listenable.merge([
                              detailActions,
                              detailOutbound,
                            ]),
                            builder: _feedBuilder(
                              avatarStateKey,
                              openLiveSheet,
                            ),
                          ),
                        ),
                      ),
                      Positioned.fill(
                        child: ListenableBuilder(
                          listenable: detailActions.inputRequestController,
                          builder: (context, _) {
                            final pendingInputs = detailActions
                                .collectPendingInputs(view)
                                .where(
                                  (req) => detailActions.inputRequestController
                                      .current(req)
                                      .isPending,
                                )
                                .toList(growable: false);
                            final isWaitingInput =
                                (thread?.status == 'waiting_input') ||
                                pendingInputs.isNotEmpty;
                            final composerHint = isWaitingApproval
                                ? '${detailBot.name} ${context.tr('正在等待审批，消息将排队执行')}'
                                : isWaitingInput
                                ? '${detailBot.name} ${context.tr('待回答')}…'
                                : canInterrupt
                                ? '${detailBot.name} ${context.tr('执行中，可随时插话或排队')}'
                                : '${context.tr('给')}「${detailBot.name}」${context.tr('发消息')}';
                            final composerWidget = taskBotDetailComposer(
                              readBot: () => detailBot,
                              view: view,
                              isWaitingInput: isWaitingInput,
                              actions: detailActions,
                              models: detailModels,
                              outbound: detailOutbound,
                              inputController: inputController,
                              composerHint: composerHint,
                              canInterrupt: canInterrupt,
                              heightChanged: handleDockHeightChanged,
                              openLiveSheet: openLiveSheet,
                              workspaceLabel: _workspaceLabel,
                              menuController: modelMenuController,
                            );
                            return FloatingBottomOverlayLayout(
                              dock: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [const BrowserCard(), composerWidget],
                              ),
                              askStrip: pendingInputs.isEmpty
                                  ? null
                                  : InputRequestScope(
                                      controller:
                                          detailActions.inputRequestController,
                                      onOpen: _openInputRequest,
                                      child: Column(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          for (
                                            var i = 0;
                                            i < pendingInputs.length;
                                            i += 1
                                          )
                                            Padding(
                                              padding: EdgeInsets.only(
                                                top: i == 0 ? 0 : 8,
                                              ),
                                              child: InputRequestCard(
                                                request: pendingInputs[i],
                                                margin: EdgeInsets.zero,
                                              ),
                                            ),
                                        ],
                                      ),
                                    ),
                              jumpButton: !showJumpOverlay
                                  ? null
                                  : taskBotJumpButton(
                                      anchorNotifier: scrollAnchorNotifier,
                                      dockHeight: dockHeightNotifier,
                                      jump: () {
                                        AppHaptics.tick();
                                        _scrollToEnd();
                                      },
                                    ),
                            );
                          },
                        ),
                      ),
                      // 顶部渐隐幕独立置于 IgnorePointer 合成层，不改动 preferredSize 与 topBarInset。
                      Positioned(
                        top: 0,
                        left: 0,
                        right: 0,
                        child: IgnorePointer(
                          child: ValueListenableBuilder<TaskBotHeaderMode>(
                            valueListenable: centerStage.modeNotifier,
                            builder: (context, mode, _) {
                              final safeTop = MediaQuery.paddingOf(context).top;
                              final fadeHeight =
                                  safeTop +
                                  (mode == TaskBotHeaderMode.stage ? 108 : 68);
                              return SizedBox(
                                height: fadeHeight,
                                child: const AppFloatingEdgeFade(
                                  key: ValueKey('taskbot-app-bar-fade'),
                                ),
                              );
                            },
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                // 居中悬浮头像与 Spotlight 放大聚焦层置于 Scaffold 之上，确保突出 20dp 的名称微胶囊热区完整可点且不拦左右按钮。
                _TaskBotStageOverlayHost(
                  controller: centerStage,
                  avatarStateNotifier: avatarStateNotifier,
                  isEmptyFeed: isEmptyFeed,
                  bot: pinnedBot,
                  view: view,
                  pendingInputCount: detailActions
                      .collectPendingInputs(view)
                      .where(
                        (req) => detailActions.inputRequestController
                            .current(req)
                            .isPending,
                      )
                      .length,
                  canScrollToTop: canScrollToTop,
                  onScrollToTop: _scrollToTop,
                  onOpenAvatarPicker: () => unawaited(_openAvatarPicker()),
                  onOpenAvatarStates: () => unawaited(_openAvatarStates()),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _TaskBotStageOverlayHost extends StatelessWidget {
  const _TaskBotStageOverlayHost({
    required this.controller,
    required this.avatarStateNotifier,
    required this.isEmptyFeed,
    required this.bot,
    required this.view,
    required this.pendingInputCount,
    required this.canScrollToTop,
    required this.onScrollToTop,
    required this.onOpenAvatarPicker,
    this.onOpenAvatarStates,
  });

  final TaskBotCenterStageController controller;
  final ValueNotifier<String> avatarStateNotifier;
  final bool isEmptyFeed;
  final TaskBotModel bot;
  final TaskBotPrimaryChatView? view;
  final int pendingInputCount;
  final bool canScrollToTop;
  final VoidCallback onScrollToTop;
  final VoidCallback onOpenAvatarPicker;
  final VoidCallback? onOpenAvatarStates;

  @override
  Widget build(BuildContext context) {
    final keyboardOpen = AppKeyboardVisibilityScope.isVisibleOf(context);
    final media = MediaQuery.of(context);
    final safeTop = media.padding.top;
    final viewportHeight = media.size.height;
    AppScope.read(context).binding.addPostFrameCallback((_) {
      controller.syncContext(
        isEmptyFeed: isEmptyFeed,
        keyboardOpen: keyboardOpen,
        viewportHeight: viewportHeight,
      );
    });

    return ValueListenableBuilder<TaskBotHeaderMode>(
      valueListenable: controller.modeNotifier,
      builder: (context, mode, _) => ValueListenableBuilder<String>(
        valueListenable: avatarStateNotifier,
        builder: (context, stateKey, _) {
          final stateDetail = resolveTaskBotAvatarStateDetail(
            stateKey: stateKey,
            view: view,
            pendingInputCount: pendingInputCount,
            english: AppText.isCurrentEnglish,
          );
          return Stack(
            fit: StackFit.expand,
            children: [
              Positioned(
                top: safeTop + 4,
                left: 0,
                right: 0,
                child: Align(
                  alignment: Alignment.topCenter,
                  child: TaskBotCenterStageSlot(
                    key: const ValueKey('taskbot-floating-title-surface'),
                    bot: bot,
                    avatarStateKey: stateKey,
                    mode: mode,
                    onTap: controller.openSpotlight,
                    onLongPressAvatarPicker: onOpenAvatarPicker,
                  ),
                ),
              ),
              if (mode == TaskBotHeaderMode.spotlight)
                TaskBotSpotlightOverlay(
                  bot: bot,
                  avatarStateKey: stateKey,
                  stateDetail: stateDetail,
                  canScrollToTop: canScrollToTop,
                  onDismiss: controller.closeSpotlight,
                  onScrollToTop: onScrollToTop,
                  onOpenAvatarPicker: onOpenAvatarPicker,
                  onOpenAvatarStates: onOpenAvatarStates,
                ),
            ],
          );
        },
      ),
    );
  }
}
