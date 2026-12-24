part of '../../../screens/taskbot_detail_screen.dart';

extension _TaskBotDetailViewport on _TaskBotDetailPresentation {
  void _handleChatScroll() {
    if (!scrollController.hasClients) return;
    final pos = scrollController.position;
    centerStage.handleScrollPixels(pos.pixels);
    // reverse: true 以 pixels == 0 为最新消息底部，向上滑超过 160dp 显示回底按钮、滑回 40dp 内收起。
    final nearBottom = pos.pixels <= _taskBotJumpHideThresholdPx;
    final cur = scrollAnchorNotifier.value;
    bool nextShowJump = cur.showJump;
    if (pos.pixels <= _taskBotJumpHideThresholdPx) {
      nextShowJump = false;
    } else if (pos.pixels > _taskBotJumpShowThresholdPx) {
      nextShowJump = true;
    }
    final nextUnread = nearBottom ? 0 : cur.unread;
    if (nextUnread > 0 && !nearBottom) {
      nextShowJump = true;
    }
    if (nearBottom != cur.autoFollow ||
        nextUnread != cur.unread ||
        nextShowJump != cur.showJump) {
      updateScrollAnchor(
        autoFollow: nearBottom,
        unread: nextUnread,
        showJump: nextShowJump,
      );
    }
    if (hasMoreMessages &&
        !loadingOlder &&
        !olderFailed &&
        !detailLoading &&
        widget.fetchChat == null &&
        pos.maxScrollExtent > 0 &&
        (pos.maxScrollExtent - pos.pixels) <= _taskBotOlderTriggerPx) {
      unawaited(loadOlderMessages());
    }
  }

  void _scrollToEnd({bool immediate = false}) {
    updateScrollAnchor(autoFollow: true, unread: 0);
    final epoch = targetEpoch;
    effects.binding.addPostFrameCallback((_) {
      if (!current(epoch) ||
          !autoFollowBottom ||
          !scrollController.hasClients) {
        return;
      }
      if (immediate) {
        scrollController.jumpTo(0);
      } else {
        scrollController.animateTo(
          0,
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOut,
        );
      }
    });
  }

  /// 点击悬浮顶栏标题胶囊后平滑滚动到当前已加载对话顶部（reverse 列表的 maxScrollExtent）。
  void _scrollToTop() {
    if (!scrollController.hasClients) return;
    scrollController.animateTo(
      scrollController.position.maxScrollExtent,
      duration: const Duration(milliseconds: 260),
      curve: Curves.easeOutCubic,
    );
  }
}
