part of '../../../screens/botgroup_detail_screen.dart';

extension _BotGroupDetailViewport on _BotGroupDetailPresentation {
  void _handleDockHeightChanged(double height) {
    if ((dockHeightNotifier.value - height).abs() > 0.5) {
      dockHeightNotifier.value = height;
    }
  }

  void _handleComposerDraftChanged() {
    detailOutbound.syncPendingAskReplyWithDraft(_composerController.content);
    if (!detailOutbound.preferQueue) return;
    final busyMentioned = _resolveBusyMentionedMembers(
      _composerController.content,
    );
    if (busyMentioned.isEmpty && mounted) {
      detailOutbound.setPreferQueue(false);
    }
  }

  List<BotGroupMemberModel> _resolveBusyMentionedMembers(String text) {
    if (liveActivities.isEmpty || text.trim().isEmpty) return const [];
    final extracted = extractBotGroupMentions(text, detailChat.group.members);
    if (extracted.botIds.isEmpty) return const [];
    final busyIds = {for (final a in liveActivities) a.botId};
    return detailChat.group.members
        .where(
          (m) =>
              extracted.botIds.contains(m.botId) && busyIds.contains(m.botId),
        )
        .toList(growable: false);
  }

  GlobalKey _keyForMessage(int seq) {
    return _messageKeys.putIfAbsent(seq, () => GlobalKey());
  }

  void _handleTimelineScroll() {
    if (!scrollController.hasClients) return;
    final pos = scrollController.position;
    // reverse: true 列表以 pixels == 0 为最新消息底部，上滑超 160dp 显示回底、滑回 40dp 内收起。
    final nearBottom = pos.pixels <= _jumpHideThresholdPx;
    final cur = scrollAnchorNotifier.value;
    bool nextShowJump = cur.showJump;
    if (pos.pixels <= _jumpHideThresholdPx) {
      nextShowJump = false;
    } else if (pos.pixels > _jumpShowThresholdPx) {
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
    if (hasMore &&
        !loadingOlder &&
        !detailLoading &&
        pos.maxScrollExtent > 0 &&
        (pos.maxScrollExtent - pos.pixels) <= _olderLoadThresholdPx) {
      unawaited(loadOlder());
    }
  }

  void _scrollToBottom({bool immediate = false}) {
    updateScrollAnchor(autoFollow: true, unread: 0);
    effects.binding.addPostFrameCallback((_) {
      if (!scrollController.hasClients) return;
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
}
