part of 'taskbot_detail_coordinator.dart';

extension TaskBotDetailSync<T extends TaskBotDetailTarget>
    on TaskBotDetailCoordinator<T> {
  /// 合并尾部最新分页与已向上加载的历史消息，按消息 ID 去重并保持时间顺序。
  List<TaskBotChatMessage> _mergeTailMessages(
    List<TaskBotChatMessage> existing,
    List<TaskBotChatMessage> incoming, {
    required bool reset,
  }) {
    if (incoming.isEmpty && !reset) return existing;
    final incomingById = <String, TaskBotChatMessage>{
      for (final msg in incoming) msg.id: msg,
    };
    if (reset || existing.isEmpty) return incomingById.values.toList();
    final merged = <TaskBotChatMessage>[];
    final seen = <String>{};
    for (final msg in existing) {
      final replacement = incomingById[msg.id];
      merged.add(replacement ?? msg);
      seen.add(msg.id);
    }
    for (final msg in incomingById.values) {
      if (seen.add(msg.id)) {
        merged.add(msg);
      }
    }
    return merged;
  }

  /// 在现有消息头部拼接更早一页，按消息 ID 去重。
  List<TaskBotChatMessage> _prependOlderMessages(
    List<TaskBotChatMessage> older,
    List<TaskBotChatMessage> existing,
  ) {
    // 翻页回包可能比刚收到的尾页旧，重叠的消息保留当前版本。
    final seen = existing.map((msg) => msg.id).toSet();
    final merged = <TaskBotChatMessage>[
      for (final msg in older)
        if (seen.add(msg.id)) msg,
      ...existing,
    ];
    return merged;
  }

  Future<void> loadChat({
    bool silent = false,
    bool scrollToBottom = false,
    bool resetHistory = false,
  }) async {
    if (silent && _chatSyncInFlight) {
      _chatSyncQueued = true;
      return;
    }
    // 显式刷新可以抢先完成，过期轮询不得把已结束的预览带回来。
    final request = ++_chatRequest;
    _chatSyncInFlight = true;
    if (!silent && detailView == null) {
      mutate(() {
        detailLoading = true;
        detailError = null;
      });
    }
    try {
      final view = await (widget.fetchChat != null
          ? widget.fetchChat!(widget.bot.id)
          : widget.gatewayApi.fetchTaskBotChat(
              widget.config,
              widget.bot.id,
              limit: taskBotChatPageLimit,
            ));
      if (!mounted || request != _chatRequest) return;
      // 请求等待期间可能已前插历史，按合并当下的窗口计算未读增量。
      final prevLastId = detailMessages.lastOrNull?.id;
      final prevCount = detailMessages.length;
      final incoming = view.thread.messages;
      final page = view.messagePage;
      // 仅在显式重置、首次空窗或服务端清空时重建消息列表，轮询只做尾部追加/原地更新，避免冲掉用户上翻状态。
      final shouldReset =
          resetHistory ||
          detailMessages.isEmpty ||
          (incoming.isEmpty && page?.totalCount == 0);
      final nextMessages = _mergeTailMessages(
        detailMessages,
        incoming,
        reset: shouldReset,
      );
      final newTailDelta = nextMessages.length - prevCount;
      final hasNewTail =
          newTailDelta > 0 ||
          (nextMessages.isNotEmpty && nextMessages.last.id != prevLastId);
      final wasInterruptible = isViewInterruptible(detailView);
      final nowInterruptible = isViewInterruptible(view);
      final turnId = view.liveActivity?.processTurnId;
      final process = turnId == null ? null : detailProcesses.turn(turnId);
      if (process != null) unawaited(process.refreshLive());
      if (view.liveActivity != null) {
        if (detailView?.liveActivity?.taskId != view.liveActivity?.taskId ||
            detailView?.liveActivity?.processTurnId != turnId) {
          liveStartedAt = null;
        }
        liveStartedAt ??= DateTime.now();
      } else {
        liveStartedAt = null;
      }
      liveSheetNotifier.value = TaskBotLiveSheetSnapshot(
        bot: detailBot,
        activity: view.liveActivity,
        process: process,
        startedAt: liveStartedAt,
      );
      final nonEmptyAssistantCount = nextMessages
          .where((m) => !m.isUser && m.content.trim().isNotEmpty)
          .length;
      final isForeground =
          effects.binding.lifecycleState == null ||
          effects.binding.lifecycleState == AppLifecycleState.resumed;
      if (_awaitingFirstReplyHaptic && !shouldReset) {
        if (nonEmptyAssistantCount > _firstReplyBaselineAssistantCount) {
          _awaitingFirstReplyHaptic = false;
          if (isForeground) {
            AppHaptics.tick();
          }
        } else if (!nowInterruptible) {
          _awaitingFirstReplyHaptic = false;
        }
      }
      final pendingInputs = detailActions.collectPendingInputs(view);
      detailActions.inputRequestController.updateRequests(pendingInputs);
      detailActions.checkNewPendingInputHaptic(pendingInputs);
      final nextActiveInputs = pendingInputs
          .where(
            (req) =>
                detailActions.inputRequestController.current(req).isPending,
          )
          .toList(growable: false);
      // 初次装载历史不算新消息，已打开的空会话也能收到首条回传。
      final touched = !resetHistory && detailView != null && hasNewTail;
      final cleared = !resetHistory && prevCount > 0 && nextMessages.isEmpty;
      final nextActiveCount = _listActiveCount(view);
      // 巡检、定时与私聊可并行，摘要变化或其中一路结束时也要刷新列表。
      // 首次加载仅同步运行状态，不能把历史尾消息当作新私聊。
      final previous = detailView;
      final heartbeat = view.heartbeatState;
      final schedule = view.scheduleSummary ?? const TaskBotScheduleSummary();
      final wasPatrolling =
          previous?.heartbeatState?.running ??
          detailBot.heartbeatState?.running ??
          false;
      final wasScheduled = previous == null
          ? detailBot.scheduleSummary?.runningCount ??
                detailBot.stats.runningScheduleCount
          : previous.scheduleSummary?.runningCount ?? 0;
      final automationChanged =
          (heartbeat != null && heartbeat.running != wasPatrolling) ||
          schedule.runningCount != wasScheduled ||
          ((heartbeat?.running == true || schedule.runningCount > 0) &&
              view.liveActivity?.label != previous?.liveActivity?.label);
      final countChanged =
          detailView != null &&
          !resetHistory &&
          _listActiveCount(detailView!) != nextActiveCount;
      if (automationChanged ||
          countChanged ||
          touched ||
          cleared ||
          (!shouldReset && wasInterruptible != nowInterruptible)) {
        final tailMsg = nextMessages.isNotEmpty ? nextMessages.last : null;
        final preview = tailMsg == null
            ? null
            : _formatOptimisticMessagePreview(
                tailMsg.content,
                tailMsg.attachments
                    .map((a) => a.originalName)
                    .toList(growable: false),
              );
        final nextAwaitingCount = view.activeTasks
            .where((t) => t.status == 'waiting_approval')
            .length;
        widget.onBotUpdated?.call(
          TaskBotInteractionSnapshot(
            touchedPrivateChat: touched,
            clearedPrivateChat: cleared,
            interactedAt:
                DateTime.tryParse(tailMsg?.createdAt ?? '') ??
                DateTime.now().toUtc(),
            lastMessagePreview: preview,
            lastMessageRole: tailMsg?.isUser == true ? 'user' : 'assistant',
            activeTasks: nextActiveCount,
            runningChatCount: view.thread.isBusy ? 1 : 0,
            heartbeatState: heartbeat,
            scheduleSummary: schedule,
            awaitingConfirmation: nextAwaitingCount,
            pendingInputCount: nextActiveInputs.length,
            activeSummary: view.liveActivity?.label,
            clearActiveSummary: view.liveActivity == null,
          ),
        );
      }
      mutate(() {
        detailView = view;
        handledApprovals.retainAll(
          taskBotApprovalRequests(
            detailView,
            detailBot.name,
            handledApprovals,
            includeHandled: true,
          ).keys,
        );
        if (resetHistory) queueDetail = null;
        detailMessages = nextMessages;
        if (shouldReset || autoFollowBottom) {
          appendedCount = 0;
        } else if (newTailDelta > 0) {
          appendedCount += newTailDelta;
        }
        if (shouldReset) {
          loadingOlder = false;
          olderFailed = false;
          loadedOlder = false;
          hasMoreMessages = page?.hasMore ?? false;
          _nextBeforeMessageId =
              page?.nextBeforeMessageId ??
              (nextMessages.isNotEmpty ? nextMessages.first.id : null);
          if (resetHistory || view.liveActivity == null) {
            updateScrollAnchor(autoFollow: true, unread: 0);
          }
        } else if (hasNewTail && !autoFollowBottom) {
          updateScrollAnchor(
            unread: _unreadNewCount + (newTailDelta > 0 ? newTailDelta : 1),
          );
        }
        detailLoading = false;
        detailError = null;
      });
      final nowLocal = DateTime.now();
      final wasActiveRun =
          previous != null &&
          (previous.thread.isBusy ||
              previous.liveActivity != null ||
              previous.activeTasks.any((t) => t.isRunning));
      final nowActiveRun =
          view.thread.isBusy ||
          view.liveActivity != null ||
          view.activeTasks.any((t) => t.isRunning);
      if (wasActiveRun &&
          !nowActiveRun &&
          view.thread.status != 'error' &&
          !resetHistory) {
        _lastCompletedAt = nowLocal;
        _scheduleAvatarStateExpiry(const Duration(milliseconds: 6100));
      }
      final tailCreatedAt = DateTime.tryParse(
        nextMessages.lastOrNull?.createdAt ?? '',
      )?.toLocal();
      if (tailCreatedAt != null &&
          (_lastInteractionAt == null ||
              tailCreatedAt.isAfter(_lastInteractionAt!))) {
        _lastInteractionAt = tailCreatedAt;
      }
      refreshAvatarState(now: nowLocal);
      refreshApprovalSheet();
      _syncPolling();
      if (scrollToBottom && autoFollowBottom) {
        effects.scroll(immediate: shouldReset);
      }
    } catch (error) {
      if (!mounted || request != _chatRequest) return;
      if (!silent) {
        mutate(() {
          detailError = error.toString();
          detailLoading = false;
        });
      }
    } finally {
      if (request == _chatRequest) {
        _chatSyncInFlight = false;
        if (_chatSyncQueued && mounted) {
          _chatSyncQueued = false;
          unawaited(loadChat(silent: true));
        }
      }
    }
  }

  Future<void> loadOlderMessages() async {
    final epoch = targetEpoch;
    if (loadingOlder || !hasMoreMessages || widget.fetchChat != null) return;
    final cursor =
        _nextBeforeMessageId ??
        (detailMessages.isNotEmpty ? detailMessages.first.id : null);
    if (cursor == null || cursor.isEmpty) return;

    mutate(() {
      loadingOlder = true;
      olderFailed = false;
    });
    try {
      final olderView = await widget.gatewayApi.fetchTaskBotChat(
        widget.config,
        widget.bot.id,
        limit: taskBotChatPageLimit,
        beforeMessageId: cursor,
      );
      if (!mounted || epoch != targetEpoch || !loadingOlder) return;
      final older = olderView.thread.messages;
      final page = olderView.messagePage;
      final merged = _prependOlderMessages(older, detailMessages);
      final addedCount = merged.length - detailMessages.length;
      mutate(() {
        detailMessages = merged;
        loadedOlder = true;
        _nextBeforeMessageId =
            page?.nextBeforeMessageId ?? merged.firstOrNull?.id;
        hasMoreMessages =
            (page?.hasMore ?? false) &&
            addedCount > 0 &&
            _nextBeforeMessageId != cursor;
        loadingOlder = false;
      });
    } catch (_) {
      if (!mounted || epoch != targetEpoch || !loadingOlder) return;
      mutate(() {
        loadingOlder = false;
        olderFailed = true;
      });
    }
  }

  /// 根据当前巡检、审批、活跃任务和对话状态推导完整 9 态头像 stateKey。
  String resolveAvatarStateKey(TaskBotPrimaryChatView? view, bool isBusy) {
    final pendingInputCount = view == null
        ? 0
        : detailActions
              .collectPendingInputs(view)
              .where(
                (req) =>
                    detailActions.inputRequestController.current(req).isPending,
              )
              .length;
    return resolveTaskBotAvatarStateKey(
      view: view,
      fallbackHeartbeatState: detailBot.heartbeatState,
      fallbackScheduleSummary: detailBot.scheduleSummary,
      isBusy: isBusy,
      pendingInputCount: pendingInputCount,
      justSentAt: _justSentAt,
      lastCompletedAt: _lastCompletedAt,
      lastInteractionAt: _lastInteractionAt,
    );
  }

  // 巡检和定时由各自字段展示，不计入私聊和专属任务数。
  // 并发时即使中断按钮始终可用，也要独立检测私聊的开始和结束。
  int _listActiveCount(TaskBotPrimaryChatView view) {
    final count = view.activeTasks.where((task) => task.isRunning).length;
    return count == 0 && view.thread.isBusy ? 1 : count;
  }

  bool isViewInterruptible(TaskBotPrimaryChatView? view) {
    final heartbeat = view?.heartbeatState ?? detailBot.heartbeatState;
    if (heartbeat?.running ?? false) return true;
    final scheduleSummary = view?.scheduleSummary ?? detailBot.scheduleSummary;
    if ((scheduleSummary?.runningCount ?? 0) > 0) return true;
    if (view == null) return false;
    if (view.thread.isBusy) return true;
    if (view.activeTasks.any(
      (t) =>
          t.isRunning ||
          t.status == 'waiting_approval' ||
          t.status == 'waiting_input',
    )) {
      return true;
    }
    if (view.liveActivity != null) return true;
    return false;
  }
}
